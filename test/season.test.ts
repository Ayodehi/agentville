import assert from "node:assert/strict";
import { test } from "node:test";
import { lookOf, seasonOf } from "../shared/season.ts";
import { SPELL_HOURS, weatherAt, type Weather } from "../shared/weather.ts";

const on = (month: number, day = 15, hour = 12): Date => new Date(2026, month - 1, day, hour);

test("seasons follow the calendar month, and turn over south of the equator", () => {
  assert.deepEqual([1, 3, 6, 9, 11, 12].map((m) => seasonOf(on(m))), ["winter", "spring", "summer", "autumn", "autumn", "winter"]);
  assert.equal(seasonOf(on(1), true), "summer");
  assert.equal(seasonOf(on(10), true), "spring");
});

test("the decorations are up through December, where December is winter", () => {
  assert.equal(lookOf(on(12, 1)), "festive");
  assert.equal(lookOf(on(12, 31)), "festive");
  assert.equal(lookOf(on(1, 1)), "winter");
  assert.equal(lookOf(on(11, 30)), "autumn");
  assert.equal(lookOf(on(12), true), "summer");
});

test("the weather is the same for a whole spell, and for everyone who asks", () => {
  // Spells are counted in universal time, whatever the clock on the wall says.
  const start = new Date(Date.UTC(2026, 3, 10, 0));
  for (let spell = 0; spell < 8; spell++) {
    const first = weatherAt(new Date(start.getTime() + spell * SPELL_HOURS * 3_600_000), "spring");
    const last = weatherAt(new Date(start.getTime() + ((spell + 1) * SPELL_HOURS * 3_600_000 - 1000)), "spring");
    assert.equal(first, last);
  }
});

test("it snows only in winter, rains in the other seasons, and is fair more often than not", () => {
  const seen = (season: "spring" | "summer" | "autumn" | "winter"): Map<Weather, number> => {
    const counts = new Map<Weather, number>();
    for (let spell = 0; spell < 2000; spell++) {
      const weather = weatherAt(new Date(Date.UTC(2026, 0, 1) + spell * SPELL_HOURS * 3_600_000), season);
      counts.set(weather, (counts.get(weather) ?? 0) + 1);
    }
    return counts;
  };
  const winter = seen("winter");
  assert.ok((winter.get("snow") ?? 0) > 400 && !winter.has("rain") && !winter.has("storm"));
  const summer = seen("summer");
  assert.ok(!summer.has("snow") && (summer.get("rain") ?? 0) > 100 && (summer.get("storm") ?? 0) > 60);
  assert.ok((summer.get("clear") ?? 0) + (summer.get("cloudy") ?? 0) > 1400);
});
