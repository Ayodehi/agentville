import assert from "node:assert/strict";
import { test } from "node:test";
import { achievementViews, ACHIEVEMENTS, TITLES } from "../shared/achievements.ts";
import { chronicleView, visitView } from "../shared/chronicle.ts";
import { buildingLevel, levelFloor, levelOf, progress, XP } from "../shared/levels.ts";
import { placeOf } from "../shared/places.ts";
import { applyFact, dayKey, foldOldDays, liveStreak, newStats, type Fact, type Honour, type Stats } from "../shared/stats.ts";
import { factsOf } from "../hub/statsFacts.ts";

const S = "session-1";
const P = "/Users/someone/Projects/demo";
const from = { sessionId: S, project: P };
/** Noon on a day in local time, so tests do not depend on the time zone. */
const noon = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const T = noon("2026-03-10");

function run(stats: Stats, facts: Fact[], now = T): Honour[] {
  return facts.flatMap((fact) => applyFact(stats, fact, now));
}
const turn = (session = S): Fact[] => [
  { kind: "prompt", sessionId: session, project: P, typed: true },
  { kind: "turn", sessionId: session, project: P },
];

test("a fact is counted for the village, the day, the project, the building and the visit", () => {
  const stats = newStats(T);
  run(stats, [{ kind: "session-start", ...from, fresh: true }, { kind: "prompt", ...from, typed: true }, { kind: "tool", ...from, place: "forge", test: false }, { kind: "tool", ...from, place: null, test: false }, { kind: "turn", ...from }]);
  for (const book of [stats.lifetime, stats.days[dayKey(T)]!, stats.projects[P]!, stats.visits[S]!.counters]) {
    assert.equal(book.prompts, 1);
    assert.equal(book.turns, 1);
    assert.equal(book.tools, 2);
    assert.equal(book.byPlace.forge, 1);
  }
  assert.equal(stats.lifetime.sessions, 1);
});

test("experience comes from outcomes: tool calls and tokens earn none", () => {
  const stats = newStats(T);
  run(stats, [{ kind: "session-start", ...from, fresh: true }]);
  const before = stats.lifetime.xp;
  run(stats, Array.from({ length: 40 }, (): Fact => ({ kind: "tool", ...from, place: "workshop", test: false })));
  run(stats, [{ kind: "tokens", ...from, total: 90_000 }]);
  // The workshop reaching level 1 is announced, but no experience is given for it.
  assert.equal(stats.lifetime.xp, before);
  assert.equal(stats.lifetime.tokens, 90_000);
});

test("a turn earns experience, more if it ran tests, and the day's first work earns the day's", () => {
  const stats = newStats(T);
  run(stats, [{ kind: "prompt", ...from, typed: true }, { kind: "tool", ...from, place: "proving", test: true }, { kind: "turn", ...from }]);
  const firstLight = XP.tiers[0];
  assert.equal(stats.lifetime.xp, XP.day + XP.turn + XP.testedTurn + firstLight);
  assert.equal(stats.lifetime.testedTurns, 1);
  run(stats, turn());
  assert.equal(stats.lifetime.xp, XP.day + 2 * XP.turn + XP.testedTurn + firstLight);
  assert.equal(stats.lifetime.testedTurns, 1, "the next turn starts untested");
});

test("a background task's report starts a turn but is not counted as a prompt", () => {
  const stats = newStats(T);
  const facts = factsOf({ hook_event_name: "UserPromptSubmit", session_id: S, prompt: "<task-notification><task-id>b1</task-id><status>completed</status></task-notification>" }, P, T);
  assert.deepEqual(facts, [{ kind: "prompt", ...from, typed: false }]);
  run(stats, facts);
  run(stats, [{ kind: "turn", ...from }], T + 30_000);
  assert.equal(stats.lifetime.prompts, 0);
  assert.equal(stats.lifetime.turns, 1);
  // The same rule as the villager's task: a tag that only starts like a system tag is typed.
  const banner = factsOf({ hook_event_name: "UserPromptSubmit", session_id: S, prompt: "<task-notification-banner>x</task-notification-banner>\nfix the css" }, P, T);
  assert.deepEqual(banner, [{ kind: "prompt", ...from, typed: true }]);
  // A reminder behind an app's context is still not typed.
  const behind = factsOf({ hook_event_name: "UserPromptSubmit", session_id: S, prompt: "<saved_memory>x</saved_memory>\n<system-reminder>r</system-reminder>\nfix it" }, P, T);
  assert.deepEqual(behind, [{ kind: "prompt", ...from, typed: false }]);
  assert.equal(stats.lifetime.workSeconds, 30);
});

