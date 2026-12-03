// Where helpers stand around the agent that summoned them. No Phaser here, so
// it can be tested.

import { WORLD } from "./villageData.ts";

export interface Spot {
  x: number;
  y: number;
}

const HELPER_OFFSETS: Spot[] = [
  { x: -36, y: 30 },
  { x: 36, y: 30 },
  { x: 0, y: 46 },
  { x: -66, y: 44 },
  { x: 66, y: 44 },
  { x: -32, y: 66 },
  { x: 32, y: 66 },
  { x: 0, y: 84 },
  { x: -62, y: 80 },
  { x: 62, y: 80 },
];

/** Where a parent's `index`-th helper stands: fanned out in front of it. */
export function helperSpot(parent: Spot, index: number): Spot {
  const offset = HELPER_OFFSETS[index % HELPER_OFFSETS.length]!;
  const lap = Math.floor(index / HELPER_OFFSETS.length);
  return {
    x: Math.min(WORLD.width - 20, Math.max(20, parent.x + offset.x + lap * 10)),
    y: Math.min(WORLD.height - 10, Math.max(40, parent.y + offset.y + lap * 14)),
  };
}

/** The lowest number not in `taken`: residents take the first free place. */
export function firstFree(taken: Iterable<number>): number {
  const used = new Set(taken);
  let index = 0;
  while (used.has(index)) index++;
  return index;
}
