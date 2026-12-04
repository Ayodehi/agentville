import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnvironments } from "../hub/environments.ts";
import { achievementsText, countersLine, daysText, isLorekeeperName, Lorekeeper, lorekeeperId, parseLorekeeper, recordsText, totalsText } from "../hub/lorekeeper.ts";
import { LOREKEEPER_TOOLS } from "../hub/residentTools.ts";
import { isResidentId, type Runner } from "../hub/residents.ts";
import { chronicleView } from "../shared/chronicle.ts";
import type { Agent } from "../shared/events.ts";
import { applyFact, dayKey, newStats, noCounters } from "../shared/stats.ts";
import { pickCharacter, residentRole } from "../web/src/village/roster.ts";

const noon = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const T = noon("2026-03-10");
const from = { sessionId: "s1", project: "/p/demo" };

function book() {
  const stats = newStats(T);
  for (const day of ["2026-03-09", "2026-03-10"]) {
    applyFact(stats, { kind: "prompt", ...from, typed: true }, noon(day));
    applyFact(stats, { kind: "tool", ...from, place: "proving", test: true }, noon(day));
    applyFact(stats, { kind: "turn", ...from }, noon(day));
  }
  applyFact(stats, { kind: "failure", ...from }, T);
  return stats;
}
const view = () => chronicleView(book(), T, (folder) => folder.split("/").pop()!);

function keeper(runner: Runner, config = { enabled: true, model: "m", daily: true }, now = () => T) {
  const configDir = mkdtempSync(join(tmpdir(), "agentville-lorekeeper-"));
  const seen: Agent[] = [];
  const lorekeeper = new Lorekeeper({ environment: parseEnvironments({ environments: [{ id: "a", configDir }] })[0]!, config, toolsUrl: "http://127.0.0.1:1/mcp-resident/a/s/lorekeeper", changed: (agent) => seen.push(agent), run: runner, now });
  return { lorekeeper, configDir, seen };
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 20));

test("the Lorekeeper's settings are checked like the other residents'", () => {
  assert.deepEqual(parseLorekeeper(undefined, "a"), { enabled: false, model: "claude-sonnet-5-5", daily: false });
  assert.deepEqual(parseLorekeeper({ enabled: true, daily: true, model: "claude-opus-5-5" }, "a"), { enabled: true, model: "claude-opus-5-5", daily: true });
  assert.throws(() => parseLorekeeper({ watch: true }, "a"), /no setting called "watch"/);
  assert.throws(() => parseLorekeeper({ enabled: "yes" }, "a"), /true or false/);
  assert.throws(() => parseLorekeeper({ model: "a b" }, "a"), /model name/);
  assert.equal(parseEnvironments({ environments: [{ id: "a", configDir: "/x", lorekeeper: { enabled: true } }] })[0]!.lorekeeper!.enabled, true);
  assert.equal(isLorekeeperName("the Lorekeeper"), true);
  assert.equal(isResidentId(lorekeeperId("a")), true);
  const agent = { kind: "resident" as const, agentType: "lorekeeper" };
  assert.equal(residentRole(agent), "lorekeeper");
  assert.equal(pickCharacter({ ...agent, id: "lorekeeper:a" }, [{ id: "squire", name: "Squire", pool: "hero" }, { id: "scribe", name: "Ink Scribe", pool: "scholar" }], new Set())!.id, "scribe");
});

test("every tool he has only reads, and he is launched with no built-in tools at all", async () => {
  for (const tool of LOREKEEPER_TOOLS) assert.match(tool, /^(chronicle_(totals|days|records|achievements)|village_state|journal_read)$/);
  let args: string[] = [];
  const { lorekeeper } = keeper(async (given) => {
    args = given;
    return { text: "Two turns.", failed: false, costUsd: 0 };
  });
  assert.equal(lorekeeper.speak("How many turns?"), null);
  await settle();
  assert.equal(args[args.indexOf("--tools") + 1], "", "no Read, no web");
  assert.equal(args[args.indexOf("--allowedTools") + 1], "mcp__lorekeeper");
  assert.equal(args.includes("--add-dir"), false);
  const servers = JSON.parse(args[args.indexOf("--mcp-config") + 1]!) as { mcpServers: Record<string, unknown> };
  assert.deepEqual(Object.keys(servers.mcpServers), ["lorekeeper"]);
  assert.match(args[args.indexOf("--append-system-prompt") + 1]!, /cannot change the Chronicle/);
});

