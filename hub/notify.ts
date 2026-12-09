// Noticing when a villager is waiting on the user, and telling them. No AI:
// this has to be immediate and dependable. The watching is pure and tested;
// only `DesktopNotifier` touches the desktop, with the command desktop.ts picks.

import { execFile } from "node:child_process";
import type { Agent } from "../shared/events.ts";
import { labelOf } from "../shared/names.ts";
import { failureReason, notificationCommand } from "./desktop.ts";

/** A wait must last this long before the user is told: most permission requests are answered at once. */
export const NOTIFY_AFTER_MS = 4_000;

export interface WaitChange {
  type: "started" | "ended";
  agent: Agent;
  /** For "ended": how long it waited, in seconds. */
  seconds: number;
}

interface Wait {
  since: number;
  agent: Agent;
  notified: boolean;
}

/** Follows each agent in and out of "waiting". */
export class WaitWatch {
  private waits = new Map<string, Wait>();

  /** Tell it about an agent's latest state. Returns a change if a wait began or ended. */
  observe(agent: Agent, now: number): WaitChange | null {
    const wait = this.waits.get(agent.id);
    if (agent.status === "waiting") {
      if (wait) {
        wait.agent = agent;
        return null;
      }
      this.waits.set(agent.id, { since: now, agent, notified: false });
      return { type: "started", agent, seconds: 0 };
    }
    if (!wait) return null;
    this.waits.delete(agent.id);
    return { type: "ended", agent, seconds: Math.round((now - wait.since) / 1000) };
  }

  /** An agent has left the village. */
  forget(agentId: string, now: number): WaitChange | null {
    const wait = this.waits.get(agentId);
    if (!wait) return null;
    this.waits.delete(agentId);
    return { type: "ended", agent: wait.agent, seconds: Math.round((now - wait.since) / 1000) };
  }

  /** Waits that have lasted long enough to tell the user about, each returned once. */
  due(now: number): Agent[] {
    const ready: Agent[] = [];
    for (const wait of this.waits.values()) {
      if (wait.notified || now - wait.since < NOTIFY_AFTER_MS) continue;
      wait.notified = true;
      ready.push(wait.agent);
    }
    return ready;
  }

  /** How long each waiting agent has been waiting, in ms. */
  waiting(now: number): Array<{ agent: Agent; forMs: number }> {
    return [...this.waits.values()].map((wait) => ({ agent: wait.agent, forMs: now - wait.since }));
  }
}

export interface Notice {
  title: string;
  body: string;
}

/** The wording for a waiting agent. A helper is described by the session that summoned it. */
export function waitingNotice(agent: Agent, parent: Agent | undefined, environmentName: string, reason?: string): Notice {
  const who = parent ?? agent;
  const project = who.project ? ` (${who.project})` : "";
  const helper = parent ? `A helper of ${labelOf(parent)}` : labelOf(agent);
  const what = reason ?? agent.currentAction?.text ?? "Waiting for your answer";
  return { title: `${helper}${project} needs you`, body: `${what} · ${environmentName}` };
}

/** Runs a command and says how it ended, in execFile's shape, so a test can stand in for the desktop. */
export type Runner = (file: string, args: string[], done: (error: unknown) => void) => void;

const runCommand: Runner = (file, args, done) => void execFile(file, args, { timeout: 5000 }, done);

/** Raises desktop notifications (macOS, or Linux with notify-send). Does nothing elsewhere, and never throws. */
export class DesktopNotifier {
  /** Set once the notifier is known to be missing: nothing is gained by trying again. */
  private missing = false;
  /** Set once a failure has been logged, so the hub says so once rather than on every wait. */
  private reported = false;

  constructor(
    private readonly run: Runner = runCommand,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly log: (line: string) => void = (line) => console.error(line),
  ) {}

  show(notice: Notice): void {
    if (this.missing || process.env.AGENTVILLE_NOTIFY === "0") return;
    const command = notificationCommand(notice, this.platform);
    if (!command) return;
    this.run(command.file, command.args, (error) => {
      if (!error) return;
      // Only a missing program is permanent. A timeout or one non-zero exit may pass, so later notices still try.
      const gone = (error as NodeJS.ErrnoException).code === "ENOENT";
      if (gone) this.missing = true;
      // Several waits can fall due together, so more than one attempt may fail before the first is reported.
      if (this.reported) return;
      this.reported = true;
      // The reason, never node's own message: that repeats the command line, which is the notice itself.
      if (gone) {
        this.log(`notification: ${command.file} was not found. Install it (on Linux, the libnotify package), so there will be no desktop notifications until the hub is restarted. Set AGENTVILLE_NOTIFY=0 to silence this.`);
        return;
      }
      const hint = this.platform === "linux" ? ", which usually means no notification daemon can be reached from where the hub runs (over SSH, in tmux, or as a service)" : "";
      this.log(`notification: ${failureReason(command.file, error)}${hint}. Notices are still tried, but this is only said once. Set AGENTVILLE_NOTIFY=0 to silence this.`);
    });
  }
}

const desktop = new DesktopNotifier();

/** Raise a desktop notification. Does nothing where none can be shown, and never throws. */
export const showNotification = (notice: Notice): void => desktop.show(notice);
