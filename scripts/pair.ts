// Pairs a browser with the hub: opens the village with the key that lets the
// page answer, approve and change things. The key is not printed, so it does
// not end up in a terminal's scrollback or a pasted log.
//
//   npm run pair

import { spawn, type ChildProcess } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HUB_PORT } from "../shared/events.ts";
import { failureReason, forwardingPage, openCommand, openerShowsArguments, whyNoBrowser } from "../hub/desktop.ts";
import { KEY_FILE, loadKey, pairingLink } from "../hub/pageKey.ts";

/**
 * How long the browser has to read the forwarding page before it is removed.
 * A browser that was not running takes a few seconds to start. The page sits
 * beside the key file, with the key file's permissions, so one left behind by
 * a killed run gives away nothing the key file does not.
 */
const PAGE_LIFETIME_MS = 10_000;
const PAGE_FILE = join(dirname(KEY_FILE), "pair.html");

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Null once the opener has run, or why it did not. Exiting cleanly and still
 * running when the time is up both count: xdg-open without a desktop helper
 * keeps running for as long as the browser does.
 */
function outcome(child: ChildProcess, file: string): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), PAGE_LIFETIME_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve(failureReason(file, error));
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve(code === 0 ? null : failureReason(file, { status: code, signal }));
    });
  });
}

const removePage = (): void => rmSync(PAGE_FILE, { force: true });
// Ctrl-C or a termination while the page is on show must not leave it, and the key in it, behind.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    removePage();
    process.exit(130);
  });
}

const link = pairingLink(HUB_PORT, loadKey());
let problem = whyNoBrowser();
let page: string | null = null;
if (!problem) {
  const opener = openCommand(link)!;
  if (openerShowsArguments()) {
    // Not in the system's temp folder: a browser installed as a snap sees its own.
    page = PAGE_FILE;
    removePage();
    writeFileSync(page, forwardingPage(link), { mode: 0o600 });
    console.log("Opening the village in your browser. This waits a few seconds before it tidies up.");
  }
  // Detached, so the browser outlives this script and Ctrl-C here does not close it.
  const child = spawn(opener.file, [page ?? link], { detached: true, stdio: "ignore" });
  child.unref();
  const started = Date.now();
  problem = await outcome(child, opener.file);
  if (page && !problem) await sleep(PAGE_LIFETIME_MS - (Date.now() - started));
  if (page) removePage();
}
if (!problem) {
  console.log("Opened the village in your default browser. That browser can now answer and approve.");
} else {
  // Still without printing the key, or telling the user to: it is only for a browser on this machine.
  console.error(`Could not open a browser (${problem}).`);
  console.error("Run this again from a terminal inside a desktop session on the machine the hub runs on,");
  console.error(`or open http://localhost:${HUB_PORT}/#key=<the key> in a browser there yourself, where <the key> is the contents of ${KEY_FILE}.`);
  process.exit(1);
}
