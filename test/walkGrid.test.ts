import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILDINGS, PLAZA, doorOf } from "../web/src/village/villageData.ts";
import { buildWalkGrid, cellAt, isWalkable, reachableFrom } from "../web/src/village/walkGrid.ts";

const grid = buildWalkGrid();

test("every building's door can be reached on foot from the plaza", () => {
  const reachable = reachableFrom(grid, PLAZA.x + PLAZA.radius - 20, PLAZA.y);
  for (const building of BUILDINGS) {
    const door = doorOf(building);
    const { col, row } = cellAt(grid, door.x, door.y);
    assert.equal(reachable[row * grid.cols + col], 1, `${building.name} door is cut off`);
  }
});

test("no walkable ground lies inside a building", () => {
  for (const building of BUILDINGS) {
    const left = building.x - building.w / 2;
    for (let y = building.y - building.h; y < building.y; y += grid.cell) {
      for (let x = left; x < left + building.w; x += grid.cell) {
        const { col, row } = cellAt(grid, x, y);
        const cx = col * grid.cell + grid.cell / 2;
        const cy = row * grid.cell + grid.cell / 2;
        // Only cells whose centre is inside the footprint count.
        if (cx < left || cx > left + building.w || cy < building.y - building.h || cy > building.y) continue;
        assert.ok(!isWalkable(grid, col, row), `${building.name} overlaps a road at ${cx},${cy}`);
      }
    }
  }
});

test("the fountain is not walkable", () => {
  const { col, row } = cellAt(grid, PLAZA.x, PLAZA.y);
  assert.ok(!isWalkable(grid, col, row));
});
