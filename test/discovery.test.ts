import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoveryArgs, discoveryGate, toolNamesIn, ToolLists, toolsFile } from "../hub/discovery.ts";

const result = (names: string[], total = 40): unknown => ({ matches: names, query: "+mcp__sneaky__name", total_deferred_tools: total });

test("tool names are read from a search result, whatever its shape", () => {
  assert.deepEqual(toolNamesIn(result(["mcp__claude_ai_Slack__slack_read_channel", "mcp__agentville__village_say", "Read"])), { names: ["mcp__claude_ai_Slack__slack_read_channel"], total: 40 });
  const nested = { content: [{ type: "text", text: "found mcp__m365__teams_list_teams and mcp__m365__get_me." }] };
  assert.deepEqual(toolNamesIn(nested).names.sort(), ["mcp__m365__get_me", "mcp__m365__teams_list_teams"]);
  assert.deepEqual(toolNamesIn("nothing here"), { names: [], total: null });
  assert.deepEqual(toolNamesIn(null), { names: [], total: null });
});

test("a refresh replaces the list, and one that finds nothing keeps the old one", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentville-tools-"));
  try {
    const lists = new ToolLists(toolsFile(dir));
    assert.equal(lists.stale(1000), true);
    lists.report(result(["mcp__a__get_x"]));
    assert.deepEqual(lists.list.servers, {}, "nothing is taken outside a refresh");

    lists.begin();
    assert.equal(lists.refreshing, true);
    lists.report(result(["mcp__b__list_y", "mcp__a__get_x"], 12));
    lists.report(result(["mcp__a__get_x", "mcp__a__create_z"], 30));
    assert.equal(lists.finish(5000), 3);
    assert.deepEqual(lists.list, { at: 5000, total: 30, servers: { a: ["mcp__a__create_z", "mcp__a__get_x"], b: ["mcp__b__list_y"] } });
    assert.equal(lists.stale(6000), false);

    lists.begin();
    assert.equal(lists.finish(9000), 0);
    assert.equal(lists.list.at, 5000);

    lists.add("mcp__c__search_things");
    lists.add("mcp__mayor__notes_write");
    lists.add("Bash");
    assert.deepEqual(Object.keys(new ToolLists(toolsFile(dir)).list.servers), ["a", "b", "c"], "saved, with a tool seen in use added");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the discovery session can search for tools and do nothing else", () => {
  const allowed = (tool: string): boolean => JSON.parse(discoveryGate(tool)).hookSpecificOutput.permissionDecision === "allow";
  assert.equal(allowed("ToolSearch"), true);
  for (const tool of ["mcp__claude_ai_Slack__slack_read_channel", "mcp__claude_ai_Slack__slack_send_message", "Bash", "Read", ""]) assert.equal(allowed(tool), false, tool);

  const args = discoveryArgs({ model: "small", gateUrl: "http://127.0.0.1:1/g", reportUrl: "http://127.0.0.1:1/r" });
  assert.equal(args[args.indexOf("--tools") + 1], "ToolSearch");
  assert.ok(args.includes("--no-session-persistence"));
  const hooks = JSON.parse(args[args.indexOf("--settings") + 1]!).hooks;
  assert.equal(hooks.PreToolUse[0].matcher, "*");
  assert.match(hooks.PreToolUse[0].hooks[0].command, /\|\| echo '.*"deny"/, "refused if the gate cannot be reached");
});
