// Hidden things: click on certain parts of the map and something small
// happens. Nothing here is needed to use the village, and nothing says where
// they are. Each is a spot on the painted map and a short piece of motion
// drawn by the code, so no extra art is loaded.

import * as Phaser from "phaser";
import type { EggId } from "../../../shared/eggs.ts";
import type { Season } from "../../../shared/season.ts";
import { DROP, PUFF, startleBirds } from "./ambient.ts";
import { PLAZA, POND } from "./villageData.ts";

/** The sound that goes with each, if the village has it. */
export type EggCue = "chirp" | "chime" | "splash" | "shipbell" | "clang" | "rustle" | "flutter" | "thunk" | "bubble" | "twinkle" | "summon";

interface Point {
  x: number;
  y: number;
}

interface Egg {
  id: Exclude<EggId, "birds">;
  cue: EggCue;
  /** Where on the map it is, as an ellipse. */
  x: number;
  y: number;
  rx: number;
  ry: number;
  play: (scene: Phaser.Scene, at: Point, season: Season) => void;
  /** The sound in winter, where it differs. */
  winterCue?: EggCue;
}

/** Above the villagers, below the building labels. */
const DEPTH = 25;
const FROG = "egg-frog";
const BAT = "egg-bat";
const ARROW = "egg-arrow";

function makeTextures(scene: Phaser.Scene): void {
  const g = scene.make.graphics({}, false);
  const draw = (key: string, rows: string[], palette: Record<string, number>, cell = 2): void => {
    g.clear();
    rows.forEach((row, y) => [...row].forEach((c, x) => palette[c] !== undefined && g.fillStyle(palette[c]!).fillRect(x * cell, y * cell, cell, cell)));
    g.generateTexture(key, rows[0]!.length * cell, rows.length * cell);
  };
  draw(FROG, [".oo..oo.", "oeoooeoo", "oggggggo", "ogllllgo", ".oggggo.", "oo.oo.oo"], { o: 0x1d3a1c, g: 0x5fbf4a, l: 0xb6e88a, e: 0xfff6dc });
  draw(BAT, ["o..o.o..o", "ooooooooo", ".ooooooo.", "..o.o.o.."], { o: 0x241a33 });
  draw(ARROW, ["f.........", "ffsssssssh", "f........."], { f: 0xd9534a, s: 0x8a5a2b, h: 0xd9d9e0 });
  g.destroy();
}

/** Particles are drawn this much larger than their four pixels, so they can be seen with the whole village in view. */
const SIZE = 1.7;

/** A puff of particles that cleans up after itself. */
function burst(scene: Phaser.Scene, at: Point, count: number, config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, texture = DROP): void {
  const emitter = scene.add.particles(at.x, at.y, texture, { ...config, emitting: false }).setDepth(DEPTH).setScale(SIZE);
  emitter.explode(count);
  const life = typeof config.lifespan === "number" ? config.lifespan : 2000;
  scene.time.delayedCall(life + 200, () => emitter.destroy());
}

/** A ring that widens and fades. */
function ring(scene: Phaser.Scene, at: Point, colour: number, to: number, duration: number, squash = 1, delay = 0): void {
  const shape = scene.add.ellipse(at.x, at.y, 20, 20 * squash).setStrokeStyle(3, colour, 0.95).setDepth(DEPTH).setAlpha(0);
  scene.tweens.add({ targets: shape, scale: to / 20, alpha: { from: 0.9, to: 0 }, duration, delay, ease: "Quad.easeOut", onComplete: () => shape.destroy() });
}

const GLOW = Phaser.BlendModes.ADD;

