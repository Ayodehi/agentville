import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { JournalEntry } from "../hub/journal.ts";
import { StatsStore, statsFile } from "../hub/statsStore.ts";
import { dayKey } from "../shared/stats.ts";

const noon = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const T = noon("2026-03-10");
const from = { sessionId: "s1", project: "/p/demo" };
const folder = (): string => mkdtempSync(join(tmpdir(), "agentville-stats-"));

test("the book is kept in the environment's own folder and comes back as it was", () => {
  const dir = folder();
  const file = statsFile(dir);
  assert.equal(file, join(dir, "agentville", "stats.json"));
  const store = new StatsStore(file, T);
  assert.equal(store.began, true);
  store.count({ kind: "prompt", ...from, typed: true }, T);
  store.count({ kind: "turn", ...from }, T);
  store.save(T);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(existsSync(`${file}.writing`), false);
  const again = new StatsStore(file, T + 1000);
  assert.equal(again.began, false);
  assert.deepEqual(again.stats, store.stats);
  // Nothing changed, so nothing is written.
  writeFileSync(file, "marker");
  again.save(T + 2000);
  assert.equal(readFileSync(file, "utf8"), "marker");
});

test("one environment's book is never written into another's folder", () => {
  const a = statsFile(folder());
  const b = statsFile(folder());
  const store = new StatsStore(a, T);
  store.count({ kind: "turn", ...from }, T);
  store.save(T);
  assert.equal(existsSync(a), true);
  assert.equal(existsSync(b), false);
});

test("a book that cannot be read is set aside, not overwritten", () => {
  const file = statsFile(folder());
  new StatsStore(file, T).save(T);
  const store = new StatsStore(file, T);
  store.count({ kind: "turn", ...from }, T);
  store.save(T);
  writeFileSync(file, "{ not json");
  const fresh = new StatsStore(file, T);
  assert.equal(fresh.stats.lifetime.turns, 0);
  assert.equal(readFileSync(`${file}.unread`, "utf8"), "{ not json");
});

test("a figure added in a later version starts at nought in a kept book", () => {
  const file = statsFile(folder());
  const store = new StatsStore(file, T);
  store.count({ kind: "turn", ...from }, T);
  store.save(T);
  const kept = JSON.parse(readFileSync(file, "utf8"));
  delete kept.lifetime.mended;
  writeFileSync(file, JSON.stringify(kept));
  assert.equal(new StatsStore(file, T).stats.lifetime.mended, 0);
});

test("a new book reads in the village record, once and quietly", () => {
  const entry = (day: string, kind: JournalEntry["kind"], text: string, extra: Partial<JournalEntry> = {}): JournalEntry => ({ ts: noon(day), sessionId: "old", agentId: "old", name: "Bram", project: "demo", kind, text, ...extra });
  const record: JournalEntry[] = [
    entry("2026-03-08", "prompt", "Asked: fix the build"),
    entry("2026-03-08", "prompt", "Received a background task update"),
    entry("2026-03-08", "tool", "Running: npm test"),
    entry("2026-03-08", "error", "Failed: npm test"),
    entry("2026-03-08", "finish", "Finished its turn"),
    entry("2026-03-08", "finish", "[helper Scout] Finished", { agentId: "old:a1" }),
    entry("2026-03-09", "prompt", "Asked: and now the docs"),
    entry("2026-03-09", "resume", "The wait ended", { seconds: 30 }),
    entry("2026-03-09", "finish", "Finished its turn"),
    entry("2026-03-09", "mail", "Sent mail to Cobb"),
    { ...entry("2026-03-11", "finish", "Finished its turn"), ts: T + 5000 },
  ];
  const store = new StatsStore(null, T);
  assert.equal(store.backfill(record), 8);
  const { lifetime, streak, days, projects, visits } = store.stats;
  assert.deepEqual([lifetime.prompts, lifetime.turns, lifetime.failures, lifetime.helpers, lifetime.waits, lifetime.swift, lifetime.mail, lifetime.tools], [2, 2, 1, 1, 1, 1, 1, 0]);
  assert.equal(days[dayKey(noon("2026-03-08"))]!.turns, 1);
  assert.deepEqual(streak, { days: 2, best: 2, lastDay: "2026-03-09" });
  assert.deepEqual(projects, {}, "the record names a project but not its folder");
  assert.deepEqual(visits, {});
  assert.equal(store.stats.since, noon("2026-03-08"));
  assert.equal(store.stats.achievements["first-light"]?.tier, 1);
  assert.equal(store.backfill(record), 0, "only once");
  // The first live turn the next day carries the streak on.
  store.count({ kind: "prompt", ...from, typed: true }, T);
  assert.equal(store.stats.streak.days, 3);
});
