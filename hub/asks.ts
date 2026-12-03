// What a villager is asking the user, held so the user can answer it from the
// village as well as from the terminal.
//
// When Claude Code is about to ask (for permission to use a tool, or a
// multiple-choice question), it runs the hook in hooks/ask.sh, which posts the
// request here and is kept waiting. The terminal's own prompt is shown all the
// while, and whichever is answered first counts: an answer from the village is
// handed back to the hook; an answer in the terminal is noticed from the
// session's next event, and the request here is closed.
//
// Plans are not answered here: a plan is a long document, read where it was
// written.

import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { clip, describeTool } from "../shared/describe.ts";
import type { AskQuestion, AskView } from "../shared/events.ts";

/** A request nobody has answered by then is dropped; the terminal's prompt is still there. */
export const ASK_KEEP_MS = 55 * 60_000;
/** A new tool call this long after the request means the agent has moved on; sooner, it is one of the same batch. */
const MOVED_ON_MS = 2000;
const DETAIL_LIMIT = 4000;
const FREE_TEXT_LIMIT = 2000;
/** Tools whose asking is not shown here. */
const NOT_HERE = new Set(["ExitPlanMode"]);

/** The part of a hook event this needs. */
export interface AskEvent {
  hook_event_name?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
  permission_suggestions?: unknown;
  cwd?: unknown;
}

interface Suggestion {
  type: string;
  [key: string]: unknown;
}

interface Held {
  view: AskView;
  input: Record<string, unknown>;
  /** Claude Code's own "do not ask again" choices that may be offered, in the order shown. */
  rules: Suggestion[];
}

/** What the user answered, as the page sends it. */
export type AskReply =
  | { allow: true; rule?: number }
  | { allow: false; message?: string }
  | { answers: Record<string, string[]> };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const WHERE: Record<string, string> = { session: "for this session", localSettings: "in this project, for you", projectSettings: "in this project, for everyone", userSettings: "in all your projects" };

/**
 * The "do not ask again" choice Claude Code suggested, in words, or null if it
 * is not one to offer from here. Only rules that allow a named tool, and the
 * switch to accepting edits, are offered: never a broader change of mode.
 */
export function describeRule(suggestion: unknown): string | null {
  if (!isRecord(suggestion)) return null;
  if (suggestion.type === "setMode") return suggestion.mode === "acceptEdits" ? "Allow, and accept edits without asking for this session" : null;
  if (suggestion.type !== "addRules" || suggestion.behavior !== "allow" || !Array.isArray(suggestion.rules) || suggestion.rules.length === 0) return null;
  const where = WHERE[String(suggestion.destination)];
  if (!where) return null;
  const rules: string[] = [];
  for (const rule of suggestion.rules) {
    if (!isRecord(rule) || typeof rule.toolName !== "string" || !rule.toolName) return null;
    rules.push(typeof rule.ruleContent === "string" && rule.ruleContent ? `${rule.toolName}(${clip(rule.ruleContent, 80)})` : rule.toolName);
  }
  return `Allow, and do not ask again for ${rules.join(", ")} ${where}`;
}

/** The questions of a multiple-choice request, or null if they are not as expected. */
export function readQuestions(input: unknown): AskQuestion[] | null {
  if (!isRecord(input) || !Array.isArray(input.questions) || input.questions.length === 0 || input.questions.length > 8) return null;
  const questions: AskQuestion[] = [];
  for (const raw of input.questions) {
    if (!isRecord(raw) || typeof raw.question !== "string" || !raw.question.trim() || !Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > 12) return null;
    const options: AskQuestion["options"] = [];
    for (const option of raw.options) {
      if (!isRecord(option) || typeof option.label !== "string" || !option.label.trim()) return null;
      options.push({ label: option.label, ...(typeof option.description === "string" && option.description ? { description: clip(option.description, 300) } : {}) });
    }
    if (questions.some((earlier) => earlier.question === raw.question)) return null; // answers are keyed by the question's words
    questions.push({ question: raw.question, ...(typeof raw.header === "string" && raw.header ? { header: clip(raw.header, 40) } : {}), multiSelect: raw.multiSelect === true, options });
  }
  return questions;
}

/** What a tool call would do, in full enough to decide on: the command, the file and what would be written. */
export function describeCall(tool: string, input: Record<string, unknown>): string {
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  let detail: string;
  if (tool === "Bash") detail = `${text(input.command)}${text(input.description) ? `\n\n# ${text(input.description)}` : ""}`;
  else if (tool === "Write") detail = `${text(input.file_path)}\n\n${text(input.content)}`;
  else if (tool === "Edit") detail = `${text(input.file_path)}\n\n- ${text(input.old_string)}\n+ ${text(input.new_string)}${input.replace_all === true ? "\n\n(every occurrence)" : ""}`;
  else if (tool === "WebFetch") detail = `${text(input.url)}${text(input.prompt) ? `\n\n${text(input.prompt)}` : ""}`;
  else detail = JSON.stringify(input, null, 2) ?? "";
  return detail.length > DETAIL_LIMIT ? `${detail.slice(0, DETAIL_LIMIT)}\n… (${detail.length - DETAIL_LIMIT} more characters, not shown)` : detail;
}

export class Asks {
  private held = new Map<string, Held>();

