// Installs or removes the Agentville hooks in a Claude Code settings file.
//
//   npm run hooks -- install   --scope project|user
//   npm run hooks -- uninstall --scope project|user
//   npm run hooks -- status
//
// project = <this repo>/.claude/settings.local.json (sessions in this folder only)
// user    = <Claude config dir>/settings.json       (every session)
//
// Only entries that run this repo's forwarder are touched; everything else in
// the file is preserved. The file is backed up before each change.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvironments, type Environment } from "../hub/environments.ts";
import { setStanding, standingFile } from "../hub/standing.ts";
import { HUB_PORT } from "../shared/events.ts";

const EVENTS = [
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "Notification",
  "PermissionRequest",
] as const;

type Scope = "project" | "user";

interface HookCommand {
  type: string;
  command?: string;
  async?: boolean;
  asyncRewake?: boolean;
  timeout?: number;
}
interface HookGroup {
  matcher?: string;
  hooks?: HookCommand[];
}
interface Settings {
  hooks?: Record<string, HookGroup[]>;
  permissions?: { allow?: string[]; [key: string]: unknown };
  [key: string]: unknown;
}

const repoRoot = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const forwarder = join(repoRoot, "hooks", "forward.sh");
// Single-quoted so spaces, $ and backticks in the path are never interpreted by the shell.
const quote = (path: string): string => `'${path.replace(/'/g, `'\\''`)}'`;
const command = quote(forwarder);
// The wake-up hook: waits for a message from the user and wakes a resting session.
const waiter = join(repoRoot, "hooks", "wait.sh");
const WAKE_EVENTS = ["SessionStart", "Stop"] as const;
const WAKE_TIMEOUT_S = 12 * 60 * 60;
// The asking hook: lets the user answer a session's question from the village as well as the terminal.
const asker = join(repoRoot, "hooks", "ask.sh");
const ASK_TIMEOUT_S = 60 * 60;
// The village's tools for agents, and the rule that lets them run without a prompt each time.
const MCP_NAME = "agentville";
const MCP_PERMISSION = `mcp__${MCP_NAME}`;

function settingsPath(scope: Scope): string {
  if (scope === "project") return join(repoRoot, ".claude", "settings.local.json");
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
}

/** An environment listed in agentville.local.json. */
function environmentCalled(id: string): Environment {
  const environment = loadEnvironments().find((candidate) => candidate.id === id);
  if (!environment) throw new Error(`no environment "${id}" in agentville.local.json`);
  return environment;
}

/** Run `claude mcp ...` against one environment's configuration. Returns false if it failed. */
function claudeMcp(environment: Environment, args: string[]): boolean {
  try {
    // The standard location must be reached by leaving CLAUDE_CONFIG_DIR unset: setting it
    // to ~/.claude would move the file the registration is written to.
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: environment.configDir };
    if (environment.configDir === join(homedir(), ".claude")) delete env.CLAUDE_CONFIG_DIR;
    execFileSync("claude", ["mcp", ...args], { env, stdio: "pipe", timeout: 30_000 });
    return true;
  } catch {
    return false;
  }
}

function read(path: string): Settings {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Settings;
}

function countOurs(settings: Settings): number {
  let count = 0;
  for (const groups of Object.values(settings.hooks ?? {})) {
    for (const group of groups) count += (group.hooks ?? []).filter(isOurs).length;
  }
  return count;
}

function write(path: string, settings: Settings): void {
  mkdirSync(dirname(path), { recursive: true });
  // The backup is the file as it was without Agentville hooks, so it is only
  // taken from that state and a reinstall cannot overwrite it with our own output.
  if (existsSync(path) && countOurs(read(path)) === 0) copyFileSync(path, `${path}.agentville-backup`);
  // Written beside it and moved into place, so an interruption cannot leave Claude Code's settings half written.
  // If the settings file is a link (as with some dotfile set-ups), it is the file it points to that is replaced.
  const target = existsSync(path) ? realpathSync(path) : path;
  const draft = `${target}.agentville-writing`;
  writeFileSync(draft, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(draft, target);
}

function isOurs(hook: HookCommand): boolean {
  if (hook.type !== "command" || !hook.command) return false;
  // Also matches entries written by earlier versions, which quoted the path differently.
  const path = hook.command.replace(/^['"]|['"]$/g, "");
  return path === forwarder || path === waiter || path === asker;
}

/** Remove our entries, dropping any group or event left empty. */
function strip(settings: Settings): number {
  let removed = 0;
  if (!settings.hooks) return removed;
  for (const [event, groups] of Object.entries(settings.hooks)) {
    const kept: HookGroup[] = [];
    for (const group of groups) {
      const hooks = (group.hooks ?? []).filter((hook) => !isOurs(hook));
      removed += (group.hooks?.length ?? 0) - hooks.length;
      if (hooks.length > 0) kept.push({ ...group, hooks });
    }
    if (kept.length > 0) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  return removed;
}

function install(path: string, environment?: Environment): void {
  const settings = read(path);
  strip(settings); // reinstalling must not duplicate entries
  settings.hooks ??= {};
  for (const event of EVENTS) {
    (settings.hooks[event] ??= []).push({
      hooks: [{ type: "command", command, async: true, timeout: 5 }],
    });
  }
  // Not async: Claude Code waits for this one's answer, with its own prompt on screen meanwhile.
  settings.hooks.PermissionRequest!.push({ hooks: [{ type: "command", command: quote(asker), timeout: ASK_TIMEOUT_S }] });
  // Two-way communication is set up per environment: it needs to know which one it is in.
  if (environment) {
    for (const event of WAKE_EVENTS) {
      settings.hooks[event]!.push({ hooks: [{ type: "command", command: quote(waiter), asyncRewake: true, timeout: WAKE_TIMEOUT_S }] });
    }
    const allow = ((settings.permissions ??= {}).allow ??= []);
    if (!allow.includes(MCP_PERMISSION)) allow.push(MCP_PERMISSION);
  }
  write(path, settings);
  console.log(`Installed ${countOurs(settings)} Agentville hooks in ${path}`);
  if (environment) {
    claudeMcp(environment, ["remove", MCP_NAME, "--scope", "user"]); // so reinstalling does not fail
    const url = `http://127.0.0.1:${HUB_PORT}/mcp/${environment.id}`;
    const added = claudeMcp(environment, ["add", "--transport", "http", "--scope", "user", MCP_NAME, url]);
    console.log(`Wake-up hook and tool permission added. Village tools ${added ? `registered at ${url}` : "could NOT be registered (is `claude` on the PATH?)"}`);
    console.log("Sessions pick this up when they next start.");
  }
}

