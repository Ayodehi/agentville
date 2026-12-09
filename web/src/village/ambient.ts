// Small motions that keep the village from looking like a still image:
// chimney smoke, the fountain, flags, door torches and passing birds.

import * as Phaser from "phaser";
import { chimneyTop, flagBase } from "./placeholderMap.ts";
import { BUILDINGS, PAINTED_CHIMNEYS, PLAZA, POND, WORLD, doorOf } from "./villageData.ts";

export const PUFF = "ambient-puff";
export const DROP = "ambient-drop";
const BIRD = "ambient-bird";
const BIRD_CELL = 2;
const birdTexture = (kind: number, frame: number): string => `${BIRD}-${kind}-${frame}`;
/** o outline, w body and wings, g wing tips, t tail, h head, b beak. */
const BIRD_FRAMES = [
  [
    ".....oo......",
    "....oggo.....",
    "....owwo.....",
    "....owwo.....",
    "...owwwo.....",
    "...owwwwo....",
    "oooowwwwoooo.",
    "ottwwwwwwhhbb",
    "oooowwwwoooo.",
    "...owwwwo....",
    "...owwwo.....",
    "....owwo.....",
    "....owwo.....",
    "....oggo.....",
    ".....oo......",
  ],
  [
    ".............",
    ".............",
    ".............",
    "..oooo.......",
    "..oggwo......",
    "...owwwo.....",
    "oooowwwwoooo.",
    "ottwwwwwwhhbb",
    "oooowwwwoooo.",
    "...owwwo.....",
    "..oggwo......",
    "..oooo.......",
    ".............",
    ".............",
    ".............",
  ],
];
/** A gull, a bluebird and a red finch: pale bodies with a dark outline, so they read as birds over grass, roofs and roads alike. */
const BIRD_KINDS: Array<Record<string, number>> = [
  { o: 0x2a2d3f, w: 0xfbfbf5, g: 0x8e97a8, t: 0xc9d0da, h: 0xffffff, b: 0xf2a33a },
  { o: 0x1d2b52, w: 0x6fb4f2, g: 0x2f6fc4, t: 0x3f86d8, h: 0x9fd2ff, b: 0xf2c23a },
  { o: 0x3a1a1a, w: 0xe2483c, g: 0x9c2a26, t: 0xb8352e, h: 0xf0604e, b: 0xf2c23a },
];

/** Depths: the map is 0, agents will sit around 10, these sit above. */
const DEPTH = { shadow: 1, water: 2, torch: 3, smoke: 20, flag: 21, bird: 30 };
/** How far a bird's shadow falls from it. */
const SHADOW = { x: 14, y: 34 };

function makeTextures(scene: Phaser.Scene): void {
  const g = scene.make.graphics({}, false);
  g.fillStyle(0xffffff).fillCircle(8, 8, 8);
  g.generateTexture(PUFF, 16, 16);
  g.clear().fillStyle(0xffffff).fillRect(0, 0, 4, 4);
  g.generateTexture(DROP, 4, 4);
  // Birds seen from above, flying to the right: wings spread, and wings swept back.
  BIRD_KINDS.forEach((palette, kind) => {
    BIRD_FRAMES.forEach((rows, frame) => {
      g.clear();
      rows.forEach((row, y) => {
        [...row].forEach((cell, x) => {
          const colour = palette[cell];
          if (colour !== undefined) g.fillStyle(colour).fillRect(x * BIRD_CELL, y * BIRD_CELL, BIRD_CELL, BIRD_CELL);
        });
      });
      g.generateTexture(birdTexture(kind, frame), rows[0]!.length * BIRD_CELL, rows.length * BIRD_CELL);
    });
  });
  g.destroy();
}

function addSmoke(scene: Phaser.Scene, painted: boolean): void {
  const chimneys = painted
    ? PAINTED_CHIMNEYS
    : BUILDINGS.filter((b) => b.chimney).map((b) => ({ ...chimneyTop(b), tint: b.chimney!.tint }));
  for (const top of chimneys) {
    scene.add
      .particles(top.x, top.y - 2, PUFF, {
        speedY: { min: -30, max: -16 },
        speedX: { min: -4, max: 12 },
        scale: { start: 0.45, end: 1.9 },
        alpha: { start: 0.55, end: 0 },
        lifespan: 3400,
        frequency: 280,
        tint: top.tint,
      })
      .setDepth(DEPTH.smoke);
  }
}

