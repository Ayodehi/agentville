import assert from "node:assert/strict";
import { test } from "node:test";
import { teleports } from "../web/src/village/roster.ts";
import { WARP_BEYOND, WARP_MS, warpAt, worthWarping } from "../web/src/village/warp.ts";

test("magicians and the mayor teleport; nobody else does", () => {
  assert.equal(teleports({ kind: "resident", agentType: "mayor" }, { id: "sage" }), true);
  assert.equal(teleports({ kind: "resident", agentType: "messenger" }, { id: "courier" }), false, "the messenger runs");
  assert.equal(teleports({ kind: "main", agentType: "main" }, { id: "pyromancer" }), true);
  assert.equal(teleports({ kind: "main", agentType: "main" }, { id: "astronomer" }), true);
  assert.equal(teleports({ kind: "main", agentType: "main" }, { id: "knight" }), false);
  assert.equal(teleports({ kind: "subagent", agentType: "Plan" }, { id: "scribe" }), false);
  assert.equal(teleports({ kind: "main", agentType: "main" }, null), false);
});

test("only a trip worth a portal is made by one", () => {
  assert.equal(worthWarping({ x: 0, y: 0 }, { x: WARP_BEYOND - 1, y: 0 }), false);
  assert.equal(worthWarping({ x: 0, y: 0 }, { x: WARP_BEYOND, y: 30 }), true);
});

test("a trip: stand while it opens, sink, jump, rise, done", () => {
  const sinkStart = WARP_MS.open;
  const jumpAt = WARP_MS.open + WARP_MS.enter;
  const end = jumpAt + WARP_MS.emerge;
  assert.deepEqual(warpAt(0), { presence: 1, farOpen: false, jumped: false, done: false });
  assert.equal(warpAt(sinkStart).presence, 1);
  assert.equal(warpAt(sinkStart + WARP_MS.enter / 2).presence, 0.5);
  assert.equal(warpAt(jumpAt - 1).jumped, false);
  assert.ok(warpAt(jumpAt - 1).farOpen, "the far portal is alight before the character arrives");
  assert.deepEqual(warpAt(jumpAt), { presence: 0, farOpen: true, jumped: true, done: false });
  assert.equal(warpAt(jumpAt + WARP_MS.emerge / 2).presence, 0.5);
  assert.deepEqual(warpAt(end), { presence: 1, farOpen: true, jumped: true, done: true });
  // Presence never leaves 0..1 and never rises before the jump.
  let last = 1;
  for (let t = 0; t <= jumpAt; t += 20) {
    const now = warpAt(t).presence;
    assert.ok(now >= 0 && now <= last);
    last = now;
  }
});
