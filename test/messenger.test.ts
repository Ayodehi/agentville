import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Agent } from "../shared/events.ts";
import { isMessengerName, Messenger, messengerArgs, messengerPermits, parseMessenger, type MessengerConfig } from "../hub/messenger.ts";
import type { Runner } from "../hub/residents.ts";
import { pickCharacter } from "../web/src/village/roster.ts";

const SEND = "mcp__claude_ai_Slack__slack_send_message";
const PROFILE = "mcp__claude_ai_Slack__slack_read_user_profile";
const on: MessengerConfig = { enabled: true, model: "m", connections: { slack: { enabled: true, others: false }, teams: { enabled: false } } };
const off: MessengerConfig = { enabled: true, model: "m", connections: { slack: { enabled: false, others: false }, teams: { enabled: false } } };
const me = { id: "U0ABC12345", name: "Sam" };

test("the messenger's settings are read, and mistakes are named", () => {
  assert.deepEqual(parseMessenger(undefined, "e"), { enabled: false, model: "claude-sonnet-5-5", connections: { slack: { enabled: false, others: false }, teams: { enabled: false } } });
  assert.deepEqual(parseMessenger({ enabled: true }, "e").connections, { slack: { enabled: false, others: false }, teams: { enabled: false } }, "enabled with no connections sends nothing");
  assert.equal(parseMessenger({ enabled: true, connections: { slack: { enabled: true } } }, "e").connections.slack.enabled, true);
  assert.throws(() => parseMessenger({ connections: { email: { enabled: true } } }, "e"), /no connection called "email"/);
  assert.throws(() => parseMessenger({ connections: { slack: true } }, "e"), /connections\.slack/);
  assert.throws(() => parseMessenger({ enabled: "yes" }, "e"), /"enabled"/);
  assert.deepEqual(parseMessenger({ connections: { slack: { enabled: true, others: true }, teams: { enabled: true } } }, "e").connections, { slack: { enabled: true, others: true }, teams: { enabled: true } });
  assert.throws(() => parseMessenger({ connections: { teams: { others: true } } }, "e"), /no setting called "others"/);
  assert.throws(() => parseMessenger({ connections: { slack: { others: "yes" } } }, "e"), /connections\.slack\.others/);
});

test("with slack on and the user confirmed, only a direct message to them passes", () => {
  const sent = messengerPermits(SEND, { channel_id: me.id, message: "hello" }, on, me);
  assert.deepEqual(sent, { allow: true, send: { service: "slack", to: "Sam", text: "hello" } });
  const refused: Array<[string, unknown]> = [
    [SEND, { channel_id: "C0CHANNEL1", message: "hello" }],
    [SEND, { channel_id: "U0SOMEONE9", message: "hello" }],
    [SEND, { channel_id: me.id, message: "hello", thread_ts: "1.2" }],
    [SEND, { channel_id: me.id, message: "hello", reply_broadcast: true }],
    [SEND, { channel_id: me.id, message: "  " }],
    [SEND, { channel_id: me.id, message: "hello", draft_id: "Dr123" }],
    [SEND, { channel_id: me.id, message: "hello", something_new: 1 }],
    [SEND, { channel_id: me.id, message: "hello", constructor: "x" }],
    [SEND, { message: "hello" }],
    [SEND, null],
    ["mcp__claude_ai_Slack__slack_send_message_draft", { channel_id: me.id, message: "x" }],
    ["mcp__claude_ai_Slack__slack_schedule_message", { channel_id: me.id, message: "x" }],
    ["mcp__claude_ai_Slack__slack_read_channel", { channel_id: "C1" }],
    ["mcp__claude_ai_Slack__slack_search_users", { query: "x" }],
    ["mcp__claude_ai_Gmail__send_message", { to: "x" }],
    [PROFILE, { user_id: "U0SOMEONE9" }],
    ["mcp__agentville__village_send", { to: "Bram", text: "x" }],
    ["mcp__mayor__village_send", {}],
    ["slack_send_message", { channel_id: me.id, message: "x" }],
    ["Bash", { command: "curl" }],
  ];
  for (const [tool, input] of refused) assert.equal(messengerPermits(tool, input, on, me).allow, false, `${tool} ${JSON.stringify(input)}`);
  assert.equal(messengerPermits("ToolSearch", { query: "slack" }, on, me).allow, true);
  assert.equal(messengerPermits(PROFILE, {}, on, me).allow, true);
  assert.equal(messengerPermits("mcp__messenger__slack_self_propose", {}, on, me).allow, true);
  assert.equal(messengerPermits("mcp__plugin_engineering_slack__slack_send_message", { channel_id: me.id, message: "x" }, on, me).allow, true, "another Slack connector, same rule");
});

