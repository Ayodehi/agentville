// The village itself: the map, building labels, ambient motion and the camera.

import * as Phaser from "phaser";
import { CELL_H, CELL_W, type CharacterManifest } from "../../../shared/characters.ts";
import { addAmbient } from "./ambient.ts";
import { DOUBLE_TAP_MS, Gesture, pinchStep, tapSlop, type Touches } from "./pinch.ts";
import { addFestiveLights } from "./festive.ts";
import { Sky } from "./weather.ts";
import { isLook, lookOf, seasonOfLook, type Look } from "../../../shared/season.ts";
import { darknessAsked, darknessAt } from "../../../shared/daylight.ts";
import { WORK_IDS, type WorkId } from "../../../shared/works.ts";
import { loadHeld, type Held } from "./held.ts";
import { glowTexture, Night } from "./night.ts";
import { isWeather, weatherAt, type Weather } from "../../../shared/weather.ts";
import { addEggs, type EggCue } from "./eggs.ts";
import type { EggId } from "../../../shared/eggs.ts";
import { createPlaceholderMap, MAP_TEXTURE } from "./placeholderMap.ts";
import { Residents, characterTexture } from "./residents.ts";
import { BUILDINGS, MAP_IMAGE, PLOTS, WORLD, doorOf } from "./villageData.ts";

/** How many stages each work has pictures for. */
const WORK_STAGES = 5;
import { buildWalkGrid, type WalkGrid } from "./walkGrid.ts";

const MAX_ZOOM = 4;
const CHARACTERS = "/village/characters";
const MANIFEST = "character-manifest";

/** Fired on the game's event emitter once the residents layer can take hub messages. */
export const RESIDENTS_READY = "residents-ready";
const KEY_PAN_SPEED = 520; // world pixels per second at zoom 1

export class VillageScene extends Phaser.Scene {
  walkGrid: WalkGrid = buildWalkGrid();
  residents?: Residents;
  /** Set by the page: called with the resident clicked, or null for empty ground. */
  onPick?: (id: string | null) => void;
  /** Which painting of the village is shown. */
  look: Look = "summer";
  /** The weather changed (and once at the start). */
  onWeather?: (weather: Weather) => void;
  /** Lightning struck: the thunder is due. */
  onThunder?: () => void;
  /** One of the hidden things was set off. */
  onEgg?: (id: EggId, cue: EggCue, at: { x: number; y: number }) => void;
  /** The resident the camera is keeping in view. */
  private following: string | null = null;
  private minZoom = 1;
  private gridOverlay?: Phaser.GameObjects.Graphics;
  private labels = new Map<string, Phaser.GameObjects.Text[]>();
  private labelScale = 0;
  private labelTop = 0;
  private allLabels = false;
  private hovered: string | null = null;
  /** Where two fingers were at the last step of a pinch; null when there is no pinch. */
  private pinching: Touches | null = null;
  /** True when a finger dropped out of the pinch: the next two-finger step starts afresh rather than from where they were. */
  private pinchStale = false;
  /** Whether a lift is a tap, a double tap, or the end of a pinch. */
  private gesture = new Gesture();
  /** A touch tap on empty ground waits out the double-tap window before it lets go of the selection. */
  private pendingPick: Phaser.Time.TimerEvent | null = null;
  /** The world point in the middle of the view at the last frame, kept through a change of window size. */
  private centre = { x: 0, y: 0 };
  private keys?: Record<"up" | "down" | "left" | "right" | "w" | "a" | "s" | "d", Phaser.Input.Keyboard.Key>;

  constructor() {
    super("village");
  }

  preload(): void {
    // The painting for the time of year, unless another is held in Settings. `?season=winter` (or spring, summer, autumn, festive) shows another once.
    const asked = new URLSearchParams(location.search).get("season") ?? "";
    this.held = loadHeld();
    this.look = isLook(asked) ? asked : (this.held.season ?? lookOf(new Date()));
    if (MAP_IMAGE) this.load.image(MAP_TEXTURE, `/village/map-${this.look}.webp`);
    if (MAP_IMAGE) this.load.image(glowTexture(this.look), `/village/glow-${this.look}.webp`);
    // What the village builds has a second set of pictures for when it is under snow.
    const snowy = seasonOfLook(this.look) === "winter" ? "-winter" : "";
    for (const id of WORK_IDS) for (let stage = 1; stage <= WORK_STAGES; stage++) this.load.image(`${id}-${stage}`, `/village/works/${id}-${stage}${snowy}.webp`);
    // The manifest lists the character sheets; queue each one as soon as it arrives.
    this.load.json(MANIFEST, `${CHARACTERS}/manifest.json`);
    this.load.once(`filecomplete-json-${MANIFEST}`, (_key: string, _type: string, manifest: CharacterManifest) => {
      for (const character of manifest.characters) {
        this.load.spritesheet(characterTexture(character.id), `${CHARACTERS}/${character.id}.png`, {
          frameWidth: CELL_W,
          frameHeight: CELL_H,
        });
      }
    });
  }

