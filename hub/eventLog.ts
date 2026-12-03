// Optional raw log of every hook event, for debugging and for building test
// fixtures. Off by default because it contains prompts, tool inputs and tool
// outputs from real sessions. Enable with AGENTVILLE_LOG_EVENTS=1.
// Written to data/events.jsonl (gitignored), readable only by the owner.

import { appendFile, chmod, mkdir, rename, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ENABLED = process.env.AGENTVILLE_LOG_EVENTS === "1";
const MAX_BYTES = 50 * 1024 * 1024;
const dataDir = fileURLToPath(new URL("../data", import.meta.url));
const logPath = join(dataDir, "events.jsonl");

let bytes = 0;
let ready: Promise<void> | undefined;
let chain: Promise<void> = Promise.resolve();

async function prepare(): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  try {
    bytes = (await stat(logPath)).size;
    await chmod(logPath, 0o600);
  } catch {
    bytes = 0;
  }
}

async function append(line: string): Promise<void> {
  await (ready ??= prepare());
  // Keep one previous file so the log cannot grow without bound.
  if (bytes + line.length > MAX_BYTES) {
    await rename(logPath, `${logPath}.1`).catch(() => {});
    bytes = 0;
  }
  await appendFile(logPath, line, { mode: 0o600 });
  bytes += Buffer.byteLength(line);
}

/** True when AGENTVILLE_LOG_EVENTS=1. An environment can still opt out with "log": false. */
export const LOGGING = ENABLED;

export function logEvent(receivedAt: number, event: unknown): void {
  if (!ENABLED) return;
  const line = `${JSON.stringify({ receivedAt, event })}\n`;
  chain = chain.then(() => append(line)).catch((err) => console.error("event log:", err.message));
}
