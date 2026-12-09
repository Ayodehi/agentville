// Makes the village's sounds with ElevenLabs, from the list in art/sounds.json.
//
//   npm run sounds -- generate [id...] [--force]
//   npm run sounds -- manifest
//
// The API key is read from .elevenlabs when the script runs. It is only ever
// placed in the request header: never printed, logged or written anywhere.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

interface Sound {
  id: string;
  kind: "loop" | "effect" | "music";
  seconds: number;
  prompt: string;
  /** For a loop: the building (or "pond") it is heard near. None means everywhere. */
  place?: string;
  weather?: string;
  time?: string;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(root, "web/public/village/sounds");
const sounds = JSON.parse(readFileSync(join(root, "art/sounds.json"), "utf8")) as Sound[];
const fileOf = (sound: Sound): string => join(outDir, `${sound.id}.mp3`);
const API = "https://api.elevenlabs.io/v1";
const WORKERS = 2;

async function request(sound: Sound, key: string): Promise<Buffer> {
  const [path, body] =
    sound.kind === "music"
      ? ["/music", { prompt: sound.prompt, music_length_ms: Math.round(sound.seconds * 1000) }]
      : [
          "/sound-generation",
          { text: sound.prompt, duration_seconds: sound.seconds, loop: sound.kind === "loop", prompt_influence: 0.45 },
        ];
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${API}${path}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    const problem = (await response.text()).slice(0, 300);
    if ((response.status === 429 || response.status >= 500) && attempt < 4) {
      await new Promise((done) => setTimeout(done, attempt * 5000));
      continue;
    }
    throw new Error(`${response.status} ${problem}`);
  }
}

function writeManifest(): void {
  const made = sounds
    .filter((sound) => existsSync(fileOf(sound)))
    .map(({ id, kind, seconds, place, weather, time }) => ({ id, kind, seconds, ...(place ? { place } : {}), ...(weather ? { weather } : {}), ...(time ? { time } : {}) }));
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ sounds: made }, null, 2)}\n`);
  console.log(`manifest: ${made.length} of ${sounds.length} sounds`);
}

async function generate(ids: string[], force: boolean): Promise<void> {
  const unknown = ids.filter((id) => !sounds.some((sound) => sound.id === id));
  if (unknown.length > 0) throw new Error(`not in art/sounds.json: ${unknown.join(", ")}`);
  const wanted = sounds.filter((sound) => (ids.length === 0 || ids.includes(sound.id)) && (force || !existsSync(fileOf(sound))));
  if (wanted.length === 0) return console.log("nothing to generate (use --force to redo)");
  const total = (kind: Sound["kind"]): number => wanted.filter((s) => s.kind === kind).reduce((sum, s) => sum + s.seconds, 0);
  console.log(`generating ${wanted.length}: ${wanted.map((s) => s.id).join(", ")}`);
  console.log(`  ${total("loop") + total("effect")}s of sound effects, ${total("music")}s of music`);

  const key = readFileSync(join(root, ".elevenlabs"), "utf8").trim();
  const queue = [...wanted];
  let failed = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let sound = queue.shift(); sound; sound = queue.shift()) {
        try {
          const audio = await request(sound, key);
          writeFileSync(fileOf(sound), audio);
          console.log(`  ${sound.id}: ${Math.round(statSync(fileOf(sound)).size / 1024)} KB`);
        } catch (error) {
          failed++;
          console.error(`  ${sound.id}: FAILED ${(error as Error).message}`);
        }
      }
    }),
  );
  if (failed > 0) process.exitCode = 1;
}

mkdirSync(outDir, { recursive: true });
const [command, ...rest] = process.argv.slice(2);
if (command === "generate") {
  await generate(rest.filter((arg) => !arg.startsWith("--")), rest.includes("--force"));
  writeManifest();
} else if (command === "manifest") {
  writeManifest();
} else {
  console.log("usage: npm run sounds -- generate [id...] [--force] | manifest");
}
