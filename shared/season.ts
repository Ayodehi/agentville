// Which season the village is in, and so which painting of it is shown. By
// the calendar month, as most people speak of seasons: December to February
// is winter north of the equator. Through December the winter village is
// dressed for its festival.

export type Season = "spring" | "summer" | "autumn" | "winter";
/** A painting of the village: one for each season, and winter with its decorations up. */
export type Look = Season | "festive";

export const LOOKS: Look[] = ["spring", "summer", "autumn", "winter", "festive"];
export const isLook = (value: string): value is Look => (LOOKS as string[]).includes(value);

const NORTH: Season[] = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"];
const OPPOSITE: Record<Season, Season> = { winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" };

export function seasonOf(date: Date, southern = false): Season {
  const season = NORTH[date.getMonth()]!;
  return southern ? OPPOSITE[season] : season;
}

/** The painting for a date. The decorations go up only where December is winter. */
export function lookOf(date: Date, southern = false): Look {
  const season = seasonOf(date, southern);
  return season === "winter" && date.getMonth() === 11 ? "festive" : season;
}

export const seasonOfLook = (look: Look): Season => (look === "festive" ? "winter" : look);
