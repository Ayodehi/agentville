import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createState } from "../hub/state.ts";
import { applyEngineEvent, createLedger, engineDetails } from "../hub/engines/ingest.ts";
import { OPENCODE_EVENT_TYPES, OpenCodeTranslator, opencodeTool, patchPath, translatorFor } from "../hub/engines/opencode.ts";
import { adapterFor } from "../hub/engines/registry.ts";
import type { EngineEvent } from "../hub/engines/types.ts";
import plugin, { slim } from "../integrations/opencode/server.js";

// Made-up events with the same shapes OpenCode 2.4 publishes (no real session in them).
const FIXTURE = fileURLToPath(new URL("./fixtures/opencode/events.jsonl", import.meta.url));
const posted: unknown[] = readFileSync(FIXTURE, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const SESSION = "ses_demo0001";
const CHILD = "ses_child001";
const CTX = { engine: "opencode", environment: "opencode" };

function eventsOf(translator = new OpenCodeTranslator()): EngineEvent[] {
  return posted.flatMap((event) => translator.translate(event));
}

test("the opencode adapter is registered, as a translator for posted events", () => {
  assert.ok(adapterFor("opencode")?.translator);
  assert.equal(adapterFor("opencode")?.watch, undefined);
});

test("tool names map to kinds", () => {
  assert.deepEqual(opencodeTool("shell", { command: "npm test", description: "Run the tests" }), { tool: "shell", input: { command: "npm test", description: "Run the tests" } });
  assert.deepEqual(opencodeTool("read", { path: "a.ts" }), { tool: "read", input: { path: "a.ts" } });
  assert.equal(opencodeTool("edit", { filePath: "a.ts" }).input.path, "a.ts", "1.x spelling");
  assert.equal(opencodeTool("patch", { patchText: "*** Begin Patch\n*** Add File: b.ts\n+x" }).input.path, "b.ts");
  assert.equal(opencodeTool("grep", { pattern: "x" }).tool, "search");
  assert.equal(opencodeTool("glob", { pattern: "*.ts" }).tool, "find");
  assert.equal(opencodeTool("webfetch", { url: "https://e.x" }).tool, "web-fetch");
  assert.equal(opencodeTool("websearch", { query: "q" }).tool, "web-search");
  assert.equal(opencodeTool("subagent", { description: "look" }).tool, "spawn");
  assert.equal(opencodeTool("todowrite", {}).tool, "plan");
  assert.equal(opencodeTool("something_new", {}).tool, "other");
  assert.equal(patchPath("nothing"), undefined);
});

test("the plugin subscribes to exactly the events the translator reads", () => {
  const source = readFileSync(fileURLToPath(new URL("../integrations/opencode/server.js", import.meta.url)), "utf8");
  const listed = [...source.matchAll(/^ {2}"([a-z.]+)",$/gm)].map((match) => match[1]);
  assert.deepEqual(listed, [...OPENCODE_EVENT_TYPES]);
});

test("a session reads as a start, one turn with tools, a helper, a permission, a question and a finished turn", () => {
  const events = eventsOf();
  assert.deepEqual(events[0], { kind: "session-start", session: SESSION, cwd: "/home/someone/projects/demo", title: "New session", model: "glm-test" });
  assert.deepEqual(
    events.map((event) => event.kind),
    ["session-start", "turn-start", "usage", "tool-start", "tool-end", "tool-start", "tool-end", "usage", "waiting", "resumed", "tool-start", "tool-end", "tool-start", "subagent-start", "tool-start", "tool-end", "subagent-stop", "tool-end", "tool-start", "tool-end", "waiting", "resumed", "reply", "usage", "turn-end"],
  );
  const tools = events.flatMap((event) => (event.kind === "tool-start" ? [event.tool] : []));
  assert.deepEqual(tools, ["read", "search", "shell", "spawn", "find", "edit"]);
  const waiting = events.find((event) => event.kind === "waiting");
  assert.deepEqual(waiting, { kind: "waiting", session: SESSION, reason: "permission", tool: "shell", name: "shell", input: { command: "npm test" } });
  const failed = events.find((event) => event.kind === "tool-end" && event.error);
  assert.equal(failed?.kind === "tool-end" && failed.error, "exit 1");
  // The helper's work is told as the helper's, within the session it works for.
  const helper = events.filter((event) => event.agent === CHILD);
  assert.deepEqual(helper.map((event) => event.kind), ["subagent-start", "tool-start", "tool-end", "subagent-stop"]);
  assert.ok(helper.every((event) => event.session === SESSION));
});

test("replaying the fixture: the villager arrives, shows glm, visits the right buildings and ends idle", () => {
  const state = createState();
  const ledger = createLedger();
  const seen: Array<{ status: string; tool: string | null }> = [];
  let now = 1000;
  for (const event of eventsOf()) {
    applyEngineEvent(state, ledger, CTX, event, (now += 2500));
    const agent = state.agents.get(SESSION);
    if (agent) seen.push({ status: agent.status, tool: agent.currentAction?.tool ?? null });
  }
  const agent = state.agents.get(SESSION)!;
  assert.equal(agent.engine, "opencode");
  assert.equal(agent.model, "glm-test");
  assert.equal(agent.project, "demo");
  assert.equal(agent.status, "idle");
  assert.equal(agent.task, "Fix the failing test in parser.ts");
  assert.ok(seen.some((step) => step.status === "waiting"), "the permission shows as waiting");
  assert.deepEqual([...new Set(seen.map((step) => step.tool).filter(Boolean))], ["Read", "Grep", "Bash", "Task", "Edit"]);
  const details = engineDetails(ledger, SESSION)!;
  assert.equal(details.model, "glm-test");
  assert.equal(details.lastMessage, "Fixed: the parser skipped blank lines.");
  assert.equal(details.contextTokens, 12000);
  assert.equal(details.outputTokens, 600);
  assert.ok(state.feed.some((item) => item.text === "Reading src/parser.ts"));
});

test("busy and idle from the status events alone also make a turn, once", () => {
  const translator = new OpenCodeTranslator();
  translator.translate({ type: "session.created", data: { sessionID: "ses_a", title: "t" } });
  const busy = { type: "session.status", data: { sessionID: "ses_a", status: { type: "busy" } } };
  const idle = { type: "session.status", data: { sessionID: "ses_a", status: { type: "idle" } } };
  assert.deepEqual(translator.translate(busy).map((event) => event.kind), ["turn-start"]);
  assert.deepEqual(translator.translate(busy), []);
  assert.deepEqual(translator.translate(idle).map((event) => event.kind), ["turn-end"]);
  assert.deepEqual(translator.translate(idle), []);
});

test("a session first heard from mid-way (made before OpenCode loaded the plugin) still arrives, once, in its folder", () => {
  // OpenCode 2.4 loads plugins when a folder's first turn starts, so the session.created before it is never sent.
  const translator = new OpenCodeTranslator();
  const location = { directory: "/home/someone/projects/demo" };
  const first = translator.translate({ type: "session.inbox.enqueued", location, data: { sessionID: "ses_late", item: { type: "user", payload: { text: "list the files" } } } });
  assert.deepEqual(first, [
    { kind: "session-start", session: "ses_late", cwd: "/home/someone/projects/demo" },
    { kind: "turn-start", session: "ses_late", prompt: "list the files" },
  ]);
  assert.deepEqual(translator.translate({ type: "session.execution.started", location, data: { sessionID: "ses_late" } }), []);
  assert.deepEqual(translator.translate({ type: "session.execution.succeeded", location, data: { sessionID: "ses_late" } }).map((event) => event.kind), ["turn-end"]);
  // Nothing to show is not an arrival; a session that is going away does not arrive first.
  assert.deepEqual(translator.translate({ type: "session.tool.success", data: { sessionID: "ses_quiet", id: "never-called" } }), []);
  assert.deepEqual(translator.translate({ type: "session.deleted", data: { sessionID: "ses_gone" } }), [{ kind: "session-end", session: "ses_gone", reason: "deleted" }]);
  const state = createState();
  const ledger = createLedger();
  for (const event of first) applyEngineEvent(state, ledger, CTX, event, 1000);
  assert.equal(state.agents.get("ses_late")!.project, "demo");
});

test("a deleted session leaves; odd input gives nothing", () => {
  const translator = new OpenCodeTranslator();
  translator.translate({ type: "session.created", data: { sessionID: "ses_a" } });
  assert.deepEqual(translator.translate({ type: "session.deleted", data: { sessionID: "ses_a" } }), [{ kind: "session-end", session: "ses_a", reason: "deleted" }]);
  assert.deepEqual(translator.translate(null), []);
  assert.deepEqual(translator.translate({ type: "session.tool.called", data: {} }), []);
  assert.deepEqual(translator.translate({ type: "session.tool.success", data: { sessionID: "ses_a", id: "never-called" } }), []);
  assert.deepEqual(translator.translate({ type: "permission.replied", data: { requestID: "per_unknown" } }), []);
  assert.deepEqual(translator.translate({ type: "session.created", data: { sessionID: "../../" } }), []);
});

test("single mode: every session is one villager named after the environment", () => {
  const translate = translatorFor({ id: "notes", name: "Notes", options: { single: true } });
  const events = [...posted, { type: "session.created", data: { sessionID: "ses_next", title: "Another" } }].flatMap((event) => translate(event));
  assert.ok(events.every((event) => event.session === "opencode-notes"));
  assert.equal(events.filter((event) => event.kind === "session-start").length, 1, "arrives once");
  const state = createState();
  const ledger = createLedger();
  for (const event of events) applyEngineEvent(state, ledger, CTX, event, 5000);
  assert.equal(state.agents.get("opencode-notes")!.name, "Notes");
  assert.equal(state.agents.get("opencode-notes")!.model, "glm-test");
});

test("the plugin's events keep what the village reads and leave tool output, files and raw output behind", () => {
  const out = posted.map((event) => slim(event as never));
  const text = JSON.stringify(out);
  for (const secret of ["(file contents)", "(matches)", "(report)", "\"permissions\"", "\"source\""]) assert.ok(!text.includes(secret), secret);
  // What it keeps still reads the same.
  const fromSlim = out.flatMap((event) => new OpenCodeTranslator().translate(event));
  assert.ok(fromSlim.length > 0);
  assert.deepEqual(
    posted.reduce<{ t: OpenCodeTranslator; e: EngineEvent[] }>((acc, event) => ({ t: acc.t, e: [...acc.e, ...acc.t.translate(slim(event as never))] }), { t: new OpenCodeTranslator(), e: [] }).e,
    eventsOf(),
  );
});

test("the plugin keeps names, not contents: no subagent prompt, file body, edit string or patch body leaves OpenCode", () => {
  const called = (name: string, input: Record<string, unknown>) => slim({ type: "session.tool.called", data: { sessionID: "ses_a", id: "c1", name, input, executed: true, extra: "(stray)" } } as never);
  const leaks = [
    called("subagent", { agent: "explore", description: "Find the tests", prompt: "(secret subagent prompt)" }),
    called("write", { path: "a.ts", content: "(secret file contents)" }),
    called("edit", { path: "a.ts", oldString: "(secret old)", newString: "(secret new)" }),
    called("patch", { patchText: "*** Begin Patch\n*** Update File: a.ts\n@@\n-(secret removed)\n+(secret added)\n*** End Patch" }),
    slim({ type: "session.created", data: { sessionID: "ses_a", title: "t", instructions: "(secret rules)", env: { TOKEN: "(secret)" } } } as never),
    slim({ type: "permission.asked", data: { id: "p", sessionID: "ses_a", action: "edit", resources: ["a.ts"], metadata: { diff: "(secret diff)" } } } as never),
    slim({ type: "session.tool.failed", data: { sessionID: "ses_a", id: "c1", error: { message: "exit 1", stack: "(secret stack)" } } } as never),
    slim({ type: "session.step.ended", data: { sessionID: "ses_a", tokens: { input: 1, output: 2 }, request: "(secret request)" } } as never),
    slim({ type: "session.tool.input.delta", data: { sessionID: "ses_a", id: "c1", delta: "(secret delta)" } } as never),
  ];
  assert.ok(!JSON.stringify(leaks).includes("secret"), JSON.stringify(leaks));
  assert.ok(!JSON.stringify(leaks).includes("stray"));
  // What the village does read still gets through.
  assert.deepEqual((leaks[0] as unknown as { data: { input: unknown } }).data.input, { description: "Find the tests" });
  assert.deepEqual((leaks[1] as unknown as { data: { input: unknown } }).data.input, { path: "a.ts" });
  assert.equal(opencodeTool("patch", (leaks[3] as unknown as { data: { input: Record<string, unknown> } }).data.input).input.path, "a.ts");
});

test("a plugin given a bad environment id stays off instead of posting to another environment", () => {
  let subscribed = false;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const stop = plugin.setup({ options: { environment: "Not Valid" }, event: { subscribe: () => { subscribed = true; return (async function* () {})(); } } });
    stop();
  } finally {
    console.warn = warn;
  }
  assert.equal(subscribed, false);
});

