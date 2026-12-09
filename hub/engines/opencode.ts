// OpenCode sessions as villagers, from the events OpenCode publishes.
//
// OpenCode (2.x) puts everything a session does on one event bus: a session
// was created, a turn started, a tool was called and settled, a permission was
// asked. The same events reach a plugin (ctx.event.subscribe) and the server's
// SSE stream (GET /api/event). This adapter reads them from a plugin, which
// sits in integrations/opencode/ and POSTs them to /engines/<environment id>:
// a plugin goes wherever OpenCode goes (the TUI, `opencode serve`, an app that
// bundles OpenCode) without the hub having to find a server's port or hold
// its password, and it starts and stops with OpenCode. The translator below
// takes the events as OpenCode wrote them, so the SSE stream could feed it
// too.
//
// Watch-only. Permissions and questions are shown as waiting, and answered
// wherever OpenCode is being driven from, never here.
//
// agentville.local.json:
//   { "id": "opencode", "name": "OpenCode", "engine": "opencode", "home": "~/.config/opencode",
//     "options": { "single": false } }
// "single": true shows every session as one villager, named after the
// environment: for a front end that starts a new session per message.

import type { Environment } from "../environments.ts";
import type { EngineAdapter } from "./registry.ts";
import type { EngineEvent, ToolInput, ToolKind } from "./types.ts";

type Json = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const short = (text: string, max = 300): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const plain = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128);

/** An OpenCode tool call as a kind of work, and what the village can say about it. */
export function opencodeTool(name: string, input: Json): { tool: ToolKind; input: ToolInput } {
  switch (name) {
    case "shell":
    case "bash":
      return { tool: "shell", input: { command: short(str(input.command) ?? "a command"), ...(str(input.description) ? { description: short(str(input.description)!, 120) } : {}) } };
    case "read":
      return { tool: "read", input: { path: str(input.path) ?? str(input.filePath) } };
    case "edit":
      return { tool: "edit", input: { path: str(input.path) ?? str(input.filePath) } };
    case "write":
      return { tool: "write", input: { path: str(input.path) ?? str(input.filePath) } };
    case "patch":
    case "apply_patch":
      return { tool: "edit", input: { path: patchPath(str(input.patchText) ?? str(input.patch) ?? "") } };
    case "grep":
      return { tool: "search", input: { pattern: str(input.pattern) } };
    case "glob":
    case "list":
      return { tool: "find", input: { pattern: str(input.pattern) ?? str(input.path) } };
    case "websearch":
      return { tool: "web-search", input: { query: str(input.query) } };
    case "webfetch":
      return { tool: "web-fetch", input: { url: str(input.url) } };
    case "subagent":
    case "task":
      return { tool: "spawn", input: { description: str(input.description) ? short(str(input.description)!, 80) : undefined } };
    case "todowrite":
      return { tool: "plan", input: {} };
    case "question":
      return { tool: "question", input: {} };
  }
  return { tool: "other", input: {} };
}

/** The first file a patch body touches. */
export function patchPath(patch: string): string | undefined {
  return /^\*\*\* (?:Update|Add|Delete) File: (.+)$/m.exec(patch)?.[1]?.trim();
}

/** A permission's first resource, said in the words of the tool it is for. */
function permissionInput(tool: ToolKind, resource: string | undefined): ToolInput {
  if (!resource) return {};
  switch (tool) {
    case "shell":
      return { command: short(resource) };
    case "web-fetch":
      return { url: resource };
    case "search":
    case "find":
      return { pattern: resource };
    default:
      return { path: resource };
  }
}

/** The model's name as the village shows it: "glm-5.3", not "opencode-go/glm-5.3". */
function modelName(ref: unknown): string | undefined {
  return str(obj(ref).id);
}

/** The event types the translator reads. The plugin subscribes to these only. */
export const OPENCODE_EVENT_TYPES = [
  "session.created",
  "session.deleted",
  "session.archived",
  "session.model.selected",
  "session.inbox.enqueued",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.status",
  "session.step.started",
  "session.step.ended",
  "session.text.ended",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "permission.asked",
  "permission.replied",
  "form.created",
  "form.replied",
  "form.cancelled",
] as const;

