import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parseMessenger } from "../hub/messenger.ts";
import { clerkMayCall, parseMayor } from "../hub/residents.ts";
import { parseTinker } from "../hub/tinker.ts";
import { parseLorekeeper } from "../hub/lorekeeper.ts";
import { cleanOverrides, EnvironmentSettings, mergeSettings, settingsFile, type Effective } from "../hub/settings.ts";

const base = (mayor: unknown = { enabled: true, model: "from-file" }): Effective => ({ log: true, mayor: parseMayor(mayor, "a"), messenger: parseMessenger({ enabled: true }, "a"), tinker: parseTinker(undefined, "a"), lorekeeper: parseLorekeeper(undefined, "a") });

function store(): { dir: string; file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "agentville-settings-"));
  return { dir, file: settingsFile(dir), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("defaults, then the config file, then the panel", () => {
  const merged = mergeSettings(base(), { mayor: { connectors: true }, messenger: { connections: { slack: { enabled: true } } }, log: false }, "a");
  assert.equal(merged.mayor.triageModel, "claude-haiku-5-5", "a built-in default");
  assert.equal(merged.mayor.model, "from-file", "the file's value");
  assert.equal(merged.mayor.connectors, true, "the panel's value");
  assert.equal(merged.mayor.enabled, true);
  assert.equal(merged.messenger.enabled, true, "the file's value survives a change to something else");
  assert.equal(merged.messenger.connections.slack.enabled, true);
  assert.equal(merged.log, false);
  assert.equal(mergeSettings(base(), { mayor: { model: "from-panel" } }, "a").mayor.model, "from-panel", "the panel wins over the file");
});

test("a change is in force at once, saved, and read back by the next run", () => {
  const { file, cleanup } = store();
  try {
    const settings = new EnvironmentSettings(file, base(), "a");
    assert.equal(settings.change({ mayor: { enabled: false, longWaitMinutes: 10 } }), null);
    assert.equal(settings.current.mayor.enabled, false);
    assert.equal(settings.current.mayor.longWaitMinutes, 10);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { mayor: { enabled: false, longWaitMinutes: 10 } }, "only what differs is kept");
    const again = new EnvironmentSettings(file, base(), "a");
    assert.equal(again.current.mayor.enabled, false);
    assert.equal(again.current.mayor.model, "from-file");
    assert.equal(again.change({ mayor: { enabled: null } }), null, "null gives a setting back to the file");
    assert.equal(again.current.mayor.enabled, true);
  } finally {
    cleanup();
  }
});

test("a bad change is refused and changes nothing", () => {
  const { file, cleanup } = store();
  try {
    const settings = new EnvironmentSettings(file, base(), "a");
    for (const patch of [
      "nonsense",
      { mayor: { enabled: "yes" } },
      { mayor: { model: "not a model!" } },
      { mayor: { longWaitMinutes: 0 } },
      { mayor: { tools: ["Bash"] } },
      { mayor: { allowRead: ["has space"] } },
      { messenger: { connections: { carrierPigeon: { enabled: true } } } },
      { messenger: { run: "x" } },
      { secrets: true },
      { log: "no" },
    ]) {
      assert.equal(typeof settings.change(patch), "string", JSON.stringify(patch));
    }
    assert.deepEqual(settings.current, base());
    assert.throws(() => readFileSync(file), "nothing was written");
  } finally {
    cleanup();
  }
});

test("a damaged settings file is ignored, not obeyed", () => {
  const { file, cleanup } = store();
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ mayor: { tools: ["Bash"], enabled: false } }));
    assert.deepEqual(new EnvironmentSettings(file, base(), "a").current, base());
    assert.throws(() => cleanOverrides({ mayor: { tools: ["Bash"] } }), /no setting called "tools"/);
  } finally {
    cleanup();
  }
});

test("tools and connectors can be switched for the clerk, and switched back", () => {
  const { file, cleanup } = store();
  try {
    const settings = new EnvironmentSettings(file, base(), "a");
    const read = "mcp__claude_ai_Slack__slack_read_channel";
    const odd = "mcp__claude_ai_Slack__slack_whoami";
    const may = (tool: string): boolean => clerkMayCall(tool, settings.current.mayor);
    assert.equal(may(read), true);
    assert.equal(may(odd), false);

    assert.equal(settings.setTool("slack_read_channel", "block"), null);
    assert.equal(settings.setTool("slack_whoami", "allow"), null);
    assert.equal(may(read), false);
    assert.equal(may(odd), true);
    assert.equal(settings.setTool("slack_read_channel", "allow"), null, "moving a tool from one list to the other");
    assert.deepEqual(settings.current.mayor.denyRead, []);
    assert.equal(settings.setTool("slack_read_channel", "rule"), null);
    assert.equal(settings.setTool("slack_whoami", "rule"), null);
    assert.equal(may(read), true);
    assert.equal(may(odd), false);

    assert.equal(settings.setConnector("claude_ai_Slack", false), null);
    assert.equal(may(read), false, "a connector switched off is refused outright");
    assert.equal(may("mcp__claude_ai_Gmail__search_threads"), true, "other connectors are untouched");
    assert.equal(settings.setTool("slack_read_channel", "allow"), null);
    assert.equal(may(read), false, "allowing a tool does not switch its connector back on");
    assert.equal(settings.setConnector("claude_ai_Slack", true), null);
    assert.equal(may(read), true);
  } finally {
    cleanup();
  }
});

test("each environment's settings live in its own folder", () => {
  const one = store();
  const two = store();
  try {
    const first = new EnvironmentSettings(one.file, base(), "one");
    const second = new EnvironmentSettings(two.file, base(), "two");
    assert.equal(first.change({ mayor: { enabled: false } }), null);
    assert.equal(second.current.mayor.enabled, true);
    assert.ok(one.file.startsWith(one.dir) && two.file.startsWith(two.dir));
    assert.throws(() => readFileSync(two.file), "nothing was written to the other environment");
    assert.equal(new EnvironmentSettings(two.file, base(), "two").current.mayor.enabled, true);
  } finally {
    one.cleanup();
    two.cleanup();
  }
});