test("a helper that finished stays a helper: a late event is dropped, a resumed run comes back as the same helper", () => {
  const translator = new OpenCodeTranslator();
  translator.translate({ type: "session.created", data: { sessionID: "ses_p", title: "t" } });
  translator.translate({ type: "session.created", data: { sessionID: "ses_c", parentID: "ses_p", title: "look" } });
  const stop = translator.translate({ type: "session.execution.succeeded", data: { sessionID: "ses_c" } });
  assert.deepEqual(stop, [{ kind: "subagent-stop", session: "ses_p", agent: "ses_c" }]);
  // A late event is not a new top-level villager.
  assert.deepEqual(translator.translate({ type: "session.tool.called", data: { sessionID: "ses_c", id: "late", name: "read", input: { path: "a" } } }), []);
  // A resumed run is announced again, under the same parent.
  assert.deepEqual(translator.translate({ type: "session.execution.started", data: { sessionID: "ses_c" } }), [{ kind: "subagent-start", session: "ses_p", agent: "ses_c" }]);
  const tool = translator.translate({ type: "session.tool.called", data: { sessionID: "ses_c", id: "t2", name: "read", input: { path: "b" } } });
  assert.deepEqual(tool.map((event) => [event.kind, event.session, event.agent]), [["tool-start", "ses_p", "ses_c"]]);
  // Deleted: gone for good.
  assert.deepEqual(translator.translate({ type: "session.deleted", data: { sessionID: "ses_c" } }).map((event) => event.kind), ["subagent-stop"]);
  assert.deepEqual(translator.translate({ type: "session.deleted", data: { sessionID: "ses_c" } }), [{ kind: "session-end", session: "ses_c", reason: "deleted" }]);
});

