import assert from "node:assert/strict";
import { test } from "node:test";
import { Gesture, isDoubleTap, pinchStep, tapSlop, type Release } from "../web/src/village/pinch.ts";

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

test("one jumpy step from a cheap panel never more than doubles or halves the zoom", () => {
  assert.equal(pinchStep({ ax: 0, ay: 0, bx: 10, by: 0 }, { ax: 0, ay: 0, bx: 500, by: 0 }, 1).zoom, 2);
  assert.equal(pinchStep({ ax: 0, ay: 0, bx: 500, by: 0 }, { ax: 0, ay: 0, bx: 10, by: 0 }, 1).zoom, 0.5);
});

test("a double tap is two taps close together in time and place", () => {
  const first = { at: 1000, x: 100, y: 100 };
  assert.equal(isDoubleTap(first, { at: 1300, x: 120, y: 110 }), true);
  assert.equal(isDoubleTap(first, { at: 1400, x: 100, y: 100 }), false);
  assert.equal(isDoubleTap(first, { at: 1100, x: 200, y: 100 }), false);
  assert.equal(isDoubleTap(null, { at: 1100, x: 100, y: 100 }), false);
});

/** A press and release at one spot, by a finger unless said otherwise. */
const release = (at: number, x: number, y: number, more: Partial<Release> = {}): Release => ({ touch: true, canceled: false, downX: x, downY: y, upX: x, upY: y, at, ...more });

test("lifting both fingers of a pinch in one event is never a tap, whatever Phaser says is still down", () => {
  const g = new Gesture();
  g.down(1);
  g.down(2);
  // Phaser marks both pointers up before dispatching, so both POINTER_UPs see nothing down.
  assert.equal(g.lift(release(500, 100, 100), false), "pinch");
  assert.equal(g.lift(release(500, 200, 100), false), "pinch");
});

test("a pinch with one finger held still, then lifted, is not a tap", () => {
  const g = new Gesture();
  g.down(1); // the anchored finger
  g.down(2); // the moving one
  assert.equal(g.lift(release(500, 200, 100), true), "pinch"); // moving finger up
  assert.equal(g.lift(release(700, 100, 100), true), "pinch"); // anchored finger up, moved under the slop
});

test("the next single finger after a pinch starts a fresh gesture that can tap", () => {
  const g = new Gesture();
  g.down(1);
  g.down(2);
  g.lift(release(500, 100, 100), true);
  g.lift(release(500, 200, 100), true);
  g.down(1);
  assert.equal(g.lift(release(900, 150, 150), false), "tap");
});

test("a plain tap is a tap", () => {
  const g = new Gesture();
  g.down(1);
  assert.equal(g.lift(release(500, 100, 100), false), "tap");
});

test("a touch the system took is no tap", () => {
  const g = new Gesture();
  g.down(1);
  assert.equal(g.lift(release(500, 100, 100, { canceled: true }), false), "nothing");
});

test("a finger may wobble further than a mouse and still tap", () => {
  const wobble = { downX: 100, downY: 100, upX: 105, upY: 105 }; // about 7px
  const g = new Gesture();
  g.down(1);
  assert.equal(g.lift(release(500, 100, 100, wobble), false), "tap");
  g.down(1);
  assert.equal(g.lift(release(900, 100, 100, { ...wobble, touch: false }), false), "nothing");
  assert.equal(g.lift(release(1300, 100, 100, { downX: 100, downY: 100, upX: 110, upY: 110 }), false), "nothing"); // about 14px, a drag
  assert.ok(tapSlop(true) > tapSlop(false));
});

test("two taps close together are a double tap, and the next tap starts over", () => {
  const g = new Gesture();
  g.down(1);
  assert.equal(g.lift(release(1000, 100, 100), false), "tap");
  g.down(1);
  assert.equal(g.lift(release(1200, 110, 105), false), "double-tap");
  g.down(1);
  assert.equal(g.lift(release(1400, 110, 105), false), "tap");
});

test("a mouse never double taps: a second click soon after is a plain click", () => {
  const g = new Gesture();
  g.down(1); // the scene reports a mouse press as one finger
  assert.equal(g.lift(release(1000, 100, 100, { touch: false }), false), "tap");
  g.down(1);
  assert.equal(g.lift(release(1100, 100, 100, { touch: false }), false), "tap");
});
