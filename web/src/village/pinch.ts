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

/**
 * Tells a tap from the end of a pinch. A gesture with a second finger in it is
 * a pinch until a finger next goes down alone, so no lift in it is a tap: when
 * both fingers lift together, Phaser marks both up before sending either event,
 * and what is still down cannot be trusted.
 */
export class Gesture {
  private multi = false;
  /** A finger went down; `down` counts the fingers down now, this one included. */
  down(down: number): void {
    if (down >= 2) this.multi = true;
    else if (down === 1) this.multi = false;
  }
  /** Whether a finger lifting now can be a tap. */
  mayTap(): boolean {
    return !this.multi;
  }
}

