import assert from "node:assert/strict";
import { mkdtempSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { conversation, readDetails, summarise } from "../hub/transcript.ts";

const reply = (id: string, output: number, content: unknown[], extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-01T10:00:00.000Z",
    message: {
      id,
      model: "claude-test-1",
      usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 90, output_tokens: output },
      content,
    },
    ...extra,
  });

test("summarise reads model, tokens and the latest words", () => {
  const summary = summarise([
    JSON.stringify({ type: "user", message: { content: "hello" } }),
    reply("m1", 50, [{ type: "thinking", thinking: "hmm" }]),
    reply("m1", 120, [{ type: "text", text: "First answer." }]), // same reply, later line
    reply("m2", 30, [{ type: "tool_use", name: "Read" }]),
  ]);
  assert.equal(summary.model, "claude-test-1");
  assert.equal(summary.contextTokens, 1100);
  assert.equal(summary.outputTokens, 150, "a reply spanning two lines is counted once");
  assert.equal(summary.lastMessage, "First answer.", "tool calls do not replace the latest words");
  assert.equal(summary.lastMessageAt, Date.parse("2026-12-01T10:00:00.000Z"));
});

test("summarise survives damaged and unexpected lines", () => {
  const summary = summarise([
    "{ not json",
    "",
    JSON.stringify({ type: "assistant" }),
    JSON.stringify({ type: "assistant", message: { model: "<synthetic>", content: "plain string" } }),
    JSON.stringify({ type: "assistant", message: { usage: { output_tokens: "many" }, content: [null, { type: "text" }] } }),
  ]);
  assert.equal(summary.model, null);
  assert.equal(summary.outputTokens, 0);
  assert.equal(summary.lastMessage, null);
});

test("the last prompt in a transcript follows the task rule", () => {
  const lastPrompt = (prompt: string): string | null => summarise([JSON.stringify({ type: "last-prompt", lastPrompt: prompt })]).lastPrompt;
  assert.equal(lastPrompt("fix the  login\nbug"), "fix the login bug");
  assert.equal(lastPrompt("<saved_memory>likes tabs</saved_memory>\n\nfix the login bug"), "fix the login bug", "an app's context in front of the ask");
  assert.equal(lastPrompt("/compact"), null);
  assert.equal(lastPrompt("<task-notification>done</task-notification>"), null);
  assert.equal(lastPrompt("<system-reminder>be brief</system-reminder>\nnow deploy it"), null, "a turn Claude Code made itself");
  assert.equal(lastPrompt("<saved_memory>likes tabs</saved_memory>"), null, "only context");
});

test("a transcript keeps the last real ask across records that are not one", () => {
  const record = (lastPrompt: string): string => JSON.stringify({ type: "last-prompt", lastPrompt });
  for (const prompt of ["/compact", "<task-notification>done</task-notification>", "<ctx>never print </ctx>\nsaid the memory</ctx>\nnow deploy it"]) {
    assert.equal(summarise([record("fix the login bug"), record(prompt)]).lastPrompt, "fix the login bug", prompt);
  }
  assert.equal(summarise([record("<Button>Save</Button> never fires, why?")]).lastPrompt, "<Button>Save</Button> never fires, why?");
});

test("long messages are shortened", () => {
  const summary = summarise([reply("m1", 1, [{ type: "text", text: "x".repeat(5000) }])]);
  assert.ok(summary.lastMessage!.length <= 700 && summary.lastMessage!.endsWith("…"));
});

test("readDetails picks up only what was added, including a line finished later", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "agentville-")), "t.jsonl");
  writeFileSync(path, reply("m1", 40, [{ type: "text", text: "One." }]) + "\n");
  assert.equal((await readDetails(path))?.outputTokens, 40);
  const second = reply("m2", 60, [{ type: "text", text: "Two." }]);
  appendFileSync(path, second.slice(0, 50)); // half a line
  assert.equal((await readDetails(path))?.lastMessage, "One.");
  appendFileSync(path, second.slice(50) + "\n");
  const details = await readDetails(path);
  assert.equal(details?.outputTokens, 100);
  assert.equal(details?.lastMessage, "Two.");
  assert.equal(await readDetails(join(tmpdir(), "agentville-missing.jsonl")), null);
});

test("a conversation is what the user typed and what the agent said, and nothing else", () => {
  const line = (record: unknown): string => JSON.stringify(record);
  const turns = conversation([
    line({ type: "user", timestamp: "2026-01-05T10:00:00Z", message: { content: "Fix the **bug**" } }),
    line({ type: "assistant", timestamp: "2026-01-05T10:00:05Z", message: { content: [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Read", input: {} }] } }),
    line({ type: "user", toolUseResult: { ok: true }, message: { content: [{ type: "tool_result", content: "file text" }] } }),
    line({ type: "assistant", timestamp: "2026-01-05T10:00:09Z", message: { content: [{ type: "text", text: "Fixed." }] } }),
    line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: {} }] } }),
    line({ type: "user", isMeta: true, message: { content: "a note from the harness" } }),
    line({ type: "user", isCompactSummary: true, message: { content: "Summary of earlier work" } }),
    line({ type: "user", message: { content: "<command-name>/clear</command-name>" } }),
    line({ type: "user", message: { content: [{ type: "text", text: "And the test?" }, { type: "image", source: {} }] } }),
    line({ type: "attachment", message: { content: "x" } }),
    "not json",
  ]);
  assert.deepEqual(turns.map((turn) => [turn.who, turn.text]), [
    ["user", "Fix the **bug**"],
    ["agent", "Looking.\n\nFixed."],
    ["user", "And the test?"],
  ]);
  assert.equal(turns[1]!.ts, Date.parse("2026-01-05T10:00:09Z"));
  assert.equal(turns[2]!.ts, null);
  assert.deepEqual(conversation(Array.from({ length: 6 }, (_, i) => line({ type: "user", message: { content: `m${i}` } })), 2).map((turn) => turn.text), ["m4", "m5"]);
  assert.equal(conversation([line({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(9000) }] } })])[0]!.text.length, 8000);
});
