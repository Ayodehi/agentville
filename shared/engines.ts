// How the village says which engine runs a villager. Claude Code, the
// default, goes unmarked; any other engine gets a short badge, so a glance at
// the party tells who runs on what.

import type { Agent } from "./events.ts";

/** Each engine's name as people see it. The hub's adapters take their labels from here, so there is one list. */
export const ENGINE_LABELS: Record<string, string> = {
  codex: "Codex",
  opencode: "OpenCode",
  events: "Events",
};

/** The badge for an agent's engine, or null for Claude Code. An engine without a label here shows its own name. */
export function engineBadge(agent: Pick<Agent, "engine">): string | null {
  const engine = agent.engine ?? "claude";
  if (engine === "claude") return null;
  return ENGINE_LABELS[engine] ?? engine;
}

/**
 * A model's name as shown: any provider path goes ("opencode-go/glm-5.3" and
 * "openrouter/anthropic/claude-opus-5-5" become "glm-5.3" and "opus-5-5"),
 * then Claude's "claude-" prefix.
 */
export function modelLabel(model: string | null | undefined): string | null {
  const name = (model ?? "").trim().replace(/^.*\//, "").replace(/^claude-/, "");
  return name || null;
}
