import type { VisitView } from "./chronicle.ts";
import type { Activity } from "./activity.ts";
import type { BackgroundTask } from "./background.ts";

// Messages exchanged between the hub and the village page over WebSocket.
// Both sides import these types, so the protocol is defined in one place.

/** The port named in AGENTVILLE_PORT, if it is a usable one. The page never needs it: it talks to wherever it was served from. */
const portFromEnvironment = (): number | null => {
  const given = Number((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.AGENTVILLE_PORT);
  return Number.isInteger(given) && given > 0 && given < 65536 ? given : null;
};
export const HUB_PORT = portFromEnvironment() ?? 4747;
export const WS_PATH = "/ws";
export const HOOKS_PATH = "/hooks";

/** "resident" is a permanent resident the hub runs itself, such as the Mayor. */
export type AgentKind = "main" | "subagent" | "resident";
export type AgentStatus = "working" | "idle" | "waiting" | "done";

export interface AgentAction {
  tool: string;
  text: string;
  /** What kind of work it is, when the tool alone does not say (running tests, git, cloud...). */
  activity: Activity | null;
  startedAt: number;
}

/** One resident of the village: a main session agent or a subagent. */
export interface Agent {
  /** `sessionId` for a main agent, `sessionId:agentId` for a subagent. */
  id: string;
  sessionId: string;
  kind: AgentKind;
  /** e.g. "main", "Explore", "general-purpose". */
  agentType: string;
  name: string;
  /** What its project is called: the user's name for it, the Mayor's short name, or the folder's name. */
  project: string;
  /** Where that name came from. Absent means the folder. */
  projectSource?: "folder" | "mayor" | "user";
  cwd: string;
  parentId: string | null;
  status: AgentStatus;
  currentAction: AgentAction | null;
  /** Id of the Claude Code environment (config directory) its session runs under. */
  environment: string;
  /** For a permanent resident: the villager it is attending to just now. */
  visiting?: string | null;
  /** Work that colours its whole turn: "plan" in plan mode, "review" during a review. */
  focus: Activity | null;
  /** A short first name for a main session ("Bram"); null for helpers. */
  nickname: string | null;
  /** A short line the agent has posted about what it is working on. */
  statusLine: string | null;
  /** What it was asked to do: the latest prompt for a main agent, the summoning description for a helper. */
  task: string | null;
  /** Work it has left running behind it (a command, a monitor, a wake-up...). Absent when there is none. */
  background?: BackgroundTask[];
  /** Which engine runs it: "claude" (Claude Code), "codex", "opencode"... Absent means Claude Code. */
  engine?: string;
  /** The model it runs on, when known. */
  model?: string | null;
  startedAt: number;
  lastEventAt: number;
  endedAt: number | null;
}

/** Facts read from an agent's transcript on request, for its status window. Null when unknown. */
export interface AgentDetails {
  /** For a session: its tally in the Chronicle for this visit, and titles earned. */
  visit?: VisitView;
  model: string | null;
  /** Tokens in the context of its latest reply. */
  contextTokens: number | null;
  /** Output tokens across the whole transcript. */
  outputTokens: number;
  lastMessage: string | null;
  lastMessageAt: number | null;
  /** The latest prompt on record, for a session the hub has not seen prompted. */
  lastPrompt: string | null;
  /** For a permanent resident: its briefing, and what it has cost today. */
  briefing?: string;
  usage?: string;
  /** Notes it wants to keep that are waiting for the user to accept. */
  proposedNotes?: string;
  /** For the Messenger: what he may send through, and whether each is ready. */
  connections?: Array<{ id: string; label: string; on: boolean; detail: string }>;
  /** For the Messenger: who he believes you are on a service, awaiting your confirmation. */
  confirmIdentity?: { service: string; id: string; name: string };
  /** For the Messenger: messages he has drafted for other people, waiting for the user to send or drop. */
  outbox?: Array<{ id: string; service: string; kind: "person" | "channel"; toName: string; toId: string; found: string | null; isNew: boolean; text: string; state: "waiting" | "sending" | "unconfirmed" | "failed"; note: string | null }>;
  /** For the Messenger: what has gone out today. */
  sent?: Array<{ at: number; service: string; to: string; text: string }>;
  /** For the Mayor: what he does on a schedule, and what each last found. */
  tasks?: Array<{
    id: string;
    title: string;
    instruction: string;
    /** The schedule in words. */
    schedule: string;
    /** For a repeating task, how many minutes apart. */
    everyMinutes: number | null;
    /** When it next runs; null if it will not (off, held, or done). */
    next: number | null;
    tell: "noteworthy" | "always" | "never";
    enabled: boolean;
    /** Made after he had read outside sources: it does not run until the user keeps it. */
    awaiting: boolean;
    done: boolean;
    runs: number;
    last: { at: number; summary: string; noteworthy: boolean; failed: boolean } | null;
  }>;
  /** Messages it has drafted for villagers, waiting for the user to send or drop. */
  relays?: Array<{ id: string; toName: string; text: string; afterOutside: boolean }>;
  /** For a villager, where the Mayor may manage villagers: whether he is, has offered to, or was turned down. */
  manage?: { state: "none" | "offered" | "managing" | "declined"; nudges: number; note: string | null };
  /** For the Tinkerer: his issue list, unresolved first. */
  issues?: Array<{ id: string; title: string; status: "open" | "researching" | "suggested" | "resolved"; from: string; report: string; findings: string; fix: string; outside: boolean; seen: number; createdAt: number; updatedAt: number }>;
}

/** A message from the user to an agent, or mail from one agent to another. */
export interface Mail {
  id: number;
  /** Id of the main session it is for. */
  to: string;
  toName: string;
  from: { kind: "user" } | { kind: "agent"; id: string; name: string; project: string };
  text: string;
  environment: string;
  sentAt: number;
  /** When the recipient was handed it; null while it waits. */
  deliveredAt: number | null;
}

export type FeedKind =
  | "session"
  | "prompt"
  | "tool"
  | "error"
  | "spawn"
  | "finish"
  | "attention"
  | "said"
  | "mail"
  /** Something earned in the Chronicle: an achievement, a level, a title. */
  | "honour";

export interface FeedItem {
  id: number;
  ts: number;
  agentId: string;
  agentName: string;
  environment: string;
  kind: FeedKind;
  text: string;
}

/** One line of a villager's day, from the village record. */
/** One thing said in a session's conversation: by the user, or by the agent. */
export interface Turn {
  who: "user" | "agent";
  ts: number | null;
  text: string;
}

export interface HistoryItem {
  ts: number;
  kind: FeedKind | "wait" | "resume" | "reply";
  text: string;
  /** For "resume": how long the wait lasted. */
  seconds?: number;
}

/** Sent once when a page connects. */
export interface HelloMessage {
  type: "hello";
  hubVersion: string;
  startedAt: number;
}

/** Sent periodically so the page can show the hub is alive. */
export interface HeartbeatMessage {
  type: "heartbeat";
  now: number;
  clients: number;
}

/** One multiple-choice question a villager is asking. */
export interface AskQuestion {
  question: string;
  header?: string;
  multiSelect: boolean;
  options: Array<{ label: string; description?: string }>;
}

/** Something a villager is asking the user, which can be answered from the village or the terminal. */
export interface AskView {
  id: string;
  agentId: string;
  environment: string;
  createdAt: number;
  tool: string;
  kind: "permission" | "question";
  /** For a permission: what it wants to do, in a line, and in full. */
  title?: string;
  detail?: string;
  /** For a permission: "do not ask again" choices, as Claude Code suggested them. */
  rules?: string[];
  /** For a question. */
  questions?: AskQuestion[];
}

/** Full state, sent right after `hello`. */
export interface SnapshotMessage {
  type: "snapshot";
  /** The environments being watched, in the order they are configured. */
  /** Each is one Claude Code config folder; `folder` is that folder as the user would write it. */
  environments: Array<{ id: string; name: string; folder: string }>;
  agents: Agent[];
  feed: FeedItem[];
  mail: Mail[];
  /** What villagers are asking the user right now. */
  asks: AskView[];
}

export interface AgentUpsertMessage {
  type: "agent-upsert";
  agent: Agent;
}

export interface AgentRemoveMessage {
  type: "agent-remove";
  id: string;
}

export interface FeedItemMessage {
  type: "feed-item";
  item: FeedItem;
}

/** Mail was posted, or has just been delivered. */
export interface MailMessage {
  type: "mail";
  mail: Mail;
}

/** Something one agent sent another by Claude Code's own means, to be shown as a courier. */
export interface CourierMessage {
  type: "courier";
  from: string;
  to: string;
  environment: string;
}

/** A villager is asking the user something. */
export interface AskMessage {
  type: "ask";
  ask: AskView;
}

/** It was answered, here or in the terminal, or is no longer being asked. */
export interface AskClosedMessage {
  type: "ask-closed";
  id: string;
}

/**
 * Something to tell the user, for a page that has said it will show
 * notifications itself (so that clicking one opens the village).
 */
export interface NoticeMessage {
  type: "notice";
  id: number;
  title: string;
  body: string;
  /** Whom it is about, and where, so a click can go there. */
  agentId?: string;
  environment?: string;
}

/** What a page tells the hub: whether it will show notifications. Anything else it sends is ignored. */
export interface NotifierMessage {
  type: "notifier";
  on: boolean;
}

export type StateMessage = AgentUpsertMessage | AgentRemoveMessage | FeedItemMessage | MailMessage | CourierMessage | AskMessage | AskClosedMessage;

export type HubMessage = HelloMessage | HeartbeatMessage | SnapshotMessage | StateMessage | NoticeMessage;
