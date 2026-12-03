import assert from "node:assert/strict";
import { test } from "node:test";
import { isWatching } from "../shared/background.ts";
import { applyEvent, createState, type HookEvent } from "../hub/state.ts";
import { STATE_KEEP_MS, restoreState, saveState, withoutTime } from "../hub/stateFile.ts";

const ev = (session: string, name: string, extra: Partial<HookEvent> = {}): HookEvent => ({ hook_event_name: name, session_id: session, cwd: "/Users/someone/Projects/demo", ...extra });
const anywhere = (): boolean => true;

function village(): ReturnType<typeof createState> {
  const state = createState();
  // One is asking the user something; one has ended its turn with a CI watch running; one is mid-tool.
  applyEvent(state, ev("asking", "UserPromptSubmit", { prompt: "deploy it" }), 1000);
  applyEvent(state, ev("asking", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "rm -rf build" } }), 2000);
  applyEvent(state, ev("watching", "PostToolUse", { tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "gh run watch", description: "CI" }, tool_response: { backgroundTaskId: "b1" } }), 1000);
  applyEvent(state, ev("watching", "Stop"), 2000);
  applyEvent(state, ev("busy", "PreToolUse", { tool_name: "Read", tool_use_id: "t2", tool_input: { file_path: "/a" } }), 2000);
  return state;
}

test("a restart keeps who was waiting on the user and who was waiting on background work", () => {
  const text = saveState(village(), 5000, anywhere);
  const fresh = createState();
  const restored = restoreState(fresh, text, 9000, anywhere);
  assert.equal(restored.length, 3);
  assert.equal(fresh.agents.get("asking")!.status, "waiting");
  assert.equal(fresh.waitingSince.get("asking"), 2000);
  assert.equal(fresh.agents.get("asking")!.task, "deploy it");
  assert.ok(isWatching(fresh.agents.get("watching")!, 9000));
  assert.ok(fresh.hooked.has("watching"));
  assert.equal(fresh.agents.get("busy")!.currentAction, null, "a tool call in flight is not kept: its end may have been missed");

  // The village goes on from there as if nothing had happened.
  applyEvent(fresh, ev("watching", "UserPromptSubmit", { prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" }), 10_000);
  assert.equal(fresh.agents.get("watching")!.background, undefined);
});

test("an old, unreadable or foreign file restores nothing, and nobody already known is overwritten", () => {
  const text = saveState(village(), 5000, anywhere);
  assert.equal(restoreState(createState(), text, 5000 + STATE_KEEP_MS + 1, anywhere).length, 0, "too old");
  assert.equal(restoreState(createState(), "not json", 6000, anywhere).length, 0);
  assert.equal(restoreState(createState(), text.replace('"version":1', '"version":99'), 6000, anywhere).length, 0);
  assert.equal(restoreState(createState(), text, 6000, () => false).length, 0, "an environment no longer listed");
  const known = createState();
  applyEvent(known, ev("asking", "Stop"), 5500);
  assert.equal(restoreState(known, text, 6000, anywhere).length, 2);
  assert.equal(known.agents.get("asking")!.status, "idle", "what the hub has heard since wins");
});

test("where no record is kept, a villager's words are not saved; and an unchanged village is not rewritten", () => {
  const state = village();
  const text = saveState(state, 5000, () => false);
  assert.doesNotMatch(text, /deploy it/);
  assert.match(saveState(state, 5000, anywhere), /deploy it/);
  assert.equal(withoutTime(saveState(state, 5000, anywhere)), withoutTime(saveState(state, 9000, anywhere)));
  const before = withoutTime(saveState(state, 5000, anywhere));
  applyEvent(state, ev("busy", "Stop"), 9500);
  assert.notEqual(before, withoutTime(saveState(state, 9600, anywhere)));
});
