// Plays the village's sounds: music, ambience, places that get louder as the
// camera nears them, and one-off sounds for events. Nothing loads or plays
// until sound is switched on, which also satisfies the browser's rule that
// audio must start from a click or key press.

import { hashId } from "./roster.ts";
import { blipPitch, eventVolume, placeVolume, Throttle, WaitingBell, type View } from "./soundMix.ts";
import { BUILDINGS, PLAZA, POND } from "./villageData.ts";

export type Channel = "master" | "music" | "ambience" | "effects";
export type Settings = Record<Channel, number> & { on: boolean };
export type EffectId = "arrive" | "summon" | "report" | "finish" | "error" | "bell" | "select" | "send" | "letter" | "warp" | "emerge" | "honour" | "chirp" | "chime" | "splash" | "shipbell" | "clang" | "rustle" | "flutter" | "thunk" | "bubble" | "twinkle" | "thunder";

interface ManifestSound {
  id: string;
  kind: "loop" | "effect" | "music";
  seconds: number;
  place?: string;
  /** A loop heard only in some weather: "rain" or "wind". */
  weather?: string;
  /** A loop heard only by "day" or only by "night". */
  time?: string;
}

const SOUNDS = "/village/sounds";
const STORE = "agentville.sound";
const DEFAULTS: Settings = { on: false, master: 0.8, music: 0.45, ambience: 0.7, effects: 0.8 };
/** Loops overlap their own start by this long, so the join cannot be heard. */
const CROSSFADE_S = 0.7;
const MUSIC_GAP_MS = 25_000;
const MUSIC_FIRST_MS = 3_000;
/** The least time between two of the same effect. */
const EFFECT_GAP_MS: Record<EffectId, number> = { arrive: 1500, summon: 700, report: 700, finish: 2500, error: 2500, bell: 3000, select: 60, send: 400, letter: 400, warp: 300, emerge: 300, honour: 4000, chirp: 600, chime: 900, splash: 900, shipbell: 1500, clang: 900, rustle: 900, flutter: 900, thunk: 600, bubble: 900, twinkle: 900, thunder: 4000 };

