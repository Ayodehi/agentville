// Starting the hub at login on Linux, as a systemd user service. Writing the
// unit is pure and tested here; scripts/service.ts installs and removes it.
//
// Everything the unit runs is written as a full path found at install time:
// the node that ran the installer, and this folder. Nothing assumes /usr/bin,
// so it works the same on NixOS and with node from a version manager.

import { join, resolve } from "node:path";

export const SERVICE_NAME = "agentville.service";

/**
 * Where systemd looks for a user's own units. `env` should be the user
 * manager's environment (`systemctl --user show-environment`), not the
 * shell's: the manager may not have the XDG_CONFIG_HOME the shell has.
 */
export function unitPath(env: NodeJS.ProcessEnv, home: string): string {
  const config = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.startsWith("/") ? env.XDG_CONFIG_HOME : join(home, ".config");
  return join(config, "systemd", "user", SERVICE_NAME);
}

/**
 * A PATH for the hub: the one the installer ran with, minus the entries npm
 * adds for its own scripts, with node's own folder first. The hub runs `claude`
 * (for the residents), `ps` and `notify-send` from it, as it would from a terminal.
 * Folders inside /nix/store are left out too: inside nix-shell there are dozens,
 * and they are gone after the next garbage collection. A NixOS user's own
 * programs are reached through their profile folders, which are kept.
 */
export function servicePath(path: string | undefined, nodeDir: string): string {
  const kept = (path ?? "")
    .split(":")
    .filter((entry) => entry.startsWith("/") && !/node_modules[/]\.bin$/.test(entry) && !entry.includes("/node_modules/@npmcli/run-script/") && !entry.startsWith("/nix/store/"));
  return [...new Set([nodeDir, ...kept])].join(":");
}

function plain(text: string): string {
  if (/[\u0000-\u001f]/.test(text)) throw new Error(`cannot put a control character in a systemd unit: ${JSON.stringify(text)}`);
  return text;
}

/**
 * The path the unit should run node by. The running node's own path can be one
 * that does not last: on NixOS it is in /nix/store, where a node from
 * `nix-shell` is removed by the next garbage collection and an installed one
 * changes on every upgrade. So if a folder on the PATH outside the store has a
 * `node` that is this same file (a profile's link to it), that link is used.
 * `realpath` is passed in so this can be tested without the file system.
 */
export function stableNode(execPath: string, path: string | undefined, realpath: (file: string) => string | null): { node: string; transient: boolean } {
  const target = realpath(execPath) ?? execPath;
  const inStore = (file: string): boolean => file.startsWith("/nix/store/");
  if (!inStore(execPath)) return { node: execPath, transient: false };
  for (const dir of (path ?? "").split(":")) {
    if (!dir.startsWith("/") || inStore(dir)) continue;
    const candidate = join(dir, "node");
    if (realpath(candidate) === target) return { node: candidate, transient: false };
  }
  return { node: execPath, transient: true };
}

/** One word for a systemd command line or Environment=: quoted, with % doubled so systemd does not expand it. */
export function systemdWord(text: string): string {
  return `"${plain(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;
}

/**
 * A word on an ExecStart= line. systemd expands $VAR and ${VAR} there even
 * inside quotes, so $ is doubled. (Environment= does no expansion, so
 * systemdWord leaves $ alone.)
 */
export function systemdExecWord(text: string): string {
  return systemdWord(text).replace(/\$/g, "$$$$");
}

/** A path setting such as WorkingDirectory=: taken literally to the end of the line, so not quoted; only % is doubled. */
export function systemdPath(path: string): string {
  return plain(path).replace(/%/g, "%%");
}

export interface UnitOptions {
  /** The node binary, as a full path (process.execPath). */
  node: string;
  /** This repository's folder. */
  repoRoot: string;
  /** PATH for the hub, from servicePath. */
  path: string;
  /** AGENTVILLE_PORT, if the user set one. */
  port?: string;
  /** Other settings the hub reads from its environment, from carriedSettings. */
  settings?: Record<string, string>;
}

/**
 * What the hub reads from its environment besides PATH and the port. A service
 * does not see what a shell exports, so what is set when the installer runs is
 * written into the unit. Without CLAUDE_CONFIG_DIR a hub with no
 * agentville.local.json would watch ~/.claude instead of the folder the
 * user's sessions are in.
 */
export const CARRIED_SETTINGS = ["CLAUDE_CONFIG_DIR", "AGENTVILLE_NOTIFY", "AGENTVILLE_LOG_EVENTS", "DISPLAY", "WAYLAND_DISPLAY"] as const;

/** Settings that name a folder: the service runs from the repository, so a relative one would mean something else there. */
const PATH_SETTINGS = new Set<string>(["CLAUDE_CONFIG_DIR"]);

/**
 * The carried settings that are set, as they are now. DISPLAY and
 * WAYLAND_DISPLAY are carried so xdg-open and notify-send can reach the
 * screen; they are only right while the same desktop session is running, so
 * install again after a new login if notifications stop.
 */
export function carriedSettings(env: NodeJS.ProcessEnv): Record<string, string> {
  const set: Record<string, string> = {};
  for (const name of CARRIED_SETTINGS) {
    const value = env[name];
    if (value) set[name] = PATH_SETTINGS.has(name) ? resolve(value) : value;
  }
  return set;
}

/** The unit file's text. */
export function unitFile({ node, repoRoot, path, port, settings = {} }: UnitOptions): string {
  if (!node.startsWith("/") || !repoRoot.startsWith("/")) throw new Error("node and the repository must be full paths");
  const environment = [`Environment=${systemdWord(`PATH=${path}`)}`, ...(port ? [`Environment=${systemdWord(`AGENTVILLE_PORT=${port}`)}`] : []), ...Object.entries(settings).map(([name, value]) => `Environment=${systemdWord(`${name}=${value}`)}`)];
  return [
    "# Written by `npm run service -- install` in Agentville. Remove with `npm run service -- uninstall`.",
    "[Unit]",
    "Description=Agentville hub (the village of your Claude Code agents)",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${systemdPath(repoRoot)}`,
    ...environment,
    // tsx as a loader, the same way `npm start` runs the hub, but without npm in between.
    `ExecStart=${systemdExecWord(node)} --import tsx ${systemdExecWord(join(repoRoot, "hub", "index.ts"))}`,
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}
