import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, createState, rename } from "../hub/state.ts";
import { cleanName, labelOf, MAX_NAME_LENGTH, NAMES, pickName } from "../shared/names.ts";

test("the name list has no duplicates and every name is short", () => {
  assert.equal(new Set(NAMES.map((name) => name.toLowerCase())).size, NAMES.length);
  for (const name of NAMES) assert.ok(name.length <= 8, name);
});

test("a session always gets the same name, and never one in use", () => {
  assert.equal(pickName("session-a", []), pickName("session-a", []));
  const first = pickName("session-a", []);
  const second = pickName("session-a", [first]);
  assert.notEqual(second, first);
  assert.ok((NAMES as readonly string[]).includes(second));
  const numbered = pickName("session-a", NAMES);
  assert.match(numbered, / 2$/, "with every name taken they are numbered");
});

test("typed names are tidied", () => {
  assert.equal(cleanName("  Sir   Bram  "), "Sir Bram");
  assert.equal(cleanName("<b>Nell</b>"), "bNellb");
  assert.equal(cleanName("O'Dell-Finch"), "O'Dell-Finch");
  assert.equal(cleanName("!!!"), null);
  assert.equal(cleanName("x".repeat(40))!.length, MAX_NAME_LENGTH);
});

test("main sessions get a short name, helpers do not, and a rename sticks", () => {
  const state = createState();
  const ev = (name: string, session: string, extra = {}) => ({ hook_event_name: name, session_id: session, cwd: "/p/demo", ...extra });
  applyEvent(state, ev("SessionStart", "s1"), 1000);
  applyEvent(state, ev("SessionStart", "s2"), 1001);
  applyEvent(state, ev("SubagentStart", "s1", { agent_id: "A", agent_type: "Explore" }), 1002);
  const [one, two, helper] = [...state.agents.values()];
  assert.ok(one!.nickname && two!.nickname);
  assert.notEqual(one!.nickname, two!.nickname);
  assert.equal(helper!.nickname, null);
  assert.equal(labelOf(one!), one!.nickname);

  assert.equal(rename(state, "s1", "  Old Tom ").length, 1);
  assert.equal(state.agents.get("s1")!.nickname, "Old Tom");
  assert.equal(rename(state, "s1", "???").length, 0, "an unusable name changes nothing");
  assert.equal(rename(state, helper!.id, "Nope").length, 0, "helpers are not renamed");

  // The name is remembered if the session leaves and comes back (or the hub restarts with the saved names).
  const again = createState();
  again.nicknames.set("s1", "Old Tom");
  applyEvent(again, ev("SessionStart", "s1"), 2000);
  assert.equal(again.agents.get("s1")!.nickname, "Old Tom");
});
