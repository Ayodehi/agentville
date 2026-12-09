import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// max-width: 559px next to min-width: 560px leaves a gap at 559.5px (browser zoom, some foldables)
// where neither layout applies. Range syntax has no gap.
test("the width breakpoints use range syntax, so no fractional width falls between layouts", () => {
  for (const file of ["../web/index.html", "../web/feed.html", "../web/src/villagePage.ts"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(text, /max-width:\s*(559|1099)px/, file);
  }
});
