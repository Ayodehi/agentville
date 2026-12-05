// The sky over the village: drifting clouds and their shadows, rain, snow and
// the odd flash of lightning, and in spring and autumn a little blossom or a
// few leaves on the wind. All drawn by the code, over whichever painting is
// shown. What the weather is comes from shared/weather.ts.

import * as Phaser from "phaser";
import type { Season } from "../../../shared/season.ts";
import type { Weather } from "../../../shared/weather.ts";
import { WORLD } from "./villageData.ts";

const CLOUD = "weather-cloud";
const STREAK = "weather-streak";
const FLAKE = "weather-flake";
const LEAF = "weather-leaf";
/** How long a snowflake is in the air, in milliseconds. */
const SNOW_LIFE = 7000;

/** Above the villagers and the birds, below the building labels (40). */
const DEPTH = { shadow: 9, drift: 31, fall: 33, cloud: 34, veil: 35, flash: 36 };

/** How many clouds are in the sky, how dark they are, and how much the light is dimmed. */
const SKY: Record<Weather, { clouds: number; tint: number; veil: number }> = {
  clear: { clouds: 2, tint: 0xffffff, veil: 0 },
  cloudy: { clouds: 8, tint: 0xeef1f6, veil: 0.08 },
  rain: { clouds: 11, tint: 0xb9c1cf, veil: 0.2 },
  storm: { clouds: 13, tint: 0x8d95a6, veil: 0.27 },
  snow: { clouds: 9, tint: 0xe3e8f0, veil: 0.2 },
};

/** The whole map and a margin, so what falls at a slant still reaches the edges. */
const EVERYWHERE = new Phaser.Geom.Rectangle(-200, -300, WORLD.width + 500, WORLD.height + 400);

function makeTextures(scene: Phaser.Scene): void {
  // A cloud seen from above: a few soft round puffs run together.
  const cloud = scene.textures.createCanvas(CLOUD, 256, 150)!;
  for (const [x, y, r] of [[70, 84, 56], [124, 62, 60], [180, 86, 54], [128, 98, 50], [98, 70, 40], [156, 72, 42]] as const) {
    const puff = cloud.context.createRadialGradient(x, y, r * 0.15, x, y, r);
    puff.addColorStop(0, "rgba(255,255,255,0.75)");
    puff.addColorStop(1, "rgba(255,255,255,0)");
    cloud.context.fillStyle = puff;
    cloud.context.fillRect(0, 0, 256, 150);
  }
  cloud.refresh();
  const g = scene.make.graphics({}, false);
  g.fillStyle(0xffffff).fillRect(0, 0, 3, 22);
  g.generateTexture(STREAK, 3, 22);
  g.clear().fillStyle(0xffffff).fillCircle(3, 3, 3);
  g.generateTexture(FLAKE, 6, 6);
  g.clear().fillStyle(0xffffff).fillEllipse(4, 3, 8, 5);
  g.generateTexture(LEAF, 8, 6);
  g.destroy();
}

interface Cloud {
  body: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  speed: number;
  /** Fading out, to be removed once gone. */
  leaving: boolean;
}

export class Sky {
  private weather: Weather | null = null;
  private clouds: Cloud[] = [];
  private veil: Phaser.GameObjects.Rectangle;
  private flash: Phaser.GameObjects.Rectangle;
  private falling: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  private lightning: Phaser.Time.TimerEvent | null = null;
  /** Told when thunder should be heard. */
  onThunder?: () => void;

  constructor(
    private readonly scene: Phaser.Scene,
    season: Season,
  ) {
    makeTextures(scene);
    this.veil = scene.add.rectangle(0, 0, WORLD.width, WORLD.height, 0x1b2540, 0).setOrigin(0).setDepth(DEPTH.veil);
    this.flash = scene.add.rectangle(0, 0, WORLD.width, WORLD.height, 0xffffff, 0).setOrigin(0).setDepth(DEPTH.flash);
    scene.events.on(Phaser.Scenes.Events.UPDATE, (_time: number, delta: number) => this.drift(delta));
    // A little blossom in spring and a few leaves in autumn, whatever the weather.
    const tints = season === "spring" ? [0xf7b6d9, 0xffe3f0, 0xffffff] : season === "autumn" ? [0xd9632a, 0xe8a23a, 0xb5382a] : null;
    if (tints) {
      scene.add
        .particles(0, 0, LEAF, {
          emitZone: { type: "random", source: EVERYWHERE } as Phaser.Types.GameObjects.Particles.EmitZoneData,
          speedX: { min: 18, max: 46 },
          speedY: { min: 10, max: 30 },
          rotate: { start: 0, end: 360 },
          lifespan: 9000,
          frequency: 260,
          alpha: { start: 0.95, end: 0 },
          scale: { min: 0.7, max: 1.2 },
          tint: tints,
        })
        .setDepth(DEPTH.drift);
    }
  }