test("a turn that was joined mid-way still ends", () => {
  const translator = new OpenCodeTranslator();
  const first = translator.translate({ type: "session.tool.called", data: { sessionID: "ses_m", id: "t1", name: "read", input: { path: "a" } } });
  assert.deepEqual(first.map((event) => event.kind), ["session-start", "tool-start"]);
  assert.deepEqual(translator.translate({ type: "session.execution.succeeded", data: { sessionID: "ses_m" } }).map((event) => event.kind), ["turn-end"]);
  assert.deepEqual(translator.translate({ type: "session.status", data: { sessionID: "ses_m", status: { type: "idle" } } }), []);
});

test("a helper of a parent never announced brings its parent in first", () => {
  const translator = new OpenCodeTranslator();
  const events = translator.translate({ type: "session.created", location: { directory: "/w/demo" }, data: { sessionID: "ses_c", parentID: "ses_p", title: "look" } });
  assert.deepEqual(events.map((event) => [event.kind, event.session]), [["session-start", "ses_p"], ["subagent-start", "ses_p"]]);
  assert.equal(events[0]!.kind === "session-start" && events[0]!.cwd, "/w/demo");
});

test("a steering message does not start a second turn; a queued one is the next turn's prompt", () => {
  const translator = new OpenCodeTranslator();
  const user = (text: string, delivery: string) => ({ type: "session.inbox.enqueued", data: { sessionID: "ses_s", item: { type: "user", payload: { text }, delivery } } });
  assert.deepEqual(translator.translate(user("first", "steer")).map((event) => event.kind), ["session-start", "turn-start"]);
  assert.deepEqual(translator.translate(user("actually, use tabs", "steer")), []);
  assert.deepEqual(translator.translate(user("then run lint", "queue")), []);
  translator.translate({ type: "session.execution.succeeded", data: { sessionID: "ses_s" } });
  assert.deepEqual(translator.translate({ type: "session.execution.started", data: { sessionID: "ses_s" } }), [{ kind: "turn-start", session: "ses_s", prompt: "then run lint" }]);
});

