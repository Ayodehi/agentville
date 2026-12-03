// The Mayor's tasks: things he does on a schedule without being asked each
// time. Checking the mail every minute, a brief every morning, a look at one
// villager in twenty minutes. Kept per environment in the Mayor's own folder.
//
// This is the bookkeeping only: what the tasks are, when each is next due,
// and what the last run found. The Mayor defines them in conversation through
// his tools; the user can also manage them in Settings. Running one is the
// Mayor's business (hub/residents.ts).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Schedule =
  /** Again and again, this many minutes apart. */
  | { kind: "every"; minutes: number }
  /** Once a day at this local time ("07:30"), on these weekdays if given (0 is Sunday). */
  | { kind: "daily"; at: string; days?: number[] }
  /** One time only. */
  | { kind: "once"; at: number };

/** When the user is told what a run found. */
export type Telling = "noteworthy" | "always" | "never";

export interface TaskResult {
  at: number;
  /** What the run found, in the Mayor's words. */
  summary: string;
  /** The run thought the user should know. */
  noteworthy: boolean;
  /** The run read outside sources, so the summary rests on other people's text. */
  outside: boolean;
  failed: boolean;
}

export interface Task {
  id: string;
  title: string;
  /** What to do each time, as the user asked for it. */
  instruction: string;
  schedule: Schedule;
  tell: Telling;
  enabled: boolean;
  /** Drafted in a conversation that held outside material: it does not run until the user keeps it. */
  awaiting: boolean;
  createdAt: number;
  /** When it last started, and how many times it has run. */
  lastRunAt: number | null;
  runs: number;
  last: TaskResult | null;
  /** What the last run left for the next one, such as what it had already seen. */
  memo: string;
  /** A one-off that has run. */
  done: boolean;
}

