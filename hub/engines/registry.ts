// The engines the hub knows besides Claude Code. Each adapter is separate:
// removing one is deleting its file and its line below.

import type { Environment } from "../environments.ts";
import { ENGINE_LABELS } from "../../shared/engines.ts";
import { codexAdapter } from "./codex.ts";
import type { EngineEvent } from "./types.ts";

export interface EngineAdapter {
  /** As written in agentville.local.json: "engine": "<name>". */
  name: string;
  /** Shown to the user, e.g. "Codex". */
  label: string;
  /**
   * For an engine the hub reads by itself (files it writes, say): start
   * watching one environment and hand over events as they happen. Returns a
   * function that stops it.
   */
  watch?: (environment: Environment, emit: (events: EngineEvent[]) => void) => () => void;
  /**
   * For an engine that sends its own events to the hub (from a plugin, at
   * POST /engines/<environment id>): a translator for one environment, which
   * turns each posted event into normalized ones. It may keep state between
   * calls, e.g. tool names learned from earlier events.
   */
  translator?: (environment: Environment) => (posted: unknown) => EngineEvent[];
}

/**
 * Accepts events that are already normalized (see types.ts), so anything
 * that can POST JSON can put villagers in the village: a script, a test, an
 * engine without an adapter here yet.
 */
const plainEvents: EngineAdapter = {
  name: "events",
  label: ENGINE_LABELS.events!,
  translator: () => (posted) => (posted && typeof posted === "object" && typeof (posted as { kind?: unknown }).kind === "string" ? [posted as EngineEvent] : []),
};

export const ADAPTERS = new Map<string, EngineAdapter>([plainEvents, codexAdapter].map((adapter) => [adapter.name, adapter]));

export function adapterFor(engine: string): EngineAdapter | undefined {
  return ADAPTERS.get(engine);
}
