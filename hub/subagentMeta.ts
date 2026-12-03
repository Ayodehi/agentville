// Reads a subagent's metadata file, which Claude Code writes next to its transcript:
//   <config>/projects/<project>/<sessionId>/subagents/agent-<agentId>.meta.json
// or, for agents run by a workflow:
//   .../subagents/workflows/<runId>/agent-<agentId>.meta.json
// The format is undocumented, so every failure here returns undefined and the
// hub falls back to showing the subagent under its session's main agent.

import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { SubagentMeta } from "./state.ts";

function subagentsDir(transcriptPath: string, sessionId: string): string {
  const dir = dirname(transcriptPath);
  // Some hooks may report the subagent's own transcript instead of the session's.
  return basename(dir) === "subagents" ? dir : join(dir, sessionId, "subagents");
}

/** Agents run by a workflow keep their files one level down: subagents/workflows/<runId>/. */
async function readFirst(root: string, file: string): Promise<string> {
  try {
    return await readFile(join(root, file), "utf8");
  } catch {
    const workflows = join(root, "workflows");
    for (const run of await readdir(workflows)) {
      try {
        return await readFile(join(workflows, run, file), "utf8");
      } catch {
        // not in this run
      }
    }
    throw new Error("metadata not found");
  }
}

export async function readSubagentMeta(
  transcriptPath: string | undefined,
  sessionId: string,
  agentId: string,
): Promise<SubagentMeta | undefined> {
  if (!transcriptPath) return undefined;
  try {
    const raw = JSON.parse(
      await readFirst(subagentsDir(transcriptPath, sessionId), `agent-${agentId}.meta.json`),
    ) as Record<string, unknown>;
    const text = (key: string): string | undefined =>
      typeof raw[key] === "string" && raw[key] ? (raw[key] as string) : undefined;
    return {
      description: text("description"),
      agentType: text("agentType"),
      toolUseId: text("toolUseId"),
    };
  } catch {
    return undefined;
  }
}
