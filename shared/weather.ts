// The village's weather. The hub looks nothing up, so it is made up: worked
// out from the date and hour alone, which means every screen showing the same
// season shows the same sky, and it can be said in advance what tomorrow
// afternoon will be like.

import type { Season } from "./season.ts";

export type Weather = "clear" | "cloudy" | "rain" | "storm" | "snow";

export const WEATHERS: Weather[] = ["clear", "cloudy", "rain", "storm", "snow"];
export const isWeather = (value: string): value is Weather => (WEATHERS as string[]).includes(value);

/** The weather holds for this long, then may change. */
export const SPELL_HOURS = 3;

/** How likely each kind is in each season, as shares of 100. Fair weather most of the time, so rain is an event. */
const ODDS: Record<Season, Array<[Weather, number]>> = {
  spring: [["clear", 46], ["cloudy", 24], ["rain", 25], ["storm", 5]],
  summer: [["clear", 62], ["cloudy", 20], ["rain", 10], ["storm", 8]],
  autumn: [["clear", 38], ["cloudy", 30], ["rain", 27], ["storm", 5]],
  winter: [["clear", 40], ["cloudy", 28], ["snow", 32]],
};

/** A well-mixed number from 0 to 99 for a spell of hours. */
function roll(spell: number): number {
  let x = (spell ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) % 100;
}

export function weatherAt(date: Date, season: Season): Weather {
  // Counted in hours of universal time, so the spell is the same one wherever the village is watched.
  const hours = Math.floor(date.getTime() / 3_600_000);
  let left = roll(Math.floor(hours / SPELL_HOURS));
  for (const [weather, share] of ODDS[season]) {
    if (left < share) return weather;
    left -= share;
  }
  return "clear";
}
