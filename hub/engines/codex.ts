// Codex sessions as villagers, read from the rollout files Codex writes.
//
// Every Codex front end (the TUI, `codex exec`, the app server) records each
// thread as JSON lines under $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl.
// Reading them needs no change to Codex's configuration and nothing running
// inside Codex, which is why this adapter tails them rather than installing
// Codex hooks (those need trusting in Codex's /hooks screen before they run,
// which a headless agent has no one to do). The cost: a rollout records what
// was done, not that Codex is waiting for an approval, so "waiting" is only
// shown when an approval request is written to the file.
//
// Watch-only. Nothing here writes to $CODEX_HOME.
//
// agentville.local.json:
//   { "id": "codex", "name": "Codex", "engine": "codex", "home": "~/.codex",
//     "options": { "single": false, "activeMinutes": 120, "pollMs": 2000 } }
// "single": true shows every thread in that home as one villager, named after
// the environment: for a front end that starts a new thread per message.

import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_LABELS } from "../../shared/engines.ts";
import type { Environment } from "../environments.ts";
import type { EngineAdapter } from "./registry.ts";
import type { EngineEvent, ToolInput, ToolKind } from "./types.ts";

type Json = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const short = (text: string, max = 300): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function parseArgs(raw: unknown): Json {
  if (typeof raw !== "string") return obj(raw);
  try {
    return obj(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** The first file an apply_patch body touches. */
export function patchPath(patch: string): string | undefined {
  return /^\*\*\* (?:Update|Add|Delete) File: (.+)$/m.exec(patch)?.[1]?.trim();
}

function commandText(command: unknown): string | undefined {
  if (Array.isArray(command)) {
    const parts = command.filter((part): part is string => typeof part === "string");
    // ["bash", "-lc", "npm test"] is the command "npm test".
    if (parts.length === 3 && /(^|\/)(ba|z)?sh$/.test(parts[0]!) && /^-\w*c$/.test(parts[1]!)) return parts[2];
    return parts.join(" ");
  }
  return str(command);
}

/** A Codex tool call as a kind of work, and what the village can say about it. */
export function codexTool(name: string, args: Json, namespace?: string): { tool: ToolKind; input: ToolInput } {
  switch (name) {
    case "exec_command":
    case "shell":
    case "shell_command":
    case "local_shell":
      return { tool: "shell", input: { command: short(commandText(args.cmd ?? args.command) ?? "a command") } };
    case "exec":
      // Code mode: a script that runs commands, each reported on its own as it completes.
      return { tool: "shell", input: { description: "Running commands" } };
    case "apply_patch":
      return { tool: "edit", input: { path: patchPath(str(args.input) ?? str(args.patch) ?? "") } };
    case "web_search":
      return { tool: "web-search", input: { query: str(args.query) } };
    case "view_image":
      return { tool: "read", input: { path: str(args.path) } };
    case "update_plan":
      return { tool: "plan", input: {} };
    case "spawn_agent":
      return { tool: "spawn", input: { description: str(args.message) ? short(str(args.message)!, 80) : undefined } };
  }
  if (namespace) return { tool: "mcp", input: { server: namespace } };
  return { tool: "other", input: {} };
}

/** A command Codex has finished, as the kind of thing it did (from Codex's own parse of the command). */
function commandKind(item: Json): { tool: ToolKind; name: string; input: ToolInput } {
  const parsed = Array.isArray(item.parsed_cmd) ? obj(item.parsed_cmd[0]) : {};
  const command = short(commandText(item.command) ?? "a command");
  switch (parsed.type) {
    case "read":
      return { tool: "read", name: "read", input: { path: str(parsed.path) ?? str(parsed.name) ?? command } };
    case "search":
      return { tool: "search", name: "search", input: { pattern: str(parsed.query) ?? command } };
    case "list_files":
      return { tool: "find", name: "list_files", input: { pattern: str(parsed.path) ?? command } };
    default:
      return { tool: "shell", name: "exec_command", input: { command } };
  }
}

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => str(obj(part).text) ?? "")
    .filter(Boolean)
    .join("\n");
}

/**
 * Turns one rollout file's lines into normalized events. One per file: it
 * remembers the thread, its model, and the tool calls in flight.
 */
export class RolloutReader {
  /** The villager this file's events belong to: the thread id, or a fixed one in "single" mode. */
  session: string | null;
  private title: string | undefined;
  private model: string | undefined;
  private prompted = false;
  private readonly calls = new Map<string, { tool: ToolKind; name: string }>();

  constructor(options: { session?: string; title?: string } = {}) {
    this.session = options.session ?? null;
    this.title = options.title;
  }

  /** Events for one line of the file. Lines that cannot be read give none. */
  line(text: string): EngineEvent[] {
    let record: Json;
    try {
      record = obj(JSON.parse(text));
    } catch {
      return [];
    }
    const payload = obj(record.payload);
    const type = str(record.type);

    if (type === "session_meta") {
      const thread = str(payload.id);
      if (!this.session && thread) this.session = thread.replace(/[^A-Za-z0-9_-]/g, "");
      if (!this.session) return [];
      return [{ kind: "session-start", session: this.session, ...(str(payload.cwd) ? { cwd: str(payload.cwd) } : {}), ...(this.title ? { title: this.title } : {}) }];
    }
    const session = this.session;
    if (!session) return [];

    if (type === "turn_context") return this.modelEvent(session, str(payload.model));
    if (type === "event_msg") return this.eventMsg(session, payload);
    if (type === "response_item") return this.responseItem(session, payload);
    return [];
  }

  private modelEvent(session: string, model: string | undefined): EngineEvent[] {
    if (!model || model === this.model) return [];
    this.model = model;
    return [{ kind: "usage", session, model }];
  }

  private eventMsg(session: string, payload: Json): EngineEvent[] {
    switch (payload.type) {
      case "task_started":
        this.prompted = false;
        return [{ kind: "turn-start", session }];
      case "user_message":
        return this.prompt(session, str(payload.message));
      case "agent_message":
        return str(payload.message) ? [{ kind: "reply", session, text: str(payload.message)! }] : [];
      case "task_complete":
        return [{ kind: "turn-end", session, ...(str(payload.last_agent_message) ? { reply: str(payload.last_agent_message) } : {}) }];
      case "turn_aborted":
        return [{ kind: "turn-end", session }];
      case "thread_settings_applied":
        return this.modelEvent(session, str(obj(payload.thread_settings).model));
      case "token_count": {
        const last = obj(obj(payload.info).last_token_usage);
        const input = typeof last.input_tokens === "number" ? last.input_tokens : undefined;
        const output = typeof last.output_tokens === "number" ? last.output_tokens : undefined;
        return input === undefined && output === undefined ? [] : [{ kind: "usage", session, ...(input !== undefined ? { contextTokens: input } : {}), ...(output !== undefined ? { outputTokens: output } : {}) }];
      }
      case "exec_approval_request":
        return [{ kind: "waiting", session, reason: "permission", tool: "shell", name: "exec_command", input: { command: short(commandText(payload.command) ?? "a command") } }];
      case "apply_patch_approval_request":
        return [{ kind: "waiting", session, reason: "permission", tool: "edit", name: "apply_patch", input: { path: Object.keys(obj(payload.changes))[0] } }];
      case "request_user_input":
        return [{ kind: "waiting", session, reason: "question" }];
      case "item_completed":
        return this.itemCompleted(session, obj(payload.item));
    }
    return [];
  }

  private prompt(session: string, text: string | undefined): EngineEvent[] {
    // Some front ends record the prompt twice (as an event and as an item); the first is enough.
    if (!text || this.prompted) return [];
    this.prompted = true;
    return [{ kind: "turn-start", session, prompt: text }];
  }

  private itemCompleted(session: string, item: Json): EngineEvent[] {
    const id = str(item.id);
    switch (item.type) {
      case "UserMessage":
        return this.prompt(session, contentText(item.content));
      case "AgentMessage": {
        const text = contentText(item.content);
        return text ? [{ kind: "reply", session, text }] : [];
      }
      case "CommandExecution": {
        // A command the code-mode script ran: shown in passing, as the kind of thing it was.
        if (!id) return [];
        const { tool, name, input } = commandKind(item);
        const call = `cmd-${id}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 120);
        const failed = item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0);
        return [
          { kind: "tool-start", session, call, tool, name, input },
          { kind: "tool-end", session, call, tool, name, ...(failed ? { error: typeof item.exit_code === "number" ? `exit ${item.exit_code}` : "failed" } : {}) },
        ];
      }
    }
    return [];
  }

  private responseItem(session: string, payload: Json): EngineEvent[] {
    const call = str(payload.call_id) ?? str(payload.id);
    switch (payload.type) {
      case "function_call":
      case "custom_tool_call":
      case "local_shell_call": {
        if (!call) return [];
        const name = str(payload.name) ?? (payload.type === "local_shell_call" ? "local_shell" : "tool");
        const args = payload.type === "custom_tool_call" ? { input: payload.input } : payload.type === "local_shell_call" ? obj(payload.action) : parseArgs(payload.arguments);
        const { tool, input } = codexTool(name, args, str(payload.namespace));
        this.calls.set(call, { tool, name });
        return [{ kind: "tool-start", session, call, tool, name, input }];
      }
      case "function_call_output":
      case "custom_tool_call_output": {
        if (!call) return [];
        const known = this.calls.get(call);
        this.calls.delete(call);
        return known ? [{ kind: "tool-end", session, call, tool: known.tool, name: known.name }] : [];
      }
      case "web_search_call": {
        const id = call ?? "search";
        const query = str(obj(payload.action).query);
        return [
          { kind: "tool-start", session, call: id, tool: "web-search", name: "web_search", input: { query } },
          { kind: "tool-end", session, call: id, tool: "web-search", name: "web_search" },
        ];
      }
    }
    return [];
  }
}

/**
 * The events to replay when a file is first seen: its session start, then
 * everything from the start of its latest turn. Older turns are history, not
 * what the session is doing now.
 */
export function catchUp(events: EngineEvent[]): EngineEvent[] {
  const start = events.find((event) => event.kind === "session-start");
  // A turn begins with a turn-start without a prompt (the prompt follows); a file may have only prompted ones.
  const starts = events.flatMap((event, index) => (event.kind === "turn-start" ? [{ index, bare: !event.prompt }] : []));
  const lastTurn = (starts.filter((entry) => entry.bare).pop() ?? starts.pop())?.index ?? events.length;
  // The model is set by a line before the turn begins; keep the latest one.
  const model = events.slice(0, lastTurn).filter((event) => event.kind === "usage" && event.model).pop();
  return [...(start ? [start] : []), ...(model ? [{ kind: "usage", session: model.session, model: model.model } as EngineEvent] : []), ...events.slice(lastTurn)];
}

/** The newest day folders under sessions/, newest first. */
function recentDays(sessions: string, count: number): string[] {
  const numeric = (dir: string): string[] => {
    try {
      return readdirSync(dir).filter((name) => /^\d+$/.test(name)).sort().reverse();
    } catch {
      return [];
    }
  };
  const days: string[] = [];
  for (const year of numeric(sessions)) {
    for (const month of numeric(join(sessions, year))) {
      for (const day of numeric(join(sessions, year, month))) {
        days.push(join(sessions, year, month, day));
        if (days.length >= count) return days;
      }
    }
  }
  return days;
}

interface Tailed {
  reader: RolloutReader;
  offset: number;
  rest: string;
}

/** Reads what has been added to a file since `from`. */
function readFrom(path: string, from: number, size: number): string {
  const fd = openSync(path, "r");
  try {
    const length = size - from;
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const got = readSync(fd, buffer, read, length - read, from + read);
      if (got === 0) break;
      read += got;
    }
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export interface WatchOptions {
  single: boolean;
  /** Files not written to for this long are not opened. */
  activeMinutes: number;
  pollMs: number;
  /** How many of the newest day folders to look in. */
  days: number;
}

export function watchOptions(environment: Pick<Environment, "options">): WatchOptions {
  const options = environment.options ?? {};
  const number = (value: unknown, fallback: number, min: number): number => (typeof value === "number" && Number.isFinite(value) && value >= min ? value : fallback);
  return { single: options.single === true, activeMinutes: number(options.activeMinutes, 120, 1), pollMs: number(options.pollMs, 2000, 250), days: number(options.days, 2, 1) };
}

/**
 * Follows the rollout files in one Codex home. `poll` is exposed for tests;
 * `start` runs it on a timer.
 */
export class RolloutWatcher {
  private readonly files = new Map<string, Tailed>();
  private readonly started = new Set<string>();
  private readonly options: WatchOptions;

  constructor(
    private readonly environment: Pick<Environment, "id" | "name" | "configDir" | "options">,
    private readonly emit: (events: EngineEvent[]) => void,
    private readonly clock: () => number = Date.now,
  ) {
    this.options = watchOptions(environment);
  }

  start(): () => void {
    const timer = setInterval(() => this.poll(), this.options.pollMs);
    setTimeout(() => this.poll(), 0);
    return () => clearInterval(timer);
  }

  poll(): void {
    const now = this.clock();
    // Oldest first, so that with several files the latest is applied last.
    for (const day of recentDays(join(this.environment.configDir, "sessions"), this.options.days).reverse()) {
      let names: string[];
      try {
        names = readdirSync(day).filter((name) => /^rollout-.*\.jsonl$/.test(name)).sort();
      } catch {
        continue;
      }
      for (const name of names) this.follow(join(day, name), now);
    }
  }

  private follow(path: string, now: number): void {
    let size: number;
    let modified: number;
    try {
      const stat = statSync(path);
      size = stat.size;
      modified = stat.mtimeMs;
    } catch {
      this.files.delete(path);
      return;
    }
    let tailed = this.files.get(path);
    const fresh = !tailed;
    if (!tailed) {
      if (now - modified > this.options.activeMinutes * 60_000) return;
      const single = this.options.single ? { session: `codex-${this.environment.id}`, title: this.environment.name } : {};
      tailed = { reader: new RolloutReader(single), offset: 0, rest: "" };
      this.files.set(path, tailed);
    }
    if (size < tailed.offset) {
      // Rewritten from the start: read it again.
      tailed.offset = 0;
      tailed.rest = "";
    }
    if (size === tailed.offset) return;
    let text: string;
    try {
      text = readFrom(path, tailed.offset, size);
    } catch {
      return;
    }
    tailed.offset = size;
    const lines = (tailed.rest + text).split("\n");
    tailed.rest = lines.pop() ?? "";
    let events = lines.filter((line) => line.trim()).flatMap((line) => tailed!.reader.line(line));
    if (fresh) events = catchUp(events);
    // In "single" mode every file starts the same villager: it arrives once, later files only fill in its folder.
    events = events.map((event) => {
      if (event.kind !== "session-start") return event;
      if (!this.started.has(event.session)) {
        this.started.add(event.session);
        return event;
      }
      return { ...event, quiet: true };
    });
    if (events.length > 0) this.emit(events);
  }
}

export const codexAdapter: EngineAdapter = {
  name: "codex",
  label: ENGINE_LABELS.codex!,
  watch: (environment, emit) => new RolloutWatcher(environment, emit).start(),
};