test("nothing is sent before the user has confirmed who they are, or with slack off", () => {
  assert.equal(messengerPermits(SEND, { channel_id: me.id, message: "hello" }, on, null).allow, false);
  assert.equal(messengerPermits(PROFILE, {}, on, null).allow, true, "he may look up the user's own profile to find out");
  assert.equal(messengerPermits(SEND, { channel_id: me.id, message: "hello" }, off, me).allow, false);
  assert.equal(messengerPermits(PROFILE, {}, off, me).allow, false);
  assert.equal(messengerPermits("ToolSearch", {}, off, null).allow, true);
});

test("his command line: one built-in tool, every call put to the gate, which fails closed", () => {
  const args = messengerArgs({ model: "m", gateUrl: "http://127.0.0.1:1/x/messenger-gate", heardUrl: "http://127.0.0.1:1/x/messenger-heard", toolsUrl: "http://127.0.0.1:1/x/messenger", system: "s" });
  const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1];
  assert.equal(after("--tools"), "ToolSearch");
  assert.equal(after("--permission-mode"), "dontAsk");
  assert.ok(!args.includes("--allowedTools"));
  assert.ok(args.includes("--no-session-persistence"));
  assert.match(after("--settings")!, /PreToolUse.*messenger-gate' \|\| echo '.*\\"permissionDecision\\":\\"deny\\"/);
});

function messenger(config: MessengerConfig, run: Runner): { who: Messenger; dir: string; seen: Agent[]; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "agentville-messenger-"));
  const seen: Agent[] = [];
  const who = new Messenger({ environment: { id: "work", name: "Work", configDir: dir }, config, toolsUrl: "http://t", gateUrl: "http://g", heardUrl: "http://h", changed: (agent) => seen.push(agent), run, now: () => new Date(2026, 0, 5, 10).getTime() });
  return { who, dir, seen, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 20));

