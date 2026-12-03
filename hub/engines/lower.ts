// Says a normalized engine event in the words of a Claude Code hook, so the
// village's one state machine (state.ts) can apply it. Pure: no I/O.

import type { HookEvent } from "../state.ts";
import type { EngineEvent, ToolInput, ToolKind } from "./types.ts";

/** The Claude Code tool whose building and wording fit a kind of call, and its input in that tool's terms. */
export function claudeTool(kind: ToolKind, name: string, input: ToolInput = {}): { tool: string; input: Record<string, unknown> } {
  switch (kind) {
    case "read":
      return { tool: "Read", input: { file_path: input.path } };
    case "edit":
      return { tool: "Edit", input: { file_path: input.path } };
    case "write":
      return { tool: "Write", input: { file_path: input.path } };
    case "shell":
      return { tool: "Bash", input: { command: input.command, ...(input.description ? { description: input.description } : {}) } };
    case "search":
      return { tool: "Grep", input: { pattern: input.pattern } };
    case "find":
      return { tool: "Glob", input: { pattern: input.pattern } };
    case "web-search":
      return { tool: "WebSearch", input: { query: input.query } };
    case "web-fetch":
      return { tool: "WebFetch", input: { url: input.url } };
    case "spawn":
      return { tool: "Task", input: { description: input.description } };
    case "question":
      return { tool: "AskUserQuestion", input: {} };
    case "mcp": {
      const plain = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, "_");
      return { tool: `mcp__${plain(input.server ?? "mcp")}__${plain(name)}`, input: {} };
    }
    default:
      return { tool: name || "tool", input: {} };
  }
}

/**
 * The hook event a normalized event amounts to, or null for one that is not a
 * state change (a reply, token use, a resume: see ingest.ts).
 */
export function toHookEvent(event: EngineEvent): HookEvent | null {
  const base = { session_id: event.session, ...(event.agent ? { agent_id: event.agent } : {}) };
  switch (event.kind) {
    case "session-start":
      // A quiet start is said as Claude Code's mid-session SessionStart (after compaction): it changes nothing but the folder.
      return { ...base, hook_event_name: "SessionStart", source: event.quiet ? "compact" : event.resumed ? "resume" : "startup", ...(event.cwd ? { cwd: event.cwd } : {}), ...(event.title ? { session_title: event.title } : {}), ...(event.model ? { model: event.model } : {}) };
    case "session-end":
      return { ...base, hook_event_name: "SessionEnd", ...(event.reason ? { reason: event.reason } : {}) };
    case "turn-start":
      return { ...base, hook_event_name: "UserPromptSubmit", ...(event.prompt ? { prompt: event.prompt } : {}) };
    case "turn-end":
      return { ...base, hook_event_name: "Stop" };
    case "tool-start": {
      const { tool, input } = claudeTool(event.tool, event.name, event.input);
      return { ...base, hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: event.call };
    }
    case "tool-end": {
      const { tool } = claudeTool(event.tool, event.name);
      return event.error !== undefined
        ? { ...base, hook_event_name: "PostToolUseFailure", tool_name: tool, tool_use_id: event.call, error: event.error }
        : { ...base, hook_event_name: "PostToolUse", tool_name: tool, tool_use_id: event.call };
    }
    case "waiting": {
      if (event.reason === "question") {
        return { ...base, hook_event_name: "Notification", notification_type: "elicitation_dialog", message: event.message ?? "Asking you a question" };
      }
      const { tool, input } = claudeTool(event.tool ?? "other", event.name ?? "a tool", event.input);
      return { ...base, hook_event_name: "PermissionRequest", tool_name: tool, tool_input: input };
    }
    case "subagent-start":
      return { ...base, hook_event_name: "SubagentStart", agent_id: event.agent, agent_type: event.type ?? "agent" };
    case "subagent-stop":
      return { ...base, hook_event_name: "SubagentStop", agent_id: event.agent };
    default:
      return null;
  }
}
