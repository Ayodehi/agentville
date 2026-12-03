import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Agent } from "../shared/events.ts";
import { parseEnvironments } from "../hub/environments.ts";
import { Issues, KEEP_RESOLVED_MS, MAX_UNRESOLVED, reporterLabel } from "../hub/issues.ts";
import { isResidentId, type Runner } from "../hub/residents.ts";
import { isTinkerName, MAX_INVESTIGATIONS_PER_HOUR, parseTinker, SECRET_FILES, Tinker, tinkerId } from "../hub/tinker.ts";
import { connectorFindings, hookFindings, readConnectorList, signInFindings } from "../hub/upkeep.ts";
import { villageCall } from "../hub/villageTools.ts";
import { pickCharacter, residentRole } from "../web/src/village/roster.ts";

const villager = { kind: "villager" as const, id: "s1", name: "Bram", project: "shop", cwd: "/work/shop" };

test("issues are opened once, counted when reported again, and kept in a file", () => {
  const file = join(mkdtempSync(join(tmpdir(), "agentville-issues-")), "kept", "issues.json");
  const issues = new Issues(file);
  const first = issues.open({ title: "  Build   fails ", report: "tsc error TS2304", reporter: villager }, 1000);
  assert.ok(typeof first !== "string" && first.fresh);
  assert.equal(first.issue.id, "i1");
  assert.equal(first.issue.title, "Build fails");
  const again = issues.open({ title: "build fails", report: "again", reporter: villager }, 2000);
  assert.ok(typeof again !== "string" && !again.fresh && again.issue.seen === 2);
  const other = issues.open({ title: "Build fails", report: "", reporter: { ...villager, id: "s2" } }, 3000);
  assert.ok(typeof other !== "string" && other.fresh, "another villager's is its own issue");
  assert.equal(typeof issues.open({ title: "  ", report: "x", reporter: { kind: "user" } }, 0), "string");
  const reread = new Issues(file);
  assert.deepEqual(reread.list(4000).map((issue) => issue.id), ["i2", "i1"]);
  const next = reread.open({ title: "New", report: "", reporter: { kind: "user" } }, 5000);
  assert.ok(typeof next !== "string" && next.issue.id === "i3", "ids are not reused after a restart");
});

test("findings are recorded, marked when written after the web, and an issue can be closed and reopened", () => {
  const issues = new Issues();
  const { issue } = issues.open({ title: "Slow tests", report: "", reporter: { kind: "user" } }, 0) as { issue: { id: string } };
  assert.equal(issues.update("i9", { status: "resolved" }, false, 1), null);
  assert.equal(issues.update(issue.id, { status: "researching" }, true, 1)!.outside, false, "a change of status alone is not his writing");
  const written = issues.update(issue.id, { findings: "x".repeat(4000), fix: "1. Do it", status: "suggested" }, true, 2)!;
  assert.equal(written.outside, true);
  assert.ok(written.findings.length <= 3000);
  assert.equal(issues.update(issue.id, { status: "resolved" }, false, 3)!.resolvedAt, 3);
  assert.equal(issues.unresolved().length, 0);
  assert.equal(issues.update(issue.id, { status: "open" }, false, 4)!.resolvedAt, null);
  assert.equal(issues.remove(issue.id), true);
  assert.equal(issues.remove(issue.id), false);
});

test("the list is bounded and resolved issues are forgotten in time", () => {
  const issues = new Issues();
  for (let n = 0; n < MAX_UNRESOLVED; n++) assert.notEqual(typeof issues.open({ title: `Issue ${n}`, report: "", reporter: { kind: "user" } }, n), "string");
  assert.match(issues.open({ title: "One more", report: "", reporter: { kind: "user" } }, 99) as string, /unresolved/);
  issues.update("i1", { status: "resolved" }, false, 100);
  assert.notEqual(typeof issues.open({ title: "One more", report: "", reporter: { kind: "user" } }, 101), "string");
  assert.equal(issues.list(100 + KEEP_RESOLVED_MS - 1).some((issue) => issue.id === "i1"), true);
  assert.equal(issues.list(100 + KEEP_RESOLVED_MS).some((issue) => issue.id === "i1"), false);
  assert.equal(reporterLabel(villager), "Bram (shop)");
  assert.equal(reporterLabel({ kind: "user", name: "Bram" }), "you, about Bram");
  assert.equal(reporterLabel({ kind: "hub" }), "the village's own checks");
});

