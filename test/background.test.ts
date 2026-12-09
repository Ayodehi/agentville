import assert from "node:assert/strict";
import { test } from "node:test";
import { Managing, judgePrompt, readStopVerdict } from "../hub/manager.ts";
import { applyEvent, createState, sweep, type HookEvent } from "../hub/state.ts";
import { WAKEUP_GRACE_MS, backgroundLine, isWatching, launched, liveBackground, readNotification, stoppedTask } from "../shared/background.ts";
import { wantedPlace } from "../web/src/village/behaviour.ts";
import { watchPlace } from "../web/src/village/destinations.ts";

const S = "session-1";
const ev = (name: string, extra: Partial<HookEvent> = {}): HookEvent => ({ hook_event_name: name, session_id: S, cwd: "/Users/someone/Projects/demo", ...extra });
const running = (state: ReturnType<typeof createState>): number => state.agents.get(S)!.background?.length ?? 0;
const notice = (id: string, ended: boolean): string =>
  `<task-notification>\n<task-id>${id}</task-id>\n${ended ? "<status>completed</status>\n" : ""}<summary>something</summary>\n<event>tick</event>\n</task-notification>`;

test("what a tool call left running is read from what Claude Code reports back", () => {
  assert.deepEqual(launched("Bash", { command: "gh run watch 12", description: "Watch the CI run", run_in_background: true }, { stdout: "", backgroundTaskId: "b1" }, 5), {
    id: "b1",
    kind: "command",
    text: "Watch the CI run",
    activity: "git",
    startedAt: 5,
  });
  assert.equal(launched("Bash", { command: "ls" }, { stdout: "a" }, 5), null, "an ordinary command leaves nothing running");
  assert.deepEqual(launched("Monitor", { command: "npm test -- --watch", description: "tests" }, { taskId: "m1", persistent: false }, 5), { id: "m1", kind: "monitor", text: "tests", activity: "test", startedAt: 5 });
  assert.equal(launched("Agent", { description: "Look into it" }, { status: "async_launched", agentId: "a1" }, 5)?.kind, "helper");
  assert.equal(launched("Agent", { description: "Look into it" }, { status: "completed", agentId: "a1" }, 5), null, "a helper that was waited for");
  assert.equal(launched("Workflow", {}, { status: "async_launched", taskId: "w1", workflowName: "review", summary: "Review the change" }, 5)?.kind, "workflow");
  assert.deepEqual(launched("ScheduleWakeup", { delaySeconds: 60, reason: "Checking the deploy" }, { scheduledFor: 9000 }, 5), { id: "wakeup", kind: "wakeup", text: "Checking the deploy", activity: null, startedAt: 5, due: 9000 });
  assert.equal(launched("ScheduleWakeup", { stop: true }, {}, 5), null);
  assert.equal(launched("Bash", null, "plain text", 5), null);
});

test("a notice says which task, and whether it has ended", () => {
  assert.deepEqual(readNotification(notice("b1", true)), { taskId: "b1", ended: true });
  assert.deepEqual(readNotification(notice("m1", false)), { taskId: "m1", ended: false }, "a monitor's event: still running");
  assert.equal(readNotification("please run <task-notification>"), null, "only at the start of a prompt");
  assert.equal(readNotification("<task-notification-banner><task-id>b1</task-id></task-notification-banner>"), null, "a longer tag name is not a notice");
  assert.equal(readNotification("<task-notification><summary>no id</summary></task-notification>"), null);
  assert.equal(stoppedTask("TaskStop", { task_id: "b1" }), "b1");
  assert.equal(stoppedTask("Bash", { task_id: "b1" }), null);
});

