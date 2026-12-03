// Messages the Messenger has drafted for other people, and the rules for
// carrying them. He never sends one of these himself: each waits for the user,
// who may reword it, send it or drop it. Once approved, his gate lets through
// only the calls laid down here for that connection, to exactly the recipient
// and with exactly the words the user approved.
//
// The connections are data: to teach him a new service, describe its lookups
// and the calls that make up a send.

import { randomBytes } from "node:crypto";

export type Service = "slack" | "teams";
export type RecipientKind = "person" | "channel";

/** Where an argument's value must come from. */
type Source = "id" | "teamId" | "text" | "chat" | "members";

interface Step {
  /** The connector tool's own name, without its server. */
  tool: string;
  /** Arguments that must be present, and what each must equal. */
  args: Record<string, Source>;
  /** Arguments that may also be given, with the only values allowed. Anything not listed is refused. */
  optional?: Record<string, unknown[]>;
  /** For a step that opens a conversation: how to find its ID in what the tool answers, for the next step. */
  captures?: RegExp;
}

interface Route {
  kind: RecipientKind;
  /** What such a recipient's ID looks like. */
  id: RegExp;
  /** Whether it sits inside a team that must be named as well. */
  team?: RegExp;
  /** The calls that deliver a message, in order; the last one is the send. */
  steps: Step[];
}

export interface Connection {
  id: Service;
  label: string;
  /** The connector's server name must match this. */
  server: RegExp;
  /** Tools that find a recipient. They only read, and may be called on any errand. */
  lookups: string[];
  routes: Route[];
  /** The longest message it will carry. */
  maxText: number;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CONNECTIONS: Connection[] = [
  {
    id: "slack",
    label: "Slack",
    server: /slack/i,
    lookups: ["slack_search_users", "slack_search_channels"],
    maxText: 4000,
    routes: (["person", "channel"] as const).map((kind) => ({
      kind,
      id: kind === "person" ? /^[UW][A-Z0-9]{6,14}$/ : /^[CG][A-Z0-9]{6,14}$/,
      // Never a reply in someone's thread, and never a saved draft sent in its place.
      steps: [{ tool: "slack_send_message", args: { channel_id: "id", message: "text" }, optional: { unfurl_app_links: [true, false], reply_broadcast: [false] } }],
    })),
  },
  {
    id: "teams",
    label: "Teams",
    server: /microsoft|m365|teams/i,
    lookups: ["search_people", "teams_list_teams", "teams_list_channels"],
    maxText: 4000,
    routes: [
      {
        kind: "person",
        id: /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[^\s@"']+@[^\s@"']+\.[^\s@"']+)$/i,
        steps: [
          // A one-to-one chat with them is opened (or found, if there is one already), then written in.
          { tool: "teams_create_chat", args: { members: "members" }, optional: { chatType: ["oneOnOne"] }, captures: /19:[A-Za-z0-9_.\-]+@(?:unq\.gbl\.spaces|thread\.v2|thread\.tacv2|thread\.skype)/ },
          { tool: "teams_send_chat_message", args: { chatId: "chat", body: "text" }, optional: { bodyType: ["text"] } },
        ],
      },
      {
        kind: "channel",
        id: /^19:[A-Za-z0-9_.\-]+@thread\.(?:tacv2|skype|v2)$/,
        team: GUID,
        steps: [{ tool: "teams_send_channel_message", args: { teamId: "teamId", channelId: "id", body: "text" }, optional: { bodyType: ["text"] } }],
      },
    ],
  },
];

export const connection = (service: string): Connection | undefined => CONNECTIONS.find((c) => c.id === service);
export const routeFor = (service: string, kind: string): Route | undefined => connection(service)?.routes.find((route) => route.kind === kind);

/** A connector tool's server and own name. */
export function toolParts(tool: string): { server: string; name: string } | null {
  const match = /^mcp__((?:(?!__).)+)__(.+)$/.exec(tool);
  return match ? { server: match[1]!, name: match[2]! } : null;
}

const belongs = (tool: string, to: Connection): string | null => {
  const parts = toolParts(tool);
  return parts && to.server.test(parts.server) ? parts.name : null;
};

/** Whether a call only looks a recipient up on one of the services given. */
export function isLookup(tool: string, services: Service[]): boolean {
  return CONNECTIONS.some((c) => services.includes(c.id) && c.lookups.includes(belongs(tool, c) ?? ""));
}

export interface Recipient {
  service: Service;
  kind: RecipientKind;
  id: string;
  teamId?: string;
  /** What the Messenger calls them. The ID is what counts. */
  name: string;
  /** The connector the ID was found through. Where known, the message goes out through that one and no other. */
  server?: string;
}

/** Message text as compared: line endings and the space around it do not matter, everything else does. */
export const sameText = (a: unknown, b: string): boolean => typeof a === "string" && a.replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();

/** One approved message on its way out. */
export interface Delivery {
  to: Recipient;
  text: string;
  /** Which step comes next. */
  step: number;
  /** The conversation opened for it, where the route has such a step. */
  chat: string | null;
  /** The send itself was let through. */
  handed: boolean;
  /** The service answered the send. */
  confirmed: boolean;
  link: string | null;
}

export const startDelivery = (to: Recipient, text: string): Delivery => ({ to, text, step: 0, chat: null, handed: false, confirmed: false, link: null });

/**
 * The ruling on one call while an approved message is going out: only the
 * route's next step passes, and only with exactly the approved recipient and
 * words. Passing a step moves the delivery on.
 */
