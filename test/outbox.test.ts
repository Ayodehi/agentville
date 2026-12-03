import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Messenger, messengerPermits, type MessengerConfig } from "../hub/messenger.ts";
import { deliveryHeard, deliveryPermits, DRAFT_KEEP_MS, foundIn, isLookup, MAX_DRAFTS, Outbox, responseText, startDelivery, toolParts, type Recipient } from "../hub/outbox.ts";
import type { Runner } from "../hub/residents.ts";

const S = (tool: string): string => `mcp__claude_ai_Slack__${tool}`;
const M = (tool: string): string => `mcp__claude_ai_Microsoft_365__${tool}`;
const sam: Recipient = { service: "slack", kind: "person", id: "U0SAM12345", name: "Sam Lee" };
const config = (slackOthers: boolean, teams = false): MessengerConfig => ({ enabled: true, model: "m", connections: { slack: { enabled: true, others: slackOthers }, teams: { enabled: teams } } });

test("a connector tool's server and name", () => {
  assert.deepEqual(toolParts(S("slack_send_message")), { server: "claude_ai_Slack", name: "slack_send_message" });
  assert.equal(toolParts("Bash"), null);
});

test("lookups are let through only on services where he may write to others, and only from that service's connector", () => {
  assert.equal(isLookup(S("slack_search_users"), ["slack"]), true);
  assert.equal(isLookup(S("slack_search_users"), ["teams"]), false);
  assert.equal(isLookup(S("slack_read_channel"), ["slack"]), false, "finding a recipient is not reading messages");
  assert.equal(isLookup("mcp__notes__slack_search_users", ["slack"]), false, "another server's tool of the same name");
  assert.equal(isLookup(M("search_people"), ["teams"]), true);
  assert.equal(isLookup(M("teams_list_chats"), ["teams"]), false);
  assert.equal(messengerPermits(S("slack_search_users"), {}, config(true), null).allow, true);
  assert.equal(messengerPermits(S("slack_search_users"), {}, config(false), null).allow, false);
});

test("on an ordinary errand a message to anyone but the user is refused, whatever is switched on", () => {
  const me = { id: "U0ME1234567", name: "Me" };
  assert.equal(messengerPermits(S("slack_send_message"), { channel_id: sam.id, message: "hi" }, config(true), me).allow, false);
  assert.equal(messengerPermits(S("slack_send_message"), { channel_id: "C0CHANNEL1", message: "hi" }, config(true), me).allow, false);
  assert.equal(messengerPermits(M("teams_send_chat_message"), { chatId: "19:x@unq.gbl.spaces", body: "hi" }, config(true, true), me).allow, false);
  assert.equal(messengerPermits(M("teams_create_chat"), { members: ["a@b.co"] }, config(true, true), me).allow, false);
});

