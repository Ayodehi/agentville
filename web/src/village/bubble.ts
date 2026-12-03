// A parchment speech bubble saying what an agent is doing.

import * as Phaser from "phaser";

const MAX_CHARS = 34;
const PAD_X = 6;
const PAD_Y = 3;

export class Bubble {
  readonly container: Phaser.GameObjects.Container;
  private frame: Phaser.GameObjects.Graphics;
  private label: Phaser.GameObjects.Text;
  private shown = "";

  /** `y` is where the bubble's tail points, relative to the character's feet. */
  constructor(scene: Phaser.Scene, y: number) {
    this.frame = scene.add.graphics();
    this.label = scene.add
      .text(0, 0, "", { fontFamily: "ui-monospace, Menlo, monospace", fontSize: "9px", color: "#2a2233" })
      .setOrigin(0.5, 1)
      .setResolution(3);
    this.container = scene.add.container(0, y, [this.frame, this.label]).setVisible(false);
  }

  /** Show `text`, or hide the bubble when it is null. */
  say(text: string | null): void {
    if (text === null) {
      this.container.setVisible(false);
      return;
    }
    this.container.setVisible(true);
    const short = text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text;
    if (short === this.shown) return;
    this.shown = short;
    this.label.setText(short).setY(-5 - PAD_Y);
    const w = this.label.width + PAD_X * 2;
    const h = this.label.height + PAD_Y * 2;
    this.frame
      .clear()
      .fillStyle(0x14121f, 1)
      .fillRoundedRect(-w / 2 - 1, -5 - h - 1, w + 2, h + 2, 5)
      .fillTriangle(-5, -5, 5, -5, 0, 1)
      .fillStyle(0xf2e9d0, 1)
      .fillRoundedRect(-w / 2, -5 - h, w, h, 4)
      .fillTriangle(-3.5, -5.5, 3.5, -5.5, 0, -1);
  }
}