function uninstall(path: string, environment?: Environment): void {
  // The paragraph `npm run manage -- on` wrote beside this settings file goes with the hooks.
  if (path.endsWith("settings.json") && setStanding(standingFile(dirname(path)), false)) console.log(`Removed the Mayor's standing instruction from ${standingFile(dirname(path))}`);
  if (environment && claudeMcp(environment, ["remove", MCP_NAME, "--scope", "user"])) console.log("Village tools unregistered");
  if (!existsSync(path)) return console.log(`Nothing to remove: ${path} does not exist`);
  const settings = read(path);
  const removed = strip(settings);
  if (settings.permissions?.allow?.includes(MCP_PERMISSION)) {
    settings.permissions.allow = settings.permissions.allow.filter((rule) => rule !== MCP_PERMISSION);
    if (settings.permissions.allow.length === 0) delete settings.permissions.allow;
    if (Object.keys(settings.permissions).length === 0) delete settings.permissions;
    if (removed === 0) write(path, settings);
  }
  if (removed === 0) return console.log(`No Agentville hooks in ${path}`);
  write(path, settings);
  console.log(`Removed ${removed} Agentville hooks from ${path}`);
}

function status(): void {
  for (const scope of ["project", "user"] as const) {
    const path = settingsPath(scope);
    const count = existsSync(path) ? countOurs(read(path)) : 0;
    console.log(`${scope.padEnd(7)} ${count > 0 ? `${count} hooks installed` : "not installed"}  (${path})`);
  }
  for (const environment of loadEnvironments()) {
    const path = join(environment.configDir, "settings.json");
    const count = existsSync(path) ? countOurs(read(path)) : 0;
    console.log(`env ${environment.id.padEnd(12)} ${count > 0 ? `${count} hooks installed` : "not installed"}  (${path})`);
  }
}

const [action, ...rest] = process.argv.slice(2);
const scopeIndex = rest.indexOf("--scope");
const scope = scopeIndex >= 0 ? rest[scopeIndex + 1] : undefined;
const envIndex = rest.indexOf("--env");
const env = envIndex >= 0 ? rest[envIndex + 1] : undefined;

if (action === "status") {
  status();
} else if ((action === "install" || action === "uninstall") && (env || scope === "project" || scope === "user")) {
  // `--scope user` also sets up communication when that config directory is a listed environment.
  const path = env ? join(environmentCalled(env).configDir, "settings.json") : settingsPath(scope as Scope);
  const environment = env ? environmentCalled(env) : scope === "user" ? loadEnvironments().find((candidate) => join(candidate.configDir, "settings.json") === path) : undefined;
  if (action === "install") install(path, environment);
  else uninstall(path, environment);
} else {
  console.error(
    "Usage: npm run hooks -- install|uninstall --scope project|user\n" +
      "       npm run hooks -- install|uninstall --env <id from agentville.local.json>\n" +
      "       npm run hooks -- status",
  );
  process.exit(1);
}
