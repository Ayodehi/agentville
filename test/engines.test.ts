import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, createState, reconcileSessions, subagentKey } from "../hub/state.ts";
import { environmentOf, isClaude, parseEnvironments, stateDirOf } from "../hub/environments.ts";
import { applyEngineEvent, createLedger, engineDetails, sweepEngineSessions } from "../hub/engines/ingest.ts";
import { claudeTool, toHookEvent } from "../hub/engines/lower.ts";
import { adapterFor } from "../hub/engines/registry.ts";
import { modelLabel } from "../shared/engines.ts";
import { clip } from "../shared/describe.ts";
import type { EngineEvent } from "../hub/engines/types.ts";

const CTX = { engine: "test", environment: "elsewhere" };
const S = "sess-1";

function replay(events: EngineEvent[], start = 1000, step = 100) {
  const state = createState();
  const ledger = createLedger();
  let now = start;
  for (const event of events) applyEngineEvent(state, ledger, CTX, event, (now += step));
  return { state, ledger, now };
}

test("each kind of tool lands on the Claude Code tool with the same building", () => {
  assert.deepEqual(claudeTool("read", "read_file", { path: "/a/b.ts" }), { tool: "Read", input: { file_path: "/a/b.ts" } });
  assert.deepEqual(claudeTool("edit", "apply_patch", { path: "/a/b.ts" }), { tool: "Edit", input: { file_path: "/a/b.ts" } });
  assert.deepEqual(claudeTool("shell", "exec", { command: "npm test" }), { tool: "Bash", input: { command: "npm test" } });
  assert.deepEqual(claudeTool("search", "grep", { pattern: "x" }), { tool: "Grep", input: { pattern: "x" } });
  assert.deepEqual(claudeTool("find", "glob", { pattern: "*.ts" }), { tool: "Glob", input: { pattern: "*.ts" } });
  assert.deepEqual(claudeTool("web-search", "web_search", { query: "q" }), { tool: "WebSearch", input: { query: "q" } });
  assert.deepEqual(claudeTool("web-fetch", "webfetch", { url: "https://e.x" }), { tool: "WebFetch", input: { url: "https://e.x" } });
  assert.equal(claudeTool("spawn", "task").tool, "Task");
  assert.equal(claudeTool("mcp", "read file", { server: "my server" }).tool, "mcp__my_server__read_file");
  assert.equal(claudeTool("other", "update_plan").tool, "update_plan");
});

test("normalized events lower onto the hook events the state machine knows", () => {
  assert.equal(toHookEvent({ kind: "session-start", session: S, resumed: true })?.source, "resume");
  assert.equal(toHookEvent({ kind: "turn-start", session: S, prompt: "hi" })?.hook_event_name, "UserPromptSubmit");
  assert.equal(toHookEvent({ kind: "turn-end", session: S })?.hook_event_name, "Stop");
  assert.equal(toHookEvent({ kind: "tool-end", session: S, call: "c", tool: "shell", name: "exec", error: "exit 1" })?.hook_event_name, "PostToolUseFailure");
  assert.equal(toHookEvent({ kind: "waiting", session: S, reason: "permission", tool: "shell", input: { command: "rm x" } })?.hook_event_name, "PermissionRequest");
  assert.equal(toHookEvent({ kind: "waiting", session: S, reason: "question" })?.notification_type, "elicitation_dialog");
  assert.equal(toHookEvent({ kind: "tool-start", session: S, agent: "a1", call: "c", tool: "read", name: "read" })?.agent_id, "a1");
  for (const kind of ["reply", "usage", "resumed"] as const) assert.equal(toHookEvent({ kind, session: S, text: "" } as EngineEvent), null);
});

