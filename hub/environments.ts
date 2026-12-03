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

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMessenger, type MessengerConfig } from "./messenger.ts";
import { parseTinker, type TinkerConfig } from "./tinker.ts";
import { parseMayor, type MayorConfig } from "./residents.ts";

export interface Environment {
  id: string;
  name: string;
  /** Absolute path of the Claude Code config directory. */
  configDir: string;
  /** False keeps this environment's events out of the optional debug log. */
  log: boolean;
  /** The permanent resident who watches over this environment; off unless enabled. */
  mayor: MayorConfig;
  /** The permanent resident who carries messages out; off unless enabled, and with no connections unless they are switched on. */
  messenger: MessengerConfig;
  /** The permanent resident issues are reported to; off unless enabled. */
  tinker?: TinkerConfig;
}

/** A folder as shown to the user: with ~ for their home folder. */
export function shownFolder(path: string, home = homedir()): string {
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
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
  return list.map((entry: Record<string, unknown>, index) => {
    const { id, name, configDir, log, mayor, messenger, tinker } = entry ?? {};
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) throw new Error(`environment ${index + 1}: "id" must be lower-case letters, digits or hyphens`);
    if (seen.has(id)) throw new Error(`environment id "${id}" is used twice`);
    seen.add(id);
    if (typeof configDir !== "string" || !configDir) throw new Error(`environment "${id}": "configDir" is required`);
    return { id, name: typeof name === "string" && name ? name : id, configDir: expand(configDir), log: log !== false, mayor: parseMayor(mayor, id), messenger: parseMessenger(messenger, id), tinker: parseTinker(tinker, id) };
  });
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

/** The environment a file (such as a session's transcript) belongs to, if any. The deepest matching directory wins. */
export function environmentOf(path: string | undefined, environments: Environment[]): Environment | null {
  if (!path) return null;
  // As the file system would read it: "a/../b" belongs to b, whatever it begins with.
  path = resolve(path);
  let best: Environment | null = null;
  for (const environment of environments) {
    if (path.startsWith(`${environment.configDir}/`) && (!best || environment.configDir.length > best.configDir.length)) best = environment;
  }
  return best;
}
