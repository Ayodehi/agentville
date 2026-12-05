// The Chronicle's achievements, as data: each is a number read from the book
// and the figures at which a tier is earned. To add one, add a row. Titles are
// the same idea for one villager's visit. All names are the village's own.

import { EGGS } from "./eggs.ts";
import type { Counters, Stats } from "./stats.ts";

export interface Achievement {
  id: string;
  name: string;
  /** What a tier asks for, in words, given its figure. */
  what: (figure: number) => string;
  /** The number it is judged on. `today` is the current day's key. */
  metric: (stats: Stats, today: string) => number;
  tiers: number[];
}

const s = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const at = (stats: Stats, place: keyof Counters["byPlace"]): number => stats.lifetime.byPlace[place] ?? 0;

export const ACHIEVEMENTS: Achievement[] = [
  { id: "first-light", name: "First Light", what: () => "The first turn finished in the village", metric: (stats) => stats.lifetime.turns, tiers: [1] },
  { id: "full-house", name: "Full House", what: (n) => `${n} villagers in the village at once`, metric: (stats) => stats.records.crowd, tiers: [3, 6, 10, 16] },
  { id: "week-unbroken", name: "Unbroken", what: (n) => `Work on ${s(n, "day")} running`, metric: (stats) => stats.streak.best, tiers: [3, 7, 30, 100] },
  { id: "steady-hand", name: "Steady Hand", what: (n) => `${s(n, "turn")} in a row without a failure`, metric: (stats) => stats.records.cleanRun, tiers: [10, 25, 75, 200] },
  { id: "swift-answer", name: "Swift Answer", what: (n) => `${s(n, "waiting villager")} answered within a minute`, metric: (stats) => stats.lifetime.swift, tiers: [5, 25, 100, 500] },
  { id: "kept-none-waiting", name: "Kept None Waiting", what: (n) => `${s(n, "full day")} with no villager left waiting past five minutes`, metric: (stats, today) => Object.entries(stats.days).filter(([day, c]) => day !== today && c.turns >= 5 && c.longWaits === 0).length, tiers: [1, 5, 20, 60] },
  { id: "journeywork", name: "Journeywork", what: (n) => `${s(n, "turn")} finished`, metric: (stats) => stats.lifetime.turns, tiers: [25, 100, 500, 2500] },
  { id: "proving-grounds", name: "Proven", what: (n) => `${s(n, "turn")} that ran tests or checks`, metric: (stats) => stats.lifetime.testedTurns, tiers: [5, 25, 100, 500] },
  { id: "harbour-master", name: "Harbour Master", what: (n) => `${s(n, "piece")} of git work at the harbour`, metric: (stats) => at(stats, "harbour"), tiers: [10, 50, 250, 1000] },
  { id: "guild-patron", name: "Guild Patron", what: (n) => `${s(n, "helper")} seen through to its report`, metric: (stats) => stats.lifetime.helpers, tiers: [5, 25, 100, 500] },
  { id: "well-read", name: "Well Read", what: (n) => `${s(n, "visit")} to the library`, metric: (stats) => at(stats, "library"), tiers: [50, 250, 1000, 5000] },
  { id: "hammer-and-tongs", name: "Hammer and Tongs", what: (n) => `${s(n, "edit")} struck at the forge`, metric: (stats) => at(stats, "forge"), tiers: [50, 250, 1000, 5000] },
  { id: "far-sighted", name: "Far-sighted", what: (n) => `${s(n, "look")} outward from the tower`, metric: (stats) => at(stats, "tower"), tiers: [10, 50, 250, 1000] },
  { id: "deep-delver", name: "Deep Delver", what: (n) => `${s(n, "descent")} into the mine for cloud and data work`, metric: (stats) => at(stats, "mine"), tiers: [10, 50, 250, 1000] },
  { id: "second-opinion", name: "Second Opinion", what: (n) => `${s(n, "piece")} of reviewing at the assay office`, metric: (stats) => at(stats, "assay"), tiers: [5, 25, 100, 500] },
  { id: "forethought", name: "Forethought", what: (n) => `${s(n, "plan")} laid in the council hall`, metric: (stats) => at(stats, "council"), tiers: [3, 15, 50, 200] },
  { id: "lamplighter", name: "Lamplighter", what: (n) => `${s(n, "turn")} finished between midnight and five`, metric: (stats) => stats.lifetime.lateTurns, tiers: [1, 10, 50] },
  { id: "many-hearths", name: "Many Hearths", what: (n) => `Work done in ${s(n, "project")}`, metric: (stats) => Object.values(stats.projects).filter((c) => c.turns > 0).length, tiers: [2, 5, 10, 25] },
  { id: "letters-home", name: "Letters Home", what: (n) => `${s(n, "letter")} carried between agents`, metric: (stats) => stats.lifetime.mail, tiers: [1, 10, 50, 250] },
  { id: "long-watch", name: "Long Watch", what: (n) => `${s(n, "piece")} of work left running in the background`, metric: (stats) => stats.lifetime.background, tiers: [5, 25, 100, 500] },
  { id: "mended", name: "Mended", what: (n) => `${s(n, "issue")} at the Tinkerer's desk resolved`, metric: (stats) => stats.lifetime.mended, tiers: [1, 5, 20] },
  { id: "word-from-the-square", name: "Word from the Square", what: (n) => `${s(n, "question")} answered from the village itself`, metric: (stats) => stats.lifetime.answeredHere, tiers: [1, 10, 50, 250] },
  { id: "sharp-eyes", name: "Sharp Eyes", what: (n) => (n >= EGGS.length ? "Every hidden thing in the village found" : `${s(n, "hidden thing")} found in the village`), metric: (stats) => Object.keys(stats.found).length, tiers: [1, 4, 8, EGGS.length] },
];

