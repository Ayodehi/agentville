// The village layout: where buildings, roads and doors are, in world pixels.
// The placeholder map is drawn from this, and so is the walk grid. When real
// art replaces the placeholder, set `MAP_IMAGE` and keep these positions in
// step with the painting.

import type { WorkId } from "../../../shared/works.ts";

export const WORLD = { width: 2040, height: 1360 };

/** Where the painted maps are under web/public, one per look, or null to draw the placeholder. */
export const MAP_IMAGE: string | null = "/village/map-<look>.webp";

export type BuildingId =
  | "guild"
  | "library"
  | "tower"
  | "forge"
  | "workshop"
  | "tavern"
  | "council"
  | "assay"
  | "proving"
  | "harbour"
  | "mine";

export interface Building {
  id: BuildingId;
  name: string;
  /** What agents come here to do; shown as a subtitle. */
  purpose: string;
  /** Centre of the front wall's base. The door is here. */
  x: number;
  y: number;
  w: number;
  h: number;
  shape: "house" | "hall" | "tower";
  roof: number;
  wall: number;
  chimney?: { tint: number };
  flag?: number;
}

export const BUILDINGS: Building[] = [
  // Positions follow the painted map. North row, left to right.
  { id: "library", name: "Library", purpose: "Reading and searching", x: 314, y: 434, w: 250, h: 200, shape: "house", roof: 0x3b5d8c, wall: 0xcfc4a8 },
  { id: "council", name: "Council Chamber", purpose: "Planning", x: 663, y: 482, w: 310, h: 320, shape: "hall", roof: 0x2f7f86, wall: 0xd6cdb2, flag: 0x7fd0c8 },
  { id: "guild", name: "Guild Hall", purpose: "Summoning helpers", x: 1020, y: 357, w: 320, h: 200, shape: "hall", roof: 0x8c3b3b, wall: 0xd9c8a0, flag: 0xc9a45c },
  { id: "assay", name: "Assay House", purpose: "Reviewing pull requests", x: 1360, y: 418, w: 250, h: 180, shape: "house", roof: 0xb8a05a, wall: 0xe0d8c4 },
  { id: "tower", name: "Scrying Tower", purpose: "Searching the web", x: 1673, y: 428, w: 180, h: 330, shape: "tower", roof: 0x6a3b8c, wall: 0xb9b4c4, flag: 0x9d7be0 },
  // East end of the main road.
  { id: "mine", name: "Mine", purpose: "Cloud and data", x: 1880, y: 622, w: 240, h: 170, shape: "house", roof: 0x5a5a5a, wall: 0x8a7f72 },
  // South row, left to right. The proving grounds' "door" is its hut; agents stand in the sandy yard below it.
  { id: "forge", name: "Forge", purpose: "Editing and writing", x: 281, y: 986, w: 320, h: 200, shape: "house", roof: 0x4a4a52, wall: 0xa89a86, chimney: { tint: 0x80808a } },
  { id: "proving", name: "Proving Grounds", purpose: "Tests and checks", x: 663, y: 933, w: 290, h: 150, shape: "house", roof: 0x8c5a2b, wall: 0xc9b58c },
  { id: "tavern", name: "Tavern", purpose: "Resting", x: 1020, y: 995, w: 300, h: 215, shape: "house", roof: 0xb5762a, wall: 0xd8c39a, chimney: { tint: 0xbbbbbb } },
  { id: "workshop", name: "Alchemist's Workshop", purpose: "Running commands", x: 1365, y: 986, w: 270, h: 200, shape: "house", roof: 0x3b8c5d, wall: 0xcbbf9c, chimney: { tint: 0x8fd694 } },
  { id: "harbour", name: "Harbour", purpose: "Git and shipping", x: 1714, y: 986, w: 300, h: 250, shape: "house", roof: 0x2b5d8c, wall: 0xd4d0c0 },
];

