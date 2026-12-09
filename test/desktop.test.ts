import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { chromeCandidates, failureReason, findChrome, forwardingPage, notificationCommand, openCommand, openerShowsArguments, whyNoBrowser } from "../hub/desktop.ts";

const notice = { title: 'Bram (api) needs you', body: 'Needs permission: run "rm -rf build" \\ now · Work' };

test("on macOS a notification is an AppleScript with quotes and backslashes escaped", () => {
  const command = notificationCommand(notice, "darwin");
  assert.deepEqual(command, {
    file: "/usr/bin/osascript",
    args: ["-e", 'display notification "Needs permission: run \\"rm -rf build\\" \\\\ now · Work" with title "Bram (api) needs you" sound name "Glass"'],
  });
});

test("on Linux a notification is notify-send, with the title after -- and the body's markup escaped", () => {
  const command = notificationCommand({ title: "-n <b>Bram</b>", body: "a < b && c > d\nnext line" }, "linux");
  assert.equal(command?.file, "notify-send");
  const args = command!.args;
  assert.ok(args.includes("--app-name=Agentville"));
  const end = args.indexOf("--");
  assert.ok(end >= 0, "options end before the text");
  assert.deepEqual(args.slice(end + 1), ["-n <b>Bram</b>", "a &lt; b &amp;&amp; c &gt; d next line"]);
});

test("line separators and bidirectional marks are dropped from a notification like control characters", () => {
  const sneaky = { title: "Bram\u2028needs you", body: "run ls\u202e\u0085\u2029\u2066\u2069 · Work" };
  const linux = notificationCommand(sneaky, "linux")!.args;
  assert.deepEqual(linux.slice(-2), ["Bram needs you", "run ls      · Work"]);
  const mac = notificationCommand(sneaky, "darwin")!.args[1]!;
  assert.ok(mac.includes('"run ls      · Work"') && mac.includes('"Bram needs you"'));
});

test("direction marks and zero-width characters are dropped from a notification too", () => {
  const sneaky = { title: "Bram\u200eneeds\u200byou", body: "run\u200f ls\u061c\ufeff\u2060 · Work" };
  const linux = notificationCommand(sneaky, "linux")!.args;
  assert.deepEqual(linux.slice(-2), ["Bram needs you", "run  ls    · Work"]);
});

test("a notification's title and body are cut to the same lengths on every platform", () => {
  const long = { title: "t".repeat(300), body: "b".repeat(300) };
  const linux = notificationCommand(long, "linux")!.args;
  assert.equal(linux.at(-2)!.length, 100);
  assert.equal(linux.at(-1)!.length, 200);
  const mac = notificationCommand(long, "darwin")!.args[1]!;
  assert.ok(mac.includes(`"${"b".repeat(200)}"`) && !mac.includes("b".repeat(201)));
  assert.ok(mac.includes(`"${"t".repeat(100)}"`) && !mac.includes("t".repeat(101)));
});

test("where no notifier is known there is no command", () => {
  assert.equal(notificationCommand(notice, "win32"), null);
  assert.equal(notificationCommand(notice, "freebsd"), null);
});

test("a link is opened with open on macOS and xdg-open on Linux", () => {
  const url = "http://localhost:4747/#key=abc";
  assert.deepEqual(openCommand(url, "darwin"), { file: "open", args: [url] });
  assert.deepEqual(openCommand(url, "linux"), { file: "xdg-open", args: [url] });
  assert.equal(openCommand(url, "win32"), null);
});

test("pairing refuses where no browser can open, and only on Linux hides the link from the opener's arguments", () => {
  assert.equal(whyNoBrowser("darwin", {}), null);
  assert.equal(whyNoBrowser("linux", { DISPLAY: ":0" }), null);
  assert.equal(whyNoBrowser("linux", { WAYLAND_DISPLAY: "wayland-0" }), null);
  assert.equal(whyNoBrowser("linux", { TERM: "xterm" }), "no graphical session: neither DISPLAY nor WAYLAND_DISPLAY is set");
  assert.equal(whyNoBrowser("win32", {}), "no way to open a browser is known on win32");
  assert.equal(openerShowsArguments("linux"), true);
  assert.equal(openerShowsArguments("darwin"), false);
});

