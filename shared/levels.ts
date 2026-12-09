// Experience and levels for the Chronicle. Experience is given for outcomes
// (a turn finished, a helper's report, a quick answer, turning up), never for
// volume: tool calls and tokens earn nothing, so busywork is not rewarded.
// Every weight is here, to be retuned in one place.

export const XP = {
  turn: 5,
  /** On top of `turn`, for one that ran tests or checks. */
  testedTurn: 3,
  helper: 3,
  /** Answering a waiting villager within a minute, or within five. */
  swiftAnswer: 5,
  promptAnswer: 2,
  /** The first work of a day, plus `streakStep` for each day of an unbroken run, up to `streakMost`. */
  day: 20,
  streakStep: 2,
  streakMost: 20,
  /** An achievement's first tier, second, and so on; later tiers earn the last figure. */
  tiers: [50, 100, 200, 400],
} as const;

export const SWIFT_SECONDS = 60;
export const PROMPT_SECONDS = 300;

/** Experience needed to reach a level. Level 1 needs none. */
export function levelFloor(level: number): number {
  return level <= 1 ? 0 : Math.round(100 * Math.pow(level - 1, 1.5));
}

/** The level a total of experience has reached. */
export function levelOf(xp: number): number {
  let level = 1;
  while (levelFloor(level + 1) <= xp) level++;
  return level;
}

/** A level and how far along it is, for a bar. */
export function progress(xp: number): { level: number; into: number; span: number } {
  const level = levelOf(xp);
  const floor = levelFloor(level);
  return { level, into: xp - floor, span: levelFloor(level + 1) - floor };
}

/** Work done at a building for each of its levels. */
export const BUILDING_STEPS = [25, 100, 400, 1500, 5000] as const;

/** A building's level, 0 to 5, from the work done there. */
export function buildingLevel(work: number): number {
  return BUILDING_STEPS.filter((step) => work >= step).length;
}

export function tierXp(tier: number): number {
  return XP.tiers[Math.min(tier, XP.tiers.length) - 1] ?? 0;
}
