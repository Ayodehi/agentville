// The village's upkeep checks: things that quietly stop working and are
// otherwise only discovered by something failing. None of this needs a model.
// Each check returns findings; the Tinkerer keeps them as issues, raises each
// once, and closes it when the check passes again.

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface Finding {
  /** Which check and what about, e.g. "connector:claude.ai Gmail". Stable, so it is raised once. */
  key: string;
  title: string;
  report: string;
}

export type ConnectorState = "connected" | "needs-sign-in" | "failed" | "not-set-up" | "unknown";

/** Read the output of `claude mcp list`: one connector a line, "name: where - mark status". */
export function readConnectorList(text: string): Record<string, ConnectorState> {
  const found: Record<string, ConnectorState> = {};
  for (const line of text.split("\n")) {
    const at = line.lastIndexOf(" - ");
    const colon = line.indexOf(": ");
    if (at < 0 || colon < 0 || colon > at) continue;
    const name = line.slice(0, colon).trim();
    const status = line.slice(at + 3).toLowerCase();
    if (!name || name.length > 80) continue;
    found[name] = /needs auth|sign.?in|log.?in/.test(status) ? "needs-sign-in" : /not configured/.test(status) ? "not-set-up" : /fail|error|unreachable|timed? ?out/.test(status) ? "failed" : /connected/.test(status) ? "connected" : "unknown";
  }
  return found;
}

/**
 * Which connectors have stopped working. Only one that has been seen working
 * counts: most environments list connectors that were never set up, and those
 * are not problems. `lost` is the memory of ones that went bad, so each stays
 * a finding until it is seen working again.
 */
export function connectorFindings(before: { seen: Record<string, ConnectorState>; lost: string[] }, now: Record<string, ConnectorState>): { findings: Finding[]; lost: string[] } {
  const lost = new Set(before.lost.filter((name) => name in now && now[name] !== "connected"));
  for (const [name, state] of Object.entries(now)) if (state !== "connected" && before.seen[name] === "connected") lost.add(name);
  const findings = [...lost].sort().map((name) => ({
    key: `connector:${name}`,
    title: `${name} ${now[name] === "needs-sign-in" ? "needs signing in again" : "has stopped connecting"}`,
    report:
      now[name] === "needs-sign-in"
        ? `The connector "${name}" was working and now needs authentication. Until it is signed in again, lookups and tasks that use it read nothing. To fix: in a Claude Code session in this environment, run /mcp and re-authenticate it.`
        : `The connector "${name}" was working and now reports: ${now[name]}. Check it with /mcp in a Claude Code session in this environment.`,
  }));
  return { findings, lost: [...lost].sort() };
}

/**
 * Whether Agentville's hooks are in an environment's Claude Code settings, and
 * are this copy's and this version's. `settings` is the file's text, or null
 * if there is none.
 */
export function hookFindings(settings: string | null, repoRoot: string, installCommand: string): Finding[] {
  const commands: string[] = [];
  try {
    const hooks = (JSON.parse(settings ?? "{}") as { hooks?: Record<string, Array<{ hooks?: Array<{ command?: unknown }> }>> }).hooks ?? {};
    for (const groups of Object.values(hooks)) for (const group of groups ?? []) for (const hook of group.hooks ?? []) if (typeof hook.command === "string") commands.push(hook.command.replace(/^['"]|['"]$/g, ""));
  } catch {
    return [{ key: "hooks:unreadable", title: "Claude Code's settings file could not be read", report: "This environment's settings.json is not valid JSON, so its hooks could not be checked. Claude Code itself may be ignoring it." }];
  }
  const ours = (script: string): boolean => commands.includes(join(repoRoot, "hooks", script));
  const elsewhere = commands.some((command) => /\/hooks\/forward\.sh$/.test(command) && command !== join(repoRoot, "hooks", "forward.sh"));
  if (!ours("forward.sh")) {
    return [
      elsewhere
        ? { key: "hooks:elsewhere", title: "Hooks point at another copy of Agentville", report: `This environment's hooks run a copy of Agentville in a different folder, so this village may not hear from its sessions. To fix, from this folder run: ${installCommand}` }
        : { key: "hooks:missing", title: "Hooks are not installed", report: `Agentville's hooks are not in this environment's Claude Code settings, so its sessions will not appear. To fix, run: ${installCommand}` },
    ];
  }
  if (!ours("ask.sh")) {
    return [{ key: "hooks:old", title: "Hooks are from an older version", report: `The hooks installed here predate answering from the village, so permission prompts and questions will not appear in it. To fix, run: ${installCommand} and start new sessions.` }];
  }
  return [];
}

/** Claude Code's own warning that the sign-in is about to end, as a finding. */
export function signInFindings(warning: string | undefined, configDir: string): Finding[] {
  if (!warning) return [];
  const prefix = resolve(configDir) === join(homedir(), ".claude") ? "" : `CLAUDE_CONFIG_DIR=${configDir} `;
  return [
    {
      key: "sign-in:ending",
      title: "This environment's Claude sign-in is ending soon",
      report: `Claude Code says: "${warning}" When it ends, the residents here stop working, since they run under this sign-in. To fix, sign in again yourself: ${prefix}claude auth login`,
    },
  ];
}

/** Ask Claude Code which connectors this environment has and how each is doing. Null if it could not be asked. */
export function listConnectors(configDir: string): Promise<Record<string, ConnectorState> | null> {
  return new Promise((done) => {
    const env = { ...process.env };
    if (resolve(configDir) === join(homedir(), ".claude")) delete env.CLAUDE_CONFIG_DIR;
    else env.CLAUDE_CONFIG_DIR = configDir;
    for (const key of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID"]) delete env[key];
    execFile("claude", ["mcp", "list"], { env, timeout: 90_000, maxBuffer: 1_000_000 }, (error, stdout) => {
      const found = readConnectorList(stdout ?? "");
      done(error && Object.keys(found).length === 0 ? null : found);
    });
  });
}
