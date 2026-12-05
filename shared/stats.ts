// The Chronicle's book-keeping: what the village has done, counted. The hub
// turns what it sees into small facts and adds each one here; nothing in this
// file reads a clock, a file or a model. Numbers and folder paths only, never
// anyone's words.

import { ACHIEVEMENTS, TITLES } from "./achievements.ts";
import { buildingLevel, levelOf, PROMPT_SECONDS, SWIFT_SECONDS, tierXp, XP } from "./levels.ts";
import { stageOf, WORKS } from "./works.ts";
import { PLACE_NAME, type Place } from "./places.ts";

export interface Counters {
  prompts: number;
  turns: number;
  /** Turns that ran tests or checks. */
  testedTurns: number;
  /** Turns finished between midnight and five in the morning. */
  lateTurns: number;
  tools: number;
  failures: number;
  helpers: number;
  sessions: number;
  /** Times a villager waited on the user, and for how long in all. */
  waits: number;
  waitSeconds: number;
  /** Waits answered within a minute, and waits that ran past five. */
  swift: number;
  longWaits: number;
  /** Questions answered from the village page. */
  answeredHere: number;
  background: number;
  mail: number;
  /** Tinkerer issues resolved. */
  mended: number;
  /** Tokens written by the model, as far as the hub saw. */
  tokens: number;
  /** Seconds between a prompt and the end of its turn. */
  workSeconds: number;
  /** Experience earned. */
  xp: number;
  byPlace: Partial<Record<Place, number>>;
}

export function noCounters(): Counters {
  return { prompts: 0, turns: 0, testedTurns: 0, lateTurns: 0, tools: 0, failures: 0, helpers: 0, sessions: 0, waits: 0, waitSeconds: 0, swift: 0, longWaits: 0, answeredHere: 0, background: 0, mail: 0, mended: 0, tokens: 0, workSeconds: 0, xp: 0, byPlace: {} };
}

/** One session's tally while it is in the village. */
export interface Visit {
  /** The folder it works in. */
  project: string;
  startedAt: number;
  /** True for a session the book saw begin, so everything it writes is new. */
  fresh: boolean;
  counters: Counters;
  /** The transcript's running total of tokens written, as last seen. */
  tokensSeen: number;
  turnStartedAt: number | null;
  turnTested: boolean;
  /** Ids of the titles earned this visit. */
  titles: string[];
}

export interface Stats {
  version: 1;
  /** When counting began. */
  since: number;
  /** Set once the village record has been read in for the days before `since`. */
  backfilled?: boolean;
  lifetime: Counters;
  /** By local day, YYYY-MM-DD. */
  days: Record<string, Counters>;
  /** By folder. */
  projects: Record<string, Counters>;
  streak: { days: number; best: number; lastDay: string | null };
  /** Turns finished in a row with no failure, now and at best. */
  run: number;
  records: { cleanRun: number; crowd: number; quickestAnswer: number | null; busiestDay: { day: string; turns: number } | null };
  /** By achievement id: the tier reached and when each tier was. */
  achievements: Record<string, { tier: number; at: number[] }>;
  /** Hidden things found in the village, by id, and when. */
  found: Record<string, number>;
  visits: Record<string, Visit>;
}

export function newStats(now: number): Stats {
  return { version: 1, since: now, lifetime: noCounters(), days: {}, projects: {}, streak: { days: 0, best: 0, lastDay: null }, run: 0, records: { cleanRun: 0, crowd: 0, quickestAnswer: null, busiestDay: null }, achievements: {}, found: {}, visits: {} };
}

export type Fact =
  /** `fresh` is false for one resumed from an earlier day's conversation. */
  | { kind: "session-start"; sessionId: string; project: string; fresh: boolean }
  | { kind: "session-end"; sessionId: string }
  /** `typed` is false for what Claude Code sends by itself (a background task's report): it starts a turn but is not a prompt. */
  | { kind: "prompt"; sessionId: string; project: string; typed: boolean }
  | { kind: "tool"; sessionId: string; project: string; place: Place | null; test: boolean }
  | { kind: "failure"; sessionId: string; project: string }
  | { kind: "helper"; sessionId: string; project: string }
  | { kind: "turn"; sessionId: string; project: string }
  | { kind: "wait"; sessionId: string; project: string; seconds: number }
  | { kind: "answered-here"; sessionId: string; project: string }
  | { kind: "background"; sessionId: string; project: string }
  | { kind: "mail"; sessionId: string; project: string }
  | { kind: "mended" }
  /** One of the village's hidden things, clicked on in the page. */
  | { kind: "found"; id: string }
  /** The session's running total of tokens written; the difference from the last one seen is counted. */
  | { kind: "tokens"; sessionId: string; project: string; total: number }
  | { kind: "crowd"; count: number };

