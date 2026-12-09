// How the village says which engine runs a villager. Claude Code, the
// default, goes unmarked; any other engine gets a short badge, so a glance at
// the party tells who runs on what.

import type { Agent } from "./events.ts";

/** Each engine's name as people see it. The hub's adapters take their labels from here, so there is one list. */
export const ENGINE_LABELS = {
  codex: "Codex",
  events: "Events",
} as const satisfies Record<string, string>;

/** The badge for an agent's engine, or null for Claude Code. An engine without a label here shows its own name. */
export function engineBadge(agent: Pick<Agent, "engine">): string | null {
  // A saved village file can hold anything; only a string names an engine.
  const engine = typeof agent.engine === "string" ? agent.engine.trim() : "claude";
  if (!engine || engine === "claude") return null;
  // Own keys only: "constructor" is an engine name, not Object's.
  return Object.hasOwn(ENGINE_LABELS, engine) ? ENGINE_LABELS[engine as keyof typeof ENGINE_LABELS] : engine;
}

const EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);

/**
 * A model's name as shown: any provider path goes ("opencode-go/glm-5.3" and
 * "openrouter/anthropic/claude-opus-5-5" become "glm-5.3" and "opus-5-5"),
 * then Claude's "claude-" prefix.
 */
export function modelLabel(model: unknown): string | null {
  if (typeof model !== "string") return null;
  let path = model.trim();
  // "gpt-6/high" is a model and its effort, not a provider path, so the effort keeps its model.
  let effort = "";
  const tail = path.slice(path.lastIndexOf("/") + 1);
  if (path.includes("/") && EFFORTS.has(tail.toLowerCase())) {
    effort = `/${tail}`;
    path = path.slice(0, path.lastIndexOf("/"));
  }
  const name = path.slice(path.lastIndexOf("/") + 1).trim().replace(/^claude-/, "").trim();
  if (name && effort) return `${name}${effort}`;
  return name || null;
}
