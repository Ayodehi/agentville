// The village record: a durable journal of what the hub sees, one file per
// day, kept inside the environment it describes (<config dir>/agentville/
// journal/) so one environment's activity never sits in another's folder.
// Permanent residents read it; the hub itself forgets a session when it ends.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { FeedKind } from "../shared/events.ts";

/** Feed kinds, plus: a wait on the user starting and ending, and what an agent said at the end of a turn. */
export type JournalKind = FeedKind | "wait" | "resume" | "reply";

export interface JournalEntry {
  ts: number;
  /** The session it belongs to; helpers are recorded under their session. */
  sessionId: string;
  agentId: string;
  /** The villager's short name at the time, and its project. */
  name: string;
  project: string;
  kind: JournalKind;
  text: string;
  /** For "resume": how long the wait lasted. */
  seconds?: number;
}

export interface JournalQuery {
  since?: number;
  until?: number;
  sessionId?: string;
  /** Matches the short name or the project, ignoring case. */
  who?: string;
  kinds?: JournalKind[];
  /** The most recent this many are returned. */
  limit?: number;
}

export const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;

/** The local calendar day a moment falls on, as YYYY-MM-DD. */
export function dayOf(ts: number): string {
  const date = new Date(ts);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export class Journal {
  constructor(
    readonly dir: string,
    private keepDays = KEEP_DAYS,
  ) {}

  private file(day: string): string {
    return join(this.dir, `${day}.jsonl`);
  }

  append(entry: JournalEntry): void {
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      appendFileSync(this.file(dayOf(entry.ts)), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error("journal:", (error as Error).message);
    }
  }

  private days(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort();
  }

  /** Entries matching the query, oldest first. Damaged lines are skipped. */
  read(query: JournalQuery = {}): JournalEntry[] {
    const { since = 0, until = Number.MAX_SAFE_INTEGER, limit = 200 } = query;
    const who = query.who?.trim().toLowerCase();
    const found: JournalEntry[] = [];
    // Newest day first, so a small limit does not read the whole month.
    for (const day of this.days().reverse()) {
      if (day < dayOf(since) || day > dayOf(Math.min(until, Date.now() + DAY_MS))) continue;
      const matched: JournalEntry[] = [];
      for (const line of readFileSync(this.file(day), "utf8").split("\n")) {
        if (!line) continue;
        let entry: JournalEntry;
        try {
          entry = JSON.parse(line) as JournalEntry;
        } catch {
          continue;
        }
        if (typeof entry?.ts !== "number" || entry.ts < since || entry.ts > until) continue;
        if (query.sessionId && entry.sessionId !== query.sessionId) continue;
        if (who && entry.name?.toLowerCase() !== who && entry.project?.toLowerCase() !== who) continue;
        if (query.kinds && !query.kinds.includes(entry.kind)) continue;
        matched.push(entry);
      }
      found.unshift(...matched);
      if (found.length >= limit) break;
    }
    return found.slice(-limit);
  }

  /** Delete day files older than the keeping period. Returns how many went. */
  prune(now: number): number {
    const oldest = dayOf(now - this.keepDays * DAY_MS);
    const old = this.days().filter((day) => day < oldest);
    for (const day of old) rmSync(this.file(day), { force: true });
    return old.length;
  }
}

/** Where an environment's journal is kept. */
export function journalDir(configDir: string): string {
  return join(configDir, "agentville", "journal");
}
