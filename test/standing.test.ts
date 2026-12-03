import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { STANDING_NOTE, hasStanding, setStanding, standingIn, withStanding, withoutStanding } from "../hub/standing.ts";

test("the instruction is added once and the rest of the file is kept", () => {
  const mine = "# My rules\n\nUse tabs.\n";
  const added = withStanding(mine);
  assert.ok(added.startsWith("# My rules\n\nUse tabs.\n\n<!-- agentville:manage:start"));
  assert.ok(added.includes(STANDING_NOTE));
  assert.ok(hasStanding(added));
  assert.equal(withStanding(added), added, "adding twice changes nothing");
  assert.equal(withoutStanding(added), mine, "removing gives the file back");
});

test("an empty or missing file gets only the instruction, and is empty again without it", () => {
  const added = withStanding("");
  assert.ok(added.startsWith("<!-- agentville:manage:start"));
  assert.equal(withoutStanding(added), "");
  assert.equal(withoutStanding("no markers here\n"), "no markers here\n");
  assert.equal(hasStanding("no markers here\n"), false);
});

test("text the user wrote after the instruction survives its removal and its rewording", () => {
  const edited = `${withStanding("# Top\n")}\n## Later\n\nMore.\n`;
  assert.equal(withoutStanding(edited), "# Top\n\n## Later\n\nMore.\n");
  const old = edited.replace(STANDING_NOTE, "an older wording");
  const renewed = withStanding(old);
  assert.ok(renewed.includes(STANDING_NOTE) && !renewed.includes("an older wording"));
  assert.equal(renewed.match(/agentville:manage:start/g)?.length, 1);
  assert.ok(renewed.includes("## Later\n\nMore."));
});

test("the instruction never widens what a session may do without asking", () => {
  assert.match(STANDING_NOTE, /not approval for committing, pushing, deploying,\s+deleting, sending/);
});

test("on disk: written, reported, removed, and a linked file is changed where it really is", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentville-standing-"));
  const path = join(dir, "CLAUDE.md");
  assert.equal(standingIn(path), false, "no file yet");
  assert.equal(setStanding(path, false), false, "nothing to remove, and no file is made");
  assert.equal(setStanding(path, true), true);
  assert.equal(setStanding(path, true), false, "already there");
  assert.ok(standingIn(path));
  assert.equal(setStanding(path, false), true);
  assert.equal(readFileSync(path, "utf8"), "");

  const real = join(dir, "real.md");
  const link = join(dir, "link.md");
  writeFileSync(real, "# Mine\n");
  symlinkSync(real, link);
  setStanding(link, true);
  assert.ok(standingIn(real), "the file behind the link has it");
  assert.ok(readFileSync(link, "utf8").startsWith("# Mine\n"), "and the link still points there");
});