const EGGS: Egg[] = [
  {
    // The crystal at the heart of the plaza answers, and light runs out along the four roads.
    id: "wellspring",
    cue: "chime",
    x: PLAZA.x,
    y: PLAZA.y - 14,
    rx: 30,
    ry: 38,
    play: (scene) => {
      const at = { x: PLAZA.x, y: PLAZA.y - 8 };
      ring(scene, at, 0x9fe0ff, 190, 900, 0.8);
      ring(scene, at, 0xffffff, 120, 700, 0.8, 140);
      burst(scene, at, 26, { speed: { min: 40, max: 130 }, lifespan: 900, scale: { start: 1.2, end: 0.2 }, alpha: { start: 1, end: 0 }, tint: [0xbfe9ff, 0x7fd0ff, 0xffffff], blendMode: GLOW });
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const mote = scene.add.ellipse(at.x + dx * PLAZA.radius, PLAZA.y + dy * PLAZA.radius, 12, 12, 0x9fe0ff, 0.95).setDepth(DEPTH).setBlendMode(GLOW);
        scene.tweens.add({ targets: mote, x: mote.x + dx * 360, y: mote.y + dy * 200, alpha: 0, duration: 1100, ease: "Quad.easeOut", onComplete: () => mote.destroy() });
      }
    },
  },
  {
    // Ripples where the water was touched, and a frog that had been sitting on the jetty.
    id: "pond",
    cue: "splash",
    winterCue: "chime",
    x: POND.x,
    y: POND.y,
    rx: POND.rx - 14,
    ry: POND.ry - 6,
    play: (scene, at, season) => {
      if (season === "winter") {
        // Frozen over: the ice rings and glitters, and the frog is asleep somewhere warmer.
        ring(scene, at, 0xffffff, 80, 900, 0.45);
        burst(scene, at, 16, { speed: { min: 20, max: 90 }, lifespan: 900, alpha: { start: 1, end: 0 }, tint: [0xffffff, 0xcfe8ff], blendMode: GLOW });
        return;
      }
      for (let i = 0; i < 3; i++) ring(scene, at, 0xd8f1ff, 70 + i * 26, 1100, 0.45, i * 180);
      const from = { x: POND.x + 10, y: POND.y - 30 };
      const to = { x: POND.x + (at.x < POND.x ? -62 : 62), y: POND.y + 8 };
      const frog = scene.add.image(from.x, from.y, FROG).setDepth(DEPTH).setFlipX(to.x < from.x);
      scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: 620,
        delay: 250,
        onUpdate: (tween) => {
          const t = tween.getValue() ?? 0;
          frog.setPosition(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 46);
        },
        onComplete: () => {
          frog.destroy();
          ring(scene, to, 0xffffff, 60, 800, 0.45);
          burst(scene, to, 12, { angle: { min: 230, max: 310 }, speed: { min: 50, max: 120 }, gravityY: 320, lifespan: 600, tint: [0xd8f1ff, 0xffffff] });
        },
      });
    },
  },
  {
    // The moored boat rings its bell: the sound drawn as rings from the mast, and the water stirs.
    id: "ship",
    cue: "shipbell",
    x: 1829,
    y: 1200,
    rx: 62,
    ry: 58,
    play: (scene) => {
      const mast = { x: 1829, y: 1160 };
      for (let i = 0; i < 3; i++) ring(scene, mast, 0xffe9a8, 90 + i * 30, 900, 1, i * 260);
      for (const dx of [-58, 58]) ring(scene, { x: 1829 + dx, y: 1236 }, 0xd8f1ff, 60, 1200, 0.4, 200);
    },
  },
  {
    // The one tree in blossom lets go of its petals: leaves in autumn, and the snow off its branches in winter.
    id: "blossom",
    cue: "rustle",
    x: 659,
    y: 76,
    rx: 62,
    ry: 52,
    play: (scene, _at, season) => {
      const tint = season === "winter" ? [0xffffff, 0xdfe9f7] : season === "autumn" ? [0xb5382a, 0xd9632a, 0x8f1f24] : [0xf7b6d9, 0xffd9ec, 0xe58fc0];
      burst(scene, { x: 659, y: 62 }, 36, { x: { min: -52, max: 52 }, y: { min: -26, max: 20 }, speedX: { min: -18, max: 34 }, speedY: { min: 14, max: 46 }, lifespan: 2600, rotate: { min: 0, max: 360 }, scale: { start: 1.3, end: 0.8 }, alpha: { start: 1, end: 0 }, tint });
    },
  },
  {
    // The forge fire flares and throws sparks.
    id: "forge-fire",
    cue: "clang",
    x: 226,
    y: 944,
    rx: 30,
    ry: 26,
    play: (scene) => {
      const fire = { x: 226, y: 946 };
      const flare = scene.add.ellipse(fire.x, fire.y, 70, 56, 0xffb347, 0.6).setDepth(DEPTH).setBlendMode(GLOW);
      scene.tweens.add({ targets: flare, scale: 1.7, alpha: 0, duration: 520, onComplete: () => flare.destroy() });
      burst(scene, fire, 30, { angle: { min: 215, max: 325 }, speed: { min: 80, max: 210 }, gravityY: 380, lifespan: 850, scale: { start: 1, end: 0.3 }, tint: [0xffd27a, 0xff9a3c, 0xffffff], blendMode: GLOW });
    },
  },
  {
    // The crystal over the tower throws out rays.
    id: "tower-crystal",
    cue: "twinkle",
    x: 1691,
    y: 56,
    rx: 36,
    ry: 36,
    play: (scene) => {
      const at = { x: 1691, y: 56 };
      const rays = scene.add.graphics().setDepth(DEPTH).setBlendMode(GLOW).setPosition(at.x, at.y);
      rays.lineStyle(2, 0xd9c2ff, 0.95);
      for (let i = 0; i < 8; i++) rays.lineBetween(Math.cos((i * Math.PI) / 4) * 12, Math.sin((i * Math.PI) / 4) * 12, Math.cos((i * Math.PI) / 4) * 44, Math.sin((i * Math.PI) / 4) * 44);
      scene.tweens.add({ targets: rays, angle: 45, scale: 1.5, alpha: 0, duration: 1000, ease: "Quad.easeOut", onComplete: () => rays.destroy() });
      burst(scene, at, 18, { speed: { min: 20, max: 80 }, lifespan: 1200, alpha: { start: 1, end: 0 }, tint: [0xd9c2ff, 0xffffff, 0x9d7be0], blendMode: GLOW });
    },
  },
  {
    // Something was asleep in the mine.
    id: "mine",
    cue: "flutter",
    x: 1880,
    y: 572,
    rx: 34,
    ry: 30,
    play: (scene) => {
      for (let i = 0; i < 7; i++) {
        const bat = scene.add.image(1880 + (Math.random() - 0.5) * 20, 574, BAT).setDepth(DEPTH).setScale(0.6);
        const wing = scene.tweens.add({ targets: bat, scaleY: 0.25, duration: 90, yoyo: true, repeat: -1 });
        scene.tweens.add({
          targets: bat,
          x: bat.x - 120 - Math.random() * 360,
          y: -30 - Math.random() * 60,
          scaleX: 1.1,
          duration: 2200 + Math.random() * 900,
          delay: i * 90,
          ease: "Sine.easeIn",
          onComplete: () => {
            wing.remove();
            bat.destroy();
          },
        });
      }
    },
  },
  {
    // An arrow from nowhere, into the middle target.
    id: "targets",
    cue: "thunk",
    x: 640,
    y: 944,
    rx: 78,
    ry: 26,
    play: (scene) => {
      const mark = { x: 620, y: 940 };
      const arrow = scene.add.image(mark.x - 420, mark.y - 60, ARROW).setDepth(DEPTH).setOrigin(1, 0.5).setRotation(Math.atan2(60, 420));
      scene.tweens.add({
        targets: arrow,
        x: mark.x,
        y: mark.y,
        duration: 260,
        onComplete: () => {
          burst(scene, mark, 8, { speed: { min: 20, max: 70 }, lifespan: 400, tint: [0xe8d9a8, 0xffffff] });
          scene.tweens.add({ targets: arrow, angle: arrow.angle + 4, duration: 60, yoyo: true, repeat: 3 });
          scene.tweens.add({ targets: arrow, alpha: 0, delay: 2600, duration: 500, onComplete: () => arrow.destroy() });
        },
      });
    },
  },
  {
    // The library's telescope finds a falling star.
    id: "telescope",
    cue: "twinkle",
    x: 381,
    y: 258,
    rx: 40,
    ry: 40,
    play: (scene) => {
      const star = scene.add.ellipse(250, 40, 8, 8, 0xffffff, 1).setDepth(DEPTH).setBlendMode(GLOW);
      const trail = scene.add.particles(0, 0, DROP, { follow: star, lifespan: 500, frequency: 16, scale: { start: 1.1, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [0xffffff, 0xfff1b8], blendMode: GLOW }).setDepth(DEPTH);
      scene.tweens.add({
        targets: star,
        x: 560,
        y: 190,
        duration: 800,
        ease: "Quad.easeIn",
        onComplete: () => {
          star.destroy();
          trail.stop();
          scene.time.delayedCall(700, () => trail.destroy());
        },
      });
      burst(scene, { x: 381, y: 240 }, 8, { speed: { min: 10, max: 50 }, lifespan: 900, alpha: { start: 1, end: 0 }, tint: [0xfff1b8, 0xffffff], blendMode: GLOW });
    },
  },
  {
    // The summoning circle outside the guild hall wakes with nobody in it.
    id: "circle",
    cue: "summon",
    x: 1018,
    y: 418,
    rx: 46,
    ry: 26,
    play: (scene) => {
      const at = { x: 1018, y: 418 };
      const runes = scene.add.graphics().setDepth(DEPTH).setBlendMode(GLOW).setPosition(at.x, at.y).setScale(1, 0.55);
      for (let i = 0; i < 10; i++) runes.fillStyle(i % 2 ? 0x9fe0ff : 0xffffff, 0.95).fillCircle(Math.cos((i * Math.PI) / 5) * 44, Math.sin((i * Math.PI) / 5) * 44, 3.5);
      scene.tweens.add({ targets: runes, angle: 200, duration: 1500, ease: "Sine.easeInOut" });
      scene.tweens.add({ targets: runes, alpha: 0, delay: 1000, duration: 500, onComplete: () => runes.destroy() });
      burst(scene, at, 20, { x: { min: -40, max: 40 }, speedY: { min: -90, max: -30 }, lifespan: 1100, alpha: { start: 1, end: 0 }, tint: [0x9fe0ff, 0xffffff], blendMode: GLOW });
    },
  },
  {
    // The alchemist's cauldron boils over.
    id: "cauldron",
    cue: "bubble",
    x: 1283,
    y: 958,
    rx: 28,
    ry: 26,
    play: (scene) => {
      const at = { x: 1283, y: 950 };
      burst(scene, at, 16, { x: { min: -12, max: 12 }, speedY: { min: -70, max: -24 }, speedX: { min: -14, max: 14 }, lifespan: 1300, scale: { start: 0.25, end: 0.7 }, alpha: { start: 0.95, end: 0 }, tint: [0x8fd694, 0xc8f5a8, 0x5fbf6a] }, PUFF);
      const puff = scene.add.ellipse(at.x, at.y - 6, 30, 22, 0x8fd694, 0.5).setDepth(DEPTH);
      scene.tweens.add({ targets: puff, y: at.y - 70, scale: 2.4, alpha: 0, duration: 1500, onComplete: () => puff.destroy() });
    },
  },
];

