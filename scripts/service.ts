// Starts the hub at login, so the village is there without a terminal left
// open. Linux only for now: a systemd user service.
//
//   npm run service -- install     write the unit, enable it and start the hub
//   npm run service -- uninstall   stop the hub, disable and remove the unit
//   npm run service -- status
//
// The unit runs this folder with the node that ran this command. If you move
// the folder or change node versions, run install again.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SERVICE_NAME, carriedSettings, servicePath, stableNode, unitFile, unitPath } from "../hub/loginService.ts";
import { type ServiceHost, installService, uninstallService } from "../hub/serviceActions.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

/** `systemctl --user ...`: whether it succeeded, and what it printed. */
function systemctl(args: string[], quiet = false): { ok: boolean; out: string } {
  try {
    return { ok: true, out: execFileSync("systemctl", ["--user", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", quiet ? "ignore" : "inherit"] }).trim() };
  } catch (error) {
    // is-active and is-enabled answer through their exit code, and still print the state.
    const out = (error as { stdout?: unknown }).stdout;
    return { ok: false, out: typeof out === "string" ? out.trim() : "" };
  }
}

/** The user manager's own environment, which is where it takes XDG_CONFIG_HOME from, not this shell's. */
function managerEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const shown = systemctl(["show-environment"], true);
  if (!shown.ok) return env;
  for (const line of shown.out.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) env[line.slice(0, at)] = line.slice(at + 1);
  }
  return env;
}

const realpathOrNull = (file: string): string | null => {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
};

const file = unitPath(managerEnvironment(), homedir());

const host: ServiceHost = {
  systemctl,
  writeUnit(text) {
    mkdirSync(dirname(file), { recursive: true });
    const partial = `${file}.tmp`;
    writeFileSync(partial, text);
    renameSync(partial, file);
  },
  removeUnit: () => rmSync(file, { force: true }),
  unitExists: () => existsSync(file),
  sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  log: (line) => console.log(line),
  warn: (line) => console.error(line),
};

function install(): void {
  const { node, transient } = stableNode(process.execPath, process.env.PATH, realpathOrNull);
  if (transient) {
    console.warn(`Note: node is running from ${dirname(process.execPath)}, which a Nix garbage collection or upgrade can remove.`);
    console.warn("If the hub stops starting later, install node in your profile (or system packages) and run this again.");
  }
  const settings = carriedSettings(process.env);
  const text = unitFile({ node, repoRoot, path: servicePath(process.env.PATH, dirname(node)), port: process.env.AGENTVILLE_PORT, settings });
  for (const [name, value] of Object.entries(settings)) console.log(`  with ${name}=${value}, as set here now`);
  process.exit(installService(host, text, file));
}

function uninstall(): void {
  process.exit(uninstallService(host, file));
}

function status(): void {
  if (!existsSync(file)) return console.log(`not installed  (${file})`);
  const active = systemctl(["is-active", SERVICE_NAME], true).out || "unknown";
  const enabled = systemctl(["is-enabled", SERVICE_NAME], true).out || "unknown";
  const runs = /^ExecStart=(.*)$/m.exec(readFileSync(file, "utf8"))?.[1] ?? "?";
  console.log(`installed, ${enabled}, ${active}  (${file})`);
  console.log(`runs: ${runs}`);
}

const action = process.argv[2];
if (process.platform !== "linux") {
  console.error("Starting at login is only built for Linux so far (systemd). On macOS, leave `npm start` running in a terminal.");
  process.exit(1);
}
if (action === "install") install();
else if (action === "uninstall") uninstall();
else if (action === "status") status();
else {
  console.error("Usage: npm run service -- install|uninstall|status");
  process.exit(1);
}
