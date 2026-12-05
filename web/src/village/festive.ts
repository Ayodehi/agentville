// The festive map's lanterns, lit: each one painted on the map gets a soft
// glow over it that brightens and dims in its own time. Where they are is
// worked out from the painting by `npm run lights`.

import * as Phaser from "phaser";
import lights from "./festiveLights.json";
import { NIGHT_DEPTH } from "./night.ts";

const GLOW = "festive-glow";
/** Above the night's shade, so they shine after dark. */
const DEPTH = NIGHT_DEPTH.lights;

export function addFestiveLights(scene: Phaser.Scene): void {
  // A soft round light: bright in the middle, fading to nothing.
  const size = 48;
  const canvas = scene.textures.createCanvas(GLOW, size, size)!;
  const fade = canvas.context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.25, "rgba(255,255,255,0.55)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  canvas.context.fillStyle = fade;
  canvas.context.fillRect(0, 0, size, size);
  canvas.refresh();

  for (const light of lights as Array<{ x: number; y: number; c: number }>) {
    const glow = scene.add.image(light.x, light.y, GLOW).setTint(light.c).setBlendMode(Phaser.BlendModes.ADD).setDepth(DEPTH).setScale(0.5).setAlpha(0.4);
    // Each breathes slowly in its own time, never going dark, so the strings shimmer rather than flash.
    scene.tweens.add({
      targets: glow,
      alpha: { from: 0.45, to: 0.95 },
      scale: { from: 0.52, to: 0.68 },
      duration: 2200 + Math.random() * 2600,
      delay: Math.random() * 4000,
      yoyo: true,
      repeat: -1,
      repeatDelay: Math.random() * 1200,
      ease: "Sine.easeInOut",
    });
  }
}
