// Deciding where an agent should be. Tool calls can change several times a
// second, so a character does not turn around on every one: it sets off only
// once a new place has been wanted for a moment. No Phaser here.

import type { Agent } from "../../../shared/events.ts";
import { isWatching } from "../../../shared/background.ts";
import { watchPlace, workplace } from "./destinations.ts";
import type { BuildingId } from "./villageData.ts";

/** A building, or "party": beside the agent that summoned this one. */
export type Place = BuildingId | "party";

/** A main agent heads for the tavern after this long with nothing to do. */
export const IDLE_BEFORE_TAVERN_MS = 10_000;
/** A helper with no tool of its own rejoins its parent after this long. */
export const QUIET_BEFORE_PARTY_MS = 4_000;
/** How long a new place must be wanted before setting off, while walking and while standing. */
export const SETTLE_WALKING_MS = 1_500;
export const SETTLE_STANDING_MS = 400;

/**
 * Where the agent's current state says it should be, or null to stay where it
 * is. `recent` is the building of its latest tool: most tools finish in a
 * blink, so the work is still shown there after the call itself is over.
 */
export function wantedPlace(
  agent: Pick<Agent, "kind" | "status" | "focus" | "currentAction" | "lastEventAt" | "background">,
  now: number,
  recent: BuildingId | null = null,
): Place | null {
  const helper = agent.kind !== "main";
  if (agent.status === "done") return helper ? "party" : "tavern";
  if (agent.status === "waiting") return null;
  // Its turn is over but it is not resting: it keeps watch where the work it left running is done.
  if (isWatching(agent, now)) return watchPlace(agent, now);
  const building = workplace(agent);
  if (building) return building;
  if (agent.currentAction) return null; // a tool that happens on the spot
  const quiet = now - agent.lastEventAt;
  if (helper) return quiet >= QUIET_BEFORE_PARTY_MS ? "party" : recent;
  return agent.status === "idle" && quiet >= IDLE_BEFORE_TAVERN_MS ? "tavern" : recent;
}

export interface Decision {
  /** Where the character is, or is on its way to. */
  committed: Place | null;
  /** A different place that is currently wanted, and since when. */
  pending: Place | null;
  pendingSince: number;
  /** Since when it has wanted to be anywhere other than where it is committed, or 0. */
  restlessSince: number;
}

export const undecided = (): Decision => ({ committed: null, pending: null, pendingSince: 0, restlessSince: 0 });

/**
 * Advance a decision. Returns the place to set off for when it changes,
 * otherwise null. `walking` is whether the character is still on its way.
 */
export function decide(decision: Decision, wanted: Place | null, now: number, walking: boolean): Place | null {
  if (wanted === null || wanted === decision.committed) {
    // Wanting nothing in particular (thinking between tools) does not end a restless spell.
    if (wanted !== null) decision.restlessSince = 0;
    decision.pending = null;
    return null;
  }
  if (decision.restlessSince === 0) decision.restlessSince = now;
  if (wanted !== decision.pending) {
    decision.pending = wanted;
    decision.pendingSince = now;
  }
  const settle = decision.committed === null ? 0 : walking ? SETTLE_WALKING_MS : SETTLE_STANDING_MS;
  // Work that keeps flitting between other places never settles on one; after
  // long enough, go to whichever is wanted now rather than stay somewhere stale.
  const flitting = now - decision.restlessSince >= settle * 3;
  if (now - decision.pendingSince < settle && !flitting) return null;
  decision.committed = wanted;
  decision.pending = null;
  decision.restlessSince = 0;
  return wanted;
}
