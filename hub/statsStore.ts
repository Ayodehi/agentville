// Keeps one environment's Chronicle on disk: <config dir>/agentville/stats.json.
// The book is held in memory and written when it has changed, as a draft that
// is then moved into place, so a crash cannot leave half a file. It holds
// numbers and folder paths, never anyone's words.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyFact, foldOldDays, newStats, noCounters, type Counters, type Fact, type Honour, type Stats } from "../shared/stats.ts";
import type { JournalEntry } from "./journal.ts";

export function statsFile(dir: string): string {
  return join(dir, "agentville", "stats.json");
}

/** Make a kept row whole again: a figure added in a later version starts at nought. */
function whole(row: Partial<Counters> | undefined): Counters {
  return { ...noCounters(), ...(row ?? {}), byPlace: { ...(row?.byPlace ?? {}) } };
}

function read(text: string, now: number): Stats {
  const kept = JSON.parse(text) as Partial<Stats>;
  if (kept.version !== 1 || typeof kept.since !== "number") throw new Error("not a Chronicle this version can read");
  const fresh = newStats(now);
  const rows = (from: Record<string, Counters> | undefined): Record<string, Counters> => Object.fromEntries(Object.entries(from ?? {}).map(([key, row]) => [key, whole(row)]));
  return {
    ...fresh,
    since: kept.since,
    ...(kept.backfilled ? { backfilled: true } : {}),
    lifetime: whole(kept.lifetime),
    days: rows(kept.days),
    projects: rows(kept.projects),
    streak: { ...fresh.streak, ...(kept.streak ?? {}) },
    run: typeof kept.run === "number" ? kept.run : 0,
    records: { ...fresh.records, ...(kept.records ?? {}) },
    achievements: kept.achievements ?? {},
    found: kept.found ?? {},
    visits: Object.fromEntries(Object.entries(kept.visits ?? {}).map(([id, visit]) => [id, { ...visit, counters: whole(visit.counters) }])),
  };
}

export class StatsStore {
  stats: Stats;
  private dirty = false;
  /** True when there was no book yet, so the days before now may be read in from the village record. */
  readonly began: boolean;

  /** `file` null keeps it in memory only (tests). A file that cannot be read is set aside, not overwritten. */
  constructor(
    private file: string | null,
    now: number,
  ) {
    this.began = !file || !existsSync(file);
    this.stats = newStats(now);
    if (!file || this.began) return;
    try {
      this.stats = read(readFileSync(file, "utf8"), now);
    } catch (error) {
      console.error(`the Chronicle at ${file} could not be read (${(error as Error).message}); it is kept as stats.json.unread and a new one begun`);
      try {
        renameSync(file, `${file}.unread`);
      } catch {
        // then the new book simply replaces it
      }
    }
  }

  /** Add one fact. Returns what it earned. */
  count(fact: Fact, now: number): Honour[] {
    this.dirty = true;
    return applyFact(this.stats, fact, now);
  }

  /**
   * Read in the days before the book began from the village record, which
   * holds prompts, turns, failures, waits and mail (not which building work was
   * done at, nor tokens). Done once, quietly: what it earns is not announced.
   */
  backfill(entries: JournalEntry[]): number {
    if (this.stats.backfilled) return 0;
    const old = entries.filter((entry) => entry.ts < this.stats.since).sort((a, b) => a.ts - b.ts);
    let counted = 0;
    for (const entry of old) {
      const main = entry.agentId === entry.sessionId;
      // No folder is recorded there, only a name, so these count for the village and not for a project.
      const from = { sessionId: entry.sessionId };
      let fact: BackFact | null = null;
      if (entry.kind === "prompt" && main && entry.text.startsWith("Asked:")) fact = { kind: "prompt", ...from, typed: true };
      else if (entry.kind === "finish" && main) fact = { kind: "turn", ...from };
      else if (entry.kind === "finish") fact = { kind: "helper", ...from };
      else if (entry.kind === "error") fact = { kind: "failure", ...from };
      else if (entry.kind === "resume" && typeof entry.seconds === "number") fact = { kind: "wait", ...from, seconds: entry.seconds };
      else if (entry.kind === "mail" && entry.text.startsWith("Sent mail")) fact = { kind: "mail", ...from };
      if (!fact) continue;
      applyFact(this.stats, fact as Fact, entry.ts, true);
      counted++;
    }
    if (old.length > 0) this.stats.since = old[0]!.ts;
    this.stats.visits = {};
    this.stats.backfilled = true;
    this.dirty = true;
    return counted;
  }

  /** Write the book if it has changed. */
  save(now: number): void {
    if (!this.dirty || !this.file) return;
    foldOldDays(this.stats, now);
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(`${this.file}.writing`, `${JSON.stringify(this.stats)}\n`, { mode: 0o600 });
      renameSync(`${this.file}.writing`, this.file);
      this.dirty = false;
    } catch (error) {
      console.error("could not save the Chronicle:", (error as Error).message);
    }
  }
}

/** A fact from the record: the same as a live one, but with no folder to file it under. */
type BackFact = { kind: "prompt"; sessionId: string; typed: true } | { kind: "turn" | "helper" | "failure" | "mail"; sessionId: string } | { kind: "wait"; sessionId: string; seconds: number };
