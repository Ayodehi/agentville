// Teleporting: magicians and the Mayor step through a portal of blue flame
// to the building their work is in, instead of walking. The timing is here,
// without Phaser, so it can be tested; the flames are in portal.ts.

import type { Point } from "./pathfind.ts";

/** A trip shorter than this is walked: a portal to the house next door would be silly. */
export const WARP_BEYOND = 240;

/** The portal opens at the feet, the character sinks into it, rises from another at the far end, and that one closes. */
export const WARP_MS = { open: 520, enter: 320, emerge: 340, close: 520 };

export function worthWarping(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > WARP_BEYOND;
}

export interface WarpMoment {
  /** How much of the character is showing: 1 standing there, 0 gone into the flame. */
  presence: number;
  /** The far portal should be alight (it opens while the character is still sinking). */
  farOpen: boolean;
  /** The character is at the far end. */
  jumped: boolean;
  /** It has fully emerged: the trip is over. */
  done: boolean;
}

/** Where a trip stands this long after it began. */
export function warpAt(elapsedMs: number): WarpMoment {
  const sink = (elapsedMs - WARP_MS.open) / WARP_MS.enter;
  const rise = (elapsedMs - WARP_MS.open - WARP_MS.enter) / WARP_MS.emerge;
  const jumped = sink >= 1;
  const clamp = (n: number): number => Math.min(1, Math.max(0, n));
  return {
    presence: jumped ? clamp(rise) : 1 - clamp(sink),
    farOpen: elapsedMs >= WARP_MS.open - 200,
    jumped,
    done: rise >= 1,
  };
}

/** How long the near and far portals stay alight. */
export const NEAR_PORTAL_MS = WARP_MS.open + WARP_MS.enter + 160;
export const FAR_PORTAL_MS = 200 + WARP_MS.enter + WARP_MS.emerge + WARP_MS.close;
