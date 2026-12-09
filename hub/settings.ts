// What the user has changed in the village's Settings panel, per environment.
//
// Kept in <config dir>/agentville/settings.json, inside the environment it
// describes, and written only by the hub. It holds only what differs from
// agentville.local.json: built-in defaults come first, that file next, and
// this one last. Every change is checked by the same parsers as the file.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseMessenger, type MessengerConfig } from "./messenger.ts";
import { parseMayor, type MayorConfig } from "./residents.ts";
import { parseTinker, type TinkerConfig } from "./tinker.ts";
import { parseLorekeeper, type LorekeeperConfig } from "./lorekeeper.ts";

export interface Effective {
  /** Whether the village record (journal) is kept. */
  log: boolean;
  mayor: MayorConfig;
  messenger: MessengerConfig;
  tinker: TinkerConfig;
  lorekeeper: LorekeeperConfig;
}

export interface Overrides {
  log?: boolean;
  mayor?: Record<string, unknown>;
  messenger?: { enabled?: boolean; model?: string; connections?: { slack?: { enabled?: boolean; others?: boolean }; teams?: { enabled?: boolean } } };
  tinker?: Record<string, unknown>;
  lorekeeper?: Record<string, unknown>;
}

export const settingsFile = (configDir: string): string => join(configDir, "agentville", "settings.json");

/** What the panel may change about the Mayor. Extra tools by exact name stay a matter for the file. */
const MAYOR_KEYS = new Set(["enabled", "triageModel", "model", "connectors", "allowRead", "denyRead", "offConnectors", "sources", "longWaitMinutes", "tasksEnabled", "taskModel", "manage"]);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Keep only what a settings file may hold, or throw saying what is wrong. */
export function cleanOverrides(raw: unknown): Overrides {
  if (!isObject(raw)) throw new Error("settings must be an object");
  const out: Overrides = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "log") {
      if (typeof value !== "boolean") throw new Error('"log" must be true or false');
      out.log = value;
    } else if (key === "mayor") {
      if (!isObject(value)) throw new Error('"mayor" must be an object');
      for (const name of Object.keys(value)) if (!MAYOR_KEYS.has(name)) throw new Error(`the Mayor has no setting called "${name}"`);
      for (const name of ["enabled", "connectors", "tasksEnabled", "manage"]) if (value[name] !== undefined && typeof value[name] !== "boolean") throw new Error(`mayor "${name}" must be true or false`);
      out.mayor = { ...value };
    } else if (key === "messenger") {
      if (!isObject(value)) throw new Error('"messenger" must be an object');
      for (const name of Object.keys(value)) if (!["enabled", "model", "connections"].includes(name)) throw new Error(`the Messenger has no setting called "${name}"`);
      // Checked as the config file's block would be, so an unknown connection is refused here and not quietly dropped.
      parseMessenger(value, "settings");
      out.messenger = structuredClone(value) as Overrides["messenger"];
    } else if (key === "tinker") {
      parseTinker(value, "settings");
      out.tinker = { ...(value as Record<string, unknown>) };
    } else if (key === "lorekeeper") {
      parseLorekeeper(value, "settings");
      out.lorekeeper = { ...(value as Record<string, unknown>) };
    } else {
      throw new Error(`there is no setting called "${key}"`);
    }
  }
  return out;
}

/** The settings in force: the file's values with the panel's laid over them. Throws if the result is not valid. */
export function mergeSettings(base: Effective, overrides: Overrides, environmentId: string): Effective {
  const connections = { slack: { ...base.messenger.connections.slack, ...overrides.messenger?.connections?.slack }, teams: { ...base.messenger.connections.teams, ...overrides.messenger?.connections?.teams } };
  return {
    log: overrides.log ?? base.log,
    mayor: parseMayor({ ...base.mayor, ...overrides.mayor }, environmentId),
    messenger: parseMessenger({ ...base.messenger, ...overrides.messenger, connections }, environmentId),
    tinker: parseTinker({ ...base.tinker, ...overrides.tinker }, environmentId),
    lorekeeper: parseLorekeeper({ ...base.lorekeeper, ...overrides.lorekeeper }, environmentId),
  };
}

/** Lay a change over what is already overridden. A null value takes an override away again. */
function layer(onto: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...onto };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (isObject(value)) out[key] = layer(isObject(out[key]) ? (out[key] as Record<string, unknown>) : {}, value);
    else out[key] = value;
  }
  return out;
}

export class EnvironmentSettings {
  current: Effective;
  private overrides: Overrides = {};

  constructor(
    private file: string,
    private base: Effective,
    private environmentId: string,
  ) {
    this.current = base;
    try {
      const overrides = cleanOverrides(JSON.parse(readFileSync(file, "utf8")));
      this.current = mergeSettings(base, overrides, environmentId);
      this.overrides = overrides;
    } catch (error) {
      // No file yet is the usual case; a damaged one is left alone and ignored.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(`${file}: ${(error as Error).message}; using agentville.local.json alone`);
    }
  }

  /** Apply a change from the panel. Returns what is wrong with it, or null once it is in force and saved. */
  change(patch: unknown): string | null {
    if (!isObject(patch)) return "That change could not be read.";
    try {
      const overrides = cleanOverrides(layer(this.overrides as Record<string, unknown>, patch));
      this.current = mergeSettings(this.base, overrides, this.environmentId);
      this.overrides = overrides;
    } catch (error) {
      return (error as Error).message;
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, `${JSON.stringify(this.overrides, null, 2)}\n`, { mode: 0o600 });
    return null;
  }

  /** How one connector tool is treated: by the rule, always allowed, or always blocked. */
  setTool(tool: string, mode: "rule" | "allow" | "block"): string | null {
    const without = (list: string[] | undefined): string[] => (list ?? []).filter((entry) => entry !== tool);
    const { allowRead, denyRead } = this.current.mayor;
    return this.change({ mayor: { allowRead: [...without(allowRead), ...(mode === "allow" ? [tool] : [])], denyRead: [...without(denyRead), ...(mode === "block" ? [tool] : [])] } });
  }

  /** Switch a whole connector off or back on for the Mayor's clerk. */
  setConnector(server: string, on: boolean): string | null {
    const others = (this.current.mayor.offConnectors ?? []).filter((entry) => entry !== server);
    return this.change({ mayor: { offConnectors: on ? others : [...others, server] } });
  }
}
