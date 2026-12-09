// The Settings panel: what each permanent resident may do in the environment
// being viewed, and what its projects are called. Everything here is read from
// and sent to the hub, which checks every change; nothing is decided in the page.

interface ToolRow {
  name: string;
  /** Whether the hub's rule takes the tool for one that only reads. */
  reads: boolean;
  mode: "rule" | "allow" | "block";
  allowed: boolean;
}

interface Connector {
  server: string;
  label: string;
  on: boolean;
  tools: ToolRow[];
}

import type { AgentDetails } from "../../../shared/events.ts";
import { parseMarkdown } from "./markdown.ts";
import { renderMarkdown } from "./markdownView.ts";

type TaskRow = NonNullable<AgentDetails["tasks"]>[number];

interface View {
  environment: { id: string; name: string; folder: string };
  log: boolean;
  mayor: { enabled: boolean; triageModel: string; model: string; connectors: boolean; sources?: string; longWaitMinutes: number; tasksEnabled: boolean; taskModel: string; manage?: boolean };
  standing?: boolean;
  tasks: TaskRow[];
  messenger: { enabled: boolean; model: string; connections: { slack: { enabled: boolean; others: boolean }; teams: { enabled: boolean } }; slackSelf: string | null };
  tinker: { enabled: boolean; model: string; watch: boolean };
  lorekeeper: { enabled: boolean; model: string; daily: boolean };
  tools: { at: number | null; total: number | null; found: number; refreshing: boolean; connectors: Connector[] };
  projects: Array<{ folder: string; name: string; source: "user" | "mayor" | "folder" }>;
}

type Tab = "mayor" | "tasks" | "messenger" | "tinker" | "lorekeeper" | "village";
const TABS: Array<[Tab, string]> = [
  ["mayor", "Mayor"],
  ["tasks", "Tasks"],
  ["messenger", "Messenger"],
  ["tinker", "Tinkerer"],
  ["lorekeeper", "Lorekeeper"],
  ["village", "Village"],
];
const SOURCES = { user: "named by you", mayor: "named by the Mayor", folder: "the folder's name" };

import { LOOKS } from "../../../shared/season.ts";
import { WEATHERS } from "../../../shared/weather.ts";
import { hubFetch } from "../key.ts";
import { HELD_TIMES, loadHeld, saveHeld, type Held } from "./held.ts";

