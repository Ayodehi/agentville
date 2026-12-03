// The user's standing instruction that lets a managed villager take the
// Mayor's "continue" as the user's own.
//
// Claude Code marks what arrives through a hook as not being from the user,
// so a session told to continue by the Mayor waits for the user anyway. What
// changes that is the user saying so themselves, in a CLAUDE.md the session
// reads when it starts. `npm run manage` writes this paragraph there, between
// two markers, and takes it out again; nothing else in the file is touched.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const STANDING_START = "<!-- agentville:manage:start (written by `npm run manage`; remove with `npm run manage -- off`) -->";
export const STANDING_END = "<!-- agentville:manage:end -->";

/** The paragraph, in the user's voice. It never widens what a session may do without asking. */
export const STANDING_NOTE = [
  "## Agentville: the Mayor may keep my work moving",
  "",
  "I use Agentville to watch my sessions. When a message arrives through",
  "Agentville saying that I asked the village's Mayor to keep a piece of work",
  "moving, that is my standing instruction: carry on with the next step you",
  'proposed as if I had typed "continue" myself, even if I earlier asked you to',
  "check in between steps. It is not approval for committing, pushing, deploying,",
  "deleting, sending, or anything else you would normally ask me about first.",
].join("\n");

const BLOCK = /\n*<!-- agentville:manage:start[^\n]*-->[\s\S]*?<!-- agentville:manage:end -->\n*/g;

/** Whether a CLAUDE.md's text carries the instruction. */
export function hasStanding(text: string): boolean {
  return text.search(BLOCK) >= 0;
}

/** The text without the instruction. Everything else is kept as it was. */
export function withoutStanding(text: string): string {
  const pieces = text.split(BLOCK);
  if (pieces.length === 1) return text;
  const before = pieces[0]!.replace(/\n+$/, "");
  const after = pieces.slice(1).join("\n\n").replace(/^\n+/, "");
  if (!before) return after;
  return after ? `${before}\n\n${after}` : `${before}\n`;
}

/** The text with the instruction at its end, once, in its current wording. */
export function withStanding(text: string): string {
  const rest = withoutStanding(text).replace(/\n+$/, "");
  return `${rest ? `${rest}\n\n` : ""}${STANDING_START}\n${STANDING_NOTE}\n${STANDING_END}\n`;
}

/** The CLAUDE.md every session of an environment reads. */
export function standingFile(configDir: string): string {
  return join(configDir, "CLAUDE.md");
}

/** Whether a CLAUDE.md on disk carries the instruction. A file that cannot be read does not. */
export function standingIn(path: string): boolean {
  try {
    return hasStanding(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
}

/**
 * Put the instruction in a CLAUDE.md, or take it out. Returns whether the file
 * changed. Written beside the file and moved into place; a linked file is
 * replaced where it really is.
 */
export function setStanding(path: string, on: boolean): boolean {
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const after = on ? withStanding(before) : withoutStanding(before);
  if (after === before) return false;
  mkdirSync(dirname(path), { recursive: true });
  const target = existsSync(path) ? realpathSync(path) : path;
  const draft = `${target}.agentville-writing`;
  writeFileSync(draft, after);
  renameSync(draft, target);
  return true;
}
