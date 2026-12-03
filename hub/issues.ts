// The Tinkerer's list of issues: things that went wrong for a villager, for the
// village itself, or for the user, each with what he found out and what he
// suggests. Kept in one file per environment, in a folder he cannot read
// directly: he reaches it only through his tools, which label it as
// information.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { clip } from "../shared/describe.ts";

export type IssueStatus = "open" | "researching" | "suggested" | "resolved";
export const ISSUE_STATUSES: IssueStatus[] = ["open", "researching", "suggested", "resolved"];

/** Who an issue came from. A villager's folder is where the Tinkerer may read while it is open. */
export interface Reporter {
  kind: "user" | "villager" | "hub";
  id?: string;
  name?: string;
  project?: string;
  cwd?: string;
}

export interface Issue {
  id: string;
  title: string;
  /** What was reported, as it was reported. */
  report: string;
  reporter: Reporter;
  /** For an issue the hub's own checks raise: which check, so it is raised once and closed when the check passes. */
  key?: string;
  status: IssueStatus;
  findings: string;
  fix: string;
  /** His findings were written after he had read the web. */
  outside: boolean;
  /** How many times it has been reported. */
  seen: number;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export const MAX_UNRESOLVED = 40;
export const KEEP_RESOLVED_MS = 14 * 24 * 3600_000;
const LIMITS = { title: 80, report: 2000, findings: 3000, fix: 3000 };

export class Issues {
  private issues: Issue[] = [];
  private next = 1;

  constructor(private file: string | null = null) {
    if (!file) return;
    try {
      const kept = JSON.parse(readFileSync(file, "utf8")) as { next?: unknown; issues?: unknown };
      if (Array.isArray(kept.issues)) this.issues = kept.issues.filter((issue): issue is Issue => typeof issue === "object" && issue !== null && typeof (issue as Issue).id === "string" && ISSUE_STATUSES.includes((issue as Issue).status));
      this.next = Math.max(typeof kept.next === "number" ? kept.next : 1, ...this.issues.map((issue) => Number(issue.id.slice(1)) + 1).filter(Number.isFinite), 1);
    } catch {
      // none kept yet
    }
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, `${JSON.stringify({ next: this.next, issues: this.issues }, null, 2)}\n`, { mode: 0o600 });
  }

  /**
   * Report something. The same thing reported again while it is still open
   * (the same check, or the same villager under the same title) is counted,
   * not opened twice. Returns the issue and whether it is new, or what is wrong.
   */
  open(input: { title: string; report: string; reporter: Reporter; key?: string }, now: number): { issue: Issue; fresh: boolean } | string {
    const title = clip(input.title.trim().replace(/\s+/g, " "), LIMITS.title);
    if (!title) return "an issue needs a title";
    this.prune(now);
    const same = this.issues.find(
      (issue) =>
        issue.status !== "resolved" &&
        (input.key ? issue.key === input.key : !issue.key && issue.reporter.kind === input.reporter.kind && issue.reporter.id === input.reporter.id && issue.title.toLowerCase() === title.toLowerCase()),
    );
    if (same) {
      same.seen++;
      same.updatedAt = now;
      this.save();
      return { issue: same, fresh: false };
    }
    if (this.unresolved().length >= MAX_UNRESOLVED) return `there are already ${MAX_UNRESOLVED} unresolved issues; resolve or remove some first`;
    const issue: Issue = {
      id: `i${this.next++}`,
      title,
      report: clip(input.report.trim(), LIMITS.report),
      reporter: input.reporter,
      ...(input.key ? { key: input.key } : {}),
      status: "open",
      findings: "",
      fix: "",
      outside: false,
      seen: 1,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
    };
    this.issues.push(issue);
    this.save();
    return { issue, fresh: true };
  }

  /** Record what was found or suggested, or move it along. `outside` marks findings written after reading the web. */
  update(id: string, change: { status?: IssueStatus; findings?: string; fix?: string }, outside: boolean, now: number): Issue | null {
    const issue = this.get(id);
    if (!issue) return null;
    if (change.findings !== undefined) issue.findings = clip(change.findings.trim(), LIMITS.findings);
    if (change.fix !== undefined) issue.fix = clip(change.fix.trim(), LIMITS.fix);
    if (change.findings !== undefined || change.fix !== undefined) issue.outside = issue.outside || outside;
    if (change.status && change.status !== issue.status) {
      issue.status = change.status;
      issue.resolvedAt = change.status === "resolved" ? now : null;
    }
    issue.updatedAt = now;
    this.save();
    return issue;
  }

  remove(id: string): boolean {
    const before = this.issues.length;
    this.issues = this.issues.filter((issue) => issue.id !== id);
    if (this.issues.length !== before) this.save();
    return this.issues.length !== before;
  }

  get(id: string): Issue | undefined {
    return this.issues.find((issue) => issue.id === id);
  }

  /** Unresolved first, most recently touched first; then what was resolved lately. */
  list(now: number): Issue[] {
    this.prune(now);
    return [...this.issues].sort((a, b) => Number(a.status === "resolved") - Number(b.status === "resolved") || b.updatedAt - a.updatedAt);
  }

  unresolved(): Issue[] {
    return this.issues.filter((issue) => issue.status !== "resolved");
  }

  /** The unresolved issues a check raised, by the start of their key ("connector:"). */
  raisedBy(family: string): Issue[] {
    return this.unresolved().filter((issue) => issue.key?.startsWith(family));
  }

  private prune(now: number): void {
    const kept = this.issues.filter((issue) => issue.status !== "resolved" || now - (issue.resolvedAt ?? issue.updatedAt) < KEEP_RESOLVED_MS);
    if (kept.length !== this.issues.length) {
      this.issues = kept;
      this.save();
    }
  }
}

/** Who reported an issue, in a few words. */
export function reporterLabel(reporter: Reporter): string {
  if (reporter.kind === "user") return reporter.name ? `you, about ${reporter.name}` : "you";
  if (reporter.kind === "hub") return "the village's own checks";
  return `${reporter.name ?? "a villager"}${reporter.project ? ` (${reporter.project})` : ""}`;
}
