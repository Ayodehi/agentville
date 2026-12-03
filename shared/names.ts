// Short first names for villagers, so a session is "Bram" rather than
// "village-agent-communication". The names are ordinary or invented; none is
// taken from an existing game.

import type { Agent } from "./events.ts";

export const NAMES = [
  "Bram", "Isolde", "Tavi", "Orrin", "Maeve", "Corwin", "Linnet", "Hale", "Rowan", "Sable",
  "Fenn", "Odette", "Jory", "Wren", "Alder", "Brisa", "Cael", "Dorrit", "Emrys", "Flint",
  "Greta", "Hollis", "Ines", "Jasper", "Kestrel", "Lorne", "Mirren", "Nell", "Osric", "Perrin",
  "Quill", "Rhea", "Soren", "Tamsin", "Ulric", "Vesper", "Willa", "Yarrow", "Zeph", "Anselm",
  "Bryn", "Calla", "Darrow", "Elowen", "Farran", "Gwen", "Hobb", "Ivo", "Juno", "Kit",
  "Lark", "Merrit", "Nico", "Oona", "Piran", "Rafe", "Senna", "Thorne", "Una", "Varo",
  "Wick", "Ysolt", "Ziva", "Aubrey", "Bex", "Cobb", "Delia", "Ewan", "Fable", "Garrick",
  "Hester", "Idris", "Jessa", "Kell", "Lowen", "Marlo", "Nyx", "Olwen", "Pip", "Roark",
  "Signe", "Tobin", "Ursa", "Vale", "Wynn", "Yorick", "Zora", "Ambrose", "Birdie", "Cyril",
  "Dunn", "Esme", "Finch", "Gale", "Hazel", "Ilse", "Joss", "Keir", "Lottie", "Moss",
  "Nairn", "Opal", "Pike", "Reeve", "Saffi", "Teague", "Umber", "Vera", "Wolf", "Yves",
  "Arlo", "Blythe", "Cass", "Dov", "Etta", "Ford", "Gil", "Hart", "Ida", "Jude",
] as const;

export const MAX_NAME_LENGTH = 16;

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

/** A name for a session: always the same for the same id, stepping on if someone has it already. */
export function pickName(sessionId: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const start = hash(sessionId) % NAMES.length;
  for (let step = 0; step < NAMES.length; step++) {
    const name = NAMES[(start + step) % NAMES.length]!;
    if (!used.has(name.toLowerCase())) return name;
  }
  // Every name is in use: number them.
  const base = NAMES[start]!;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** Tidy a name the user typed; null if nothing usable is left. */
export function cleanName(typed: string): string | null {
  const name = typed.replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH).trim();
  return name || null;
}

/** What to call an agent: its short name if it has one, otherwise its session or task name. */
export function labelOf(agent: Pick<Agent, "nickname" | "name" | "project" | "agentType">): string {
  return agent.nickname || agent.name || agent.project || agent.agentType;
}
