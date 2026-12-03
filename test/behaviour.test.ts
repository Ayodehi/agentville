import assert from "node:assert/strict";
import { test } from "node:test";
import type { Activity } from "../shared/activity.ts";
import type { Agent } from "../shared/events.ts";
import {
  IDLE_BEFORE_TAVERN_MS,
  QUIET_BEFORE_PARTY_MS,
  SETTLE_STANDING_MS,
  SETTLE_WALKING_MS,
  decide,
  undecided,
  wantedPlace,
} from "../web/src/village/behaviour.ts";
import { SpotBook, buildingFor, standSpots, workplace } from "../web/src/village/destinations.ts";
import { Mover } from "../web/src/village/mover.ts";
import { clearLine, findPath, nearestWalkable, type Point } from "../web/src/village/pathfind.ts";
import { BUILDINGS, PLAZA, doorOf } from "../web/src/village/villageData.ts";
import { buildWalkGrid, cellAt, isWalkable } from "../web/src/village/walkGrid.ts";

const grid = buildWalkGrid();
const walkable = (p: Point): boolean => {
  const { col, row } = cellAt(grid, p.x, p.y);
  return isWalkable(grid, col, row);
};

type State = Pick<Agent, "kind" | "status" | "focus" | "currentAction" | "lastEventAt">;
const agent = (over: Partial<State> & { tool?: string }): State => ({
  kind: "main",
  status: "working",
  focus: null,
  lastEventAt: 0,
  currentAction: over.tool ? { tool: over.tool, text: "", activity: null, startedAt: 0 } : null,
  ...over,
});

test("tools map to the building where that work is done", () => {
  const expected: Record<string, string | null> = {
    Read: "library", Grep: "library", Glob: "library", ToolSearch: "library", Skill: "library",
    Edit: "forge", Write: "forge", NotebookEdit: "forge",
    Bash: "workshop",
    WebSearch: "tower", WebFetch: "tower", mcp__slack__send: "tower",
    Agent: "guild", Task: "guild", Workflow: "guild", SendMessage: "guild",
    AskUserQuestion: null, SomethingNew: null,
  };
  for (const [tool, building] of Object.entries(expected)) assert.equal(buildingFor(tool), building, tool);
});

test("the kind of work, and planning or reviewing, decide the building before the tool does", () => {
  const doing = (tool: string, activity: Activity | null, over: Partial<State> = {}): State =>
    agent({ ...over, currentAction: { tool, text: "", activity, startedAt: 0 } });
  assert.equal(workplace(doing("Bash", "test")), "proving");
  assert.equal(workplace(doing("Bash", "git")), "harbour");
  assert.equal(workplace(doing("Bash", "cloud")), "mine");
  assert.equal(workplace(doing("Bash", "review")), "assay");
  assert.equal(workplace(doing("ExitPlanMode", "plan")), "council");
  assert.equal(workplace(doing("Bash", null)), "workshop");
  // In plan mode or a review the agent stays put while it reads, searches and thinks.
  assert.equal(workplace(doing("Read", null, { focus: "plan" })), "council");
  assert.equal(workplace(doing("Bash", "git", { focus: "review" })), "assay");
  assert.equal(wantedPlace(agent({ focus: "plan" }), 5000), "council");
  // Once its turn is over it is free to go to the tavern.
  assert.equal(wantedPlace(agent({ focus: "plan", status: "idle" }), 60_000), "tavern");
});

test("routes join every door, stay on the roads and end where asked", () => {
  const places = [...BUILDINGS.map(doorOf), { x: 190, y: PLAZA.y }];
  for (const from of places) {
    for (const to of places) {
      if (from === to) continue;
      const route = findPath(grid, from, to);
      assert.deepEqual(route[route.length - 1], to);
      let at = from;
      for (const point of route) {
        assert.ok(clearLine(grid, at, point), `leg ${at.x},${at.y} -> ${point.x},${point.y} leaves the road`);
        at = point;
      }
      assert.ok(route.length <= 8, `route has ${route.length} turns`);
    }
  }
});

test("a route may start and end off the roads", () => {
  const grass = { x: 400, y: 850 };
  assert.ok(!walkable(grass));
  assert.ok(walkable(nearestWalkable(grid, grass)));
  const route = findPath(grid, grass, { x: 1100, y: 480 });
  assert.deepEqual(route[route.length - 1], { x: 1100, y: 480 });
  assert.ok(walkable(route[0]!), "first step is onto the road");
  // Everything between the first and last step is on the road.
  for (let i = 1; i < route.length - 1; i++) assert.ok(clearLine(grid, route[i - 1]!, route[i]!));
});

test("standing places are near a road, distinct, and never shared", () => {
  for (const building of BUILDINGS) {
    const spots = standSpots(building.id);
    assert.ok(spots.length >= 8);
    assert.equal(new Set(spots.map((s) => `${s.x},${s.y}`)).size, spots.length);
    for (const spot of spots) {
      const road = nearestWalkable(grid, spot);
      assert.ok(Math.hypot(road.x - spot.x, road.y - spot.y) <= 110, `${building.id} spot is far from any road`);
    }
  }
  const book = new SpotBook();
  const a = book.claim("a", "forge");
  const b = book.claim("b", "forge");
  assert.notDeepEqual(a, b);
  assert.deepEqual(book.claim("a", "forge"), a, "keeps its place");
  book.release("a");
  assert.deepEqual(book.claim("c", "forge"), a, "a freed place is reused");
  assert.notDeepEqual(book.claim("b", "library"), b, "moving building takes a place there");
});