test("the streak runs over consecutive days, starts again after a gap, and lapses if yesterday was missed", () => {
  const stats = newStats(T);
  for (const day of ["2026-03-10", "2026-03-11", "2026-03-12"]) run(stats, turn(), noon(day));
  assert.deepEqual(stats.streak, { days: 3, best: 3, lastDay: "2026-03-12" });
  assert.equal(liveStreak(stats, noon("2026-03-13")), 3, "still alive the day after");
  assert.equal(liveStreak(stats, noon("2026-03-14")), 0, "gone once a day is missed");
  run(stats, turn(), noon("2026-03-15"));
  assert.deepEqual(stats.streak, { days: 1, best: 3, lastDay: "2026-03-15" });
  assert.equal(stats.achievements["week-unbroken"]?.tier, 1);
});

test("a failure ends the clean run; the best run is kept as a record", () => {
  const stats = newStats(T);
  for (let i = 0; i < 4; i++) run(stats, turn());
  run(stats, [{ kind: "failure", ...from }]);
  run(stats, turn());
  assert.equal(stats.run, 1);
  assert.equal(stats.records.cleanRun, 4);
  assert.deepEqual(stats.records.busiestDay, { day: dayKey(T), turns: 5 });
});

test("waits are sorted into swift, prompt and long, and the quickest is kept", () => {
  const stats = newStats(T);
  const xp = (): number => stats.lifetime.xp;
  let before = xp();
  run(stats, [{ kind: "wait", ...from, seconds: 20 }]);
  assert.equal(xp() - before, XP.swiftAnswer);
  before = xp();
  run(stats, [{ kind: "wait", ...from, seconds: 200 }]);
  assert.equal(xp() - before, XP.promptAnswer);
  before = xp();
  run(stats, [{ kind: "wait", ...from, seconds: 900 }]);
  assert.equal(xp() - before, 0);
  assert.deepEqual([stats.lifetime.waits, stats.lifetime.swift, stats.lifetime.longWaits, stats.lifetime.waitSeconds, stats.records.quickestAnswer], [3, 1, 1, 1120, 20]);
});

test("an achievement's tier is earned once, announced once, and pays its experience", () => {
  const stats = newStats(T);
  const first = run(stats, turn());
  assert.deepEqual(first.filter((honour) => honour.kind === "achievement").map((honour) => honour.title), ["First Light"]);
  const again = run(stats, turn());
  assert.equal(again.filter((honour) => honour.kind === "achievement").length, 0);
  assert.deepEqual(stats.achievements["first-light"], { tier: 1, at: [T] });
  // Reaching a figure past two tiers at once earns both.
  const crowd = applyFact(stats, { kind: "crowd", count: 7 }, T);
  assert.deepEqual(crowd.filter((honour) => honour.kind === "achievement").map((honour) => honour.title), ["Full House I", "Full House II"]);
  assert.equal(stats.records.crowd, 7);
});

test("the window shows each achievement's progress to its next tier", () => {
  const stats = newStats(T);
  for (let i = 0; i < 6; i++) run(stats, [{ kind: "helper", ...from }]);
  const patron = achievementViews(stats, dayKey(T)).find((view) => view.id === "guild-patron")!;
  assert.equal(patron.tier, 1);
  assert.equal(patron.value, 6);
  assert.equal(patron.next?.figure, 25);
  assert.match(patron.earned!, /5 helpers/);
  const unearned = achievementViews(stats, dayKey(T)).find((view) => view.id === "lamplighter")!;
  assert.equal(unearned.tier, 0);
  assert.equal(unearned.earned, undefined);
});

test("a full day with no long wait counts only once the day is over", () => {
  const stats = newStats(T);
  for (let i = 0; i < 5; i++) run(stats, turn());
  const tierOf = (): number => stats.achievements["kept-none-waiting"]?.tier ?? 0;
  assert.equal(tierOf(), 0);
  run(stats, turn(), noon("2026-03-11"));
  assert.equal(tierOf(), 1);
});

