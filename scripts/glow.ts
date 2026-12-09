// Makes each map's lamplight: a picture, black but for what the painting shows
// as lit (windows, lanterns, the forge's fire), with a soft halo round each.
// After dark the village draws it over the dimmed map, and the windows shine.
//
//   npm run glow [-- <preview folder>]
//
// Lamplight is bright, warm yellow on the walls of a building: the paintings
// show every window lit. Roofs, roads and autumn leaves can be that colour too,
// so only the walls (and the whole of a tower, and the village gate) are
// searched. Writes web/public/village/glow-<look>.webp. Run it again whenever
// a map is replaced. With a folder, also saves how each map will look at night.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { LOOKS } from "../shared/season.ts";
import { NIGHT_TINT } from "../shared/daylight.ts";
import { BUILDINGS, VILLAGE_GATE, WORLD } from "../web/src/village/villageData.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** A quarter of the map's size: the glow is soft, so it needs no more. */
const W = 1752;
const H = 1168;
const toWorld = WORLD.width / W;

/** Where lamplight is looked for, in world pixels. */
const PLACES = [
  ...BUILDINGS.map((b) => ({ x0: b.x - b.w / 2 - 6, x1: b.x + b.w / 2 + 6, y0: b.y - b.h * (b.shape === "tower" ? 0.8 : 0.5), y1: b.y + 8 })),
  { x0: VILLAGE_GATE.x - 70, x1: VILLAGE_GATE.x + 20, y0: VILLAGE_GATE.y - 40, y1: VILLAGE_GATE.y + 14 },
];
const inPlace = (x: number, y: number): boolean => PLACES.some((p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1);

/** How lit a pixel is, 0 to 1: bright, and yellow to orange rather than white, brown or red. */
function lit(r: number, g: number, b: number): number {
  if (r < 228 || g < 150 || b > 175 || r - b < 85 || g - b < 40) return 0;
  return Math.min(1, (g - 150) / 50);
}

const preview = process.argv[2];
for (const look of LOOKS) {
  const map = await sharp(join(root, `web/public/village/map-${look}.webp`)).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const core = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!inPlace(x * toWorld, y * toWorld)) continue;
      const i = (y * W + x) * 3;
      const amount = lit(map[i]!, map[i + 1]!, map[i + 2]!);
      for (let c = 0; c < 3; c++) core[i + c] = Math.round(map[i + c]! * amount);
    }
  }
  const raw = { raw: { width: W, height: H, channels: 3 as const } };
  // A speck is a highlight, not a lamp: a slight blur and a threshold drops them and keeps windows.
  const solid = await sharp(core, raw).blur(1.2).raw().toBuffer();
  for (let i = 0; i < solid.length; i += 3) if (solid[i]! < 120) solid[i] = solid[i + 1] = solid[i + 2] = 0;
  const halo = await sharp(solid, raw).blur(14).raw().toBuffer();
  const wide = await sharp(solid, raw).blur(40).raw().toBuffer();
  const glow = Buffer.alloc(W * H * 3);
  for (let i = 0; i < glow.length; i++) glow[i] = Math.min(255, Math.round(solid[i]! * 0.5 + halo[i]! * 1.3 + wide[i]! * 1.3));
  const made = await sharp(glow, raw).webp({ quality: 82, effort: 6 }).toFile(join(root, `web/public/village/glow-${look}.webp`));
  console.log(`glow-${look}.webp ${(made.size / 1e3).toFixed(0)} kB`);

  if (preview) {
    const night = Buffer.alloc(W * H * 3);
    const tint = [(NIGHT_TINT >> 16) & 255, (NIGHT_TINT >> 8) & 255, NIGHT_TINT & 255];
    for (let i = 0; i < night.length; i++) night[i] = Math.min(255, Math.round((map[i]! * tint[i % 3]!) / 255 + glow[i]!));
    await sharp(night, raw).png().toFile(join(preview, `night-${look}.png`));
  }
}
