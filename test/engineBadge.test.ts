import assert from "node:assert/strict";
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