test("a villager earns a title once in a visit, and its visit ends with its session", () => {
  const stats = newStats(T);
  const earned: Honour[] = [];
  for (let i = 0; i < 12; i++) earned.push(...run(stats, turn()));
  const titles = earned.filter((honour) => honour.kind === "title").map((honour) => honour.title);
  assert.deepEqual(titles, ["Settled In", "Clean Hands"]);
  assert.deepEqual(visitView(stats.visits[S])!.titles.map((title) => title.name), ["Settled In", "Clean Hands"]);
  run(stats, [{ kind: "session-end", sessionId: S }]);
  assert.equal(stats.visits[S], undefined);
  assert.equal(stats.lifetime.turns, 12, "the village keeps what the visit did");
});

test("tokens are counted as the difference between totals; a session already here starts from its first total", () => {
  const stats = newStats(T);
  run(stats, [{ kind: "tokens", ...from, total: 5000 }]);
  assert.equal(stats.lifetime.tokens, 0, "nothing is known of what it wrote before the book saw it");
  run(stats, [{ kind: "tokens", ...from, total: 5600 }]);
  assert.equal(stats.lifetime.tokens, 600);
  run(stats, [{ kind: "tokens", ...from, total: 300 }]);
  assert.equal(stats.lifetime.tokens, 600, "a smaller total is a new transcript");
  run(stats, [{ kind: "tokens", ...from, total: 450 }]);
  assert.equal(stats.lifetime.tokens, 750);
});

test("buildings and levels rise at their steps and are announced", () => {
  assert.deepEqual([0, 24, 25, 100, 5000].map(buildingLevel), [0, 0, 1, 2, 5]);
  assert.deepEqual([0, 99, 100, 282, 283].map(levelOf), [1, 1, 2, 2, 3]);
  assert.deepEqual(progress(150), { level: 2, into: 50, span: levelFloor(3) - 100 });
  const stats = newStats(T);
  const earned = run(stats, Array.from({ length: 25 }, (): Fact => ({ kind: "tool", ...from, place: "library", test: false })));
  assert.deepEqual(earned.filter((honour) => honour.kind === "building").map((honour) => honour.title), ["Library level 1"]);
  const levels: Honour[] = [];
  for (let i = 0; i < 12; i++) levels.push(...run(stats, turn()));
  assert.ok(levels.some((honour) => honour.title === "Village level 2"));
});

test("old days are folded away but stay in the lifetime totals", () => {
  const stats = newStats(T);
  run(stats, turn(), noon("2025-01-05"));
  run(stats, turn(), noon("2026-03-09"));
  foldOldDays(stats, T);
  assert.deepEqual(Object.keys(stats.days), ["2026-03-09"]);
  assert.equal(stats.lifetime.turns, 2);
});

test("hook events become facts, with work sorted by where it is done", () => {
  const ev = (name: string, extra: object = {}) => ({ hook_event_name: name, session_id: S, ...extra });
  assert.deepEqual(factsOf(ev("SessionStart", { source: "startup" }), P, T), [{ kind: "session-start", ...from, fresh: true }]);
  assert.deepEqual(factsOf(ev("SessionStart", { source: "resume" }), P, T), [{ kind: "session-start", ...from, fresh: false }]);
  assert.deepEqual(factsOf(ev("SessionStart", { source: "compact" }), P, T), []);
  assert.deepEqual(factsOf(ev("PreToolUse", { tool_name: "Bash", tool_input: { command: "npm test" } }), P, T), [{ kind: "tool", ...from, place: "proving", test: true }]);
  assert.deepEqual(factsOf(ev("PreToolUse", { tool_name: "Bash", tool_input: { command: "git status" } }), P, T), [{ kind: "tool", ...from, place: "harbour", test: false }]);
  assert.deepEqual(factsOf(ev("PreToolUse", { tool_name: "Edit", tool_input: {} }), P, T), [{ kind: "tool", ...from, place: "forge", test: false }]);
  assert.deepEqual(factsOf(ev("PreToolUse", { tool_name: "TodoWrite", tool_input: {} }), P, T), [{ kind: "tool", ...from, place: null, test: false }]);
  assert.deepEqual(factsOf(ev("PostToolUse", { tool_name: "Bash", tool_input: { command: "sleep 9" }, tool_response: { backgroundTaskId: "b1" } }), P, T), [{ kind: "background", ...from }]);
  assert.deepEqual(factsOf(ev("PostToolUse", { tool_name: "Read", tool_response: {} }), P, T), []);
  assert.deepEqual(factsOf(ev("PostToolUseFailure", { tool_name: "Bash" }), P, T), [{ kind: "failure", ...from }]);
  assert.deepEqual(factsOf(ev("Stop"), P, T), [{ kind: "turn", ...from }]);
  assert.deepEqual(factsOf(ev("Stop", { agent_id: "a1" }), P, T), [], "a helper stopping is not the session's turn");
  assert.deepEqual(factsOf(ev("SubagentStop", { agent_id: "a1" }), P, T), [{ kind: "helper", ...from }]);
  assert.deepEqual(factsOf(ev("SessionEnd"), P, T), [{ kind: "session-end", sessionId: S }]);
  assert.equal(placeOf("mcp__slack__search", null), "tower");
});

