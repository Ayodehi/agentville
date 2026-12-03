// How the village says which engine runs a villager. Claude Code, the
// default, goes unmarked; any other engine gets a short badge, so a glance at
// the party tells who runs on what.

import type { Agent } from "./events.ts";

const LABELS: Record<string, string> = {
  codex: "Codex",
  opencode: "OpenCode",
  events: "Events",
};

/** The badge for an agent's engine, or null for Claude Code. An engine without a label here shows its own name. */
export function engineBadge(agent: Pick<Agent, "engine">): string | null {
  const engine = agent.engine ?? "claude";
  if (engine === "claude") return null;
  return LABELS[engine] ?? engine;
}

/** A model's name as shown: "glm-5.3" or "gpt-6.1-sol" as they are, Claude's without its "claude-" prefix. */
export function modelLabel(model: string | null | undefined): string | null {
  if (!model) return null;
  return model.replace(/^claude-/, "").replace(/^[^/]+\//, "");
}
