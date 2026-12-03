import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { environmentOf, loadEnvironments, parseEnvironments, shownFolder } from "../hub/environments.ts";
import { applyEvent, createState, reconcileSessions } from "../hub/state.ts";

const two = parseEnvironments({
  environments: [
    { id: "work", name: "Work", configDir: "~/.claude-work" },
    { id: "home", configDir: "/opt/claude", log: false },
  ],
});

test("the config file is read into environments", () => {
  const off = { enabled: false, triageModel: "claude-haiku-5-5", model: "claude-opus-5-5", tools: [], connectors: false, longWaitMinutes: 3, tasksEnabled: true, taskModel: "claude-sonnet-5-5" };
  const noMessenger = { enabled: false, model: "claude-sonnet-5-5", connections: { slack: { enabled: false, others: false }, teams: { enabled: false } } };
  const noTinker = { enabled: false, model: "claude-opus-5-5", watch: true };
  assert.deepEqual(two[0], { id: "work", name: "Work", configDir: join(homedir(), ".claude-work"), log: true, mayor: off, messenger: noMessenger, tinker: noTinker });
  assert.deepEqual(two[1], { id: "home", name: "home", configDir: "/opt/claude", log: false, mayor: off, messenger: noMessenger, tinker: noTinker });
});

test("a faulty config file says what is wrong", () => {
  assert.throws(() => parseEnvironments({}), /non-empty list/);
  assert.throws(() => parseEnvironments({ environments: [{ id: "Bad Id", configDir: "/x" }] }), /"id" must be/);
  assert.throws(() => parseEnvironments({ environments: [{ id: "a" }] }), /"configDir" is required/);
  assert.throws(() => parseEnvironments({ environments: [{ id: "a", configDir: "/x" }, { id: "a", configDir: "/y" }] }), /used twice/);
});

test("without a config file there is one default environment", () => {
  const [only, ...others] = loadEnvironments("/nonexistent/agentville.local.json");
  assert.equal(only!.id, "default");
  assert.equal(others.length, 0);
});

test("a transcript belongs to the environment whose directory holds it", () => {
  assert.equal(environmentOf("/opt/claude/projects/p/s.jsonl", two)?.id, "home");
  assert.equal(environmentOf(join(homedir(), ".claude-work/projects/p/s.jsonl"), two)?.id, "work");
  assert.equal(environmentOf("/opt/claude-other/projects/p/s.jsonl", two), null, "a directory that merely starts the same is not a match");
  assert.equal(environmentOf("/elsewhere/projects/p/s.jsonl", two), null);
  assert.equal(environmentOf(undefined, two), null);
  const nested = parseEnvironments({ environments: [{ id: "outer", configDir: "/a" }, { id: "inner", configDir: "/a/b" }] });
  assert.equal(environmentOf("/a/b/projects/p/s.jsonl", nested)?.id, "inner");
});

test("agents and their feed items carry their session's environment", () => {
  const state = createState();
  state.sessionEnvironment.set("s1", "home");
  const out = applyEvent(state, { hook_event_name: "UserPromptSubmit", session_id: "s1", cwd: "/p/demo", prompt: "hi" }, 1000);
  assert.equal(state.agents.get("s1")!.environment, "home");
  const item = out.find((message) => message.type === "feed-item");
  assert.equal(item?.type === "feed-item" && item.item.environment, "home");
  applyEvent(state, { hook_event_name: "SubagentStart", session_id: "s1", cwd: "/p/demo", agent_id: "A", agent_type: "Explore" }, 1001);
  assert.equal([...state.agents.values()].find((agent) => agent.kind === "subagent")!.environment, "home");

  reconcileSessions(state, [{ sessionId: "s2", environment: "work", cwd: "/p/other" }], 2000, 60_000);
  assert.equal(state.agents.get("s2")!.environment, "work");
});

test("a folder is shown the way the user would write it", () => {
  assert.equal(shownFolder("/Users/sam/.claude", "/Users/sam"), "~/.claude");
  assert.equal(shownFolder("/Users/sam", "/Users/sam"), "~");
  assert.equal(shownFolder("/Users/samantha/.claude", "/Users/sam"), "/Users/samantha/.claude");
  assert.equal(shownFolder("/opt/claude", "/Users/sam"), "/opt/claude");
});

test("a path that climbs out of one environment's folder belongs to wherever it ends up", () => {
  const environments = parseEnvironments({ environments: [{ id: "a", name: "A", configDir: "/cfg/a" }, { id: "b", name: "B", configDir: "/cfg/b" }] });
  assert.equal(environmentOf("/cfg/a/projects/x/s.jsonl", environments)?.id, "a");
  assert.equal(environmentOf("/cfg/a/../b/projects/x/s.jsonl", environments)?.id, "b");
  assert.equal(environmentOf("/cfg/a/../../etc/passwd", environments), null);
});