/** A title a villager earns during one visit. */
export interface Title {
  id: string;
  name: string;
  what: string;
  earned: (visit: Counters) => boolean;
}

export const TITLES: Title[] = [
  { id: "settled-in", name: "Settled In", what: "Ten turns in one visit", earned: (v) => v.turns >= 10 },
  { id: "old-hand", name: "Old Hand", what: "Fifty turns in one visit", earned: (v) => v.turns >= 50 },
  { id: "clean-hands", name: "Clean Hands", what: "Ten turns in one visit without a failure", earned: (v) => v.turns >= 10 && v.failures === 0 },
  { id: "thrice-tested", name: "Thrice Tested", what: "Three turns that ran tests in one visit", earned: (v) => v.testedTurns >= 3 },
  { id: "ringleader", name: "Ringleader", what: "Five helpers seen through in one visit", earned: (v) => v.helpers >= 5 },
  { id: "bookworm", name: "Bookworm", what: "A hundred visits to the library in one visit", earned: (v) => (v.byPlace.library ?? 0) >= 100 },
  { id: "smith", name: "Smith", what: "Fifty edits at the forge in one visit", earned: (v) => (v.byPlace.forge ?? 0) >= 50 },
];

/** How far along an achievement is, for the Chronicle's window. */
export interface AchievementView {
  id: string;
  name: string;
  tier: number;
  tiers: number;
  value: number;
  /** The next tier's figure and what it asks for; absent when every tier is earned. */
  next?: { figure: number; what: string };
  /** What the last earned tier was for, and when each tier was earned. */
  earned?: string;
  at: number[];
}

export function achievementViews(stats: Stats, today: string): AchievementView[] {
  return ACHIEVEMENTS.map((achievement) => {
    const held = stats.achievements[achievement.id] ?? { tier: 0, at: [] };
    const figure = achievement.tiers[held.tier];
    return {
      id: achievement.id,
      name: achievement.name,
      tier: held.tier,
      tiers: achievement.tiers.length,
      value: achievement.metric(stats, today),
      ...(figure !== undefined ? { next: { figure, what: achievement.what(figure) } } : {}),
      ...(held.tier > 0 ? { earned: achievement.what(achievement.tiers[held.tier - 1]!) } : {}),
      at: held.at,
    };
  });
}
