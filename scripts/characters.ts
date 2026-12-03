// Character art pipeline.
//
//   npm run characters -- generate [id...] [--portrait] [--force]
//   npm run characters -- slice [id...]
//
// `generate` asks Higgsfield for each roster character's pose sheet and saves
// it under art/characters/raw. It costs credits, so it skips any that exist.
// `slice` turns raw sheets into the fixed-size sheets the village loads.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = join(root, "art/characters/raw");

export interface RosterEntry {
  id: string;
  name: string;
  pool: string;
  description: string;
}

function roster(): RosterEntry[] {
  return JSON.parse(readFileSync(join(root, "art/roster.json"), "utf8")) as RosterEntry[];
}

function pick(ids: string[]): RosterEntry[] {
  const all = roster();
  if (ids.length === 0) return all;
  const chosen = all.filter((entry) => ids.includes(entry.id));
  const unknown = ids.filter((id) => !all.some((entry) => entry.id === id));
  if (unknown.length > 0) throw new Error(`Not in art/roster.json: ${unknown.join(", ")}`);
  return chosen;
}

async function generateOne(entry: RosterEntry, portrait: boolean, force: boolean): Promise<void> {
  const out = join(RAW_DIR, portrait ? `${entry.id}-portrait.png` : `${entry.id}.png`);
  if (existsSync(out) && !force) {
    console.log(`skip ${entry.id}: ${out} exists`);
    return;
  }
  const template = readFileSync(
    join(root, portrait ? "art/character-portrait-prompt.txt" : "art/character-sheet-prompt.txt"),
    "utf8",
  );
  const prompt = template.replace("CHARACTER", entry.description);
  const args = [
    "generate", "create", "gpt_image_2_6",
    "--prompt", prompt,
    "--aspect_ratio", portrait ? "1:1" : "3:4",
    "--resolution", "1k",
    "--quality", "high",
    "--background", "transparent",
    "--wait", "--wait-timeout", "10m", "--json",
  ];
  // The first approved sheet keeps later ones in the same grid, size and style.
  const reference = join(root, "art/characters/reference.png");
  if (!portrait && existsSync(reference)) args.push("--image", reference);

  const { stdout } = await run("higgsfield", args, { maxBuffer: 16 * 1024 * 1024 });
  const parsed = JSON.parse(stdout) as unknown;
  const job = (Array.isArray(parsed) ? parsed[0] : parsed) as { status?: string; result_url?: string };
  if (!job.result_url) throw new Error(`${entry.id}: no result (status ${job.status ?? "unknown"})`);
  const response = await fetch(job.result_url);
  if (!response.ok) throw new Error(`${entry.id}: download failed (${response.status})`);
  writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  console.log(`saved ${out}`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = new Set(rest.filter((arg) => arg.startsWith("--")));
  const ids = rest.filter((arg) => !arg.startsWith("--"));

  if (command === "generate") {
    mkdirSync(RAW_DIR, { recursive: true });
    // The Higgsfield plan runs at most four jobs at once; more are refused.
    const queue = pick(ids);
    const results: PromiseSettledResult<void>[] = [];
    const worker = async (): Promise<void> => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        results.push(...(await Promise.allSettled([generateOne(entry, flags.has("--portrait"), flags.has("--force"))])));
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    for (const result of results) if (result.status === "rejected") console.error(String(result.reason));
    if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
    return;
  }
  if (command === "slice") {
    const { sliceAll } = await import("./sliceCharacters.ts");
    await sliceAll(pick(ids), roster());
    return;
  }
  console.error("usage: npm run characters -- generate|slice [id...] [--portrait] [--force]");
  process.exitCode = 1;
}

await main();
