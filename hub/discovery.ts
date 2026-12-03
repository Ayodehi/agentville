// Which connector tools an environment has, by name.
//
// Nobody can know in advance what another person's connectors are called, so
// the hub finds out: it starts a small session under the environment's own
// login whose only tool is tool search, and asks it to search for every
// connector. A hook hands each search's result straight to the hub, so the
// names come from Claude Code itself and not from what the model says. A gate
// refuses every other tool, so the session can look but not touch.
//
// The list is names only, kept in <config dir>/agentville/tools.json.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GATE_CURL, gateAnswer } from "./residents.ts";

export interface ToolList {
  /** When the list was last refreshed in full, or null if never. */
  at: number | null;
  /** How many tools Claude Code said there were to find, for comparison. */
  total: number | null;
  /** Connector (server) name -> full tool names, sorted. */
  servers: Record<string, string[]>;
}

export const toolsFile = (configDir: string): string => join(configDir, "agentville", "tools.json");
export const STALE_AFTER_MS = 24 * 3600_000;

/** The village's own servers are not connectors. */
const NOT_CONNECTORS = new Set(["mayor", "messenger", "agentville"]);
const TOOL_NAME = /^mcp__(.+?)__(.+)$/;

/** The connector tool names in one tool search result, however it is shaped, and the total it reports. */
export function toolNamesIn(payload: unknown): { names: string[]; total: number | null } {
  const names = new Set<string>();
  let total: number | null = null;
  const walk = (value: unknown, depth: number): void => {
    if (depth > 6) return;
    if (typeof value === "string") {
      for (const name of value.match(/mcp__[A-Za-z0-9_-]+/g) ?? []) {
        const parts = name.match(TOOL_NAME);
        if (parts && !NOT_CONNECTORS.has(parts[1]!)) names.add(name);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (typeof value === "object" && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        if (key === "total_deferred_tools" && typeof item === "number") total = item;
        else if (key !== "query") walk(item, depth + 1);
      }
    }
  };
  walk(payload, 0);
  return { names: [...names], total };
}

function group(names: Iterable<string>): Record<string, string[]> {
  const servers: Record<string, string[]> = {};
  for (const name of names) {
    const parts = name.match(TOOL_NAME);
    if (parts && !NOT_CONNECTORS.has(parts[1]!)) (servers[parts[1]!] ??= []).push(name);
  }
  for (const list of Object.values(servers)) list.sort();
  return Object.fromEntries(Object.entries(servers).sort(([a], [b]) => a.localeCompare(b)));
}

/** One environment's tool list, with the refresh that may be under way. */
export class ToolLists {
  private known: ToolList = { at: null, total: null, servers: {} };
  /** Names gathered by the refresh in progress. */
  private gathering: { names: Set<string>; total: number | null } | null = null;

  constructor(private file: string | null = null) {
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<ToolList>;
      const names = Object.values(saved.servers ?? {}).flat().filter((name): name is string => typeof name === "string" && name.length < 200);
      this.known = { at: typeof saved.at === "number" ? saved.at : null, total: typeof saved.total === "number" ? saved.total : null, servers: group(names) };
    } catch {
      // none yet
    }
  }

  get list(): ToolList {
    return this.known;
  }

  get refreshing(): boolean {
    return this.gathering !== null;
  }

  stale(now: number): boolean {
    return this.known.at === null || now - this.known.at > STALE_AFTER_MS;
  }

  begin(): void {
    this.gathering = { names: new Set(), total: null };
  }

  /** A search result from the refresh in progress. */
  report(payload: unknown): void {
    if (!this.gathering) return;
    const { names, total } = toolNamesIn(payload);
    for (const name of names) this.gathering.names.add(name);
    if (total !== null) this.gathering.total = Math.max(this.gathering.total ?? 0, total);
  }

  /** The refresh is over. What it found replaces the list; if it found nothing, the old list is kept. Returns how many tools it found. */
  finish(now: number): number {
    const found = this.gathering;
    this.gathering = null;
    if (!found || found.names.size === 0) return 0;
    this.known = { at: now, total: found.total, servers: group(found.names) };
    this.save();
    return found.names.size;
  }

  /** A tool seen in use (at a gate) that the list does not have yet. */
  add(name: string): void {
    const parts = name.match(TOOL_NAME);
    if (!parts || NOT_CONNECTORS.has(parts[1]!) || name.length >= 200 || this.known.servers[parts[1]!]?.includes(name)) return;
    this.known = { ...this.known, servers: group([...Object.values(this.known.servers).flat(), name]) };
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(this.file, `${JSON.stringify(this.known, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error("tool list:", (error as Error).message);
    }
  }
}

export const DISCOVERY_PROMPT = `You are taking an inventory of tool names. Use only ToolSearch, always with max_results 1000.
Step 1. Call ToolSearch with each of these queries: "claude", "get", "list", "search", "create", "read", "send", "update".
Step 2. Tools are named mcp__<server>__<tool>. From everything returned so far, work out every distinct <server>.
Step 3. For each server, call ToolSearch with the query "+<word>", where <word> is one lower-case word that appears in that server's name and in no other server's name where possible (for mcp__claude_ai_Slack__x use "+slack"). If a server's search returns nothing, try another of its words.
Step 4. If step 3 revealed servers you had not seen, do step 3 for them too.
Then reply with only the word done. Never call any other tool.`;

/** What the discovery session's gate answers: tool search and nothing else. */
export const discoveryGate = (tool: string): string => gateAnswer(tool === "ToolSearch");

/** The command line for the discovery session. If the gate cannot be reached, every call is refused. */
export function discoveryArgs(launch: { model: string; gateUrl: string; reportUrl: string }): string[] {
  const post = GATE_CURL;
  return [
    "-p",
    "--settings",
    JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `${post} '${launch.gateUrl}' || echo '${gateAnswer(false)}'` }] }],
        PostToolUse: [{ matcher: "ToolSearch", hooks: [{ type: "command", command: `${post} '${launch.reportUrl}' >/dev/null 2>&1 || true` }] }],
      },
    }),
    "--tools",
    "ToolSearch",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--model",
    launch.model,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
  ];
}