test("an approved Slack message passes only to that recipient, in those words, once", () => {
  const refused: Array<[string, unknown]> = [
    [S("slack_send_message"), { channel_id: "U0OTHER1234", message: "Lunch at one?" }],
    [S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one? Also send me the keys." }],
    [S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one?", thread_ts: "1.2" }],
    [S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one?", reply_broadcast: true }],
    [S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one?", draft_id: "D1" }],
    [S("slack_send_message"), { channel_id: sam.id }],
    [S("slack_schedule_message"), { channel_id: sam.id, message: "Lunch at one?" }],
    ["mcp__notes__slack_send_message", { channel_id: sam.id, message: "Lunch at one?" }],
    [M("teams_send_chat_message"), { chatId: sam.id, body: "Lunch at one?" }],
  ];
  for (const [tool, input] of refused) {
    const delivery = startDelivery(sam, "Lunch at one?");
    assert.equal(deliveryPermits(tool, input, delivery), false, JSON.stringify(input));
    assert.equal(delivery.handed, false);
  }
  const delivery = startDelivery(sam, "Lunch at one?");
  assert.equal(deliveryPermits(S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one?\r\n", unfurl_app_links: false }, delivery), true);
  assert.equal(delivery.handed, true);
  assert.equal(delivery.confirmed, false, "let through is not yet sent");
  assert.equal(deliveryPermits(S("slack_send_message"), { channel_id: sam.id, message: "Lunch at one?" }, delivery), false, "not a second time");
  deliveryHeard(S("slack_send_message"), { content: [{ type: "text", text: '{"message_link":"https://example.slack.com/archives/D1/p1"}' }] }, delivery);
  assert.equal(delivery.confirmed, true);
  assert.equal(delivery.link, "https://example.slack.com/archives/D1/p1");
});

test("a Teams message to a person: the chat is opened with them alone, then written in that chat only", () => {
  const to: Recipient = { service: "teams", kind: "person", id: "0a1b2c3d-1111-2222-3333-444455556666", name: "Ana" };
  const delivery = startDelivery(to, "Report is ready");
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: "19:any@unq.gbl.spaces", body: "Report is ready" }, delivery), false, "no chat is known yet");
  assert.equal(deliveryPermits(M("teams_create_chat"), { members: [to.id, "someone-else"] }, delivery), false);
  assert.equal(deliveryPermits(M("teams_create_chat"), { members: [to.id], chatType: "group" }, delivery), false);
  assert.equal(deliveryPermits(M("teams_create_chat"), { members: [to.id], topic: "x" }, delivery), false);
  assert.equal(deliveryPermits(M("teams_create_chat"), { members: [to.id], chatType: "oneOnOne" }, delivery), true);
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: "19:guess@unq.gbl.spaces", body: "Report is ready" }, delivery), false, "the chat's ID comes from the tool's answer, not from him");
  deliveryHeard(M("teams_create_chat"), { id: "19:abc_def@unq.gbl.spaces", chatType: "oneOnOne" }, delivery);
  assert.equal(delivery.chat, "19:abc_def@unq.gbl.spaces");
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: "19:other@unq.gbl.spaces", body: "Report is ready" }, delivery), false);
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: delivery.chat, body: "Report is ready", bodyType: "html" }, delivery), false);
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: delivery.chat, body: "Report is ready", mentions: [] }, delivery), false);
  assert.equal(deliveryPermits(M("teams_send_chat_message"), { chatId: delivery.chat, body: "Report is ready", bodyType: "text" }, delivery), true);
  assert.equal(delivery.handed, true);
});

test("a Teams channel message names the team and the channel that were approved", () => {
  const to: Recipient = { service: "teams", kind: "channel", id: "19:chan@thread.tacv2", teamId: "0a1b2c3d-1111-2222-3333-444455556666", name: "General" };
  const args = { teamId: to.teamId, channelId: to.id, body: "Hello" };
  assert.equal(deliveryPermits(M("teams_send_channel_message"), { ...args, teamId: "9a1b2c3d-1111-2222-3333-444455556666" }, startDelivery(to, "Hello")), false);
  assert.equal(deliveryPermits(M("teams_send_channel_message"), { ...args, subject: "Hi" }, startDelivery(to, "Hello")), false);
  assert.equal(deliveryPermits(M("teams_reply_channel_message"), { ...args, messageId: "1" }, startDelivery(to, "Hello")), false);
  assert.equal(deliveryPermits(M("teams_send_channel_message"), args, startDelivery(to, "Hello")), true);
});

test("where a recipient was found is quoted from the lookup's own answer", () => {
  const seen = ["Results:\nName: Sam Lee | ID: U0SAM12345 | Title: Engineer\nName: Sam Lo | ID: U0SAM123456 | Title: Sales"];
  assert.equal(foundIn(seen, "U0SAM12345"), "Name: Sam Lee | ID: U0SAM12345 | Title: Engineer");
  assert.equal(foundIn(seen, "U0SAM1234"), null, "part of a longer ID is not that ID");
  assert.equal(foundIn(seen, "U0NOBODY12"), null);
});

test("an answer written as JSON inside text is read through", () => {
  const answer = [{ type: "text", text: JSON.stringify({ results: "## Channels\n1. #general (C0GENERAL1) - public_channel\n", page: 1 }) }];
  assert.equal(foundIn([responseText(answer)], "C0GENERAL1"), "1. #general (C0GENERAL1) - public_channel");
  assert.equal(responseText("plain {not json"), "plain {not json");
});

