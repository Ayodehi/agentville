// The RPG-style windows over the village: party list, status window and
// dialogue box. Plain page elements, since they are mostly text.

import { backgroundLine, isWatching, liveBackground } from "../../../shared/background.ts";
import { CELL_H, CELL_W, COLS, ROWS, type CharacterInfo } from "../../../shared/characters.ts";
import type { Agent, AgentDetails, AskView, FeedItem, HistoryItem, Mail } from "../../../shared/events.ts";
import { labelOf, MAX_NAME_LENGTH } from "../../../shared/names.ts";
import { parseMarkdown, plainText } from "./markdown.ts";
import { markdownLength, renderMarkdown } from "./markdownView.ts";
import { compactNumber, duration } from "./selection.ts";
import { ON_THIS_MACHINE } from "../key.ts";
import { PLACE_NAME, type Place } from "../../../shared/places.ts";

const STATUS_WORD: Record<Agent["status"], string> = {
  working: "Working",
  idle: "Resting",
  waiting: "Waiting on you",
  done: "Finished",
};
/** The word for an agent's state. One whose turn is over but has work running behind it is not resting. */
const stateWord = (agent: Agent, now: number): string => (isWatching(agent, now) ? "Waiting on background work" : STATUS_WORD[agent.status]);
const stateClass = (agent: Agent, now: number): string => `status-${agent.status}${isWatching(agent, now) ? " watching" : ""}`;

const POOL_WORD: Record<string, string> = {
  hero: "Hero",
  scout: "Scout",
  scholar: "Scholar",
  journeyman: "Journeyman",
  construct: "Construct",
};
const TYPE_MS = 16; // per letter in the dialogue box

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** A block of an agent's own writing, with its Markdown shown as formatting. */
function marked(className: string, text: string): HTMLElement {
  const node = el("div", `${className} md`);
  renderMarkdown(node, parseMarkdown(text));
  return node;
}

/** The character's front-facing standing pose, cropped from its sheet. */
function portrait(character: CharacterInfo | null, width: number): HTMLElement {
  const node = el("div", "portrait");
  const scale = width / CELL_W;
  node.style.width = `${width}px`;
  node.style.height = `${Math.round(CELL_H * scale)}px`;
  if (character) {
    node.style.backgroundImage = `url(/village/characters/${character.id}.png)`;
    node.style.backgroundSize = `${CELL_W * COLS * scale}px ${CELL_H * ROWS * scale}px`;
    node.style.backgroundPosition = `${-CELL_W * scale}px 0`;
  }
  return node;
}

export const displayName = labelOf;

const PARTY_FOLDED = "agentville.partyFolded";

export interface PartyEntry {
  agent: Agent;
  character: CharacterInfo | null;
  helpers: number;
  /** One of its helpers is waiting on the user. */
  helperWaiting: boolean;
}

export class Panels {
  private party = el("nav", "window party");
  private status = el("aside", "window status");
  private dialogue = el("section", "window dialogue");
  /** The agent's words; replaced as they change. The message box below it stays put. */
  private speech = el("div", "speech");
  private form = el("form", "speak");
  private input = el("input");
  private feedback = el("span", "feedback");
  /** Which of the Tinkerer's issues the user has opened out or folded away. */
  private issueFolds = new Map<string, boolean>();
  /** What the selected villager is asking. Its cards stay put between redraws, so a half-made answer is not lost. */
  private asking = el("div", "asking");
  /** True while the user is typing a new name: the status window must not be redrawn under them. */
  private renaming = false;
  private folded = localStorage.getItem(PARTY_FOLDED) === "1";
  private partyEntries: PartyEntry[] = [];
  private partySelected: string | null = null;
  private typing?: number;
  private spoken = "";
  private speaker = "";

