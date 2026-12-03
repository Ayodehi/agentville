// What an idle villager does with its time: rest at the tavern, stroll to a
// spot, stand a while, stroll on or go home. No Phaser here; the random source
// is passed in so the rhythm can be tested.

/** How long a villager rests at the tavern before a stroll, and stands at a spot, in ms. */
export const REST_MS: [number, number] = [25_000, 70_000];
export const PAUSE_MS: [number, number] = [15_000, 40_000];
/** The chance that a villager at a spot goes home rather than strolling on. */
export const HOME_CHANCE = 0.45;

export interface Stroll {
  /** Index of the stroll spot it is at or walking to; null when at (or heading to) the tavern. */
  spot: number | null;
  /** How long it will stand once it arrives. */
  wait: number;
  /** When it will next move; null until it has arrived. */
  due: number | null;
}

type Random = () => number;
const between = ([low, high]: [number, number], random: Random): number => low + (high - low) * random();

/** A villager that has just headed for the tavern. */
export const newStroll = (random: Random = Math.random): Stroll => ({ spot: null, wait: between(REST_MS, random), due: null });

/**
 * Advance a stroll. Returns the index of a spot to walk to, "home" for the
 * tavern, or null to stay put. `moving` is whether the villager is still
 * walking; `taken` are spots other villagers are using.
 */
export function stepStroll(
  stroll: Stroll,
  now: number,
  moving: boolean,
  spotCount: number,
  taken: ReadonlySet<number>,
  random: Random = Math.random,
): number | "home" | null {
  if (moving) return null;
  // The clock starts on arrival, so a long walk does not eat the pause.
  if (stroll.due === null) {
    stroll.due = now + stroll.wait;
    return null;
  }
  if (now < stroll.due) return null;

  const free = Array.from({ length: spotCount }, (_, index) => index).filter((index) => index !== stroll.spot && !taken.has(index));
  const goHome = stroll.spot !== null && (free.length === 0 || random() < HOME_CHANCE);
  if (goHome) {
    Object.assign(stroll, { spot: null, wait: between(REST_MS, random), due: null });
    return "home";
  }
  if (free.length === 0) {
    stroll.due = now + stroll.wait; // nowhere to go just now: rest a while longer
    return null;
  }
  const spot = free[Math.min(free.length - 1, Math.floor(random() * free.length))]!;
  Object.assign(stroll, { spot, wait: between(PAUSE_MS, random), due: null });
  return spot;
}
