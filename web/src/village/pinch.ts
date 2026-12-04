// Two fingers on the map: spreading them zooms in about the point between
// them, and moving them together pans. No Phaser here, so it can be tested.

export interface Touches {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface PinchStep {
  /** The new zoom, before the camera's limits are applied. */
  zoom: number;
  /** The screen point to zoom about: between the fingers, where they were. */
  focusX: number;
  focusY: number;
  /** How far the point between the fingers moved on screen. */
  panX: number;
  panY: number;
}

const spread = (t: Touches): number => Math.hypot(t.bx - t.ax, t.by - t.ay);

/** One movement of two fingers, from `before` to `after`, at the camera's current zoom. */
export function pinchStep(before: Touches, after: Touches, zoom: number): PinchStep {
  const from = spread(before);
  const to = spread(after);
  // Fingers on top of each other say nothing about zoom. One step never more than
  // doubles or halves it: cheap touch panels can report a finger far from where it is.
  const ratio = from < 1 || to < 1 ? 1 : Math.min(Math.max(to / from, 0.5), 2);
  return {
    zoom: zoom * ratio,
    focusX: (before.ax + before.bx) / 2,
    focusY: (before.ay + before.by) / 2,
    panX: (after.ax + after.bx) / 2 - (before.ax + before.bx) / 2,
    panY: (after.ay + after.by) / 2 - (before.ay + before.by) / 2,
  };
}

export interface Tap {
  at: number;
  x: number;
  y: number;
}

/** How long after a tap a second one makes a double tap. */
export const DOUBLE_TAP_MS = 350;

/** Whether a tap is the second of a double tap: soon after the first, and close to it. */
export function isDoubleTap(first: Tap | null, second: Tap): boolean {
  return first !== null && second.at - first.at <= DOUBLE_TAP_MS && Math.hypot(second.x - first.x, second.y - first.y) <= 40;
}

/** How far a press may wander and still be a tap. A finger wobbles more than a mouse: browsers allow it 10px to 15px. */
export const tapSlop = (touch: boolean): number => (touch ? 12 : 5);

/** A finger or a mouse button coming up, as Phaser reports it. */
export interface Release {
  touch: boolean;
  /** The system took the touch (a swipe from the edge, an incoming call): Phaser ends it as an up. */
  canceled: boolean;
  downX: number;
  downY: number;
  upX: number;
  upY: number;
  at: number;
}

/** What a release amounts to: the end of a pinch, nothing, the second of a double tap, or a tap. */
export type Lift = "pinch" | "nothing" | "double-tap" | "tap";

/**
 * Tells a tap from the end of a pinch. A gesture with a second finger in it is
 * a pinch until a finger next goes down alone, so no lift in it is a tap: when
 * both fingers lift together, Phaser marks both up before sending either event,
 * and what is still down cannot be trusted.
 */
export class Gesture {
  private multi = false;
  /** The last tap on a touch screen, to tell a double tap. */
  private lastTap: Tap | null = null;
  /** A finger went down; `down` counts the fingers down now, this one included. */
  down(down: number): void {
    if (down >= 2) this.multi = true;
    else if (down === 1) this.multi = false;
  }
  /** A finger or button came up; `pinching` says whether two fingers were still being followed. */
  lift(release: Release, pinching: boolean): Lift {
    if (this.multi || pinching) return "pinch";
    if (release.canceled) return "nothing";
    if (Math.hypot(release.upX - release.downX, release.upY - release.downY) > tapSlop(release.touch)) return "nothing";
    // Only fingers double tap: a mouse has the wheel.
    if (!release.touch) return "tap";
    const tap = { at: release.at, x: release.upX, y: release.upY };
    if (isDoubleTap(this.lastTap, tap)) {
      this.lastTap = null;
      return "double-tap";
    }
    this.lastTap = tap;
    return "tap";
  }
}