  constructor(
    root: HTMLElement,
    private onPick: (id: string) => void,
    /** Called as letters appear in the dialogue box, with the speaker's character. */
    private onType: (characterId: string | null) => void = () => {},
    /** Send what was typed to the selected agent; resolves to a problem to show, or null. */
    private onSend: (agentId: string, text: string) => Promise<string | null> = async () => null,
    /** Told when the message box gains or loses the keyboard, so village shortcuts can stand down. */
    private onFocus: (typing: boolean) => void = () => {},
    private onRename: (agentId: string, name: string) => void = () => {},
    private onNotes: (agentId: string, accept: boolean, shown: string) => void = () => {},
    private onProject: (agentId: string, name: string) => void = () => {},
    private onRelay: (agentId: string, relayId: string, send: boolean, text: string) => void = () => {},
    private onIdentity: (agentId: string, service: string, accept: boolean, shownId: string) => void = () => {},
    private onOutbox: (agentId: string, draftId: string, send: boolean, text: string) => void = () => {},
    private onTask: (environment: string, taskId: string, keep: boolean) => void = () => {},
    /** Answer something a villager is asking; resolves to a problem to show, or null. */
    private onAnswer: (askId: string, reply: unknown) => Promise<string | null> = async () => null,
    /** Close, reopen, remove or hand the Tinkerer one of his issues. */
    private onIssue: (agentId: string, issueId: string, action: "resolve" | "reopen" | "remove" | "investigate") => void = () => {},
    /** Answer the Mayor's offer to manage a villager, or start or stop his managing of it. */
    private onManage: (agentId: string, action: "accept" | "decline" | "stop") => void = () => {},
  ) {
    this.status.hidden = this.dialogue.hidden = true;
    this.input.type = "text";
    this.input.maxLength = 2000;
    this.input.autocomplete = "off";
    const send = el("button", "", "Send");
    send.type = "submit";
    this.form.append(this.input, send, this.feedback);
    this.dialogue.append(this.speech, this.asking, this.form);
    root.append(this.party, this.status, this.dialogue);
    // A click finishes the typing at once.
    this.speech.addEventListener("click", () => this.finishTyping());
    this.input.addEventListener("focus", () => this.onFocus(true));
    this.input.addEventListener("blur", () => this.onFocus(false));
    this.input.addEventListener("keydown", (event) => {
      event.stopPropagation(); // the village's own shortcuts are not for here
      if (event.key === "Escape") this.input.blur();
    });
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      if (!text || !this.speaker) return;
      const to = this.speaker;
      this.feedback.textContent = "";
      void this.onSend(to, text).then((problem) => {
        if (this.speaker !== to) return;
        this.feedback.textContent = problem ?? "";
        if (!problem) this.input.value = "";
      });
    });
  }

  /** Fold the party list down to its title bar, or open it again. The choice is remembered. */
  /** A way into this resident's page of the Settings panel. */
  private settingsLink(tab: "mayor" | "messenger" | "tinker" | "lorekeeper"): HTMLElement {
    const link = el("button", "settings-link", "Settings →");
    link.type = "button";
    link.addEventListener("click", () => window.dispatchEvent(new CustomEvent("agentville:settings", { detail: tab })));
    return link;
  }

  /** The way to the book itself, from its keeper. */
  private chronicleLink(): HTMLElement {
    const link = el("button", "settings-link", "Open the Chronicle →");
    link.type = "button";
    link.addEventListener("click", () => window.dispatchEvent(new CustomEvent("agentville:chronicle")));
    return link;
  }

  toggleParty(): void {
    this.folded = !this.folded;
    localStorage.setItem(PARTY_FOLDED, this.folded ? "1" : "");
    this.renderParty(this.partyEntries, this.partySelected);
  }

  renderParty(entries: PartyEntry[], selected: string | null): void {
    this.partyEntries = entries;
    this.partySelected = selected;
    this.party.hidden = entries.length === 0;
    this.party.classList.toggle("folded", this.folded);
    const waiting = entries.filter(({ agent, helperWaiting }) => agent.status === "waiting" || helperWaiting).length;
    const title = el("button", "fold");
    title.type = "button";
    title.title = this.folded ? "Show the party (P)" : "Hide the party (P)";
    title.setAttribute("aria-expanded", String(!this.folded));
    title.append(el("h2", "", this.folded ? `Party · ${entries.length}` : "Party"));
    // Folded away, it must still say when someone needs you.
    if (this.folded && waiting > 0) title.append(el("span", "alert", `${waiting} waiting`));
    title.append(el("span", "chevron", this.folded ? "▸" : "▾"));
    title.addEventListener("click", () => this.toggleParty());
    this.party.replaceChildren(
      title,
      ...(this.folded ? [] : entries).map(({ agent, character, helpers, helperWaiting }) => {
        const blocked = agent.status === "waiting" || helperWaiting;
        const now = Date.now();
        const watching = isWatching(agent, now);
        const row = el("button", `member ${stateClass(agent, now)}${blocked ? " blocked" : ""}${agent.id === selected ? " selected" : ""}`);
        row.type = "button";
        const text = el("div", "who");
        const name = el("strong", "", displayName(agent));
        if (agent.nickname && agent.project) name.append(el("small", "", ` · ${agent.project}`));
        text.append(name);
        const line = (helperWaiting && agent.status !== "waiting" ? "A helper is waiting on you" : watching ? "Waiting" : (agent.statusLine ?? STATUS_WORD[agent.status])) + (helpers > 0 ? ` · ${helpers} helper${helpers === 1 ? "" : "s"}` : "");
        text.append(el("span", "", line));
        row.append(portrait(character, 30), text);
        row.addEventListener("click", () => this.onPick(agent.id));
        return row;
      }),
    );
  }

  /** Show the windows for an agent, or hide them when it is null. */
  renderSelected(
    agent: Agent | null,
    character: CharacterInfo | null,
    details: AgentDetails | null,
    actions: FeedItem[],
    now: number,
    mail: Mail[] = [],
    history: HistoryItem[] = [],
    asks: AskView[] = [],
  ): void {
    this.status.hidden = this.dialogue.hidden = agent === null;
    this.showAsks(agent ? asks.filter((ask) => ask.agentId === agent.id) : []);
    if (!agent) {
      this.stopTyping();
      this.spoken = this.speaker = "";
      return;
    }
    const messenger = agent.kind === "resident" && agent.agentType === "messenger";
    const tinker = agent.kind === "resident" && agent.agentType === "tinker";
    const lorekeeper = agent.kind === "resident" && agent.agentType === "lorekeeper";

    if (this.renaming) return this.say(agent, character, details?.lastMessage ?? null);

    const head = el("div", "head");
    const title = el("div", "title");
    const name = el("strong", agent.kind === "main" && ON_THIS_MACHINE ? "renamable" : "", displayName(agent));
    // Another screen only watches, so it is not offered a rename.
    if (agent.kind === "main" && ON_THIS_MACHINE) {
      name.title = "Click to rename";
      name.addEventListener("click", () => this.startRename(agent, name));
    }
    title.append(
      name,
      ...(agent.nickname && agent.kind !== "resident" ? [el("span", "", [agent.name, agent.project].filter((part, i, all) => part && all.indexOf(part) === i).join(" · "))] : []),
      el("span", "", agent.kind === "resident" ? (messenger ? "Carrier of messages" : tinker ? "Mender of what breaks" : lorekeeper ? "Keeper of the Chronicle" : "Watcher over the village") : character ? `${character.name} · ${POOL_WORD[character.pool] ?? character.pool}` : "Resident"),
      el("span", `state ${stateClass(agent, now)}`, stateWord(agent, now)),
    );
    head.append(portrait(character, 60), title);

    const facts = el("dl");
    const fact = (label: string, value: string | null | undefined): void => {
      if (!value) return;
      facts.append(el("dt", "", label), el("dd", "", value));
    };
    fact("Status", agent.statusLine);
    fact("Doing", agent.currentAction?.text ?? (agent.status === "working" ? "Thinking" : null));
    // Work it has left running. With its turn over, this is what it is waiting on.
    const running = liveBackground(agent.background, now);
    if (running.length > 0) {
      const list = el("dd", "background");
      for (const task of running) list.append(el("span", "", backgroundLine(task, now)));
      facts.append(el("dt", "", isWatching(agent, now) ? "Waiting on" : "Running behind"), list);
    }
    fact("Task", agent.task ?? details?.lastPrompt);
    fact("Kind", agent.kind === "main" ? "Main session" : agent.kind === "resident" ? "Permanent resident" : `Helper (${agent.agentType})`);
    fact("Today", details?.usage);
    if (agent.project && agent.kind !== "resident") {
      // The project's name can be clicked to change it; emptied, it goes back to the Mayor's name or the folder's.
      const folder = agent.cwd.split("/").filter(Boolean).pop() ?? "";
      const value = el("dd", "project", agent.project);
      if (ON_THIS_MACHINE) {
        value.title = "Click to rename this project";
        value.addEventListener("click", () => this.startProjectRename(agent, value));
      }
      facts.append(el("dt", "", "Project"), value);
      if (agent.projectSource === "mayor") value.append(el("small", "", " · named by the Mayor"));
      if (folder && folder !== agent.project) fact("Folder", folder);
    }
    fact("Model", details?.model?.replace(/^claude-/, ""));
    if (details?.contextTokens != null) {
      fact("Tokens", `${compactNumber(details.contextTokens)} in context · ${compactNumber(details.outputTokens)} written`);
    }
    fact("Here for", duration(now - agent.startedAt));
    // Its tally in the Chronicle for this visit.
    const visit = details?.visit;
    if (visit && (visit.counters.turns > 0 || visit.counters.tools > 0)) {
      const c = visit.counters;
      const places = (Object.entries(c.byPlace) as Array<[Place, number]>).sort((a, b) => b[1] - a[1]).slice(0, 4);
      fact("This visit", [`${c.turns} turn${c.turns === 1 ? "" : "s"}`, `${c.tools} tool call${c.tools === 1 ? "" : "s"}`, c.helpers > 0 ? `${c.helpers} helper${c.helpers === 1 ? "" : "s"}` : "", c.failures > 0 ? `${c.failures} failure${c.failures === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · "));
      if (places.length > 0) fact("Worked at", places.map(([place, n]) => `${PLACE_NAME[place]} ${n}`).join(" · "));
      if (c.waits > 0) fact("Waited on you", `${c.waits} time${c.waits === 1 ? "" : "s"}, ${duration(c.waitSeconds * 1000)} in all`);
      if (c.tokens > 0) fact("Written", `${compactNumber(c.tokens)} tokens`);
      if (visit.titles.length > 0) fact("Titles", visit.titles.map((title) => title.name).join(" · "));
    }

    const log = el("ol", "actions");
    for (const item of actions) {
      const row = el("li", `kind-${item.kind}`);
      row.append(el("time", "", `${duration(now - item.ts)} ago`), el("span", "", item.text));
      log.append(row);
    }
    const post = el("ol", "actions mail");
    for (const item of mail) {
      const mine = item.to === agent.id;
      const other = mine ? (item.from.kind === "user" ? "you" : item.from.name) : item.toName;
      const state = item.deliveredAt === null ? "waiting to be read" : `read ${duration(now - item.deliveredAt)} ago`;
      const row = el("li", item.deliveredAt === null ? "unread" : "");
      row.append(el("time", "", `${mine ? "From" : "To"} ${other}`), el("span", "", `${item.text} (${state})`));
      post.append(row);
    }
    // The day's milestones from the village record, newest first. Waits are shown once, with how long they took.
    const day = el("ol", "actions day");
    for (const item of [...history].reverse()) {
      if (item.kind === "wait" || item.kind === "session") continue;
      const row = el("li", `kind-${item.kind}`);
      const text = item.kind === "resume" ? `Waited on you for ${duration((item.seconds ?? 0) * 1000)}` : item.kind === "reply" ? `“${plainText(item.text)}”` : item.text;
      row.append(el("time", "", new Date(item.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("span", "", text));
      day.append(row);
    }
    this.status.replaceChildren(
      head,
      facts,
      // What is waiting on the user comes before what is only there to read.
      ...(agent.kind === "resident" ? (details?.relays ?? []).map((relay) => this.relayDraft(agent, relay)) : []),
      ...(messenger && details?.confirmIdentity ? [this.identity(agent, details.confirmIdentity)] : []),
      ...(messenger ? (details?.outbox ?? []).map((draft) => this.outgoing(agent, draft)) : []),
      ...(messenger ? this.messengerSections(details) : []),
      ...(details?.manage ? this.manageSection(agent, details.manage) : []),
      ...(tinker ? this.issueSections(agent, details?.issues ?? []) : []),
      ...(agent.kind === "resident" && !messenger && !tinker && !lorekeeper ? [el("h3", "", "My briefing"), marked("briefing", details?.briefing || "Nothing to report yet. Ask me about any villager.")] : []),
      ...(agent.kind === "resident" && details?.proposedNotes !== undefined ? [this.proposal(agent, details.proposedNotes)] : []),
      ...(agent.kind === "resident" && !messenger && !tinker && !lorekeeper ? this.taskSections(agent, details?.tasks ?? []) : []),
      ...(mail.length > 0 ? [el("h3", "", "Mail"), post] : []),
      ...(agent.kind === "resident" ? [...(lorekeeper ? [this.chronicleLink()] : []), this.settingsLink(messenger ? "messenger" : tinker ? "tinker" : lorekeeper ? "lorekeeper" : "mayor")] : []),
      ...(agent.kind === "resident" ? [] : [el("h3", "", "Recent"), actions.length > 0 ? log : el("p", "empty", "Nothing seen yet.")]),
      ...(day.childElementCount > 0 ? [el("h3", "", "Earlier today"), day] : []),
    );

    // Only a main session can be spoken to.
    this.form.hidden = agent.kind === "subagent" || agent.status === "done";
    this.input.placeholder = messenger ? "Ask the Messenger to send something…" : tinker ? "Tell the Tinkerer what is wrong…" : lorekeeper ? "Ask the Lorekeeper about the Chronicle…" : agent.kind === "resident" ? "Ask the Mayor…" : `Speak to ${displayName(agent)}…`;

    this.say(agent, character, details?.lastMessage ?? null);
  }

  /** The Messenger's connections and what he has sent today. */
  private messengerSections(details: AgentDetails | null): HTMLElement[] {
    const list = el("ul", "connections");
    for (const connection of details?.connections ?? []) {
      const row = el("li", connection.on ? "on" : "off");
      row.append(el("strong", "", connection.label), el("span", "", connection.detail));
      list.append(row);
    }
    const sent = el("ul", "actions");
    for (const message of [...(details?.sent ?? [])].reverse()) {
      const row = el("li", "kind-mail");
      row.append(el("time", "", new Date(message.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), el("span", "", `To ${message.to}: ${message.text}`));
      sent.append(row);
    }
    return [el("h3", "", "My connections"), list, el("h3", "", "What I sent today"), sent.childElementCount > 0 ? sent : el("p", "empty", "I have sent nothing yet.")];
  }

  /** Who the Messenger thinks you are on a service: he sends nothing there until you say he has it right. */
  private identity(agent: Agent, who: NonNullable<AgentDetails["confirmIdentity"]>): HTMLElement {
    const box = el("div", "proposal");
    const choice = (label: string, accept: boolean): HTMLButtonElement => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        box.remove();
        this.onIdentity(agent.id, who.service, accept, who.id);
      });
      return button;
    };
    const buttons = el("div", "choices");
    buttons.append(choice("Yes, that is me", true), choice("No", false));
    box.append(el("h3", "", "Is this you on Slack?"), el("p", "briefing", `${who.name} (${who.id})`), el("p", "hint", "Direct messages will go to this account and nowhere else."), buttons);
    return box;
  }

  /** The Mayor's scheduled tasks: any waiting for the user's say-so first, then each with when it next runs and what it last found. */
  private taskSections(agent: Agent, tasks: NonNullable<AgentDetails["tasks"]>): HTMLElement[] {
    if (tasks.length === 0) return [];
    const time = (at: number): string => new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
    const held = tasks.filter((task) => task.awaiting).map((task) => {
      const box = el("div", "proposal");
      const choice = (label: string, keep: boolean): HTMLButtonElement => {
        const button = el("button", "", label);
        button.type = "button";
        button.addEventListener("click", () => {
          box.remove();
          this.onTask(agent.environment, task.id, keep);
        });
        return button;
      };
      const buttons = el("div", "choices");
      buttons.append(choice("Keep", true), choice("Discard", false));
      box.append(el("h3", "", `A task I want to keep: ${task.title}`), el("p", "hint", `${task.schedule}. I set it up after reading outside sources, so it needs your say-so.`), el("p", "briefing", task.instruction), buttons);
      return box;
    });
    const list = el("ul", "tasks");
    for (const task of tasks.filter((entry) => !entry.awaiting)) {
      const row = el("li", task.enabled && !task.done ? "" : "off");
      const state = task.done ? "done" : !task.enabled ? "off" : task.next ? `next ${time(task.next)}` : "";
      row.append(el("strong", "", task.title), el("small", "", [task.schedule, state].filter(Boolean).join(" · ")));
      if (task.last) {
        const result = el("details");
        result.append(el("summary", task.last.failed ? "failed" : task.last.noteworthy ? "noteworthy" : "", `${time(task.last.at)}${task.last.failed ? ": failed" : task.last.noteworthy ? ": worth telling you" : ": nothing to tell"}`));
        result.append(marked("result", task.last.summary));
        // The newest thing worth knowing is shown without a click.
        result.open = task.last.noteworthy;
        row.append(result);
      }
      list.append(row);
    }
    return [...held, ...(list.childElementCount > 0 ? [el("h3", "", "My tasks"), list] : [])];
  }

  /** A message the Messenger has drafted for someone else. It goes nowhere until the user sends it from here, in the words shown. */
  private outgoing(agent: Agent, draft: NonNullable<AgentDetails["outbox"]>[number]): HTMLElement {
    const box = el("div", "proposal");
    const service = draft.service === "teams" ? "Teams" : "Slack";
    const title = el("h3", "", `To ${draft.kind === "channel" ? "the channel " : ""}${draft.toName} on ${service}`);
    if (draft.isNew) title.append(el("span", "new", "new recipient"));
    box.append(title);
    if (draft.state === "sending") {
      box.append(el("p", "hint", "On its way…"), el("p", "briefing", draft.text));
      return box;
    }
    const words = el("textarea");
    words.value = draft.text;
    words.rows = Math.min(8, Math.max(3, Math.ceil(draft.text.length / 38)));
    words.maxLength = 4000;
    words.addEventListener("keydown", (event) => event.stopPropagation());
    words.addEventListener("focus", () => this.onFocus(true));
    words.addEventListener("blur", () => this.onFocus(false));
    const choice = (label: string, send: boolean): HTMLButtonElement => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        if (send && !words.value.trim()) return;
        box.remove();
        this.onOutbox(agent.id, draft.id, send, words.value);
      });
      return button;
    };
    const buttons = el("div", "choices");
    buttons.append(choice(draft.state === "waiting" ? "Send" : "Send again", true), choice("Drop", false));
    const where = el("p", "hint found");
    where.append(el("code", "", draft.toId), draft.found ? ` · found as: ${draft.found}` : " · you have written to them from here before");
    box.append(
      where,
      el("p", "hint", draft.kind === "channel" ? "Sent as your own message, exactly as written here. Everyone in the channel will see it." : "Sent as your own message, exactly as written here."),
      ...(draft.note ? [el("p", "hint warn", draft.note)] : []),
      words,
      buttons,
    );
    return box;
  }

  /** The Mayor's managing of this villager: his offer, how it is going, or a way to start it. */
  private manageSection(agent: Agent, manage: NonNullable<AgentDetails["manage"]>): HTMLElement[] {
    const choice = (label: string, action: "accept" | "decline" | "stop"): HTMLButtonElement => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        button.disabled = true;
        this.onManage(agent.id, action);
      });
      return button;
    };
    const card = el("div", `manage is-${manage.state}`);
    const buttons = el("div", "choices");
    const name = displayName(agent);
    if (manage.state === "offered") {
      card.append(
        el("strong", "", `Shall the Mayor manage ${name}?`),
        el("p", "", `${name} is working through its task in steps and stopping to ask whether to go on. If you say yes, the Mayor tells it to continue each time, until the work is finished. That is your approval for this piece of work, and nothing more: a real question, or a step that reaches outside or cannot be undone, still comes to you.`),
      );
      buttons.append(choice("Yes, keep it going", "accept"), choice("No", "decline"));
    } else if (manage.state === "managing") {
      card.append(el("strong", "", "Managed by the Mayor"), el("p", "", manage.note ? `Waiting for you: ${name} ${manage.note}.` : `He tells ${name} to continue when it stops between steps. Told ${manage.nudges} time${manage.nudges === 1 ? "" : "s"} so far.`));
      buttons.append(choice("Stop managing", "stop"));
    } else {
      // Not managed: a quiet way to start it by hand.
      buttons.append(choice("Have the Mayor keep this going", "accept"));
    }
    card.append(buttons);
    return [card];
  }

  /** The Tinkerer's issues: what is unresolved, opened out, and what was resolved lately, in a line each. */
  private issueSections(agent: Agent, issues: NonNullable<AgentDetails["issues"]>): HTMLElement[] {
    const STATUS = { open: "Open", researching: "Looking into it", suggested: "Fix suggested", resolved: "Resolved" };
    const list = el("ul", "issues");
    for (const issue of issues) {
      const row = el("li", `issue is-${issue.status}`);
      const fold = el("details");
      // What needs a decision is shown opened out, until the user folds it; the window is redrawn often, so their choice is remembered.
      fold.open = this.issueFolds.get(issue.id) ?? issue.status === "suggested";
      fold.addEventListener("toggle", () => this.issueFolds.set(issue.id, fold.open));
      const summary = el("summary");
      summary.append(el("span", "state", STATUS[issue.status]), el("strong", "", issue.title));
      const when = new Date(issue.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      fold.append(summary, el("small", "", `From ${issue.from}${issue.seen > 1 ? ` · reported ${issue.seen} times` : ""} · ${when}`));
      if (issue.report) fold.append(el("h4", "", "Reported"), el("p", "report", issue.report));
      if (issue.findings) fold.append(el("h4", "", "What I found"), marked("briefing", issue.findings));
      if (issue.fix) fold.append(el("h4", "", "The fix I suggest"), marked("briefing", issue.fix));
      if (issue.outside && (issue.findings || issue.fix)) fold.append(el("p", "hint", "Written after he searched the web: weigh it as you would anything found there."));
      const choice = (label: string, action: "resolve" | "reopen" | "remove" | "investigate"): HTMLButtonElement => {
        const button = el("button", "", label);
        button.type = "button";
        button.addEventListener("click", () => {
          button.disabled = true;
          this.onIssue(agent.id, issue.id, action);
        });
        return button;
      };
      const buttons = el("div", "choices");
      if (issue.status === "resolved") buttons.append(choice("Reopen", "reopen"), choice("Remove", "remove"));
      else buttons.append(choice(issue.findings ? "Look again" : "Look into it", "investigate"), choice("Resolved", "resolve"), choice("Remove", "remove"));
      fold.append(buttons);
      row.append(fold);
      list.append(row);
    }
    return [el("h3", "", "Issues I am keeping"), issues.length > 0 ? list : el("p", "empty", "Nothing is broken that I know of. Tell me if something is.")];
  }

  /** Keep one card per thing being asked: new ones are added, settled ones go, and the rest are left exactly as they are. */
  private showAsks(asks: AskView[]): void {
    const wanted = new Set(asks.map((ask) => ask.id));
    for (const card of [...this.asking.children] as HTMLElement[]) if (!wanted.has(card.dataset.ask ?? "")) card.remove();
    const shown = new Set(([...this.asking.children] as HTMLElement[]).map((card) => card.dataset.ask));
    for (const ask of asks) if (!shown.has(ask.id)) this.asking.append(ask.kind === "question" ? this.questionCard(ask) : this.permissionCard(ask));
    this.asking.hidden = asks.length === 0;
  }

  /** A box to type in that keeps the village's keyboard shortcuts out of the way. */
  private typed(placeholder: string): HTMLInputElement {
    const box = el("input");
    box.type = "text";
    box.maxLength = 2000;
    box.placeholder = placeholder;
    box.autocomplete = "off";
    box.addEventListener("keydown", (event) => event.stopPropagation());
    box.addEventListener("focus", () => this.onFocus(true));
    box.addEventListener("blur", () => this.onFocus(false));
    return box;
  }

  /** Send an answer; the card stays, with the problem shown, if it could not be given. */
  private answer(card: HTMLElement, problem: HTMLElement, askId: string, reply: unknown): void {
    const buttons = [...card.querySelectorAll("button")];
    for (const button of buttons) button.disabled = true;
    problem.textContent = "";
    void this.onAnswer(askId, reply).then((trouble) => {
      if (!trouble) return; // the hub takes the card away
      problem.textContent = trouble;
      for (const button of buttons) button.disabled = false;
    });
  }

  /** A tool the villager wants to use: allow it, allow it from now on, or refuse it and say why. */
  private permissionCard(ask: AskView): HTMLElement {
    const card = el("div", "ask");
    card.dataset.ask = ask.id;
    const problem = el("p", "warn");
    const reason = this.typed("Why not (optional, told to the agent)");
    const choice = (label: string, reply: () => unknown, className = ""): HTMLButtonElement => {
      const button = el("button", className, label);
      button.type = "button";
      button.addEventListener("click", () => this.answer(card, problem, ask.id, reply()));
      return button;
    };
    const buttons = el("div", "choices");
    buttons.append(choice("Allow", () => ({ allow: true })), ...(ask.rules ?? []).map((rule, index) => choice(rule, () => ({ allow: true, rule: index }))));
    const refusal = el("div", "choices");
    refusal.append(reason, choice("Deny", () => ({ allow: false, message: reason.value }), "deny"));
    // Another screen cannot answer: it is shown what is being asked, and told where to answer.
    if (!ON_THIS_MACHINE) return this.watchedCard(card, el("h3", "", `Asking for permission: ${ask.title ?? ask.tool}`), el("pre", "detail", ask.detail ?? ""));
    card.append(el("h3", "", `Needs your permission: ${ask.title ?? ask.tool}`), el("pre", "detail", ask.detail ?? ""), buttons, refusal, problem, el("p", "hint", "Also asked in its terminal. Whichever you answer first counts."));
    return card;
  }

  /** A card as another screen sees it: what is asked, with nothing to press. */
  private watchedCard(card: HTMLElement, ...content: HTMLElement[]): HTMLElement {
    card.append(...content, el("p", "hint", "Answer on the computer running Agentville, or in the terminal."));
    return card;
  }

  /** Questions with choices, as the villager wrote them. Any of them can be answered in your own words instead. */
  private questionCard(ask: AskView): HTMLElement {
    const card = el("div", "ask");
    card.dataset.ask = ask.id;
    const problem = el("p", "warn");
    const readers: Array<() => [string, string[]]> = [];
    if (!ON_THIS_MACHINE) {
      return this.watchedCard(card, ...(ask.questions ?? []).map((question) => el("p", "", question.header ? `${question.header}: ${question.question}` : question.question)));
    }
    for (const [index, question] of (ask.questions ?? []).entries()) {
      const set = el("fieldset");
      set.append(el("legend", "", question.header ? `${question.header}: ${question.question}` : question.question));
      const kind = question.multiSelect ? "checkbox" : "radio";
      const picks: Array<{ box: HTMLInputElement; value: () => string }> = [];
      const option = (label: string, description: string | undefined, own?: HTMLInputElement): void => {
        const row = el("label", "option");
        const box = el("input");
        box.type = kind;
        box.name = `${ask.id}-${index}`;
        const words = el("span");
        words.append(el("strong", "", label), ...(description ? [el("small", "", description)] : []), ...(own ? [own] : []));
        row.append(box, words);
        set.append(row);
        picks.push({ box, value: () => (own ? own.value.trim() : label) });
        own?.addEventListener("input", () => (box.checked = own.value.trim() !== ""));
      };
      for (const choice of question.options) option(choice.label, choice.description);
      option("Something else:", undefined, this.typed("in your own words"));
      if (question.multiSelect) set.append(el("small", "hint", "Choose any number."));
      readers.push(() => [question.question, picks.filter((pick) => pick.box.checked).map((pick) => pick.value()).filter((value) => value !== "")]);
      card.append(set);
    }
    const send = el("button", "", "Answer");
    send.type = "button";
    send.addEventListener("click", () => {
      const answers = Object.fromEntries(readers.map((read) => read()));
      if (Object.values(answers).some((chosen) => chosen.length === 0)) return void (problem.textContent = "Choose an answer to each question.");
      this.answer(card, problem, ask.id, { answers });
    });
    const buttons = el("div", "choices");
    buttons.append(send);
    card.append(buttons, problem, el("p", "hint", "Also asked in its terminal. Whichever you answer first counts."));
    return card;
  }

  /** A message a resident has drafted for a villager: the user may reword it, send it as their own, or drop it. */
  private relayDraft(agent: Agent, relay: NonNullable<AgentDetails["relays"]>[number]): HTMLElement {
    const box = el("div", "proposal");
    const words = el("textarea");
    words.value = relay.text;
    words.rows = Math.min(8, Math.max(3, Math.ceil(relay.text.length / 38)));
    words.maxLength = 2000;
    words.addEventListener("keydown", (event) => event.stopPropagation());
    words.addEventListener("focus", () => this.onFocus(true));
    words.addEventListener("blur", () => this.onFocus(false));
    const choice = (label: string, send: boolean): HTMLButtonElement => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        if (send && !words.value.trim()) return;
        box.remove();
        this.onRelay(agent.id, relay.id, send, words.value);
      });
      return button;
    };
    const buttons = el("div", "choices");
    buttons.append(choice(`Send to ${relay.toName}`, true), choice("Drop", false));
    box.append(
      el("h3", "", `For ${relay.toName}, from you`),
      el("p", "hint", relay.afterOutside ? "I drafted this after reading outside sources: check it says only what you would say. It is sent as your own message." : "I drafted this. It is sent as your own message, once you say so."),
      words,
      buttons,
    );
    return box;
  }

  /** Notes a resident wants to keep after reading outside sources: nothing is kept until the user says so. */
  private proposal(agent: Agent, text: string): HTMLElement {
    const box = el("div", "proposal");
    const choice = (label: string, accept: boolean): HTMLButtonElement => {
      const button = el("button", "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        box.remove();
        this.onNotes(agent.id, accept, text);
      });
      return button;
    };
    const buttons = el("div", "choices");
    buttons.append(choice("Keep", true), choice("Discard", false));
    box.append(el("h3", "", "Notes I want to keep"), el("p", "hint", "I wrote these after reading outside sources, so they need your say-so."), el("p", "briefing", text), buttons);
    return box;
  }

  /** Swap a project's name for a box to type a new one in. Enter keeps it (empty: back to the default), Escape or clicking away does not. */
  private startProjectRename(agent: Agent, value: HTMLElement): void {
    if (this.renaming || !ON_THIS_MACHINE) return;
    const box = el("input", "rename");
    box.type = "text";
    box.maxLength = 20;
    box.value = agent.project;
    box.placeholder = "empty for the default";
    this.renaming = true;
    this.onFocus(true);
    const finish = (keep: boolean): void => {
      if (!this.renaming) return;
      this.renaming = false;
      this.onFocus(false);
      const typed = box.value.trim();
      box.replaceWith(value);
      if (keep && typed !== agent.project) this.onProject(agent.id, typed);
    };
    box.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
    box.addEventListener("blur", () => finish(false));
    value.replaceWith(box);
    box.focus();
    box.select();
  }

  /** Swap the name for a box to type a new one in. Enter keeps it, Escape or clicking away does not. */
  private startRename(agent: Agent, name: HTMLElement): void {
    const box = el("input", "rename");
    box.type = "text";
    box.maxLength = MAX_NAME_LENGTH;
    box.value = displayName(agent);
    this.renaming = true;
    this.onFocus(true);
    const finish = (keep: boolean): void => {
      if (!this.renaming) return;
      this.renaming = false;
      this.onFocus(false);
      const typed = box.value.trim();
      box.replaceWith(name);
      if (keep && typed && typed !== displayName(agent)) {
        name.textContent = typed;
        this.onRename(agent.id, typed);
      }
    };
    box.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
    box.addEventListener("blur", () => finish(false));
    name.replaceWith(box);
    box.focus();
    box.select();
  }

  private say(agent: Agent, character: CharacterInfo | null, message: string | null): void {
    const text = message ?? "…";
    if (agent.id === this.speaker && text === this.spoken) return;
    if (agent.id !== this.speaker) this.feedback.textContent = this.input.value = "";
    this.speaker = agent.id;
    this.spoken = text;
    this.stopTyping();
    const body = el("div", "said md");
    const tree = parseMarkdown(text);
    const length = markdownLength(tree);
    const words = el("div", "words");
    words.append(el("strong", "", character ? `${displayName(agent)}, ${character.name}` : displayName(agent)), body);
    this.speech.replaceChildren(portrait(character, 72), words);
    let shown = 0;
    this.typing = window.setInterval(() => {
      shown = Math.min(length, shown + 2);
      renderMarkdown(body, tree, shown);
      body.scrollTop = body.scrollHeight; // keep the line being written in view
      if (shown % 4 === 0) this.onType(character?.id ?? null);
      if (shown >= length) this.stopTyping();
    }, TYPE_MS);
  }

  private finishTyping(): void {
    if (this.typing === undefined) return;
    this.stopTyping();
    const body = this.speech.querySelector<HTMLElement>(".said");
    if (!body) return;
    renderMarkdown(body, parseMarkdown(this.spoken));
    body.scrollTop = 0; // shown all at once, it is read from the top
  }

  private stopTyping(): void {
    if (this.typing !== undefined) window.clearInterval(this.typing);
    this.typing = undefined;
  }
}
