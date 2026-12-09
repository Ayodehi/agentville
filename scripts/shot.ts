// Takes a screenshot of a page in headless Chrome after letting it run for a
// while in real time, so animation is visible. Used to check the village
// without a person looking at it.
//
//   npm run shot -- <output.png> [path=/] [waitMs=5000] [js to evaluate first]
//
// The optional JavaScript runs in the page before the capture, and its result
// is printed; use it to press keys or read state. If it returns a PNG data
// URL, that image is saved instead of a screenshot.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { failureReason, findChrome } from "../hub/desktop.ts";
import { HUB_PORT } from "../shared/events.ts";

const [output, path = "/", wait = "5000", script] = process.argv.slice(2);
if (!output) {
  console.error("Usage: npm run shot -- <output.png> [path] [waitMs] [js]");
  process.exit(1);
}

const found = findChrome();
if ("problem" in found) {
  console.error(found.problem);
  process.exit(1);
}
const DEBUG_PORT = 9333;
const DATA_URL = "data:image/png;base64,";
let savedFromScript = false;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const profile = mkdtempSync(join(tmpdir(), "agentville-shot-"));
/** Set if Chrome could not be started or stopped, so the wait for it, and the capture after it, end at once. */
let chromeGone: string | null = null;
/** Rejects when Chrome stops, so a request that will never be answered does not wait forever. */
let stopWaiting: (error: Error) => void = () => {};
const chromeStopped = new Promise<never>((_, reject) => (stopWaiting = reject));
chromeStopped.catch(() => {});
const markGone = (reason: string): void => {
  chromeGone ??= reason;
  stopWaiting(new Error(`Chrome stopped: ${chromeGone}`));
};
const chrome = spawn(
  found.chrome,
  [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    "--window-size=1440,900",
    "--hide-scrollbars",
    "--no-first-run",
    "--autoplay-policy=no-user-gesture-required", // so sound can be checked without a click
    "about:blank",
  ],
  { stdio: "ignore" },
);
// Without a listener a failed spawn throws from the event loop, past the cleanup below.
chrome.on("error", (error) => markGone(failureReason(found.chrome, error)));
chrome.on("exit", (code, signal) => markGone(failureReason(found.chrome, { status: code, signal })));

async function pageSocketUrl(): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (chromeGone) throw new Error(`Chrome did not start: ${chromeGone}`);
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()) as Array<{
        type: string;
        webSocketDebuggerUrl: string;
      }>;
      const page = targets.find((target) => target.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    await sleep(200);
  }
  throw new Error("Chrome did not start");
}

try {
  const ws = new WebSocket(await pageSocketUrl());
  await Promise.race([new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject)), chromeStopped]);

  let nextId = 1;
  const pending = new Map<number, (result: Record<string, unknown>) => void>();
  const errors: string[] = [];
  ws.on("message", (data) => {
    const message = JSON.parse(String(data)) as {
      id?: number;
      method?: string;
      result?: Record<string, unknown>;
      params?: { exceptionDetails?: { text?: string; exception?: { description?: string } } };
    };
    if (message.id !== undefined) pending.get(message.id)?.(message.result ?? {});
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params?.exceptionDetails;
      errors.push(details?.exception?.description ?? details?.text ?? "unknown error");
    }
  });
  const send = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    Promise.race([
      new Promise<Record<string, unknown>>((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      }),
      chromeStopped,
    ]);

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.navigate", { url: `http://localhost:${HUB_PORT}${path}` });
  await sleep(Number(wait));

  if (script) {
    const result = (await send("Runtime.evaluate", { expression: script, returnByValue: true, awaitPromise: true })) as {
      result?: { value?: unknown };
    };
    const value = result.result?.value;
    // A script that returns an image saves that image instead of a screenshot.
    if (typeof value === "string" && value.startsWith(DATA_URL)) {
      writeFileSync(output, Buffer.from(value.slice(DATA_URL.length), "base64"));
      console.log(`saved ${output} (from script)`);
      ws.close();
      savedFromScript = true;
    } else {
      console.log("script result:", JSON.stringify(value));
      await sleep(600);
    }
  }

  if (!savedFromScript) {
    const shot = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
    writeFileSync(output, Buffer.from(shot.data, "base64"));
    console.log(`saved ${output}`);
    ws.close();
  }
  if (errors.length > 0) console.log(`page errors:\n${errors.join("\n")}`);
} finally {
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