/**
 * Turns OpenCode's events into normalized ones. One per environment: it
 * remembers which sessions are helpers of which, which are mid-turn, the tool
 * names learned before a call, and what is waiting on the user.
 */
export class OpenCodeTranslator {
  /** Child session -> the top-level session it works for (ids as made plain). Kept until the child is deleted, so a late or resumed child is still known as one. */
  private readonly parents = new Map<string, string>();
  /** Children that have been announced and not yet stopped. */
  private readonly live = new Set<string>();
  private readonly busy = new Set<string>();
  /** Sessions that showed work since their last turn end: a turn-end is owed even if the start was missed. */
  private readonly working = new Set<string>();
  /** A message that arrived mid-turn, to be the next turn's prompt. */
  private readonly queued = new Map<string, string>();
  private readonly started = new Set<string>();
  private readonly toolNames = new Map<string, { name: string; session: string }>();
  private readonly calls = new Map<string, { tool: ToolKind; name: string; session: string }>();
  /** Permission or form id -> the session it holds up. */
  private readonly waiting = new Map<string, string>();

  constructor(private readonly options: { single?: { session: string; title: string } } = {}) {}

  /** Where an OpenCode session's events go: its villager, and the helper within it if it is a child. */
  private place(sessionID: string): { session: string; agent?: string } {
    const own = plain(sessionID);
    const parent = this.parents.get(own);
    const top = this.options.single?.session ?? (parent ?? own);
    return parent ? { session: top, agent: own } : { session: top };
  }

  translate(posted: unknown): EngineEvent[] {
    const event = obj(posted);
    const type = str(event.type);
    const data = obj(event.data);
    if (!type) return [];

    if (type === "form.created") return this.formCreated(obj(data.form));
    if (type === "form.replied" || type === "form.cancelled" || type === "permission.replied") return this.answered(str(data.id) ?? str(data.requestID));

    const sessionID = str(data.sessionID);
    if (!sessionID || !plain(sessionID)) return [];
    const own = plain(sessionID);

    if (type === "session.created") return this.created(own, data, obj(event.location));
    const where = this.place(own);
    const child = where.agent !== undefined;
    if (child && !this.live.has(own)) return this.lateChild(type, own, data, where);
    const events = this.sessionEvent(type, own, data, where, child);
    if (!child && events.some((event) => event.kind === "tool-start" || event.kind === "tool-end" || event.kind === "reply" || event.kind === "waiting")) this.working.add(own);
    // OpenCode loads plugins when a folder's first turn starts, after the
    // session.created of the sessions made before it: a session first heard
    // from mid-way still arrives, in the folder its events name.
    if (events.length === 0 || child || this.started.has(where.session) || type === "session.deleted" || type === "session.archived") return events;
    this.started.add(where.session);
    const cwd = str(obj(event.location).directory);
    const title = this.options.single?.title;
    return [{ kind: "session-start", session: where.session, ...(cwd ? { cwd } : {}), ...(title ? { title } : {}) }, ...events];
  }

