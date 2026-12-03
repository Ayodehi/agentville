// What a project is called in the village. Three sources, in this order:
// a name the user gave it, a short name the Mayor chose, and otherwise the
// folder's own name. Kept per environment, inside that environment's folder,
// keyed by the project's full path.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export type ProjectSource = "folder" | "mayor" | "user";

export const MAX_PROJECT_NAME = 20;
/** A folder name this short is left alone: the Mayor only names what is unwieldy. */
export const SHORT_ENOUGH = 14;

/** Tidy a project name; null if nothing usable is left. */
export function cleanProjectName(typed: string): string | null {
  const name = typed.replace(/[^\p{L}\p{N} ._\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_PROJECT_NAME).trim();
  return name || null;
}

interface Entry {
  user?: string;
  mayor?: string;
}

export class ProjectNames {
  private entries = new Map<string, Entry>();

  /** `file` may be null to keep nothing on disk (tests, and environments nobody writes to). */
  constructor(private file: string | null = null) {
    if (!file) return;
    try {
      for (const [cwd, entry] of Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, Entry>)) {
        const user = typeof entry?.user === "string" ? cleanProjectName(entry.user) : null;
        const mayor = typeof entry?.mayor === "string" ? cleanProjectName(entry.mayor) : null;
        if (user || mayor) this.entries.set(cwd, { ...(user ? { user } : {}), ...(mayor ? { mayor } : {}) });
      }
    } catch {
      // none yet, or unreadable: start empty
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(this.file, `${JSON.stringify(Object.fromEntries(this.entries), null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error("project names:", (error as Error).message);
    }
  }

  nameFor(cwd: string): { name: string; source: ProjectSource } {
    const entry = this.entries.get(cwd);
    if (entry?.user) return { name: entry.user, source: "user" };
    if (entry?.mayor) return { name: entry.mayor, source: "mayor" };
    return { name: cwd ? basename(cwd) : "", source: "folder" };
  }

  /** The user names a project. Nothing typed takes their name away again, leaving the Mayor's or the folder's. */
  setUser(cwd: string, typed: string): boolean {
    if (!cwd) return false;
    const name = cleanProjectName(typed);
    const entry = { ...this.entries.get(cwd) };
    if (name) entry.user = name;
    else if (typed.trim() === "") delete entry.user;
    else return false;
    this.put(cwd, entry);
    return true;
  }

  /** The Mayor names a project. Refused if the name is unusable or another project here already goes by it. */
  setMayor(cwd: string, proposed: string): boolean {
    const name = cleanProjectName(proposed);
    if (!cwd || !name || this.taken(name, cwd)) return false;
    this.put(cwd, { ...this.entries.get(cwd), mayor: name });
    return true;
  }

  private put(cwd: string, entry: Entry): void {
    if (entry.user || entry.mayor) this.entries.set(cwd, entry);
    else this.entries.delete(cwd);
    this.save();
  }

  private taken(name: string, except: string): boolean {
    const wanted = name.toLowerCase();
    return [...this.entries].some(([cwd, entry]) => cwd !== except && (entry.user?.toLowerCase() === wanted || entry.mayor?.toLowerCase() === wanted));
  }

  /** Whether the Mayor should be asked for a short name: nobody has named it and its folder name is long. */
  wantsShortName(cwd: string): boolean {
    const entry = this.entries.get(cwd);
    return !!cwd && !entry?.user && !entry?.mayor && basename(cwd).length > SHORT_ENOUGH;
  }

  /** Every folder that has been given a name, with the name it goes by. */
  named(): Array<{ folder: string; name: string; source: ProjectSource }> {
    return [...this.entries.keys()].map((folder) => ({ folder, ...this.nameFor(folder) }));
  }

  /** Short names in use, so a new one can differ from them. */
  inUse(): string[] {
    return [...this.entries.values()].flatMap((entry) => [entry.user, entry.mayor].filter((name): name is string => !!name));
  }
}

export function projectsFile(configDir: string): string {
  return join(configDir, "agentville", "projects.json");
}