test("per-session bookkeeping is released when the turn or session ends", () => {
  const translator = new OpenCodeTranslator();
  const maps = translator as unknown as Record<"toolNames" | "calls" | "waiting" | "parents" | "live", Map<string, unknown> | Set<string>>;
  translator.translate({ type: "session.created", data: { sessionID: "ses_k" } });
  translator.translate({ type: "session.created", data: { sessionID: "ses_kc", parentID: "ses_k" } });
  translator.translate({ type: "session.tool.input.started", data: { sessionID: "ses_k", id: "n1", name: "read" } });
  translator.translate({ type: "session.tool.called", data: { sessionID: "ses_k", id: "c1", name: "read", input: {} } });
  translator.translate({ type: "permission.asked", data: { id: "p1", sessionID: "ses_k", action: "shell" } });
  translator.translate({ type: "session.execution.started", data: { sessionID: "ses_k" } });
  translator.translate({ type: "session.execution.succeeded", data: { sessionID: "ses_k" } });
  assert.equal(maps.toolNames.size + maps.calls.size + maps.waiting.size, 0);
  translator.translate({ type: "session.deleted", data: { sessionID: "ses_k" } });
  assert.equal(maps.parents.size + maps.live.size, 0);
});

test("the plugin posts its events to the hub's engine route, and shrugs when the hub is away", async () => {
  const bodies: Array<{ url: string | undefined; origin: string | undefined; body: unknown }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push({ url: req.url, origin: req.headers.origin, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  let subscribedTypes: readonly string[] | undefined;
  async function* events(options?: { types?: readonly string[] }) {
    subscribedTypes = options?.types;
    for (const event of posted.slice(1, 4)) yield event;
  }
  const stop = plugin.setup({ options: { environment: "notes", port }, event: { subscribe: (options) => events(options) } });
  try {
    for (let i = 0; i < 50 && bodies.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(bodies.length >= 1);
    assert.equal(bodies[0]!.url, "/engines/notes");
    assert.equal(bodies[0]!.origin, undefined);
    const sent = bodies.flatMap((entry) => entry.body as unknown[]);
    assert.deepEqual(sent.map((event) => (event as { type: string }).type), ["session.created", "session.inbox.enqueued", "session.execution.started"]);
    assert.deepEqual(subscribedTypes, [...OPENCODE_EVENT_TYPES]);
  } finally {
    stop();
    await new Promise((resolve) => server.close(resolve));
  }
  // Nothing listening: setup and sending must not throw.
  const quiet = plugin.setup({ options: { port }, event: { subscribe: () => events() } });
  await new Promise((resolve) => setTimeout(resolve, 150));
  quiet();
});
