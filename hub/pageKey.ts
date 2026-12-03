// The key that pairs a browser with the hub.
//
// Anything that can reach the hub's port can load the village and watch. To
// answer, approve or change anything, a request must also carry this key. It
// is kept in a file only the user can read and is handed to a browser once, in
// the link the hub prints when it starts; the page then keeps it. So another
// account on the same machine, or a program that merely knows the port, can
// look but cannot act. A program running as the user can read the file, and
// nothing here is meant to stop that.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const KEY_FILE = fileURLToPath(new URL("../data/page-key", import.meta.url));
export const KEY_HEADER = "x-agentville-key";

/** The key in a file, made on first use. */
export function loadKey(file = KEY_FILE): string {
  try {
    const kept = readFileSync(file, "utf8").trim();
    if (/^[a-f0-9]{48}$/.test(kept)) return kept;
  } catch {
    // none yet
  }
  const key = randomBytes(24).toString("hex");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return key;
}

/** Whether what a request carries is the key. */
export function keyMatches(given: unknown, key: string): boolean {
  if (typeof given !== "string" || given.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

/** The link that pairs a browser: the key rides in the fragment, which is never sent to a server or kept in its logs. */
export const pairingLink = (port: number, key: string): string => `http://localhost:${port}/#key=${key}`;
