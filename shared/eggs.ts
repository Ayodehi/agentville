// The village's hidden things: small surprises set off by clicking on parts
// of the map. Only their ids live here, so the hub can keep count of which
// have been found without knowing what any of them does.

export const EGGS = ["birds", "wellspring", "pond", "ship", "blossom", "forge-fire", "tower-crystal", "mine", "targets", "telescope", "circle", "cauldron"] as const;

export type EggId = (typeof EGGS)[number];

export const isEgg = (id: string): id is EggId => (EGGS as readonly string[]).includes(id);
