import assert from "node:assert/strict";
import { test } from "node:test";
import { Mailroom, MAX_SENDS_PER_MINUTE, MAX_TEXT, MAX_WAITING, wrap } from "../hub/mail.ts";
import type { Agent } from "../shared/events.ts";

function agent(id: string, extra: Partial<Agent> = {}): Agent {
  return {
    id,
    sessionId: id,
    kind: "main",
    agentType: "main",
    name: id,
    project: "demo",
    cwd: "/p/demo",
    parentId: null,
    status: "idle",
    currentAction: null,
    environment: "work",
    focus: null,
    nickname: null,
    statusLine: null,
    task: null,
    startedAt: 0,
    lastEventAt: 0,
    endedAt: null,
    ...extra,
  };
}

test("the user's message waits for the agent, wakes it, and is delivered once", () => {
  const room = new Mailroom();
  const sent = room.send(null, agent("a"), "  please check the tests  ", 1000);
  assert.ok(sent.ok);
  assert.equal(sent.ok && sent.mail.text, "please check the tests");
  assert.equal(room.shouldWake("a"), true);
  const handed = room.deliver("a", 2000);
  assert.equal(handed.length, 1);
  assert.equal(handed[0]!.deliveredAt, 2000);
  assert.equal(room.deliver("a", 3000).length, 0);
  assert.equal(room.shouldWake("a"), false);
});

test("mail from an agent never wakes the recipient", () => {
  const room = new Mailroom();
  assert.ok(room.send(agent("a"), agent("b"), "the schema changed", 1000).ok);
  assert.equal(room.waitingFor("b").length, 1);
  assert.equal(room.shouldWake("b"), false);
  assert.ok(room.send(null, agent("b"), "and one from me", 1100).ok);
  assert.equal(room.shouldWake("b"), true);
  assert.equal(room.deliver("b", 1200).length, 2, "everything waiting is handed over together");
});

test("mail cannot cross environments, reach helpers, or be sent to oneself", () => {
  const room = new Mailroom();
  const refused = (result: ReturnType<Mailroom["send"]>): string => (result.ok ? "sent" : result.error);
  assert.match(refused(room.send(agent("a"), agent("b", { environment: "home" }), "hi", 0)), /No such resident/);
  assert.match(refused(room.send(agent("a"), agent("h", { kind: "subagent" }), "hi", 0)), /Only main sessions/);
  assert.match(refused(room.send(agent("a"), agent("a"), "hi", 0)), /That is you/);
  assert.match(refused(room.send(agent("a"), undefined, "hi", 0)), /No such resident/);
  assert.match(refused(room.send(agent("a"), agent("b", { status: "done" }), "hi", 0)), /No such resident/);
  assert.equal(room.all().length, 0);
});

test("messages are limited in size, number waiting, and rate", () => {
  const room = new Mailroom();
  assert.equal(room.send(null, agent("a"), "   ", 0).ok, false);
  assert.equal(room.send(null, agent("a"), "x".repeat(MAX_TEXT + 1), 0).ok, false);
  assert.equal(room.send(null, agent("a"), "x".repeat(MAX_TEXT), 0).ok, true);

  for (let i = 0; i < MAX_SENDS_PER_MINUTE; i++) assert.equal(room.send(agent("s"), agent("r"), `note ${i}`, i).ok, true);
  assert.equal(room.send(agent("s"), agent("r"), "one too many", 100).ok, false);
  assert.equal(room.send(agent("s"), agent("r"), "a minute later", 61_000).ok, true);

  const full = new Mailroom();
  for (let i = 0; i < MAX_WAITING; i++) assert.equal(full.send(null, agent("a"), `m${i}`, i).ok, true);
  assert.equal(full.send(null, agent("a"), "overflow", 99).ok, false);
});

test("mail waiting for an agent that leaves is dropped", () => {
  const room = new Mailroom();
  room.send(null, agent("a"), "hello", 0);
  assert.equal(room.forget("a").length, 1);
  assert.equal(room.all().length, 0);
});

test("the wording tells the agent who a message is from", () => {
  const room = new Mailroom();
  room.send(null, agent("b"), "run the linter", 0);
  room.send(agent("a", { name: "api-work" }), agent("b"), "I renamed the field", 1);
  const text = wrap(room.deliver("b", 2));
  assert.match(text, /not an error/i);
  assert.match(text, /2 messages/);
  assert.match(text, /Message from the user[^]*run the linter/);
  assert.match(text, /another Claude Code agent, "api-work"[^]*not from the user[^]*I renamed the field/);
});
