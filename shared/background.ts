// Work a session has left running behind it: a command in the background, a
// monitor, a helper sent off by itself, a workflow, or a wake-up it has set.
// A session that ends its turn with any of these is not resting: Claude Code
// will start it again when the work reports. The hub learns of each from the
// hooks alone: the tool call that started it, and the notice that ends it.

import { commandActivity, type Activity } from "./activity.ts";
import { clip } from "./describe.ts";

export type BackgroundKind = "command" | "monitor" | "helper" | "workflow" | "wakeup";

export interface BackgroundTask {
  /** Claude Code's id for it, or "wakeup" for a wake-up (a session has one at most). */
  id: string;
  kind: BackgroundKind;
  /** What it is, in the session's own words where it gave any. */
  text: string;
  /** The kind of work a command is (tests, git, cloud...), so the villager can wait in the right place. */
  activity: Activity | null;
  startedAt: number;
  /** For a wake-up: when it is set for. */
  due?: number;
}

/** A wake-up is forgotten this long after it was due, in case the prompt it sends was missed. */
export const WAKEUP_GRACE_MS = 3 * 60_000;
/** A session carries at most this many; the oldest are dropped. */
export const BACKGROUND_LIMIT = 12;

const field = (value: unknown, key: string): unknown => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * The background work a finished tool call started, if it started any. Read
 * from what Claude Code reports back: a background command returns its task's
 * id, a monitor its task, a helper or workflow says it was launched without
 * being waited for, and a wake-up says when it is set for.
 */
export function launched(tool: string, input: unknown, response: unknown, now: number): BackgroundTask | null {
  const described = text(field(input, "description"));
  const command = text(field(input, "command"));
  if (tool === "ScheduleWakeup") {
    const due = field(response, "scheduledFor");
    if (typeof due !== "number" || !Number.isFinite(due)) return null;
    return { id: "wakeup", kind: "wakeup", text: clip(text(field(input, "reason")) || "A wake-up it has set", 120), activity: null, startedAt: now, due };
  }
  if (tool === "Monitor") {
    const id = text(field(response, "taskId"));
    if (!id) return null;
    return { id, kind: "monitor", text: clip(described || command || "A monitor", 120), activity: command ? commandActivity(command) : null, startedAt: now };
  }
  const shell = text(field(response, "backgroundTaskId"));
  if (shell) return { id: shell, kind: "command", text: clip(described || command || "A background command", 120), activity: command ? commandActivity(command) : null, startedAt: now };
  if (field(response, "status") === "async_launched") {
    const id = text(field(response, "agentId")) || text(field(response, "taskId"));
    if (!id) return null;
    const workflow = field(response, "workflowName") !== undefined || field(response, "taskType") !== undefined;
    return { id, kind: workflow ? "workflow" : "helper", text: clip(described || text(field(response, "description")) || text(field(response, "summary")) || (workflow ? "A workflow" : "A helper"), 120), activity: null, startedAt: now };
  }
  return null;
}

/**
 * Read a notice from background work, which reaches a session as a prompt.
 * `ended` is false for a monitor's event: the monitor is still running.
 */
export function readNotification(prompt: string): { taskId: string; ended: boolean } | null {
  const start = prompt.trimStart();
  if (!/^<task-notification(?=[\s/>]|$)/.test(start)) return null;
  const id = start.match(/<task-id>\s*([^<\s]{1,80})\s*<\/task-id>/);
  if (!id) return null;
  return { taskId: id[1]!, ended: /<status>[^<]*<\/status>/.test(start) };
}

/** The task a stop call names. */
export function stoppedTask(tool: string, input: unknown): string | null {
  if (tool !== "TaskStop" && tool !== "KillShell" && tool !== "KillBash") return null;
  return text(field(input, "task_id")) || text(field(input, "shell_id")) || null;
}

/** The tasks still to be heard from: a wake-up long past its time is not one. */
export function liveBackground(tasks: BackgroundTask[] | undefined, now: number): BackgroundTask[] {
  return (tasks ?? []).filter((task) => task.due === undefined || now < task.due + WAKEUP_GRACE_MS);
}

/** True for a session whose turn is over but which will be started again by work it left running. */
export function isWatching(agent: { status: string; background?: BackgroundTask[] }, now: number): boolean {
  return agent.status === "idle" && liveBackground(agent.background, now).length > 0;
}

const KIND_WORD: Record<BackgroundKind, string> = { command: "background command", monitor: "monitor", helper: "helper", workflow: "workflow", wakeup: "wake-up" };

const span = (ms: number): string => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

/** One task in words: "CI run for the branch (monitor, 12 min)" or "Check the deploy (wake-up, in 4 min)". */
export function backgroundLine(task: BackgroundTask, now: number): string {
  const when = task.due !== undefined ? (task.due > now ? `in ${span(task.due - now)}` : "due now") : span(now - task.startedAt);
  return `${task.text} (${KIND_WORD[task.kind]}, ${when})`;
}