test("the forwarding page goes to the link and holds it only as a script string and a plain link", () => {
  const link = 'http://localhost:4747/#key=abc"<&';
  const page = forwardingPage(link);
  assert.ok(page.includes('location.replace("http://localhost:4747/#key=abc\\"\\u003c&");'));
  assert.ok(page.includes('href="http://localhost:4747/#key=abc&quot;&lt;&amp;"'));
  assert.equal(page.split(link).length, 1, "the raw link appears nowhere else");
});

test("Chrome is looked for where each platform keeps it", () => {
  assert.deepEqual(chromeCandidates("darwin"), ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
  assert.deepEqual(chromeCandidates("linux"), ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]);
  assert.deepEqual(chromeCandidates("win32"), []);
});

test("AGENTVILLE_CHROME is resolved and checked, and a bad value is reported rather than passed over", () => {
  const present = new Set(["/opt/chrome/chrome", "/usr/bin/chromium", `${process.cwd()}/chrome-linux/chrome`]);
  const canRun = (path: string): boolean => present.has(path);
  const path = { PATH: "/usr/local/bin:/usr/bin" };
  assert.deepEqual(findChrome("linux", { ...path, AGENTVILLE_CHROME: "/opt/chrome/chrome" }, canRun), { chrome: "/opt/chrome/chrome" });
  assert.deepEqual(findChrome("linux", { ...path, AGENTVILLE_CHROME: "./chrome-linux/chrome" }, canRun), { chrome: `${process.cwd()}/chrome-linux/chrome` });
  const wrong = findChrome("linux", { ...path, AGENTVILLE_CHROME: "/opt/chrome" }, canRun);
  assert.ok("problem" in wrong && wrong.problem.includes("AGENTVILLE_CHROME is set to /opt/chrome"));
  assert.deepEqual(findChrome("linux", path, canRun), { chrome: "/usr/bin/chromium" });
  // A bare name is looked up on the PATH, not taken relative to the working directory.
  const beta = new Set(["/usr/bin/google-chrome-beta"]);
  assert.deepEqual(findChrome("linux", { ...path, AGENTVILLE_CHROME: "google-chrome-beta" }, (p) => beta.has(p)), { chrome: "/usr/bin/google-chrome-beta" });
  const nope = findChrome("linux", { ...path, AGENTVILLE_CHROME: "google-chrome-beta" }, canRun);
  assert.ok("problem" in nope && nope.problem.includes("AGENTVILLE_CHROME is set to google-chrome-beta"));
  assert.deepEqual(findChrome("darwin", {}, canRun), { problem: "Could not find Google Chrome or Chromium. Install one, or set AGENTVILLE_CHROME to its path." });
  assert.deepEqual(findChrome("darwin", {}, () => true), { chrome: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
});

test("a failed opener is described without its arguments, which can hold the pairing key", () => {
  const key = "c897ac17bfbe3fd4feffd48d6deeae9f6a99b1280559b107";
  const link = `http://localhost:4747/#key=${key}`;
  const caught = (file: string, args: string[]): unknown => {
    try {
      execFileSync(file, args, { stdio: "ignore" });
    } catch (error) {
      return error;
    }
    assert.fail(`${file} was expected to fail`);
  };
  const missing = caught("agentville-no-such-opener", [link]);
  assert.equal(failureReason("agentville-no-such-opener", missing), "agentville-no-such-opener is not installed");
  // An opener that runs and fails is where node's own message gives the key away (xdg-open without a desktop).
  const failed = caught(process.execPath, ["-e", "process.exit(3)", link]);
  assert.ok(String((failed as Error).message).includes(key), "node's own message carries the arguments");
  assert.equal(failureReason("xdg-open", failed), "xdg-open exited with status 3");
  assert.equal(failureReason("xdg-open", {}), "xdg-open could not be run");
  // execFile's callback: the exit status is a numeric `code`, with no `status`.
  assert.equal(failureReason("notify-send", Object.assign(new Error("Command failed"), { code: 1 })), "notify-send exited with status 1");
  assert.equal(failureReason("notify-send", Object.assign(new Error("timed out"), { code: null, killed: true, signal: "SIGTERM" })), "notify-send was stopped by SIGTERM");
});
