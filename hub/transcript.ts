// Reads what hook events do not carry - model, token use, the agent's latest
// words - from its transcript file. The format is undocumented, so every line
// that does not look as expected is skipped and missing facts stay null.

import { open, readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { AgentDetails, Turn } from "../shared/events.ts";
import { promptTask } from "./state.ts";

const MESSAGE_LIMIT = 700;

export interface Summary extends AgentDetails {
  /** The reply whose output tokens were last counted; one reply can span several lines. */
  lastMessageId: string | null;
  lastMessageOutput: number;
}

export const emptySummary = (): Summary => ({
  model: null,
  contextTokens: null,
  outputTokens: 0,
  lastMessage: null,
  lastMessageAt: null,
  lastPrompt: null,
  lastMessageId: null,
  lastMessageOutput: 0,
});

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Fold more transcript lines into a summary. */
export function summarise(lines: string[], summary: Summary = emptySummary()): Summary {
  for (const line of lines) {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    // The same rule as the villager's task, so the two agree after a restart.
    const asked = record?.type === "last-prompt" && typeof record.lastPrompt === "string" ? promptTask(record.lastPrompt) : null;
    if (asked) {
      const prompt = asked.replace(/\s+/g, " ").trim();
      summary.lastPrompt = prompt.length > 240 ? `${prompt.slice(0, 239)}…` : prompt;
      continue;
    }
    if (record?.type !== "assistant" || typeof record.message !== "object" || record.message === null) continue;
    const message = record.message as Record<string, unknown>;
    if (typeof message.model === "string" && !message.model.startsWith("<")) summary.model = message.model;

    const usage = message.usage as Record<string, unknown> | undefined;
    if (usage && typeof usage === "object") {
      summary.contextTokens =
        count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens);
      // A reply written as several lines repeats its usage; count each reply once.
      const id = typeof message.id === "string" ? message.id : null;
      const output = count(usage.output_tokens);
      if (id !== null && id === summary.lastMessageId) {
        summary.outputTokens += output - summary.lastMessageOutput;
      } else {
        summary.outputTokens += output;
      }
      summary.lastMessageId = id;
      summary.lastMessageOutput = output;
    }

    if (Array.isArray(message.content)) {
      const text = message.content
        .filter((block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string")
        .map((block) => block.text.trim())
        .filter(Boolean)
        .join("\n\n");
      if (text) {
        summary.lastMessage = text.length > MESSAGE_LIMIT ? `${text.slice(0, MESSAGE_LIMIT - 1)}…` : text;
        summary.lastMessageAt = typeof record.timestamp === "string" ? Date.parse(record.timestamp) || null : null;
      }
    }
  }
  return summary;
}

interface Tail {
  offset: number;
  partial: string;
  summary: Summary;
}
const tails = new Map<string, Tail>();

/** The summary for a transcript file, reading only what was added since the last call. */
export async function readDetails(path: string): Promise<AgentDetails | null> {
  try {
    const { size } = await stat(path);
    let tail = tails.get(path);
    if (!tail || size < tail.offset) tail = { offset: 0, partial: "", summary: emptySummary() };
    if (size > tail.offset) {
      const file = await open(path, "r");
      try {
        const buffer = Buffer.alloc(size - tail.offset);
        await file.read(buffer, 0, buffer.length, tail.offset);
        const lines = (tail.partial + buffer.toString("utf8")).split("\n");
        tail.partial = lines.pop() ?? ""; // a line still being written
        tail.offset = size;
        summarise(lines, tail.summary);
      } finally {
        await file.close();
      }
    }
    tails.set(path, tail);
    const { lastMessageId: _id, lastMessageOutput: _output, ...details } = tail.summary;
    return details;
  } catch {
    return null;
  }
}

const TURN_LIMIT = 8000;
/** How much of the end of a transcript is read for a conversation: enough for many turns, without loading a whole long session. */
const CONVERSATION_BYTES = 6_000_000;

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string")
          .map((block) => block.text.trim())
          .filter(Boolean)
          .join("\n\n")
      : "";

/**
 * The conversation in some transcript lines: what the user typed and what the
 * agent said, oldest first. Tool calls and their results, the harness's own
 * notes and summaries of earlier context are left out. Everything the agent
 * says between two of the user's messages is one turn.
 */
export function conversation(lines: string[], limit = 40): Turn[] {
  const turns: Turn[] = [];
  for (const line of lines) {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if ((record?.type !== "user" && record?.type !== "assistant") || typeof record.message !== "object" || record.message === null) continue;
    if (record.isMeta === true || record.isCompactSummary === true || record.toolUseResult !== undefined) continue;
    const text = textOf((record.message as Record<string, unknown>).content).trim();
    // Text beginning with a tag is the harness speaking (a command's wrapper, a reminder), not the user.
    if (!text || (record.type === "user" && /^</.test(text))) continue;
    const ts = typeof record.timestamp === "string" ? Date.parse(record.timestamp) || null : null;
    const last = turns[turns.length - 1];
    if (record.type === "assistant" && last?.who === "agent") {
      last.text = `${last.text}\n\n${text}`;
      last.ts = ts ?? last.ts;
    } else {
      turns.push({ who: record.type === "user" ? "user" : "agent", ts, text });
    }
  }
  return turns.slice(-limit).map((turn) => (turn.text.length > TURN_LIMIT ? { ...turn, text: `${turn.text.slice(0, TURN_LIMIT - 1)}…` } : turn));
}

/** The recent conversation in a transcript file, or null if it cannot be read. */
export async function readConversation(path: string, limit = 40): Promise<Turn[] | null> {
  try {
    const { size } = await stat(path);
    const start = Math.max(0, size - CONVERSATION_BYTES);
    const file = await open(path, "r");
    try {
      const buffer = Buffer.alloc(size - start);
      await file.read(buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8").split("\n");
      if (start > 0) lines.shift(); // the first line is cut short
      return conversation(lines, limit);
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

/** Where a subagent's own transcript is, given its session's (or its own) transcript path. */
export async function subagentTranscript(transcriptPath: string, sessionId: string, agentId: string): Promise<string | null> {
  const dir = dirname(transcriptPath);
  const root = basename(dir) === "subagents" ? dir : join(dir, sessionId, "subagents");
  const file = `agent-${agentId}.jsonl`;
  const candidates = [join(root, file)];
  try {
    for (const run of await readdir(join(root, "workflows"))) candidates.push(join(root, "workflows", run, file));
  } catch {
    // no workflow runs
  }
  for (const candidate of candidates) {
    try {
      await stat(candidate);
      return candidate;
    } catch {
      // try the next
    }
  }
  return null;
}
