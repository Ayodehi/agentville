// Applies normalized engine events to the hub's state. Pure apart from the
// state it is handed, like state.ts, so adapters can be tested by replaying
// fixtures through it.

import { applyEvent, resume, subagentKey, type HubState, type HookEvent } from "../state.ts";
import type { AgentDetails, StateMessage } from "../../shared/events.ts";
import { clip } from "../../shared/describe.ts";
import { toHookEvent } from "./lower.ts";
import type { EngineContext, EngineEvent } from "./types.ts";

/** Session and agent ids become villager ids and parts of URLs, so they must be plain names. */
const PLAIN = /^[A-Za-z0-9_-]{1,128}$/;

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

function validFields(event: EngineEvent): boolean {
  const fields = event as unknown as Record<string, unknown>;
  for (const key of ["cwd", "title", "reason", "prompt", "reply", "text", "call", "tool", "name", "error", "message", "type", "description"]) {
    if (fields[key] !== undefined && typeof fields[key] !== "string") return false;
  }
  if (fields.input !== undefined) {
    if (!fields.input || typeof fields.input !== "object" || Array.isArray(fields.input)) return false;
    for (const value of Object.values(fields.input)) if (value !== undefined && typeof value !== "string") return false;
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
export function applyEngineEvent(state: HubState, ledger: EngineLedger, context: EngineContext, raw: EngineEvent, now: number, seen?: (hook: HookEvent, now: number) => void): StateMessage[] {
  if (!raw || !validFields(raw)) return [];
  const cleaned = typeof raw.model === "string" ? raw.model.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim() : "";
  const points = Array.from(cleaned);
  const model = (points.length > 80 ? `…${points.slice(-79).join("")}` : cleaned) || null;
  const event = { ...raw, model: model ?? undefined };
  if (typeof event.session !== "string" || !PLAIN.test(event.session)) return [];
  if (event.agent !== undefined && !(typeof event.agent === "string" && PLAIN.test(event.agent))) return [];
  const id = event.agent ? subagentKey(event.session, event.agent) : event.session;

  // Facts without a villager would have no quiet-session sweep to remove them.
  if (["reply", "usage", "resumed", "subagent-stop"].includes(event.kind) && !state.agents.has(id)) {
    // A model change for a session already seen is kept, since the adapter will not repeat it when the villager returns.
    const seen = state.sessionEngine.get(event.session);
    if (event.kind === "usage" && model && !event.agent && seen) seen.model = model;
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
      if (event.prompt) facts.lastPrompt = clip(event.prompt, 2000);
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
      if (typeof event.outputTokens === "number") facts.outputTokens += event.outputTokens;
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
    if (event.kind === "subagent-start") factsFor(ledger, id, context.engine).model ??= known.model;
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
