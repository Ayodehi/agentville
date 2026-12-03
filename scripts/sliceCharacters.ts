// Turns a raw generated pose sheet (3 columns x 4 rows, any size, transparent
// background) into the fixed sheet the village loads: every pose the same
// scale, centred, feet on a common baseline.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { CELL_H, CELL_W, COLS, ROWS, type CharacterManifest } from "../shared/characters.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = join(root, "art/characters/raw");
const OUT_DIR = join(root, "web/public/village/characters");
const FOOT_MARGIN = 6;
const TOP_MARGIN = 4;
const SIDE_MARGIN = 2;

interface Entry {
  id: string;
  name: string;
  pool: string;
}

interface Box {
  x0: number;
  y0: number;
  x1: number; // exclusive
  y1: number; // exclusive
}

/** Runs of occupied positions, merged across small gaps; the `want` longest, in order. */
function bands(occupied: boolean[], want: number, minGap: number): Array<[number, number]> | null {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= occupied.length; i++) {
    const on = i < occupied.length && occupied[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      const last = runs[runs.length - 1];
      if (last && start - last[1] < minGap) last[1] = i;
      else runs.push([start, i]);
      start = -1;
    }
  }
  if (runs.length < want) return null;
  return runs
    .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
    .slice(0, want)
    .sort((a, b) => a[0] - b[0]);
}

async function sliceOne(id: string): Promise<Buffer> {
  const { data, info } = await sharp(join(RAW_DIR, `${id}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  // The generator leaves a faint haze around figures; keep only solid pixels.
  for (let i = 3; i < data.length; i += 4) data[i] = data[i]! >= 128 ? 255 : 0;
  const solid = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3] === 255;

  // Find the 4 rows of figures, then the 3 figures in each row. Fall back to
  // an even grid if the gaps between them cannot be found.
  const rowHas = Array.from({ length: height }, (_, y) => {
    for (let x = 0; x < width; x++) if (solid(x, y)) return true;
    return false;
  });
  const rowBands =
    bands(rowHas, ROWS, 6) ?? Array.from({ length: ROWS }, (_, r): [number, number] => [(r * height) / ROWS | 0, ((r + 1) * height) / ROWS | 0]);

  const boxes: Box[] = [];
  for (const [y0, y1] of rowBands) {
    const colHas = Array.from({ length: width }, (_, x) => {
      for (let y = y0; y < y1; y++) if (solid(x, y)) return true;
      return false;
    });
    const colBands =
      bands(colHas, COLS, 6) ?? Array.from({ length: COLS }, (_, c): [number, number] => [(c * width) / COLS | 0, ((c + 1) * width) / COLS | 0]);
    for (const [x0, x1] of colBands) {
      // Tighten vertically to this figure.
      let top = y1;
      let bottom = y0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (solid(x, y)) {
            if (y < top) top = y;
            if (y + 1 > bottom) bottom = y + 1;
            break;
          }
        }
      }
      boxes.push({ x0, y0: top, x1, y1: bottom });
    }
  }
  if (boxes.length !== COLS * ROWS) throw new Error(`${id}: found ${boxes.length} poses, expected ${COLS * ROWS}`);

  const maxW = Math.max(...boxes.map((b) => b.x1 - b.x0));
  const maxH = Math.max(...boxes.map((b) => b.y1 - b.y0));
  const scale = Math.min((CELL_W - SIDE_MARGIN * 2) / maxW, (CELL_H - FOOT_MARGIN - TOP_MARGIN) / maxH);

  const cleaned = sharp(data, { raw: { width, height, channels: 4 } });
  const layers = await Promise.all(
    boxes.map(async (box, index) => {
      const w = Math.max(1, Math.round((box.x1 - box.x0) * scale));
      const h = Math.max(1, Math.round((box.y1 - box.y0) * scale));
      const input = await cleaned
        .clone()
        .extract({ left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 })
        .resize(w, h, { kernel: "lanczos3" })
        .png()
        .toBuffer();
      const col = index % COLS;
      const row = (index / COLS) | 0;
      return {
        input,
        left: col * CELL_W + Math.round((CELL_W - w) / 2),
        top: row * CELL_H + CELL_H - FOOT_MARGIN - h,
      };
    }),
  );
  return sharp({ create: { width: CELL_W * COLS, height: CELL_H * ROWS, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers)
    .png()
    .toBuffer();
}

/** Front-facing standing pose of every character, for reviewing the roster at a glance. */
async function contactSheet(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const perRow = Math.min(8, ids.length);
  const rows = Math.ceil(ids.length / perRow);
  const layers = await Promise.all(
    ids.map(async (id, index) => ({
      input: await sharp(join(OUT_DIR, `${id}.png`)).extract({ left: CELL_W, top: 0, width: CELL_W, height: CELL_H }).png().toBuffer(),
      left: (index % perRow) * CELL_W,
      top: ((index / perRow) | 0) * CELL_H,
    })),
  );
  await sharp({ create: { width: perRow * CELL_W, height: rows * CELL_H, channels: 4, background: { r: 92, g: 138, b: 60, alpha: 1 } } })
    .composite(layers)
    .png()
    .toFile(join(root, "art/characters/contact.png"));
}

export async function sliceAll(chosen: Entry[], roster: Entry[]): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const entry of chosen) {
    if (!existsSync(join(RAW_DIR, `${entry.id}.png`))) {
      console.log(`skip ${entry.id}: no raw sheet yet`);
      continue;
    }
    writeFileSync(join(OUT_DIR, `${entry.id}.png`), await sliceOne(entry.id));
    console.log(`sliced ${entry.id}`);
  }
  // The manifest lists every roster character that has a finished sheet.
  const ready = roster.filter((entry) => existsSync(join(OUT_DIR, `${entry.id}.png`)));
  const manifest: CharacterManifest = {
    cell: { w: CELL_W, h: CELL_H },
    characters: ready.map(({ id, name, pool }) => ({ id, name, pool })),
  };
  writeFileSync(join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await contactSheet(ready.map((entry) => entry.id));
  console.log(`manifest: ${ready.length} characters`);
}
