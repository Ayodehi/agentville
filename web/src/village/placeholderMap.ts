// Draws a stand-in village map from the layout data, so the scene works before
// any painted art exists. Everything here is replaced by one image when
// `MAP_IMAGE` is set.

import * as Phaser from "phaser";
import { BUILDINGS, PIER, PLAZA, POND, ROADS, SEA, WORLD, type Building } from "./villageData.ts";
import { cellAt, isWalkable, type WalkGrid } from "./walkGrid.ts";

export const MAP_TEXTURE = "village-map";

type G = Phaser.GameObjects.Graphics;

/** Small deterministic random generator, so the map looks the same on every load. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shade(color: number, factor: number): number {
  const r = Math.min(255, Math.round(((color >> 16) & 0xff) * factor));
  const g = Math.min(255, Math.round(((color >> 8) & 0xff) * factor));
  const b = Math.min(255, Math.round((color & 0xff) * factor));
  return (r << 16) | (g << 8) | b;
}

/** Height of the wall part of a building; the roof takes the rest. */
function wallHeight(b: Building): number {
  return b.shape === "tower" ? b.h * 0.72 : b.h * 0.5;
}

export function chimneyTop(b: Building): { x: number; y: number } {
  return { x: b.x + b.w * 0.28, y: b.y - b.h - 12 };
}

export function flagBase(b: Building): { x: number; y: number } {
  return { x: b.x, y: b.y - b.h };
}

function drawGround(g: G, random: () => number): void {
  g.fillStyle(0x4f8a3c).fillRect(0, 0, WORLD.width, WORLD.height);
  // Mottled grass: chunky lighter and darker patches.
  for (let i = 0; i < 5200; i++) {
    const x = Math.floor((random() * WORLD.width) / 4) * 4;
    const y = Math.floor((random() * WORLD.height) / 4) * 4;
    g.fillStyle(random() < 0.5 ? 0x5a9744 : 0x457a35, 0.9).fillRect(x, y, 4 + 4 * Math.floor(random() * 2), 4);
  }
  // Flowers.
  const petals = [0xf2e9d0, 0xe8c547, 0xd9736b, 0xa58be0];
  for (let i = 0; i < 260; i++) {
    g.fillStyle(petals[Math.floor(random() * petals.length)]!).fillRect(
      Math.floor(random() * WORLD.width),
      Math.floor(random() * WORLD.height),
      3,
      3,
    );
  }
}

function drawPond(g: G): void {
  g.fillStyle(0x3d6b2e).fillEllipse(POND.x, POND.y, POND.rx * 2 + 16, POND.ry * 2 + 14);
  g.fillStyle(0x3f7fb5).fillEllipse(POND.x, POND.y, POND.rx * 2, POND.ry * 2);
  g.fillStyle(0x62a4d6).fillEllipse(POND.x - 14, POND.y - 8, POND.rx * 1.3, POND.ry * 0.9);
  g.fillStyle(0xbfe3f5, 0.8).fillRect(POND.x - 50, POND.y - 14, 26, 3).fillRect(POND.x + 10, POND.y + 6, 34, 3);
}

function drawSea(g: G): void {
  g.fillStyle(0xd9c79a).fillPoints(SEA.map((point, i) => ({ x: point.x - (i > 0 && i < 4 ? 14 : 0), y: point.y - (i > 0 && i < 4 ? 14 : 0) })), true);
  g.fillStyle(0x3f7fb5).fillPoints(SEA, true);
  g.fillStyle(0x62a4d6, 0.7);
  for (let i = 0; i < 9; i++) g.fillRect(1560 + ((i * 97) % 440), 1190 + ((i * 53) % 150), 34, 3);
}

/** The pier is drawn as planks over the water. */
function drawPier(g: G): void {
  g.fillStyle(0x6b4a2b).fillRect(PIER.x - 16, PIER.top + 60, 32, PIER.bottom - PIER.top - 60);
  g.fillStyle(0x9a7446).fillRect(PIER.x - 13, PIER.top + 60, 26, PIER.bottom - PIER.top - 60);
}

