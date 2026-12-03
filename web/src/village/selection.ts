// Which resident is selected. No Phaser or page code here, so it can be tested.

/** The next (or previous) id in `order` after `current`, wrapping round; the first when nothing is selected. */
export function cycle(order: string[], current: string | null, step: 1 | -1 = 1): string | null {
  if (order.length === 0) return null;
  const at = current === null ? -1 : order.indexOf(current);
  if (at === -1) return step === 1 ? order[0]! : order[order.length - 1]!;
  return order[(at + step + order.length) % order.length]!;
}

/** The selection, dropped if that resident is no longer in the village. */
export function keepIfPresent(current: string | null, present: Iterable<string>): string | null {
  if (current === null) return null;
  for (const id of present) if (id === current) return current;
  return null;
}

/** 331173 -> "331k", 2341554 -> "2.3M". */
export function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

/** 75_000 -> "1m 15s", 3_700_000 -> "1h 1m". */
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
