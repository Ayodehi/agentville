// Small signs above a character's head: thinking, waiting on you, finished, error.

import * as Phaser from "phaser";

export type EmoteKind = "thinking" | "waiting" | "watching" | "finished" | "error" | "mail" | "honour";

const LOOK: Record<EmoteKind, { text: string; color: string }> = {
  thinking: { text: "…", color: "#f2e9d0" },
  waiting: { text: "!", color: "#ff6b5e" },
  // Keeping watch over work left running: an hourglass, drifting slowly.
  watching: { text: "⧗", color: "#c4a6ff" },
  finished: { text: "✓", color: "#7ee08a" },
  error: { text: "✗", color: "#ff6b5e" },
  mail: { text: "✉", color: "#ffd76a" },
  // Something earned in the Chronicle.
  honour: { text: "★", color: "#ffd76a" },
};

export class Emote {
  readonly text: Phaser.GameObjects.Text;
  private steady: EmoteKind | null = null;
  private flashing = false;
  private motion?: Phaser.Tweens.Tween;

  constructor(
    private scene: Phaser.Scene,
    x: number,
    private y: number,
  ) {
    this.text = scene.add
      .text(x, y, "", {
        fontFamily: "ui-monospace, Menlo, monospace",
        fontSize: "15px",
        fontStyle: "bold",
        stroke: "#14121f",
        strokeThickness: 4,
      })
      .setOrigin(0.5, 1)
      .setResolution(3)
      .setVisible(false);
  }

  /** The sign that stays up for as long as the state lasts (or none). */
  set(kind: EmoteKind | null): void {
    if (kind === this.steady) return;
    this.steady = kind;
    if (!this.flashing) this.show(kind);
  }

  /** A sign shown briefly for something that just happened, then back to the steady one. */
  flash(kind: EmoteKind, ms = 2600): void {
    this.flashing = true;
    this.show(kind);
    this.scene.time.delayedCall(ms, () => {
      if (!this.text.active) return;
      this.flashing = false;
      this.show(this.steady);
    });
  }

  private show(kind: EmoteKind | null): void {
    this.motion?.stop();
    this.text.setY(this.y).setAlpha(1).setVisible(kind !== null);
    if (!kind) return;
    this.text.setText(LOOK[kind].text).setColor(LOOK[kind].color);
    this.motion =
      kind === "thinking"
        ? this.scene.tweens.add({ targets: this.text, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 })
        : kind === "watching"
          ? this.scene.tweens.add({ targets: this.text, y: this.y - 3, duration: 1300, yoyo: true, repeat: -1, ease: "Sine.easeInOut" })
          : this.scene.tweens.add({ targets: this.text, y: this.y - 5, duration: 320, yoyo: true, repeat: kind === "waiting" ? -1 : 2, ease: "Sine.easeOut" });
  }
}
