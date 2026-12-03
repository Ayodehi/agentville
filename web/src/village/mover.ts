// Moves one character along a route, a little each frame. No Phaser here.

import type { Direction } from "../../../shared/characters.ts";
import type { Point } from "./pathfind.ts";

export const WALK_SPEED = 84; // world pixels per second
export const JOG_SPEED = 180;
/** Nobody on foot goes faster than this, however far they have to go. */
export const SPRINT_SPEED = 640;
/** Routes longer than this are jogged, so the character is not still in transit when the work is over. */
const JOG_BEYOND = 320;
/**
 * No trip should take longer than this: work moves on every few seconds, and
 * a character still crossing the village when it does never gets anywhere.
 * A long route is run fast enough to be done in this time (up to a sprint).
 */
export const LONGEST_TRIP_S = 2.4;
/** Above this speed the character is sprinting: quicker legs and dust at its heels. */
const SPRINT_FROM = 260;

/** How fast to cover a route of this length. */
export function speedFor(distance: number, amble = false): number {
  if (amble || distance <= JOG_BEYOND) return WALK_SPEED;
  return Math.min(SPRINT_SPEED, Math.max(JOG_SPEED, distance / LONGEST_TRIP_S));
}

export class Mover {
  x: number;
  y: number;
  direction: Direction = "down";
  private route: Point[] = [];
  private facing: Direction | null = null;
  /** Decided when a route starts, so a long trip is run all the way. */
  speed = WALK_SPEED;

  get jogging(): boolean {
    return this.route.length > 0 && this.speed > WALK_SPEED;
  }

  get sprinting(): boolean {
    return this.route.length > 0 && this.speed >= SPRINT_FROM;
  }

  /** Never walk the current route: for those whose trade is to hurry. */
  hurry(): void {
    this.speed = Math.max(this.speed, JOG_SPEED, Math.min(SPRINT_SPEED, this.remaining / LONGEST_TRIP_S));
  }

  constructor(at: Point) {
    this.x = at.x;
    this.y = at.y;
  }

  get moving(): boolean {
    return this.route.length > 0;
  }

  /** Where the character will end up. */
  get target(): Point {
    return this.route[this.route.length - 1] ?? { x: this.x, y: this.y };
  }

  get remaining(): number {
    let total = 0;
    let from: Point = this;
    for (const point of this.route) {
      total += Math.hypot(point.x - from.x, point.y - from.y);
      from = point;
    }
    return total;
  }

  /** Follow a new route from here, replacing any current one. `facing` is the way to look on arrival. */
  follow(route: Point[], facing: Direction | null = null, amble = false): void {
    this.route = route.filter((point, i) => i > 0 || Math.hypot(point.x - this.x, point.y - this.y) > 0.5);
    this.facing = facing;
    // Someone out for a stroll never hurries.
    this.speed = speedFor(this.remaining, amble);
    if (this.route.length === 0 && facing) this.direction = facing;
  }

  /** Be somewhere else at once, standing still. */
  jump(to: Point, facing: Direction | null = null): void {
    this.x = to.x;
    this.y = to.y;
    this.route = [];
    this.speed = WALK_SPEED;
    if (facing) this.direction = facing;
  }

  /** Advance by `seconds`. Returns true on the frame the character arrives. */
  update(seconds: number): boolean {
    if (this.route.length === 0) return false;
    let step = this.speed * seconds;
    while (step > 0 && this.route.length > 0) {
      const next = this.route[0]!;
      const dx = next.x - this.x;
      const dy = next.y - this.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 0.01) {
        this.direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
      }
      if (distance <= step) {
        this.x = next.x;
        this.y = next.y;
        this.route.shift();
        step -= distance;
      } else {
        this.x += (dx / distance) * step;
        this.y += (dy / distance) * step;
        step = 0;
      }
    }
    if (this.route.length > 0) return false;
    this.speed = WALK_SPEED;
    if (this.facing) this.direction = this.facing;
    return true;
  }
}
