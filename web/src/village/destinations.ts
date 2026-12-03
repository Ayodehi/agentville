// Which building an agent's work happens at, and where to stand once there.
// No Phaser here, so it can be tested.

import type { Activity } from "../../../shared/activity.ts";
import { isSpawnTool } from "../../../shared/describe.ts";
import { liveBackground, type BackgroundKind } from "../../../shared/background.ts";
import type { Agent } from "../../../shared/events.ts";
import type { Point } from "./pathfind.ts";
import { firstFree } from "./spots.ts";
import { BUILDINGS, doorOf, type BuildingId } from "./villageData.ts";

/** The building where a tool's work is done, or null for tools that happen on the spot. */
export function buildingFor(tool: string): BuildingId | null {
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
export const ACTIVITY_BUILDING: Record<Activity, BuildingId> = {
  plan: "council",
  review: "assay",
  test: "proving",
  git: "harbour",
  cloud: "mine",
};

/**
 * Where an agent's present work is done. Planning and reviewing colour the
 * whole turn, so they win over the tool in hand; then the kind of work the
 * action is; then the tool.
 */
export function workplace(agent: Pick<Agent, "status" | "focus" | "currentAction">): BuildingId | null {
  if (agent.focus && agent.status !== "idle" && agent.status !== "done") return ACTIVITY_BUILDING[agent.focus];
  const action = agent.currentAction;
  if (!action) return null;
  return action.activity ? ACTIVITY_BUILDING[action.activity] : buildingFor(action.tool);
}

/** Where each kind of background work is waited on, when the work itself does not say. A wake-up is waited for on the spot. */
const WATCH_BUILDING: Record<BackgroundKind, BuildingId | null> = {
  command: "workshop",
  monitor: "tower",
  helper: "guild",
  workflow: "guild",
  wakeup: null,
};

/**
 * Where a villager keeps watch over work it has left running: at the building
 * for that kind of work (the harbour for a CI run, the proving grounds for
 * tests), judged by the latest thing it started. Null to wait where it stands.
 */
export function watchPlace(agent: Pick<Agent, "background">, now: number): BuildingId | null {
  const latest = liveBackground(agent.background, now).at(-1);
  if (!latest) return null;
  return latest.activity ? ACTIVITY_BUILDING[latest.activity] : WATCH_BUILDING[latest.kind];
}

/** Offsets from a door, nearest first. The guild's are spread over its summoning circle. */
const DOOR_OFFSETS: Point[] = [
  { x: 0, y: 6 },
  { x: -30, y: 18 },
  { x: 30, y: 18 },
  { x: 0, y: 34 },
  { x: -46, y: 44 },
  { x: 46, y: 44 },
  { x: -78, y: 50 },
  { x: 78, y: 50 },
  { x: 0, y: 60 },
  { x: -110, y: 54 },
  { x: 110, y: 54 },
];
const CIRCLE_OFFSETS: Point[] = [
  { x: 0, y: 44 },
  { x: -40, y: 34 },
  { x: 40, y: 34 },
  { x: -24, y: 66 },
  { x: 24, y: 66 },
  { x: -70, y: 52 },
  { x: 70, y: 52 },
  { x: 0, y: 88 },
  { x: -54, y: 84 },
  { x: 54, y: 84 },
  { x: 0, y: 16 },
];

/** The tavern is where everyone idle gathers, so its places are spread wide among the tables. */
const TAVERN_OFFSETS: Point[] = [
  { x: 0, y: 8 },
  { x: -80, y: 24 },
  { x: 80, y: 24 },
  { x: -160, y: 30 },
  { x: 160, y: 30 },
  { x: -40, y: 52 },
  { x: 40, y: 52 },
  { x: -120, y: 56 },
  { x: 120, y: 56 },
  { x: 0, y: 70 },
  { x: -168, y: 66 },
];

/** Standing places in front of a building, nearest the door first. */
export function standSpots(id: BuildingId): Point[] {
  const door = doorOf(BUILDINGS.find((b) => b.id === id)!);
  return (id === "guild" ? CIRCLE_OFFSETS : id === "tavern" ? TAVERN_OFFSETS : DOOR_OFFSETS).map((offset) => ({ x: door.x + offset.x, y: door.y + offset.y }));
}

/** Who is standing where, so two agents at one building never share a place. */
export class SpotBook {
  private held = new Map<string, { building: BuildingId; index: number }>();

  /** The agent's place at a building: the one it already holds there, or the nearest free one. */
  claim(agentId: string, building: BuildingId): Point {
    const spots = standSpots(building);
    const mine = this.held.get(agentId);
    let index: number;
    if (mine?.building === building) {
      index = mine.index;
    } else {
      index = firstFree([...this.held.values()].filter((h) => h.building === building).map((h) => h.index));
      this.held.set(agentId, { building, index });
    }
    const spot = spots[index % spots.length]!;
    const lap = Math.floor(index / spots.length); // more agents than places: stand slightly behind
    return { x: spot.x + lap * 12, y: spot.y + lap * 10 };
  }

  release(agentId: string): void {
    this.held.delete(agentId);
  }
}