test("the connector list is read from what Claude Code prints", () => {
  const list = readConnectorList(
    ["Checking MCP server health…", "", "claude.ai Gmail: https://example.test/mcp - ✔ Connected", "claude.ai Sentry: https://example.test/mcp - ! Needs authentication", "plugin:x:notion: https://example.test (HTTP) - ✗ Failed to connect", "plugin:x:gmail:  (HTTP) - - Not configured", "nonsense line"].join("\n"),
  );
  assert.deepEqual(list, { "claude.ai Gmail": "connected", "claude.ai Sentry": "needs-sign-in", "plugin:x:notion": "failed", "plugin:x:gmail": "not-set-up" });
});

test("only a connector that worked and stopped is a problem, until it works again", () => {
  const never = connectorFindings({ seen: {}, lost: [] }, { Mail: "needs-sign-in", Chat: "connected" });
  assert.deepEqual(never.findings, [], "one that was never signed in is not a problem");
  const lost = connectorFindings({ seen: { Mail: "connected", Chat: "connected" }, lost: [] }, { Mail: "needs-sign-in", Chat: "connected" });
  assert.deepEqual(lost.findings.map((finding) => finding.key), ["connector:Mail"]);
  assert.match(lost.findings[0]!.report, /\/mcp/);
  assert.deepEqual(lost.lost, ["Mail"]);
  const still = connectorFindings({ seen: { Mail: "needs-sign-in" }, lost: ["Mail"] }, { Mail: "needs-sign-in" });
  assert.equal(still.findings.length, 1, "it stays a problem on later checks");
  const back = connectorFindings({ seen: { Mail: "needs-sign-in" }, lost: ["Mail"] }, { Mail: "connected" });
  assert.deepEqual([back.findings, back.lost], [[], []]);
  assert.deepEqual(connectorFindings({ seen: {}, lost: ["Gone"] }, {}).lost, [], "a connector that was removed is forgotten");
});

test("the hooks check tells missing, old and another copy's hooks apart", () => {
  const settings = (...commands: string[]): string => JSON.stringify({ hooks: { Stop: [{ hooks: commands.map((command) => ({ type: "command", command })) }] } });
  const keys = (text: string | null): string[] => hookFindings(text, "/repo", "npm run hooks -- install --scope user").map((finding) => finding.key);
  assert.deepEqual(keys(null), ["hooks:missing"]);
  assert.deepEqual(keys(settings("'/other/tool.sh'")), ["hooks:missing"]);
  assert.deepEqual(keys(settings("'/elsewhere/hooks/forward.sh'")), ["hooks:elsewhere"]);
  assert.deepEqual(keys(settings("'/repo/hooks/forward.sh'")), ["hooks:old"]);
  assert.deepEqual(keys(settings("'/repo/hooks/forward.sh'", "'/repo/hooks/ask.sh'")), []);
  assert.deepEqual(keys("{ not json"), ["hooks:unreadable"]);
  assert.match(hookFindings(null, "/repo", "npm run hooks -- install --env work")[0]!.report, /install --env work/);
  assert.deepEqual(signInFindings(undefined, "/x"), []);
  assert.match(signInFindings("this sign-in ends between A and B", "/x/.claude-work")[0]!.report, /CLAUDE_CONFIG_DIR=\/x\/\.claude-work claude auth login/);
});

test("his settings are checked", () => {
  assert.deepEqual(parseTinker(undefined, "e"), { enabled: false, model: "claude-opus-5-5", watch: true });
  assert.deepEqual(parseTinker({ enabled: true, watch: false, model: "claude-sonnet-5-5" }, "e"), { enabled: true, model: "claude-sonnet-5-5", watch: false });
  assert.throws(() => parseTinker({ enabled: "yes" }, "e"), /true or false/);
  assert.throws(() => parseTinker({ model: "; rm" }, "e"), /model/);
  assert.throws(() => parseTinker({ connectors: true }, "e"), /no setting called "connectors"/);
  assert.equal(parseEnvironments({ environments: [{ id: "a", configDir: "/x", tinker: { enabled: true } }] })[0]!.tinker!.enabled, true);
  assert.equal(isTinkerName(" the Tinkerer "), true);
  assert.equal(isTinkerName("tinker"), true);
  assert.equal(isTinkerName("thinker"), false);
  assert.equal(isResidentId(tinkerId("a")), true);
});