  private sessionEvent(type: string, own: string, data: Json, where: { session: string; agent?: string }, child: boolean): EngineEvent[] {
    switch (type) {
      case "session.deleted":
      case "session.archived":
        if (child) {
          const stop = this.childDone(own, where);
          this.parents.delete(own);
          return stop;
        }
        if (this.options.single) return [];
        this.forget(own);
        return [{ kind: "session-end", ...where, reason: type === "session.deleted" ? "deleted" : "archived" }];
      case "session.model.selected":
      case "session.step.started": {
        const model = modelName(data.model);
        return model && !child ? [{ kind: "usage", ...where, model }] : [];
      }
      case "session.inbox.enqueued": {
        const item = obj(data.item);
        if (item.type !== "user" || child) return [];
        const text = str(obj(item.payload).text);
        if (this.busy.has(own)) {
          // A steering message belongs to the turn in progress; a queued one starts the next.
          if (text && item.delivery !== "steer") this.queued.set(own, text);
          return [];
        }
        this.busy.add(own);
        return [{ kind: "turn-start", ...where, ...(text ? { prompt: text } : {}) }];
      }
      case "session.execution.started":
        return this.turnStart(own, where, child);
      case "session.status": {
        const status = str(obj(data.status).type);
        if (status === "busy") return this.turnStart(own, where, child);
        if (status === "idle") return this.turnEnd(own, where, child);
        return [];
      }
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted":
        return this.turnEnd(own, where, child);
      case "session.step.ended": {
        const tokens = obj(data.tokens);
        const cache = obj(tokens.cache);
        const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
        if (typeof tokens.input !== "number" && typeof tokens.output !== "number") return [];
        return [{ kind: "usage", ...where, contextTokens: number(tokens.input) + number(cache.read) + number(cache.write), outputTokens: number(tokens.output) + number(tokens.reasoning) }];
      }
      case "session.text.ended": {
        const text = str(data.text);
        return text ? [{ kind: "reply", ...where, text }] : [];
      }
      case "session.tool.input.started": {
        const id = str(data.id);
        const name = str(data.name);
        if (id && name) this.toolNames.set(id, { name, session: own });
        return [];
      }
      case "session.tool.called": {
        const id = str(data.id);
        if (!id) return [];
        const name = this.toolNames.get(id)?.name ?? str(data.name) ?? "tool";
        this.toolNames.delete(id);
        const { tool, input } = opencodeTool(name, obj(data.input));
        const call = plain(id).slice(0, 120) || "call";
        this.calls.set(call, { tool, name, session: own });
        return [{ kind: "tool-start", ...where, call, tool, name, input }];
      }
      case "session.tool.success":
      case "session.tool.failed": {
        const id = str(data.id);
        const call = id ? plain(id).slice(0, 120) : undefined;
        const known = call ? this.calls.get(call) : undefined;
        if (!call || !known) return [];
        this.calls.delete(call);
        const error = type === "session.tool.failed" ? (str(obj(data.error).message) ?? "failed") : undefined;
        return [{ kind: "tool-end", ...where, call, tool: known.tool, name: known.name, ...(error !== undefined ? { error: short(error, 200) } : {}) }];
      }
      case "permission.asked": {
        const id = str(data.id);
        if (id) this.waiting.set(id, own);
        const action = str(data.action) ?? "a tool";
        const { tool } = opencodeTool(action, {});
        const resources = Array.isArray(data.resources) ? data.resources.filter((item): item is string => typeof item === "string") : [];
        return [{ kind: "waiting", ...where, reason: "permission", tool, name: action, input: permissionInput(tool, resources[0]), ...(str(data.message) ? { message: short(str(data.message)!, 200) } : {}) }];
      }
    }
    return [];
  }

  private created(own: string, data: Json, location: Json): EngineEvent[] {
    const parentID = str(data.parentID);
    const model = modelName(data.model);
    if (parentID && plain(parentID)) {
      // A helper: OpenCode runs subagents as child sessions.
      // A helper's helper still belongs to the top-level session.
      const parentTop = this.parents.get(plain(parentID)) ?? plain(parentID);
      this.parents.set(own, parentTop);
      this.live.add(own);
      const top = this.options.single?.session ?? parentTop;
      // A parent never announced (the plugin loaded after it was made) arrives first.
      const arrival: EngineEvent[] = [];
      if (!this.started.has(top)) {
        this.started.add(top);
        const cwd = str(location.directory) ?? str(obj(data.location).directory);
        const title = this.options.single?.title;
        arrival.push({ kind: "session-start", session: top, ...(cwd ? { cwd } : {}), ...(title ? { title } : {}) });
      }
      return [...arrival, { kind: "subagent-start", session: top, agent: own, ...(str(data.agent) ? { type: str(data.agent) } : {}), ...(str(data.title) ? { description: short(str(data.title)!, 80) } : {}), ...(model ? { model } : {}) }];
    }
    const session = this.options.single?.session ?? own;
    if (this.started.has(session)) return model ? [{ kind: "usage", session, model }] : [];
    this.started.add(session);
    const cwd = str(location.directory) ?? str(obj(data.location).directory);
    const title = this.options.single?.title ?? str(data.title);
    return [{ kind: "session-start", session, ...(cwd ? { cwd } : {}), ...(title ? { title } : {}), ...(model ? { model } : {}) }];
  }

