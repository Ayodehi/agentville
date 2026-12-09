// Applies normalized engine events to the hub's state. Pure apart from the
// state it is handed, like state.ts, so adapters can be tested by replaying
// fixtures through it.

import { applyEvent, promptTask, resume, subagentKey, type HubState, type HookEvent } from "../state.ts";
import type { AgentDetails, StateMessage } from "../../shared/events.ts";
import { clip } from "../../shared/describe.ts";
import { toHookEvent } from "./lower.ts";
import type { EngineContext, EngineEvent } from "./types.ts";

/** Session and agent ids become villager ids and parts of URLs, so they must be plain names. */
const PLAIN = /^[A-Za-z0-9_-]{1,128}$/;

/** The longest posted model that is read. A longer one is ignored, which keeps the cleaning work bounded without cutting meaningful text. */
const MODEL_WINDOW = 4096;

/** Most helpers per session whose facts are held before their villager exists. */
const MAX_ORPHANS = 64;

/** What the status window shows for a villager from another engine. Claude Code's come from its transcript instead. */
export interface EngineFacts {
  engine: string;
  model: string | null;
  lastMessage: string | null;
  lastMessageAt: number | null;
  lastPrompt: string | null;
  contextTokens: number | null;
  outputTokens: number;
}

/** Facts per villager id (a session id, or session:agent for a helper). */
export type EngineLedger = Map<string, EngineFacts>;

export function createLedger(): EngineLedger {
  return new Map();
}

function orphanCount(ledger: EngineLedger, session: string): number {
  let count = 0;
  for (const key of ledger.keys()) if (key.startsWith(`${session}:`)) count += 1;
  return count;
}

function factsFor(ledger: EngineLedger, id: string, engine: string): EngineFacts {
  let facts = ledger.get(id);
  if (!facts) {
    facts = { engine, model: null, lastMessage: null, lastMessageAt: null, lastPrompt: null, contextTokens: null, outputTokens: 0 };
    ledger.set(id, facts);
  }
  return facts;
}

/** The status window's facts for a villager from another engine, or null for one the ledger does not know. */
export function engineDetails(ledger: EngineLedger, id: string): AgentDetails | null {
  const facts = ledger.get(id);
  if (!facts) return null;
  return { model: facts.model, contextTokens: facts.contextTokens, outputTokens: facts.outputTokens, lastMessage: facts.lastMessage, lastMessageAt: facts.lastMessageAt, lastPrompt: facts.lastPrompt };
}

const OPTIONAL_STRINGS = ["cwd", "title", "reason", "prompt", "reply", "text", "call", "tool", "name", "error", "message", "type", "description"];

/** A null optional string means the same as an absent one, so it is dropped rather than refusing the event. */
function withoutNulls(event: EngineEvent): EngineEvent {
  const fields = event as unknown as Record<string, unknown>;
  if (!OPTIONAL_STRINGS.some((key) => fields[key] === null)) return event;
  const copy = { ...fields };
  for (const key of OPTIONAL_STRINGS) if (copy[key] === null) delete copy[key];
  return copy as unknown as EngineEvent;
}

function validFields(event: EngineEvent): boolean {
  const fields = event as unknown as Record<string, unknown>;
  for (const key of OPTIONAL_STRINGS) {
    if (fields[key] !== undefined && typeof fields[key] !== "string") return false;
  }
  if (fields.input !== undefined) {
    if (!fields.input || typeof fields.input !== "object" || Array.isArray(fields.input)) return false;
    for (const value of Object.values(fields.input)) if (value !== undefined && typeof value !== "string") return false;
  }
  // Only a usage event carries tokens that are used; null means none.
  if (fields.kind === "usage") {
    for (const key of ["contextTokens", "outputTokens"] as const) {
      const value = fields[key];
      if (value !== undefined && value !== null && !(Number.isSafeInteger(value) && (value as number) >= 0)) return false;
    }
  }
  switch (event.kind) {
    case "reply": return typeof event.text === "string";
    case "tool-start":
    case "tool-end": return typeof event.call === "string" && typeof event.tool === "string" && typeof event.name === "string";
    case "subagent-start":
    case "subagent-stop": return typeof event.agent === "string";
    case "waiting": return event.reason === "permission" || event.reason === "question";
    case "session-start":
    case "session-end":
    case "turn-start":
    case "turn-end":
    case "resumed":
    case "usage": return true;
    default: return false;
  }
}

