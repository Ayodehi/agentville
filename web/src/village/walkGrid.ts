// Which parts of the village can be walked on, as a coarse grid.
// Built from the road layout today; a painted map will supply a mask image
// later, and only `buildWalkGrid` needs to change. No Phaser imports, so this
// runs in tests.

import { PLAZA, ROADS, WORLD, type Road } from "./villageData.ts";

export const CELL = 16;

export interface WalkGrid {
  cols: number;
  rows: number;
  cell: number;
  /** 1 = walkable, row-major. */
  cells: Uint8Array;
}

function distanceToSegment(
  px: number,
  py: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function onRoad(x: number, y: number, road: Road): boolean {
  for (let i = 0; i < road.points.length - 1; i++) {
    if (distanceToSegment(x, y, road.points[i]!, road.points[i + 1]!) <= road.width / 2) return true;
  }
  return false;
}

export function buildWalkGrid(): WalkGrid {
  const cols = Math.ceil(WORLD.width / CELL);
  const rows = Math.ceil(WORLD.height / CELL);
  const cells = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * CELL + CELL / 2;
      const y = row * CELL + CELL / 2;
      const fromPlaza = Math.hypot(x - PLAZA.x, y - PLAZA.y);
      const inPlaza = fromPlaza <= PLAZA.radius;
      const inFountain = fromPlaza <= PLAZA.fountainRadius + CELL / 2;
      if (!inFountain && (inPlaza || ROADS.some((road) => onRoad(x, y, road)))) {
        cells[row * cols + col] = 1;
      }
    }
  }
  return { cols, rows, cell: CELL, cells };
}

export function cellAt(grid: WalkGrid, x: number, y: number): { col: number; row: number } {
  return {
    col: Math.max(0, Math.min(grid.cols - 1, Math.floor(x / grid.cell))),
    row: Math.max(0, Math.min(grid.rows - 1, Math.floor(y / grid.cell))),
  };
}

export function isWalkable(grid: WalkGrid, col: number, row: number): boolean {
  return col >= 0 && row >= 0 && col < grid.cols && row < grid.rows && grid.cells[row * grid.cols + col] === 1;
}

/** Every cell reachable on foot from the given world position. */
export function reachableFrom(grid: WalkGrid, x: number, y: number): Uint8Array {
  const seen = new Uint8Array(grid.cols * grid.rows);
  const start = cellAt(grid, x, y);
  if (!isWalkable(grid, start.col, start.row)) return seen;
  const queue = [start];
  seen[start.row * grid.cols + start.col] = 1;
  while (queue.length > 0) {
    const { col, row } = queue.pop()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = col + dc;
      const nr = row + dr;
      if (isWalkable(grid, nc, nr) && seen[nr * grid.cols + nc] === 0) {
        seen[nr * grid.cols + nc] = 1;
        queue.push({ col: nc, row: nr });
      }
    }
  }
  return seen;
}
