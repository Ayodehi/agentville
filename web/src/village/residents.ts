// The residents: one character in the village per live agent, walking to
// wherever its work is and showing what it is doing.

import { isWatching } from "../../../shared/background.ts";
import * as Phaser from "phaser";
import { CELL_H, COLS, DIRECTIONS, standingFrame, type CharacterInfo, type Direction } from "../../../shared/characters.ts";
import type { Agent, AgentStatus, HubMessage } from "../../../shared/events.ts";
import { decide, undecided, wantedPlace, type Decision, type Place } from "./behaviour.ts";
import { Bubble } from "./bubble.ts";
import { SpotBook, workplace } from "./destinations.ts";
import { Emote } from "./emote.ts";
import { plainText } from "./markdown.ts";
import { Mover } from "./mover.ts";
import { findPath, type Point } from "./pathfind.ts";
import { flashPortal, lightPortal } from "./portal.ts";
import { pickCharacter, residentRole, teleports } from "./roster.ts";
import { labelOf } from "../../../shared/names.ts";
import { firstFree, helperSpot } from "./spots.ts";
import { LOREKEEPER_POST, MAYOR_POST, MESSENGER_POST, TINKER_POST, PLAZA, STROLL_SPOTS, VILLAGE_GATE, type BuildingId } from "./villageData.ts";
import { newStroll, stepStroll, type Stroll } from "./wander.ts";
import { FAR_PORTAL_MS, NEAR_PORTAL_MS, warpAt, worthWarping } from "./warp.ts";
import type { WalkGrid } from "./walkGrid.ts";

/** World height of a character, in map pixels. Main agents stand taller than their helpers. */
const HERO_HEIGHT = 66;
const HELPER_HEIGHT = 50;
const FOOT_MARGIN = 6; // empty rows under the feet in each sheet cell
const SPARK = "resident-spark";
/** New sessions walk in from under the stone arch at the west end of the main road. */
/** How long something said aloud stays in the speech bubble. */
const SAID_MS = 8000;
const ARCH: Point = { x: 118, y: PLAZA.y + 6 };
const WALK_FPS = 8;
const JOG_FPS = 13;
const SPRINT_FPS = 20;
const DUST = "resident-dust";
/** A sprinter kicks up a puff of dust this often. */
const DUST_EVERY_MS = 55;

const GEM: Record<AgentStatus, number> = {
  working: 0xffc94d,
  idle: 0x7fd0ff,
  waiting: 0xff6b5e,
  done: 0x9aa0a6,
};
/** Its turn is over but work it left running will start it again. */
const GEM_WATCHING = 0xc4a6ff;
const gemOf = (agent: Agent): number => (isWatching(agent, Date.now()) ? GEM_WATCHING : GEM[agent.status]);

export const characterTexture = (id: string): string => `character-${id}`;
const walkAnim = (id: string, direction: Direction): string => `walk-${id}-${direction}`;

interface Resident {
  agent: Agent;
  character: CharacterInfo | null;
  /** Place in its parent's party, for a helper. */
  slot: number;
  mover: Mover;
  decision: Decision;
  /** The building of its latest tool, kept after the call ends so quick work is still shown. */
  recent: BuildingId | null;
  body: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Sprite | Phaser.GameObjects.Ellipse;
  banner: Phaser.GameObjects.Text;
  gem: Phaser.GameObjects.Arc;
  bubble: Bubble;
  emote: Emote;
  /** Ring at the feet: gold when selected, pulsing red when waiting on the user. */
  ring: Phaser.GameObjects.Ellipse;
  /** Something it said aloud, shown in its bubble until this time. */
  said: { text: string; until: number } | null;
  /** Its idle wandering, once it has headed for the tavern with nothing to do. */
  stroll: Stroll | null;
  /** For a permanent resident: what it is currently standing for (its post, a building, a visit). */
  errand?: string;
  errandHeld?: { building: BuildingId; until: number };
  /** A trip by portal in progress, and anywhere it has been told to go meanwhile. */
  warp?: { to: Point; facing: Direction | null; startedAt: number; farOpen: boolean; jumped: boolean; after?: () => void };
  /** When it last kicked up dust. */
  dustAt?: number;
  /** The sprite's size when it is all there. */
  fullScale: number;
  /** A finished helper that has walked back to its parent and gone; kept until the hub lets go of it. */
  gone: boolean;
}

