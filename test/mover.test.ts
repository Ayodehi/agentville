import assert from "node:assert/strict";
import { test } from "node:test";
import { JOG_SPEED, LONGEST_TRIP_S, Mover, SPRINT_SPEED, speedFor, WALK_SPEED } from "../web/src/village/mover.ts";

test("short trips are walked, longer ones run fast enough to be over in time", () => {
  assert.equal(speedFor(100), WALK_SPEED);
  assert.equal(speedFor(320), WALK_SPEED);
  assert.equal(speedFor(360), JOG_SPEED);
  assert.equal(speedFor(900), 900 / LONGEST_TRIP_S);
  assert.equal(speedFor(5000), SPRINT_SPEED, "nobody outruns the top speed");
  assert.equal(speedFor(5000, true), WALK_SPEED, "a stroll is never hurried");
  for (const distance of [400, 800, 1200, 1500]) assert.ok(distance / speedFor(distance) <= LONGEST_TRIP_S + 1e-9, `${distance} px in time`);
});

test("a long route is sprinted all the way and arrives on time", () => {
  const mover = new Mover({ x: 0, y: 0 });
  mover.follow([{ x: 1200, y: 0 }], "up");
  assert.equal(mover.sprinting, true);
  let seconds = 0;
  while (!mover.update(0.05)) {
    seconds += 0.05;
    assert.ok(mover.sprinting, "it does not slow as it nears");
    assert.ok(seconds < 5);
  }
  assert.ok(seconds <= LONGEST_TRIP_S + 0.1, `took ${seconds}`);
  assert.deepEqual([mover.x, mover.y, mover.direction, mover.sprinting, mover.jogging], [1200, 0, "up", false, false]);
});

test("someone whose trade is to hurry never walks", () => {
  const mover = new Mover({ x: 0, y: 0 });
  mover.follow([{ x: 100, y: 0 }]);
  assert.equal(mover.jogging, false);
  mover.hurry();
  assert.equal(mover.jogging, true);
});