test("where an agent wants to be follows its state", () => {
  assert.equal(wantedPlace(agent({ tool: "Read" }), 0), "library");
  assert.equal(wantedPlace(agent({ tool: "AskUserQuestion" }), 0), null);
  assert.equal(wantedPlace(agent({}), 60_000), null, "thinking: stay put");
  assert.equal(wantedPlace(agent({ status: "waiting", tool: "Bash" }), 0), null, "waiting never moves");
  assert.equal(wantedPlace(agent({ status: "idle" }), IDLE_BEFORE_TAVERN_MS - 1), null);
  assert.equal(wantedPlace(agent({ status: "idle" }), IDLE_BEFORE_TAVERN_MS), "tavern");
  const helper = { kind: "subagent" as const };
  assert.equal(wantedPlace(agent({ ...helper, tool: "Bash" }), 0), "workshop");
  assert.equal(wantedPlace(agent({ ...helper }), QUIET_BEFORE_PARTY_MS - 1), null);
  assert.equal(wantedPlace(agent({ ...helper }), QUIET_BEFORE_PARTY_MS), "party");
  assert.equal(wantedPlace(agent({ ...helper, status: "done" }), 0), "party");
  // A tool that finished in a blink is still shown at its building...
  assert.equal(wantedPlace(agent({}), 500, "forge"), "forge");
  assert.equal(wantedPlace(agent({ status: "idle" }), 500, "forge"), "forge");
  assert.equal(wantedPlace(agent({ ...helper }), 500, "library"), "library");
  // ...until a running tool, the tavern or the party takes over.
  assert.equal(wantedPlace(agent({ tool: "Bash" }), 500, "forge"), "workshop");
  assert.equal(wantedPlace(agent({ status: "idle" }), IDLE_BEFORE_TAVERN_MS, "forge"), "tavern");
  assert.equal(wantedPlace(agent({ ...helper }), QUIET_BEFORE_PARTY_MS, "library"), "party");
});

test("a burst of quick tool changes causes one trip, not many", () => {
  const decision = undecided();
  assert.equal(decide(decision, "library", 0, false), "library", "first place: go at once");
  // While walking there, tools flicker every 200ms.
  let trips = 0;
  const flicker = ["workshop", "library", "forge", "library", "workshop", "library"] as const;
  flicker.forEach((place, i) => {
    if (decide(decision, place, 200 * (i + 1), true)) trips++;
  });
  assert.equal(trips, 0);
  // A place wanted steadily is acted on after the settle time.
  assert.equal(decide(decision, "forge", 2000, true), null);
  assert.equal(decide(decision, "forge", 2000 + SETTLE_WALKING_MS - 1, true), null);
  assert.equal(decide(decision, "forge", 2000 + SETTLE_WALKING_MS, true), "forge");
  // Standing still, it sets off sooner; wanting nothing changes nothing.
  assert.equal(decide(decision, "tower", 10_000, false), null);
  assert.equal(decide(decision, "tower", 10_000 + SETTLE_STANDING_MS, false), "tower");
  assert.equal(decide(decision, null, 20_000, false), null);
  assert.equal(decision.committed, "tower");
});

test("work that keeps flitting between places still gets visited", () => {
  const decision = undecided();
  decide(decision, "tavern", 0, false);
  let went: string | null = null;
  // Alternating faster than the settle time, with thinking gaps in between.
  for (let t = 1000; t <= 1000 + SETTLE_STANDING_MS * 3 && !went; t += 150) {
    const wanted = [("library" as const), null, ("forge" as const)][((t - 1000) / 150) % 3]!;
    went = decide(decision, wanted, t, false);
  }
  assert.ok(went === "library" || went === "forge", `stayed at the tavern (${went})`);
});

test("a mover walks its route, faces the way it goes, and jogs long distances", () => {
  const mover = new Mover({ x: 0, y: 0 });
  mover.follow([{ x: 100, y: 0 }, { x: 100, y: 50 }], "up");
  assert.ok(mover.moving && !mover.jogging);
  assert.equal(mover.update(0.5), false);
  assert.equal(mover.direction, "right");
  assert.ok(mover.x > 38 && mover.x < 46 && mover.y === 0);
  let arrived = false;
  for (let i = 0; i < 20 && !arrived; i++) arrived = mover.update(0.25);
  assert.ok(arrived);
  assert.deepEqual({ x: mover.x, y: mover.y }, { x: 100, y: 50 });
  assert.equal(mover.direction, "up", "faces the door on arrival");
  assert.equal(mover.update(1), false, "arrival is reported once");
  mover.follow([{ x: 900, y: 50 }]);
  assert.ok(mover.jogging);
  for (let i = 0; i < 8; i++) mover.update(0.25);
  assert.ok(mover.moving && mover.remaining < 320 && mover.jogging, "runs all the way");
});