test("a session from another engine walks through the same states, carrying its engine and model", () => {
  const { state, ledger } = replay([
    { kind: "session-start", session: S, cwd: "/work/demo", model: "glm-5.3" },
    { kind: "turn-start", session: S, prompt: "Fix the tests" },
    { kind: "tool-start", session: S, call: "c1", tool: "read", name: "read", input: { path: "/work/demo/a.ts" } },
  ]);
  const agent = state.agents.get(S)!;
  assert.equal(agent.engine, "test");
  assert.equal(agent.model, "glm-5.3");
  assert.equal(agent.environment, "elsewhere");
  assert.equal(agent.project, "demo");
  assert.equal(agent.status, "working");
  assert.equal(agent.task, "Fix the tests");
  assert.equal(agent.currentAction?.tool, "Read");
  assert.equal(agent.currentAction?.text, "Reading a.ts");
  assert.equal(engineDetails(ledger, S)?.lastPrompt, "Fix the tests");
});

test("waiting, resuming and the end of a turn", () => {
  const { state, ledger, now } = replay([
    { kind: "session-start", session: S, cwd: "/w" },
    { kind: "turn-start", session: S },
    { kind: "waiting", session: S, reason: "permission", tool: "shell", name: "bash", input: { command: "rm -r build" } },
  ]);
  assert.equal(state.agents.get(S)!.status, "waiting");
  assert.ok(state.feed.some((item) => item.kind === "attention" && item.text.includes("rm -r build")));
  applyEngineEvent(state, ledger, CTX, { kind: "resumed", session: S }, now + 100);
  assert.equal(state.agents.get(S)!.status, "working");
  applyEngineEvent(state, ledger, CTX, { kind: "turn-end", session: S, reply: "All done." }, now + 200);
  assert.equal(state.agents.get(S)!.status, "idle");
  assert.equal(engineDetails(ledger, S)?.lastMessage, "All done.");
});

test("a question puts the villager in waiting too", () => {
  const { state } = replay([
    { kind: "session-start", session: S },
    { kind: "turn-start", session: S },
    { kind: "waiting", session: S, reason: "question", message: "Which branch?" },
  ]);
  assert.equal(state.agents.get(S)!.status, "waiting");
});

test("helpers arrive with their description and finish", () => {
  const { state } = replay([
    { kind: "session-start", session: S, model: "m1" },
    { kind: "subagent-start", session: S, agent: "child-1", type: "explore", description: "Look around" },
    { kind: "tool-start", session: S, agent: "child-1", call: "c1", tool: "search", name: "grep", input: { pattern: "TODO" } },
  ]);
  const helper = state.agents.get(subagentKey(S, "child-1"))!;
  assert.equal(helper.kind, "subagent");
  assert.equal(helper.name, "Look around");
  assert.equal(helper.engine, "test");
  assert.equal(helper.model, "m1");
  assert.equal(helper.currentAction?.tool, "Grep");
  applyEngineEvent(state, createLedger(), CTX, { kind: "subagent-stop", session: S, agent: "child-1" }, 99_999);
  assert.equal(state.agents.get(subagentKey(S, "child-1"))!.status, "done");
});

test("a session end removes the villager and forgets its facts", () => {
  const { state, ledger, now } = replay([
    { kind: "session-start", session: S },
    { kind: "reply", session: S, text: "hello" },
  ]);
  assert.ok(engineDetails(ledger, S));
  const out = applyEngineEvent(state, ledger, CTX, { kind: "session-end", session: S }, now + 1);
  assert.equal(state.agents.size, 0);
  assert.ok(out.some((message) => message.type === "agent-remove"));
  assert.equal(engineDetails(ledger, S), null);
});

test("ids that are not plain names are refused", () => {
  const { state } = replay([
    { kind: "session-start", session: "../etc" },
    { kind: "session-start", session: S, agent: "a/b" } as EngineEvent,
  ]);
  assert.equal(state.agents.size, 0);
});

test("a model change alone is still sent to the page", () => {
  const { state, ledger, now } = replay([{ kind: "session-start", session: S, model: "a" }]);
  const out = applyEngineEvent(state, ledger, CTX, { kind: "usage", session: S, model: "b", contextTokens: 1200, outputTokens: 30 }, now + 1);
  assert.equal(state.agents.get(S)!.model, "b");
  assert.ok(out.some((message) => message.type === "agent-upsert"));
  assert.equal(engineDetails(ledger, S)?.contextTokens, 1200);
});

