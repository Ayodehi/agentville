// Finds the coloured lanterns painted on the festive map, so the village can
// make them twinkle.
//
//   npm run lights [-- <debug.png>]
//
// A lantern is a small, bright, strongly coloured blob in the festive map that
// is not there in the plain winter map it was painted from. Writes
// web/src/village/festiveLights.json: each light's place in the world and its
// colour. Run it again whenever the festive map is replaced.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = { width: 2040, height: 1360 };
/** Worked on at this size: small enough to be quick, large enough that a lantern is several pixels. */
const W = 1752;
const H = 1168;

const COLOURS = { red: 0xff5a4a, gold: 0xffd35a, green: 0x5fe07a, blue: 0x6fb4ff } as const;
type Colour = keyof typeof COLOURS;

async function pixels(file: string): Promise<Buffer> {
  return sharp(join(root, file)).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
}

/** Which lantern colour a pixel is, if it is bright and strongly coloured enough to be one. */
function colourOf(data: Buffer, i: number, strict: boolean): Colour | null {
  const r = data[i * 3]!;
  const g = data[i * 3 + 1]!;
  const b = data[i * 3 + 2]!;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < (strict ? 175 : 140) || (max - min) / max < (strict ? 0.55 : 0.4)) return null;
  const d = max - min;
  const hue = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (hue < 14 || hue > 346) return "red";
  if (hue > 38 && hue < 58 && max > 215) return "gold";
  if (hue > 95 && hue < 160) return "green";
  if (hue > 205 && hue < 250) return "blue";
  return null;
}

const festive = await pixels("web/public/village/map-festive.webp");
const winter = await pixels("web/public/village/map-winter.webp");

// Lantern-coloured in the festive map, and nothing of that colour within a few pixels in the winter one.
const mark = new Array<Colour | null>(W * H).fill(null);
for (let y = 3; y < H - 3; y++) {
  for (let x = 3; x < W - 3; x++) {
    const i = y * W + x;
    const colour = colourOf(festive, i, true);
    if (!colour) continue;
    let before = false;
    for (let dy = -3; dy <= 3 && !before; dy++) for (let dx = -3; dx <= 3; dx++) if (colourOf(winter, i + dy * W + dx, false) === colour) before = true;
    if (!before) mark[i] = colour;
  }
}

// Gather touching pixels of one colour into blobs, and keep the lantern-sized, roundish ones.
const lights: Array<{ x: number; y: number; c: number }> = [];
const seen = new Uint8Array(W * H);
for (let start = 0; start < W * H; start++) {
  const colour = mark[start];
  if (!colour || seen[start]) continue;
  const stack = [start];
  seen[start] = 1;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let x0 = W;
  let x1 = 0;
  let y0 = H;
  let y1 = 0;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % W;
    const y = (i - x) / W;
    n++;
    sx += x;
    sy += y;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    for (const j of [i - 1, i + 1, i - W, i + W]) {
      if (!seen[j] && mark[j] === colour) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (n < 5 || n > 110 || w > 16 || h > 18 || w > h * 2.4 || h > w * 2.8) continue;
  lights.push({ x: Math.round((sx / n / W) * WORLD.width), y: Math.round((sy / n / H) * WORLD.height), c: COLOURS[colour] });
}

lights.sort((a, b) => a.y - b.y || a.x - b.x);
writeFileSync(join(root, "web/src/village/festiveLights.json"), `${JSON.stringify(lights)}\n`);
console.log(`${lights.length} lights`, Object.fromEntries(Object.entries(COLOURS).map(([name, c]) => [name, lights.filter((l) => l.c === c).length])));

// Optionally, the festive map with each light ringed, for checking by eye.
const debug = process.argv[2];
if (debug) {
  const rings = lights.map((l) => `<circle cx="${(l.x / WORLD.width) * W}" cy="${(l.y / WORLD.height) * H}" r="7" fill="none" stroke="#ff00ff" stroke-width="1.5"/>`).join("");
  await sharp(festive, { raw: { width: W, height: H, channels: 3 } })
    .composite([{ input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${rings}</svg>`) }])
    .png()
    .toFile(debug);
  console.log(`saved ${debug}`);
}