export const MAX_TASKS = 20;
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 7 * 24 * 60;
export const MAX_TITLE = 60;
export const MAX_INSTRUCTION = 1500;
export const MAX_SUMMARY = 2500;
export const MAX_MEMO = 2000;
/** A finished one-off is kept this long, so its result can be read, then forgotten. */
const DONE_KEEP_MS = 24 * 3600_000;

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Check a schedule as given, or say what is wrong with it. */
export function readSchedule(raw: { every_minutes?: number; daily_at?: string; days?: number[]; in_minutes?: number; at?: string }, now: number): Schedule | string {
  const given = [raw.every_minutes, raw.daily_at, raw.in_minutes, raw.at].filter((value) => value !== undefined && value !== "");
  if (given.length !== 1) return "Give exactly one of every_minutes, daily_at, in_minutes or at.";
  if (raw.every_minutes !== undefined) {
    if (!Number.isFinite(raw.every_minutes) || raw.every_minutes < MIN_MINUTES || raw.every_minutes > MAX_MINUTES) return `every_minutes must be from ${MIN_MINUTES} to ${MAX_MINUTES} (a week).`;
    return { kind: "every", minutes: Math.round(raw.every_minutes) };
  }
  if (raw.daily_at !== undefined) {
    if (!CLOCK.test(raw.daily_at)) return 'daily_at must be a time of day like "07:30", on the 24-hour clock.';
    const days = raw.days && raw.days.length > 0 ? [...new Set(raw.days)].sort() : undefined;
    if (days && days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return "days are numbers from 0 (Sunday) to 6 (Saturday).";
    return { kind: "daily", at: raw.daily_at.padStart(5, "0"), ...(days && days.length < 7 ? { days } : {}) };
  }
  if (raw.in_minutes !== undefined) {
    if (!Number.isFinite(raw.in_minutes) || raw.in_minutes < 0 || raw.in_minutes > 366 * 24 * 60) return "in_minutes must be from 0 to a year's worth.";
    return { kind: "once", at: now + Math.round(raw.in_minutes * 60_000) };
  }
  const text = raw.at!.trim();
  const clock = CLOCK.exec(text);
  if (clock) {
    // A bare time of day means the next time the clock shows it.
    const when = new Date(now);
    when.setHours(Number(clock[1]), Number(clock[2]), 0, 0);
    if (when.getTime() <= now) when.setDate(when.getDate() + 1);
    return { kind: "once", at: when.getTime() };
  }
  // A date and time without a zone is read as local time.
  const when = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(text) ? new Date(text.replace(" ", "T")).getTime() : NaN;
  if (Number.isNaN(when)) return 'at must be a time of day like "15:00" or a local date and time like "2026-03-05T15:00".';
  if (when < now - 60_000) return "That time has already passed.";
  return { kind: "once", at: when };
}

/** When a task should next start, or null if it never will again. */
export function nextRun(task: Pick<Task, "schedule" | "createdAt" | "lastRunAt" | "done">): number | null {
  const { schedule } = task;
  if (schedule.kind === "once") return task.done ? null : schedule.at;
  const from = task.lastRunAt ?? task.createdAt;
  if (schedule.kind === "every") return from + schedule.minutes * 60_000;
  const [hours, minutes] = schedule.at.split(":").map(Number) as [number, number];
  const when = new Date(from);
  when.setHours(hours, minutes, 0, 0);
  // The next day it applies to, after the last time it ran (or was made).
  for (let step = 0; step < 8; step++) {
    if (when.getTime() > from && (!schedule.days || schedule.days.includes(when.getDay()))) return when.getTime();
    when.setDate(when.getDate() + 1);
    when.setHours(hours, minutes, 0, 0);
  }
  return null;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A schedule in words. */
export function describeSchedule(schedule: Schedule): string {
  if (schedule.kind === "every") {
    const m = schedule.minutes;
    if (m === 1) return "every minute";
    if (m % 1440 === 0) return m === 1440 ? "every day" : `every ${m / 1440} days`;
    if (m % 60 === 0) return m === 60 ? "every hour" : `every ${m / 60} hours`;
    return `every ${m} minutes`;
  }
  if (schedule.kind === "daily") return `daily at ${schedule.at}${schedule.days ? ` on ${schedule.days.map((day) => DAY_NAMES[day]).join(", ")}` : ""}`;
  return `once, ${new Date(schedule.at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;
}

export interface TaskDraft {
  title: string;
  instruction: string;
  schedule: Schedule;
  tell?: Telling;
}

function validTask(value: unknown): value is Task {
  if (typeof value !== "object" || value === null) return false;
  const task = value as Partial<Task>;
  const s = task.schedule as Partial<{ kind: string; minutes: number; at: unknown }> | undefined;
  const schedule = s?.kind === "every" ? typeof s.minutes === "number" && s.minutes >= MIN_MINUTES : s?.kind === "daily" ? typeof s.at === "string" && CLOCK.test(s.at) : s?.kind === "once" ? typeof s.at === "number" : false;
  return typeof task.id === "string" && /^t\d+$/.test(task.id) && typeof task.title === "string" && typeof task.instruction === "string" && schedule && typeof task.createdAt === "number";
}

export class Tasks {
  private tasks: Task[] = [];
  private next = 1;

  /** `file` is where they are kept; leave it out to keep them in memory only. */
  constructor(private file?: string) {
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as { next?: unknown; tasks?: unknown };
      if (Array.isArray(saved.tasks)) {
        this.tasks = saved.tasks.filter(validTask).map((task) => ({ ...task, tell: task.tell ?? "noteworthy", enabled: task.enabled !== false, awaiting: task.awaiting === true, lastRunAt: task.lastRunAt ?? null, runs: task.runs ?? 0, last: task.last ?? null, memo: task.memo ?? "", done: task.done === true }));
      }
      this.next = Math.max(typeof saved.next === "number" ? saved.next : 1, ...this.tasks.map((task) => Number(task.id.slice(1)) + 1));
    } catch {
      // none yet, or a damaged file: start with none
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(this.file, `${JSON.stringify({ next: this.next, tasks: this.tasks }, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error("tasks: could not save:", (error as Error).message);
    }
  }

  list(now: number): Task[] {
    const kept = this.tasks.filter((task) => !(task.done && now - (task.lastRunAt ?? task.createdAt) > DONE_KEEP_MS));
    if (kept.length !== this.tasks.length) {
      this.tasks = kept;
      this.save();
    }
    return this.tasks.map((task) => ({ ...task }));
  }

  get(id: string): Task | null {
    return this.tasks.find((task) => task.id === id) ?? null;
  }

  /** Add a task. `awaiting` holds it until the user keeps it. Returns the task, or what was wrong. */
  add(draft: TaskDraft, awaiting: boolean, now: number): Task | string {
    const title = draft.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    const instruction = draft.instruction.trim();
    if (!title) return "The task needs a short title.";
    if (!instruction) return "The task needs an instruction: what to do each time.";
    if (instruction.length > MAX_INSTRUCTION) return `The instruction is too long (at most ${MAX_INSTRUCTION} characters).`;
    if (this.list(now).filter((task) => !task.done).length >= MAX_TASKS) return `There are already ${MAX_TASKS} tasks. Cancel one first.`;
    const task: Task = { id: `t${this.next++}`, title, instruction, schedule: draft.schedule, tell: draft.tell ?? "noteworthy", enabled: true, awaiting, createdAt: now, lastRunAt: null, runs: 0, last: null, memo: "", done: false };
    this.tasks.push(task);
    this.save();
    return { ...task };
  }

  /** Change a task. A new schedule counts from now. Returns the task, or null if there is none. */
  change(id: string, change: Partial<Pick<Task, "title" | "instruction" | "schedule" | "tell" | "enabled" | "awaiting">>, now: number): Task | null {
    const task = this.get(id);
    if (!task) return null;
    if (change.title !== undefined) task.title = change.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) || task.title;
    if (change.instruction !== undefined && change.instruction.trim()) task.instruction = change.instruction.trim().slice(0, MAX_INSTRUCTION);
    if (change.tell !== undefined) task.tell = change.tell;
    if (change.awaiting !== undefined) task.awaiting = change.awaiting;
    if (change.schedule !== undefined) {
      task.schedule = change.schedule;
      task.createdAt = now;
      task.lastRunAt = null;
      task.done = false;
    }
    if (change.enabled !== undefined && change.enabled !== task.enabled) {
      task.enabled = change.enabled;
      // Switched back on, a repeating task waits a full interval; it does not fire at once for the time it was off.
      if (change.enabled && task.schedule.kind !== "once") {
        task.createdAt = now;
        task.lastRunAt = null;
      }
    }
    this.save();
    return { ...task };
  }

  remove(id: string): boolean {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((task) => task.id !== id);
    if (this.tasks.length !== before) this.save();
    return this.tasks.length !== before;
  }

  /** The tasks whose time has come, the longest overdue first. */
  due(now: number): Task[] {
    return this.list(now)
      .filter((task) => task.enabled && !task.awaiting && !task.done)
      .map((task) => ({ task, at: nextRun(task) }))
      .filter((entry): entry is { task: Task; at: number } => entry.at !== null && entry.at <= now)
      .sort((a, b) => a.at - b.at)
      .map((entry) => entry.task);
  }

  /** A run is starting: the next one is counted from here, however long this one takes. */
  started(id: string, now: number): void {
    const task = this.get(id);
    if (!task) return;
    task.lastRunAt = now;
    task.runs++;
    if (task.schedule.kind === "once") task.done = true;
    this.save();
  }

  /** A run has ended. */
  finished(id: string, result: TaskResult, memo: string | null): void {
    const task = this.get(id);
    if (!task) return;
    task.last = { ...result, summary: result.summary.slice(0, MAX_SUMMARY) };
    if (memo !== null) task.memo = memo.slice(0, MAX_MEMO);
    this.save();
  }
}

export interface Outcome {
  noteworthy: boolean;
  /** A few words for the notice. */
  headline: string;
  summary: string;
  memo: string | null;
}

/** Read what a run answered: one JSON object, or failing that its plain words. */
export function readOutcome(text: string): Outcome {
  const found = text.match(/\{[^]*\}/);
  try {
    const parsed = JSON.parse(found?.[0] ?? "") as { noteworthy?: unknown; headline?: unknown; summary?: unknown; memo?: unknown };
    if (typeof parsed.summary === "string") {
      return {
        noteworthy: parsed.noteworthy === true,
        headline: typeof parsed.headline === "string" ? parsed.headline.replace(/\s+/g, " ").trim().slice(0, 80) : "",
        summary: parsed.summary.trim().slice(0, MAX_SUMMARY),
        memo: typeof parsed.memo === "string" ? parsed.memo.slice(0, MAX_MEMO) : null,
      };
    }
  } catch {
    // not JSON
  }
  // Words with no verdict are kept but not pushed at the user.
  return { noteworthy: false, headline: "", summary: text.trim().slice(0, MAX_SUMMARY), memo: null };
}