test("he sends only while on an errand for the user, to the account they confirmed, and keeps a record", async () => {
  let during: boolean[] = [];
  let proposals: string[] = [];
  let errand = 0;
  let who!: Messenger;
  const made = messenger(on, async (args) => {
    if (++errand === 1) {
      // The first errand: he finds out who the user is. Only the ID Slack gives for the connector's own account will do.
      proposals = [who.proposeSlackSelf("nonsense", "Sam"), who.proposeSlackSelf(me.id, "Sam")];
      who.heard(PROFILE, "Name: Dana | User ID: U0SOMEONE9", { user_id: "U0SOMEONE9" });
      proposals.push(who.proposeSlackSelf("U0SOMEONE9", "Sam"));
      who.heard(PROFILE, `Name: Sam | User ID: ${me.id}`, {});
      proposals.push(who.proposeSlackSelf(me.id, "Sam"));
      return { text: "Please confirm.", failed: false, costUsd: 0 };
    }
    assert.match(args[args.indexOf("--append-system-prompt") + 1]!, /U0ABC12345 \(Sam\)/);
    during = [
      who.permit(SEND, { channel_id: me.id, message: "build is green" }),
      who.permit(SEND, { channel_id: "C0CHANNEL1", message: "x" }),
      who.permit("mcp__another_slack__slack_send_message", { channel_id: me.id, message: "x" }),
    ];
    return { text: "Sent.", failed: false, costUsd: 0.01 };
  });
  who = made.who;
  const confirmed = { ...me, server: "claude_ai_Slack" };
  try {
    assert.equal(who.permit(SEND, { channel_id: me.id, message: "x" }), false, "nothing before he is asked");
    assert.match(who.proposeSlackSelf(me.id, "Sam"), /did not come back from reading the user's own profile/, "nor may he name anyone outside an errand");
    who.speak("Who am I on Slack?");
    await settle();
    assert.match(proposals[0]!, /not a Slack user ID/);
    assert.match(proposals[1]!, /did not come back from reading the user's own profile/, "an ID he has not been given by Slack");
    assert.match(proposals[2]!, /did not come back from reading the user's own profile/, "someone else's profile is not the user's own");
    assert.match(proposals[3]!, /Nothing can be sent until they confirm/);
    assert.equal(who.slackSelf, null);
    assert.match(who.settleSlackSelf(true, "U0SOMEONE9")!, /has changed/, "only what the page showed can be confirmed");
    assert.equal(who.slackSelf, null);
    assert.deepEqual(who.slackProposed, confirmed);
    assert.equal(who.settleSlackSelf(true, me.id), null);
    assert.deepEqual(who.slackSelf, confirmed);
    assert.deepEqual(JSON.parse(readFileSync(join(made.dir, "agentville", "messenger", "connections.json"), "utf8")), { slack: confirmed });

    assert.equal(who.speak("DM me that the build is green"), null);
    await settle();
    assert.deepEqual(during, [true, false, false], "to the user, through the connector they were confirmed on, and nowhere else");
    assert.equal(who.lastReply?.text, "Sent.");
    assert.deepEqual(who.sent.map((message) => [message.to, message.text]), [["Sam", "build is green"]]);
    assert.match(who.usage(), /^1 message sent today/);
    assert.equal(who.permit(SEND, { channel_id: me.id, message: "x" }), false, "nor after the errand is over");
    assert.equal(made.seen.at(-1)!.status, "idle");
    assert.equal(who.connections()[0]!.on, true);
  } finally {
    made.cleanup();
  }
});

test("turning down the proposed account leaves him unable to send", async () => {
  const made = messenger(on, async () => {
    made.who.heard(PROFILE, `User ID: ${me.id}`, {});
    made.who.proposeSlackSelf(me.id, "Sam");
    return { text: "", failed: false, costUsd: 0 };
  });
  try {
    let who!: Messenger;
    who = made.who;
    made.who.speak("Who am I?");
    await settle();
    assert.deepEqual(who.slackProposed, { ...me, server: "claude_ai_Slack" });
    made.who.settleSlackSelf(false);
    assert.equal(made.who.slackSelf, null);
    assert.equal(made.who.slackProposed, null);
    assert.equal(made.who.connections()[0]!.on, false);
  } finally {
    made.cleanup();
  }
});

test("with no connections he is told so, and has none to show as ready", async () => {
  let system = "";
  const made = messenger(off, async (args) => {
    system = args[args.indexOf("--append-system-prompt") + 1]!;
    return { text: "I have no connections here yet.", failed: false, costUsd: 0 };
  });
  try {
    made.who.speak("DM me hello");
    await settle();
    assert.match(system, /- None\./);
    assert.match(made.who.proposeSlackSelf(me.id, "Sam"), /not switched on/);
    assert.deepEqual(made.who.connections(), [
      { id: "slack", label: "Slack", on: false, detail: "Off" },
      { id: "teams", label: "Teams", on: false, detail: "Off" },
    ]);
  } finally {
    made.cleanup();
  }
});

test("another resident may name him in the usual ways, and nobody else by accident", () => {
  for (const name of ["Messenger", "the messenger", " The Messenger "]) assert.equal(isMessengerName(name), true, name);
  for (const name of ["messenger-service", "Fenn", "the messengers", ""]) assert.equal(isMessengerName(name), false, name);
});

test("the messenger and the mayor each keep their own character", () => {
  const all = [
    { id: "sage", name: "Old Sage", pool: "scholar" },
    { id: "courier", name: "Lantern Courier", pool: "scout" },
    { id: "tracker", name: "Owl Tracker", pool: "scout" },
  ];
  assert.equal(pickCharacter({ id: "messenger:work", kind: "resident", agentType: "messenger" }, all, new Set())!.id, "courier");
  assert.equal(pickCharacter({ id: "mayor:work", kind: "resident", agentType: "mayor" }, all, new Set())!.id, "sage");
  for (const id of ["a", "b", "c", "d"]) assert.equal(pickCharacter({ id, kind: "subagent", agentType: "Explore" }, all, new Set())!.id, "tracker");
});