function bannerText(agent: Agent): string {
  const text = labelOf(agent);
  return text.length > 18 ? `${text.slice(0, 17)}…` : text;
}

export class Residents {
  private residents = new Map<string, Resident>();
  private spots = new SpotBook();
  /** The resident under the pointer: its name and speech bubble are shown. */
  private hovered: string | null = null;
  private selected: string | null = null;
  /** Ids of residents with a message waiting to be read. */
  private mailWaiting = new Set<string>();
  /** Dust at the heels of anyone sprinting. */
  private dust: Phaser.GameObjects.Particles.ParticleEmitter;
  /** Set by the page: told when something worth a sound happens, and where. */
  onEvent?: (kind: "arrive" | "summon" | "report" | "finish" | "error" | "warp" | "emerge" | "honour", at: Point) => void;

  constructor(
    private scene: Phaser.Scene,
    private characters: CharacterInfo[],
    private grid: WalkGrid,
  ) {
    if (!scene.textures.exists(SPARK)) {
      const g = scene.make.graphics({}, false);
      g.fillStyle(0xffffff).fillRect(0, 0, 3, 3);
      g.generateTexture(SPARK, 3, 3);
      g.destroy();
    }
    if (!scene.textures.exists(DUST)) {
      const g = scene.make.graphics({}, false);
      g.fillStyle(0xffffff).fillRect(1, 0, 3, 5).fillRect(0, 1, 5, 3);
      g.generateTexture(DUST, 5, 5);
      g.destroy();
    }
    this.dust = scene.add
      .particles(0, 0, DUST, { lifespan: { min: 380, max: 620 }, speedY: { min: -30, max: -10 }, speedX: { min: -16, max: 16 }, scale: { start: 1.3, end: 3.2 }, alpha: { start: 0.8, end: 0 }, tint: [0xf4ecd6, 0xe8dcc0, 0xffffff], emitting: false })
      .setDepth(9.5);
    scene.input.on(Phaser.Input.Events.POINTER_MOVE, (pointer: Phaser.Input.Pointer) => {
      const at = scene.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const nearest = this.pick(at.x, at.y);
      if (nearest === this.hovered) return;
      const previous = this.hovered ? this.residents.get(this.hovered) : undefined;
      this.hovered = nearest;
      if (previous) this.refresh(previous);
      const current = nearest ? this.residents.get(nearest) : undefined;
      if (current) this.refresh(current);
    });
  }

  apply(message: HubMessage): void {
    switch (message.type) {
      case "snapshot": {
        const live = new Set(message.agents.map((agent) => agent.id));
        for (const id of [...this.residents.keys()]) if (!live.has(id)) this.remove(id, false);
        // Parents first, so helpers have someone to stand beside.
        const ordered = [...message.agents].sort((a, b) => Number(a.kind === "subagent") - Number(b.kind === "subagent") || a.startedAt - b.startedAt);
        for (const agent of ordered) this.upsert(agent, false);
        break;
      }
      case "agent-upsert":
        this.upsert(message.agent, true);
        break;
      case "agent-remove":
        this.remove(message.id, true);
        break;
      case "feed-item": {
        const resident = this.residents.get(message.item.agentId);
        if (message.item.kind === "error") resident?.emote.flash("error");
        if (message.item.kind === "finish") resident?.emote.flash("finished");
        if (resident && message.item.kind === "said") {
          resident.said = { text: plainText(message.item.text).replace(/\s+/g, " "), until: Date.now() + SAID_MS };
          this.refresh(resident);
          this.scene.time.delayedCall(SAID_MS + 50, () => resident.body.active && this.refresh(resident));
        }
        if (resident && message.item.kind === "honour") {
          // Held a little longer than other signs, and shown after the tick of the turn that earned it.
          this.scene.time.delayedCall(700, () => resident.body.active && resident.emote.flash("honour", 4200));
          this.onEvent?.("honour", resident.mover);
        }
        if (resident && message.item.kind === "error") this.onEvent?.("error", resident.mover);
        if (resident && message.item.kind === "finish" && resident.agent.kind === "main") this.onEvent?.("finish", resident.mover);
        break;
      }
      default:
        break;
    }
  }