  /**
   * A villager is about to ask. Returns what to show, or null if this is not
   * something answered from the village (the terminal's prompt deals with it).
   */
  open(event: AskEvent, agentId: string, environment: string, now: number): AskView | null {
    this.expire(now);
    if (event.hook_event_name !== "PermissionRequest" || typeof event.tool_name !== "string" || !event.tool_name || NOT_HERE.has(event.tool_name)) return null;
    const input = isRecord(event.tool_input) ? event.tool_input : {};
    const tool = event.tool_name;
    const id = randomBytes(8).toString("hex");
    const base = { id, agentId, environment, tool, createdAt: now };
    let held: Held;
    if (tool === "AskUserQuestion") {
      const questions = readQuestions(input);
      if (!questions) return null;
      held = { view: { ...base, kind: "question", questions }, input, rules: [] };
    } else {
      const suggestions = Array.isArray(event.permission_suggestions) ? event.permission_suggestions : [];
      const offered = suggestions.map((suggestion) => ({ suggestion, label: describeRule(suggestion) })).filter((entry): entry is { suggestion: Suggestion; label: string } => entry.label !== null).slice(0, 4);
      held = {
        view: { ...base, kind: "permission", title: describeTool(tool, input, typeof event.cwd === "string" ? event.cwd : ""), detail: describeCall(tool, input), rules: offered.map((entry) => entry.label) },
        input,
        rules: offered.map((entry) => entry.suggestion),
      };
    }
    this.held.set(id, held);
    return held.view;
  }

  list(now: number): AskView[] {
    this.expire(now);
    return [...this.held.values()].map((held) => held.view);
  }

  has(id: string): boolean {
    return this.held.has(id);
  }

  /**
   * The user answers from the village. Returns the hook's output for Claude
   * Code, or a problem to tell the user. Answered, the request is closed.
   */
  answer(id: string, reply: unknown): { output: string } | { problem: string } {
    const held = this.held.get(id);
    if (!held) return { problem: "That is no longer being asked. It may have been answered in the terminal." };
    if (!isRecord(reply)) return { problem: "That answer could not be read." };
    let decision: Record<string, unknown>;
    if (held.view.kind === "question") {
      if (!isRecord(reply.answers)) return { problem: "Choose an answer to each question." };
      const answers: Record<string, string> = {};
      for (const question of held.view.questions ?? []) {
        const chosen = (reply.answers as Record<string, unknown>)[question.question];
        if (!Array.isArray(chosen) || chosen.length === 0 || !chosen.every((label) => typeof label === "string" && label.trim() !== "")) return { problem: `Choose an answer to "${clip(question.question, 60)}".` };
        const labels = (chosen as string[]).map((label) => label.trim());
        if (!question.multiSelect && labels.length > 1) return { problem: `"${clip(question.question, 60)}" takes one answer.` };
        // An answer that is not one of the choices is the user's own words.
        if (labels.some((label) => label.length > FREE_TEXT_LIMIT)) return { problem: "That answer is too long." };
        answers[question.question] = labels.join(", ");
      }
      decision = { behavior: "allow", updatedInput: { ...held.input, answers } };
    } else if (reply.allow === true) {
      const rule = Number.isInteger(reply.rule) ? held.rules[reply.rule as number] : null;
      if (reply.rule !== undefined && !rule) return { problem: "That choice is no longer offered." };
      decision = { behavior: "allow", updatedInput: held.input, ...(rule ? { updatedPermissions: [rule] } : {}) };
    } else if (reply.allow === false) {
      const message = typeof reply.message === "string" && reply.message.trim() ? clip(reply.message.trim(), FREE_TEXT_LIMIT) : "The user declined this from Agentville.";
      decision = { behavior: "deny", message };
    } else {
      return { problem: "That answer could not be read." };
    }
    this.held.delete(id);
    return { output: JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }) };
  }

  /** Close a request without answering it. Returns whether it was open. */
  close(id: string): boolean {
    return this.held.delete(id);
  }

  /**
   * The requests a later event from a session shows to be settled: the tool
   * ran or failed (so it was answered in the terminal), or the agent's turn or
   * session ended.
   */
  settledBy(event: AskEvent, agentId: string, sessionId: string, now: number): string[] {
    const name = event.hook_event_name;
    const settled: string[] = [];
    for (const [id, held] of this.held) {
      const sameAgent = held.view.agentId === agentId;
      const sameSession = held.view.agentId === sessionId || held.view.agentId.startsWith(`${sessionId}:`);
      if (name === "SessionEnd" ? sameSession : (name === "Stop" || name === "SubagentStop" || name === "UserPromptSubmit") && sameAgent) settled.push(id);
      // The agent moving on to another tool means this one was settled (refused in the terminal, most likely).
      else if (name === "PreToolUse" && sameAgent && now - held.view.createdAt > MOVED_ON_MS) settled.push(id);
      // The tool ran: it was allowed in the terminal. An answered question comes back with the answers added, so only its name is compared.
      else if ((name === "PostToolUse" || name === "PostToolUseFailure") && sameAgent && event.tool_name === held.view.tool && (held.view.kind === "question" || isDeepStrictEqual(isRecord(event.tool_input) ? event.tool_input : {}, held.input))) settled.push(id);
    }
    return settled;
  }

  /** Every request of an agent that has left. */
  of(agentId: string): string[] {
    return [...this.held.values()].filter((held) => held.view.agentId === agentId).map((held) => held.view.id);
  }

  private expire(now: number): void {
    for (const [id, held] of this.held) if (now - held.view.createdAt >= ASK_KEEP_MS) this.held.delete(id);
  }
}
