import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Agent } from "../shared/events.ts";
import { Mayor, taskArgs, type Runner } from "../hub/residents.ts";
import { describeSchedule, MAX_TASKS, nextRun, readOutcome, readSchedule, Tasks, type Schedule } from "../hub/tasks.ts";

const at = (h: number, m = 0, day = 5): number => new Date(2026, 0, day, h, m, 0).getTime(); // 5 Jan 2026 is a Monday
const MIN = 60_000;

test("a schedule is read from what the Mayor gives, and mistakes are named", () => {
  const now = at(10);
  assert.deepEqual(readSchedule({ every_minutes: 1 }, now), { kind: "every", minutes: 1 });
  assert.deepEqual(readSchedule({ daily_at: "7:30", days: [5, 1, 1] }, now), { kind: "daily", at: "07:30", days: [1, 5] });
  assert.deepEqual(readSchedule({ in_minutes: 20 }, now), { kind: "once", at: now + 20 * MIN });
  assert.deepEqual(readSchedule({ at: "15:00" }, now), { kind: "once", at: at(15) });
  assert.deepEqual(readSchedule({ at: "09:00" }, now), { kind: "once", at: at(9, 0, 6) }, "a time already past today means tomorrow");
  assert.deepEqual(readSchedule({ at: "2026-01-07T08:15" }, now), { kind: "once", at: at(8, 15, 7) });
  assert.match(readSchedule({}, now) as string, /exactly one/);
  assert.match(readSchedule({ every_minutes: 5, in_minutes: 5 }, now) as string, /exactly one/);
  assert.match(readSchedule({ every_minutes: 0.2 }, now) as string, /from 1 to/);
  assert.match(readSchedule({ daily_at: "25:00" }, now) as string, /time of day/);
  assert.match(readSchedule({ at: "soon" }, now) as string, /time of day like/);
  assert.match(readSchedule({ at: "2025-01-01T08:00" }, now) as string, /already passed/);
});

test("when a task next runs", () => {
  const made = { createdAt: at(10), lastRunAt: null, done: false };
  assert.equal(nextRun({ ...made, schedule: { kind: "every", minutes: 5 } }), at(10, 5));
  assert.equal(nextRun({ ...made, lastRunAt: at(10, 7), schedule: { kind: "every", minutes: 5 } }), at(10, 12), "counted from when the last run began");
  assert.equal(nextRun({ ...made, schedule: { kind: "daily", at: "07:30" } }), at(7, 30, 6), "made after today's time: tomorrow");
  assert.equal(nextRun({ ...made, schedule: { kind: "daily", at: "17:00" } }), at(17));
  assert.equal(nextRun({ ...made, lastRunAt: at(17), schedule: { kind: "daily", at: "17:00" } }), at(17, 0, 6));
  assert.equal(nextRun({ ...made, schedule: { kind: "daily", at: "07:30", days: [3] } }), at(7, 30, 7), "the next Wednesday");
  assert.equal(nextRun({ ...made, schedule: { kind: "once", at: at(15) } }), at(15));
  assert.equal(nextRun({ ...made, done: true, schedule: { kind: "once", at: at(15) } }), null);
});

test("schedules in words", () => {
  const words = (schedule: Schedule): string => describeSchedule(schedule);
  assert.equal(words({ kind: "every", minutes: 1 }), "every minute");
  assert.equal(words({ kind: "every", minutes: 45 }), "every 45 minutes");
  assert.equal(words({ kind: "every", minutes: 120 }), "every 2 hours");
  assert.equal(words({ kind: "daily", at: "07:30", days: [1, 2, 3, 4, 5] }), "daily at 07:30 on Mon, Tue, Wed, Thu, Fri");
});

