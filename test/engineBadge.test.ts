import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ADAPTERS } from "../hub/engines/registry.ts";
import { ENGINE_LABELS, engineBadge, modelLabel } from "../shared/engines.ts";

test("Claude Code goes unmarked; other engines get a badge", () => {
  assert.equal(engineBadge({}), null);
  assert.equal(engineBadge({ engine: "claude" }), null);
  assert.equal(engineBadge({ engine: "codex" }), "Codex");
  assert.equal(engineBadge({ engine: "something-new" }), "something-new");
});

test("model names are shown short", () => {
  assert.equal(modelLabel("claude-opus-5-5"), "opus-5-5");
  assert.equal(modelLabel("opencode-go/glm-5.3"), "glm-5.3");
  assert.equal(modelLabel("glm-5.3"), "glm-5.3");
  assert.equal(modelLabel("gpt-6.1-sol"), "gpt-6.1-sol");
  assert.equal(modelLabel("gpt-6/high"), "gpt-6/high");
  assert.equal(modelLabel("openai/gpt-6/xhigh"), "gpt-6/xhigh");
  assert.equal(modelLabel("high"), "high");
  assert.equal(modelLabel(null), null);
  assert.equal(modelLabel(""), null);
});

test("routed Claude models read the same as native ones", () => {
  assert.equal(modelLabel("anthropic/claude-opus-5-5"), "opus-5-5");
  assert.equal(modelLabel("openrouter/anthropic/claude-sonnet-5-5"), "sonnet-5-5");
  assert.equal(modelLabel("claude-foo/bar"), "bar");
  assert.equal(modelLabel("   "), null);
  assert.equal(modelLabel("provider/"), null);
});

test("the hub's adapters take their labels from the same list as the badge", () => {
  for (const adapter of ADAPTERS.values()) {
    assert.equal(typeof adapter.label, "string", adapter.name);
    assert.equal(adapter.label, (ENGINE_LABELS as Record<string, string>)[adapter.name], adapter.name);
  }
});

test("an engine named like an Object property is shown by its name, and a blank one gets no badge", () => {
  assert.equal(engineBadge({ engine: "constructor" }), "constructor");
  assert.equal(engineBadge({ engine: "__proto__" }), "__proto__");
  assert.equal(engineBadge({ engine: " " }), null);
});

test("a model that is not a string is no model", () => {
  for (const model of [12345, {}, [], true]) assert.equal(modelLabel(model), null);
  assert.equal(modelLabel("x/ y"), "y");
});

test("a provider path split by a newline, or a prefix followed by spaces, is still shortened", () => {
  assert.equal(modelLabel("openrouter/anthropic\n/claude-opus-5-5"), "opus-5-5");
  assert.equal(modelLabel("claude-   opus"), "opus");
  assert.equal(modelLabel("claude-"), null);
  assert.equal(modelLabel("provider/claude-"), null);
});

test("an engine that is not a string gets no badge and no error, and a padded name is read trimmed", () => {
  for (const engine of [123, {}, [], true, ""]) assert.equal(engineBadge({ engine } as never), null);
  assert.equal(engineBadge({ engine: " claude " }), null);
  assert.equal(engineBadge({ engine: " codex " }), "Codex");
});

test("the badge's width limit does not depend on its row, which is as wide as its content", () => {
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  const rule = /\.engine-badge \{([^}]*)\}/.exec(html)?.[1] ?? "";
  const width = Number(/max-width:\s*([\d.]+)rem/.exec(rule)?.[1]);
  assert.ok(width > 0 && width <= 5, `max-width ${width}rem`);
  assert.match(rule, /box-sizing:\s*border-box/);
});
