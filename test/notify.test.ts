import assert from "node:assert/strict";
import { test } from "node:test";
import { DesktopNotifier, NOTIFY_AFTER_MS, waitingNotice, WaitWatch, type Runner } from "../hub/notify.ts";
import type { Agent } from "../shared/events.ts";

function agent(id: string, extra: Partial<Agent> = {}): Agent {
  return {
    id,
    sessionId: id.split(":")[0]!,
    kind: "main",
    agentType: "main",
    name: `${id}-session`,
    project: "api",
    cwd: "/p/api",
    parentId: null,
    status: "working",
    currentAction: null,
    environment: "work",
    focus: null,
    nickname: "Bram",
    statusLine: null,
    task: null,
    startedAt: 0,
    lastEventAt: 0,
    endedAt: null,
    ...extra,
  };
}

test("a wait is noticed when it starts and timed when it ends", () => {
  const watch = new WaitWatch();
  assert.equal(watch.observe(agent("a"), 0), null);
  assert.equal(watch.observe(agent("a", { status: "waiting" }), 1000)?.type, "started");
  assert.equal(watch.observe(agent("a", { status: "waiting" }), 2000), null, "still the same wait");
  const ended = watch.observe(agent("a", { status: "working" }), 13_400);
  assert.equal(ended?.type, "ended");
  assert.equal(ended?.seconds, 12);
  assert.equal(watch.observe(agent("a", { status: "idle" }), 14_000), null);
});

test("the user is told once, and only about waits that last", () => {
  const watch = new WaitWatch();
  watch.observe(agent("quick", { status: "waiting" }), 0);
  watch.observe(agent("slow", { status: "waiting" }), 0);
  assert.deepEqual(watch.due(NOTIFY_AFTER_MS - 1), []);
  watch.observe(agent("quick", { status: "working" }), 1000); // answered at once
  assert.deepEqual(watch.due(NOTIFY_AFTER_MS).map((a) => a.id), ["slow"]);
  assert.deepEqual(watch.due(NOTIFY_AFTER_MS + 60_000), [], "not repeated for the same wait");
  // A new wait by the same agent is told again.
  watch.observe(agent("slow", { status: "working" }), 70_000);
  watch.observe(agent("slow", { status: "waiting" }), 80_000);
  assert.deepEqual(watch.due(80_000 + NOTIFY_AFTER_MS).map((a) => a.id), ["slow"]);
});

test("an agent that leaves while waiting ends its wait", () => {
  const watch = new WaitWatch();
  watch.observe(agent("a", { status: "waiting" }), 0);
  assert.equal(watch.forget("a", 5000)?.seconds, 5);
  assert.equal(watch.forget("a", 6000), null);
  assert.deepEqual(watch.due(60_000), []);
});

test("the notice says who is waiting and for what", () => {
  const waiting = agent("a", { status: "waiting", currentAction: { tool: "Bash", text: "Needs permission: delete files", activity: null, startedAt: 0 } });
  assert.deepEqual(waitingNotice(waiting, undefined, "Work"), { title: "Bram (api) needs you", body: "Needs permission: delete files · Work" });
  const helper = agent("a:h1", { kind: "subagent", nickname: null, name: "find the hooks", status: "waiting" });
  const notice = waitingNotice(helper, agent("a"), "Work");
  assert.equal(notice.title, "A helper of Bram (api) needs you");
  assert.equal(notice.body, "Waiting for your answer · Work");
  assert.equal(waitingNotice(helper, agent("a"), "Work", "Needs permission: push").body, "Needs permission: push · Work");
});

/** A desktop that ends every notification the given way, keeping what it was asked to run. */
function fakeDesktop(ending: unknown): { run: Runner; ran: string[][]; logged: string[]; notifier: DesktopNotifier } {
  const ran: string[][] = [];
  const logged: string[] = [];
  const run: Runner = (file, args, done) => {
    ran.push([file, ...args]);
    done(ending);
  };
  return { run, ran, logged, notifier: new DesktopNotifier(run, "linux", (line) => logged.push(line)) };
}

const secret = { title: "Bram (api) needs you", body: "Needs permission: run curl -H 'Authorization: Bearer sk-SECRET' · Work" };

test("a notification runs the platform's command and a working notifier is not logged", () => {
  const desktop = fakeDesktop(null);
  desktop.notifier.show(secret);
  desktop.notifier.show(secret);
  assert.equal(desktop.ran.length, 2);
  assert.equal(desktop.ran[0]![0], "notify-send");
  assert.ok(desktop.ran[0]!.includes(secret.body));
  assert.deepEqual(desktop.logged, []);
});

test("a missing notifier is reported once, with how to install it, and not tried again", () => {
  const desktop = fakeDesktop(Object.assign(new Error("spawn notify-send ENOENT"), { code: "ENOENT" }));
  desktop.notifier.show(secret);
  desktop.notifier.show(secret);
  assert.equal(desktop.ran.length, 1);
  assert.equal(desktop.logged.length, 1);
  assert.ok(desktop.logged[0]!.includes("notify-send was not found") && desktop.logged[0]!.includes("libnotify"));
});

test("a notifier that runs but fails is reported once by its exit status, never by the notice's text", () => {
  // execFile's callback shape: a numeric `code` for the exit status, and no `status`.
  const desktop = fakeDesktop(Object.assign(new Error(`Command failed: notify-send -- ${secret.title} ${secret.body}`), { code: 1, killed: false, signal: null }));
  desktop.notifier.show(secret);
  desktop.notifier.show(secret);
  assert.equal(desktop.ran.length, 2, "a failure that is not a missing program does not stop later notices");
  assert.equal(desktop.logged.length, 1, "but it is only said once");
  assert.ok(desktop.logged[0]!.includes("notify-send exited with status 1"));
  assert.ok(!desktop.logged[0]!.includes("SECRET") && !desktop.logged[0]!.includes("Bram"));
});

test("a timed out notifier is reported as stopped, and a later notice is still tried", () => {
  const desktop = fakeDesktop(Object.assign(new Error("Command failed"), { code: null, killed: true, signal: "SIGTERM" }));
  desktop.notifier.show(secret);
  desktop.notifier.show(secret);
  assert.equal(desktop.ran.length, 2);
  assert.ok(desktop.logged[0]!.includes("notify-send was stopped by SIGTERM"));
});

test("where no notifier is known nothing is run", () => {
  const ran: string[][] = [];
  const notifier = new DesktopNotifier((file, args) => void ran.push([file, ...args]), "win32", () => assert.fail("nothing to log"));
  notifier.show(secret);
  assert.deepEqual(ran, []);
});
