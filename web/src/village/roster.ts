// Which character stands for which agent. No Phaser here, so it can be tested.

import type { CharacterInfo } from "../../../shared/characters.ts";
import type { Agent } from "../../../shared/events.ts";

/** The Mayor always looks the same, and nobody else looks like the Mayor. */
export const MAYOR_CHARACTER = "sage";
/** So does the Messenger. */
export const MESSENGER_CHARACTER = "courier";
/** And the Tinkerer. */
export const TINKER_CHARACTER = "tinker";
/**
 * The Lorekeeper has no portrait of his own yet, so he borrows the scribe's.
 * It is not reserved: a scholar among the villagers may look like him.
 */
export const LOREKEEPER_CHARACTER = "scribe";
const RESERVED = new Set([MAYOR_CHARACTER, MESSENGER_CHARACTER, TINKER_CHARACTER]);
const RESIDENT_CHARACTER = { mayor: MAYOR_CHARACTER, messenger: MESSENGER_CHARACTER, tinker: TINKER_CHARACTER, lorekeeper: LOREKEEPER_CHARACTER };

/** Which permanent resident an agent is, if it is one. */
export function residentRole(agent: Pick<Agent, "kind" | "agentType">): "mayor" | "messenger" | "tinker" | "lorekeeper" | null {
  if (agent.kind !== "resident") return null;
  return agent.agentType === "messenger" ? "messenger" : agent.agentType === "tinker" ? "tinker" : agent.agentType === "lorekeeper" ? "lorekeeper" : "mayor";
}

/** Characters who work magic. They, and the Mayor, travel by portal rather than on foot. */
export const MAGICIANS = new Set(["pyromancer", "astronomer"]);

export function teleports(agent: Pick<Agent, "kind" | "agentType">, character: Pick<CharacterInfo, "id"> | null): boolean {
  // The Messenger goes on foot, at a run.
  return residentRole(agent) === "mayor" || (character !== null && MAGICIANS.has(character.id));
}

export function poolFor(agent: Pick<Agent, "kind" | "agentType">): string {
  if (agent.kind === "main") return "hero";
  switch (agent.agentType) {
    case "Explore":
      return "scout";
    case "Plan":
    case "claude-code-guide":
      return "scholar";
    case "workflow-subagent":
      return "construct";
    default:
      return "journeyman";
  }
}

/** FNV-1a: a small, stable hash, so an agent gets the same character every time. */
export function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * The character for an agent: chosen from its pool by hashing its ID. If that
 * one is already on screen, the next free one in the pool is used, so live
 * agents look different from each other for as long as the pool lasts.
 */
export function pickCharacter(
  agent: Pick<Agent, "id" | "kind" | "agentType">,
  all: CharacterInfo[],
  inUse: ReadonlySet<string>,
): CharacterInfo | null {
  let characters = all;
  if (characters.length === 0) return null;
  const role = residentRole(agent);
  if (role) return characters.find((c) => c.id === RESIDENT_CHARACTER[role]) ?? characters[0]!;
  const pool = poolFor(agent);
  const others = characters.filter((c) => !RESERVED.has(c.id));
  if (others.length > 0) characters = others;
  let candidates = characters.filter((c) => c.pool === pool);
  // A pool with no art yet borrows from the others, keeping heroes for main agents where possible.
  if (candidates.length === 0) candidates = characters.filter((c) => (c.pool === "hero") === (pool === "hero"));
  if (candidates.length === 0) candidates = characters;

  const start = hashId(agent.id) % candidates.length;
  for (let step = 0; step < candidates.length; step++) {
    const candidate = candidates[(start + step) % candidates.length]!;
    if (!inUse.has(candidate.id)) return candidate;
  }
  return candidates[start]!;
}
