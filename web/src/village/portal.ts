// A portal of blue flame on the ground: a dark pool ringed with light, with
// flames licking up from its rim. It opens, burns for a while and closes by
// itself. Drawn in code, in hard pixels to sit with the painted village.

import * as Phaser from "phaser";

const FLAME = "portal-flame";
// Mostly deep blues, so overlapping flames stay blue rather than burning out to white.
const BLUES = [0x1f4fe0, 0x2a6bff, 0x2a6bff, 0x4fb7ff, 0x8fe3ff];
const OPEN_MS = 380;
const CLOSE_MS = 420;

/** A brief pillar of light where someone goes into, or comes out of, a portal. */
export function flashPortal(scene: Phaser.Scene, x: number, y: number, width: number): void {
  const pillar = scene.add
    .rectangle(x, y, width * 0.5, width * 1.9, 0xbfeeff, 0.85)
    .setOrigin(0.5, 1)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(10 + y / 1000 + 0.0006);
  scene.tweens.add({ targets: pillar, scaleX: 0.08, scaleY: 1.5, alpha: 0, duration: 300, ease: "Quad.easeOut", onComplete: () => pillar.destroy() });
}

/** Light a portal at a character's feet. `width` is the character's height, roughly. */
export function lightPortal(scene: Phaser.Scene, x: number, y: number, width: number, burnMs: number): void {
  if (!scene.textures.exists(FLAME)) {
    const g = scene.make.graphics({}, false);
    // A tongue of flame: narrow at the tip, wide at the foot.
    g.fillStyle(0xffffff).fillRect(2, 0, 2, 3).fillRect(1, 3, 4, 3).fillRect(0, 6, 6, 3).fillRect(1, 9, 4, 1);
    g.generateTexture(FLAME, 6, 10);
    g.destroy();
  }
  const w = width * 0.95;
  const h = w * 0.36;
  // Just under the character standing on it, just over one standing behind.
  const depth = 10 + y / 1000;
  const pool = scene.add.ellipse(0, 0, w, h, 0x0a1440, 0.9).setStrokeStyle(2.5, 0x8fe3ff, 1);
  const glow = scene.add.ellipse(0, 0, w * 1.5, h * 1.7, 0x4fb7ff, 0.28).setBlendMode(Phaser.BlendModes.ADD);
  const swirl = scene.add.ellipse(0, 0, w * 0.55, h * 0.55, 0x4fb7ff, 0.55).setBlendMode(Phaser.BlendModes.ADD);
  const ground = scene.add.container(x, y - 1, [glow, pool, swirl]).setDepth(depth - 0.0005).setScale(0);
  scene.tweens.add({ targets: swirl, scaleX: 0.5, scaleY: 0.5, alpha: 0.2, duration: 300, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  scene.tweens.add({ targets: ground, scaleX: 1, scaleY: 1, duration: OPEN_MS, ease: "Back.easeOut" });

  const rim = new Phaser.Geom.Ellipse(0, 0, w, h);
  // Flames rise from the rim; those at the front pass in front of the character.
  const flames = (front: boolean): Phaser.GameObjects.Particles.ParticleEmitter =>
    scene.add
      .particles(x, y - 1, FLAME, {
        emitZone: { type: "random", source: { getRandomPoint: (point: Phaser.Types.Math.Vector2Like) => {
          const angle = (front ? 0 : Math.PI) + Math.random() * Math.PI;
          point.x = (Math.cos(angle) * rim.width) / 2;
          point.y = (Math.sin(angle) * rim.height) / 2;
          return point;
        } } },
        speedY: { min: -150, max: -55 },
        speedX: { min: -8, max: 8 },
        lifespan: { min: 380, max: 760 },
        scaleX: { start: 1.5, end: 0.3 },
        scaleY: { start: 2.4, end: 0.5 },
        alpha: { start: 0.7, end: 0 },
        tint: BLUES,
        frequency: 22,
        quantity: 1,
        blendMode: Phaser.BlendModes.ADD,
      })
      .setDepth(depth + (front ? 0.0005 : -0.0004));
  const emitters = [flames(false), flames(true)];

  scene.time.delayedCall(Math.max(OPEN_MS, burnMs - CLOSE_MS), () => {
    for (const emitter of emitters) emitter.stop();
    scene.tweens.add({ targets: ground, scaleX: 0, scaleY: 0, duration: CLOSE_MS, ease: "Back.easeIn", onComplete: () => ground.destroy() });
    scene.time.delayedCall(CLOSE_MS + 700, () => emitters.forEach((emitter) => emitter.destroy()));
  });
}
