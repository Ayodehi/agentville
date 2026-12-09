// The few things Agentville asks of the desktop it runs on: show a
// notification, open a link in the browser, find Chrome for screenshots. Each
// is chosen here per platform as a plain command, so the choice can be tested
// on any machine; the callers run it.

import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import type { Notice } from "./notify.ts";

export interface Command {
  file: string;
  args: string[];
}

/**
 * Characters that would move text onto another line, or reorder it, are dropped
 * from anything shown, so a notification stays on one line and reads as written.
 * That is the control characters (including next line), the Unicode line and
 * paragraph separators, zero-width characters, and the bidirectional marks:
 * left-to-right, right-to-left and Arabic letter marks, and the embedding,
 * override and isolate controls.
 */
const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g, " ");

/** AppleScript string literal: only quotes and backslashes need escaping. */
function appleScriptString(text: string): string {
  return `"${oneLine(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Notification servers on Linux may read the body as simple markup, so <, > and & are written as entities. */
function markupText(text: string): string {
  return oneLine(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The command that raises a notification, or null where there is no known way. */
export function notificationCommand(notice: Notice, platform: NodeJS.Platform = process.platform): Command | null {
  const title = notice.title.slice(0, 100);
  const body = notice.body.slice(0, 200);
  if (platform === "darwin") {
    return { file: "/usr/bin/osascript", args: ["-e", `display notification ${appleScriptString(body)} with title ${appleScriptString(title)} sound name "Glass"`] };
  }
  if (platform === "linux") {
    // notify-send (libnotify) talks to whichever notification daemon the desktop runs.
    // The sound hint is a freedesktop sound name; servers without sound ignore it.
    // "--" so a title that starts with a dash is not read as an option.
    return {
      file: "notify-send",
      args: ["--app-name=Agentville", "--hint=string:sound-name:message-new-instant", "--", oneLine(title), markupText(body)],
    };
  }
  return null;
}

/** The command that opens a link, or a file, in the default browser, or null where there is no known way. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): Command | null {
  if (platform === "darwin") return { file: "open", args: [url] };
  if (platform === "linux") return { file: "xdg-open", args: [url] };
  return null;
}

/**
 * Why no browser can be opened here, or null if it can be tried. On Linux
 * without a display, xdg-open either fails or falls back to a text browser in
 * the terminal, which would then be reported as a browser having opened.
 */
export function whyNoBrowser(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string | null {
  if (platform === "darwin") return null;
  if (platform === "linux") {
    if (env.DISPLAY || env.WAYLAND_DISPLAY) return null;
    return "no graphical session: neither DISPLAY nor WAYLAND_DISPLAY is set";
  }
  return `no way to open a browser is known on ${platform}`;
}

/**
 * Whether what is given to the opener may stay on show to other accounts. On a
 * desktop without a helper it knows, xdg-open runs the browser itself with the
 * link as an argument, and /proc shows that argument to every account for as
 * long as the browser runs. macOS's open hands the link over and exits.
 */
export const openerShowsArguments = (platform: NodeJS.Platform = process.platform): boolean => platform === "linux";

/**
 * A page that goes straight to a link, for openers that would otherwise show
 * the link in their arguments. `replace` keeps the page itself out of the
 * browser's history; the plain link is for a browser with scripts off.
 */
export function forwardingPage(url: string): string {
  const inScript = JSON.stringify(url).replace(/</g, "\\u003c");
  const inMarkup = url.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return `<!doctype html>\n<meta charset="utf-8">\n<title>Agentville</title>\n<script>location.replace(${inScript});</script>\n<p><a href="${inMarkup}">Open the village</a></p>\n`;
}

/**
 * Why a command could not be run, in words that never repeat its arguments.
 * Node's own error message includes the whole command line, and for pairing
 * that line carries the key.
 */
export function failureReason(file: string, error: unknown): string {
  const { code, status, signal } = (error ?? {}) as { code?: unknown; status?: unknown; signal?: unknown };
  if (code === "ENOENT") return `${file} is not installed`;
  // execFile's callback reports a failed exit as a numeric `code`; spawn's exit event and execFileSync use `status`.
  if (typeof code === "number") return `${file} exited with status ${code}`;
  if (typeof status === "number") return `${file} exited with status ${status}`;
  if (typeof signal === "string") return `${file} was stopped by ${signal}`;
  return `${file} could not be run`;
}

/** Where to look for Chrome (or Chromium) for headless screenshots, in order. Bare names are looked up on the PATH. */
export function chromeCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "darwin") return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  if (platform === "linux") return ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];
  return [];
}

/** Whether a path is a file this process may run. A directory, or a file without the x bit, would fail only when spawned. */
export function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function onPath(name: string, env: NodeJS.ProcessEnv, canRun: (path: string) => boolean): string | null {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (dir && canRun(join(dir, name))) return join(dir, name);
  }
  return null;
}

/**
 * The Chrome to take screenshots with, or why there is none. AGENTVILLE_CHROME,
 * if set, is a path (relative ones to the working directory) or a bare name on
 * the PATH, and has to be runnable: a
 * wrong value is reported rather than quietly passed over for another Chrome.
 */
export function findChrome(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  canRun: (path: string) => boolean = runnable,
): { chrome: string } | { problem: string } {
  if (env.AGENTVILLE_CHROME) {
    // A bare name is a program on the PATH, like the built-in candidates; anything with a slash is a path.
    const wanted = env.AGENTVILLE_CHROME;
    const chosen = wanted.includes("/") ? resolve(wanted) : onPath(wanted, env, canRun);
    if (chosen && canRun(chosen)) return { chrome: chosen };
    return { problem: `AGENTVILLE_CHROME is set to ${env.AGENTVILLE_CHROME}, which is not a program that can be run` };
  }
  for (const candidate of chromeCandidates(platform)) {
    if (candidate.includes("/")) {
      if (canRun(candidate)) return { chrome: candidate };
      continue;
    }
    const found = onPath(candidate, env, canRun);
    if (found) return { chrome: found };
  }
  return { problem: "Could not find Google Chrome or Chromium. Install one, or set AGENTVILLE_CHROME to its path." };
}