test("Claude Code's registry does not remove sessions from other engines; their own quiet limit does", () => {
  const { state, ledger, now } = replay([{ kind: "session-start", session: S }]);
  reconcileSessions(state, [], now + 10 * 3600_000, 1000);
  assert.ok(state.agents.has(S), "not dropped for missing from the registry");
  assert.deepEqual(sweepEngineSessions(state, ledger, now + 1000, () => 60_000), []);
  assert.deepEqual(sweepEngineSessions(state, ledger, now + 10 * 3600_000, () => 0), [], "0 keeps it for ever");
  const out = sweepEngineSessions(state, ledger, now + 61_000, () => 60_000);
  assert.ok(out.some((message) => message.type === "agent-remove" && message.id === S));
});

test("Claude Code sessions are labelled as such and take the model from SessionStart", () => {
  const state = createState();
  applyEvent(state, { hook_event_name: "SessionStart", session_id: "c1", cwd: "/x", source: "startup", model: "claude-opus-5-5" }, 1000);
  assert.equal(state.agents.get("c1")!.engine, "claude");
  assert.equal(state.agents.get("c1")!.model, "claude-opus-5-5");
  applyEvent(state, { hook_event_name: "SubagentStart", session_id: "c1", agent_id: "a", agent_type: "Explore" }, 1100);
  assert.equal(state.agents.get("c1:a")!.engine, "claude");
});

test("engine environments: a home folder, no residents, optional village", () => {
  const [claude, codex, open] = parseEnvironments({
    environments: [
      { id: "main", configDir: "/home/u/.claude", mayor: { enabled: true } },
      { id: "codex", name: "Codex", engine: "codex", home: "/home/u/.codex", mayor: { enabled: true }, options: { single: true }, quietMinutes: 0 },
      { id: "oc", engine: "opencode", home: "/home/u/.local/share/opencode", village: "main" },
    ],
  });
  assert.ok(isClaude(claude!));
  assert.equal(claude!.mayor.enabled, true);
  assert.equal(codex!.engine, "codex");
  assert.equal(codex!.configDir, "/home/u/.codex");
  assert.equal(codex!.mayor.enabled, false, "watch-only: no Mayor");
  assert.deepEqual(codex!.options, { single: true });
  assert.equal(codex!.quietMinutes, 0);
  assert.equal(open!.village, "main");
  assert.equal(stateDirOf(claude!), "/home/u/.claude");
  assert.ok(stateDirOf(codex!).endsWith("/data/engines/codex"), "the village's own files stay out of the engine's folder");
  // Hooks come from Claude Code: an engine's folder never claims a transcript.
  assert.equal(environmentOf("/home/u/.codex/sessions/x.jsonl", [claude!, codex!]), null);
  assert.throws(() => parseEnvironments({ environments: [{ id: "x", engine: "codex" }] }), /"home" is required/);
  assert.throws(() => parseEnvironments({ environments: [{ id: "x", engine: "codex", home: "/h", village: "nope" }] }), /village/);
  assert.throws(() => parseEnvironments({ environments: [{ id: "x", engine: "Bad Name", home: "/h" }] }), /engine/);
});

test("the plain events adapter passes normalized events through", () => {
  const translate = adapterFor("events")!.translator!({} as never);
  assert.deepEqual(translate({ kind: "turn-end", session: S }), [{ kind: "turn-end", session: S }]);
  assert.deepEqual(translate("nonsense"), []);
});

test("a posted model that is not a short string is not kept", () => {
  const { state, ledger } = replay([
    { kind: "session-start", session: S, cwd: "/work/demo", model: 12345 as unknown as string },
    { kind: "turn-start", session: S, prompt: "go", model: "   " },
  ]);
  assert.equal(state.agents.get(S)!.model ?? null, null);
  assert.equal(engineDetails(ledger, S)?.model, null);
  const long = replay([{ kind: "session-start", session: S, cwd: "/work/demo", model: "m".repeat(5000) }]);
  assert.equal(engineDetails(long.ledger, S)?.model, long.state.agents.get(S)!.model);
  assert.ok((long.state.agents.get(S)!.model ?? "").length <= 80);
});