/** Apply one normalized event. Returns what changed, to be broadcast. */
/** `seen` is handed each hook-shaped event after it has been applied, for whoever counts them. */
export function applyEngineEvent(state: HubState, ledger: EngineLedger, context: EngineContext, posted: EngineEvent, now: number, seen?: (hook: HookEvent, now: number) => void): StateMessage[] {
  if (!posted || typeof posted !== "object") return [];
  const raw = withoutNulls(posted);
  if (!validFields(raw)) return [];
  if (typeof raw.session !== "string" || !PLAIN.test(raw.session)) return [];
  if (raw.agent !== undefined && !(typeof raw.agent === "string" && PLAIN.test(raw.agent))) return [];
  // Tabs and line breaks become spaces before the other control and format characters go, so words stay apart.
  const text = typeof raw.model === "string" && raw.model.length <= MODEL_WINDOW ? raw.model : "";
  const cleaned = text.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim();
  // Two UTF-16 units per code point at most, so only the last 160 units can matter to the last 79 points.
  const points = Array.from(cleaned.length > 160 ? cleaned.slice(-160) : cleaned);
  let model = (cleaned.length > 160 || points.length > 80 ? `…${points.slice(-79).join("")}` : cleaned) || null;
  // A session belongs to the engine and village that first posted it; another's model is not taken.
  const owner = state.sessionEngine.get(raw.session);
  // A session with a village but no engine entry is Claude Code's, which never posts here.
  const claimed = state.sessionEnvironment.has(raw.session) || state.agents.has(raw.session);
  // Nothing a post says about it is taken, or the next post would find an owner entry made by this one.
  if (!owner && claimed) return [];
  const mine = !owner || (owner.engine === context.engine && state.sessionEnvironment.get(raw.session) === context.environment);
  if (!mine) model = null;
  const event = { ...raw, model: model ?? undefined };
  const id = event.agent ? subagentKey(event.session, event.agent) : event.session;

  // Facts without a villager would have no quiet-session sweep to remove them.
  if (["reply", "usage", "resumed", "subagent-stop"].includes(event.kind) && !state.agents.has(id)) {
    // A model change for a session already seen is kept, since the adapter will not repeat it when the villager returns.
    if (event.kind === "usage" && model && !event.agent && owner && mine) owner.model = model;
    // A helper can report before its start event arrives. Its facts wait in the ledger, which is cleared with its session.
    if (event.agent && (event.kind === "usage" || event.kind === "reply") && mine && owner && state.agents.has(event.session) && orphanCount(ledger, event.session) < MAX_ORPHANS) {
      const facts = factsFor(ledger, id, context.engine);
      if (event.kind === "reply") {
        facts.lastMessage = clip(event.text, 4000);
        facts.lastMessageAt = now;
      } else {
        if (typeof event.contextTokens === "number") facts.contextTokens = event.contextTokens;
        if (typeof event.outputTokens === "number") facts.outputTokens = Math.min(facts.outputTokens + event.outputTokens, Number.MAX_SAFE_INTEGER);
      }
    }
    return [];
  }

  // The village and engine a session belongs to are fixed by the first event seen from it.
  if (!state.sessionEnvironment.has(event.session)) state.sessionEnvironment.set(event.session, context.environment);
  const known = state.sessionEngine.get(event.session) ?? { engine: context.engine, model: null };
  if (model && !event.agent) known.model = model;
  state.sessionEngine.set(event.session, known);

  const facts = factsFor(ledger, id, context.engine);
  if (model) facts.model = model;
  else facts.model ??= known.model;

  const out: StateMessage[] = [];
  // A model can change mid-session; the villager shows the latest.
  const agent = state.agents.get(id);
  const modelChanged = !!agent && !!model && agent.model !== model;
  if (agent && model) agent.model = model;

  switch (event.kind) {
    case "turn-start":
      // The status window and the stop judge want the ask, not the context an app put in front of it.
      // Slash commands, system turns and bare context are not the ask: the last real one stays.
      // An ask that itself starts with "<" or "/" is treated the same way, so the previous ask stays (as for Claude Code).
      if (typeof event.prompt === "string") {
        const task = promptTask(event.prompt);
        if (task) facts.lastPrompt = clip(task, 2000);
      }
      break;
    case "turn-end":
      if (event.reply) {
        facts.lastMessage = clip(event.reply, 4000);
        facts.lastMessageAt = now;
      }
      break;
    case "reply":
      facts.lastMessage = clip(event.text, 4000);
      facts.lastMessageAt = now;
      break;
    case "usage":
      if (typeof event.contextTokens === "number") facts.contextTokens = event.contextTokens;
      if (typeof event.outputTokens === "number") facts.outputTokens = Math.min(facts.outputTokens + event.outputTokens, Number.MAX_SAFE_INTEGER);
      break;
    case "resumed":
      out.push(...resume(state, id, now));
      break;
  }

  const hook = toHookEvent(event);
  if (hook) {
    const meta = event.kind === "subagent-start" ? { ...(event.description ? { description: event.description } : {}), ...(event.type ? { agentType: event.type } : {}) } : undefined;
    out.push(...applyEvent(state, hook, now, meta));
    seen?.(hook, now);
    if (event.kind === "session-end") for (const key of [...ledger.keys()]) if (key === event.session || key.startsWith(`${event.session}:`)) ledger.delete(key);
  } else if (modelChanged && agent && !out.some((message) => message.type === "agent-upsert" && message.agent.id === id)) {
    out.push({ type: "agent-upsert", agent: { ...agent } });
  }
  return out;
}

/**
 * Sessions from other engines are not in Claude Code's registry, so the hub
 * cannot see them exit. One that has said nothing for `quietMs` (per
 * environment; 0 keeps it for ever) is taken to have left.
 */
export function sweepEngineSessions(state: HubState, ledger: EngineLedger, now: number, quietMs: (environment: string) => number): StateMessage[] {
  const out: StateMessage[] = [];
  for (const agent of [...state.agents.values()]) {
    if (agent.kind !== "main" || (agent.engine ?? "claude") === "claude") continue;
    const limit = quietMs(agent.environment);
    // One that stopped mid-turn (its process was killed, say) is given longer before it is taken to have gone.
    if (limit <= 0 || now - agent.lastEventAt < (agent.status === "idle" ? limit : limit * 4)) continue;
    out.push(...applyEngineEvent(state, ledger, { engine: agent.engine!, environment: agent.environment }, { kind: "session-end", session: agent.sessionId, reason: "quiet" }, now));
  }
  return out;
}
