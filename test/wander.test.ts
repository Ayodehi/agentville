import assert from "node:assert/strict";
import { test } from "node:test";
import { STROLL_SPOTS } from "../web/src/village/villageData.ts";
import { buildWalkGrid, cellAt, isWalkable, reachableFrom } from "../web/src/village/walkGrid.ts";
import { PLAZA } from "../web/src/village/villageData.ts";
import { newStroll, PAUSE_MS, REST_MS, stepStroll } from "../web/src/village/wander.ts";

const none = new Set<number>();

test("a villager rests at the tavern, strolls to a spot, stands, and moves on", () => {
  const stroll = newStroll(() => 0); // shortest rest
  assert.equal(stepStroll(stroll, 0, true, 5, none), null, "still walking to the tavern");
  assert.equal(stepStroll(stroll, 1000, false, 5, none), null, "arrived: the rest starts now");
  assert.equal(stepStroll(stroll, 1000 + REST_MS[0] - 1, false, 5, none), null);
  const first = stepStroll(stroll, 1000 + REST_MS[0], false, 5, none, () => 0.99);
  assert.equal(first, 4, "sets off for a spot");

  assert.equal(stepStroll(stroll, 40_000, true, 5, none), null, "walking there");
  assert.equal(stepStroll(stroll, 50_000, false, 5, none), null, "arrived: the pause starts now");
  assert.ok(stroll.wait >= PAUSE_MS[0] && stroll.wait <= PAUSE_MS[1]);
  assert.equal(stepStroll(stroll, 50_000 + stroll.wait - 1, false, 5, none), null);
  // A high roll strolls on to a different spot; a low one goes home.
  const second = stepStroll(stroll, 50_000 + stroll.wait, false, 5, none, () => 0.99);
  assert.equal(typeof second, "number");
  assert.notEqual(second, first);
  stepStroll(stroll, 100_000, false, 5, none);
  assert.equal(stepStroll(stroll, 200_000, false, 5, none, () => 0), "home");
  assert.equal(stroll.spot, null);
});

test("villagers do not share a spot, and with none free they stay or go home", () => {
  const stroll = newStroll(() => 0);
  stepStroll(stroll, 0, false, 3, none);
  assert.equal(stepStroll(stroll, REST_MS[0], false, 3, new Set([0, 1]), () => 0), 2);
  const resting = newStroll(() => 0);
  stepStroll(resting, 0, false, 2, none);
  assert.equal(stepStroll(resting, REST_MS[0], false, 2, new Set([0, 1])), null, "every spot is taken: keep resting");
  stepStroll(stroll, 100_000, false, 3, none);
  assert.equal(stepStroll(stroll, 200_000, false, 3, new Set([0, 1]), () => 0.99), "home", "nowhere else to stroll to");
});

test("every stroll spot is on walkable ground that can be reached", () => {
  const grid = buildWalkGrid();
  const reachable = reachableFrom(grid, PLAZA.x + PLAZA.radius - 20, PLAZA.y);
  for (const spot of STROLL_SPOTS) {
    const { col, row } = cellAt(grid, spot.x, spot.y);
    assert.ok(isWalkable(grid, col, row), `spot ${spot.x},${spot.y} is not walkable`);
    assert.equal(reachable[row * grid.cols + col], 1, `spot ${spot.x},${spot.y} is cut off`);
  }
});
