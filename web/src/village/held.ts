// A season, weather or time of day the user has asked the village to hold,
// from the Village tab in Settings. It is how this browser draws the village,
// so it is kept here, like the sound settings, and held until cleared. An
// address such as `?season=winter` still comes first, for a single look.

import { isLook, type Look } from "../../../shared/season.ts";
import { isWeather, type Weather } from "../../../shared/weather.ts";

export const HELD_TIMES = ["day", "dusk", "night"] as const;
export type HeldTime = (typeof HELD_TIMES)[number];

export interface Held {
  season?: Look;
  weather?: Weather;
  time?: HeldTime;
}

const STORE = "agentville.held";

/** Only what is understood is kept: anything else in the store is ignored. */
export function parseHeld(raw: unknown): Held {
  const kept = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const held: Held = {};
  if (typeof kept.season === "string" && isLook(kept.season)) held.season = kept.season;
  if (typeof kept.weather === "string" && isWeather(kept.weather)) held.weather = kept.weather;
  if (typeof kept.time === "string" && (HELD_TIMES as readonly string[]).includes(kept.time)) held.time = kept.time as HeldTime;
  return held;
}

export function loadHeld(): Held {
  try {
    return parseHeld(JSON.parse(localStorage.getItem(STORE) ?? "{}"));
  } catch {
    return {};
  }
}

export function saveHeld(held: Held): void {
  try {
    if (Object.keys(held).length === 0) localStorage.removeItem(STORE);
    else localStorage.setItem(STORE, JSON.stringify(held));
  } catch {
    // private browsing: it holds until the page is closed
  }
}