  create(): void {
    if (!MAP_IMAGE) createPlaceholderMap(this, this.walkGrid);
    // The painting is larger than the world, so it is smoothed when shrunk
    // rather than sampled pixel-by-pixel, which would make it shimmer.
    if (MAP_IMAGE) this.textures.get(MAP_TEXTURE).setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.add.image(0, 0, MAP_TEXTURE).setOrigin(0).setDisplaySize(WORLD.width, WORLD.height);

    addAmbient(this, MAP_IMAGE !== null);
    if (MAP_IMAGE && this.look === "festive") addFestiveLights(this);
    this.addSky();
    this.addNight();
    // `?garden=3` (or farm, keep) shows that work at that stage, for looking the stages over.
    const query = new URLSearchParams(location.search);
    const asked = Object.fromEntries(WORK_IDS.filter((id) => /^[0-9]$/.test(query.get(id) ?? "")).map((id) => [id, Number(query.get(id))]));
    this.setWorks(asked, true);
    this.addLabels();
    this.setUpCamera();

    const manifest = this.cache.json.get(MANIFEST) as CharacterManifest | undefined;
    const characters = manifest?.characters ?? [];
    // Sheets are drawn smaller than they are stored, so smooth them like the map.
    for (const character of characters) {
      const key = characterTexture(character.id);
      if (this.textures.exists(key)) this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);
    }
    this.residents = new Residents(this, characters, this.walkGrid);
    this.residents.built = this.built;
    this.residents.setNightTint(this.nightTint);
    const outlineEggs = addEggs(this, seasonOfLook(this.look), {
      taken: (x, y) => this.residents?.pick(x, y) != null,
      found: (id, cue, at) => this.onEgg?.(id, cue, at),
    });
    // With the walk grid (G), for checking the layout: where the hidden things are.
    this.input.keyboard?.on("keydown-G", outlineEggs);
    this.game.events.emit(RESIDENTS_READY);
  }

  /** What Settings holds the village at, if anything. */
  private held: Held = {};
  private lookAgain: Array<() => void> = [];

  /**
   * Hold the weather and time of day as Settings now asks, at once. The season
   * is a different painting, so it changes when the page is next loaded.
   */
  setHeld(held: Held): void {
    this.held = held;
    for (const look of this.lookAgain) look();
  }

  /** Whether the painting showing is not the one this choice would show, so the page must be loaded again. */
  needsReload(held: Held): boolean {
    const asked = new URLSearchParams(location.search).get("season") ?? "";
    return this.look !== (isLook(asked) ? asked : (held.season ?? lookOf(new Date())));
  }

  /** The weather, looked at again each minute, unless Settings holds one. `?weather=rain` (or clear, cloudy, storm, snow) shows one once. */
  private addSky(): void {
    const sky = (this.sky = new Sky(this, seasonOfLook(this.look)));
    sky.onThunder = () => this.onThunder?.();
    const asked = new URLSearchParams(location.search).get("weather") ?? "";
    let shown: Weather | null = null;
    const look = (): void => {
      const weather = isWeather(asked) ? asked : (this.held.weather ?? weatherAt(new Date(), seasonOfLook(this.look)));
      sky.set(weather);
      if (weather === shown) return;
      // Kept before anyone is told: the first look comes before the page is listening.
      shown = weather;
      this.onWeather?.(weather);
    };
    look();
    this.lookAgain.push(look);
    this.time.addEvent({ delay: 60_000, loop: true, callback: look });
    // Whoever listens for the weather may start after it was first set.
    this.weatherNow = () => shown;
  }

  /** Day and night by the clock, looked at again each minute, unless Settings holds a time. `?time=night` (or day, dusk, dawn, 21:30) shows one once. */
  private addNight(): void {
    const night = new Night(this, this.look, seasonOfLook(this.look));
    const asked = darknessAsked(new URLSearchParams(location.search).get("time") ?? "", seasonOfLook(this.look));
    const look = (): void => {
      const season = seasonOfLook(this.look);
      const darkness = asked ?? (this.held.time ? darknessAsked(this.held.time, season) : null) ?? darknessAt(new Date(), season);
      night.set(darkness);
      // What stands above the shade dims with it: clouds nearly as much, villagers about half.
      this.sky?.dim(Night.tint(darkness, 0.85));
      this.nightTint = Night.tint(darkness, 0.5);
      this.residents?.setNightTint(this.nightTint);
      if (darkness === this.darkness) return;
      this.darkness = darkness;
      this.onNight?.(darkness);
    };
    look();
    this.lookAgain.push(look);
    this.time.addEvent({ delay: 60_000, loop: true, callback: look });
    // The scene's clock stops while the tab is hidden: look at the sky and the hour again on coming back.
    const back = (): void => {
      for (const again of this.lookAgain) again();
    };
    this.game.events.on(Phaser.Core.Events.VISIBLE, back);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.game.events.off(Phaser.Core.Events.VISIBLE, back));
  }

  private sky?: Sky;
  private nightTint = 0xffffff;

  /** How dark it is now, 0 (day) to 1 (night). */
  darkness = 0;
  /** Told when it gets darker or lighter. */
  onNight?: (darkness: number) => void;

  /** The weather showing now. */
  weatherNow: () => Weather | null = () => null;

  /**
   * Building names. Over the placeholder they are always shown; over a painted
   * map they would cover the art, so they appear on hover, or all at once with L.
   */
  private addLabels(): void {
    for (const building of BUILDINGS) {
      const style = { fontFamily: "ui-monospace, Menlo, monospace", backgroundColor: "rgba(16, 14, 34, 0.82)", padding: { x: 7, y: 2 } };
      const name = this.add
        .text(building.x, building.y - building.h - 34, building.name, { ...style, fontSize: "15px", fontStyle: "bold", color: "#fff6dc" })
        .setOrigin(0.5, 1)
        .setResolution(3)
        .setDepth(40);
      const purpose = this.add
        .text(building.x, building.y - building.h - 34, building.purpose, { ...style, fontSize: "12px", color: "#e3c27a" })
        .setOrigin(0.5, 0)
        .setResolution(3)
        .setDepth(40);
      this.labels.set(building.id, [name, purpose]);
    }
    this.allLabels = MAP_IMAGE === null;
    this.showLabels();
    this.input.on(Phaser.Input.Events.POINTER_MOVE, (pointer: Phaser.Input.Pointer) => {
      // A finger only moves while it is down, dragging the map: names follow a tap instead (see setUpCamera).
      if (pointer.wasTouch) return;
      this.showLabelAt(pointer.x, pointer.y);
    });
    this.input.keyboard?.on("keydown-L", () => {
      this.allLabels = !this.allLabels;
      this.showLabels();
    });
  }

  /** Labels keep their size on screen at any zoom, and stay inside the top of the map. */
  private sizeLabels(): void {
    const camera = this.cameras.main;
    const scale = 1 / camera.zoom;
    const top = camera.worldView.y;
    if (scale === this.labelScale && top === this.labelTop) return;
    this.labelScale = scale;
    this.labelTop = top;
    for (const building of BUILDINGS) {
      const [name, purpose] = this.labels.get(building.id)!;
      // Never above the top of the view, unless the building itself has scrolled out of it.
      const y = Math.min(Math.max(building.y - building.h - 34, top + (name!.height + 6) * scale), building.y - 60);
      name!.setScale(scale).setY(y);
      purpose!.setScale(scale).setY(y);
    }
  }

  /** Show the name of the building at this point of the screen, if there is one. */
  private showLabelAt(screenX: number, screenY: number): void {
    const at = this.cameras.main.getWorldPoint(screenX, screenY);
    const over = BUILDINGS.find((b) => Math.abs(at.x - b.x) <= b.w / 2 + 10 && at.y <= b.y + 15 && at.y >= b.y - b.h - 40);
    const id = over?.id ?? null;
    if (id === this.hovered) return;
    this.hovered = id;
    this.showLabels();
  }

  /**
   * What the village has built so far: each work at its stage, over its plot.
   * Stages asked for in the address (`held`) are kept whatever the Chronicle says.
   */
  setWorks(stages: Partial<Record<WorkId, number>>, held = false): void {
    for (const id of WORK_IDS) {
      if (this.worksHeld.has(id) && !held) continue;
      if (held && stages[id] === undefined) continue;
      if (held) this.worksHeld.add(id);
      const stage = Math.max(0, Math.min(WORK_STAGES, stages[id] ?? 0));
      if (stage > 0) this.built.add(id);
      else this.built.delete(id);
      if (stage === (this.workStage.get(id) ?? 0)) continue;
      this.workStage.set(id, stage);
      this.works.get(id)?.destroy();
      this.works.delete(id);
      const key = `${id}-${stage}`;
      // The first stage's picture gives the scale, so it is needed too.
      if (stage === 0 || !this.textures.exists(key) || !this.textures.exists(`${id}-1`)) continue;
      this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);
      // Every stage is drawn to one scale and stands on the bottom of its stone border: taller ones rise above the plot.
      const first = this.textures.get(`${id}-1`).getSourceImage();
      const scale = PLOTS[id].width / first.width;
      this.works.set(id, this.add.image(PLOTS[id].x, PLOTS[id].top + first.height * scale, key).setOrigin(0.5, 1).setScale(scale).setDepth(1));
    }
    if (this.residents) this.residents.built = this.built;
  }
  private works = new Map<WorkId, Phaser.GameObjects.Image>();
  private workStage = new Map<WorkId, number>();
  private worksHeld = new Set<WorkId>();
  private built = new Set<string>();

  /** Show each building's level in the Chronicle as pips after what is done there. */
  setBuildingLevels(levels: Record<string, number>): void {
    for (const building of BUILDINGS) {
      const purpose = this.labels.get(building.id)?.[1];
      const level = levels[building.id] ?? 0;
      purpose?.setText(level > 0 ? `${building.purpose}  ${"◆".repeat(level)}` : building.purpose);
    }
  }

  private showLabels(): void {
    for (const [id, texts] of this.labels) {
      for (const text of texts) text.setVisible(this.allLabels || id === this.hovered);
    }
  }

  // --- Camera ---------------------------------------------------------------

  private setUpCamera(): void {
    const camera = this.cameras.main;
    camera.setBounds(0, 0, WORLD.width, WORLD.height);
    this.fitToScreen(true);
    // A new window size (a phone folded or unfolded, a panel beside the map) keeps the same spot in the middle of the view.
    this.scale.on(Phaser.Scale.Events.RESIZE, () => {
      const { x, y } = this.centre;
      this.fitToScreen(false);
      if (x > 0 || y > 0) camera.centerOn(x, y);
    });

    // A second finger makes the gesture a pinch until every finger is up; the first finger down alone starts a new one.
    this.input.on(Phaser.Input.Events.POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
      // A mouse is pointers[0], not one of the finger slots: a press with it always starts a fresh gesture.
      if (!pointer.wasTouch) return this.gesture.down(1);
      this.gesture.down([this.input.pointer1, this.input.pointer2].filter((p) => p?.isDown).length);
    });

    // A press and release without moving is a click on a resident (or on nothing).
    this.input.on(Phaser.Input.Events.POINTER_UP, (pointer: Phaser.Input.Pointer) => {
      const lift = this.gesture.lift(
        { touch: pointer.wasTouch, canceled: pointer.wasCanceled, downX: pointer.downX, downY: pointer.downY, upX: pointer.upX, upY: pointer.upY, at: pointer.upTime },
        this.pinching !== null,
      );
      // Lifting the fingers after a pinch is not a tap. Phaser can mark both fingers up before either
      // event is sent, so this is decided by the gesture as a whole, not by what is still down.
      if (lift === "pinch") {
        if (!this.input.pointer1.isDown && !this.input.pointer2?.isDown) this.pinching = null;
        this.pinchStale = true;
        return;
      }
      if (lift === "nothing") return;
      // Double tap: in on that spot, or back out to the whole village when already well in.
      if (lift === "double-tap") {
        this.cancelPendingPick();
        this.letGo();
        // Back out once well in; MAX_ZOOM caps how far in "well in" can be on a big screen.
        if (camera.zoom >= Math.min(this.minZoom * 2.5, MAX_ZOOM)) this.fitToScreen(true);
        else this.zoomAt(pointer.upX, pointer.upY, camera.zoom * 2);
        return;
      }
      const at = camera.getWorldPoint(pointer.upX, pointer.upY);
      const picked = this.residents?.pick(at.x, at.y) ?? null;
      // With no hover on a touch screen, tapping a building shows its name.
      if (pointer.wasTouch && picked === null) this.showLabelAt(pointer.upX, pointer.upY);
      // A tap may be the first of a double tap to zoom: wait it out before changing the selection
      // (picking another resident clears the reply), so a half-typed reply is not lost to a zoom.
      if (pointer.wasTouch) {
        this.pendingPick?.remove();
        this.pendingPick = this.time.delayedCall(DOUBLE_TAP_MS, () => {
          this.pendingPick = null;
          this.onPick?.(picked);
        });
        return;
      }
      this.cancelPendingPick();
      this.onPick?.(picked);
    });

    // Drag to pan. Taking the camera by hand stops it following anyone.
    this.input.on(Phaser.Input.Events.POINTER_MOVE, (pointer: Phaser.Input.Pointer) => {
      // Two fingers: pinch to zoom, and move them together to pan.
      const a = this.input.pointer1;
      const b = this.input.pointer2;
      if (a?.isDown && b?.isDown) {
        const now = { ax: a.x, ay: a.y, bx: b.x, by: b.y };
        if (this.pinching && !this.pinchStale) {
          const step = pinchStep(this.pinching, now, camera.zoom);
          this.zoomAt(step.focusX, step.focusY, step.zoom);
          camera.scrollX -= step.panX / camera.zoom;
          camera.scrollY -= step.panY / camera.zoom;
        }
        this.pinching = now;
        this.pinchStale = false;
        this.letGo();
        return;
      }
      if (this.pinching !== null) this.pinchStale = true;
      // The finger left on the glass after a pinch does not drag until it is lifted too.
      if (!pointer.isDown || this.pinching !== null) return;
      if (Math.hypot(pointer.x - pointer.downX, pointer.y - pointer.downY) > tapSlop(pointer.wasTouch)) this.letGo();
      camera.scrollX -= (pointer.x - pointer.prevPosition.x) / camera.zoom;
      camera.scrollY -= (pointer.y - pointer.prevPosition.y) / camera.zoom;
    });

    // Scroll to zoom, keeping the point under the cursor in place.
    this.input.on(
      Phaser.Input.Events.POINTER_WHEEL,
      (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
        this.zoomAt(pointer.x, pointer.y, camera.zoom * (dy > 0 ? 0.88 : 1.14));
      },
    );

    const keyboard = this.input.keyboard;
    if (keyboard) {
      this.keys = keyboard.addKeys({
        up: Phaser.Input.Keyboard.KeyCodes.UP,
        down: Phaser.Input.Keyboard.KeyCodes.DOWN,
        left: Phaser.Input.Keyboard.KeyCodes.LEFT,
        right: Phaser.Input.Keyboard.KeyCodes.RIGHT,
        w: Phaser.Input.Keyboard.KeyCodes.W,
        a: Phaser.Input.Keyboard.KeyCodes.A,
        s: Phaser.Input.Keyboard.KeyCodes.S,
        d: Phaser.Input.Keyboard.KeyCodes.D,
      }) as NonNullable<typeof this.keys>;
      keyboard.on("keydown-G", () => this.toggleWalkGrid());
      keyboard.on("keydown-ZERO", () => this.overview());
      keyboard.on("keydown-PLUS", () => this.zoomAt(camera.width / 2, camera.height / 2, camera.zoom * 1.2));
      keyboard.on("keydown-MINUS", () => this.zoomAt(camera.width / 2, camera.height / 2, camera.zoom / 1.2));
    }
  }

  /** The smallest zoom still fills the window, so nothing outside the map is ever shown. */
  private fitToScreen(reset: boolean): void {
    const camera = this.cameras.main;
    this.minZoom = Math.max(camera.width / WORLD.width, camera.height / WORLD.height);
    if (reset || camera.zoom < this.minZoom) camera.setZoom(this.minZoom);
    if (reset) camera.centerOn(WORLD.width / 2, WORLD.height / 2);
  }

  /** A choice made since a tap on the map wins over that tap's waiting pick or deselect. */
  cancelPendingPick(): void {
    this.pendingPick?.remove();
    this.pendingPick = null;
  }

  /** Stop following, and stop any zoom still easing in from follow(), so a zoom by hand is not overwritten. */
  private letGo(): void {
    this.following = null;
    this.tweens.killTweensOf(this.cameras.main);
  }

  private zoomAt(screenX: number, screenY: number, zoom: number): void {
    const camera = this.cameras.main;
    // A zoom set by hand wins over one still easing in.
    this.tweens.killTweensOf(camera);
    const next = Phaser.Math.Clamp(zoom, this.minZoom, MAX_ZOOM);
    // The camera zooms about its centre; solve for the scroll that keeps this world point fixed.
    const worldX = camera.scrollX + camera.width / 2 + (screenX - camera.width / 2) / camera.zoom;
    const worldY = camera.scrollY + camera.height / 2 + (screenY - camera.height / 2) / camera.zoom;
    camera.setZoom(next);
    camera.scrollX = worldX - camera.width / 2 - (screenX - camera.width / 2) / next;
    camera.scrollY = worldY - camera.height / 2 - (screenY - camera.height / 2) / next;
  }

  /** Green where agents can walk, with a marker at each door. For checking the layout. */
  private toggleWalkGrid(): void {
    if (this.gridOverlay) {
      this.gridOverlay.destroy();
      this.gridOverlay = undefined;
      return;
    }
    const { cols, rows, cell, cells } = this.walkGrid;
    const g = this.add.graphics().setDepth(50);
    g.fillStyle(0xc0392b, 0.28).fillRect(0, 0, WORLD.width, WORLD.height);
    g.fillStyle(0x2ecc71, 0.5);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (cells[row * cols + col] === 1) g.fillRect(col * cell, row * cell, cell - 1, cell - 1);
      }
    }
    g.fillStyle(0xffffff, 1).lineStyle(2, 0x14121f, 1);
    for (const building of BUILDINGS) {
      const door = doorOf(building);
      g.fillCircle(door.x, door.y, 6).strokeCircle(door.x, door.y, 6);
    }
    this.gridOverlay = g;
  }

  /** Where the camera is looking and how far in, for the sound of nearby places. */
  view(): { x: number; y: number; zoom: number; minZoom: number } {
    const camera = this.cameras.main;
    return { x: camera.midPoint.x, y: camera.midPoint.y, zoom: camera.zoom, minZoom: this.minZoom };
  }

  /** Zoom in (above 1) or out about the middle of the view, for the on-screen buttons. Like the + and - keys, it keeps following. */
  zoomBy(factor: number): void {
    const camera = this.cameras.main;
    this.zoomAt(camera.width / 2, camera.height / 2, camera.zoom * factor);
  }

  /** Stop following anyone and show the whole village, as the 0 key does. */
  overview(): void {
    this.letGo();
    this.fitToScreen(true);
  }

  /** Ease the camera over to a resident and keep it in view as it walks; null lets go. */
  follow(id: string | null): void {
    this.following = id;
    // Fully zoomed out the camera cannot move, so step in far enough to centre on them.
    const camera = this.cameras.main;
    const enough = this.minZoom * 1.45;
    this.tweens.killTweensOf(camera);
    if (id && camera.zoom < enough) this.tweens.add({ targets: camera, zoom: enough, duration: 450, ease: "Sine.easeOut" });
  }

  update(_time: number, delta: number): void {
    this.residents?.update(delta);
    this.sizeLabels();
    const camera = this.cameras.main;
    this.centre = { x: camera.midPoint.x, y: camera.midPoint.y };
    const target = this.following ? this.residents?.positionOf(this.following) : null;
    if (target) {
      const ease = 1 - Math.exp(-delta / 180);
      camera.scrollX += (target.x - camera.width / 2 - camera.scrollX) * ease;
      // Aim a little below them, so they stand clear of the dialogue box at the bottom.
      camera.scrollY += (target.y + 40 / camera.zoom - camera.height / 2 - camera.scrollY) * ease;
    }
    if (!this.keys) return;
    const step = (KEY_PAN_SPEED * delta) / 1000 / camera.zoom;
    if (this.keys.left.isDown || this.keys.right.isDown || this.keys.up.isDown || this.keys.down.isDown) this.following = null;
    if (this.keys.a.isDown || this.keys.d.isDown || this.keys.w.isDown || this.keys.s.isDown) this.following = null;
    if (this.keys.left.isDown || this.keys.a.isDown) camera.scrollX -= step;
    if (this.keys.right.isDown || this.keys.d.isDown) camera.scrollX += step;
    if (this.keys.up.isDown || this.keys.w.isDown) camera.scrollY -= step;
    if (this.keys.down.isDown || this.keys.s.isDown) camera.scrollY += step;
  }
}
