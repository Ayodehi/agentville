// Messages a permanent resident has drafted for a villager on the user's
// behalf. Nothing here is sent by the resident: each draft waits for the
// user, who may change its wording, send it as their own message, or drop it.

import { randomBytes } from "node:crypto";

import { MAX_TEXT } from "./mail.ts";

export interface Relay {
  id: string;
  /** The villager it is for. */
  to: string;
  toName: string;
  text: string;
  /** Drafted after the resident had read outside sources: worth a closer look. */
  afterOutside: boolean;
  createdAt: number;
}

export const MAX_PENDING_RELAYS = 5;
/** A draft nobody has dealt with by then is dropped: the moment has passed. */
export const RELAY_KEEP_MS = 2 * 3600_000;

export class Relays {
  private pending: Relay[] = [];
  private next = 1;

  /** Draft a message. Returns the draft, or what was wrong. */
  propose(to: { id: string; name: string }, text: string, afterOutside: boolean, now: number): Relay | string {
    this.expire(now);
    const words = text.trim();
    if (!words) return "The message is empty.";
    if (words.length > MAX_TEXT) return `The message is too long (at most ${MAX_TEXT} characters).`;
    if (this.pending.length >= MAX_PENDING_RELAYS) return `There are already ${MAX_PENDING_RELAYS} messages waiting for the user's approval. Wait for them to be dealt with.`;
    const relay: Relay = { id: `r${this.next++}-${randomBytes(4).toString("hex")}`, to: to.id, toName: to.name, text: words, afterOutside, createdAt: now };
    this.pending.push(relay);
    return relay;
  }

  list(now: number): Relay[] {
    this.expire(now);
    return [...this.pending];
  }

  /** Remove a draft, for sending or dropping. Null if it is not (or no longer) waiting. */
  take(id: string, now: number): Relay | null {
    this.expire(now);
    const index = this.pending.findIndex((relay) => relay.id === id);
    return index < 0 ? null : this.pending.splice(index, 1)[0]!;
  }

  private expire(now: number): void {
    this.pending = this.pending.filter((relay) => now - relay.createdAt < RELAY_KEEP_MS);
  }
}
