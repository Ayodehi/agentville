// Cuts a sheet of a work's stages (the garden's five, say) into the separate
// sprites the village loads.
//
//   npm run works -- <sheet.png> <name> [suffix]
//
// The sheet is one row of sprites on a transparent background. Whatever faint
// haze the image model left around them is dropped, each sprite is found by
// the gaps between them, trimmed, and saved at twice the size it is drawn as
// web/public/village/works/<name>-<stage><suffix>.webp, all to one scale.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [sheet, name, suffix = ""] = process.argv.slice(2);
if (!sheet || !name) {
  console.error("Usage: npm run works -- <sheet.png> <name> [suffix]");
  process.exit(1);
}
/** How wide the first sprite is saved: twice the width it is drawn in the world. */
const WIDTH = 420;

const { data, info } = await sharp(sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
// Solid or nothing: the sprites themselves are opaque, the haze around them is not.
for (let i = 3; i < data.length; i += 4) data[i] = data[i]! >= 200 ? 255 : 0;

// Columns with anything in them, gathered into runs: one run per sprite.
const filled = new Uint8Array(W);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3]) filled[x] = 1;
const runs: Array<[number, number]> = [];
for (let x = 0, start = -1; x <= W; x++) {
  if (x < W && filled[x]) {
    if (start < 0) start = x;
  } else if (start >= 0) {
    if (x - start > 40) runs.push([start, x - 1]);
    start = -1;
  }
}
console.log(`${runs.length} sprites found`);

// One scale for all, set by the first: a later stage that spreads wider stays in proportion.
const scale = WIDTH / (runs[0]![1] - runs[0]![0] + 1);
const outDir = join(root, "web/public/village/works");
mkdirSync(outDir, { recursive: true });
const clean = sharp(data, { raw: { width: W, height: H, channels: 4 } });
for (const [index, [x0, x1]] of runs.entries()) {
  let y0 = H;
  let y1 = 0;
  for (let y = 0; y < H; y++) {
    for (let x = x0; x <= x1; x++) {
      if (data[(y * W + x) * 4 + 3]) {
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        break;
      }
    }
  }
  const file = join(outDir, `${name}-${index + 1}${suffix}.webp`);
  const made = await clean.clone().extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).resize({ width: Math.round((x1 - x0 + 1) * scale) }).webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(file);
  console.log(`${name}-${index + 1}${suffix}.webp ${made.width}x${made.height} (from ${x1 - x0 + 1}x${y1 - y0 + 1})`);
}
