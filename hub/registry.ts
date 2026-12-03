// Reads Claude Code's own list of running sessions: <config dir>/sessions/<pid>.json.
// This covers sessions that started before the hub did, and sessions that exit
// without sending a SessionEnd hook.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Environment } from "./environments.ts";
import type { RegistrySession } from "./state.ts";

interface RegistryFile {
  pid?: number;
  sessionId?: string;
  cwd?: string;
  kind?: string;
  name?: string;
  status?: string;
  startedAt?: number;
  procStart?: string;
}

// pid -> start time as reported by ps, cached because it cannot change for a live pid.
const procStartCache = new Map<number, string>();

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** True when `pid` is running and is the same process the registry file describes. */
function isSameProcess(pid: number, procStart: string | undefined): boolean {
  try {
    process.kill(pid, 0);
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    if ((err as NodeJS.ErrnoException).code !== "EPERM") {
      procStartCache.delete(pid);
      return false;
    }
  }
  if (!procStart) return true;

  // Guard against a recycled pid. The registry records the start time in UTC.
  let actual = procStartCache.get(pid);
  if (actual === undefined) {
    try {
      actual = normalise(
        execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
          env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
          encoding: "utf8",
          timeout: 2000,
        }),
      );
      procStartCache.set(pid, actual);
    } catch {
      return true; // cannot check, so trust the pid
    }
  }
  return actual === normalise(procStart);
}

/** Sessions that are running right now, across every watched environment. */
export function readLiveSessions(environments: Environment[]): RegistrySession[] {
  const sessions = new Map<string, RegistrySession>();
  for (const environment of environments) {
    const dir = join(environment.configDir, "sessions");
    let files: string[];
    try {
      files = readdirSync(dir).filter((file) => /^\d+\.json$/.test(file));
    } catch {
      continue; // no sessions directory yet
    }
    for (const file of files) {
      try {
        const entry = JSON.parse(readFileSync(join(dir, file), "utf8")) as RegistryFile;
        if (!entry.pid || !entry.sessionId || !entry.cwd) continue;
        if (!isSameProcess(entry.pid, entry.procStart)) continue;
        sessions.set(entry.sessionId, {
          sessionId: entry.sessionId,
          environment: environment.id,
          interactive: entry.kind === "interactive",
          cwd: entry.cwd,
          name: entry.name,
          status: entry.status,
          startedAt: entry.startedAt,
        });
      } catch {
        // File mid-write or in an unexpected format: skip it this round.
      }
    }
  }
  return [...sessions.values()];
}