function addFountain(scene: Phaser.Scene): void {
  scene.add
    .particles(PLAZA.x, PLAZA.y - 6, DROP, {
      angle: { min: 245, max: 295 },
      speed: { min: 55, max: 95 },
      gravityY: 240,
      scale: { start: 1, end: 0.5 },
      alpha: { start: 0.95, end: 0.3 },
      lifespan: 760,
      frequency: 26,
      tint: [0xbfe3f5, 0x8cc6ee, 0xffffff],
    })
    .setDepth(DEPTH.water);

  // A slow glint on the pond.
  const glint = scene.add.rectangle(POND.x - 30, POND.y - 4, 30, 3, 0xffffff, 0.7).setDepth(DEPTH.water);
  scene.tweens.add({ targets: glint, x: POND.x + 40, alpha: 0, duration: 2600, repeat: -1, repeatDelay: 1400 });
}

function addTorches(scene: Phaser.Scene): void {
  for (const building of BUILDINGS) {
    const door = doorOf(building);
    for (const side of [-1, 1]) {
      const x = door.x + side * 24;
      const y = door.y - 34;
      scene.add.rectangle(x, y + 8, 3, 14, 0x3a2a1c).setDepth(DEPTH.torch);
      const flame = scene.add.ellipse(x, y, 8, 11, 0xffb347).setDepth(DEPTH.torch);
      const glow = scene.add.ellipse(x, y, 26, 26, 0xffc266, 0.22).setDepth(DEPTH.torch);
      scene.tweens.add({
        targets: [flame, glow],
        scaleX: { from: 0.85, to: 1.15 },
        scaleY: { from: 1.1, to: 0.9 },
        duration: 240 + Math.abs(x % 7) * 30,
        yoyo: true,
        repeat: -1,
      });
    }
  }
}

interface Flag {
  x: number;
  y: number;
  color: number;
  phase: number;
}

function addFlags(scene: Phaser.Scene): void {
  const flags: Flag[] = [];
  for (const building of BUILDINGS) {
    if (building.flag === undefined) continue;
    const base = flagBase(building);
    flags.push({ x: base.x, y: base.y, color: building.flag, phase: flags.length * 1.7 });
  }
  // Two banner poles on the plaza.
  for (const side of [-1, 1]) {
    flags.push({ x: PLAZA.x + side * (PLAZA.radius - 10), y: PLAZA.y - 14, color: 0xb5443a, phase: side });
  }

  const g = scene.add.graphics().setDepth(DEPTH.flag);
  const POLE = 44;
  const LENGTH = 30;
  scene.events.on(Phaser.Scenes.Events.UPDATE, (time: number) => {
    g.clear();
    for (const flag of flags) {
      const top = flag.y - POLE;
      g.fillStyle(0x3a2a1c).fillRect(flag.x - 1, top, 3, POLE);
      // The cloth is a strip of segments, each lifted by a travelling wave.
      const wave = (i: number): number => Math.sin(time / 260 + flag.phase + i * 0.9) * (1 + i * 0.9);
      const SEGMENTS = 5;
      for (let i = 0; i < SEGMENTS; i++) {
        const x0 = flag.x + 2 + (LENGTH / SEGMENTS) * i;
        const taper = 16 - i * 2.2;
        g.fillStyle(i % 2 === 0 ? flag.color : Phaser.Display.Color.ValueToColor(flag.color).darken(12).color);
        g.fillRect(Math.round(x0), Math.round(top + 2 + wave(i)), Math.ceil(LENGTH / SEGMENTS), Math.round(taper));
      }
    }
  });
}

/** A bird in the air, and how to send it off in a hurry. */
interface Flying {
  bird: Phaser.GameObjects.Image;
  flee: (fromX: number, fromY: number) => void;
}
const flying = new Set<Flying>();

/**
 * Startle the birds: if one is under this point, it and those flying with it
 * break away from it at speed. Says where the bird was, or null if none was hit.
 */
export function startleBirds(x: number, y: number): { x: number; y: number } | null {
  const hit = [...flying].find((one) => Math.hypot(one.bird.x - x, one.bird.y - y) < 26);
  if (!hit) return null;
  const at = { x: hit.bird.x, y: hit.bird.y };
  for (const one of [...flying]) if (Math.hypot(one.bird.x - at.x, one.bird.y - at.y) < 170) one.flee(x, y + 40);
  return at;
}