function drawRoads(g: G, random: () => number): void {
  const stroke = (extra: number, color: number): void => {
    for (const road of ROADS) {
      g.lineStyle(road.width + extra, color, 1);
      g.beginPath();
      g.moveTo(road.points[0]!.x, road.points[0]!.y);
      for (const point of road.points.slice(1)) g.lineTo(point.x, point.y);
      g.strokePath();
      // Round the ends and corners.
      g.fillStyle(color);
      for (const point of road.points) g.fillCircle(point.x, point.y, (road.width + extra) / 2);
    }
  };
  stroke(8, 0x7a6644);
  g.fillStyle(0x7a6644).fillCircle(PLAZA.x, PLAZA.y, PLAZA.radius + 5);
  stroke(0, 0xc2a877);

  // Plaza cobbles.
  g.fillStyle(0xb7ae9c).fillCircle(PLAZA.x, PLAZA.y, PLAZA.radius);
  for (let i = 0; i < 420; i++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * (PLAZA.radius - 5);
    g.fillStyle(random() < 0.5 ? 0xa39a88 : 0xcac2b0).fillRect(
      Math.round(PLAZA.x + Math.cos(angle) * distance) - 3,
      Math.round(PLAZA.y + Math.sin(angle) * distance) - 2,
      6,
      4,
    );
  }
  // Fountain basin; the water itself is animated.
  g.fillStyle(0x6f6a62).fillCircle(PLAZA.x, PLAZA.y, PLAZA.fountainRadius + 5);
  g.fillStyle(0x9a958b).fillCircle(PLAZA.x, PLAZA.y, PLAZA.fountainRadius + 2);
  g.fillStyle(0x4d8fc4).fillCircle(PLAZA.x, PLAZA.y, PLAZA.fountainRadius - 4);
  g.fillStyle(0x8c877d).fillCircle(PLAZA.x, PLAZA.y, 6);
}

function drawRoadPebbles(g: G, random: () => number, grid: WalkGrid): void {
  for (let i = 0; i < 1500; i++) {
    const x = random() * WORLD.width;
    const y = random() * WORLD.height;
    const { col, row } = cellAt(grid, x, y);
    if (!isWalkable(grid, col, row)) continue;
    if (Math.hypot(x - PLAZA.x, y - PLAZA.y) < PLAZA.radius + 6) continue;
    g.fillStyle(random() < 0.5 ? 0xb39868 : 0xd2b98a).fillRect(Math.round(x), Math.round(y), 4, 3);
  }
}

function drawTree(g: G, x: number, y: number, size: number): void {
  g.fillStyle(0x000000, 0.2).fillEllipse(x + 4, y + 2, size * 1.5, size * 0.5);
  g.fillStyle(0x5b3d24).fillRect(x - 3, y - size * 0.5, 6, size * 0.55);
  g.fillStyle(0x2c5e2a).fillCircle(x, y - size * 0.95, size * 0.62);
  g.fillStyle(0x3a7a35).fillCircle(x - size * 0.2, y - size * 1.1, size * 0.48);
  g.fillStyle(0x56a049).fillCircle(x - size * 0.28, y - size * 1.25, size * 0.26);
}

function drawBuilding(g: G, b: Building): void {
  const wallH = wallHeight(b);
  const left = b.x - b.w / 2;
  const right = b.x + b.w / 2;
  const wallTop = b.y - wallH;
  const roofTop = b.y - b.h;

  g.fillStyle(0x000000, 0.24).fillEllipse(b.x + 10, b.y + 3, b.w * 1.08, 28);

  // Wall, stone footing, timber frame.
  g.fillStyle(b.wall).fillRect(left, wallTop, b.w, wallH);
  g.fillStyle(shade(b.wall, 0.86)).fillRect(left, wallTop, b.w, 8);
  g.fillStyle(shade(b.wall, 0.62)).fillRect(left, b.y - 10, b.w, 10);
  g.fillStyle(0x5a4030);
  g.fillRect(left, wallTop, 5, wallH - 10).fillRect(right - 5, wallTop, 5, wallH - 10);
  if (b.shape !== "tower") {
    for (const fraction of [0.25, 0.75]) g.fillRect(left + b.w * fraction - 2, wallTop, 5, wallH - 10);
  }

  // Windows.
  const windowY = b.shape === "tower" ? [wallTop + 20, wallTop + wallH * 0.5] : [wallTop + wallH * 0.3];
  const windowX = b.shape === "tower" ? [b.x] : [left + b.w * 0.125, right - b.w * 0.125];
  for (const wy of windowY) {
    for (const wx of windowX) {
      g.fillStyle(0x3a2a1c).fillRect(wx - 10, wy - 2, 20, 22);
      g.fillStyle(0xf0c96a).fillRect(wx - 8, wy, 16, 18);
      g.fillStyle(0x3a2a1c).fillRect(wx - 1, wy, 2, 18).fillRect(wx - 8, wy + 8, 16, 2);
    }
  }

  // Door.
  g.fillStyle(0x2e1c10).fillRect(b.x - 15, b.y - 38, 30, 38);
  g.fillStyle(0x6b4426).fillRect(b.x - 12, b.y - 35, 24, 35);
  g.fillStyle(0x4f311b).fillRect(b.x - 1, b.y - 35, 2, 35);
  g.fillStyle(0xe8c547).fillRect(b.x + 5, b.y - 18, 3, 3);
  g.fillStyle(0x8c877d).fillRect(b.x - 18, b.y - 2, 36, 6);

  // Roof.
  const overhang = 12;
  const inset = b.shape === "tower" ? b.w / 2 + overhang : 22;
  const points = [
    new Phaser.Geom.Point(left - overhang, wallTop),
    new Phaser.Geom.Point(right + overhang, wallTop),
    new Phaser.Geom.Point(right + overhang - inset, roofTop),
    new Phaser.Geom.Point(left - overhang + inset, roofTop),
  ];
  g.fillStyle(b.roof).fillPoints(points, true);
  // Shingle rows, following the roof's slope.
  for (let y = roofTop + 9; y < wallTop; y += 9) {
    const t = (y - roofTop) / (wallTop - roofTop);
    const half = (right + overhang - inset - b.x) + (inset * t);
    g.fillStyle(shade(b.roof, 0.78)).fillRect(b.x - half, y, half * 2, 3);
  }
  g.fillStyle(shade(b.roof, 1.25)).fillRect(left - overhang + inset, roofTop, Math.max(4, b.w + overhang * 2 - inset * 2), 4);
  g.fillStyle(shade(b.roof, 0.6)).fillRect(left - overhang, wallTop - 3, b.w + overhang * 2, 4);

  if (b.chimney) {
    const top = chimneyTop(b);
    g.fillStyle(0x6e4a3a).fillRect(top.x - 9, top.y, 18, 34);
    g.fillStyle(0x8a5e4a).fillRect(top.x - 9, top.y + 8, 18, 3).fillRect(top.x - 9, top.y + 20, 18, 3);
    g.fillStyle(0x4a3228).fillRect(top.x - 11, top.y - 4, 22, 6);
  }
}

