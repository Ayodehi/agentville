// The arithmetic of the village's sound: how loud each place is from where the
// camera is, and how often a sound may repeat. No browser code, so it can be tested.

export interface View {
  x: number;
  y: number;
  zoom: number;
  minZoom: number;
}

interface At {
  x: number;
  y: number;
}

/** How far a place can be heard, in world pixels, when zoomed right in. */
export const HEARING_RANGE = 620;
/** How loud every place is when the whole village is in view. */
const DISTANT_LEVEL = 0.14;
/** Zooming in this many times past the widest view counts as fully close. */
const CLOSE_ZOOM = 2.2;

/** 0 with the whole village in view, 1 when zoomed well in. */
export function closeness(view: View): number {
  const ratio = view.zoom / Math.max(view.minZoom, 0.0001);
  return Math.min(1, Math.max(0, (ratio - 1) / (CLOSE_ZOOM - 1)));
}

/** Volume (0 to 1) of a place heard from the camera; the loudest of its sources counts. */
export function placeVolume(view: View, sources: At[]): number {
  let nearest = 0;
  for (const source of sources) {
    const distance = Math.hypot(source.x - view.x, source.y - view.y);
    const falloff = Math.max(0, 1 - distance / HEARING_RANGE);
    nearest = Math.max(nearest, falloff * falloff);
  }
  const close = closeness(view);
  return DISTANT_LEVEL * (1 - close) + nearest * close;
}

/** Volume of a one-off sound somewhere in the village: quieter far away, never silent. */
export function eventVolume(view: View, at: At | null): number {
  if (!at) return 1;
  return 0.4 + 0.6 * placeVolume({ ...view, zoom: view.minZoom * CLOSE_ZOOM }, [at]);
}

/** Stops one kind of sound repeating too quickly, so a flurry of events is not a din. */
export class Throttle {
  private last = new Map<string, number>();

  allow(key: string, now: number, minGapMs: number): boolean {
    const before = this.last.get(key);
    if (before !== undefined && now - before < minGapMs) return false;
    this.last.set(key, now);
    return true;
  }
}

export const BELL_EVERY_MS = 20_000;

/** Decides when the "someone is waiting on you" bell rings. */
export class WaitingBell {
  private count = 0;
  private lastRung = -Infinity;

  /** Call often with how many agents are waiting; true means ring now. */
  due(waiting: number, now: number): boolean {
    const more = waiting > this.count;
    this.count = waiting;
    if (waiting === 0) return false;
    // At once when another agent starts waiting, then again at intervals until answered.
    if (!more && now - this.lastRung < BELL_EVERY_MS) return false;
    this.lastRung = now;
    return true;
  }
}

/** A talk-blip pitch in hertz for a character: the same character always sounds the same. */
export function blipPitch(hash: number): number {
  const steps = [0, 2, 4, 7, 9, 12, 14, 16]; // a pentatonic scale, so any two voices sit well together
  return Math.round(330 * 2 ** (steps[Math.abs(hash) % steps.length]! / 12));
}
