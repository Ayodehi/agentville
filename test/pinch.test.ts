import assert from "node:assert/strict";
import { test } from "node:test";
import { pinchStep } from "../web/src/village/pinch.ts";

test("spreading two fingers to twice the distance doubles the zoom, about the point between them", () => {
  const step = pinchStep({ ax: 100, ay: 200, bx: 200, by: 200 }, { ax: 50, ay: 200, bx: 250, by: 200 }, 1.5);
  assert.equal(step.zoom, 3);
  assert.equal(step.focusX, 150);
  assert.equal(step.focusY, 200);
  assert.equal(step.panX, 0);
  assert.equal(step.panY, 0);
});

test("pinching in zooms out", () => {
  const step = pinchStep({ ax: 0, ay: 0, bx: 0, by: 400 }, { ax: 0, ay: 100, bx: 0, by: 300 }, 2);
  assert.equal(step.zoom, 1);
});

test("moving two fingers together pans without zooming", () => {
  const step = pinchStep({ ax: 10, ay: 10, bx: 110, by: 10 }, { ax: 40, ay: -20, bx: 140, by: -20 }, 1.2);
  assert.equal(step.zoom, 1.2);
  assert.equal(step.panX, 30);
  assert.equal(step.panY, -30);
});

test("fingers on the same spot do not make the zoom jump", () => {
  assert.equal(pinchStep({ ax: 5, ay: 5, bx: 5, by: 5 }, { ax: 5, ay: 5, bx: 300, by: 5 }, 1).zoom, 1);
  assert.equal(pinchStep({ ax: 5, ay: 5, bx: 300, by: 5 }, { ax: 5, ay: 5, bx: 5, by: 5 }, 1).zoom, 1);
});
