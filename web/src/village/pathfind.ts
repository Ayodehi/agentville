// Finding a way along the roads. No Phaser here, so it can be tested.

import { cellAt, isWalkable, type WalkGrid } from "./walkGrid.ts";

export interface Point {
  x: number;
  y: number;
}

const centre = (grid: WalkGrid, col: number, row: number): Point => ({
  x: col * grid.cell + grid.cell / 2,
  y: row * grid.cell + grid.cell / 2,
});

/** The point itself if it is on walkable ground, otherwise the middle of the closest walkable cell. */
export function nearestWalkable(grid: WalkGrid, point: Point): Point {
  const here = cellAt(grid, point.x, point.y);
  if (isWalkable(grid, here.col, here.row)) return point;
  let best: Point = point;
  let bestDistance = Infinity;
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      if (grid.cells[row * grid.cols + col] !== 1) continue;
      const c = centre(grid, col, row);
      const distance = Math.hypot(c.x - point.x, c.y - point.y);
      if (distance < bestDistance) [best, bestDistance] = [c, distance];
    }
  }
  return best;
}

/** True if the straight line between two points stays on walkable ground. */
export function clearLine(grid: WalkGrid, a: Point, b: Point): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
  for (let i = 0; i <= steps; i++) {
    const cell = cellAt(grid, a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps);
    if (!isWalkable(grid, cell.col, cell.row)) return false;
  }
  return true;
}

/**
 * The route from one point to another as a short list of points to walk to in
 * turn, ending at `to`. Either end may be off the roads: the route then starts
 * or ends with a straight step to or from the nearest road. Returns just
 * `[to]` when no road route exists, so a character is never left stranded.
 */
export function findPath(grid: WalkGrid, from: Point, to: Point): Point[] {
  const startPoint = nearestWalkable(grid, from);
  const goalPoint = nearestWalkable(grid, to);
  const start = cellAt(grid, startPoint.x, startPoint.y);
  const goal = cellAt(grid, goalPoint.x, goalPoint.y);
  const index = (col: number, row: number): number => row * grid.cols + col;

  // Breadth-first search outward from the goal, so each cell knows its next step.
  const next = new Int32Array(grid.cols * grid.rows).fill(-1);
  const goalIndex = index(goal.col, goal.row);
  next[goalIndex] = goalIndex;
  const queue = [goalIndex];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    if (current === index(start.col, start.row)) break;
    const col = current % grid.cols;
    const row = (current / grid.cols) | 0;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const c = col + dc;
      const r = row + dr;
      if (!isWalkable(grid, c, r) || next[index(c, r)] !== -1) continue;
      next[index(c, r)] = current;
      queue.push(index(c, r));
    }
  }
  if (next[index(start.col, start.row)] === -1) return [to];

  const cells: Point[] = [startPoint];
  for (let at = index(start.col, start.row); at !== goalIndex; ) {
    at = next[at]!;
    cells.push(centre(grid, at % grid.cols, (at / grid.cols) | 0));
  }
  cells[cells.length - 1] = goalPoint;

  // Keep only the turning points: from each one, head for the farthest point in clear sight.
  const route: Point[] = [];
  for (let i = 0; i < cells.length - 1; ) {
    let far = i + 1;
    for (let j = cells.length - 1; j > i + 1; j--) {
      if (clearLine(grid, cells[i]!, cells[j]!)) {
        far = j;
        break;
      }
    }
    route.push(cells[far]!);
    i = far;
  }
  if (from !== startPoint) route.unshift(startPoint);
  if (to !== goalPoint) route.push(to);
  return route.length > 0 ? route : [to];
}