function treeSpots(random: () => number, grid: WalkGrid): Array<{ x: number; y: number; size: number }> {
  const spots: Array<{ x: number; y: number; size: number }> = [];
  const blocked = (x: number, y: number): boolean => {
    if (Math.hypot(x - PLAZA.x, y - PLAZA.y) < PLAZA.radius + 40) return true;
    if (x > SEA[0]!.x - 40 && y > 1090) return true; // the shore and the sea
    if (((x - POND.x) / (POND.rx + 30)) ** 2 + ((y - POND.y) / (POND.ry + 30)) ** 2 < 1) return true;
    for (const b of BUILDINGS) {
      if (x > b.x - b.w / 2 - 40 && x < b.x + b.w / 2 + 40 && y > b.y - b.h - 30 && y < b.y + 60) return true;
    }
    // Keep clear of roads, with room for the canopy.
    for (const [dx, dy] of [[0, 0], [30, 0], [-30, 0], [0, 24], [22, 22], [-22, 22], [0, -44], [24, -30], [-24, -30]] as const) {
      const { col, row } = cellAt(grid, x + dx, y + dy);
      if (isWalkable(grid, col, row)) return true;
    }
    return false;
  };
  for (let i = 0; i < 900 && spots.length < 130; i++) {
    const x = 20 + random() * (WORLD.width - 40);
    const y = 50 + random() * (WORLD.height - 60);
    if (blocked(x, y)) continue;
    if (spots.some((spot) => Math.hypot(spot.x - x, spot.y - y) < 34)) continue;
    spots.push({ x, y, size: 22 + random() * 14 });
  }
  return spots;
}

/** Renders the placeholder map into a texture named MAP_TEXTURE. */
export function createPlaceholderMap(scene: Phaser.Scene, grid: WalkGrid): void {
  const random = seeded(20261201);
  const g = scene.make.graphics({}, false);

  drawGround(g, random);
  drawPond(g);
  drawSea(g);
  drawRoads(g, random);
  drawPier(g);
  drawRoadPebbles(g, random, grid);

  // Trees and buildings are drawn back to front so nearer things overlap farther ones.
  const things: Array<{ y: number; draw: () => void }> = [
    ...treeSpots(random, grid).map((spot) => ({ y: spot.y, draw: () => drawTree(g, spot.x, spot.y, spot.size) })),
    ...BUILDINGS.map((b) => ({ y: b.y, draw: () => drawBuilding(g, b) })),
  ];
  things.sort((a, b) => a.y - b.y);
  for (const thing of things) thing.draw();

  g.generateTexture(MAP_TEXTURE, WORLD.width, WORLD.height);
  g.destroy();
}