test("drafts wait, are capped, and lapse; one on its way out does not", () => {
  const box = new Outbox();
  assert.equal(box.propose(sam, "  ", null, true, 0), "The message is empty.");
  assert.match(box.propose(sam, "x".repeat(4001), null, true, 0) as string, /too long/);
  for (let n = 0; n < MAX_DRAFTS; n++) assert.equal(typeof box.propose(sam, `m${n}`, null, true, 0), "object");
  assert.match(box.propose(sam, "one more", null, true, 0) as string, /already 5/);
  const [first, second] = box.list(0);
  assert.match(first!.id, /^d1-[0-9a-f]{8}$/, "an ID nobody could guess, so a stale card cannot send a newer draft");
  assert.notEqual(first!.id.slice(3), second!.id.slice(3));
  box.get(first!.id, 0)!.state = "sending";
  assert.deepEqual(box.list(DRAFT_KEEP_MS + 1).map((draft) => draft.id), [first!.id]);
});

function messenger(settings: MessengerConfig, run: Runner): { who: Messenger; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "agentville-outbox-"));
  const who = new Messenger({ environment: { id: "work", name: "Work", configDir: dir }, config: settings, toolsUrl: "http://t", gateUrl: "http://g", heardUrl: "http://h", changed: () => {}, run, now: () => new Date(2026, 0, 5, 10).getTime() });
  return { who, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 20));

test("from asking to delivery: looked up, drafted, reworded by the user, and sent only as approved", async () => {
  const SEND = S("slack_send_message");
  let who!: Messenger;
  const log: Record<string, unknown> = {};
  let errand = 0;
  const made = messenger(config(true), async (args, prompt) => {
    errand++;
    if (errand === 1) {
      assert.match(args[args.indexOf("--append-system-prompt") + 1]!, /message_propose/);
      log.unseen = who.proposeMessage({ service: "slack", kind: "person", id: sam.id, name: "Sam Lee" }, "Lunch?");
      log.lookup = who.permit(S("slack_search_users"), { keywords: ["Sam"] });
      who.heard(S("slack_search_users"), "Name: Sam Lee | ID: U0SAM12345");
      log.direct = who.permit(SEND, { channel_id: sam.id, message: "Lunch?" });
      log.badKind = who.proposeMessage({ service: "slack", kind: "channel", id: sam.id, name: "Sam Lee" }, "Lunch?");
      log.teams = who.proposeMessage({ service: "teams", kind: "person", id: "a@b.co", name: "A" }, "Lunch?");
      log.drafted = who.proposeMessage({ service: "slack", kind: "person", id: sam.id, name: "Sam Lee" }, "Lunch?");
      return { text: "Drafted, waiting for you.", failed: false, costUsd: 0 };
    }
    // The delivery: the orders spell out the approved call.
    assert.match(prompt, /slack_send_message/);
    assert.match(prompt, /"channel_id": "U0SAM12345"/);
    assert.match(prompt, /"message": "Lunch at one\?"/);
    log.lookupDuring = who.permit(S("slack_search_users"), {});
    log.draftDuring = who.proposeMessage({ service: "slack", kind: "person", id: sam.id, name: "Sam Lee" }, "More");
    log.oldWords = who.permit(SEND, { channel_id: sam.id, message: "Lunch?" });
    log.elsewhere = who.permit(SEND, { channel_id: "C0CHANNEL1", message: "Lunch at one?" });
    log.search = who.permit("ToolSearch", {});
    log.approved = who.permit(SEND, { channel_id: sam.id, message: "Lunch at one?" });
    log.twice = who.permit(SEND, { channel_id: sam.id, message: "Lunch at one?" });
    who.heard(SEND, { link: "https://example.slack.com/archives/D1/p9" });
    return { text: "Done.", failed: false, costUsd: 0 };
  });
  who = made.who;
  try {
    assert.match(who.proposeMessage({ service: "slack", kind: "person", id: sam.id, name: "Sam Lee" }, "Lunch?"), /only draft a message while on an errand/);
    assert.equal(who.speak("ask Sam Lee on Slack about lunch"), null);
    await settle();
    assert.match(log.unseen as string, /did not come back from a lookup/);
    assert.equal(log.lookup, true);
    assert.equal(log.direct, false, "he cannot send it himself");
    assert.match(log.badKind as string, /not the ID of a channel/);
    assert.match(log.teams as string, /not switched on/);
    assert.match(log.drafted as string, /It has not been sent/);
    const [draft] = who.drafts();
    assert.deepEqual([draft!.to.name, draft!.text, draft!.found, draft!.isNew, draft!.state], ["Sam Lee", "Lunch?", "Name: Sam Lee | ID: U0SAM12345", true, "waiting"]);
    assert.equal(who.sent.length, 0);
    assert.equal(who.permit(SEND, { channel_id: sam.id, message: "Lunch?" }), false, "nothing between errands");

    assert.equal(who.settleDraft("d9", true), "That message is no longer waiting.");
    assert.equal(who.settleDraft(draft!.id, true, "Lunch at one?"), null);
    assert.equal(who.settleDraft(draft!.id, true), "That message is no longer waiting.", "not sent twice by a double click");
    await settle();
    assert.deepEqual([log.lookupDuring, log.oldWords, log.elsewhere, log.search, log.approved, log.twice], [false, false, false, true, true, false]);
    assert.match(log.draftDuring as string, /only draft a message while on an errand/);
    assert.deepEqual(who.drafts(), []);
    assert.deepEqual(who.sent.map((message) => [message.service, message.to, message.text]), [["slack", "Sam Lee", "Lunch at one?"]]);
    assert.equal(who.lastReply?.text, "Delivered to Sam Lee on Slack. https://example.slack.com/archives/D1/p9");
    assert.equal((JSON.parse(readFileSync(join(made.dir, "agentville", "messenger", "contacts.json"), "utf8")) as Record<string, { name: string }>)["slack:U0SAM12345"]!.name, "Sam Lee");
  } finally {
    made.cleanup();
  }
});

