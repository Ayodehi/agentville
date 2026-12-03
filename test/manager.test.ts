import assert from "node:assert/strict";
import { test } from "node:test";
import { judgePrompt, Managing, MAX_NUDGES, NUDGE, readStopVerdict } from "../hub/manager.ts";
import { parseMayor } from "../hub/residents.ts";
import { cleanOverrides } from "../hub/settings.ts";

const checkpoint = { kind: "checkpoint" as const, risky: false };

test("the judge's answer is read strictly, and doubt never nudges", () => {
  assert.deepEqual(readStopVerdict('{"kind": "checkpoint", "risky": false}'), checkpoint);
  assert.deepEqual(readStopVerdict('Here you go:\n{"kind":"done","risky":false}'), { kind: "done", risky: false });
  assert.deepEqual(readStopVerdict('{"kind": "checkpoint"}'), { kind: "checkpoint", risky: true }, "risky unless it plainly says not");
  assert.deepEqual(readStopVerdict('{"kind": "checkpoint", "risky": "no"}'), { kind: "checkpoint", risky: true });
  assert.deepEqual(readStopVerdict('{"kind": "carry-on"}'), { kind: "unclear", risky: true });
  assert.deepEqual(readStopVerdict("continue"), { kind: "unclear", risky: true });
  const prompt = judgePrompt("x".repeat(9000) + " Shall I continue with phase 3?", "Build the importer", null);
  assert.ok(prompt.length < 6000 && prompt.includes("Shall I continue with phase 3?") && prompt.includes("<user-last-asked>Build the importer</user-last-asked>"));
  assert.match(NUDGE, /NOT approval/);
});

test("he offers once, at a pause a 'continue' would answer, and manages nothing until accepted", () => {
  const managing = new Managing();
  assert.deepEqual(managing.stopped("a", { kind: "question", risky: false }, 1), { do: "nothing" });
  assert.deepEqual(managing.stopped("a", { kind: "checkpoint", risky: true }, 1), { do: "nothing" });
  assert.deepEqual(managing.stopped("a", { kind: "done", risky: false }, 1), { do: "nothing" });
  assert.equal(managing.of("a"), null);
  assert.deepEqual(managing.stopped("a", checkpoint, 2), { do: "offer" });
  assert.equal(managing.of("a")!.state, "offered");
  assert.deepEqual(managing.stopped("a", checkpoint, 3), { do: "nothing" }, "unanswered, he neither nudges nor asks again");
  assert.equal(managing.decide("a", "decline", 4), true);
  assert.deepEqual(managing.stopped("a", checkpoint, 5), { do: "nothing" }, "turned down, he does not ask again");
  assert.equal(managing.decide("a", "decline", 6), false);
});

test("accepted, he keeps it moving and brings everything else back to the user", () => {
  const managing = new Managing();
  managing.stopped("a", checkpoint, 1);
  assert.equal(managing.decide("a", "accept", 2), true);
  assert.equal(managing.decide("a", "accept", 2), false);
  managing.nudged("a");
  managing.moved("a");
  assert.deepEqual(managing.stopped("a", checkpoint, 3), { do: "nudge" });
  managing.moved("a");
  assert.equal(managing.of("a")!.nudges, 2);
  assert.deepEqual(managing.stopped("a", { kind: "checkpoint", risky: true }, 4), { do: "tell", why: "risky", ended: false });
  assert.match(managing.of("a")!.note!, /cannot be undone/);
  assert.deepEqual(managing.stopped("a", { kind: "question", risky: false }, 5), { do: "tell", why: "question", ended: false });
  assert.deepEqual(managing.stopped("a", { kind: "stuck", risky: false }, 6), { do: "tell", why: "stuck", ended: false });
  assert.deepEqual(managing.stopped("a", { kind: "unclear", risky: true }, 7), { do: "tell", why: "unclear", ended: false });
  assert.deepEqual(managing.stopped("a", checkpoint, 8), { do: "nudge" }, "once the user has answered, the next pause is his again");
  managing.moved("a");
  assert.equal(managing.of("a")!.note, null);
  assert.deepEqual(managing.stopped("a", { kind: "done", risky: false }, 9), { do: "tell", why: "done", ended: true });
  assert.equal(managing.of("a"), null, "finished work ends the management");
});

test("managing is bounded, can be stopped, and can be started by hand", () => {
  const managing = new Managing();
  assert.equal(managing.decide("a", "stop", 0), false);
  assert.equal(managing.decide("a", "accept", 1), true, "the user may start it without an offer");
  for (let n = 0; n < MAX_NUDGES; n++) {
    assert.deepEqual(managing.stopped("a", checkpoint, n), { do: "nudge" });
    managing.moved("a");
  }
  assert.deepEqual(managing.stopped("a", checkpoint, 99), { do: "tell", why: "limit", ended: true });
  assert.equal(managing.of("a"), null);
  managing.decide("b", "accept", 1);
  assert.equal(managing.decide("b", "stop", 2), true);
  assert.deepEqual(managing.stopped("b", checkpoint, 3), { do: "nothing" }, "stopped by the user, he does not offer again");
  managing.forget("b");
  assert.equal(managing.of("b"), null);
});

test("a villager that does not act on being told is not told again", () => {
  const managing = new Managing();
  managing.decide("a", "accept", 1);
  assert.deepEqual(managing.stopped("a", checkpoint, 2), { do: "nudge" });
  assert.deepEqual(managing.stopped("a", checkpoint, 3), { do: "tell", why: "refused", ended: false }, "it stopped again without using a tool");
  assert.deepEqual(managing.stopped("a", checkpoint, 4), { do: "nothing" }, "and the user is told once");
  assert.equal(managing.of("a")!.nudges, 1);
  managing.moved("a");
  assert.equal(managing.of("a")!.note, null);
  assert.deepEqual(managing.stopped("a", checkpoint, 5), { do: "nudge" }, "once it is working again, he manages it as before");
  // The nudge sent on accepting an offer counts the same way.
  managing.stopped("b", checkpoint, 1);
  managing.decide("b", "accept", 2);
  managing.nudged("b");
  assert.deepEqual(managing.stopped("b", checkpoint, 3), { do: "tell", why: "refused", ended: false });
});

test("managing is a setting of the Mayor's, off unless switched on", () => {
  assert.equal(parseMayor({ enabled: true }, "a").manage, undefined);
  assert.equal(parseMayor({ enabled: true, manage: true }, "a").manage, true);
  assert.equal(parseMayor({ enabled: true, manage: false }, "a").manage, undefined);
  assert.throws(() => parseMayor({ manage: "yes" }, "a"), /true or false/);
  assert.deepEqual(cleanOverrides({ mayor: { manage: true } }), { mayor: { manage: true } });
  assert.throws(() => cleanOverrides({ mayor: { manage: 1 } }), /true or false/);
});
