import assert from "node:assert/strict";
import { test } from "node:test";
import { compactNumber, cycle, duration, keepIfPresent } from "../web/src/village/selection.ts";

test("Tab steps through the party and wraps round", () => {
  const order = ["a", "b", "c"];
  assert.equal(cycle(order, null), "a");
  assert.equal(cycle(order, "a"), "b");
  assert.equal(cycle(order, "c"), "a");
  assert.equal(cycle(order, "a", -1), "c");
  assert.equal(cycle(order, null, -1), "c");
  assert.equal(cycle(order, "gone"), "a", "a helper is selected: start from the first");
  assert.equal(cycle([], "a"), null);
});

test("the selection is dropped when that resident leaves", () => {
  assert.equal(keepIfPresent("a", ["a", "b"]), "a");
  assert.equal(keepIfPresent("a", ["b"]), null);
  assert.equal(keepIfPresent(null, ["a"]), null);
});

test("numbers and times are shortened for the status window", () => {
  assert.equal(compactNumber(950), "950");
  assert.equal(compactNumber(331_173), "331k");
  assert.equal(compactNumber(2_341_554), "2.3M");
  assert.equal(duration(42_000), "42s");
  assert.equal(duration(75_000), "1m 15s");
  assert.equal(duration(3_700_000), "1h 1m");
  assert.equal(duration(-5), "0s");
});
