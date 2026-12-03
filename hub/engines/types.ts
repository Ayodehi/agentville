// The engine seam: how sessions from engines other than Claude Code become villagers.
//
// Claude Code reaches the hub through its hooks, and the village's state
// machine (state.ts) is written in the words of those hooks. Another engine
// (Codex, OpenCode, ...) does not have to speak them: its adapter turns
// whatever that engine offers (a session file it writes, a plugin's event
// stream) into the small set of normalized events below. lower.ts then says
// each one in hook words, so every engine walks through the same state
// machine and Claude Code's own path is left exactly as it was.
//
// An adapter is watch-only: it reports what a session is doing. Answering a
// permission, sending a message or waking a session stays with Claude Code,
// which has the hooks for it.

/** Which engine runs a session. "claude" is Claude Code, the default. */
export type EngineName = string;

/**
 * What a tool call is for, which picks the building a villager walks to.
 * Adapters map their own tool names onto these; the engine's own name is kept
 * for the feed.
 */
export type ToolKind =
  | "read"
  | "edit"
  | "write"
  | "shell"
  | "search"
  | "find"
  | "web-search"
  | "web-fetch"
  | "spawn"
  | "plan"
  | "question"
  | "mcp"
  | "other";

/** The fields of a tool call the village can describe. All optional. */
export interface ToolInput {
  path?: string;
  command?: string;
  /** A short sentence saying what a shell command is for, if the engine gives one. */
  description?: string;
  pattern?: string;
  query?: string;
  url?: string;
  /** For an MCP tool: the server it belongs to. */
  server?: string;
}

interface Base {
  /** The engine's id for the session. Becomes the villager's id, so it must be a plain name. */
  session: string;
  /** Set when the event happens in a helper (a subagent or child session) of `session`. */
  agent?: string;
  /** The model the session is using, when the event says so. */
  model?: string;
}

export type EngineEvent =
  /** `quiet`: the session is already known, this only fills in its folder and title (no feed line, no change of state). */
  | (Base & { kind: "session-start"; cwd?: string; title?: string; resumed?: boolean; quiet?: boolean })
  | (Base & { kind: "session-end"; reason?: string })
  /** A turn began. `prompt` is what the user asked, when the engine says. */
  | (Base & { kind: "turn-start"; prompt?: string })
  /** The turn is over and the session waits for its next prompt. */
  | (Base & { kind: "turn-end"; reply?: string })
  | (Base & { kind: "tool-start"; call: string; tool: ToolKind; name: string; input?: ToolInput })
  | (Base & { kind: "tool-end"; call: string; tool: ToolKind; name: string; error?: string })
  /** The session is blocked on the user: a permission, or a question. */
  | (Base & { kind: "waiting"; reason: "permission" | "question"; message?: string; tool?: ToolKind; name?: string; input?: ToolInput })
  /** The user answered (or the request went away): it carries on. */
  | (Base & { kind: "resumed" })
  /** Something the agent said, kept for its status window. Changes nothing on the map. */
  | (Base & { kind: "reply"; text: string })
  /** Token use, for the status window. */
  | (Base & { kind: "usage"; contextTokens?: number; outputTokens?: number })
  | (Base & { kind: "subagent-start"; agent: string; type?: string; description?: string })
  | (Base & { kind: "subagent-stop"; agent: string });

/** Where an adapter's events go, and in which village. */
export interface EngineContext {
  engine: EngineName;
  /** Id of the environment (village) the villagers are shown in. */
  environment: string;
}