const inside = (egg: Egg, x: number, y: number): boolean => ((x - egg.x) / egg.rx) ** 2 + ((y - egg.y) / egg.ry) ** 2 <= 1;

export interface EggHooks {
  /** True when a villager is under this point: a click there is for the villager. */
  taken: (x: number, y: number) => boolean;
  /** Something hidden was set off. */
  found: (id: EggId, cue: EggCue, at: Point) => void;
}

/** Listen for clicks on the hidden things. Returns a function that outlines them, for checking where they sit. */
export function addEggs(scene: Phaser.Scene, season: Season, hooks: EggHooks): () => void {
  makeTextures(scene);
  const ready = new Map<string, number>();
  scene.input.on(Phaser.Input.Events.POINTER_UP, (pointer: Phaser.Input.Pointer) => {
    if (Math.hypot(pointer.upX - pointer.downX, pointer.upY - pointer.downY) > 5) return;
    const at = scene.cameras.main.getWorldPoint(pointer.upX, pointer.upY);
    if (hooks.taken(at.x, at.y)) return;
    const bird = startleBirds(at.x, at.y);
    if (bird) return hooks.found("birds", "chirp", bird);
    const egg = EGGS.find((one) => inside(one, at.x, at.y));
    // Not again until the last showing is over.
    if (!egg || scene.time.now < (ready.get(egg.id) ?? 0)) return;
    ready.set(egg.id, scene.time.now + 1600);
    egg.play(scene, { x: at.x, y: at.y }, season);
    hooks.found(egg.id, season === "winter" ? (egg.winterCue ?? egg.cue) : egg.cue, { x: egg.x, y: egg.y });
  });

  let outline: Phaser.GameObjects.Graphics | null = null;
  return () => {
    if (outline) {
      outline.destroy();
      outline = null;
      return;
    }
    outline = scene.add.graphics().setDepth(DEPTH).lineStyle(2, 0xff5fd2, 0.95);
    for (const egg of EGGS) outline.strokeEllipse(egg.x, egg.y, egg.rx * 2, egg.ry * 2);
  };
}