/** Where an agent stands to enter a building: just outside its door. */
export function doorOf(building: Building): { x: number; y: number } {
  return { x: building.x, y: building.y + 15 };
}

export const PLAZA = { x: 1020, y: 676, radius: 98, fountainRadius: 40 };

const MAIN_ROAD_Y = PLAZA.y;
const SOUTH_ROAD_Y = 1071;
const door = (id: BuildingId): { x: number; y: number } => doorOf(BUILDINGS.find((b) => b.id === id)!);
const NORTH_ROW: BuildingId[] = ["library", "council", "guild", "assay", "tower", "mine"];
const SOUTH_ROW: BuildingId[] = ["forge", "proving", "tavern", "workshop", "harbour"];

export interface Road {
  points: Array<{ x: number; y: number }>;
  width: number;
}

/** The sea in the south-east corner, as a polygon, and the pier that runs out into it. */
export const SEA: Array<{ x: number; y: number }> = [
  { x: 1490, y: 1360 },
  { x: 1490, y: 1230 },
  { x: 1580, y: 1160 },
  { x: 2040, y: 1130 },
  { x: 2040, y: 1360 },
];
export const PIER = { x: 1732, top: SOUTH_ROAD_Y, bottom: 1285 };

export const POND = { x: 270, y: 1262, rx: 122, ry: 56 };

/**
 * The plots along the south road where the village builds, each with a path
 * down from the road to the gap in the middle of its top edge. `top` is the
 * outside of the stone border; `width` is the border's, edge to edge.
 */
export const PLOTS = {
  garden: { x: 552, top: 1140, width: 204 },
  farm: { x: 917, top: 1140, width: 204 },
  keep: { x: 1281, top: 1140, width: 204 },
};
/** How far into the garden its own path runs, from its top edge: to where the beds' paths cross. */
const GARDEN_WALK = 74;
/** How far a villager walks into the keep: a few steps past its gateway. */
const WORK_WALK = 40;
/** The farm's scarecrow stands just inside its gate, so villagers stop at the gate. */
const FARM_WALK = 16;

const LANES = [488, 840, 1196, 1533];
const GARDEN_TOP = 596;

export const ROADS: Road[] = [
  { width: 40, points: [{ x: 110, y: MAIN_ROAD_Y }, { x: 1900, y: MAIN_ROAD_Y }] },
  { width: 36, points: [{ x: 175, y: SOUTH_ROAD_Y }, { x: 1815, y: SOUTH_ROAD_Y }] },
  // Lanes joining the two roads, between the buildings of the south row.
  ...LANES.map((x) => ({ width: 32, points: [{ x, y: MAIN_ROAD_Y }, { x, y: SOUTH_ROAD_Y }] })),
  // Lanes from each door to the nearest road.
  ...NORTH_ROW.map((id) => ({ width: 32, points: [door(id), { x: door(id).x, y: MAIN_ROAD_Y }] })),
  ...SOUTH_ROW.map((id) => ({ width: 32, points: [door(id), { x: door(id).x, y: SOUTH_ROAD_Y }] })),
  // The pier, the path down to the pond's jetty, and two garden paths that end at benches.
  { width: 28, points: [{ x: 1714, y: PIER.top }, { x: 1714, y: 1118 }, { x: PIER.x, y: 1136 }, { x: PIER.x, y: PIER.bottom }] },
  { width: 26, points: [{ x: POND.x + 5, y: SOUTH_ROAD_Y }, { x: POND.x + 5, y: 1178 }] },
  { width: 26, points: [{ x: LANES[1]!, y: MAIN_ROAD_Y }, { x: LANES[1]!, y: GARDEN_TOP }] },
  { width: 26, points: [{ x: LANES[2]!, y: MAIN_ROAD_Y }, { x: LANES[2]!, y: GARDEN_TOP }] },
  // The paths down to the three plots; the garden's runs on between its beds.
  { width: 26, points: [{ x: PLOTS.garden.x, y: SOUTH_ROAD_Y }, { x: PLOTS.garden.x, y: PLOTS.garden.top + GARDEN_WALK }] },
  { width: 26, points: [{ x: PLOTS.farm.x, y: SOUTH_ROAD_Y }, { x: PLOTS.farm.x, y: PLOTS.farm.top + FARM_WALK }] },
  { width: 26, points: [{ x: PLOTS.keep.x, y: SOUTH_ROAD_Y }, { x: PLOTS.keep.x, y: PLOTS.keep.top + WORK_WALK }] },
];

