// What the Chronicle's window (and the Lorekeeper) is shown: the book, read
// out into rows. Pure, so the page and the hub agree on every figure.

import { achievementViews, TITLES, type AchievementView } from "./achievements.ts";
import { BUILDING_STEPS, buildingLevel, progress } from "./levels.ts";
import { PLACE_NAME, PLACE_WORK, PLACES, type Place } from "./places.ts";
import { workViews, type WorkView } from "./works.ts";
import { dayKey, liveStreak, noCounters, type Counters, type Stats, type Visit } from "./stats.ts";

export interface ChronicleView {
  since: number;
  /** True when the days before `since` were read in from the village record. */
  backfilled: boolean;
  level: { level: number; into: number; span: number };
  streak: { days: number; best: number };
  lifetime: Counters;
  today: Counters;
  /** The last thirty days, oldest first; days with nothing are all zeroes. */
  days: Array<{ day: string; turns: number; failures: number; prompts: number; xp: number }>;
  records: Stats["records"];
  projects: Array<{ folder: string; name: string; level: number; counters: Counters }>;
  buildings: Array<{ place: Place; name: string; work: string; count: number; level: number; next: number | null }>;
  achievements: AchievementView[];
  /** What the village is building, and how far along each is. */
  works: WorkView[];
  /** The Lorekeeper's latest entry on a day that is over, where he writes them. */
  entry?: { day: string; text: string };
}

const DAY_MS = 86_400_000;

export function chronicleView(stats: Stats, now: number, nameOf: (folder: string) => string): ChronicleView {
  const today = dayKey(now);
  const days: ChronicleView["days"] = [];
  for (let back = 29; back >= 0; back--) {
    const day = dayKey(new Date(`${today}T12:00:00`).getTime() - back * DAY_MS);
    const row = stats.days[day];
    days.push({ day, turns: row?.turns ?? 0, failures: row?.failures ?? 0, prompts: row?.prompts ?? 0, xp: row?.xp ?? 0 });
  }
  return {
    since: stats.since,
    backfilled: stats.backfilled === true,
    level: progress(stats.lifetime.xp),
    streak: { days: liveStreak(stats, now), best: stats.streak.best },
    lifetime: stats.lifetime,
    today: stats.days[today] ?? noCounters(),
    days,
    records: stats.records,
    projects: Object.entries(stats.projects)
      .map(([folder, counters]) => ({ folder, name: nameOf(folder), level: progress(counters.xp).level, counters }))
      .sort((a, b) => b.counters.xp - a.counters.xp || b.counters.turns - a.counters.turns),
    buildings: PLACES.map((place) => {
      const count = stats.lifetime.byPlace[place] ?? 0;
      const level = buildingLevel(count);
      return { place, name: PLACE_NAME[place], work: PLACE_WORK[place], count, level, next: BUILDING_STEPS[level] ?? null };
    }),
    achievements: achievementViews(stats, today),
    works: workViews(stats),
  };
}

/** One villager's visit, for its status window. */
export interface VisitView {
  startedAt: number;
  counters: Counters;
  titles: Array<{ name: string; what: string }>;
}

export function visitView(visit: Visit | undefined): VisitView | undefined {
  if (!visit) return undefined;
  return { startedAt: visit.startedAt, counters: visit.counters, titles: visit.titles.flatMap((id) => TITLES.filter((title) => title.id === id).map(({ name, what }) => ({ name, what }))) };
}
