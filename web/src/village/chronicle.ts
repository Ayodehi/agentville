// The Chronicle's window: the village's level, streak, totals and records, its
// projects and buildings, and every achievement with how far along it is.
// Everything shown is read from the hub; nothing here counts anything.

import type { AchievementView } from "../../../shared/achievements.ts";
import type { ChronicleView } from "../../../shared/chronicle.ts";
import type { Counters } from "../../../shared/stats.ts";
import { hubFetch } from "../key.ts";
import { compactNumber, duration } from "./selection.ts";

type Tab = "village" | "projects" | "buildings" | "achievements";
const TABS: Array<[Tab, string]> = [
  ["village", "Village"],
  ["projects", "Projects"],
  ["buildings", "Buildings"],
  ["achievements", "Achievements"],
];
const TIER_WORD = ["", "I", "II", "III", "IV", "V", "VI"];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const whole = (n: number): string => n.toLocaleString("en-US");
const dateOf = (ts: number): string => new Date(ts).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
const dayWord = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });

/** A bar filled to `part` of `all`. */
function bar(part: number, all: number, className = "bar"): HTMLElement {
  const outer = el("div", className);
  const inner = el("div");
  inner.style.width = `${Math.max(0, Math.min(100, all > 0 ? (part / all) * 100 : 0))}%`;
  outer.append(inner);
  return outer;
}

export class ChroniclePanel {
  private view: ChronicleView | null = null;
  private tab: Tab = "village";
  private problem = "";
  private loading = false;
  /** Asked to read again while a reading was under way. */
  private again = false;
  /** Told the buildings' levels whenever they are read, so the map can show them. */
  onLevels?: (levels: Record<string, number>) => void;
  /** Told how far along each of the village's works is, whenever the Chronicle is read. */
  onWorks?: (stages: Record<string, number>) => void;

  constructor(
    private root: HTMLElement,
    private environment: () => string | null,
  ) {
    // Clicks and keys in the window are not for the map.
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
    this.render();
    void this.load();
  }

  hide(): void {
    this.root.hidden = true;
  }

  toggle(): void {
    if (this.shown) this.hide();
    else this.show();
  }

  /** The environment in view changed: what is shown belongs to the other one. */
  follow(): void {
    this.view = null;
    void this.load();
  }

  /** Read the book again: something was earned, or the window was opened. Also keeps the map's building levels current. */
  async load(): Promise<void> {
    const id = this.environment();
    if (!id) return;
    if (this.loading) {
      // What is being read may be stale, or another environment's: read once more when it is done.
      this.again = true;
      return;
    }
    this.loading = true;
    try {
      const response = await hubFetch(`/environments/${encodeURIComponent(id)}/stats`);
      if (!response.ok) throw new Error();
      const view = (await response.json()) as ChronicleView;
      if (id !== this.environment()) return;
      this.view = view;
      this.problem = "";
      this.onLevels?.(Object.fromEntries(view.buildings.map((building) => [building.place, building.level])));
      this.onWorks?.(Object.fromEntries((view.works ?? []).map((work) => [work.id, work.stage])));
    } catch {
      this.problem = "The Chronicle could not be read from the hub.";
    } finally {
      this.loading = false;
      if (this.again) {
        this.again = false;
        void this.load();
      } else if (this.shown) this.render();
    }
  }