test("long provider paths preserve the displayed model", () => {
  for (const [model, expected] of [
    ["arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/us.anthropic.claude-opus-5-5-v1:0", "us.anthropic.claude-opus-5-5-v1:0"],
    ["x/".repeat(40) + "gpt-6", "gpt-6"],
    ["p".repeat(78) + "/claude-opus-5-5", "opus-5-5"],
  ]) {
    const { ledger } = replay([{ kind: "session-start", session: S, model }]);
    assert.equal(modelLabel(engineDetails(ledger, S)?.model), expected);
  }
});

test("cleaned models reach the ledger and helpers, and bad updates preserve them", () => {
  const { state, ledger, now } = replay([
    { kind: "session-start", session: S, model: "  gpt\u202Etxet\u0000\u0007\u200b  " },
    { kind: "subagent-start", session: S, agent: "child" },
  ]);
  for (const model of [12345, {}, [], true, "  ", "\u202E\u0000"]) {
    applyEngineEvent(state, ledger, CTX, { kind: "usage", session: S, model } as EngineEvent, now + 1);
    for (const id of [S, subagentKey(S, "child")]) {
      assert.equal(state.agents.get(id)!.model, "gpttxet");
      assert.equal(engineDetails(ledger, id)?.model, "gpttxet");
    }
  }
});

test("clipping preserves whole Unicode code points", () => {
  assert.equal(clip("a".repeat(78) + "😀😀", 80), "a".repeat(78) + "😀😀");
  assert.equal(clip("a".repeat(78) + "😀😀x", 80), "a".repeat(78) + "😀…");
  const { ledger } = replay([{ kind: "session-start", session: S, model: "😀".repeat(81) }]);
  assert.equal(engineDetails(ledger, S)?.model, "…" + "😀".repeat(79));
});

test("malformed fields are refused before any state is written", () => {
  for (const fields of [
    { kind: "turn-start", prompt: 12345 },
    { kind: "turn-end", reply: {} },
    { kind: "reply" },
    { kind: "session-start", cwd: 5 },
    { kind: "tool-start", call: "c", tool: "other", name: 5 },
    { kind: "waiting", reason: "question", message: {} },
    { kind: "tool-start", call: "c", tool: "mcp", name: "read", input: { server: 5 } },
    { kind: "tool-start", call: "c", tool: "read", name: "read", input: null },
  ]) {
    const { state, ledger } = replay([{ session: S, ...fields } as EngineEvent]);
    assert.equal(state.agents.size, 0);
    assert.equal(state.sessionEnvironment.size, 0);
    assert.equal(state.sessionEngine.size, 0);
    assert.equal(ledger.size, 0);
  }
});

test("a model changed after the quiet sweep removed the villager is there when it returns", () => {
  const { state, ledger, now } = replay([
    { kind: "session-start", session: S, cwd: "/work/demo", model: "old-model" },
    { kind: "turn-start", session: S, prompt: "hi" },
    { kind: "turn-end", session: S },
  ]);
  sweepEngineSessions(state, ledger, now + 10_000, () => 1000);
  assert.equal(state.agents.has(S), false);
  applyEngineEvent(state, ledger, CTX, { kind: "usage", session: S, model: "new-model" }, now + 10_100);
  assert.equal(ledger.size, 0);
  applyEngineEvent(state, ledger, CTX, { kind: "turn-start", session: S, prompt: "again" }, now + 10_200);
  assert.equal(state.agents.get(S)?.model, "new-model");
  assert.equal(engineDetails(ledger, S)?.model, "new-model");
});

test("facts for unknown villagers leave nothing for the sweep to collect", () => {
  for (const fields of [{ kind: "reply", text: "hello" }, { kind: "usage", outputTokens: 3 }, { kind: "resumed" }, { kind: "subagent-stop", agent: "child" }]) {
    const { state, ledger } = replay([{ session: S, ...fields } as EngineEvent]);
    assert.equal(ledger.size, 0);
    assert.equal(state.sessionEnvironment.size, 0);
    assert.equal(state.sessionEngine.size, 0);
  }
});