  /** Change the weather. The sky moves from one to the other over a few seconds. */
  set(weather: Weather): void {
    if (weather === this.weather) return;
    const first = this.weather === null;
    const was = this.weather;
    this.weather = weather;
    const sky = SKY[weather];
    this.scene.tweens.add({ targets: this.veil, fillAlpha: sky.veil, duration: first ? 0 : 6000 });

    // Clouds: bring in or send away to make the number right, and shade them all for this weather.
    const staying = this.clouds.filter((cloud) => !cloud.leaving);
    for (const cloud of staying.slice(sky.clouds)) this.dismiss(cloud);
    for (let i = staying.length; i < sky.clouds; i++) this.clouds.push(this.cloud(first ? Math.random() * (WORLD.width + 600) - 300 : -320 - Math.random() * 500, first));
    this.shadeClouds();

    this.falling?.stop();
    const old = this.falling;
    // Left until the last of it has landed: snow is in the air far longer than rain.
    if (old) this.scene.time.delayedCall(was === "snow" ? SNOW_LIFE + 500 : 4000, () => old.destroy());
    this.falling = null;
    if (weather === "rain" || weather === "storm") {
      const hard = weather === "storm";
      this.falling = this.scene.add
        .particles(0, 0, STREAK, {
          emitZone: { type: "random", source: EVERYWHERE } as Phaser.Types.GameObjects.Particles.EmitZoneData,
          speedX: hard ? -260 : -150,
          speedY: hard ? 980 : 820,
          rotate: hard ? 15 : 10,
          lifespan: 560,
          frequency: 8,
          quantity: hard ? 30 : 18,
          alpha: { start: 0.8, end: 0.3 },
          tint: [0xdcebff, 0xb9d2f5],
        })
        .setDepth(DEPTH.fall);
    } else if (weather === "snow") {
      this.falling = this.scene.add
        .particles(0, 0, FLAKE, {
          emitZone: { type: "random", source: EVERYWHERE } as Phaser.Types.GameObjects.Particles.EmitZoneData,
          speedX: { min: -30, max: 14 },
          speedY: { min: 34, max: 80 },
          lifespan: SNOW_LIFE,
          frequency: 22,
          quantity: 4,
          scale: { min: 0.8, max: 2.2 },
          alpha: { start: 1, end: 0.6 },
          // Not pure white: they have to show against snow already on the ground.
          tint: [0xffffff, 0xc9d8f2, 0xaec3e8],
        })
        .setDepth(DEPTH.fall);
    }

    this.lightning?.remove();
    this.lightning = null;
    if (weather === "storm") {
      const strike = (): void => {
        // Two quick flashes, then the thunder a moment behind them.
        this.scene.tweens.add({ targets: this.flash, fillAlpha: { from: 0.55, to: 0 }, duration: 160, repeat: 1, repeatDelay: 90 });
        this.scene.time.delayedCall(500 + Math.random() * 900, () => this.onThunder?.());
        this.lightning = this.scene.time.delayedCall(9000 + Math.random() * 26000, strike);
      };
      this.lightning = this.scene.time.delayedCall(3000 + Math.random() * 8000, strike);
    }
  }

  /** Clouds darken with the night: `tint` is what to multiply them by (white by day). */
  dim(tint: number): void {
    this.night = tint;
    this.shadeClouds();
  }
  private night = 0xffffff;

  private shadeClouds(): void {
    if (!this.weather) return;
    const sky = SKY[this.weather].tint;
    const part = (shift: number): number => Math.round((((sky >> shift) & 255) * ((this.night >> shift) & 255)) / 255);
    const tint = (part(16) << 16) | (part(8) << 8) | part(0);
    for (const cloud of this.clouds) cloud.body.setTint(tint);
  }

  private cloud(x: number, there: boolean): Cloud {
    const y = Math.random() * (WORLD.height + 100) - 50;
    const scale = 1.5 + Math.random() * 1.6;
    // The shadow falls on the ground below and to one side; the cloud itself is high above everything.
    const shadow = this.scene.add.image(x + 70, y + 150, CLOUD).setScale(scale).setTint(0x101828).setAlpha(0).setDepth(DEPTH.shadow);
    const body = this.scene.add.image(x, y, CLOUD).setScale(scale).setAlpha(0).setDepth(DEPTH.cloud);
    const made: Cloud = { body, shadow, speed: 7 + Math.random() * 9, leaving: false };
    this.scene.tweens.add({ targets: body, alpha: 0.5, duration: there ? 0 : 5000 });
    this.scene.tweens.add({ targets: shadow, alpha: 0.2, duration: there ? 0 : 5000 });
    return made;
  }

  private dismiss(cloud: Cloud): void {
    cloud.leaving = true;
    this.scene.tweens.add({
      targets: [cloud.body, cloud.shadow],
      alpha: 0,
      duration: 6000,
      onComplete: () => {
        cloud.body.destroy();
        cloud.shadow.destroy();
        this.clouds = this.clouds.filter((one) => one !== cloud);
      },
    });
  }

  private drift(delta: number): void {
    for (const cloud of this.clouds) {
      const step = (cloud.speed * delta) / 1000;
      cloud.body.x += step;
      cloud.shadow.x += step;
      // Off the east side: come round again from the west, somewhere else up or down the map.
      if (cloud.body.x > WORLD.width + 420) {
        const y = Math.random() * (WORLD.height + 100) - 50;
        cloud.body.setPosition(-420, y);
        cloud.shadow.setPosition(-350, y + 150);
      }
    }
  }
}