const LOOK_NAME: Record<string, string> = { spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter", festive: "Winter, decorated" };
const title = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export class SettingsPanel {
  private view: View | null = null;
  private tab: Tab = "mayor";
  private open = new Set<string>();
  /** A tool the user is being asked to confirm allowing, as "server/tool". */
  private confirming: string | null = null;
  private problem = "";
  private poll?: ReturnType<typeof setTimeout>;
  /** Told when the season, weather or time of day to hold changes. */
  onHeld?: (held: Held, changed: keyof Held | "all") => void;

  constructor(
    private root: HTMLElement,
    private environment: () => string | null,
  ) {
    // Clicks and keys in the panel are not for the map.
    root.addEventListener("pointerdown", (event) => event.stopPropagation());
    root.addEventListener("wheel", (event) => event.stopPropagation());
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.hide();
      event.stopPropagation();
    });
  }

  get shown(): boolean {
    return !this.root.hidden;
  }

  show(tab?: Tab): void {
    if (tab) this.tab = tab;
    this.root.hidden = false;
    this.view = null;
    this.problem = "";
    this.render();
    void this.load();
  }

  hide(): void {
    this.root.hidden = true;
    clearTimeout(this.poll);
  }

  toggle(): void {
    if (this.shown) this.hide();
    else this.show();
  }

  /** The environment being viewed changed: the panel follows it. */
  follow(): void {
    if (this.shown) this.show();
  }

  private url(): string | null {
    const id = this.environment();
    return id ? `/environments/${encodeURIComponent(id)}/settings` : null;
  }

  private async load(): Promise<void> {
    const url = this.url();
    if (!url) return;
    try {
      const response = await hubFetch(url);
      if (!response.ok) throw new Error();
      this.take((await response.json()) as View);
    } catch {
      this.problem = "The hub could not be reached.";
      this.render();
    }
  }

  private async send(change: Record<string, unknown>): Promise<void> {
    const url = this.url();
    if (!url) return;
    this.problem = "";
    try {
      const response = await hubFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) });
      const answer = (await response.json()) as View & { error?: string };
      if (!response.ok) {
        this.problem = answer.error ?? "That was refused.";
        return void this.load();
      }
      this.take(answer);
    } catch {
      this.problem = "The hub could not be reached.";
      this.render();
    }
  }

  private take(view: View): void {
    if (view.environment.id !== this.environment()) return;
    this.view = view;
    this.render();
    clearTimeout(this.poll);
    // While the tool list is being refreshed, look again shortly.
    if (view.tools.refreshing && this.shown) this.poll = setTimeout(() => void this.load(), 3000);
  }

  private render(): void {
    const scroll = this.root.querySelector(".settings-body")?.scrollTop ?? 0;
    const head = el("div", "settings-head");
    head.append(el("h2", "", `Settings${this.view ? ` · ${this.view.environment.name}` : ""}`));
    const close = el("button", "close", "×");
    close.type = "button";
    close.title = "Close (Esc)";
    close.addEventListener("click", () => this.hide());
    head.append(close);

    const tabs = el("div", "tabs");
    for (const [id, label] of TABS) {
      const button = el("button", id === this.tab ? "current" : "", label);
      button.type = "button";
      button.addEventListener("click", () => {
        this.tab = id;
        this.render();
      });
      tabs.append(button);
    }

    const body = el("div", "settings-body");
    if (this.problem) body.append(el("p", "problem", this.problem));
    if (!this.view) {
      if (!this.problem) body.append(el("p", "empty", "Reading the settings..."));
      // What this browser holds the village at needs nothing from the hub.
      if (this.tab === "village") this.heldSection(body);
    } else if (this.tab === "mayor") this.mayorTab(body, this.view);
    else if (this.tab === "tasks") this.tasksTab(body, this.view);
    else if (this.tab === "messenger") this.messengerTab(body, this.view);
    else if (this.tab === "tinker") this.tinkerTab(body, this.view);
    else if (this.tab === "lorekeeper") this.lorekeeperTab(body, this.view);
    else this.villageTab(body, this.view);

    this.root.replaceChildren(head, tabs, body);
    body.scrollTop = scroll;
  }

  // --- Building blocks ---------------------------------------------------------

  private toggleRow(label: string, hint: string, on: boolean, change: (on: boolean) => void): HTMLElement {
    const row = el("label", "setting");
    const box = el("input");
    box.type = "checkbox";
    box.checked = on;
    box.addEventListener("change", () => change(box.checked));
    const words = el("span", "words");
    words.append(el("strong", "", label));
    if (hint) words.append(el("small", "", hint));
    row.append(box, words);
    return row;
  }

  private textRow(label: string, value: string, change: (value: string) => void, kind: "text" | "number" = "text"): HTMLElement {
    const row = el("label", "setting field");
    const input = el("input");
    input.type = kind;
    input.value = value;
    if (kind === "number") {
      input.min = "1";
      input.max = "120";
    }
    input.spellcheck = false;
    const commit = (): void => {
      if (input.value.trim() !== value) change(input.value.trim());
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") input.blur();
    });
    row.append(el("strong", "", label), input);
    return row;
  }

  /** A drop-down whose first choice, "Automatic", clears it. */
  private chooseRow(label: string, value: string | undefined, choices: Array<[string, string]>, change: (value: string | undefined) => void): HTMLElement {
    const row = el("label", "setting field");
    const choice = el("select");
    for (const [id, name] of [["", "Automatic"], ...choices] as Array<[string, string]>) {
      const option = el("option", "", name);
      option.value = id;
      option.selected = (value ?? "") === id;
      choice.append(option);
    }
    choice.addEventListener("change", () => change(choice.value || undefined));
    row.append(el("strong", "", label), choice);
    return row;
  }

  /** The season, weather and time of day to hold the village at, kept in this browser. */
  private heldSection(body: HTMLElement): void {
    const held = loadHeld();
    const set = <K extends keyof Held>(key: K, value: string | undefined): void => {
      const next = { ...held };
      if (value === undefined) delete next[key];
      else next[key] = value as Held[K];
      saveHeld(next);
      this.onHeld?.(next, key);
      this.render();
    };
    const head = el("div", "section-head");
    head.append(el("h3", "", "Season, weather and time of day"));
    if (Object.keys(held).length > 0) {
      const clear = el("button", "", "Clear");
      clear.type = "button";
      clear.title = "Back to the calendar, the made-up weather and the clock";
      clear.addEventListener("click", () => {
        saveHeld({});
        this.onHeld?.({}, "all");
        this.render();
      });
      head.append(el("small", "", ""), clear);
    }
    body.append(head);
    body.append(el("p", "where", "The village follows the calendar and the clock. Choose something here and it stays that way, in this browser, until you set it back to Automatic."));
    body.append(this.chooseRow("Season", held.season, LOOKS.map((look) => [look, LOOK_NAME[look] ?? look]), (value) => set("season", value)));
    body.append(this.chooseRow("Weather", held.weather, WEATHERS.map((weather) => [weather, title(weather)]), (value) => set("weather", value)));
    body.append(this.chooseRow("Time of day", held.time, HELD_TIMES.map((time) => [time, title(time)]), (value) => set("time", value)));
  }

  // --- Tabs --------------------------------------------------------------------

  private mayorTab(body: HTMLElement, view: View): void {
    const mayor = view.mayor;
    body.append(this.toggleRow("The Mayor lives here", "He watches over this environment's villagers and answers your questions.", mayor.enabled, (on) => void this.send({ patch: { mayor: { enabled: on } } })));
    if (!mayor.enabled) return;
    body.append(
      this.textRow("Model for conversation", mayor.model, (value) => void this.send({ patch: { mayor: { model: value } } })),
      this.textRow("Model for triage", mayor.triageModel, (value) => void this.send({ patch: { mayor: { triageModel: value } } })),
      this.textRow("Minutes a villager waits before he is told", String(mayor.longWaitMinutes), (value) => void this.send({ patch: { mayor: { longWaitMinutes: Number(value) } } }), "number"),
      this.toggleRow(
        "Offer to manage villagers",
        "When a villager is working through its task in steps and stops only to ask whether to go on, he offers to manage it. If you accept, in that villager's status window, he tells it to continue each time until the work is finished. A real question, a step that reaches outside or cannot be undone, a problem, or the work being done comes back to you. Nothing is managed until you say yes for that villager." +
          (view.standing
            ? " This environment's CLAUDE.md says his word on this is yours, so sessions started since then will go on when he tells them."
            : ` Not ready yet: a session treats his message as automated and waits for you, until your CLAUDE.md says his word on this is yours. Run "npm run manage -- on --env ${view.environment.id}" in the Agentville folder to add that paragraph, then start new sessions.`),
        mayor.manage === true,
        (on) => void this.send({ patch: { mayor: { manage: on } } }),
      ),
      this.toggleRow("Read outside sources", "His clerk may read this environment's connectors. It can never send, create or change anything.", mayor.connectors, (on) => void this.send({ patch: { mayor: { connectors: on } } })),
    );
    if (!mayor.connectors) return;
    body.append(this.textRow("Where your things are kept (e.g. “Mail is in Gmail, chat is in Slack”)", mayor.sources ?? "", (value) => void this.send({ patch: { mayor: { sources: value } } })));

    const tools = view.tools;
    const head = el("div", "section-head");
    head.append(el("h3", "", "Connectors"));
    const when = tools.refreshing ? "Looking for tools... this takes about a minute." : tools.at ? `${tools.found} tools found, ${new Date(tools.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "Not looked for yet.";
    head.append(el("small", "", when));
    const refresh = el("button", "", "Refresh tool list");
    refresh.type = "button";
    refresh.disabled = tools.refreshing;
    refresh.addEventListener("click", () => void this.send({ refreshTools: true }));
    head.append(refresh);
    body.append(head);
    if (tools.connectors.length === 0 && !tools.refreshing) body.append(el("p", "empty", "No connectors have been found for this environment."));

    for (const connector of tools.connectors) {
      const readable = connector.tools.filter((tool) => tool.allowed).length;
      const row = el("div", `connector${connector.on ? "" : " off"}`);
      const box = el("input");
      box.type = "checkbox";
      box.checked = connector.on;
      box.title = connector.on ? "Switch this connector off for the Mayor" : "Switch this connector on for the Mayor";
      box.addEventListener("change", () => void this.send({ connector: connector.server, on: box.checked }));
      const opened = this.open.has(connector.server);
      const title = el("button", "connector-title");
      title.type = "button";
      title.append(el("strong", "", connector.label), el("small", "", connector.on ? `${readable} of ${connector.tools.length} tools readable` : "switched off"), el("span", "chevron", opened ? "▾" : "▸"));
      title.addEventListener("click", () => {
        if (opened) this.open.delete(connector.server);
        else this.open.add(connector.server);
        this.render();
      });
      row.append(box, title);
      body.append(row);
      if (!opened) continue;

      const list = el("ul", "tools");
      for (const tool of connector.tools) {
        const key = `${connector.server}/${tool.name}`;
        const item = el("li", tool.allowed ? "allowed" : "refused");
        if (this.confirming === key) {
          item.className = "confirm";
          item.append(el("span", "", `Let the clerk call ${tool.name}? Its name suggests it may send or change something, and the clerk reads text written by other people.`));
          const yes = el("button", "", "Allow it");
          const no = el("button", "", "Cancel");
          yes.type = no.type = "button";
          yes.addEventListener("click", () => {
            this.confirming = null;
            void this.send({ tool: tool.name, mode: "allow" });
          });
          no.addEventListener("click", () => {
            this.confirming = null;
            this.render();
          });
          item.append(yes, no);
          list.append(item);
          continue;
        }
        const verdict = !connector.on
          ? "connector off"
          : tool.mode === "allow"
            ? "allowed by you"
            : tool.mode === "block"
              ? "blocked by you"
              : tool.reads
                ? "reads: allowed"
                : "may change something: refused";
        const choice = el("select");
        for (const [value, label] of [
          ["rule", "Rule decides"],
          ["allow", "Always allow"],
          ["block", "Always block"],
        ] as const) {
          const option = el("option", "", label);
          option.value = value;
          option.selected = tool.mode === value;
          choice.append(option);
        }
        choice.addEventListener("change", () => {
          // Overruling the rule in the risky direction is asked about first.
          if (choice.value === "allow" && !tool.reads) {
            this.confirming = key;
            return this.render();
          }
          void this.send({ tool: tool.name, mode: choice.value });
        });
        item.append(el("code", "", tool.name), el("small", "", verdict), choice);
        list.append(item);
      }
      body.append(list);
    }
  }

  /** What the Mayor does on a schedule. He sets tasks up in conversation; here they are switched, retimed, run and removed. */
  private tasksTab(body: HTMLElement, view: View): void {
    if (!view.mayor.enabled) {
      body.append(el("p", "empty", "Tasks are the Mayor's, and he does not live in this environment. Switch him on under Mayor."));
      return;
    }
    body.append(
      this.toggleRow("Run scheduled tasks", "Switched off, the tasks are kept but none starts. They only run while the hub is running.", view.mayor.tasksEnabled, (on) => void this.send({ patch: { mayor: { tasksEnabled: on } } })),
      this.textRow("Model for tasks", view.mayor.taskModel, (value) => void this.send({ patch: { mayor: { taskModel: value } } })),
    );
    const head = el("div", "section-head");
    head.append(el("h3", "", "Tasks"), el("small", "", view.mayor.connectors ? "Runs may read the village and your outside sources. They cannot send or change anything." : "Runs may read the village only: outside sources are off, under Mayor."));
    const again = el("button", "", "Reload");
    again.type = "button";
    again.title = "Show the latest results";
    again.addEventListener("click", () => void this.load());
    head.append(again);
    body.append(head);
    if (view.tasks.length === 0) {
      body.append(el("p", "empty", "None yet. Ask the Mayor for one in the village, in your own words: “check my mail every minute and tell me about anything from a customer”, “at 3, tell me whether Bram has finished”, “brief me every weekday at 7:30”."));
      return;
    }
    const time = (at: number): string => new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
    for (const task of view.tasks) {
      const act = (action: Record<string, unknown>): void => void this.send({ task: { id: task.id, ...action } });
      const box = el("div", `task${task.enabled && !task.awaiting && !task.done ? "" : " idle"}`);
      const top = el("div", "task-top");
      const on = el("input");
      on.type = "checkbox";
      on.checked = task.enabled && !task.awaiting;
      on.disabled = task.done || task.awaiting;
      on.title = "Switch this task on or off";
      on.addEventListener("change", () => act({ enabled: on.checked }));
      const state = task.awaiting ? "waiting for you to keep it" : task.done ? "done" : !task.enabled ? "off" : !view.mayor.tasksEnabled ? "tasks are switched off" : task.next ? `next ${time(task.next)}` : "";
      const words = el("span", "words");
      words.append(el("strong", "", task.title), el("small", "", [task.schedule, state, `run ${task.runs} time${task.runs === 1 ? "" : "s"}`].filter(Boolean).join(" · ")));
      top.append(on, words);
      box.append(top, el("p", "instruction", task.instruction));

      const controls = el("div", "task-controls");
      if (task.awaiting) {
        const keep = el("button", "", "Keep");
        keep.type = "button";
        keep.addEventListener("click", () => act({ keep: true }));
        controls.append(el("small", "", "Set up after the Mayor read outside sources, so it needs your say-so."), keep);
      } else if (!task.done) {
        if (task.everyMinutes !== null) {
          const label = el("label");
          const minutes = el("input");
          minutes.type = "number";
          minutes.min = "1";
          minutes.max = "10080";
          minutes.value = String(task.everyMinutes);
          const commit = (): void => {
            if (Number(minutes.value) !== task.everyMinutes) act({ everyMinutes: Number(minutes.value) });
          };
          minutes.addEventListener("blur", commit);
          minutes.addEventListener("keydown", (event) => {
            if (event.key === "Enter") minutes.blur();
          });
          label.append("Every ", minutes, " min");
          controls.append(label);
        }
        const tell = el("select");
        tell.title = "When you are notified of a run";
        for (const [value, label] of [["noteworthy", "Tell me when it matters"], ["always", "Tell me every run"], ["never", "Never tell me"]] as const) {
          const option = el("option", "", label);
          option.value = value;
          option.selected = task.tell === value;
          tell.append(option);
        }
        tell.addEventListener("change", () => act({ tell: tell.value }));
        const now = el("button", "", "Run now");
        now.type = "button";
        now.addEventListener("click", () => act({ runNow: true }));
        controls.append(tell, now);
      }
      const remove = el("button", "", task.awaiting ? "Discard" : "Delete");
      remove.type = "button";
      remove.addEventListener("click", () => act({ remove: true }));
      controls.append(remove);
      box.append(controls);

      if (task.last) {
        const result = el("details", "task-result");
        const key = `task/${task.id}`;
        result.open = this.open.has(key);
        result.addEventListener("toggle", () => (result.open ? this.open.add(key) : this.open.delete(key)));
        result.append(el("summary", task.last.failed ? "failed" : task.last.noteworthy ? "noteworthy" : "", `Last run ${time(task.last.at)}${task.last.failed ? ": failed" : task.last.noteworthy ? ": worth telling you" : ": nothing to tell"}`));
        const text = el("div", "md");
        renderMarkdown(text, parseMarkdown(task.last.summary));
        result.append(text);
        box.append(result);
      }
      body.append(box);
    }
  }

  private lorekeeperTab(body: HTMLElement, view: View): void {
    const lorekeeper = view.lorekeeper;
    body.append(
      this.toggleRow(
        "The Lorekeeper lives here",
        "He keeps the Chronicle and answers questions about it: how this week compares with last, which project fails most, what you are close to earning. He only reads: the village counts everything itself, with or without him, and he cannot change the book, message a villager or look outside the village.",
        lorekeeper.enabled,
        (on) => void this.send({ patch: { lorekeeper: { enabled: on } } }),
      ),
    );
    if (!lorekeeper.enabled) return;
    body.append(
      this.textRow("Model", lorekeeper.model, (value) => void this.send({ patch: { lorekeeper: { model: value } } })),
      this.toggleRow(
        "Write a daily entry",
        "Once a day is over he writes three or four sentences on it, shown at the top of the Chronicle. It is the only thing in the Chronicle a model writes.",
        lorekeeper.daily,
        (on) => void this.send({ patch: { lorekeeper: { daily: on } } }),
      ),
    );
  }

  private tinkerTab(body: HTMLElement, view: View): void {
    const tinker = view.tinker;
    body.append(
      this.toggleRow(
        "The Tinkerer lives here",
        "Problems are reported to him: by you, by a villager that is stuck, or by the village's own checks. He finds the cause and suggests a fix. He never changes anything himself.",
        tinker.enabled,
        (on) => void this.send({ patch: { tinker: { enabled: on } } }),
      ),
    );
    if (!tinker.enabled) return;
    body.append(
      this.textRow("Model", tinker.model, (value) => void this.send({ patch: { tinker: { model: value } } })),
      this.toggleRow(
        "Keep watch",
        "He looks into new issues by himself (up to six an hour), takes over from the Mayor when a villager keeps failing, and checks the village's workings a few times a day: hooks, connectors that have stopped working, and the sign-in. Off, he acts only when you speak to him.",
        tinker.watch,
        (on) => void this.send({ patch: { tinker: { watch: on } } }),
      ),
    );
    const check = el("button", "", "Run the upkeep checks now");
    check.type = "button";
    check.addEventListener("click", () => {
      check.disabled = true;
      check.textContent = "Checking… what fails appears in his issue list";
      void this.send({ upkeep: true });
    });
    body.append(
      check,
      el(
        "p",
        "hint",
        "What he may read: the village record, Agentville's own folder, and the folder of any session with an open issue. Files that usually hold secrets (.env, keys, credentials) are denied to him. He can search the web but not open a page of his choosing, and has no connectors.",
      ),
    );
  }

  private messengerTab(body: HTMLElement, view: View): void {
    const messenger = view.messenger;
    body.append(this.toggleRow("The Messenger lives here", "He carries messages out of the village, through the connections switched on below and no others.", messenger.enabled, (on) => void this.send({ patch: { messenger: { enabled: on } } })));
    if (!messenger.enabled) return;
    body.append(this.textRow("Model", messenger.model, (value) => void this.send({ patch: { messenger: { model: value } } })));
    const head = el("div", "section-head");
    head.append(el("h3", "", "Connections"));
    body.append(head);
    const slack = messenger.connections.slack.enabled;
    body.append(this.toggleRow("Slack: direct messages to me", "He may message you on Slack, as you. Slack does not notify you of your own messages.", slack, (on) => void this.send({ patch: { messenger: { connections: { slack: { enabled: on } } } } })));
    const approved = "He looks them up and drafts the message; nothing goes until you press Send on it in his status window, and it goes exactly as you approved it.";
    if (slack) {
      body.append(this.toggleRow("Slack: other people and channels", approved, messenger.connections.slack.others, (on) => void this.send({ patch: { messenger: { connections: { slack: { others: on } } } } })));
    }
    body.append(this.toggleRow("Teams: people and channels", approved, messenger.connections.teams.enabled, (on) => void this.send({ patch: { messenger: { connections: { teams: { enabled: on } } } } })));
    if (!slack) return;
    const who = el("div", "setting plain");
    if (messenger.slackSelf) {
      who.append(el("span", "words", `Confirmed as ${messenger.slackSelf}.`));
      const forget = el("button", "", "Forget");
      forget.type = "button";
      forget.title = "He will ask you to confirm who you are again";
      forget.addEventListener("click", () => void this.send({ forgetSlack: true }));
      who.append(forget);
    } else {
      who.append(el("span", "words", "Not confirmed yet: the first time he is asked to send, he will ask you to confirm which Slack account is yours."));
    }
    body.append(who);
  }

  private villageTab(body: HTMLElement, view: View): void {
    const where = el("p", "where", "This village shows Claude Code sessions whose config folder is ");
    where.append(el("code", "", view.environment.folder), ". Its settings and records are kept there, under agentville/.");
    body.append(where);
    body.append(this.toggleRow("Keep the village record", "A journal of what each villager did, kept in this environment's own folder. The Mayor reads it.", view.log, (on) => void this.send({ patch: { log: on } })));
    const head = el("div", "section-head");
    head.append(el("h3", "", "Projects"));
    body.append(head);
    if (view.projects.length === 0) body.append(el("p", "empty", "No projects have been seen yet."));
    const list = el("ul", "projects");
    for (const project of view.projects) {
      const item = el("li");
      const input = el("input");
      input.type = "text";
      input.maxLength = 24;
      input.spellcheck = false;
      input.value = project.source === "user" ? project.name : "";
      input.placeholder = project.name;
      input.title = "Type a name and press Enter; clear it to give the name back";
      const commit = (): void => {
        if (input.value.trim() !== (project.source === "user" ? project.name : "")) void this.send({ project: { folder: project.folder, name: input.value.trim() } });
      };
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") input.blur();
      });
      const words = el("span", "words");
      words.append(el("small", "", SOURCES[project.source]), el("small", "folder", project.folder));
      item.append(input, words);
      list.append(item);
    }
    body.append(list);
    this.heldSection(body);
  }
}
