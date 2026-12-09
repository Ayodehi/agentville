// Which Claude Code environments (config directories) the hub watches.
//
// Listed in agentville.local.json at the top of the repo, which is not
// committed because it names what is on this machine:
//
//   { "environments": [
//       { "id": "work", "name": "Work", "configDir": "~/.claude-work" },
//       { "id": "home", "name": "Home", "configDir": "~/.claude", "log": false }
//   ] }
//
// "log": false keeps an environment out of the village record (its journal).
// "mayor": { "enabled": true } gives an environment its Mayor; see residents.ts
// for the models and extra read-only tools that can be set there.
//
// "messenger": { "enabled": true, "connections": { "slack": { "enabled": true } } }
// gives it its Messenger and switches on what he may send through; see messenger.ts.
//
// What is set here is the starting point. The village's Settings panel can
// change most of it per environment; those changes are kept in that
// environment's own folder (see settings.ts) and win over this file.
//
// Without the file there is one environment: CLAUDE_CONFIG_DIR, or ~/.claude.
// Sessions from a config directory that is not listed are ignored.
//
// An environment can also be another engine's (see engines/): "engine" names
// its adapter and "home" its own folder, used in place of "configDir":
//
//   { "id": "codex", "name": "Codex", "engine": "codex", "home": "~/.codex" }
//
// Such an environment is watch-only and has no permanent residents. Its
// journal, settings and project names are kept in the repo's data/ folder,
// never in the engine's own. "options" is handed to the adapter as it is;
// "village" shows its villagers in another environment's village instead of
// one of their own; "quietMinutes" is how long one of its sessions may say
// nothing before it is taken to have left (0: never; the default is 360).

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMessenger, type MessengerConfig } from "./messenger.ts";
import { parseTinker, type TinkerConfig } from "./tinker.ts";
import { parseLorekeeper, type LorekeeperConfig } from "./lorekeeper.ts";
import { parseMayor, type MayorConfig } from "./residents.ts";

export interface Environment {
  id: string;
  name: string;
  /** Absolute path of the Claude Code config directory; for another engine, that engine's own folder. */
  configDir: string;
  /** The engine whose sessions it holds. Absent means Claude Code. */
  engine?: string;
  /** For another engine: settings for its adapter, as written in the file. */
  options?: Record<string, unknown>;
  /** For another engine: the id of the environment whose village its villagers are shown in. */
  village?: string;
  /** For another engine: minutes a session may say nothing before it is taken to have left; 0 for never. */
  quietMinutes?: number;
  /** False keeps this environment's events out of the optional debug log. */
  log: boolean;
  /** The permanent resident who watches over this environment; off unless enabled. */
  mayor: MayorConfig;
  /** The permanent resident who carries messages out; off unless enabled, and with no connections unless they are switched on. */
  messenger: MessengerConfig;
  /** The permanent resident issues are reported to; off unless enabled. */
  tinker?: TinkerConfig;
  /** The permanent resident who keeps the Chronicle and answers questions about it; off unless enabled. */
  lorekeeper?: LorekeeperConfig;
}