  /** Which residents have a message waiting: they carry a letter sign until it is read. */
  setMailWaiting(ids: Set<string>): void {
    const changed = [...ids, ...this.mailWaiting].filter((id) => ids.has(id) !== this.mailWaiting.has(id));
    this.mailWaiting = ids;
    for (const id of changed) {
      const resident = this.residents.get(id);
      if (resident) this.refresh(resident);
    }
  }

  /** A wisp of light carries a message to a resident, from another resident or (with null) from the wellspring. */
  courier(from: string | null, to: string): void {
    const target = this.residents.get(to);
    const sender = from ? this.residents.get(from) : undefined;
    if (!target || target.gone || (from && !sender)) return;
    const start = sender ? { x: sender.mover.x, y: sender.mover.y - 40 } : { x: PLAZA.x, y: PLAZA.y - 40 };
    const wisp = this.scene.add.ellipse(start.x, start.y, 9, 9, 0xfff3c4, 1).setDepth(5000).setBlendMode(Phaser.BlendModes.ADD);
    const trail = this.scene.add
      .particles(0, 0, SPARK, { follow: wisp, lifespan: 520, speed: { min: 4, max: 22 }, scale: { start: 1.4, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [0xffd76a, 0xfff3c4, 0xbfe9ff], frequency: 22, blendMode: "ADD" })
      .setDepth(4999);
    const distance = Math.hypot(target.mover.x - start.x, target.mover.y - start.y);
    const flight = { t: 0 };
    this.scene.tweens.add({
      targets: flight,
      t: 1,
      duration: Phaser.Math.Clamp(distance * 2.2, 700, 2200),
      ease: "Sine.easeInOut",
      // Aim at where they are now, not where they were when it set off; rise and fall on the way.
      onUpdate: () => {
        const end = { x: target.mover.x, y: target.mover.y - 40 };
        wisp.setPosition(start.x + (end.x - start.x) * flight.t, start.y + (end.y - start.y) * flight.t - Math.sin(flight.t * Math.PI) * Math.min(90, distance * 0.25));
      },
      onComplete: () => {
        this.burst(wisp.x, wisp.y, 5000, [0xffd76a, 0xfff3c4, 0xffffff]);
        wisp.destroy();
        trail.stop();
        this.scene.time.delayedCall(600, () => trail.destroy());
      },
    });
  }

  /** The resident at a point in the world, if one is close enough to be meant. */
  pick(x: number, y: number): string | null {
    let nearest: string | null = null;
    let best = 34;
    for (const [id, r] of this.residents) {
      const distance = Math.hypot(x - r.body.x, y - (r.body.y - 24));
      if (!r.gone && distance < best) [best, nearest] = [distance, id];
    }
    return nearest;
  }

  select(id: string | null): void {
    const previous = this.selected ? this.residents.get(this.selected) : undefined;
    this.selected = id;
    if (previous) this.refresh(previous);
    const current = id ? this.residents.get(id) : undefined;
    if (current) this.refresh(current);
  }

  /** Where a resident is standing, or null if it is not in the village (any more). */
  positionOf(id: string): Point | null {
    const resident = this.residents.get(id);
    return resident && !resident.gone ? { x: resident.mover.x, y: resident.mover.y } : null;
  }

  characterOf(id: string): CharacterInfo | null {
    return this.residents.get(id)?.character ?? null;
  }

  /** Called every frame: decide where everyone should be, and move them a step. */
  update(deltaMs: number): void {
    const now = Date.now();
    const labelScale = 1 / this.scene.cameras.main.zoom;
    for (const resident of this.residents.values()) {
      if (resident.gone) continue;
      const { mover, agent } = resident;
      const place = agent.kind === "resident" ? this.attend(resident) : decide(resident.decision, wantedPlace(agent, now, resident.recent), now, mover.moving || !!resident.warp);
      if (place) {
        resident.stroll = null;
        this.sendTo(resident, place);
      } else if (resident.decision.committed === "party") this.keepUp(resident);
      else this.wander(resident, now);

      // Names and speech stay the same size on screen however far the camera is zoomed out.
      if (resident.banner.scaleX !== labelScale) {
        resident.banner.setScale(labelScale);
        resident.gem.setScale(labelScale);
        resident.bubble.container.setScale(labelScale).setY(resident.banner.y - resident.banner.displayHeight - 4 * labelScale);
        this.refresh(resident);
      }

      this.stepWarp(resident, now);
      const arrived = mover.update(deltaMs / 1000);
      if (mover.sprinting && now - (resident.dustAt ?? 0) >= DUST_EVERY_MS) {
        resident.dustAt = now;
        this.dust.emitParticleAt(mover.x + (Math.random() - 0.5) * 8, mover.y - 2, 1);
      }
      resident.body.setPosition(mover.x, mover.y).setDepth(10 + mover.y / 1000 + (this.hovered === agent.id ? 1 : 0));
      this.animate(resident);
      // A finished helper reports back to whoever summoned it, then is gone
      // (after a moment, so its tick is seen).
      const reported = agent.status === "done" && agent.kind !== "main" && !mover.moving && resident.decision.committed === "party";
      if (reported && (arrived || now - agent.lastEventAt > 1500)) this.vanish(resident);
    }
  }

  /**
   * A permanent resident keeps its post, goes beside a villager it is dealing
   * with, and to the library or tower when it reads or searches. It moves
   * itself, so this never returns a place for the usual rules to act on.
   */
  private attend(resident: Resident): null {
    const { agent, mover } = resident;
    const now = Date.now();
    if (residentRole(agent) === "messenger") {
      // He keeps his post on the road, and runs to the village gate and back whenever he is carrying something out.
      const out = agent.status === "working";
      const key = out ? "gate" : "post";
      if (resident.errand !== key) {
        resident.errand = key;
        mover.follow(findPath(this.grid, mover, out ? VILLAGE_GATE : MESSENGER_POST), out ? "left" : "down");
        mover.hurry(); // a messenger never walks
      }
      return null;
    }
    const visited = agent.visiting ? this.residents.get(agent.visiting) : undefined;
    const visiting = !!visited && !visited.gone;
    // A lookup is often over before it could walk there, so an errand to a building is seen through and held a moment.
    const working = workplace(agent);
    if (working) resident.errandHeld = { building: working, until: now + 9000 };
    const hold = resident.errandHeld;
    // Still on its way there: it will stand a few seconds once it arrives.
    if (hold && resident.errand === hold.building && (mover.moving || resident.warp)) hold.until = Math.max(hold.until, now + 3000);
    if (hold && now >= hold.until) resident.errandHeld = undefined;
    const held = resident.errandHeld?.building ?? null;
    const building = visiting ? null : held;
    const key = visiting ? `visit:${visited!.agent.id}` : (building ?? "post");
    const spot = visiting ? helperSpot(visited!.mover.target, 1) : building ? this.spots.claim(agent.id, building) : residentRole(agent) === "tinker" ? TINKER_POST : residentRole(agent) === "lorekeeper" ? LOREKEEPER_POST : MAYOR_POST;
    const moved = Math.hypot(spot.x - mover.target.x, spot.y - mover.target.y) > 24;
    if (resident.errand !== key || (visiting && moved)) {
      resident.errand = key;
      if (!building) this.spots.release(agent.id);
      // It hurries to an errand and ambles home.
      this.travel(resident, spot, building ? "up" : "down", key === "post", !!building);
    }
    return null;
  }

  /**
   * Set off for a spot. Those who can, go by portal when the spot is at a
   * building they are going to work in and it is far enough to be worth it;
   * everyone else, and every other trip, is on foot.
   */
  private travel(resident: Resident, spot: Point, facing: Direction | null, amble: boolean, toWork: boolean): void {
    const { mover, agent, character } = resident;
    if (resident.warp) {
      // Mid-portal: finish this trip, then go on from wherever it comes out.
      resident.warp.after = () => this.travel(resident, spot, facing, amble, toWork);
      return;
    }
    if (toWork && teleports(agent, character) && worthWarping(mover, spot)) {
      mover.jump(mover); // stop where it stands
      resident.warp = { to: spot, facing, startedAt: Date.now(), farOpen: false, jumped: false };
      lightPortal(this.scene, mover.x, mover.y, this.heightOf(resident), NEAR_PORTAL_MS);
      this.onEvent?.("warp", mover);
      return;
    }
    mover.follow(findPath(this.grid, mover, spot), facing, amble);
  }

  private heightOf(resident: Resident): number {
    return resident.agent.kind !== "subagent" ? HERO_HEIGHT : HELPER_HEIGHT;
  }

  /** Carry a trip by portal forward: sink into the near flame, rise from the far one. */
  private stepWarp(resident: Resident, now: number): void {
    const warp = resident.warp;
    if (!warp) return;
    const moment = warpAt(now - warp.startedAt);
    if (moment.farOpen && !warp.farOpen) {
      warp.farOpen = true;
      lightPortal(this.scene, warp.to.x, warp.to.y, this.heightOf(resident), FAR_PORTAL_MS);
    }
    if (moment.jumped && !warp.jumped) {
      warp.jumped = true;
      flashPortal(this.scene, resident.mover.x, resident.mover.y, this.heightOf(resident));
      resident.mover.jump(warp.to, warp.facing);
      flashPortal(this.scene, warp.to.x, warp.to.y, this.heightOf(resident));
      this.onEvent?.("emerge", warp.to);
    }
    // Sinking, it narrows and pales to blue; rising, the reverse.
    const { sprite, fullScale } = resident;
    const shown = moment.done ? 1 : moment.presence;
    sprite.setScale(fullScale * (0.4 + 0.6 * shown), fullScale * shown).setAlpha(shown);
    if (sprite instanceof Phaser.GameObjects.Sprite) {
      if (shown < 1) sprite.setTint(0x9fdcff);
      else this.shade(resident);
    }
    if (!moment.done) return;
    resident.warp = undefined;
    warp.after?.();
  }

  /** What villagers are tinted after dark: a share of the night's blue, so they dim with the village but stay easy to see. */
  private nightTint = 0xffffff;

  /** Dim the villagers for the hour. Their names and bubbles are left as they are. */
  setNightTint(tint: number): void {
    this.nightTint = tint;
    for (const resident of this.residents.values()) if (!resident.warp) this.shade(resident);
  }

  private shade(resident: Resident): void {
    if (!(resident.sprite instanceof Phaser.GameObjects.Sprite)) return;
    if (this.nightTint === 0xffffff) resident.sprite.clearTint();
    else resident.sprite.setTint(this.nightTint);
  }

  /** What the village has built so far: the stroll spots there are open. */
  built = new Set<string>();

  /** An idle main session at the tavern takes strolls round the village and comes back. */
  private wander(resident: Resident, now: number): void {
    const { agent, mover } = resident;
    // Paused, not forgotten, while it thinks or waits on the user: it carries on from where it stands.
    if (agent.kind !== "main" || agent.status !== "idle" || resident.decision.committed !== "tavern" || isWatching(agent, now)) return;
    resident.stroll ??= newStroll();
    const taken = new Set<number>();
    for (const other of this.residents.values()) {
      if (other !== resident && !other.gone && other.stroll?.spot != null) taken.add(other.stroll.spot);
    }
    // A spot at something not yet built is as good as taken.
    STROLL_SPOTS.forEach((spot, index) => spot.work && !this.built.has(spot.work) && taken.add(index));
    const next = stepStroll(resident.stroll, now, mover.moving, STROLL_SPOTS.length, taken);
    if (next === null) return;
    if (next === "home") return mover.follow(findPath(this.grid, mover, this.spots.claim(agent.id, "tavern")), "up", true);
    const spot = STROLL_SPOTS[next]!;
    mover.follow(findPath(this.grid, mover, spot), spot.facing, true);
  }

  private parentOf(resident: Resident): Resident | undefined {
    const parent = resident.agent.parentId ? this.residents.get(resident.agent.parentId) : undefined;
    return parent && !parent.gone ? parent : undefined;
  }

  /** Where a place is for this resident: a spot at a building, or beside its parent. */
  private spotFor(resident: Resident, place: Place): Point {
    if (place !== "party") return this.spots.claim(resident.agent.id, place);
    this.spots.release(resident.agent.id);
    const parent = this.parentOf(resident);
    return parent ? helperSpot(parent.mover.target, resident.slot) : this.spots.claim(resident.agent.id, "tavern");
  }

  private sendTo(resident: Resident, place: Place): void {
    const spot = this.spotFor(resident, place);
    // Face the building's door on arrival; in a party, face the viewer.
    this.travel(resident, spot, place === "party" ? "down" : "up", false, place !== "party" && place !== "tavern");
  }

  /** A helper in its parent's party follows when the parent moves on. */
  private keepUp(resident: Resident): void {
    const parent = this.parentOf(resident);
    if (!parent) return;
    const spot = helperSpot(parent.mover.target, resident.slot);
    const target = resident.mover.target;
    if (Math.hypot(spot.x - target.x, spot.y - target.y) > 24) {
      resident.mover.follow(findPath(this.grid, resident.mover, spot), "down");
    }
  }

  private animate(resident: Resident): void {
    const { sprite, character, mover } = resident;
    if (!(sprite instanceof Phaser.GameObjects.Sprite) || !character) return;
    if (!mover.moving) {
      if (sprite.anims.isPlaying) sprite.stop();
      sprite.setFrame(standingFrame(mover.direction));
      return;
    }
    this.ensureAnims(character.id);
    sprite.play(walkAnim(character.id, mover.direction), true);
    sprite.anims.msPerFrame = 1000 / (mover.sprinting ? SPRINT_FPS : mover.jogging ? JOG_FPS : WALK_FPS);
  }

  /** Walk cycle per direction: stride, stand, other stride, stand. Made the first time a character is used. */
  private ensureAnims(id: string): void {
    const texture = characterTexture(id);
    DIRECTIONS.forEach((direction, row) => {
      if (this.scene.anims.exists(walkAnim(id, direction))) return;
      const first = row * COLS;
      this.scene.anims.create({
        key: walkAnim(id, direction),
        frames: this.scene.anims.generateFrameNumbers(texture, { frames: [first, first + 1, first + 2, first + 1] }),
        frameRate: WALK_FPS,
        repeat: -1,
      });
    });
  }

  private upsert(agent: Agent, announce: boolean): void {
    const existing = this.residents.get(agent.id);
    if (existing) {
      existing.agent = agent;
      this.noteWork(existing);
      this.refresh(existing);
      return;
    }
    const inUse = new Set<string>();
    for (const r of this.residents.values()) if (r.character && !r.gone) inUse.add(r.character.id);
    const character = pickCharacter(agent, this.characters, inUse);
    const hero = agent.kind !== "subagent";
    const height = hero ? HERO_HEIGHT : HELPER_HEIGHT;
    const parent = agent.parentId ? this.residents.get(agent.parentId) : undefined;
    const slot = parent ? firstFree([...this.residents.values()].filter((r) => r.agent.parentId === agent.parentId && !r.gone).map((r) => r.slot)) : 0;

    const shadow = this.scene.add.ellipse(0, -1, height * 0.5, height * 0.16, 0x14121f, 0.35);
    const ring = this.scene.add.ellipse(0, -1, height * 0.74, height * 0.3).setStrokeStyle(2.5, 0xffd76a).setVisible(false);
    this.scene.tweens.add({ targets: ring, scaleX: 1.18, scaleY: 1.18, duration: 620, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    let sprite: Resident["sprite"];
    if (character && this.scene.textures.exists(characterTexture(character.id))) {
      const scale = height / (CELL_H - FOOT_MARGIN);
      sprite = this.scene.add
        .sprite(0, FOOT_MARGIN * scale, characterTexture(character.id), standingFrame("down"))
        .setOrigin(0.5, 1)
        .setScale(scale);
    } else {
      // No art for this agent yet: a plain marker so it is still counted and visible.
      sprite = this.scene.add.ellipse(0, -height * 0.35, height * 0.4, height * 0.7, hero ? 0xd9b45a : 0x8fb3c9).setStrokeStyle(2, 0x14121f);
    }
    const banner = this.scene.add
      .text(0, -height - 6, bannerText(agent), {
        fontFamily: "ui-monospace, Menlo, monospace",
        fontSize: hero ? "13px" : "11px",
        fontStyle: hero ? "bold" : "normal",
        color: hero ? "#fff6dc" : "#d6dde6",
        // A dark plate behind the name, so it reads over grass, roofs and roads alike.
        backgroundColor: "rgba(16, 14, 34, 0.82)",
        padding: { left: 16, right: 6, top: 2, bottom: 2 },
      })
      .setOrigin(0.5, 1)
      .setResolution(3);
    const gem = this.scene.add.circle(0, -height - 2, hero ? 3.5 : 3, gemOf(agent)).setStrokeStyle(1, 0x14121f);
    const bubble = new Bubble(this.scene, -height - 20);
    const emote = new Emote(this.scene, height * 0.34, -height * 0.78);

    const resident: Resident = {
      agent,
      character,
      slot,
      mover: new Mover({ x: 0, y: 0 }),
      decision: undecided(),
      recent: null,
      body: this.scene.add.container(0, 0, [ring, shadow, sprite, banner, gem, emote.text, bubble.container]),
      sprite,
      banner,
      gem,
      bubble,
      emote,
      ring,
      said: null,
      stroll: null,
      fullScale: sprite.scaleX,
      gone: false,
    };
    this.residents.set(agent.id, resident);
    this.shade(resident);
    this.noteWork(resident);

    // Where it starts: a helper beside its parent; a session seen starting walks in
    // through the arch; one that was already running is put where its work is.
    const now = Date.now();
    let start: Point;
    if (parent && !parent.gone) {
      start = helperSpot(parent.mover, slot);
      resident.decision.committed = "party";
    } else if (agent.kind === "resident") {
      start = residentRole(agent) === "messenger" ? MESSENGER_POST : residentRole(agent) === "tinker" ? TINKER_POST : residentRole(agent) === "lorekeeper" ? LOREKEEPER_POST : MAYOR_POST;
      resident.errand = "post";
      resident.mover.direction = "down";
    } else if (announce) {
      start = ARCH;
    } else {
      const place = wantedPlace(agent, now) ?? "tavern";
      resident.decision.committed = place;
      start = this.spotFor(resident, place);
      resident.mover.direction = place === "party" ? "down" : "up";
    }
    resident.mover.x = start.x;
    resident.mover.y = start.y;
    resident.body.setPosition(start.x, start.y);
    if (announce && !parent && agent.kind !== "resident") this.sendTo(resident, (resident.decision.committed = wantedPlace(agent, now) ?? "tavern"));

    this.refresh(resident);
    if (announce && agent.kind !== "resident") {
      this.arrive(resident);
      this.onEvent?.(parent ? "summon" : "arrive", resident.mover);
    }
  }

  private noteWork(resident: Resident): void {
    const building = workplace(resident.agent);
    if (building) resident.recent = building;
    if (resident.agent.status === "idle") resident.recent = null; // the turn is over
  }

  private refresh(resident: Resident): void {
    const { agent } = resident;
    const hero = agent.kind !== "subagent";
    const hovered = this.hovered === agent.id || this.selected === agent.id;
    const waiting = agent.status === "waiting";
    resident.ring.setVisible(waiting || this.selected === agent.id).setStrokeStyle(2.5, waiting ? 0xff6b5e : 0xffd76a);
    resident.banner.setText(bannerText(agent));
    resident.gem.setFillStyle(gemOf(agent));
    // Main agents always show their name; helpers show theirs under the pointer.
    const named = hero || hovered;
    resident.banner.setVisible(named);
    // The status gem sits inside the left end of the name plate.
    if (named) resident.gem.setPosition(-resident.banner.displayWidth / 2 + 9 * resident.banner.scaleX, resident.banner.y - resident.banner.displayHeight / 2);
    else resident.gem.setPosition(0, resident.banner.y * 0.86);
    resident.body.setAlpha(agent.status === "done" ? 0.6 : 1);

    // What it is doing: main agents say so while a tool runs; helpers when pointed at.
    // Something it chose to say aloud is shown to everyone for a while.
    const said = resident.said && resident.said.until > Date.now() ? resident.said.text : null;
    const doing = agent.currentAction?.text ?? null;
    resident.bubble.say(said ?? (doing && (hero || hovered) ? doing : null));
    resident.emote.set(
      agent.status === "waiting" ? "waiting" : this.mailWaiting.has(agent.id) ? "mail" : agent.status === "working" && !agent.currentAction ? "thinking" : isWatching(agent, Date.now()) ? "watching" : null,
    );
  }

  /** Light wells up from the ground and the resident rises out of it. */
  private arrive(resident: Resident): void {
    const { body } = resident;
    const ring = this.scene.add.ellipse(body.x, body.y, 16, 7, 0x9fe0ff, 0.9).setDepth(body.depth - 0.001);
    ring.setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: ring, scaleX: 4.2, scaleY: 4.2, alpha: 0, duration: 900, ease: "Cubic.easeOut", onComplete: () => ring.destroy() });
    this.burst(body.x, body.y - 10, body.depth, [0xbfe9ff, 0x7fd0ff, 0xffffff]);
    body.setScale(0.2, 0);
    this.scene.tweens.add({ targets: body, scaleX: 1, scaleY: 1, duration: 520, ease: "Back.easeOut" });
  }

  private burst(x: number, y: number, depth: number, tint: number[]): void {
    const emitter = this.scene.add
      .particles(x, y, SPARK, {
        speed: { min: 30, max: 90 },
        angle: { min: 200, max: 340 },
        gravityY: 60,
        lifespan: 700,
        alpha: { start: 1, end: 0 },
        tint,
        blendMode: Phaser.BlendModes.ADD,
        emitting: false,
      })
      .setDepth(depth + 0.001);
    emitter.explode(16);
    this.scene.time.delayedCall(900, () => emitter.destroy());
  }

  /** Leave in a puff. The record stays until the hub removes the agent. */
  private vanish(resident: Resident): void {
    if (resident.gone) return;
    resident.gone = true;
    if (resident.agent.kind !== "main") this.onEvent?.("report", resident.mover);
    this.spots.release(resident.agent.id);
    const { body } = resident;
    this.burst(body.x, body.y - 16, body.depth, [0xffffff, 0xd8d4cc, 0xf2e9d0]);
    this.scene.tweens.add({
      targets: body,
      alpha: 0,
      scaleX: 0.3,
      scaleY: 1.25,
      y: body.y - 14,
      duration: 420,
      ease: "Cubic.easeIn",
      onComplete: () => body.setVisible(false),
    });
  }

  private remove(id: string, announce: boolean): void {
    const resident = this.residents.get(id);
    if (!resident) return;
    this.residents.delete(id);
    this.spots.release(id);
    if (this.hovered === id) this.hovered = null;
    if (!announce || resident.gone) {
      resident.body.destroy();
      return;
    }
    this.vanish(resident);
    this.scene.time.delayedCall(500, () => resident.body.destroy());
  }
}
