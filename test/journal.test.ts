import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { dayOf, Journal, journalDir, type JournalEntry } from "../hub/journal.ts";

const DAY = 86_400_000;
const at = (ts: number, extra: Partial<JournalEntry> = {}): JournalEntry => ({
  ts,
  sessionId: "s1",
  agentId: "s1",
  name: "Bram",
  project: "api",
  kind: "prompt",
  text: `entry at ${ts}`,
  ...extra,
});

function withJournal(run: (journal: Journal, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "agentville-journal-"));
  try {
    run(new Journal(join(dir, "journal"), 30), join(dir, "journal"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("entries are kept one file per day, private to the user, and read back in order", () => {
  withJournal((journal, dir) => {
    const now = Date.now();
    journal.append(at(now - DAY, { text: "yesterday" }));
    journal.append(at(now - 2000, { text: "first" }));
    journal.append(at(now - 1000, { text: "second", kind: "finish" }));
    assert.deepEqual(readdirSync(dir).sort(), [`${dayOf(now - DAY)}.jsonl`, `${dayOf(now)}.jsonl`].sort());
    assert.equal(statSync(join(dir, `${dayOf(now)}.jsonl`)).mode & 0o777, 0o600);
    assert.deepEqual(journal.read().map((entry) => entry.text), ["yesterday", "first", "second"]);
    assert.deepEqual(journal.read({ since: now - 5000 }).map((entry) => entry.text), ["first", "second"]);
    assert.deepEqual(journal.read({ kinds: ["finish"] }).map((entry) => entry.text), ["second"]);
    assert.deepEqual(journal.read({ limit: 1 }).map((entry) => entry.text), ["second"], "a limit keeps the most recent");
  });
});

test("entries can be found by session, short name or project", () => {
  withJournal((journal) => {
    const now = Date.now();
    journal.append(at(now - 3, { text: "a" }));
    journal.append(at(now - 2, { sessionId: "s2", agentId: "s2", name: "Isolde", project: "web", text: "b" }));
    assert.deepEqual(journal.read({ sessionId: "s2" }).map((entry) => entry.text), ["b"]);
    assert.deepEqual(journal.read({ who: "bram" }).map((entry) => entry.text), ["a"]);
    assert.deepEqual(journal.read({ who: "WEB" }).map((entry) => entry.text), ["b"]);
    assert.deepEqual(journal.read({ who: "nobody" }), []);
  });
});

test("damaged lines are skipped and old days are pruned", () => {
  withJournal((journal, dir) => {
    const now = Date.now();
    journal.append(at(now - 40 * DAY, { text: "ancient" }));
    journal.append(at(now - 1000, { text: "fresh" }));
    appendFileSync(join(dir, `${dayOf(now)}.jsonl`), "{not json\n\n42\n");
    writeFileSync(join(dir, "notes.txt"), "not a day file");
    assert.deepEqual(journal.read().map((entry) => entry.text), ["ancient", "fresh"]);
    assert.equal(journal.prune(now), 1);
    assert.deepEqual(journal.read().map((entry) => entry.text), ["fresh"]);
    assert.ok(readdirSync(dir).includes("notes.txt"), "only day files are ever removed");
  });
});

test("a journal lives inside its own environment's folder", () => {
  assert.equal(journalDir("/home/me/.claude-work"), "/home/me/.claude-work/agentville/journal");
  assert.ok(!journalDir("/home/me/.claude-work").startsWith(journalDir("/home/me/.claude") + "/"));
});
