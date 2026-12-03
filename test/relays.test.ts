import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_PENDING_RELAYS, RELAY_KEEP_MS, Relays } from "../hub/relays.ts";

const fenn = { id: "s1", name: "Fenn" };

test("a draft waits until it is taken, once", () => {
  const relays = new Relays();
  const draft = relays.propose(fenn, "  Please post the PR.  ", false, 1000);
  assert.ok(typeof draft !== "string");
  assert.deepEqual(relays.list(1001), [{ id: draft.id, to: "s1", toName: "Fenn", text: "Please post the PR.", afterOutside: false, createdAt: 1000 }]);
  assert.equal(relays.take(draft.id, 1002)?.text, "Please post the PR.");
  assert.equal(relays.take(draft.id, 1003), null, "it cannot be sent twice");
  assert.deepEqual(relays.list(1004), []);
});

test("empty, over-long and too many drafts are refused", () => {
  const relays = new Relays();
  assert.match(relays.propose(fenn, "   ", false, 0) as string, /empty/);
  assert.match(relays.propose(fenn, "x".repeat(2001), false, 0) as string, /too long/);
  for (let i = 0; i < MAX_PENDING_RELAYS; i++) assert.ok(typeof relays.propose(fenn, `m${i}`, false, i) !== "string");
  assert.match(relays.propose(fenn, "one more", false, 10) as string, /already 5/);
});

test("a draft nobody deals with is dropped, and one written after outside reading says so", () => {
  const relays = new Relays();
  const draft = relays.propose(fenn, "hello", true, 0);
  assert.ok(typeof draft !== "string" && draft.afterOutside);
  assert.equal(relays.list(RELAY_KEEP_MS - 1).length, 1);
  assert.equal(relays.take(draft.id, RELAY_KEEP_MS), null);
});