/** Something earned, to be announced in the village. */
export interface Honour {
  kind: "achievement" | "level" | "building" | "title" | "work";
  title: string;
  detail: string;
  /** The session whose work earned it, when there is one. */
  sessionId?: string;
}

const DAY_MS = 86_400_000;
/** Days kept one by one; older ones live on only in the lifetime totals. */
export const DAYS_KEPT = 400;

/** The local calendar day a moment falls on, as YYYY-MM-DD. */
export function dayKey(ts: number): string {
  const date = new Date(ts);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

const TIER_WORD = ["", "I", "II", "III", "IV", "V", "VI"];

/** The visit for a session, started if this is the first the book hears of it. */
function visitOf(stats: Stats, sessionId: string, project: string, now: number): Visit {
  return (stats.visits[sessionId] ??= { project, startedAt: now, fresh: false, counters: noCounters(), tokensSeen: 0, turnStartedAt: null, turnTested: false, titles: [] });
}

/**
 * Add one fact to the book. Returns what it earned, for the village to
 * announce; `quiet` (reading in old days) earns the same but announces nothing.
 */
export function applyFact(stats: Stats, fact: Fact, now: number, quiet = false): Honour[] {
  const honours: Honour[] = [];
  const day = dayKey(now);
  const before = { level: levelOf(stats.lifetime.xp), buildings: { ...stats.lifetime.byPlace }, works: WORKS.map((work) => stageOf(work, stats)) };
  const sessionId = "sessionId" in fact ? fact.sessionId : undefined;
  const project = "project" in fact ? (fact.project as string | undefined) : undefined;
  const visit = sessionId !== undefined && fact.kind !== "session-end" && project !== undefined ? visitOf(stats, sessionId, project, now) : undefined;
  const projectBefore = project !== undefined ? levelOf(stats.projects[project]?.xp ?? 0) : 0;

  const books: Counters[] = [stats.lifetime, (stats.days[day] ??= noCounters())];
  if (project !== undefined) books.push((stats.projects[project] ??= noCounters()));
  if (visit) books.push(visit.counters);
  const add = (key: Exclude<keyof Counters, "byPlace">, by = 1): void => {
    for (const book of books) book[key] += by;
  };

  switch (fact.kind) {
    case "session-start":
      add("sessions");
      if (visit && fact.fresh && visit.counters.turns === 0) visit.fresh = true;
      break;
    case "session-end":
      delete stats.visits[fact.sessionId];
      break;
    case "prompt":
      if (fact.typed) add("prompts");
      if (fact.typed) turnedUp(stats, day, add);
      if (visit) {
        visit.turnStartedAt = now;
        visit.turnTested = false;
      }
      break;
    case "tool":
      add("tools");
      if (fact.place) for (const book of books) book.byPlace[fact.place] = (book.byPlace[fact.place] ?? 0) + 1;
      if (fact.test && visit) visit.turnTested = true;
      break;
    case "failure":
      add("failures");
      stats.run = 0;
      break;
    case "helper":
      add("helpers");
      add("xp", XP.helper);
      break;
    case "turn": {
      add("turns");
      add("xp", XP.turn);
      turnedUp(stats, day, add);
      if (visit?.turnTested) {
        add("testedTurns");
        add("xp", XP.testedTurn);
      }
      if (new Date(now).getHours() < 5) add("lateTurns");
      if (visit) {
        if (visit.turnStartedAt !== null) add("workSeconds", Math.max(0, Math.round((now - visit.turnStartedAt) / 1000)));
        visit.turnStartedAt = null;
        visit.turnTested = false;
      }
      stats.run++;
      stats.records.cleanRun = Math.max(stats.records.cleanRun, stats.run);
      const today = stats.days[day]!.turns;
      if (!stats.records.busiestDay || today > stats.records.busiestDay.turns) stats.records.busiestDay = { day, turns: today };
      break;
    }
    case "wait": {
      const seconds = Math.max(0, Math.round(fact.seconds));
      add("waits");
      add("waitSeconds", seconds);
      if (seconds <= SWIFT_SECONDS) {
        add("swift");
        add("xp", XP.swiftAnswer);
      } else if (seconds <= PROMPT_SECONDS) add("xp", XP.promptAnswer);
      else add("longWaits");
      if (stats.records.quickestAnswer === null || seconds < stats.records.quickestAnswer) stats.records.quickestAnswer = seconds;
      break;
    }
    case "answered-here":
      add("answeredHere");
      break;
    case "background":
      add("background");
      break;
    case "mail":
      add("mail");
      break;
    case "mended":
      add("mended");
      break;
    case "found":
      stats.found[fact.id] ??= now;
      break;
    case "tokens": {
      // Counted from the first sighting only for a session the book saw arrive;
      // for one already here, the first total is where counting starts. A smaller
      // total is a new transcript: start again from it.
      if (!visit) break;
      const more = fact.total - visit.tokensSeen;
      if (more > 0 && (visit.tokensSeen > 0 || visit.fresh)) add("tokens", more);
      visit.tokensSeen = fact.total;
      break;
    }
    case "crowd":
      stats.records.crowd = Math.max(stats.records.crowd, fact.count);
      break;
  }

  // Achievements: each is a number read from the book and the tiers it passes.
  for (const achievement of ACHIEVEMENTS) {
    const held = (stats.achievements[achievement.id] ??= { tier: 0, at: [] });
    const value = achievement.metric(stats, day);
    while (held.tier < achievement.tiers.length && value >= achievement.tiers[held.tier]!) {
      held.tier++;
      held.at.push(now);
      const xp = tierXp(held.tier);
      stats.lifetime.xp += xp;
      (stats.days[day] ??= noCounters()).xp += xp;
      const many = achievement.tiers.length > 1;
      honours.push({ kind: "achievement", title: many ? `${achievement.name} ${TIER_WORD[held.tier] ?? held.tier}` : achievement.name, detail: achievement.what(achievement.tiers[held.tier - 1]!), sessionId });
    }
    if (held.tier === 0) delete stats.achievements[achievement.id];
  }

  if (visit && sessionId !== undefined) {
    for (const title of TITLES) {
      if (visit.titles.includes(title.id) || !title.earned(visit.counters)) continue;
      visit.titles.push(title.id);
      honours.push({ kind: "title", title: title.name, detail: title.what, sessionId });
    }
  }

  for (const [place, work] of Object.entries(stats.lifetime.byPlace) as Array<[Place, number]>) {
    const level = buildingLevel(work);
    if (level > buildingLevel(before.buildings[place] ?? 0)) honours.push({ kind: "building", title: `${PLACE_NAME[place]} level ${level}`, detail: `${work} pieces of work done there`, sessionId });
  }
  if (project !== undefined) {
    const level = levelOf(stats.projects[project]!.xp);
    if (level > projectBefore) honours.push({ kind: "level", title: `Project level ${level}`, detail: project, sessionId });
  }
  WORKS.forEach((work, index) => {
    const stage = stageOf(work, stats);
    if (stage > before.works[index]!) honours.push({ kind: "work", title: `${work.name}: ${work.stages[stage - 1]!.toLowerCase()}`, detail: work.what(work.steps[stage - 1]!), sessionId });
  });
  const level = levelOf(stats.lifetime.xp);
  if (level > before.level) honours.push({ kind: "level", title: `Village level ${level}`, detail: `${stats.lifetime.xp} experience`, sessionId });

  return quiet ? [] : honours;
}

/** The first work of a day: the streak moves on (or starts again), and turning up is rewarded. */
function turnedUp(stats: Stats, day: string, add: (key: "xp", by: number) => void): void {
  const streak = stats.streak;
  if (streak.lastDay === day) return;
  const yesterday = dayKey(new Date(`${day}T12:00:00`).getTime() - DAY_MS);
  streak.days = streak.lastDay === yesterday ? streak.days + 1 : 1;
  streak.best = Math.max(streak.best, streak.days);
  streak.lastDay = day;
  add("xp", XP.day + Math.min(XP.streakMost, XP.streakStep * (streak.days - 1)));
}

/** Drop the day rows past keeping. Their figures stay in the lifetime totals. */
export function foldOldDays(stats: Stats, now: number): void {
  const oldest = dayKey(now - DAYS_KEPT * DAY_MS);
  for (const day of Object.keys(stats.days)) if (day < oldest) delete stats.days[day];
}

/** The streak as it stands today: one that missed yesterday is over. */
export function liveStreak(stats: Stats, now: number): number {
  const last = stats.streak.lastDay;
  if (!last) return 0;
  return last === dayKey(now) || last === dayKey(now - DAY_MS) ? stats.streak.days : 0;
}