/** Where the Mayor stands when it has nothing to attend to: before the wellspring, facing the viewer. */
export const MAYOR_POST = { x: PLAZA.x, y: PLAZA.y - 74 };
/** The Messenger waits on the main road west of the wellspring, facing the way messages leave. */
export const MESSENGER_POST = { x: PLAZA.x - 150, y: PLAZA.y + 6 };
/** The Tinkerer keeps to the road east of the wellspring, where anyone with a problem can find him. */
export const TINKER_POST = { x: PLAZA.x + 150, y: PLAZA.y + 6 };
/** The Lorekeeper keeps beside the library door, where the Chronicle is. */
export const LOREKEEPER_POST = { x: 314 + 72, y: 434 + 46 };
/** Where he runs to when he carries one out: just inside the stone arch at the west end of the road. */
export const VILLAGE_GATE = { x: 190, y: PLAZA.y + 6 };

/** Where idle villagers stroll to and stand a while, and which way they face there. */
export const STROLL_SPOTS: Array<{ x: number; y: number; facing: "up" | "down" | "left" | "right"; work?: WorkId }> = [
  { x: PLAZA.x - 72, y: PLAZA.y, facing: "right" }, // by the wellspring
  { x: PLAZA.x + 72, y: PLAZA.y, facing: "left" },
  { x: PLAZA.x, y: PLAZA.y + 72, facing: "up" },
  { x: 205, y: MAIN_ROAD_Y, facing: "left" }, // looking out through the arch
  { x: PIER.x, y: PIER.bottom - 10, facing: "down" }, // the end of the pier
  { x: POND.x + 5, y: 1172, facing: "down" }, // the pond's jetty
  { x: LANES[1]!, y: GARDEN_TOP + 6, facing: "up" }, // the garden benches
  { x: LANES[2]!, y: GARDEN_TOP + 6, facing: "up" },
  { x: LANES[0]!, y: 880, facing: "down" }, // the lanes
  { x: LANES[3]!, y: 880, facing: "down" },
  // What the village has built, once it has: nobody strolls to a bare plot.
  { x: PLOTS.garden.x, y: PLOTS.garden.top + GARDEN_WALK - 6, facing: "down", work: "garden" }, // among the beds
  { x: PLOTS.garden.x, y: PLOTS.garden.top + 14, facing: "down", work: "garden" }, // at its gate
  { x: PLOTS.farm.x, y: PLOTS.farm.top + FARM_WALK - 4, facing: "down", work: "farm" }, // at the farm's gate
  { x: PLOTS.keep.x, y: PLOTS.keep.top + WORK_WALK - 6, facing: "down", work: "keep" }, // inside the keep's gateway
];

/** Chimney tops on the painted map, in world coordinates, where smoke rises. Filled in once the map is painted. */
export const PAINTED_CHIMNEYS: { x: number; y: number; tint: number }[] = [
  { x: 1100, y: 160, tint: 0xd8d4cc }, // guild hall
  { x: 275, y: 803, tint: 0x8a8580 }, // forge
  { x: 337, y: 803, tint: 0x8a8580 }, // forge
  { x: 1091, y: 855, tint: 0xd8d4cc }, // tavern
  { x: 1331, y: 803, tint: 0xb9e3b0 }, // alchemist's workshop
  { x: 1367, y: 803, tint: 0xb9e3b0 },
  { x: 1644, y: 813, tint: 0xd8d4cc }, // harbour
];