test("the view lists thirty days, projects by experience, and every building", () => {
  const stats = newStats(T);
  run(stats, turn());
  run(stats, [{ kind: "prompt", sessionId: "s2", project: "/p/other", typed: true }]);
  const view = chronicleView(stats, T, (folder) => folder.split("/").pop()!);
  assert.equal(view.days.length, 30);
  assert.equal(view.days.at(-1)!.day, dayKey(T));
  assert.equal(view.days.at(-1)!.turns, 1);
  assert.deepEqual(view.projects.map((project) => project.name), ["demo", "other"]);
  assert.equal(view.buildings.length, 10);
  assert.equal(view.buildings[0]!.next, 25);
  assert.equal(view.achievements.length, ACHIEVEMENTS.length);
});

test("achievement and title ids are unique, and tiers rise", () => {
  assert.equal(new Set(ACHIEVEMENTS.map((achievement) => achievement.id)).size, ACHIEVEMENTS.length);
  assert.equal(new Set(TITLES.map((title) => title.id)).size, TITLES.length);
  for (const achievement of ACHIEVEMENTS) assert.deepEqual(achievement.tiers, [...achievement.tiers].sort((a, b) => a - b), achievement.id);
});

test("a hidden thing is counted once, and finding them earns Sharp Eyes", () => {
  const stats = newStats(0);
  const first = applyFact(stats, { kind: "found", id: "pond" }, 1000);
  assert.deepEqual(stats.found, { pond: 1000 });
  assert.equal(first.filter((honour) => honour.kind === "achievement").map((honour) => honour.title).join(), "Sharp Eyes I");
  assert.equal(applyFact(stats, { kind: "found", id: "pond" }, 2000).filter((honour) => honour.kind === "achievement").length, 0);
  assert.equal(stats.found.pond, 1000);
  for (const id of ["birds", "ship", "mine"]) applyFact(stats, { kind: "found", id }, 3000);
  assert.equal(stats.achievements["sharp-eyes"]?.tier, 2);
});

test("the garden grows with the longest run of days, and each new stage is announced once", () => {
  const stats = newStats(0);
  assert.equal(chronicleView(stats, 0, (folder) => folder).works[0]?.stage, 0);
  const day = (n: number): number => new Date(2026, 0, n, 12).getTime();
  const built = (n: number): string[] => applyFact(stats, { kind: "turn", sessionId: "s", project: "/p" }, day(n)).filter((honour) => honour.kind === "work").map((honour) => honour.title);
  assert.deepEqual(built(1), ["The garden: ground broken"]);
  assert.deepEqual(built(1), []);
  assert.deepEqual(built(2), []);
  assert.deepEqual(built(3), ["The garden: first shoots"]);
  const view = chronicleView(stats, day(3), (folder) => folder).works[0]!;
  assert.equal(view.stage, 2);
  assert.equal(view.next?.figure, 7);
  // A broken run does not take the garden back: it follows the best run, not the present one.
  applyFact(stats, { kind: "turn", sessionId: "s", project: "/p" }, day(9));
  assert.equal(chronicleView(stats, day(9), (folder) => folder).works[0]?.stage, 2);
});

test("the farm grows with turns finished and the keep with the village's level", () => {
  const stats = newStats(0);
  const works = (): Record<string, number> => Object.fromEntries(chronicleView(stats, 0, (folder) => folder).works.map((work) => [work.id, work.stage]));
  assert.deepEqual(works(), { garden: 0, farm: 0, keep: 0 });
  stats.lifetime.turns = 100;
  stats.lifetime.xp = 100 * 5 ** 1.5;
  assert.equal(works().farm, 2);
  assert.ok(works().keep! >= 1);
});
