// Renders the two panels of the live feed page: the list of residents
// (agents grouped by session) and the scrolling event feed.

import type { Agent, FeedItem, Turn } from "../../shared/events.ts";
import { parseMarkdown } from "./village/markdown.ts";
import { renderMarkdown } from "./village/markdownView.ts";

const FEED_DOM_LIMIT = 400;

const agentsEl = document.getElementById("agents")!;
const feedEl = document.getElementById("feed")!;
const countsEl = document.getElementById("counts")!;

const talkEl = document.getElementById("talk")!;
const turnsEl = document.getElementById("turns")!;
const talkTitleEl = document.getElementById("talk-title")!;

const agents = new Map<string, Agent>();
let renderQueued = false;
/** The resident whose conversation is open, if any. */
let selected: string | null = null;
let selectedName = "";
let lastLoaded = 0;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A stable colour per agent, so the same agent is recognisable in both panels. */
function hue(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(hash) % 360} 65% 68%)`;
}

function elapsed(since: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function actionText(agent: Agent): string {
  if (agent.status === "done") return "Finished";
  if (agent.currentAction) return agent.currentAction.text;
  switch (agent.status) {
    case "working":
      return "Thinking...";
    case "waiting":
      return "Waiting for you";
    default:
      return "Idle";
  }
}

function agentRow(agent: Agent, depth: number, now: number): HTMLElement {
  const row = el("div", `agent ${agent.status}${agent.id === selected ? " selected" : ""}`);
  row.dataset.id = agent.id;
  row.tabIndex = 0;
  row.title = "Show this resident's conversation";
  row.style.setProperty("--hue", hue(agent.id));
  row.style.paddingLeft = `${0.6 + depth * 1.4}rem`;

  const top = el("div", "top");
  top.append(el("span", "dot"), el("span", "name", agent.nickname ? `${agent.nickname} · ${agent.name}` : agent.name));
  top.append(el("span", "tag", agent.kind === "main" ? agent.project || "session" : agent.agentType));
  // Working agents show how long the current action has run; others, their age.
  const done = agent.status === "done";
  const since = done ? agent.startedAt : (agent.currentAction?.startedAt ?? agent.startedAt);
  const clock = el("span", "elapsed", elapsed(since, agent.endedAt ?? now));
  clock.dataset.since = String(since);
  if (agent.endedAt !== null) clock.dataset.until = String(agent.endedAt);
  top.append(clock);

  const action = el("div", "action", actionText(agent));
  action.title = action.textContent ?? "";
  row.append(top, action);
  return row;
}

function renderAgents(): void {
  renderQueued = false;
  const now = Date.now();
  const all = [...agents.values()].sort((a, b) => a.startedAt - b.startedAt);
  const children = new Map<string, Agent[]>();
  const roots: Agent[] = [];
  for (const agent of all) {
    // If the parent is gone, fall back to the session's main agent; an agent is never hidden.
    const parentId =
      agent.parentId && agents.has(agent.parentId)
        ? agent.parentId
        : agent.kind === "subagent" && agents.has(agent.sessionId)
          ? agent.sessionId
          : null;
    if (parentId) {
      const list = children.get(parentId) ?? [];
      list.push(agent);
      children.set(parentId, list);
    } else {
      roots.push(agent);
    }
  }

  const fragment = document.createDocumentFragment();
  const addTree = (parent: HTMLElement, agent: Agent, depth: number): void => {
    parent.append(agentRow(agent, depth, now));
    for (const child of children.get(agent.id) ?? []) addTree(parent, child, depth + 1);
  };
  for (const root of roots) {
    const group = el("div", "session");
    addTree(group, root, 0);
    fragment.append(group);
  }
  if (roots.length === 0) {
    fragment.append(el("div", "empty", "The village is quiet. No agents are running."));
  }
  agentsEl.replaceChildren(fragment);

  const sessions = all.filter((agent) => agent.kind === "main").length;
  const subagents = all.filter((agent) => agent.kind === "subagent").length;
  countsEl.textContent = `${sessions} session${sessions === 1 ? "" : "s"} · ${subagents} subagent${subagents === 1 ? "" : "s"}`;
}

function queueRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(renderAgents);
}

const label = (agent: Agent): string => (agent.nickname ? `${agent.nickname} · ${agent.name}` : agent.name);

function turnRow(turn: Turn, name: string): HTMLElement {
  const row = el("div", `turn by-${turn.who}`);
  const head = el("div", "said-by", turn.who === "user" ? "You" : name);
  if (turn.ts !== null) head.append(el("span", "time", new Date(turn.ts).toLocaleString([], { hour12: false, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })));
  const words = el("div", "md");
  renderMarkdown(words, parseMarkdown(turn.text));
  row.append(head, words);
  return row;
}

/** Fetch and show the open conversation. Stays at the bottom if the reader was there. */
async function loadTalk(): Promise<void> {
  const id = selected;
  if (id === null) return;
  lastLoaded = Date.now();
  let turns: Turn[] | null = null;
  try {
    const response = await fetch(`/agents/${encodeURIComponent(id)}/conversation`);
    if (response.ok) turns = (await response.json()) as Turn[];
  } catch {
    // the hub is away; the message below says so
  }
  if (selected !== id) return; // another resident was chosen meanwhile
  const first = turnsEl.dataset.id !== id;
  const atEnd = turnsEl.scrollHeight - turnsEl.scrollTop - turnsEl.clientHeight < 40;
  turnsEl.dataset.id = id;
  if (turns === null) turnsEl.replaceChildren(el("div", "empty", "This resident's conversation could not be read."));
  else if (turns.length === 0) turnsEl.replaceChildren(el("div", "empty", "Nothing has been said yet."));
  else turnsEl.replaceChildren(...turns.map((turn) => turnRow(turn, selectedName)));
  if (first || atEnd) turnsEl.scrollTop = turnsEl.scrollHeight;
}

/** Reload the open conversation soon, but not more than once every two seconds. */
function queueTalk(): void {
  if (selected === null || reloadTimer !== null) return;
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    void loadTalk();
  }, Math.max(300, 2000 - (Date.now() - lastLoaded)));
}

function select(id: string | null): void {
  selected = id;
  const agent = id === null ? undefined : agents.get(id);
  document.body.classList.toggle("talking", id !== null);
  talkEl.hidden = id === null;
  if (agent) {
    selectedName = label(agent);
    talkTitleEl.textContent = selectedName;
    if (turnsEl.dataset.id !== id) turnsEl.replaceChildren(el("div", "empty", "Reading…"));
    void loadTalk();
  }
  queueRender();
}

const chosen = (event: Event): string | null => (event.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id ?? null;
for (const list of [agentsEl, feedEl]) {
  list.addEventListener("click", (event) => {
    const id = chosen(event);
    // Dragging to select text in a row is not a click on it.
    if (id === null || !agents.has(id) || String(getSelection() ?? "") !== "") return;
    select(id === selected ? null : id);
  });
}
agentsEl.addEventListener("keydown", (event) => {
  const id = chosen(event);
  if (id === null || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  select(id === selected ? null : id);
});
document.getElementById("talk-close")!.addEventListener("click", () => select(null));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") select(null);
});

function feedRow(item: FeedItem): HTMLElement {
  const row = el("div", `item kind-${item.kind}`);
  row.dataset.id = item.agentId;
  const who = el("span", "who", item.agentName);
  who.style.setProperty("--hue", hue(item.agentId));
  const text = el("span", "text", item.text);
  text.title = item.text;
  row.append(el("span", "time", new Date(item.ts).toLocaleTimeString([], { hour12: false })), who, text);
  return row;
}

export function setSnapshot(nextAgents: Agent[], feed: FeedItem[]): void {
  agents.clear();
  for (const agent of nextAgents) agents.set(agent.id, agent);
  if (selected !== null && !agents.has(selected)) select(null);
  else queueTalk();
  // Newest first.
  feedEl.replaceChildren(...feed.slice(-FEED_DOM_LIMIT).reverse().map(feedRow));
  queueRender();
}

export function upsertAgent(agent: Agent): void {
  agents.set(agent.id, agent);
  if (agent.id === selected) queueTalk();
  queueRender();
}

export function removeAgent(id: string): void {
  agents.delete(id);
  queueRender();
}

export function addFeedItem(item: FeedItem): void {
  feedEl.prepend(feedRow(item));
  while (feedEl.childElementCount > FEED_DOM_LIMIT) feedEl.lastElementChild?.remove();
}

/** Dim the residents while the hub is unreachable: what is shown may be out of date. */
export function setOnline(online: boolean): void {
  document.body.classList.toggle("offline", !online);
}

// Keep the elapsed times ticking in place, without rebuilding the rows
// (rebuilding would drop a text selection or tooltip every second).
setInterval(() => {
  if (document.body.classList.contains("offline")) return;
  const now = Date.now();
  for (const clock of agentsEl.querySelectorAll<HTMLElement>(".elapsed")) {
    if (clock.dataset.until) continue;
    clock.textContent = elapsed(Number(clock.dataset.since), now);
  }
}, 1000);