  private render(): void {
    const head = el("div", "settings-head");
    const close = el("button", "close", "×");
    close.type = "button";
    close.title = "Close (Esc)";
    close.addEventListener("click", () => this.hide());
    head.append(el("h2", "", "The Chronicle"), close);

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
      if (!this.problem) body.append(el("p", "dim", "Opening the book..."));
    } else if (this.tab === "village") this.villageTab(body, this.view);
    else if (this.tab === "projects") this.projectsTab(body, this.view);
    else if (this.tab === "buildings") this.buildingsTab(body, this.view);
    else this.achievementsTab(body, this.view);
    this.root.replaceChildren(head, tabs, body);
  }

  private villageTab(body: HTMLElement, view: ChronicleView): void {
    const top = el("div", "chronicle-top");
    const level = el("div", "level");
    level.append(el("strong", "", `Level ${view.level.level}`), bar(view.level.into, view.level.span), el("small", "", `${whole(view.level.into)} of ${whole(view.level.span)} experience to level ${view.level.level + 1}`));
    const streak = el("div", "streak");
    streak.append(el("strong", "", view.streak.days > 0 ? `${view.streak.days} day${view.streak.days === 1 ? "" : "s"} running` : "No run of days yet"), el("small", "", view.streak.best > 0 ? `Longest: ${view.streak.best}` : "Work on two days in a row to start one"));
    top.append(level, streak);
    body.append(top);

    if (view.entry) {
      const entry = el("blockquote", "entry");
      entry.append(el("p", "", view.entry.text), el("small", "", `The Lorekeeper, on ${dayWord(view.entry.day)}`));
      body.append(entry);
    }

    body.append(el("h3", "", "The last thirty days"), this.chart(view));

    body.append(el("h3", "", "Today and in all"), this.totals(view.today, view.lifetime));

    const records = el("dl", "records");
    const record = (label: string, value: string | null): void => {
      if (value) records.append(el("dt", "", label), el("dd", "", value));
    };
    record("Busiest day", view.records.busiestDay ? `${whole(view.records.busiestDay.turns)} turns, ${dayWord(view.records.busiestDay.day)}` : null);
    record("Most villagers at once", view.records.crowd > 0 ? whole(view.records.crowd) : null);
    record("Longest run without a failure", view.records.cleanRun > 0 ? `${whole(view.records.cleanRun)} turns` : null);
    record("Quickest answer to a waiting villager", view.records.quickestAnswer !== null ? duration(view.records.quickestAnswer * 1000) : null);
    if (records.childElementCount > 0) body.append(el("h3", "", "Records"), records);

    body.append(el("p", "dim", `Counted since ${dateOf(view.since)}.${view.backfilled ? " Earlier days were read in from the village record, which holds prompts, turns, failures and waits but not which building work was done at, nor tokens." : ""} Tokens are those written in turns that ended while the hub was running.`));
  }

  /** Turns per day as bars, with failures marked on top. */
  private chart(view: ChronicleView): HTMLElement {
    const most = Math.max(1, ...view.days.map((day) => day.turns));
    const chart = el("div", "chart");
    for (const day of view.days) {
      const column = el("div", "day");
      column.title = `${dayWord(day.day)}: ${whole(day.turns)} turn${day.turns === 1 ? "" : "s"}, ${whole(day.failures)} failure${day.failures === 1 ? "" : "s"}, ${whole(day.xp)} experience`;
      const turns = el("div", "turns");
      turns.style.height = `${(day.turns / most) * 100}%`;
      column.append(turns);
      if (day.failures > 0) column.classList.add("failed");
      chart.append(column);
    }
    const wrap = el("div", "chart-wrap");
    const ends = el("div", "chart-ends");
    ends.append(el("small", "", dayWord(view.days[0]!.day)), el("small", "", `turns a day, most ${whole(most)}`), el("small", "", "today"));
    wrap.append(chart, ends);
    return wrap;
  }

  private totals(today: Counters, all: Counters): HTMLElement {
    const table = el("table", "totals");
    const head = el("tr");
    head.append(el("th"), el("th", "", "Today"), el("th", "", "In all"));
    table.append(head);
    const row = (label: string, pick: (c: Counters) => string): void => {
      const line = el("tr");
      line.append(el("td", "", label), el("td", "", pick(today)), el("td", "", pick(all)));
      table.append(line);
    };
    row("Prompts", (c) => whole(c.prompts));
    row("Turns finished", (c) => whole(c.turns));
    row("of which ran tests", (c) => whole(c.testedTurns));
    row("Tool calls", (c) => whole(c.tools));
    row("Failures", (c) => whole(c.failures));
    row("Helpers", (c) => whole(c.helpers));
    row("Sessions", (c) => whole(c.sessions));
    row("Waits on you", (c) => (c.waits > 0 ? `${whole(c.waits)}, ${duration((c.waitSeconds / c.waits) * 1000)} on average` : "0"));
    row("Time in turns", (c) => duration(c.workSeconds * 1000));
    row("Tokens written", (c) => compactNumber(c.tokens));
    row("Experience", (c) => whole(c.xp));
    return table;
  }

  private projectsTab(body: HTMLElement, view: ChronicleView): void {
    if (view.projects.length === 0) return void body.append(el("p", "dim", "No project has been worked in since the Chronicle began."));
    const table = el("table", "totals");
    const head = el("tr");
    for (const label of ["Project", "Level", "Turns", "Tests", "Failures", "Time", "Tokens"]) head.append(el("th", "", label));
    table.append(head);
    for (const project of view.projects) {
      const c = project.counters;
      const line = el("tr");
      const name = el("td", "", project.name);
      name.title = project.folder;
      line.append(name, el("td", "", String(project.level)), el("td", "", whole(c.turns)), el("td", "", whole(c.testedTurns)), el("td", "", whole(c.failures)), el("td", "", duration(c.workSeconds * 1000)), el("td", "", compactNumber(c.tokens)));
      table.append(line);
    }
    body.append(table);
  }

  private buildingsTab(body: HTMLElement, view: ChronicleView): void {
    for (const building of view.buildings) {
      const row = el("div", "building");
      const words = el("div", "words");
      words.append(el("strong", "", building.name), el("small", "", building.work));
      const level = el("span", "pips", building.level > 0 ? "◆".repeat(building.level) : "");
      level.title = `Level ${building.level}`;
      const progress = el("div", "progress");
      progress.append(bar(building.count, building.next ?? building.count), el("small", "", building.next === null ? `${whole(building.count)} pieces of work` : `${whole(building.count)} of ${whole(building.next)} for level ${building.level + 1}`));
      row.append(words, level, progress);
      body.append(row);
    }
    // What the village is building on its plots, after the buildings it has always had.
    for (const work of view.works ?? []) {
      const row = el("div", "building");
      const words = el("div", "words");
      words.append(el("strong", "", work.name), el("small", "", work.title ?? "A bare plot, waiting"));
      const level = el("span", "pips", "◆".repeat(work.stage));
      level.title = `Stage ${work.stage} of ${work.stages}`;
      const progress = el("div", "progress");
      progress.append(bar(work.value, work.next?.figure ?? work.value), el("small", "", work.next ? `${work.next.title}: ${work.next.what.toLowerCase()}` : "Finished"));
      row.append(words, level, progress);
      body.append(row);
    }
  }

  private achievementsTab(body: HTMLElement, view: ChronicleView): void {
    const earned = view.achievements.filter((achievement) => achievement.tier > 0).length;
    body.append(el("p", "dim", `${earned} of ${view.achievements.length} begun.`));
    // Those earned first, the furthest along at the top; then those still to come, nearest first.
    const nearness = (a: AchievementView): number => (a.next ? a.value / a.next.figure : 1);
    const order = [...view.achievements].sort((a, b) => Number(b.tier > 0) - Number(a.tier > 0) || b.tier / b.tiers - a.tier / a.tiers || nearness(b) - nearness(a));
    for (const achievement of order) {
      const row = el("div", `achievement${achievement.tier > 0 ? " earned" : ""}`);
      const title = el("div", "title");
      title.append(el("strong", "", achievement.tiers > 1 && achievement.tier > 0 ? `${achievement.name} ${TIER_WORD[achievement.tier] ?? achievement.tier}` : achievement.name));
      if (achievement.tiers > 1) title.append(el("span", "pips", `${"★".repeat(achievement.tier)}${"☆".repeat(achievement.tiers - achievement.tier)}`));
      row.append(title);
      if (achievement.earned) row.append(el("small", "", `${achievement.earned} · ${dateOf(achievement.at.at(-1)!)}`));
      if (achievement.next) {
        const next = el("div", "progress");
        next.append(bar(achievement.value, achievement.next.figure), el("small", "", `${achievement.tier > 0 ? "Next: " : ""}${achievement.next.what} (${whole(Math.min(achievement.value, achievement.next.figure))} so far)`));
        row.append(next);
      }
      body.append(row);
    }
  }
}
