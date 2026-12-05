import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHeld } from "../web/src/village/held.ts";

test("what Settings holds keeps only seasons, weathers and times it knows", () => {
  assert.deepEqual(parseHeld({ season: "festive", weather: "storm", time: "night" }), { season: "festive", weather: "storm", time: "night" });
  assert.deepEqual(parseHeld({ season: "monsoon", weather: "frogs", time: "21:30", other: 1 }), {});
  assert.deepEqual(parseHeld({ weather: "snow" }), { weather: "snow" });
  assert.deepEqual(parseHeld(null), {});
  assert.deepEqual(parseHeld("winter"), {});
});