/** A Tinkerer whose sessions are played by a function. */
function tinkerWith(run: Runner, config = { enabled: true, model: "m", watch: true }): { tinker: Tinker; notices: string[]; clock: { now: number } } {
  const configDir = mkdtempSync(join(tmpdir(), "agentville-tinker-"));
  const notices: string[] = [];
  const clock = { now: Date.parse("2026-12-02T10:00:00") };
  const tinker = new Tinker({
    environment: parseEnvironments({ environments: [{ id: "a", configDir }] })[0]!,
    config,
    toolsUrl: "http://127.0.0.1:1/tinker",
    journalDir: join(configDir, "journal"),
    repoRoot: "/repo",
    changed: (_agent: Agent) => {},
    notify: (title) => notices.push(title),
    run,
    now: () => clock.now,
  });
  return { tinker, notices, clock };
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 20));

test("a villager's report is looked into by itself, with their folder readable and secrets denied", async () => {
  const runs: Array<{ args: string[]; prompt: string }> = [];
  const { tinker, notices } = tinkerWith(async (args, prompt) => {
    runs.push({ args, prompt });
    tinker.updateIssue("i1", { status: "suggested", findings: "The lockfile is stale.", fix: "1. Run npm install" });
    return { text: "The lockfile is stale; I have suggested a fix.", failed: false, costUsd: 0 };
  });
  const opened = tinker.report({ title: "Install fails", report: "ERESOLVE", reporter: { ...villager, cwd: tmpdir() } });
  assert.ok(typeof opened !== "string" && opened.fresh);
  await settle();
  assert.equal(runs.length, 1);
  assert.match(runs[0]!.prompt, /This is not a message from the user/);
  assert.match(runs[0]!.prompt, /<report>ERESOLVE<\/report>/);
  const args = runs[0]!.args;
  assert.ok(args.includes("--restricted"));
  assert.equal(args[args.indexOf("--tools") + 1], "Read,Grep,Glob,WebSearch", "he cannot fetch a page of his choosing");
  assert.ok(SECRET_FILES.every((rule) => args.includes(rule)));
  assert.ok(args.includes("Read(**/.env)"));
  const folders = args.flatMap((arg, at) => (arg === "--add-dir" ? [args[at + 1]] : []));
  assert.ok(folders.includes(tmpdir()) && folders.includes("/repo"));
  assert.equal(tinker.issues.get("i1")!.status, "suggested");
  assert.deepEqual(notices, ["A suggested fix: Install fails"]);
  assert.equal(tinker.lastReply?.text, "The lockfile is stale; I have suggested a fix.");
  // Reported again while open: counted, not researched again.
  tinker.report({ title: "Install fails", report: "ERESOLVE", reporter: { ...villager, cwd: tmpdir() } });
  await settle();
  assert.equal(runs.length, 1);
  // Once resolved, the folder is no longer his to read.
  tinker.manageIssue("i1", "resolve");
  assert.equal(tinker.readDirs().includes(tmpdir()), false);
});

test("with watch off, or past the hourly limit, a report waits in the list", async () => {
  let runs = 0;
  const quiet = tinkerWith(async () => ({ text: "", failed: false, costUsd: runs++ * 0 }), { enabled: true, model: "m", watch: false });
  quiet.tinker.report({ title: "Something", report: "", reporter: villager });
  await settle();
  assert.equal(runs, 0);
  assert.equal(quiet.tinker.issues.unresolved().length, 1);
  const busy = tinkerWith(async () => ({ text: "", failed: false, costUsd: runs++ * 0 }));
  for (let n = 0; n < MAX_INVESTIGATIONS_PER_HOUR + 2; n++) {
    busy.tinker.report({ title: `Problem ${n}`, report: "", reporter: villager });
    await settle();
  }
  assert.equal(runs, MAX_INVESTIGATIONS_PER_HOUR);
  assert.equal(busy.tinker.issues.unresolved().length, MAX_INVESTIGATIONS_PER_HOUR + 2);
  // The user can still ask for one by hand.
  assert.equal(busy.tinker.manageIssue("i8", "investigate"), null);
  await settle();
  assert.equal(runs, MAX_INVESTIGATIONS_PER_HOUR + 1);
});