test("a session that ends its turn with work running is watching, until that work reports", () => {
  const state = createState();
  applyEvent(state, ev("UserPromptSubmit", { prompt: "ship it" }), 1000);
  applyEvent(state, ev("PreToolUse", { tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "gh run watch", description: "CI" } }), 1100);
  applyEvent(state, ev("PostToolUse", { tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "gh run watch", description: "CI" }, tool_response: { backgroundTaskId: "b1" } }), 1200);
  const main = state.agents.get(S)!;
  assert.equal(isWatching(main, 1300), false, "still in its turn");
  const out = applyEvent(state, ev("Stop"), 2000);
  assert.ok(isWatching(main, 2100));
  assert.ok(out.some((message) => message.type === "feed-item" && message.item.text === "Ended its turn to wait on background work"));
  assert.equal(watchPlace(main, 2100), "harbour", "it waits where that kind of work is done");
  assert.equal(wantedPlace(main, 60_000), "harbour", "and does not go off to the tavern");

  applyEvent(state, ev("UserPromptSubmit", { prompt: notice("b1", true) }), 3000);
  assert.equal(running(state), 0);
  assert.equal(main.status, "working", "the notice started a new turn");
  applyEvent(state, ev("Stop"), 4000);
  assert.equal(isWatching(main, 4100), false);
  assert.equal(wantedPlace(main, 60_000), "tavern");
});

test("a monitor's events do not end it; stopping it, or a new process, does", () => {
  const state = createState();
  const start = (id: string): void => void applyEvent(state, ev("PostToolUse", { tool_name: "Monitor", tool_use_id: `t-${id}`, tool_input: { command: "tail -f log", description: "the log" }, tool_response: { taskId: id } }), 1000);
  start("m1");
  const main = state.agents.get(S)!;
  applyEvent(state, ev("UserPromptSubmit", { prompt: notice("m1", false) }), 2000);
  assert.equal(running(state), 1);
  assert.equal(watchPlace(main, 2000), "tower");
  applyEvent(state, ev("PreToolUse", { tool_name: "TaskStop", tool_use_id: "t9", tool_input: { task_id: "m1" } }), 3000);
  assert.equal(running(state), 0);
  start("m2");
  applyEvent(state, ev("SessionStart", { source: "compact" }), 4000);
  assert.equal(running(state), 1, "compaction keeps the same process");
  applyEvent(state, ev("SessionStart", { source: "resume" }), 5000);
  assert.equal(running(state), 0);
});

test("a wake-up is waited for until it comes due, and forgotten if it never arrives", () => {
  const state = createState();
  const set = (due: number, at: number): void => void applyEvent(state, ev("PostToolUse", { tool_name: "ScheduleWakeup", tool_use_id: `w${due}`, tool_input: { reason: "look again" }, tool_response: { scheduledFor: due } }), at);
  set(60_000, 1000);
  set(90_000, 1100);
  const main = state.agents.get(S)!;
  assert.equal(running(state), 1, "a second replaces the first");
  applyEvent(state, ev("Stop"), 1200);
  assert.ok(isWatching(main, 2000));
  assert.equal(wantedPlace(main, 60_000), null, "it waits where it stands");
  assert.equal(backgroundLine(state.agents.get(S)!.background![0]!, 30_000), "look again (wake-up, in 60 s)");
  applyEvent(state, ev("UserPromptSubmit", { prompt: "an earlier word from the user" }), 20_000);
  assert.equal(running(state), 1, "a prompt before its time leaves it set");
  applyEvent(state, ev("UserPromptSubmit", { prompt: "look again" }), 90_010);
  assert.equal(running(state), 0);

  set(200_000, 100_000);
  applyEvent(state, ev("Stop"), 100_100);
  assert.equal(liveBackground(main.background, 200_000 + WAKEUP_GRACE_MS).length, 0);
  const swept = sweep(state, 200_000 + WAKEUP_GRACE_MS);
  assert.equal(running(state), 0);
  assert.ok(swept.some((message) => message.type === "agent-upsert" && message.agent.id === S));
});

test("the manager leaves a villager alone while it waits on its own background work", () => {
  assert.deepEqual(readStopVerdict('{"kind":"waiting","risky":false}'), { kind: "waiting", risky: false });
  assert.match(judgePrompt("Waiting for CI.", null, null, ["CI (monitor, 3 min)"]), /<still-running>\n- CI \(monitor, 3 min\)\n<\/still-running>/);
  assert.doesNotMatch(judgePrompt("Done.", null, null), /still-running/);
  const managing = new Managing();
  assert.deepEqual(managing.stopped("a", { kind: "waiting", risky: false }, 1), { do: "nothing" }, "no offer");
  managing.decide("a", "accept", 2);
  assert.deepEqual(managing.stopped("a", { kind: "waiting", risky: false }, 3), { do: "nothing" }, "and no nudge");
  assert.equal(managing.of("a")?.nudges, 0);
});