  private turnStart(own: string, where: { session: string; agent?: string }, child: boolean): EngineEvent[] {
    if (child || this.busy.has(own)) return [];
    this.busy.add(own);
    const prompt = this.queued.get(own);
    this.queued.delete(own);
    return [{ kind: "turn-start", ...where, ...(prompt ? { prompt } : {}) }];
  }

  private turnEnd(own: string, where: { session: string; agent?: string }, child: boolean): EngineEvent[] {
    if (child) return this.childDone(own, where);
    const owed = this.busy.delete(own) || this.working.delete(own);
    this.working.delete(own);
    this.prune(own);
    return owed ? [{ kind: "turn-end", ...where }] : [];
  }

  /** A helper finished (or went away): it leaves, once. */
  private childDone(own: string, where: { session: string; agent?: string }): EngineEvent[] {
    if (!this.live.delete(own)) return [];
    this.prune(own);
    return [{ kind: "subagent-stop", session: where.session, agent: own }];
  }

  /** A child that already stopped: only a new run, or its deletion, is of interest. */
  private lateChild(type: string, own: string, data: Json, where: { session: string; agent?: string }): EngineEvent[] {
    if (type === "session.deleted" || type === "session.archived") {
      this.parents.delete(own);
      return [];
    }
    const running = type === "session.execution.started" || (type === "session.status" && obj(data.status).type === "busy");
    return running && this.live.add(own) ? [{ kind: "subagent-start", session: where.session, agent: own }] : [];
  }

  /** What a session left behind: tool names, open calls and waits that never settled. */
  private prune(own: string): void {
    for (const [id, entry] of this.toolNames) if (entry.session === own) this.toolNames.delete(id);
    for (const [id, entry] of this.calls) if (entry.session === own) this.calls.delete(id);
    for (const [id, session] of this.waiting) if (session === own) this.waiting.delete(id);
  }

  private formCreated(form: Json): EngineEvent[] {
    const sessionID = str(form.sessionID);
    if (!sessionID || !plain(sessionID)) return [];
    const own = plain(sessionID);
    const id = str(form.id);
    if (id) this.waiting.set(id, own);
    const title = str(form.title);
    return [{ kind: "waiting", ...this.place(own), reason: "question", ...(title ? { message: short(title, 200) } : {}) }];
  }

  private answered(id: string | undefined): EngineEvent[] {
    const own = id ? this.waiting.get(id) : undefined;
    if (!id || !own) return [];
    this.waiting.delete(id);
    return [{ kind: "resumed", ...this.place(own) }];
  }

  private forget(own: string): void {
    this.busy.delete(own);
    this.working.delete(own);
    this.queued.delete(own);
    this.started.delete(own);
    this.prune(own);
    for (const [child, parent] of this.parents) {
      if (parent !== own) continue;
      this.parents.delete(child);
      this.live.delete(child);
      this.prune(child);
    }
  }
}

export function translatorFor(environment: Pick<Environment, "id" | "name" | "options">): (posted: unknown) => EngineEvent[] {
  const single = environment.options?.single === true ? { session: `opencode-${environment.id}`, title: environment.name } : undefined;
  const translator = new OpenCodeTranslator({ single });
  return (posted) => translator.translate(posted);
}

export const opencodeAdapter: EngineAdapter = {
  name: "opencode",
  label: "OpenCode",
  translator: translatorFor,
};
