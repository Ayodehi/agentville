import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ASK_KEEP_MS, Asks, describeCall, describeRule, readQuestions } from "../hub/asks.ts";
import { keyMatches, loadKey, pairingLink } from "../hub/pageKey.ts";

const bash = { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test", description: "Run the tests" }, cwd: "/work" };
const rule = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "localSettings" };
const question = {
  hook_event_name: "PermissionRequest",
  tool_name: "AskUserQuestion",
  tool_input: {
    questions: [
      { question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue" }] },
      { question: "Which fruits?", multiSelect: true, options: [{ label: "Apple" }, { label: "Pear" }, { label: "Plum" }] },
    ],
  },
};
const decision = (result: { output: string } | { problem: string }): Record<string, any> => {
  assert.ok("output" in result, "problem" in result ? result.problem : "");
  const parsed = JSON.parse(result.output);
  assert.equal(parsed.hookSpecificOutput.hookEventName, "PermissionRequest");
  return parsed.hookSpecificOutput.decision;
};

test("a permission request is shown in full and can be allowed as asked", () => {
  const asks = new Asks();
  const view = asks.open(bash, "s1", "default", 1000)!;
  assert.equal(view.kind, "permission");
  assert.match(view.detail!, /npm test/);
  assert.match(view.detail!, /Run the tests/);
  assert.deepEqual(asks.list(1000).map((ask) => ask.id), [view.id]);
  assert.deepEqual(decision(asks.answer(view.id, { allow: true })), { behavior: "allow", updatedInput: bash.tool_input });
  assert.equal(asks.has(view.id), false);
  assert.ok("problem" in asks.answer(view.id, { allow: true }), "answered once only");
});

test("a refusal carries the user's reason, or says where it came from", () => {
  const asks = new Asks();
  const first = asks.open(bash, "s1", "default", 0)!;
  assert.deepEqual(decision(asks.answer(first.id, { allow: false, message: "  use pnpm  " })), { behavior: "deny", message: "use pnpm" });
  const second = asks.open(bash, "s1", "default", 0)!;
  assert.match(decision(asks.answer(second.id, { allow: false })).message, /Agentville/);
});

test("only Claude Code's own suggestions can be made lasting, and only those shown", () => {
  const asks = new Asks();
  const widen = { type: "setMode", mode: "bypassPermissions", destination: "session" };
  const view = asks.open({ ...bash, permission_suggestions: [widen, rule] }, "s1", "default", 0)!;
  assert.equal(view.rules!.length, 1);
  assert.match(view.rules![0]!, /Bash\(npm test\) in this project, for you/);
  assert.ok("problem" in asks.answer(view.id, { allow: true, rule: 1 }));
  assert.ok("problem" in asks.answer(view.id, { allow: true, rule: "0" }));
  assert.deepEqual(decision(asks.answer(view.id, { allow: true, rule: 0 })).updatedPermissions, [rule]);
});

test("rules that would deny, change mode broadly or name no tool are not offered", () => {
  assert.equal(describeRule({ ...rule, behavior: "deny" }), null);
  assert.equal(describeRule({ type: "setMode", mode: "bypassPermissions" }), null);
  assert.equal(describeRule({ type: "setMode", mode: "auto" }), null);
  assert.equal(describeRule({ ...rule, rules: [{}] }), null);
  assert.equal(describeRule({ ...rule, destination: "elsewhere" }), null);
  assert.equal(describeRule({ type: "addDirectories", directories: ["/"] }), null);
  assert.match(describeRule({ type: "setMode", mode: "acceptEdits" })!, /accept edits/);
});

test("questions are answered by label, several joined, or in the user's own words", () => {
  const asks = new Asks();
  const view = asks.open(question, "s1", "default", 0)!;
  assert.equal(view.kind, "question");
  assert.equal(view.questions!.length, 2);
  assert.ok("problem" in asks.answer(view.id, { answers: { "Which colour?": ["Red"] } }), "every question needs an answer");
  assert.ok("problem" in asks.answer(view.id, { answers: { "Which colour?": ["Red", "Blue"], "Which fruits?": ["Pear"] } }), "one answer where one is asked");
  assert.ok("problem" in asks.answer(view.id, { allow: true }), "a question cannot simply be allowed");
  const made = decision(asks.answer(view.id, { answers: { "Which colour?": ["Teal, really"], "Which fruits?": ["Apple", "Plum"] } }));
  assert.equal(made.behavior, "allow");
  assert.deepEqual(made.updatedInput.questions, question.tool_input.questions);
  assert.deepEqual(made.updatedInput.answers, { "Which colour?": "Teal, really", "Which fruits?": "Apple, Plum" });
});

test("what is not answered from the village is left to the terminal", () => {
  const asks = new Asks();
  assert.equal(asks.open({ hook_event_name: "PermissionRequest", tool_name: "ExitPlanMode", tool_input: { plan: "..." } }, "s1", "default", 0), null);
  assert.equal(asks.open({ ...bash, hook_event_name: "PreToolUse" }, "s1", "default", 0), null);
  assert.equal(asks.open({ ...question, tool_input: { questions: [] } }, "s1", "default", 0), null);
  assert.equal(asks.open({ hook_event_name: "PermissionRequest" }, "s1", "default", 0), null);
  assert.equal(readQuestions({ questions: [{ question: "Same?", options: [{ label: "A" }] }, { question: "Same?", options: [{ label: "B" }] }] }), null);
  assert.deepEqual(asks.list(0), []);
});

test("a request is closed when the session shows it was settled in the terminal", () => {
  const asks = new Asks();
  const open = (): string => asks.open(bash, "s1", "default", 0)!.id;
  let id = open();
  assert.deepEqual(asks.settledBy({ hook_event_name: "Notification" }, "s1", "s1", 9000), []);
  assert.deepEqual(asks.settledBy({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" } }, "s1", "s1", 9000), [], "another call of the same tool");
  assert.deepEqual(asks.settledBy({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: bash.tool_input }, "s2", "s2", 9000), [], "another session");
  assert.deepEqual(asks.settledBy({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: bash.tool_input }, "s1", "s1", 9000), [id]);
  assert.deepEqual(asks.settledBy({ hook_event_name: "PreToolUse", tool_name: "Read" }, "s1", "s1", 500), [], "a call of the same batch");
  assert.deepEqual(asks.settledBy({ hook_event_name: "PreToolUse", tool_name: "Read" }, "s1", "s1", 9000), [id], "it has moved on");
  assert.deepEqual(asks.settledBy({ hook_event_name: "Stop" }, "s1", "s1", 100), [id]);
  assert.deepEqual(asks.settledBy({ hook_event_name: "Stop" }, "s1:sub", "s1", 100), [], "a subagent stopping does not settle its parent's");
  assert.equal(asks.close(id), true);
  assert.equal(asks.close(id), false);
  id = asks.open(bash, "s1:sub", "default", 0)!.id;
  assert.deepEqual(asks.settledBy({ hook_event_name: "SessionEnd" }, "s1", "s1", 100), [id], "the session ending settles its subagents' too");
  assert.deepEqual(asks.of("s1:sub"), [id]);
  const asked = asks.open(question, "s1", "default", 0)!.id;
  assert.deepEqual(asks.settledBy({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", tool_input: { ...question.tool_input, answers: {} } }, "s1", "s1", 100), [asked]);
});

test("a request nobody answers is dropped in the end", () => {
  const asks = new Asks();
  const view = asks.open(bash, "s1", "default", 0)!;
  assert.equal(asks.list(ASK_KEEP_MS - 1).length, 1);
  assert.equal(asks.list(ASK_KEEP_MS).length, 0);
  assert.ok("problem" in asks.answer(view.id, { allow: true }));
});

test("what a call would do is shown whole, up to a limit", () => {
  assert.equal(describeCall("Write", { file_path: "/a.txt", content: "hi" }), "/a.txt\n\nhi");
  assert.match(describeCall("Edit", { file_path: "/a.txt", old_string: "x", new_string: "y", replace_all: true }), /- x\n\+ y\n\n\(every occurrence\)/);
  assert.match(describeCall("mcp__x__send", { to: "someone" }), /"to": "someone"/);
  assert.match(describeCall("Bash", { command: "x".repeat(5000) }), /1000 more characters, not shown/);
});

test("the pairing key is made once, kept private, and compared exactly", () => {
  const file = join(mkdtempSync(join(tmpdir(), "agentville-key-")), "data", "page-key");
  const key = loadKey(file);
  assert.match(key, /^[a-f0-9]{48}$/);
  assert.equal(loadKey(file), key);
  assert.equal(readFileSync(file, "utf8").trim(), key);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(keyMatches(key, key), true);
  assert.equal(keyMatches(`${key.slice(0, -1)}${key.endsWith("0") ? "1" : "0"}`, key), false);
  assert.equal(keyMatches(undefined, key), false);
  assert.equal(keyMatches([key], key), false);
  assert.equal(keyMatches("", key), false);
  assert.equal(pairingLink(4747, key), `http://localhost:4747/#key=${key}`);
});
