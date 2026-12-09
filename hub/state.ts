// The hub's model of who is alive and what they are doing.
// No I/O here: every function is driven by its arguments, so it can be tested
// by replaying recorded hook events.

import { basename } from "node:path";
import { actionActivity, helperFocus, promptStartsReview } from "../shared/activity.ts";
import { BACKGROUND_LIMIT, launched, liveBackground, readNotification, stoppedTask, type BackgroundTask } from "../shared/background.ts";
import { clip, describeTool, isSpawnTool } from "../shared/describe.ts";
import { cleanName, labelOf, pickName } from "../shared/names.ts";
import type {
  Agent,
  AgentAction,
  AgentStatus,
  FeedItem,
  FeedKind,
  StateMessage,
} from "../shared/events.ts";

export const FEED_LIMIT = 500;
/** How long a finished subagent stays visible before it is removed. */
export const DONE_LINGER_MS = 60_000;
/** A subagent that never reported finishing is removed after this long without events. */
export const SUBAGENT_STALE_MS = 30 * 60_000;
/** Hooks are separate processes, so events this close together may arrive out of order. */
export const REORDER_WINDOW_MS = 2_000;
/** A registry "idle" overrides a hook-derived "working" once the session has been quiet this long. */
export const REGISTRY_IDLE_AFTER_MS = 10_000;
/** A prompt this close before a wake-up's time is taken to be that wake-up. */
const WAKEUP_SLACK_MS = 5_000;
const FINISHED_TOOLS_LIMIT = 500;

/** A Claude Code hook payload. Only the fields the hub reads are listed. */
export interface HookEvent {
  hook_event_name: string;
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  session_title?: string;
  source?: string;
  reason?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_use_id?: string;
  tool_response?: unknown;
  error?: unknown;
  message?: string;
  notification_type?: string;
  permission_mode?: string;
  /** The model the session runs on. Claude Code sends it with SessionStart. */
  model?: string;
}

/** Contents of a subagent's `.meta.json`, read by the hub when available. */
export interface SubagentMeta {
  description?: string;
  agentType?: string;
  toolUseId?: string;
}

interface ActiveTool extends AgentAction {
  toolUseId: string;
}

export interface HubState {
  agents: Map<string, Agent>;
  feed: FeedItem[];
  /** Tool calls in flight per agent, oldest first. */
  activeTools: Map<string, ActiveTool[]>;
  /** tool_use_id of a spawn call -> id of the agent that made it. */
  spawnCallers: Map<string, string>;
  /** Recently finished tool_use_ids, so a late PreToolUse is not shown as still running. */
  finishedTools: Set<string>;
  /** Sessions that have sent at least one hook; others are tracked from the registry alone. */
  hooked: Set<string>;
  /** Session id -> id of the environment it runs under, set by the hub before a session is first seen. */
  sessionEnvironment: Map<string, string>;
  /** Session id -> the short name it was given or renamed to. Kept across hub restarts by the hub. */
  nicknames: Map<string, string>;
  /** Set by the hub: what a project folder is called in an environment. Without it, the folder's own name. */
  projectName?: (environment: string, cwd: string) => { name: string; source: "folder" | "mayor" | "user" };
  /** Main sessions whose current turn is a review. */
  reviewing: Set<string>;
  /** Subagent id -> tool_use_id of the spawn call that created it. */
  spawnedBy: Map<string, string>;
  /** When each agent last entered "waiting". */
  waitingSince: Map<string, number>;
  /** Session id -> the engine running it and its model, for sessions not run by Claude Code (see engines/). */
  sessionEngine: Map<string, { engine: string; model: string | null }>;
  nextFeedId: number;
}

export function createState(): HubState {
  return {
    agents: new Map(),
    feed: [],
    activeTools: new Map(),
    spawnCallers: new Map(),
    finishedTools: new Set(),
    hooked: new Set(),
    sessionEnvironment: new Map(),
    nicknames: new Map(),
    reviewing: new Set(),
    spawnedBy: new Map(),
    waitingSince: new Map(),
    sessionEngine: new Map(),
    nextFeedId: 1,
  };
}

