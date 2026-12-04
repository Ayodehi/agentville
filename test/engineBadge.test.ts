import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { engineBadge, modelLabel } from "../shared/engines.ts";

test("Claude Code goes unmarked; other engines get a badge", () => {
  assert.equal(engineBadge({}), null);
  assert.equal(engineBadge({ engine: "claude" }), null);
  assert.equal(engineBadge({ engine: "codex" }), "Codex");
  assert.equal(engineBadge({ engine: "opencode" }), "OpenCode");
  assert.equal(engineBadge({ engine: "something-new" }), "something-new");
});

test("model names are shown short", () => {
  assert.equal(modelLabel("claude-opus-5-5"), "opus-5-5");
  assert.equal(modelLabel("opencode-go/glm-5.3"), "glm-5.3");
  assert.equal(modelLabel("glm-5.3"), "glm-5.3");
  assert.equal(modelLabel("gpt-6.1-sol"), "gpt-6.1-sol");
  assert.equal(modelLabel(null), null);
  assert.equal(modelLabel(""), null);
});

test("the party list and the status window use the badge", () => {
  const panels = readFileSync(fileURLToPath(new URL("../web/src/village/panels.ts", import.meta.url)), "utf8");
  assert.match(panels, /el\("span", "engine-badge", badge\)/);
  assert.match(panels, /fact\("Engine", engineBadge\(agent\)\)/);
  const page = readFileSync(fileURLToPath(new URL("../web/index.html", import.meta.url)), "utf8");
  assert.match(page, /\.engine-badge \{/);
});
