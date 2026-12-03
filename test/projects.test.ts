import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanProjectName, ProjectNames } from "../hub/projects.ts";
import { readShortName } from "../hub/residents.ts";
import { applyEvent, createState, renameProject } from "../hub/state.ts";

const LONG = "/work/acme-billing-service-pr-853";

test("a project is called by the user's name, else the mayor's, else its folder's", () => {
  const names = new ProjectNames();
  assert.deepEqual(names.nameFor(LONG), { name: "acme-billing-service-pr-853", source: "folder" });
  assert.equal(names.setMayor(LONG, "abs-853"), true);
  assert.deepEqual(names.nameFor(LONG), { name: "abs-853", source: "mayor" });
  assert.equal(names.setUser(LONG, "billing 853"), true);
  assert.deepEqual(names.nameFor(LONG), { name: "billing 853", source: "user" });
  assert.equal(names.setMayor(LONG, "other"), true, "the mayor may still change its own");
  assert.equal(names.nameFor(LONG).name, "billing 853", "but the user's stands");
  assert.equal(names.setUser(LONG, ""), true);
  assert.deepEqual(names.nameFor(LONG), { name: "other", source: "mayor" }, "taking the user's name away leaves the mayor's");
});

test("the mayor is asked only about long folder names nobody has named", () => {
  const names = new ProjectNames();
  assert.equal(names.wantsShortName("/work/api"), false);
  assert.equal(names.wantsShortName(""), false);
  assert.equal(names.wantsShortName(LONG), true);
  names.setUser(LONG, "mine");
  assert.equal(names.wantsShortName(LONG), false);
});

test("the mayor's names must be usable and not already another project's", () => {
  const names = new ProjectNames();
  names.setMayor(LONG, "abs-853");
  assert.equal(names.setMayor("/work/another-long-folder-name", "ABS-853"), false);
  assert.equal(names.setMayor("/work/another-long-folder-name", "<>"), false);
  assert.deepEqual(names.inUse(), ["abs-853"]);
  assert.equal(cleanProjectName("  sa/853 <b> "), "sa853 b");
  assert.equal(cleanProjectName("!!!"), null);
});

test("names are kept on disk between runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentville-projects-"));
  try {
    const file = join(dir, "agentville", "projects.json");
    const first = new ProjectNames(file);
    first.setMayor(LONG, "abs-853");
    first.setUser("/work/other", "o");
    const second = new ProjectNames(file);
    assert.equal(second.nameFor(LONG).name, "abs-853");
    assert.deepEqual(second.nameFor("/work/other"), { name: "o", source: "user" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only a single short word, shorter than the folder name, is taken from the model", () => {
  assert.equal(readShortName("abs-853\n", "acme-billing-service-pr-853"), "abs-853");
  assert.equal(readShortName('"ABS-853".', "acme-billing-service-pr-853"), "abs-853");
  assert.equal(readShortName("Sure! Here is a name: abs", "acme-billing-service-pr-853"), null);
  assert.equal(readShortName("a-name-that-is-much-too-long", "acme-billing-service-pr-853"), null);
  assert.equal(readShortName("abcdef", "abcdef"), null, "not shorter");
  assert.equal(readShortName("", "acme"), null);
});

test("villagers and their helpers take a project's new name", () => {
  const names = new ProjectNames();
  const state = createState();
  state.projectName = (_environment, cwd) => names.nameFor(cwd);
  applyEvent(state, { hook_event_name: "UserPromptSubmit", session_id: "s1", cwd: LONG, prompt: "hi" }, 1000);
  applyEvent(state, { hook_event_name: "SubagentStart", session_id: "s1", cwd: LONG, agent_id: "A", agent_type: "Explore" }, 1001);
  applyEvent(state, { hook_event_name: "UserPromptSubmit", session_id: "s2", cwd: "/work/api", prompt: "hi" }, 1002);
  assert.equal(state.agents.get("s1")!.project, "acme-billing-service-pr-853");
  names.setMayor(LONG, "abs-853");
  const out = renameProject(state, "default", LONG);
  assert.equal(out.length, 2, "the session and its helper, not the other project");
  assert.equal(state.agents.get("s1")!.project, "abs-853");
  assert.equal(state.agents.get("s1")!.projectSource, "mayor");
  assert.equal(state.agents.get("s1")!.name, "abs-853", "a session still called by its folder follows");
  assert.equal([...state.agents.values()].find((agent) => agent.kind === "subagent")!.project, "abs-853");
  assert.equal(state.agents.get("s2")!.project, "api");
  assert.deepEqual(renameProject(state, "default", LONG), [], "nothing to say when nothing changed");
});