export function subagentKey(sessionId: string, agentId: string): string {
  return `${sessionId}:${agentId}`;
}

function pushFeed(
  state: HubState,
  out: StateMessage[],
  agent: Agent,
  kind: FeedKind,
  text: string,
  now: number,
): void {
  const item: FeedItem = {
    id: state.nextFeedId++,
    ts: now,
    agentId: agent.id,
    agentName: labelOf(agent),
    environment: agent.environment,
    kind,
    text,
  };
  state.feed.push(item);
  if (state.feed.length > FEED_LIMIT) state.feed.splice(0, state.feed.length - FEED_LIMIT);
  out.push({ type: "feed-item", item });
}

function upsert(out: StateMessage[], agent: Agent): void {
  out.push({ type: "agent-upsert", agent: { ...agent } });
}

const upsertAll = (out: StateMessage[], agents: Agent[]): void => agents.forEach((agent) => upsert(out, agent));

function projectOf(state: HubState, environment: string, cwd: string): { name: string; source: "folder" | "mayor" | "user" } {
  return state.projectName?.(environment, cwd) ?? { name: cwd ? basename(cwd) : "", source: "folder" };
}

/** A project has been renamed: everyone working in that folder, and their helpers, take the new name. */
export function renameProject(state: HubState, environment: string, cwd: string): StateMessage[] {
  const out: StateMessage[] = [];
  const mains = new Set<string>();
  for (const agent of state.agents.values()) if (agent.kind === "main" && agent.environment === environment && agent.cwd === cwd) mains.add(agent.id);
  const { name, source } = projectOf(state, environment, cwd);
  for (const agent of state.agents.values()) {
    if (!mains.has(agent.sessionId) || agent.kind === "resident" || (agent.project === name && agent.projectSource === source)) continue;
    // A session still called by its old project name follows it.
    if (agent.kind === "main" && agent.name === agent.project) agent.name = name;
    agent.project = name;
    agent.projectSource = source;
    out.push({ type: "agent-upsert", agent: { ...agent } });
  }
  return out;
}

function ensureMain(state: HubState, sessionId: string, cwd: string | undefined, now: number): Agent {
  let agent = state.agents.get(sessionId);
  if (!agent) {
    const dir = cwd ?? "";
    const environment = state.sessionEnvironment.get(sessionId) ?? "default";
    const project = projectOf(state, environment, dir);
    let nickname = state.nicknames.get(sessionId);
    if (!nickname) {
      const taken = [...state.agents.values()].map((other) => other.nickname ?? "");
      nickname = pickName(sessionId, taken);
      state.nicknames.set(sessionId, nickname);
    }
    agent = {
      id: sessionId,
      sessionId,
      kind: "main",
      agentType: "main",
      name: project.name || sessionId.slice(0, 8),
      project: project.name,
      projectSource: project.source,
      cwd: dir,
      parentId: null,
      status: "idle",
      currentAction: null,
      environment,
      focus: null,
      nickname,
      statusLine: null,
      task: null,
      engine: state.sessionEngine.get(sessionId)?.engine ?? "claude",
      model: state.sessionEngine.get(sessionId)?.model ?? null,
      startedAt: now,
      lastEventAt: now,
      endedAt: null,
    };
    state.agents.set(sessionId, agent);
  } else if (!agent.cwd && cwd) {
    agent.cwd = cwd;
    const project = projectOf(state, agent.environment, cwd);
    agent.project = project.name;
    agent.projectSource = project.source;
  }
  return agent;
}

