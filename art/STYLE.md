# Agentville art guide

Every image for the village is generated from the same style paragraph, so the
map and the characters look like they belong together. Paste it, unchanged, at
the end of every image prompt.

## Style paragraph

> Top-down 16-bit era fantasy RPG pixel art, three-quarter overhead view with
> buildings shown from the front and above. Medieval high-fantasy village:
> timber-framed houses, stone footings, shingled roofs, cobblestones, dirt
> roads. Crisp hand-placed pixels with a limited, warm, saturated palette, soft
> dithered shading, dark outlines one pixel wide, light coming from the upper
> left. No text, no labels, no user interface, no borders, no people unless the
> prompt asks for them. Original designs only, not based on any existing game.

## The map

One image, 3:2. The map in use was made with GPT Image 2.6 on Higgsfield in
two steps:

1. Draft at 1k from `art/map-prompt.txt`, with `art/layout-reference.png` as
   the reference image so buildings and roads land where the code expects.
2. Final at 4k from `art/map-final-prompt.txt`, with the chosen draft as the
   reference image, then scaled to 3072 x 2048 (twice the world size).

What makes the village ours: a crystal wellspring in the plaza (the hub),
glowing rune channels down every road (events travel along them), a summoning
circle outside the guild hall (where subagents appear), a tavern built around
an oak, and a stone arch on the west road (where new sessions arrive).

Working method:

1. Ask for several low-resolution drafts first; they are cheap.
2. Pick one, then render it at full resolution.
3. Save it as `web/public/village/map.png` and set `MAP_IMAGE` in
   `web/src/village/villageData.ts` to `"/village/map.png"`.
4. Open the village, press `G`, and check the green walkable area sits on the
   painted roads and each white dot sits at a door. Adjust building positions
   in `villageData.ts` where the painting drifted from the reference.

Smoke, the wellspring's glow and birds are animated by the code, so the
painting should leave chimneys without smoke. Chimney positions are listed in
`PAINTED_CHIMNEYS` in `villageData.ts`.

## Characters

Every character is one image: a 3 x 4 grid of poses on a transparent
background (rows: walking down, left, right, up; columns: stride, standing,
other stride). Made with GPT Image 2.6 on Higgsfield at 3:4, 1k, high quality.

- Prompt: `art/character-sheet-prompt.txt`, with `CHARACTER` replaced by the
  description from `art/roster.json`.
- `art/characters/reference.png` (the knight's sheet) is passed as a reference
  image so every sheet keeps the same grid, size and style.
- `npm run characters -- generate [id] [--force]` makes raw sheets in
  `art/characters/raw`; `npm run characters -- slice` cuts them into the
  fixed sheets in `web/public/village/characters` and rebuilds
  `art/characters/contact.png`.
- Check each new sheet: occasionally one comes back on a solid background
  instead of a transparent one; re-roll it with `--force`.

Characters are assigned to agents by hashing the agent's ID, so the same
agent always looks the same. Pools: hero (main sessions), scout (Explore),
scholar (Plan and guide agents), construct (workflow agents), journeyman
(everything else).
