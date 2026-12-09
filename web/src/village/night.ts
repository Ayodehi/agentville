// Night over the village: the whole scene dims towards a deep blue as the sun
// goes down, warm at dusk and dawn, and what the painting shows as lit
// (windows, lanterns, the forge) shines through it. On a warm night there are
// fireflies. How dark it is comes from shared/daylight.ts; each map's
// lamplight is a picture made by `npm run glow`.

import * as Phaser from "phaser";
import { NIGHT_TINT, TWILIGHT_TINT } from "../../../shared/daylight.ts";
import type { Look, Season } from "../../../shared/season.ts";
import { WORLD } from "./villageData.ts";

const FIREFLY = "night-firefly";
/**
 * The shade lies over the ground and what is built on it, just under the
 * villagers (10 and up): they are dimmed separately and less, so they and
 * their names stay easy to read. The lamps shine over the shade.
 */
export const NIGHT_DEPTH = { shade: 9.6, glow: 9.7, lights: 9.8 };

export const glowTexture = (look: Look): string => `glow-${look}`;

const mix = (from: number, to: number, t: number): number => {
  const part = (shift: number): number => Math.round(((from >> shift) & 255) + (((to >> shift) & 255) - ((from >> shift) & 255)) * t);
  return (part(16) << 16) | (part(8) << 8) | part(0);
};

export class Night {
  private shade: Phaser.GameObjects.Rectangle;
  private glow: Phaser.GameObjects.Image | null = null;
  private fireflies: Phaser.GameObjects.Particles.ParticleEmitter | null = null;

  constructor(scene: Phaser.Scene, look: Look, season: Season) {
    // Multiplied into everything beneath it: white changes nothing, the night's blue dims and cools.
    this.shade = scene.add.rectangle(0, 0, WORLD.width, WORLD.height, 0xffffff).setOrigin(0).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(NIGHT_DEPTH.shade).setVisible(false);
    if (scene.textures.exists(glowTexture(look))) {
      scene.textures.get(glowTexture(look)).setFilter(Phaser.Textures.FilterMode.LINEAR);
      this.glow = scene.add.image(0, 0, glowTexture(look)).setOrigin(0).setDisplaySize(WORLD.width, WORLD.height).setBlendMode(Phaser.BlendModes.ADD).setDepth(NIGHT_DEPTH.glow).setAlpha(0);
    }
    if (season === "summer" || season === "spring") {
      const g = scene.make.graphics({}, false);
      g.fillStyle(0xffffff).fillCircle(3, 3, 3);
      g.generateTexture(FIREFLY, 6, 6);
      g.destroy();
      this.fireflies = scene.add
        .particles(0, 0, FIREFLY, {
          emitZone: { type: "random", source: new Phaser.Geom.Rectangle(0, 0, WORLD.width, WORLD.height) } as Phaser.Types.GameObjects.Particles.EmitZoneData,
          speed: { min: 4, max: 14 },
          angle: { min: 0, max: 360 },
          lifespan: { min: 3500, max: 6500 },
          frequency: 140,
          scale: { min: 0.35, max: 0.7 },
          // Each one lights, glows a while and goes out.
          alpha: { values: [0, 1, 0.5, 1, 0] } as unknown as Phaser.Types.GameObjects.Particles.EmitterOpOnEmitType,
          tint: [0xe9ff8a, 0xfff3a0, 0xc8f77a],
          blendMode: Phaser.BlendModes.ADD,
          emitting: false,
        })
        .setDepth(NIGHT_DEPTH.lights);
    }
  }

  /** What to tint things that stand above the shade (villagers, clouds) at this darkness: `share` of the full effect. */
  static tint(darkness: number, share: number): number {
    const d = Math.min(1, Math.max(0, darkness));
    return mix(0xffffff, mix(TWILIGHT_TINT, NIGHT_TINT, d), d * share);
  }

  /** Show the village at this darkness: 0 is day, 1 is night. */
  set(darkness: number): void {
    const d = Math.min(1, Math.max(0, darkness));
    this.shade.setVisible(d > 0.005).setFillStyle(Night.tint(d, 1));
    // The lamps come up through dusk and are full by dark.
    this.glow?.setAlpha(Math.min(1, Math.max(0, (d - 0.2) / 0.6)));
    if (this.fireflies && d > 0.7 !== this.fireflies.emitting) {
      if (d > 0.7) this.fireflies.start();
      else this.fireflies.stop();
    }
  }
}