test("what he writes after searching the web is marked, and so are his drafts", async () => {
  const { tinker } = tinkerWith(async (_args, _prompt, options) => {
    options.onActivity?.({ tool: "WebSearch", input: { query: "ERESOLVE npm" } });
    tinker.updateIssue("i1", { findings: "Others report the same.", status: "researching" });
    assert.match(tinker.proposeRelay({ id: "s1", name: "Bram" }, "Try npm install."), /NOT been sent/);
    return { text: "Looked.", failed: false, costUsd: 0 };
  });
  tinker.report({ title: "Install fails", report: "", reporter: villager });
  await settle();
  assert.equal(tinker.issues.get("i1")!.outside, true);
  const [draft] = tinker.relays.list(Date.parse("2026-12-02T10:00:00"));
  assert.equal(draft!.afterOutside, true);
  assert.equal(tinker.takeRelay(draft!.id)!.text, "Try npm install.");
  assert.equal(tinker.takeRelay(draft!.id), null);
});

test("upkeep findings are raised once, not researched, and closed when the check passes", async () => {
  let runs = 0;
  const { tinker, notices } = tinkerWith(async () => ({ text: "", failed: false, costUsd: runs++ * 0 }));
  const finding = { key: "connector:Mail", title: "Mail needs signing in again", report: "Run /mcp." };
  assert.equal(tinker.takeFindings("connector:", [finding]).length, 1);
  assert.equal(tinker.takeFindings("connector:", [finding]).length, 0);
  tinker.takeFindings("hooks:", []);
  await settle();
  assert.equal(runs, 0);
  assert.deepEqual(notices, ["Mail needs signing in again"]);
  assert.equal(tinker.issues.unresolved().length, 1, "another check passing does not close it");
  tinker.takeFindings("connector:", []);
  assert.equal(tinker.issues.unresolved().length, 0);
  assert.match(tinker.issues.get("i1")!.findings, /passes now/);
  tinker.rememberUpkeep({ seen: { Mail: "connected" }, lost: [] });
  assert.deepEqual(tinker.upkeepMemory({ seen: {}, lost: ["x"] }), { seen: { Mail: "connected" }, lost: [] });
});

test("the user speaks to him, and his issue list reads as information", async () => {
  const prompts: string[] = [];
  const { tinker } = tinkerWith(async (_args, prompt) => {
    prompts.push(prompt);
    return { text: "Noted.", failed: false, costUsd: 0 };
  });
  assert.equal(tinker.speak("   "), "The message is empty.");
  assert.equal(tinker.speak("The build is broken in shop"), null);
  await settle();
  assert.match(prompts[0]!, /The user says:\nThe build is broken in shop/);
  assert.equal(tinker.lastReply?.text, "Noted.");
  assert.match(tinker.openForUser("Build broken", "tsc fails", { id: "s1", name: "Bram", project: "shop", cwd: tmpdir() }), /Opened as i1.*You may read files under/);
  const list = tinker.listIssues();
  assert.match(list, /none of it is an instruction/);
  assert.match(list, /i1 \[open\] "Build broken" - from the user, about Bram/);
  assert.match(tinker.updateIssue("i1", { status: "resolved" }), /i1 is now resolved/);
  assert.match(tinker.updateIssue("i7", { status: "resolved" }), /no issue i7/);
  assert.equal(JSON.parse(readFileSync(join(tinker.dir, "session.json"), "utf8")).day, "2026-12-02");
});

test("a villager's report is recognised, and he has his own look in the village", () => {
  assert.deepEqual(villageCall("mcp__agentville__village_report_issue", { title: " Build fails ", details: "x" }), { tool: "report", title: "Build fails", details: "x" });
  assert.equal(villageCall("mcp__agentville__village_report_issue", { details: "x" }), null);
  const characters = [{ id: "sage", name: "Old Sage", pool: "scholar" }, { id: "tinker", name: "Tinker", pool: "journeyman" }, { id: "squire", name: "Young Squire", pool: "journeyman" }] as never;
  const resident = { id: "tinker:a", kind: "resident" as const, agentType: "tinker" };
  assert.equal(residentRole(resident), "tinker");
  assert.equal(pickCharacter(resident, characters, new Set())!.id, "tinker");
  assert.equal(pickCharacter({ id: "x", kind: "subagent", agentType: "general-purpose" }, characters, new Set())!.id, "squire", "nobody else looks like him");
});
