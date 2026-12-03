// The layout of a character sheet, shared by the slicer that writes them and
// the village that reads them.

export const CELL_W = 96;
export const CELL_H = 128;
export const COLS = 3;
export const ROWS = 4;

/** Row order on every sheet. Each row is: left foot forward, standing, right foot forward. */
export const DIRECTIONS = ["down", "left", "right", "up"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Frame index of the standing pose facing `direction`. */
export function standingFrame(direction: Direction): number {
  return DIRECTIONS.indexOf(direction) * COLS + 1;
}

/**
 * Pools group characters by the kind of agent they stand for:
 * hero (main sessions), scout (Explore), scholar (Plan and guide agents),
 * construct (workflow agents), journeyman (everything else).
 */
export interface CharacterInfo {
  id: string;
  name: string;
  pool: string;
}

export interface CharacterManifest {
  cell: { w: number; h: number };
  characters: CharacterInfo[];
}
