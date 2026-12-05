// Day and night over the village, by the clock on this computer. Nothing is
// looked up: the sun keeps made-up hours that suit each season, rising early
// and setting late in summer, and the other way about in winter.

import type { Season } from "./season.ts";

/** When the sun is half up and half down, in hours of the day. */
export const SUN: Record<Season, { rise: number; set: number }> = {
  spring: { rise: 6.5, set: 19.5 },
  summer: { rise: 5.5, set: 21 },
  autumn: { rise: 7, set: 18.5 },
  winter: { rise: 7.75, set: 16.75 },
};

/** How long dawn and dusk last, in hours. */
export const TWILIGHT = 1.5;

/** What the map is multiplied by at full night: a deep blue that leaves it readable. */
export const NIGHT_TINT = 0x56639f;
/** What it leans towards at dawn and dusk, when the dark is only beginning. */
export const TWILIGHT_TINT = 0xf2a273;

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** How dark it is, from 0 (day) to 1 (night), easing through dawn and dusk. */
export function darknessAt(date: Date, season: Season): number {
  const hour = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  const { rise, set } = SUN[season];
  return hour < 12 ? 1 - smooth((hour - (rise - TWILIGHT / 2)) / TWILIGHT) : smooth((hour - (set - TWILIGHT / 2)) / TWILIGHT);
}

export const TIMES = ["day", "dusk", "night", "dawn"] as const;
export type TimeOfDay = (typeof TIMES)[number];

/**
 * The darkness asked for by name or by the clock ("night", "dusk", "21:30"),
 * for looking at the village at another hour; null if it is neither.
 */
export function darknessAsked(asked: string, season: Season): number | null {
  if (asked === "day") return 0;
  if (asked === "night") return 1;
  if (asked === "dusk" || asked === "dawn") return 0.5;
  const clock = /^(\d{1,2}):(\d{2})$/.exec(asked);
  if (!clock || Number(clock[1]) > 23 || Number(clock[2]) > 59) return null;
  return darknessAt(new Date(2000, 0, 1, Number(clock[1]), Number(clock[2])), season);
}