export function deliveryPermits(tool: string, input: unknown, delivery: Delivery): boolean {
  const to = connection(delivery.to.service);
  const route = routeFor(delivery.to.service, delivery.to.kind);
  const step = route?.steps[delivery.step];
  if (!to || !route || !step || belongs(tool, to) !== step.tool) return false;
  // An ID means something only on the connector that gave it.
  if (delivery.to.server !== undefined && toolParts(tool)?.server !== delivery.to.server) return false;
  const args = (typeof input === "object" && input !== null && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  for (const [name, source] of Object.entries(step.args)) {
    const given = args[name];
    if (source === "text" ? !sameText(given, delivery.text) : source === "members" ? !(Array.isArray(given) && given.length === 1 && given[0] === delivery.to.id) : source === "chat" ? delivery.chat === null || given !== delivery.chat : source === "teamId" ? delivery.to.teamId === undefined || given !== delivery.to.teamId : given !== delivery.to.id) return false;
  }
  for (const [name, given] of Object.entries(args)) {
    if (Object.hasOwn(step.args, name) || given === undefined) continue;
    if (!(step.optional && Object.hasOwn(step.optional, name) && step.optional[name]!.includes(given))) return false;
  }
  delivery.step++;
  if (delivery.step === route.steps.length) delivery.handed = true;
  return true;
}

/** Whatever text a tool answered with. */
export function responseText(response: unknown): string {
  const texts: string[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (typeof value === "string") {
      // Connectors often answer with JSON written out as text: read through it, so its line breaks are real ones.
      if (/^\s*[[{]/.test(value)) {
        try {
          return walk(JSON.parse(value), depth + 1);
        } catch {
          // not JSON after all
        }
      }
      texts.push(value);
    }
    else if (Array.isArray(value)) for (const item of value) walk(item, depth + 1);
    else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) walk(item, depth + 1);
    else if (typeof value === "number") texts.push(String(value));
  };
  walk(response, 0);
  return texts.join("\n");
}

/** A tool has answered during a delivery: note the conversation it opened, or that the send went through. */
export function deliveryHeard(tool: string, response: unknown, delivery: Delivery): void {
  const to = connection(delivery.to.service);
  const route = routeFor(delivery.to.service, delivery.to.kind);
  const name = to ? belongs(tool, to) : null;
  // The step just let through is the one before `step`.
  const step = route?.steps[delivery.step - 1];
  if (!route || !step || step.tool !== name) return;
  const text = responseText(response);
  if (step.captures) delivery.chat = step.captures.exec(text)?.[0] ?? null;
  if (delivery.step === route.steps.length && delivery.handed) {
    delivery.confirmed = true;
    delivery.link = /https:\/\/[^\s"'<>\\)]+/.exec(text)?.[0] ?? null;
  }
}

/** The line of a lookup's answer that an ID was found on, as shown to the user beside the draft. */
export function foundIn(seen: string[], id: string): string | null {
  for (const text of seen) {
    for (let at = text.indexOf(id); at >= 0; at = text.indexOf(id, at + 1)) {
      // Not part of a longer ID.
      if (/[A-Za-z0-9]/.test(text[at - 1] ?? "") || /[A-Za-z0-9]/.test(text[at + id.length] ?? "")) continue;
      const start = Math.max(text.lastIndexOf("\n", at) + 1, at - 160);
      const end = text.indexOf("\n", at);
      return text
        .slice(start, Math.min(end < 0 ? text.length : end, at + id.length + 160))
        .replace(/[\u0000-\u001f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 240);
    }
  }
  return null;
}

export type DraftState = "waiting" | "sending" | "unconfirmed" | "failed";

export interface Draft {
  id: string;
  to: Recipient;
  text: string;
  /** Where the Messenger found the recipient: a line from the service's own answer. Null for someone written to before. */
  found: string | null;
  /** Nothing has been sent to this recipient from here before. */
  isNew: boolean;
  createdAt: number;
  state: DraftState;
  /** What went wrong, for a draft that did not go. */
  note: string | null;
}

export const MAX_DRAFTS = 5;
/** A draft nobody has dealt with by then is dropped. */
export const DRAFT_KEEP_MS = 2 * 3600_000;

export class Outbox {
  private drafts: Draft[] = [];
  private next = 1;

  /** Draft a message. Returns the draft, or what was wrong. */
  propose(to: Recipient, text: string, found: string | null, isNew: boolean, now: number): Draft | string {
    this.expire(now);
    const words = text.trim();
    const limit = connection(to.service)?.maxText ?? 0;
    if (!words) return "The message is empty.";
    if (words.length > limit) return `The message is too long (at most ${limit} characters).`;
    if (this.drafts.length >= MAX_DRAFTS) return `There are already ${MAX_DRAFTS} messages waiting for the user. Tell them to send or drop those first.`;
    // The ID is not guessable and is not reused after a restart, so a stale card in the page cannot send a newer draft.
    const draft: Draft = { id: `d${this.next++}-${randomBytes(4).toString("hex")}`, to, text: words, found, isNew, createdAt: now, state: "waiting", note: null };
    this.drafts.push(draft);
    return draft;
  }

  list(now: number): Draft[] {
    this.expire(now);
    return [...this.drafts];
  }

  get(id: string, now: number): Draft | null {
    this.expire(now);
    return this.drafts.find((draft) => draft.id === id) ?? null;
  }

  remove(id: string): void {
    this.drafts = this.drafts.filter((draft) => draft.id !== id);
  }

  private expire(now: number): void {
    // One on its way out is never dropped from under the delivery.
    this.drafts = this.drafts.filter((draft) => draft.state === "sending" || now - draft.createdAt < DRAFT_KEEP_MS);
  }
}