/** A folder as shown to the user: with ~ for their home folder. */
export function shownFolder(path: string, home = homedir()): string {
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** True for an environment of Claude Code sessions, which is every one without an "engine" (or with "claude"). */
export const isClaude = (environment: Pick<Environment, "engine">): boolean => (environment.engine ?? "claude") === "claude";

/** Where the village keeps its own files for an environment: inside a Claude Code config directory, or data/engines/<id> for another engine. */
export function stateDirOf(environment: Pick<Environment, "id" | "configDir" | "engine">): string {
  return isClaude(environment) ? environment.configDir : fileURLToPath(new URL(`../data/engines/${environment.id}`, import.meta.url));
}

export const CONFIG_FILE = fileURLToPath(new URL("../agentville.local.json", import.meta.url));

function expand(path: string): string {
  return resolve(path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
}

/** Turn the config file's contents into environments, or throw saying what is wrong. */
export function parseEnvironments(raw: unknown): Environment[] {
  const list = (raw as { environments?: unknown })?.environments;
  if (!Array.isArray(list) || list.length === 0) throw new Error('"environments" must be a non-empty list');
  const seen = new Set<string>();
  const parsed = list.map((entry: Record<string, unknown>, index): Environment => {
    const { id, name, configDir, log, mayor, messenger, tinker, lorekeeper, engine, home, options, village, quietMinutes } = entry ?? {};
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) throw new Error(`environment ${index + 1}: "id" must be lower-case letters, digits or hyphens`);
    if (seen.has(id)) throw new Error(`environment id "${id}" is used twice`);
    seen.add(id);
    if (engine !== undefined && engine !== "claude") {
      if (typeof engine !== "string" || !/^[a-z0-9-]+$/.test(engine)) throw new Error(`environment "${id}": "engine" must be lower-case letters, digits or hyphens`);
      const folder = home ?? configDir;
      if (typeof folder !== "string" || !folder) throw new Error(`environment "${id}": "home" is required`);
      if (options !== undefined && (typeof options !== "object" || options === null || Array.isArray(options))) throw new Error(`environment "${id}": "options" must be an object`);
      if (village !== undefined && (typeof village !== "string" || village === id)) throw new Error(`environment "${id}": "village" must name another environment`);
      if (quietMinutes !== undefined && !(typeof quietMinutes === "number" && quietMinutes >= 0)) throw new Error(`environment "${id}": "quietMinutes" must be a number, 0 or more`);
      // Watch-only: no residents, whatever the file says.
      return {
        id,
        name: typeof name === "string" && name ? name : id,
        configDir: expand(folder),
        engine,
        log: log !== false,
        mayor: parseMayor(undefined, id),
        messenger: parseMessenger(undefined, id),
        ...(options ? { options: options as Record<string, unknown> } : {}),
        ...(village ? { village: village as string } : {}),
        ...(quietMinutes !== undefined ? { quietMinutes: quietMinutes as number } : {}),
      };
    }
    if (typeof configDir !== "string" || !configDir) throw new Error(`environment "${id}": "configDir" is required`);
    return { id, name: typeof name === "string" && name ? name : id, configDir: expand(configDir), log: log !== false, mayor: parseMayor(mayor, id), messenger: parseMessenger(messenger, id), tinker: parseTinker(tinker, id), ...(lorekeeper !== undefined ? { lorekeeper: parseLorekeeper(lorekeeper, id) } : {}) };
  });
  for (const environment of parsed) {
    const host = environment.village === undefined ? undefined : parsed.find((candidate) => candidate.id === environment.village);
    if (environment.village !== undefined && (!host || host.village !== undefined)) throw new Error(`environment "${environment.id}": "village" must name an environment that has a village of its own`);
  }
  return parsed;
}

export function loadEnvironments(file = CONFIG_FILE): Environment[] {
  if (!existsSync(file)) {
    return [{ id: "default", name: "Default", configDir: expand(process.env.CLAUDE_CONFIG_DIR ?? "~/.claude"), log: true, mayor: parseMayor(undefined, "default"), messenger: parseMessenger(undefined, "default") }];
  }
  try {
    return parseEnvironments(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`);
  }
}

/** The environment a file (such as a session's transcript) belongs to, if any. The deepest matching directory wins. Only Claude Code environments are considered: hooks come from Claude Code. */
export function environmentOf(path: string | undefined, environments: Environment[]): Environment | null {
  if (!path) return null;
  // As the file system would read it: "a/../b" belongs to b, whatever it begins with.
  path = resolve(path);
  let best: Environment | null = null;
  for (const environment of environments) {
    if (!isClaude(environment)) continue;
    if (path.startsWith(`${environment.configDir}/`) && (!best || environment.configDir.length > best.configDir.length)) best = environment;
  }
  return best;
}
