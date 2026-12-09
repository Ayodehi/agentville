import assert from "node:assert/strict";
import { test } from "node:test";
import { darknessAsked, darknessAt, SUN } from "../shared/daylight.ts";

const at = (hour: number, minute = 0): Date => new Date(2026, 5, 15, hour, minute);

test("it is light at noon and dark at midnight in every season", () => {
  for (const season of ["spring", "summer", "autumn", "winter"] as const) {
    assert.equal(darknessAt(at(12), season), 0);
    assert.equal(darknessAt(at(0), season), 1);
    assert.equal(darknessAt(at(23, 30), season), 1);
  }
});

test("dusk and dawn are half dark at the sun's hours, and darkness only grows through the evening", () => {
  assert.equal(darknessAt(at(21), "summer"), 0.5);
  assert.equal(darknessAt(at(5, 30), "summer"), 0.5);
  let last = 0;
  for (let minute = 12 * 60; minute < 24 * 60; minute += 5) {
    const now = darknessAt(at(Math.floor(minute / 60), minute % 60), "autumn");
    assert.ok(now >= last);
    last = now;
  }
});

test("winter nights are longer than summer ones", () => {
  assert.ok(darknessAt(at(18), "winter") === 1);
  assert.ok(darknessAt(at(18), "summer") === 0);
  assert.ok(SUN.winter.set - SUN.winter.rise < SUN.summer.set - SUN.summer.rise);
});

test("a time can be asked for by name or by the clock", () => {
  assert.equal(darknessAsked("night", "summer"), 1);
  assert.equal(darknessAsked("day", "winter"), 0);
  assert.equal(darknessAsked("dusk", "spring"), 0.5);
  assert.equal(darknessAsked("23:00", "summer"), 1);
  assert.equal(darknessAsked("", "summer"), null);
  assert.equal(darknessAsked("25:00", "summer"), null);
});