test("he answers what he is asked, and says why when he cannot be asked", async () => {
  const prompts: string[] = [];
  const { lorekeeper, seen } = keeper(async (_args, prompt) => {
    prompts.push(prompt);
    return { text: " Two turns today. ", failed: false, costUsd: 0 };
  });
  assert.match(lorekeeper.speak("  ")!, /empty/);
  assert.equal(lorekeeper.speak("How many turns today?"), null);
  assert.equal(lorekeeper.unanswered, 1);
  await settle();
  assert.match(prompts[0]!, /The user says:\nHow many turns today\?/);
  assert.deepEqual(lorekeeper.lastReply, { text: "Two turns today.", at: T });
  assert.equal(lorekeeper.unanswered, 0);
  assert.equal(lorekeeper.usage(), "1 answer today");
  assert.ok(seen.some((agent) => agent.status === "working"));
  assert.equal(seen.at(-1)!.status, "idle");
  const off = keeper(async () => ({ text: "", failed: false, costUsd: 0 }), { enabled: false, model: "m", daily: false });
  assert.match(off.lorekeeper.speak("hello")!, /not enabled/);
});

test("a day's entry is written once, only if asked for, and only for a day on which something happened", async () => {
  let runs = 0;
  const runner: Runner = async (_args, prompt) => {
    runs++;
    assert.match(prompt, /This is not a message from the user\. The day 2026-03-09 is over/);
    return { text: "Two turns were finished, both tested.", failed: false, costUsd: 0 };
  };
  const { lorekeeper, configDir } = keeper(runner);
  const row = { ...noCounters(), turns: 2 };
  assert.equal(lorekeeper.writeDay("2026-03-09", undefined), false);
  assert.equal(lorekeeper.writeDay("2026-03-09", noCounters()), false, "nothing happened that day");
  assert.equal(lorekeeper.writeDay("2026-03-09", row), true);
  assert.equal(lorekeeper.writeDay("2026-03-09", row), false);
  await settle();
  assert.equal(runs, 1);
  assert.deepEqual(lorekeeper.latestEntry(), { day: "2026-03-09", text: "Two turns were finished, both tested.", at: T });
  assert.equal(JSON.parse(readFileSync(join(configDir, "agentville", "lorekeeper", "entries.json"), "utf8")).length, 1);
  const quiet = keeper(runner, { enabled: true, model: "m", daily: false });
  assert.equal(quiet.lorekeeper.writeDay("2026-03-09", row), false);
});

test("his tools read the book out exactly", () => {
  const shown = view();
  assert.match(countersLine(shown.lifetime), /^prompts 2; turns finished 2 \(2 ran tests, 0 between midnight and five\); tool calls 2; failures 1; /);
  assert.match(countersLine(shown.lifetime), /work by building: proving grounds 2$/);
  const totals = totalsText(shown);
  assert.match(totals, /The book begins on 2026-03-10\./);
  assert.match(totals, /Today: prompts 1; turns finished 1 /);
  assert.match(totals, /- demo: level 1, 2 turns, 2 with tests, 1 failures/);
  assert.match(totalsText(shown, "demo"), /^Project demo \(\/p\/demo\), level 1: prompts 2;/);
  assert.match(totalsText(shown, "nowhere"), /no project called "nowhere"\. It has: demo\./);
  const days = daysText(book(), 14, dayKey(T));
  assert.match(days, /- 2026-03-09: prompts 1; turns finished 1 /);
  assert.match(days, /- 2026-03-10 \(today, not over\): prompts 1; .* failures 1;/);
  assert.equal(daysText(book(), 1, dayKey(T)).split("\n").length, 2, "only as many days as asked for");
  assert.match(recordsText(shown), /Run of days: 2 now, 2 at best\./);
  assert.match(recordsText(shown), /Longest run of turns without a failure: 2\./);
  const achievements = achievementsText(shown);
  assert.match(achievements, /- First Light, tier 1 of 1: The first turn finished in the village, on 2026-03-09/);
  assert.match(achievements, /Still to earn, nearest first:\n- /);
});