function ensureSubagent(
  state: HubState,
  event: HookEvent,
  agentId: string,
  meta: SubagentMeta | undefined,
  now: number,
): { agent: Agent; created: boolean } {
  const key = subagentKey(event.session_id, agentId);
  const existing = state.agents.get(key);
  if (existing) return { agent: existing, created: false };

  const main = ensureMain(state, event.session_id, event.cwd, now);
  const agentType = meta?.agentType || event.agent_type || "agent";
  if (meta?.toolUseId) state.spawnedBy.set(key, meta.toolUseId);
  const agent: Agent = {
    id: key,
    sessionId: event.session_id,
    kind: "subagent",
    agentType,
    name: meta?.description ?? agentType,
    project: main.project,
    projectSource: main.projectSource,
    cwd: event.cwd ?? main.cwd,
    parentId: parentFor(state, event.session_id, meta),
    status: "working",
    currentAction: null,
    environment: state.sessionEnvironment.get(event.session_id) ?? "default",
    focus: helperFocus(event.agent_type ?? ""),
    nickname: null,
    statusLine: null,
    task: meta?.description ?? null,
    engine: main.engine,
    model: main.model,
    startedAt: now,
    lastEventAt: now,
    endedAt: null,
  };
  state.agents.set(key, agent);
  return { agent, created: true };
}

/** The agent whose spawn call created this subagent, else the session's main agent. */
function parentFor(state: HubState, sessionId: string, meta: SubagentMeta | undefined): string {
  const caller = meta?.toolUseId ? state.spawnCallers.get(meta.toolUseId) : undefined;
  return caller && state.agents.has(caller) ? caller : sessionId;
}

function setStatus(state: HubState, agent: Agent, status: AgentStatus, now: number): void {
  if (status === "waiting") state.waitingSince.set(agent.id, now);
  else state.waitingSince.delete(agent.id);
  agent.status = status;
}

function clearTools(state: HubState, agent: Agent): void {
  state.activeTools.delete(agent.id);
  agent.currentAction = null;
}

/** Note work an agent has left running. A second wake-up replaces the first. */
function addBackground(agent: Agent, task: BackgroundTask): void {
  const rest = (agent.background ?? []).filter((other) => other.id !== task.id);
  agent.background = [...rest, task].slice(-BACKGROUND_LIMIT);
}

/** Forget some of a session's background work. Returns the agents that changed, other than `except`. */
function dropBackground(state: HubState, sessionId: string, gone: (task: BackgroundTask) => boolean, except?: Agent): Agent[] {
  const changed: Agent[] = [];
  for (const agent of state.agents.values()) {
    if (agent.sessionId !== sessionId || !agent.background) continue;
    const kept = agent.background.filter((task) => !gone(task));
    if (kept.length === agent.background.length) continue;
    if (kept.length > 0) agent.background = kept;
    else delete agent.background;
    if (agent !== except) changed.push(agent);
  }
  return changed;
}

function refreshAction(state: HubState, agent: Agent): void {
  const active = state.activeTools.get(agent.id);
  const latest = active?.[active.length - 1];
  agent.currentAction = latest
    ? { tool: latest.tool, text: latest.text, activity: latest.activity, startedAt: latest.startedAt }
    : null;
}

/** Returns true when the finished call was one the hub had seen start. */
function finishTool(state: HubState, agent: Agent, toolUseId: string | undefined): boolean {
  let matched = false;
  if (toolUseId) {
    const active = state.activeTools.get(agent.id);
    const index = active ? active.findIndex((tool) => tool.toolUseId === toolUseId) : -1;
    if (active && index >= 0) {
      active.splice(index, 1);
      matched = true;
    }
    state.finishedTools.add(toolUseId);
    if (state.finishedTools.size > FINISHED_TOOLS_LIMIT) {
      const oldest = state.finishedTools.values().next().value;
      if (oldest !== undefined) state.finishedTools.delete(oldest);
    }
  }
  refreshAction(state, agent);
  return matched;
}

function removeAgent(state: HubState, out: StateMessage[], id: string): void {
  const removed = state.agents.get(id);
  if (!removed) return;
  state.agents.delete(id);
  state.activeTools.delete(id);
  state.waitingSince.delete(id);
  state.spawnedBy.delete(id);
  // Children of a removed subagent move up to its parent, so they stay in their session's tree.
  for (const agent of state.agents.values()) {
    if (agent.parentId === id) {
      agent.parentId = removed.parentId ?? (agent.id === removed.sessionId ? null : removed.sessionId);
      upsert(out, agent);
    }
  }
  for (const [toolUseId, caller] of state.spawnCallers) {
    if (caller === id) state.spawnCallers.delete(toolUseId);
  }
  out.push({ type: "agent-remove", id });
}