/** Where each placed loop is heard from. The crystal hum comes from the tower and the wellspring. */
function sourcesOf(place: string): Array<{ x: number; y: number }> {
  if (place === "pond") return [POND];
  const building = BUILDINGS.find((candidate) => candidate.id === place);
  const sources = building ? [{ x: building.x, y: building.y - building.h / 2 }] : [];
  if (place === "tower") sources.push(PLAZA);
  return sources;
}

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<Settings>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export class Soundscape {
  readonly settings = loadSettings();
  private context?: AudioContext;
  private gains!: Record<Channel, GainNode>;
  private analyser?: AnalyserNode;
  private buffers = new Map<string, AudioBuffer>();
  private places: Array<{ gain: GainNode; sources: Array<{ x: number; y: number }> }> = [];
  private skies: Array<{ gain: GainNode; weather: string }> = [];
  private weather: string | null = null;
  private hours: Array<{ gain: GainNode; time: string }> = [];
  private darkness = 0;
  private music: string[] = [];
  private musicTimer?: number;
  private musicPlaying?: AudioBufferSourceNode;
  private nextTrack = 0;
  private throttle = new Throttle();
  private bell = new WaitingBell();
  private view: View | null = null;
  private loading?: Promise<void>;
  /** Told whenever sound is switched on or off, or a volume changes. */
  onChange?: () => void;

  /** Switch sound on or off. Must first be called from a click or key press. */
  async setOn(on: boolean): Promise<void> {
    this.settings.on = on;
    this.save();
    if (!on) {
      await this.context?.suspend();
      return;
    }
    if (!this.context) this.build();
    await this.context!.resume();
    await (this.loading ??= this.load());
  }

  setVolume(channel: Channel, value: number): void {
    this.settings[channel] = value;
    this.gains?.[channel].gain.setTargetAtTime(value, this.context!.currentTime, 0.05);
    this.save();
  }

  /** Call often with where the camera is: places fade up and down to match. */
  listen(view: View): void {
    this.view = view;
    if (!this.context || !this.settings.on) return;
    for (const place of this.places) {
      place.gain.gain.setTargetAtTime(placeVolume(view, place.sources), this.context.currentTime, 0.25);
    }
  }

  /** A one-off sound, quieter if it happened far from the camera. */
  play(id: EffectId, at: { x: number; y: number } | null = null): void {
    const buffer = this.buffers.get(id);
    if (!this.context || !this.settings.on || !buffer) return;
    if (!this.throttle.allow(id, performance.now(), EFFECT_GAP_MS[id])) return;
    const gain = this.context.createGain();
    gain.gain.value = this.view ? eventVolume(this.view, at) : 1;
    gain.connect(this.gains.effects);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start();
  }

  /** The weather over the village: rain is heard in rain and storms, wind in snow. */
  setWeather(weather: string | null): void {
    this.weather = weather;
    if (!this.context) return;
    const heard = weather === "rain" || weather === "storm" ? "rain" : weather === "snow" ? "wind" : null;
    for (const sky of this.skies) sky.gain.gain.setTargetAtTime(sky.weather === heard ? (weather === "storm" ? 1 : 0.7) : 0, this.context.currentTime, 2);
  }

  /** How dark it is, 0 to 1: the day's loops fade out as the night's fade in. */
  setNight(darkness: number): void {
    this.darkness = darkness;
    if (!this.context) return;
    for (const hour of this.hours) hour.gain.gain.setTargetAtTime(hour.time === "night" ? darkness : 1 - darkness, this.context.currentTime, 2);
  }

  /** Call often with how many agents are waiting on the user; rings the bell when due. */
  waiting(count: number): void {
    if (this.bell.due(count, performance.now())) this.play("bell");
  }

  /** One short beep of a character's "voice", for the dialogue box. */
  blip(characterId: string | null): void {
    if (!this.context || !this.settings.on) return;
    if (!this.throttle.allow("blip", performance.now(), 55)) return;
    const now = this.context.currentTime;
    const tone = this.context.createOscillator();
    tone.type = "triangle";
    tone.frequency.value = blipPitch(hashId(characterId ?? "resident"));
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    tone.connect(gain).connect(this.gains.effects);
    tone.start(now);
    tone.stop(now + 0.06);
  }

  /** How loud the output is right now (0 when silent). For checking that sound is being made. */
  level(): number {
    if (!this.analyser) return 0;
    const samples = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
  }

  /** What is loaded and playing, for checking. */
  report(): { state: string; loaded: string[]; places: number[]; music: boolean } {
    return {
      state: this.context?.state ?? "off",
      loaded: [...this.buffers.keys()],
      places: this.places.map((place) => Math.round(place.gain.gain.value * 100) / 100),
      music: this.musicPlaying !== undefined,
    };
  }

  private save(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.settings));
    } catch {
      // private browsing: settings just do not persist
    }
    this.onChange?.();
  }

  private build(): void {
    const context = (this.context = new AudioContext());
    const channel = (name: Channel): GainNode => {
      const gain = context.createGain();
      gain.gain.value = this.settings[name];
      return gain;
    };
    this.gains = { master: channel("master"), music: channel("music"), ambience: channel("ambience"), effects: channel("effects") };
    this.analyser = context.createAnalyser();
    this.gains.master.connect(this.analyser).connect(context.destination);
    for (const name of ["music", "ambience", "effects"] as const) this.gains[name].connect(this.gains.master);
  }

  private async load(): Promise<void> {
    const context = this.context!;
    let sounds: ManifestSound[] = [];
    try {
      sounds = ((await (await fetch(`${SOUNDS}/manifest.json`)).json()) as { sounds: ManifestSound[] }).sounds;
    } catch {
      return; // no sounds have been generated yet
    }
    await Promise.all(
      sounds.map(async (sound) => {
        try {
          const data = await (await fetch(`${SOUNDS}/${sound.id}.mp3`)).arrayBuffer();
          this.buffers.set(sound.id, await context.decodeAudioData(data));
        } catch {
          // a missing or damaged file: the village simply lacks that sound
        }
      }),
    );
    for (const sound of sounds) {
      const buffer = this.buffers.get(sound.id);
      if (!buffer) continue;
      if (sound.kind === "music") this.music.push(sound.id);
      if (sound.kind !== "loop") continue;
      const gain = context.createGain();
      gain.connect(this.gains.ambience);
      if (sound.place) {
        gain.gain.value = 0;
        this.places.push({ gain, sources: sourcesOf(sound.place) });
      }
      if (sound.weather) {
        gain.gain.value = 0;
        this.skies.push({ gain, weather: sound.weather });
      }
      if (sound.time) {
        gain.gain.value = 0;
        this.hours.push({ gain, time: sound.time });
      }
      this.loop(buffer, gain, context.currentTime + 0.1);
    }
    if (this.view) this.listen(this.view);
    this.setWeather(this.weather);
    this.setNight(this.darkness);
    if (this.music.length > 0) this.musicTimer = window.setTimeout(() => this.playMusic(), MUSIC_FIRST_MS);
  }

  /** Play a buffer end to end for ever, each pass fading in over the tail of the one before. */
  private loop(buffer: AudioBuffer, out: GainNode, at: number): void {
    const context = this.context!;
    const fade = Math.min(CROSSFADE_S, buffer.duration / 4);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(1, at + fade);
    envelope.gain.setValueAtTime(1, at + buffer.duration - fade);
    envelope.gain.linearRampToValueAtTime(0, at + buffer.duration);
    source.connect(envelope).connect(out);
    source.start(at);
    const next = at + buffer.duration - fade;
    // Line up the next pass a little before it is needed. A suspended context
    // stops its clock, so this waits with it.
    const arrange = (): void => {
      if (next - context.currentTime > 1.5) window.setTimeout(arrange, 500);
      else this.loop(buffer, out, next);
    };
    window.setTimeout(arrange, 500);
  }

  private playMusic(): void {
    const context = this.context!;
    if (context.state !== "running") {
      this.musicTimer = window.setTimeout(() => this.playMusic(), 2000);
      return;
    }
    const buffer = this.buffers.get(this.music[this.nextTrack++ % this.music.length]!)!;
    const source = (this.musicPlaying = context.createBufferSource());
    source.buffer = buffer;
    source.connect(this.gains.music);
    source.onended = () => {
      this.musicPlaying = undefined;
      this.musicTimer = window.setTimeout(() => this.playMusic(), MUSIC_GAP_MS);
    };
    source.start();
  }
}
