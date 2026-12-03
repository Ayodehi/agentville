import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createState } from "../hub/state.ts";
import { applyEngineEvent, createLedger, engineDetails } from "../hub/engines/ingest.ts";
import { catchUp, codexTool, patchPath, RolloutReader, RolloutWatcher, watchOptions } from "../hub/engines/codex.ts";
import { adapterFor } from "../hub/engines/registry.ts";
import type { EngineEvent } from "../hub/engines/types.ts";

// A made-up rollout with the same record shapes Codex writes (no real session in it).
const FIXTURE = fileURLToPath(new URL("./fixtures/codex/rollout-2026-12-02T10-00-00-0f0f0f0f-0000-4000-8000-000000000001.jsonl", import.meta.url));
const THREAD = "0f0f0f0f-0000-4000-8000-000000000001";
const CTX = { engine: "codex", environment: "codex" };
const lines = readFileSync(FIXTURE, "utf8").split("\n").filter(Boolean);

function eventsOf(reader = new RolloutReader()): EngineEvent[] {
  return lines.flatMap((line) => reader.line(line));
}

test("the codex adapter is registered", () => {
  assert.ok(adapterFor("codex")?.watch);
});

test("tool names map to kinds", () => {
  assert.deepEqual(codexTool("exec_command", { cmd: "npm test" }), { tool: "shell", input: { command: "npm test" } });
  assert.deepEqual(codexTool("shell", { command: ["bash", "-lc", "ls -la"] }), { tool: "shell", input: { command: "ls -la" } });
  assert.equal(codexTool("apply_patch", { input: "*** Begin Patch\n*** Add File: a/b.ts\n+x\n" }).input.path, "a/b.ts");
  assert.equal(codexTool("web_search", { query: "q" }).tool, "web-search");
  assert.deepEqual(codexTool("read_page", {}, "docs"), { tool: "mcp", input: { server: "docs" } });
  assert.equal(codexTool("something_new", {}).tool, "other");
  assert.equal(patchPath("nothing here"), undefined);
});

test("a rollout reads as a session start, one turn of tools, and a finished turn", () => {
  const events = eventsOf();
  assert.deepEqual(events[0], { kind: "session-start", session: THREAD, cwd: "/home/someone/projects/demo" });
  assert.deepEqual(
    events.map((event) => event.kind),
    ["session-start", "turn-start", "usage", "turn-start", "tool-start", "tool-start", "tool-end", "tool-start", "tool-end", "tool-end", "usage", "tool-start", "tool-end", "tool-start", "tool-end", "tool-start", "tool-end", "reply", "turn-end"],
  );
  const prompt = events.find((event) => event.kind === "turn-start" && event.prompt);
  assert.equal(prompt?.kind === "turn-start" && prompt.prompt, "Fix the failing test in parser.ts");
  const kinds = events.filter((event) => event.kind === "tool-start").map((event) => event.kind === "tool-start" && event.tool);
  assert.deepEqual(kinds, ["shell", "read", "search", "edit", "shell", "mcp"]);
});

test("replaying the fixture: the villager arrives, visits the right buildings and ends idle", () => {
  const state = createState();
  const ledger = createLedger();
  const seen: Array<{ status: string; tool: string | null }> = [];
  let now = 1000;
  for (const event of eventsOf()) {
    applyEngineEvent(state, ledger, CTX, event, (now += 2500));
    const agent = state.agents.get(THREAD);
    if (agent) seen.push({ status: agent.status, tool: agent.currentAction?.tool ?? null });
  }
  const agent = state.agents.get(THREAD)!;
  assert.equal(agent.engine, "codex");
  assert.equal(agent.model, "gpt-test-1");
  assert.equal(agent.project, "demo");
  assert.equal(agent.status, "idle");
  assert.equal(agent.task, "Fix the failing test in parser.ts");
  const tools = [...new Set(seen.map((step) => step.tool).filter(Boolean))];
  assert.deepEqual(tools, ["Bash", "Read", "Grep", "Edit", "mcp__docs_server__read_page"]);
  assert.ok(seen.some((step) => step.status === "working"));
  const details = engineDetails(ledger, THREAD)!;
  assert.equal(details.lastMessage, "Fixed: the parser skipped blank lines.");
  assert.equal(details.contextTokens, 12000);
  assert.ok(state.feed.some((item) => item.text === "Reading src/parser.ts"));
  assert.ok(state.feed.some((item) => item.text.includes("Searching for \"parseLine\"")));
});

