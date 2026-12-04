// Where each kind of work is done. The page walks villagers there; the hub
// counts the work done at each place for the Chronicle. No Phaser, no Node.

import type { Activity } from "./activity.ts";
import { isSpawnTool } from "./describe.ts";

/** The buildings work happens at. (The tavern and the rest are for resting.) */
export const PLACES = ["library", "forge", "workshop", "tower", "guild", "council", "assay", "proving", "harbour", "mine"] as const;
export type Place = (typeof PLACES)[number];

export const PLACE_NAME: Record<Place, string> = {
  library: "Library",
  forge: "Forge",
  workshop: "Workshop",
  tower: "Tower",
  guild: "Guild",
  council: "Council hall",
  assay: "Assay office",
  proving: "Proving grounds",
  harbour: "Harbour",
  mine: "Mine",
};

/** What is done there, for the Chronicle. */
export const PLACE_WORK: Record<Place, string> = {
  library: "reading and searching",
  forge: "editing and writing",
  workshop: "running commands",
  tower: "the web and connectors",
  guild: "summoning helpers",
  council: "planning",
  assay: "reviewing",
  proving: "tests and checks",
  harbour: "git and shipping",
  mine: "cloud and data",
};

/** The building where a tool's work is done, or null for tools that happen on the spot. */
export function placeForTool(tool: string): Place | null {
  if (isSpawnTool(tool) || tool === "SendMessage") return "guild";
  if (tool.startsWith("mcp__")) return "tower"; // anything reaching outside the village
  switch (tool) {
    case "Read":
    case "Grep":
    case "Glob":
    case "ToolSearch":
    case "Skill":
      return "library";
    case "Edit":
    case "Write":
    case "NotebookEdit":
      return "forge";
    case "Bash":
      return "workshop";
    case "WebSearch":
    case "WebFetch":
      return "tower";
    default:
      return null;
  }
}

/** The building for each kind of work the hub recognises. */
export const ACTIVITY_PLACE: Record<Activity, Place> = {
  plan: "council",
  review: "assay",
  test: "proving",
  git: "harbour",
  cloud: "mine",
};

/** Where one tool call is done: by the kind of work it is, else by the tool. */
export function placeOf(tool: string, activity: Activity | null): Place | null {
  return activity ? ACTIVITY_PLACE[activity] : placeForTool(tool);
}
