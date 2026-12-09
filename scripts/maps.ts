// Puts a rendered map into the village as the painting for one look.
//
//   npm run map -- <render.png> <look>
//
// The renders are 16 MB PNGs; the village loads them as WebP at a quality
// where the difference cannot be seen, about a fifth of the size. Keep the
// PNG: it is what the next re-render starts from (art/drafts/ is not in git).

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { isLook, LOOKS } from "../shared/season.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [render, look] = process.argv.slice(2);
if (!render || !look || !isLook(look)) {
  console.error(`Usage: npm run map -- <render.png> <${LOOKS.join("|")}>`);
  process.exit(1);
}
const file = join(root, `web/public/village/map-${look}.webp`);
const made = await sharp(render).webp({ quality: 92, effort: 6 }).toFile(file);
console.log(`map-${look}.webp ${made.width}x${made.height}, ${(made.size / 1e6).toFixed(1)} MB`);