test("an approval request written to the rollout shows as waiting", () => {
  const reader = new RolloutReader();
  reader.line(lines[0]!);
  const events = reader.line(JSON.stringify({ type: "event_msg", payload: { type: "exec_approval_request", call_id: "c", command: ["bash", "-lc", "rm -rf build"] } }));
  assert.deepEqual(events, [{ kind: "waiting", session: THREAD, reason: "permission", tool: "shell", name: "exec_command", input: { command: "rm -rf build" } }]);
});

test("unreadable lines and lines before the session meta give nothing", () => {
  const reader = new RolloutReader();
  assert.deepEqual(reader.line("{not json"), []);
  assert.deepEqual(reader.line(JSON.stringify({ type: "event_msg", payload: { type: "task_started" } })), []);
});

test("catching up on a file starts from its latest turn", () => {
  const reader = new RolloutReader();
  const older = eventsOf(reader);
  const again = lines.slice(1).flatMap((line) => reader.line(line));
  const replay = catchUp([...older, ...again]);
  assert.equal(replay[0]!.kind, "session-start");
  assert.equal(replay[1]!.kind, "usage");
  assert.equal(replay.filter((event) => event.kind === "turn-end").length, 1, "only the last turn");
});

test("single mode: every thread is one villager named after the environment", () => {
  const reader = new RolloutReader({ session: "codex-hermes", title: "Hermes" });
  const events = lines.flatMap((line) => reader.line(line));
  assert.ok(events.every((event) => event.session === "codex-hermes"));
  const state = createState();
  for (const event of events) applyEngineEvent(state, createLedger(), CTX, event, 5000);
  assert.equal(state.agents.get("codex-hermes")!.name, "Hermes");
});

test("options are read with defaults", () => {
  assert.deepEqual(watchOptions({}), { single: false, activeMinutes: 120, pollMs: 2000, days: 2 });
  assert.deepEqual(watchOptions({ options: { single: true, activeMinutes: 30, pollMs: 10, days: "x" } }), { single: true, activeMinutes: 30, pollMs: 2000, days: 2 });
});

test("the watcher tails new lines, skips old files, and in single mode starts the villager once", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  try {
    const day = join(home, "sessions", "2026", "12", "02");
    mkdirSync(day, { recursive: true });
    const now = Date.now();
    // An old file is left alone.
    const old = join(day, "rollout-2026-12-02T01-00-00-old.jsonl");
    writeFileSync(old, `${lines[0]}\n`);
    utimesSync(old, new Date(now - 5 * 3600_000), new Date(now - 5 * 3600_000));
    // A live one, half written: the last line has no newline yet.
    const live = join(day, "rollout-2026-12-02T10-00-00-live.jsonl");
    writeFileSync(live, `${lines.slice(0, 6).join("\n")}\n${lines[6]!.slice(0, 20)}`);

    const batches: EngineEvent[][] = [];
    const watcher = new RolloutWatcher({ id: "hermes", name: "Hermes", configDir: home, options: { single: true } }, (events) => batches.push(events), () => now);
    watcher.poll();
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0]!.map((event) => event.kind), ["session-start", "turn-start", "usage", "turn-start"]);
    assert.ok(batches[0]!.every((event) => event.session === "codex-hermes"));

    appendFileSync(live, `${lines[6]!.slice(20)}\n${lines.slice(7).join("\n")}\n`);
    watcher.poll();
    assert.equal(batches.length, 2);
    assert.equal(batches[1]!.at(-1)!.kind, "turn-end");
    watcher.poll();
    assert.equal(batches.length, 2, "nothing new, nothing sent");

    // A second thread in single mode: the same villager, which only has its folder filled in.
    writeFileSync(join(day, "rollout-2026-12-02T11-00-00-next.jsonl"), `${lines[0]}\n`);
    watcher.poll();
    assert.deepEqual(batches[2], [{ kind: "session-start", session: "codex-hermes", cwd: "/home/someone/projects/demo", title: "Hermes", quiet: true }]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