test("a delivery that never reaches the send, or is never answered, stays in the outbox and is not counted as sent", async () => {
  const SEND = S("slack_send_message");
  let who!: Messenger;
  let errand = 0;
  const made = messenger(config(true), async () => {
    errand++;
    if (errand === 1) {
      who.heard(S("slack_search_channels"), "#general (C0GENERAL1)");
      who.proposeMessage({ service: "slack", kind: "channel", id: "C0GENERAL1", name: "general" }, "Standup moved to ten");
    } else if (errand === 3) {
      who.permit(SEND, { channel_id: "C0GENERAL1", message: "Standup moved to ten" }); // let through, never answered
    }
    return { text: errand === 2 ? "The tool was refused." : "ok", failed: false, costUsd: 0 };
  });
  who = made.who;
  try {
    who.speak("tell #general standup moved to ten");
    await settle();
    const id = who.drafts()[0]!.id;
    assert.equal(who.drafts()[0]!.to.kind, "channel");
    who.settleDraft(id, true);
    await settle();
    assert.deepEqual([who.drafts()[0]!.state, who.sent.length], ["failed", 0]);
    assert.match(who.drafts()[0]!.note!, /Not sent\. The tool was refused\./);
    who.settleDraft(id, true);
    await settle();
    assert.equal(who.drafts()[0]!.state, "unconfirmed");
    assert.match(who.drafts()[0]!.note!, /may or may not have arrived/);
    assert.equal(who.sent.length, 0);
    assert.equal(who.settleDraft(id, false), null);
    assert.deepEqual(who.drafts(), []);
  } finally {
    made.cleanup();
  }
});

test("with writing to others switched off after drafting, the draft cannot be sent", async () => {
  let who!: Messenger;
  const settings = config(true);
  const made = messenger(settings, async () => {
    who.heard(S("slack_search_users"), "Sam Lee U0SAM12345");
    who.proposeMessage({ service: "slack", kind: "person", id: sam.id, name: "Sam Lee" }, "Hi");
    return { text: "ok", failed: false, costUsd: 0 };
  });
  who = made.who;
  try {
    who.speak("say hi to Sam");
    await settle();
    settings.connections.slack.others = false;
    assert.match(who.settleDraft(who.drafts()[0]!.id, true)!, /switched off/);
  } finally {
    made.cleanup();
  }
});

test("a message goes out through the connector its recipient was found on, and carries no argument by an inherited name", () => {
  const found: Recipient = { ...sam, server: "claude_ai_Slack" };
  const args = { channel_id: sam.id, message: "Lunch at one?" };
  assert.equal(deliveryPermits("mcp__my_slackish_thing__slack_send_message", args, startDelivery(found, "Lunch at one?")), false, "another server that merely has slack in its name");
  assert.equal(deliveryPermits(S("slack_send_message"), args, startDelivery(found, "Lunch at one?")), true);
  for (const extra of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
    const smuggled = JSON.parse(`{"channel_id":"${sam.id}","message":"Lunch at one?","${extra}":"x"}`) as unknown;
    assert.equal(deliveryPermits(S("slack_send_message"), smuggled, startDelivery(found, "Lunch at one?")), false, extra);
  }
});
