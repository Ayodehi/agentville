// What the hub knows of the village, kept across its own restarts.
//
// Most of what the hub knows it was told once, by a hook, and Claude Code
// will not say it again: that a villager is waiting on the user, what it left
// running in the background, what it was asked to do. Without this, a restart
// of the hub turns every such villager into one that is merely resting.
//
// Only what cannot be asked for again is kept. Who is alive comes from Claude
// Code's own registry, which is read again at start; tool calls in flight are
// not kept, since their endings may have been missed while the hub was away.
// A file that is too old to trust is ignored.

import type { Agent } from "../shared/events.ts";
import type { HubState } from "./state.ts";

/** A saved village older than this says too little about the present to be used. */
export const STATE_KEEP_MS = 10 * 60_000;
const VERSION = 1;

interface Saved {
  version: number;
  savedAt: number;
  agents: Agent[];
  hooked: string[];
  sessionEnvironment: Array<[string, string]>;
  /** Optional, so a file from before it was kept still reads. Kept for swept sessions too, so their owner survives a restart. */
  sessionEngine?: Array<[string, { engine: string; model: string | null }]>;
  engineEnvironment?: Array<[string, string]>;
  waitingSince: Array<[string, number]>;
  reviewing: string[];
  spawnedBy: Array<[string, string]>;
}

/**
 * The village as text. `keepsWords` says whether an environment keeps a
 * record: where it does not, what its villagers were asked and have said is
 * left out. Residents are the hub's own and are made afresh at each start.
 */
export function saveState(state: HubState, now: number, keepsWords: (environment: string) => boolean): string {
  const agents = [...state.agents.values()]
    .filter((agent) => agent.kind !== "resident" && agent.status !== "done")
    .map((agent) => ({ ...agent, currentAction: null, ...(keepsWords(agent.environment) ? {} : { task: null, statusLine: null }) }));
  const kept = new Set(agents.map((agent) => agent.id));
  const saved: Saved = {
    version: VERSION,
    savedAt: now,
    agents,
    hooked: [...state.hooked].filter((id) => kept.has(id)),
    sessionEnvironment: [...state.sessionEnvironment].filter(([id]) => kept.has(id)),
    sessionEngine: [...state.sessionEngine],
    engineEnvironment: [...state.sessionEngine.keys()].filter((id) => !kept.has(id) && state.sessionEnvironment.has(id)).map((id): [string, string] => [id, state.sessionEnvironment.get(id)!]),
    waitingSince: [...state.waitingSince].filter(([id]) => kept.has(id)),
    reviewing: [...state.reviewing].filter((id) => kept.has(id)),
    spawnedBy: [...state.spawnedBy].filter(([id]) => kept.has(id)),
  };
  return JSON.stringify(saved);
}

/** The same text whatever the moment it was written, to tell whether anything has changed. */
export const withoutTime = (text: string): string => text.replace(/"savedAt":\d+/, '"savedAt":0');

const isAgent = (value: unknown): value is Agent => {
  const agent = value as Partial<Agent> | null;
  return !!agent && typeof agent === "object" && typeof agent.id === "string" && typeof agent.sessionId === "string" && (agent.kind === "main" || agent.kind === "subagent") && typeof agent.environment === "string" && typeof agent.status === "string";
};

/**
 * Put a saved village back into a hub that has just started. Returns the
 * agents restored: none if the text is unreadable, from another version, or
 * too old. Agents the hub already knows are left as they are.
 */
export function restoreState(state: HubState, text: string, now: number, knownEnvironment: (environment: string) => boolean): Agent[] {
  let saved: Saved;
  try {
    saved = JSON.parse(text) as Saved;
  } catch {
    return [];
  }
  if (!saved || saved.version !== VERSION || typeof saved.savedAt !== "number" || now - saved.savedAt > STATE_KEEP_MS || saved.savedAt > now + 60_000 || !Array.isArray(saved.agents)) return [];
  const restored: Agent[] = [];
  for (const agent of saved.agents) {
    if (!isAgent(agent) || state.agents.has(agent.id) || !knownEnvironment(agent.environment)) continue;
    // A helper whose session did not come back with it has nobody to belong to.
    if (agent.kind === "subagent" && !saved.agents.some((other) => other.id === agent.sessionId)) continue;
    state.agents.set(agent.id, { ...agent, currentAction: null });
    restored.push(agent);
    // Another engine's session stays its own after a restart, so another's model is still not taken.
    if (agent.kind === "main" && typeof agent.engine === "string" && agent.engine && agent.engine !== "claude") state.sessionEngine.set(agent.id, { engine: agent.engine, model: typeof agent.model === "string" ? agent.model : null });
  }
  const back = new Set(restored.map((agent) => agent.id));
  const pairs = <T>(list: unknown): Array<[string, T]> => (Array.isArray(list) ? (list as Array<[string, T]>).filter((pair) => Array.isArray(pair) && back.has(pair[0])) : []);
  const ids = (list: unknown): string[] => (Array.isArray(list) ? (list as string[]).filter((id) => back.has(id)) : []);
  for (const id of ids(saved.hooked)) state.hooked.add(id);
  for (const id of ids(saved.reviewing)) state.reviewing.add(id);
  for (const [id, environment] of pairs<string>(saved.sessionEnvironment)) state.sessionEnvironment.set(id, environment);
  // Sessions that were swept have no villager to restore, but another engine's still owns the id.
  if (Array.isArray(saved.sessionEngine)) {
    for (const pair of saved.sessionEngine) {
      if (!Array.isArray(pair) || typeof pair[0] !== "string" || back.has(pair[0]) || state.sessionEngine.has(pair[0])) continue;
      const entry = pair[1] as { engine?: unknown; model?: unknown } | null;
      if (!entry || typeof entry.engine !== "string" || !entry.engine || entry.engine === "claude") continue;
      state.sessionEngine.set(pair[0], { engine: entry.engine, model: typeof entry.model === "string" ? entry.model : null });
    }
  }
  if (Array.isArray(saved.engineEnvironment)) {
    for (const pair of saved.engineEnvironment) {
      if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string" && state.sessionEngine.has(pair[0]) && !state.sessionEnvironment.has(pair[0]) && knownEnvironment(pair[1])) state.sessionEnvironment.set(pair[0], pair[1]);
    }
  }
  for (const [id, since] of pairs<number>(saved.waitingSince)) state.waitingSince.set(id, since);
  for (const [id, toolUseId] of pairs<string>(saved.spawnedBy)) state.spawnedBy.set(id, toolUseId);
  return restored;
}