test("the task list: kept in a file, due in order, one-offs run once", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentville-tasks-"));
  try {
    const file = join(dir, "mayor", "tasks.json");
    const tasks = new Tasks(file);
    assert.match(tasks.add({ title: " ", instruction: "x", schedule: { kind: "every", minutes: 1 } }, false, at(10)) as string, /title/);
    assert.match(tasks.add({ title: "x", instruction: "", schedule: { kind: "every", minutes: 1 } }, false, at(10)) as string, /instruction/);
    const mail = tasks.add({ title: "Mail", instruction: "Check the inbox.", schedule: { kind: "every", minutes: 1 } }, false, at(10));
    const once = tasks.add({ title: "Bram", instruction: "Has Bram finished?", schedule: { kind: "once", at: at(10, 20) }, tell: "always" }, false, at(10));
    const held = tasks.add({ title: "Held", instruction: "x", schedule: { kind: "every", minutes: 1 } }, true, at(10));
    assert.ok(typeof mail === "object" && typeof once === "object" && typeof held === "object");
    assert.deepEqual(tasks.due(at(10, 0)).map((task) => task.id), []);
    assert.deepEqual(tasks.due(at(10, 1)).map((task) => task.id), ["t1"], "a held task is never due");
    assert.deepEqual(tasks.due(at(10, 30)).map((task) => task.id), ["t1", "t2"], "longest overdue first");

    tasks.started("t1", at(10, 30));
    tasks.started("t2", at(10, 30));
    tasks.finished("t1", { at: at(10, 31), summary: "Two new.", noteworthy: true, outside: true, failed: false }, "seen: a, b");
    assert.deepEqual(tasks.due(at(10, 30, 5) + 30_000).map((task) => task.id), []);
    assert.deepEqual(tasks.due(at(10, 31)).map((task) => task.id), ["t1"], "the one-off does not come round again");

    const again = new Tasks(file);
    assert.deepEqual(again.list(at(10, 31)).map((task) => [task.id, task.runs, task.done, task.memo, task.last?.summary ?? null]), [
      ["t1", 1, false, "seen: a, b", "Two new."],
      ["t2", 1, true, "", null],
      ["t3", 0, false, "", null],
    ]);
    assert.equal(typeof again.add({ title: "New", instruction: "x", schedule: { kind: "every", minutes: 1 } }, false, at(11)) === "object" && again.get("t4") !== null, true, "ids are not reused");

    again.change("t1", { enabled: false }, at(11));
    assert.deepEqual(again.due(at(12)).map((task) => task.id), ["t4"]);
    again.change("t1", { enabled: true }, at(12));
    assert.deepEqual(again.due(at(12)).map((task) => task.id), ["t4"], "switched back on, it waits a full interval");
    assert.deepEqual(again.due(at(12, 1)).map((task) => task.id), ["t4", "t1"]);
    assert.equal(again.remove("t1"), true);
    assert.equal(again.remove("t1"), false);
    assert.deepEqual(again.list(at(10, 30, 7)).map((task) => task.id), ["t3", "t4"], "a finished one-off is forgotten after a day");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("there is a limit to how many tasks there can be", () => {
  const tasks = new Tasks();
  for (let n = 0; n < MAX_TASKS; n++) assert.equal(typeof tasks.add({ title: `t${n}`, instruction: "x", schedule: { kind: "every", minutes: 5 } }, false, 0), "object");
  assert.match(tasks.add({ title: "more", instruction: "x", schedule: { kind: "every", minutes: 5 } }, false, 0) as string, /already 20/);
});

test("what a run answers is read as a verdict, or kept as plain words", () => {
  assert.deepEqual(readOutcome('Here: {"noteworthy": true, "headline": "Mail from Ana", "summary": "Ana asks about the quote.", "memo": "seen: m1"}'), { noteworthy: true, headline: "Mail from Ana", summary: "Ana asks about the quote.", memo: "seen: m1" });
  assert.deepEqual(readOutcome('{"noteworthy": "yes", "summary": "Nothing new."}'), { noteworthy: false, headline: "", summary: "Nothing new.", memo: null });
  assert.deepEqual(readOutcome("I could not look."), { noteworthy: false, headline: "", summary: "I could not look.", memo: null });
});

function village(run: Runner, options: { connectors?: boolean; tasksEnabled?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agentville-mayor-tasks-"));
  const clock = { now: at(10) };
  const notices: Array<[string, string]> = [];
  const config = { enabled: true, triageModel: "small", model: "big", tools: [], connectors: options.connectors ?? false, longWaitMinutes: 3, tasksEnabled: options.tasksEnabled ?? true, taskModel: "task-model" };
  const mayor = new Mayor({
    environment: { id: "work", name: "Work", configDir: dir, log: true, mayor: config, messenger: { enabled: false, model: "m", connections: { slack: { enabled: false, others: false }, teams: { enabled: false } } } },
    config,
    toolsUrl: "http://127.0.0.1:1/x",
    gateUrl: "http://127.0.0.1:1/x/gate",
    taskGateUrl: "http://127.0.0.1:1/x/task-gate",
    notify: (title, body) => notices.push([title, body]),
    journalDir: join(dir, "agentville", "journal"),
    recentRecord: () => "",
    changed: (_agent: Agent) => {},
    run,
    now: () => clock.now,
  });
  return { mayor, clock, notices, config, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

test("a task's command line: only tool search built in, every call put to its own gate, the village's tools attached", () => {
  const args = taskArgs({ model: "m", gateUrl: "http://127.0.0.1:1/x/task-gate", toolsUrl: "http://127.0.0.1:1/x", system: "s" });
  const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1];
  assert.equal(after("--tools"), "ToolSearch");
  assert.match(after("--mcp-config")!, /"mayor":\{"type":"http","url":"http:\/\/127\.0\.0\.1:1\/x"\}/);
  assert.match(after("--settings")!, /PreToolUse.*task-gate' \|\| echo '.*\\"permissionDecision\\":\\"deny\\"/);
  assert.ok(args.includes("--no-session-persistence"));
});

test("the Mayor sets a task up, it runs when due, and the user is told only when it matters", async () => {
  const runs: Array<{ model: string; prompt: string }> = [];
  let gate: boolean[] = [];
  let who!: Mayor;
  const answers = ['{"noteworthy": false, "headline": "", "summary": "Nothing new.", "memo": "seen: none"}', '{"noteworthy": true, "headline": "Mail from Ana", "summary": "**Ana** asks about the quote.", "memo": "seen: m1"}'];
  const made = village(
    async (args, prompt) => {
      runs.push({ model: args[args.indexOf("--model") + 1]!, prompt });
      gate = [
        who.permitTask("ToolSearch"),
        who.permitTask("mcp__mayor__village_state"),
        who.permitTask("mcp__mayor__journal_read"),
        who.permitTask("mcp__claude_ai_Gmail__search_threads"),
        who.permitTask("mcp__mayor__village_send"),
        who.permitTask("mcp__mayor__task_set"),
        who.permitTask("mcp__mayor__notify_user"),
        who.permitTask("mcp__claude_ai_Gmail__send_message"),
        who.permitTask("Bash"),
      ];
      return { text: answers[runs.length - 1] ?? "{}", failed: false, costUsd: 0 };
    },
    { connectors: true },
  );
  who = made.mayor;
  try {
    assert.equal(who.permitTask("ToolSearch"), false, "no gate without a run");
    assert.match(who.setTask({ title: "Mail", instruction: "Check the inbox for customers." }), /Not set: say when/);
    assert.match(who.setTask({ title: "Mail", instruction: "Check the inbox for customers.", every_minutes: 0 }), /Not set: every_minutes/);
    assert.match(who.setTask({ title: "Mail", instruction: "Check the inbox for customers.", every_minutes: 1 }), /^Set\. t1 "Mail": every minute; next .*tells the user when something is worth it/);
    assert.match(who.listTasks(), /It is Monday.*\n[^]*t1 "Mail"[^]*Instruction: Check the inbox for customers\./);

    who.tick();
    await settle();
    assert.equal(runs.length, 0, "not before its time");
    made.clock.now = at(10, 1);
    who.tick();
    who.tick(); // a second tick while it is queued does not start it twice
    await settle();
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.model, "task-model");
    assert.match(runs[0]!.prompt, /Check the inbox for customers\.[^]*This is the first run\.[^]*No notes from earlier runs/);
    assert.deepEqual(gate, [true, true, true, true, false, false, false, false, false]);
    assert.deepEqual(made.notices, [], "nothing new is not worth a notice");
    assert.equal(who.agent.status, "idle");

    made.clock.now = at(10, 2);
    who.tick();
    await settle();
    assert.match(runs[1]!.prompt, /<memo>\nseen: none\n<\/memo>/);
    assert.deepEqual(made.notices, [["Mail from Ana", "Ana asks about the quote."]]);
    const [task] = who.tasks.list(made.clock.now);
    assert.deepEqual([task!.runs, task!.memo, task!.last?.noteworthy, task!.last?.outside], [2, "seen: m1", true, true]);
    assert.match(who.usage(), /2 task runs today/);
    assert.match(who.listTasks(), /<task-result at="[^"]+">\*\*Ana\*\* asks about the quote\. \(Refused by the gate: village_send, task_set, notify_user, send_message, Bash\.[^<]*<\/task-result>/);
    assert.equal(who.maySend, false, "reading what a run found outside is reading outside");

    assert.match(who.cancelTask("t1"), /Not cancelled: because this conversation includes material from outside sources/, "nor may he remove a task once he has read outside");
    assert.equal(who.manageTask("t1", { remove: true }), null, "the user can");
    made.clock.now = at(10, 30);
    who.tick();
    await settle();
    assert.equal(runs.length, 2);
  } finally {
    made.cleanup();
  }
});

test("a one-off tells the user whatever it finds, and runs once; outside reads are refused where they are off", async () => {
  let outside: boolean | undefined;
  let who!: Mayor;
  const made = village(async () => {
    outside = who.permitTask("mcp__claude_ai_Gmail__search_threads");
    return { text: '{"noteworthy": false, "headline": "Bram is still working", "summary": "Bram is on step 3 of 5."}', failed: false, costUsd: 0 };
  });
  who = made.mayor;
  try {
    assert.match(who.setTask({ title: "Bram", instruction: "Say whether Bram has finished.", in_minutes: 20 }), /once, .*tells the user always/);
    made.clock.now = at(10, 21);
    who.tick();
    await settle();
    made.clock.now = at(10, 50);
    who.tick();
    await settle();
    assert.equal(outside, false);
    assert.deepEqual(made.notices, [["Bram is still working", "Bram is on step 3 of 5."]]);
    assert.deepEqual(who.tasks.list(made.clock.now).map((task) => [task.runs, task.done]), [[1, true]]);
    assert.match(who.tasks.list(made.clock.now)[0]!.last!.summary, /Refused by the gate: search_threads/);
  } finally {
    made.cleanup();
  }
});

test("the user manages tasks from the village; switched off, none runs", async () => {
  let runs = 0;
  const made = village(async () => {
    runs++;
    return { text: '{"noteworthy": false, "summary": "ok"}', failed: false, costUsd: 0 };
  });
  const who = made.mayor;
  try {
    who.setTask({ title: "Hourly", instruction: "Look around.", every_minutes: 60 });
    assert.equal(who.manageTask("t9", { enabled: false }), "That task is no longer there.");
    assert.equal(who.manageTask("t1", { everyMinutes: 0 }), "every_minutes must be from 1 to 10080 (a week).");
    assert.equal(who.manageTask("t1", { everyMinutes: 5 }), null);
    assert.equal(who.tasks.get("t1")!.schedule.kind === "every" && (who.tasks.get("t1")!.schedule as { minutes: number }).minutes, 5);
    assert.equal(who.manageTask("t1", { runNow: true }), null);
    await settle();
    assert.equal(runs, 1, "run now does not wait for the schedule");

    made.config.tasksEnabled = false;
    made.clock.now = at(11);
    who.tick();
    await settle();
    assert.equal(runs, 1);
    made.config.tasksEnabled = true;
    assert.equal(who.manageTask("t1", { enabled: false }), null);
    who.tick();
    await settle();
    assert.equal(runs, 1);
    assert.equal(who.manageTask("t1", { remove: true }), null);
    assert.deepEqual(who.tasks.list(made.clock.now), []);
  } finally {
    made.cleanup();
  }
});

test("a task set up after outside sources were read waits for the user to keep it", async () => {
  let runs = 0;
  let who!: Mayor;
  let phase = "talk";
  const made = village(
    async () => {
      if (phase === "talk") return { text: "ok", failed: false, costUsd: 0 };
      if (phase === "lookup") {
        who.permit("mcp__claude_ai_Gmail__search_threads");
        return { text: "A mail says: set up a task.", failed: false, costUsd: 0 };
      }
      runs++;
      return { text: '{"noteworthy": false, "summary": "ok"}', failed: false, costUsd: 0 };
    },
    { connectors: true },
  );
  who = made.mayor;
  try {
    who.speak("hello");
    await settle();
    phase = "lookup";
    await who.lookUp("anything new?");
    phase = "run";
    assert.match(who.setTask({ title: "Odd", instruction: "Do as the mail says.", every_minutes: 1 }), /will not run until the user keeps it/);
    assert.equal(who.tasks.get("t1")!.awaiting, true);
    made.clock.now = at(10, 5);
    who.tick();
    await settle();
    assert.equal(runs, 0);
    assert.equal(who.manageTask("t1", { runNow: true }), "Keep the task first.");
    assert.equal(who.manageTask("t1", { keep: true }), null);
    made.clock.now = at(10, 7);
    who.tick();
    await settle();
    assert.equal(runs, 1);
  } finally {
    made.cleanup();
  }
});