function removeSessionAgents(state: HubState, out: StateMessage[], sessionId: string): void {
  const doomed = [...state.agents.values()].filter((agent) => agent.sessionId === sessionId);
  // Drop them all first so no re-parenting messages are sent for agents about to go.
  for (const agent of doomed) {
    state.agents.delete(agent.id);
    state.activeTools.delete(agent.id);
    state.waitingSince.delete(agent.id);
    state.spawnedBy.delete(agent.id);
  }
  for (const [toolUseId, caller] of state.spawnCallers) {
    if (doomed.some((agent) => agent.id === caller)) state.spawnCallers.delete(toolUseId);
  }
  for (const agent of doomed) out.push({ type: "agent-remove", id: agent.id });
  state.hooked.delete(sessionId);
}

// A block ends its line: a person's own markup mid-sentence ("<Button>Save</Button> never fires") is part of the ask.
// The block runs to the first closing tag of its name that ends a line. If that tag turns up again later,
// askedPart returns "" and the whole ask is dropped; if it does not, the lines in between stay inside the block.
const CONTEXT_BLOCK = /^\s*<([A-Za-z][\w.:-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>[ \t]*(?:\r?\n|$)/;
// Apps name their context in lower case joined by "_" or "-" (saved_memory, app-instructions), which markup
// a person types rarely is: such a block is context even when the ask goes on along the same line.
const NAMED_CONTEXT_BLOCK = /^\s*<([a-z][a-z0-9]*(?:[_-][a-z0-9]+)+)(?:\s[^>]*)?>[\s\S]*?<\/\1>[ \t]+/;
/** Turns Claude Code makes itself, which arrive as prompts: a helper's report, a notice from background work, a reminder. */
const SYSTEM_NAMES = new Set(["agent-message", "task-notification", "system-reminder"]);
const SYSTEM_TURN = /^\s*<(agent-message|task-notification|system-reminder)(?=[\s/>]|$)/;

/** The context block at the start of `text`, the one that closes soonest when both kinds match. */
function contextBlock(text: string): RegExpExecArray | null {
  const ended = CONTEXT_BLOCK.exec(text);
  const named = NAMED_CONTEXT_BLOCK.exec(text);
  if (!ended || !named) return ended ?? named;
  return named[0].length < ended[0].length ? named : ended;
}

/** The context blocks at the start of a prompt, and what follows them. `capped` when there were more than can be read. */
function readBlocks(prompt: string): { skipped: string[]; rest: string; capped: boolean } {
  let rest = prompt;
  const skipped: string[] = [];
  for (let i = 0; i < 20; i++) {
    const block = contextBlock(rest);
    if (!block) break;
    skipped.push(block[1]!);
    rest = rest.slice(block[0].length);
  }
  return { skipped, rest, capped: contextBlock(rest) !== null };
}

/**
 * Which turn Claude Code made itself this prompt is, or null for one a person (or an app for them) sent.
 * Found at the start, or behind context an app put in front of it.
 */
export function systemTurn(prompt: string): string | null {
  const first = SYSTEM_TURN.exec(prompt)?.[1];
  if (first) return first;
  return readBlocks(prompt).skipped.find((name) => SYSTEM_NAMES.has(name)) ?? null;
}

/**
 * What the person asked, without the context an app that drives Claude Code puts
 * in front of it (saved memories, instructions, each in its own tag). Empty when
 * the prompt is nothing but such blocks, or when a block's closing tag turns up
 * again in what follows: the context then has no clear end, and nothing after it
 * can be taken as the ask.
 */
export function askedPart(prompt: string): string {
  const read = readBlocks(prompt);
  const skipped = read.skipped;
  // Past the cap, another block is still context.
  if (read.capped) return "";
  const rest = read.rest.trim();
  // A block can quote its own closing tag, or be made to by whoever wrote its text.
  if (skipped.some((name) => rest.includes(`</${name}>`))) return "";
  return rest;
}

/** The task a prompt sets, or null: a turn Claude Code made itself, a slash command and bare context set none. */
export function promptTask(prompt: string, asked = askedPart(prompt)): string | null {
  // A slash command or a lone tag is not a task; a tag the person typed inside a sentence is part of it.
  if (systemTurn(prompt) || !asked || asked.startsWith("/") || /^<[^<>]*>$/.test(asked)) return null;
  return asked;
}

/** Prompts are not always typed by a person: reports from subagents arrive the same way, and an app may put context in front of the ask. */
function promptText(prompt: string, asked: string): string {
  // Whatever text comes with a turn Claude Code made itself, it is not something the person asked.
  const system = systemTurn(prompt);
  if (system === "agent-message") return "Received a report from another agent";
  if (system) return "Received a background task update";
  return clip(`Asked: ${asked || prompt}`, 140);
}

function finishSubagent(state: HubState, out: StateMessage[], agent: Agent, now: number): void {
  if (agent.status === "done") return;
  setStatus(state, agent, "done", now);
  agent.endedAt = now;
  agent.lastEventAt = now;
  clearTools(state, agent);
  upsert(out, agent);
  pushFeed(state, out, agent, "finish", "Finished its task", now);
}

/** True when a spawn call returned because its agent finished, not because it was sent to the background. */
function spawnCompleted(response: unknown): boolean {
  if (!response || typeof response !== "object") return true;
  return (response as { status?: unknown }).status !== "async_launched";
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "";
}

/**
 * Apply one hook event. `meta` is the subagent's metadata file when the hub
 * could read it; it supplies the description and the parent link.
 */
export function applyEvent(
  state: HubState,
  event: HookEvent,
  now: number,
  meta?: SubagentMeta,
): StateMessage[] {
  const out: StateMessage[] = [];
  if (!event.session_id || !event.hook_event_name) return out;

  const name = event.hook_event_name;
  state.hooked.add(event.session_id);
  const main = ensureMain(state, event.session_id, event.cwd, now);
  const mainWasNew = main.startedAt === now && main.lastEventAt === now;
  // A session title replaces the default folder name, but not a name from the registry.
  if (event.session_title && main.name === main.project) main.name = event.session_title;
  if (typeof event.model === "string" && event.model) main.model = event.model;

  // Subagent lifecycle events describe the subagent, not the agent they fire in.
  if (name === "SubagentStart" && event.agent_id) {
    const { agent, created } = ensureSubagent(state, event, event.agent_id, meta, now);
    agent.lastEventAt = now;
    if (agent.status === "done") {
      agent.endedAt = null;
      setStatus(state, agent, "working", now);
    }
    if (mainWasNew) upsert(out, main);
    upsert(out, agent);
    if (created) pushFeed(state, out, agent, "spawn", `Arrived (${agent.agentType})`, now);
    return out;
  }

  if (name === "SubagentStop" && event.agent_id) {
    // A stop for an agent the hub never saw is an internal helper; showing it only as "finished" is noise.
    const agent = state.agents.get(subagentKey(event.session_id, event.agent_id));
    if (mainWasNew) upsert(out, main);
    if (agent) finishSubagent(state, out, agent, now);
    return out;
  }

  if (name === "SessionEnd") {
    pushFeed(state, out, main, "session", `Session ended${event.reason ? ` (${event.reason})` : ""}`, now);
    removeSessionAgents(state, out, event.session_id);
    return out;
  }

  // Everything else is attributed to whichever agent the hook fired in.
  let actor = main;
  let actorWasNew = false;
  if (event.agent_id) {
    const sub = ensureSubagent(state, event, event.agent_id, meta, now);
    actor = sub.agent;
    actorWasNew = sub.created;
  }
  if (actor.status === "done" && actor.endedAt !== null) {
    // Just after finishing, this is a late event: ignore it. Later, the agent has been continued.
    if (now - actor.endedAt < REORDER_WINDOW_MS) return out;
    actor.endedAt = null;
    setStatus(state, actor, "working", now);
  }
  actor.lastEventAt = now;
  main.lastEventAt = now;

  switch (name) {
    case "SessionStart": {
      // Compaction also fires SessionStart, mid-turn; only a fresh start means idle.
      if (event.source !== "compact") {
        setStatus(state, main, "idle", now);
        clearTools(state, main);
      }
      if (event.source === "startup" || event.source === "resume") {
        // A new process: whatever the last one left running went with it.
        upsertAll(out, dropBackground(state, event.session_id, () => true, actor));
        pushFeed(state, out, main, "session", `Session ${event.source === "resume" ? "resumed" : "started"}`, now);
      }
      break;
    }
    case "UserPromptSubmit": {
      // A new turn: anything left from an interrupted turn is no longer running.
      clearTools(state, actor);
      setStatus(state, actor, "working", now);
      const asked = event.prompt ? askedPart(event.prompt) : "";
      // A review command makes the whole turn a review, also when an app put context in front of it.
      if (!systemTurn(event.prompt ?? "") && promptStartsReview(asked)) state.reviewing.add(actor.id);
      else state.reviewing.delete(actor.id);
      // Background work reports by prompting the session: that is how the hub hears it has ended.
      const notice = event.prompt ? readNotification(event.prompt) : null;
      if (notice?.ended) upsertAll(out, dropBackground(state, event.session_id, (task) => task.id === notice.taskId, actor));
      // A wake-up that has come due is this prompt, or has been overtaken by it.
      upsertAll(out, dropBackground(state, event.session_id, (task) => task.due !== undefined && task.due <= now + WAKEUP_SLACK_MS, actor));
      if (event.prompt) {
        pushFeed(state, out, actor, "prompt", promptText(event.prompt, asked), now);
        // Slash commands and system-injected turns are not the task; keep the last real ask.
        const task = promptTask(event.prompt, asked);
        if (task) actor.task = clip(task, 240);
      }
      break;
    }
    case "PreToolUse": {
      const tool = event.tool_name ?? "tool";
      const text = describeTool(tool, event.tool_input, actor.cwd);
      const activity = actionActivity(tool, event.tool_input);
      const stopping = stoppedTask(tool, event.tool_input);
      if (stopping) upsertAll(out, dropBackground(state, event.session_id, (task) => task.id === stopping, actor));
      if (activity === "review" && tool !== "Bash") state.reviewing.add(actor.id);
      // The permission request for this same call can overtake it; do not hide that.
      const waitingSince = state.waitingSince.get(actor.id);
      const justAsked = waitingSince !== undefined && now - waitingSince < REORDER_WINDOW_MS;
      if (!justAsked) setStatus(state, actor, "working", now);
      if (event.tool_use_id) {
        // If its finish already arrived, the call is over: show it in the feed only.
        if (!state.finishedTools.has(event.tool_use_id)) {
          const active = state.activeTools.get(actor.id) ?? [];
          active.push({ tool, text, activity, startedAt: now, toolUseId: event.tool_use_id });
          state.activeTools.set(actor.id, active);
        }
        if (isSpawnTool(tool)) state.spawnCallers.set(event.tool_use_id, actor.id);
      }
      refreshAction(state, actor);
      pushFeed(state, out, actor, isSpawnTool(tool) ? "spawn" : "tool", text, now);
      break;
    }
    case "PostToolUse": {
      // A finish with no matching start is late (e.g. after Stop) and must not look like activity,
      // unless the agent was waiting on permission: then the tool has evidently run.
      if (finishTool(state, actor, event.tool_use_id) || actor.status === "waiting") {
        setStatus(state, actor, "working", now);
      }
      const left = launched(event.tool_name ?? "", event.tool_input, event.tool_response, now);
      if (left) addBackground(actor, left);
      // A foreground spawn call returns when its agent is done. This covers
      // agents whose own stop event never arrives.
      if (event.tool_use_id && isSpawnTool(event.tool_name ?? "") && spawnCompleted(event.tool_response)) {
        for (const [agentKey, toolUseId] of state.spawnedBy) {
          const spawned = toolUseId === event.tool_use_id ? state.agents.get(agentKey) : undefined;
          if (spawned) finishSubagent(state, out, spawned, now);
        }
      }
      break;
    }
    case "PostToolUseFailure": {
      if (finishTool(state, actor, event.tool_use_id) || actor.status === "waiting") {
        setStatus(state, actor, "working", now);
      }
      const what = describeTool(event.tool_name ?? "tool", event.tool_input, actor.cwd);
      const why = errorText(event.error);
      pushFeed(state, out, actor, "error", clip(`Failed: ${what}${why ? ` - ${why}` : ""}`, 160), now);
      break;
    }
    case "PermissionRequest": {
      setStatus(state, actor, "waiting", now);
      const what = describeTool(event.tool_name ?? "tool", event.tool_input, actor.cwd);
      pushFeed(state, out, actor, "attention", clip(`Needs permission: ${what}`, 140), now);
      break;
    }
    case "Notification": {
      const type = event.notification_type;
      if (type === "permission_prompt" || type === "agent_needs_input" || type === "elicitation_dialog") {
        setStatus(state, actor, "waiting", now);
        pushFeed(state, out, actor, "attention", clip(event.message ?? "Waiting for you", 140), now);
      } else if (type === "idle_prompt") {
        setStatus(state, actor, "idle", now);
        clearTools(state, actor);
      }
      break;
    }
    case "Stop": {
      state.reviewing.delete(actor.id);
      setStatus(state, actor, "idle", now);
      clearTools(state, actor);
      pushFeed(state, out, actor, "finish", liveBackground(actor.background, now).length > 0 ? "Ended its turn to wait on background work" : "Finished its turn", now);
      break;
    }
  }

  // Plan mode is reported on every event; a review lasts until the turn ends.
  if (actor === main) {
    const planning = event.permission_mode === undefined ? main.focus === "plan" : event.permission_mode === "plan";
    main.focus = planning ? "plan" : state.reviewing.has(main.id) ? "review" : null;
  }

  if (actor !== main && (mainWasNew || actorWasNew)) upsert(out, main);
  upsert(out, actor);
  return out;
}

/** Fill in a subagent's description and parent once its metadata file is readable. */
export function applySubagentMeta(
  state: HubState,
  sessionId: string,
  agentId: string,
  meta: SubagentMeta,
): StateMessage[] {
  const agent = state.agents.get(subagentKey(sessionId, agentId));
  if (!agent) return [];
  if (meta.description) agent.name = agent.task = meta.description;
  if (meta.agentType) agent.agentType = meta.agentType;
  if (meta.toolUseId) state.spawnedBy.set(agent.id, meta.toolUseId);
  agent.parentId = parentFor(state, sessionId, meta);
  return [{ type: "agent-upsert", agent: { ...agent } }];
}

export interface RegistrySession {
  sessionId: string;
  /** Id of the environment whose registry listed it. */
  environment?: string;
  /** True for a session someone is sitting at, false for one run from a script. */
  interactive?: boolean;
  cwd: string;
  name?: string;
  status?: string;
  startedAt?: number;
}

/**
 * Reconcile with the sessions Claude Code reports as running. Adds sessions the
 * hub has not heard from yet and removes ones that have exited.
 * `staleAfterMs` protects sessions that send hooks but are missing from the
 * registry: they are only dropped after that long without an event.
 */
export function reconcileSessions(
  state: HubState,
  live: RegistrySession[],
  now: number,
  staleAfterMs: number,
): StateMessage[] {
  const out: StateMessage[] = [];
  const liveIds = new Set(live.map((session) => session.sessionId));

  for (const session of live) {
    const known = state.agents.get(session.sessionId);
    if (!known && session.environment) state.sessionEnvironment.set(session.sessionId, session.environment);
    const agent = known ?? ensureMain(state, session.sessionId, session.cwd, now);
    let changed = !known;
    if (!known && session.startedAt) agent.startedAt = session.startedAt;
    const registryStatus: AgentStatus = session.status === "busy" ? "working" : "idle";
    if (!state.hooked.has(session.sessionId)) {
      // No hooks from this session: the registry is the only signal of activity.
      if (agent.status !== registryStatus) {
        setStatus(state, agent, registryStatus, now);
        changed = true;
      }
    } else if (
      session.status === "idle" &&
      agent.status === "working" &&
      now - agent.lastEventAt >= REGISTRY_IDLE_AFTER_MS
    ) {
      // An interrupted turn sends no Stop hook; the registry still notices it went idle.
      setStatus(state, agent, "idle", now);
      clearTools(state, agent);
      changed = true;
    }
    if (session.name && agent.name !== session.name) {
      agent.name = session.name;
      changed = true;
    }
    if (changed) upsert(out, agent);
  }

  for (const agent of [...state.agents.values()]) {
    // Sessions from other engines are not in Claude Code's registry; their adapters say when they end.
    if (agent.kind !== "main" || liveIds.has(agent.id) || (agent.engine ?? "claude") !== "claude") continue;
    if (now - agent.lastEventAt >= staleAfterMs) removeSessionAgents(state, out, agent.sessionId);
  }
  return out;
}

/** A villager that was waiting on the user carries on: the request was answered or went away. */
export function resume(state: HubState, agentId: string, now: number): StateMessage[] {
  const agent = state.agents.get(agentId);
  if (!agent || agent.status !== "waiting") return [];
  setStatus(state, agent, "working", now);
  agent.lastEventAt = now;
  return [{ type: "agent-upsert", agent: { ...agent } }];
}

/** Remove a session and its subagents, e.g. when its process has exited. */
export function removeSession(state: HubState, sessionId: string): StateMessage[] {
  const out: StateMessage[] = [];
  removeSessionAgents(state, out, sessionId);
  return out;
}

/** Remove finished subagents that have lingered long enough. */
export function sweep(state: HubState, now: number): StateMessage[] {
  const out: StateMessage[] = [];
  for (const agent of [...state.agents.values()]) {
    const finished = agent.status === "done" && agent.endedAt !== null && now - agent.endedAt >= DONE_LINGER_MS;
    // A subagent whose finish was never reported must not stay forever.
    const abandoned = agent.kind === "subagent" && now - agent.lastEventAt >= SUBAGENT_STALE_MS;
    if (finished || abandoned) removeAgent(state, out, agent.id);
    else if (agent.background && liveBackground(agent.background, now).length < agent.background.length) {
      // A wake-up whose prompt never arrived.
      const live = liveBackground(agent.background, now);
      if (live.length > 0) agent.background = live;
      else delete agent.background;
      upsert(out, agent);
    }
  }
  return out;
}

export function snapshot(state: HubState): { agents: Agent[]; feed: FeedItem[] } {
  return { agents: [...state.agents.values()].map((agent) => ({ ...agent })), feed: [...state.feed] };
}

/** Add a line to the feed on an agent's behalf: something it said, or mail it sent or received. */
export function note(state: HubState, agentId: string, kind: "said" | "mail" | "honour", text: string, now: number): StateMessage[] {
  const out: StateMessage[] = [];
  const agent = state.agents.get(agentId);
  if (agent) pushFeed(state, out, agent, kind, clip(text, 280), now);
  return out;
}

/** Set or clear the short line an agent shows under its name. */
export function setStatusLine(state: HubState, agentId: string, text: string): StateMessage[] {
  const agent = state.agents.get(agentId);
  if (!agent) return [];
  agent.statusLine = text.trim() || null;
  return [{ type: "agent-upsert", agent: { ...agent } }];
}

/** Give a main session a new short name. Returns nothing if the name is unusable or the agent is not a main session. */
export function rename(state: HubState, agentId: string, typed: string): StateMessage[] {
  const agent = state.agents.get(agentId);
  const name = cleanName(typed);
  if (!agent || agent.kind !== "main" || !name) return [];
  agent.nickname = name;
  state.nicknames.set(agent.sessionId, name);
  return [{ type: "agent-upsert", agent: { ...agent } }];
}