function addBirds(scene: Phaser.Scene): void {
  const launch = (): void => {
    const leftToRight = Math.random() < 0.5;
    const y = 60 + Math.random() * (WORLD.height - 200);
    const count = 1 + Math.floor(Math.random() * 3);
    const kind = Math.floor(Math.random() * BIRD_KINDS.length);
    for (let i = 0; i < count; i++) {
      const startX = leftToRight ? -40 - i * 34 : WORLD.width + 40 + i * 34;
      const startY = y + i * 18;
      const endX = leftToRight ? WORLD.width + 60 : -60;
      const endY = startY + (Math.random() - 0.5) * 160;
      // It flies well above the ground: its shadow falls below and to one side, under the villagers.
      const shadow = scene.add.ellipse(startX + SHADOW.x, startY + SHADOW.y, 16, 7, 0x10131f, 0.2).setDepth(DEPTH.shadow);
      const bird = scene.add
        .image(startX, startY, birdTexture(kind, 0))
        .setDepth(DEPTH.bird)
        .setRotation(Math.atan2(endY - startY, endX - startX));
      let frame = i % 2;
      let flap = scene.time.addEvent({ delay: 150 + Math.random() * 40, loop: true, callback: () => bird.setTexture(birdTexture(kind, (frame ^= 1))) });
      const one: Flying = {
        bird,
        flee: (fromX, fromY) => {
          // Away from whatever startled it, wings beating fast, and off the map.
          flying.delete(one);
          scene.tweens.killTweensOf(bird);
          flap.remove();
          flap = scene.time.addEvent({ delay: 60, loop: true, callback: () => bird.setTexture(birdTexture(kind, (frame ^= 1))) });
          const away = Math.atan2(bird.y - fromY, bird.x - fromX) + (Math.random() - 0.5) * 0.9;
          const far = WORLD.width;
          bird.setRotation(away);
          scene.tweens.add({ targets: bird, x: bird.x + Math.cos(away) * far, y: bird.y + Math.sin(away) * far, duration: 2600, ease: "Quad.easeIn", onUpdate: follow, onComplete: land });
        },
      };
      const follow = (): void => void shadow.setPosition(bird.x + SHADOW.x, bird.y + SHADOW.y);
      const land = (): void => {
        flying.delete(one);
        flap.remove();
        shadow.destroy();
        bird.destroy();
      };
      flying.add(one);
      scene.tweens.add({ targets: bird, x: endX, y: endY, duration: 15000 + Math.random() * 7000, onUpdate: follow, onComplete: land });
    }
    scene.time.delayedCall(5000 + Math.random() * 9000, launch);
  };
  scene.time.delayedCall(1200, launch);
}

/** Motes of light rising from the wellspring crystal at the centre of the plaza. */
function addWellspring(scene: Phaser.Scene): void {
  scene.add
    .particles(PLAZA.x, PLAZA.y - 10, DROP, {
      x: { min: -14, max: 14 },
      speedY: { min: -34, max: -14 },
      speedX: { min: -8, max: 8 },
      scale: { start: 1, end: 0.3 },
      alpha: { start: 0.9, end: 0 },
      lifespan: 1700,
      frequency: 110,
      tint: [0xbfe9ff, 0x7fd0ff, 0xffffff],
      blendMode: Phaser.BlendModes.ADD,
    })
    .setDepth(DEPTH.water);
  const glow = scene.add.ellipse(PLAZA.x, PLAZA.y - 6, 70, 56, 0x7fd0ff, 0.16).setDepth(DEPTH.water);
  glow.setBlendMode(Phaser.BlendModes.ADD);
  scene.tweens.add({ targets: glow, alpha: 0.34, scale: 1.25, duration: 1900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
}

/**
 * `painted` is true when a painted map is in use. The painting has its own
 * banners and lamps in its own places, so the stand-in ones drawn for the
 * placeholder are left out, and smoke rises from the painted chimneys.
 */
export function addAmbient(scene: Phaser.Scene, painted: boolean): void {
  makeTextures(scene);
  addSmoke(scene, painted);
  if (painted) {
    addWellspring(scene);
  } else {
    addFountain(scene);
    addTorches(scene);
    addFlags(scene);
  }
  addBirds(scene);
}
