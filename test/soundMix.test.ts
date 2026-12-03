import assert from "node:assert/strict";
import { test } from "node:test";
import { BELL_EVERY_MS, blipPitch, closeness, eventVolume, placeVolume, Throttle, WaitingBell } from "../web/src/village/soundMix.ts";

const forge = [{ x: 300, y: 740 }];
const wide = { x: 768, y: 512, zoom: 1, minZoom: 1 };

test("with the whole village in view every place is a quiet background", () => {
  assert.equal(closeness(wide), 0);
  const volume = placeVolume(wide, forge);
  assert.ok(volume > 0 && volume < 0.2);
  assert.equal(volume, placeVolume(wide, [{ x: 1400, y: 950 }]), "distance does not matter from up here");
});

test("zoomed in, a place is loud beside it and silent far away", () => {
  const near = { x: 310, y: 760, zoom: 2.5, minZoom: 1 };
  const far = { x: 1300, y: 300, zoom: 2.5, minZoom: 1 };
  assert.equal(closeness(near), 1);
  assert.ok(placeVolume(near, forge) > 0.9);
  assert.equal(placeVolume(far, forge), 0);
  const halfway = { ...near, zoom: 1.6 };
  assert.ok(placeVolume(halfway, forge) > placeVolume(wide, forge) && placeVolume(halfway, forge) < placeVolume(near, forge));
});

test("a place with two sources is heard from the nearer one", () => {
  const atPlaza = { x: 768, y: 560, zoom: 3, minZoom: 1 };
  assert.ok(placeVolume(atPlaza, [{ x: 1200, y: 300 }, { x: 768, y: 560 }]) > 0.95);
});

test("event sounds are quieter far away but never silent", () => {
  assert.equal(eventVolume(wide, null), 1);
  const beside = eventVolume({ ...wide, x: 300, y: 740 }, forge[0]!);
  const across = eventVolume({ ...wide, x: 1400, y: 200 }, forge[0]!);
  assert.ok(beside > 0.95);
  assert.ok(across >= 0.4 && across < beside);
});

test("a flurry of the same sound is thinned out", () => {
  const throttle = new Throttle();
  const played = Array.from({ length: 20 }, (_, i) => throttle.allow("summon", i * 50, 700)).filter(Boolean).length;
  assert.equal(played, 2, "20 events in a second make two sounds");
  assert.ok(throttle.allow("error", 10, 700), "other sounds are not held back");
});

test("the bell rings when someone starts waiting, then at intervals until answered", () => {
  const bell = new WaitingBell();
  assert.equal(bell.due(0, 0), false);
  assert.equal(bell.due(1, 1000), true);
  assert.equal(bell.due(1, 2000), false);
  assert.equal(bell.due(2, 3000), true, "a second agent waiting rings at once");
  assert.equal(bell.due(2, 3000 + BELL_EVERY_MS - 1), false);
  assert.equal(bell.due(2, 3000 + BELL_EVERY_MS), true);
  assert.equal(bell.due(1, 3000 + BELL_EVERY_MS + 500), false, "one being answered does not ring");
  assert.equal(bell.due(0, 60_000), false);
  assert.equal(bell.due(1, 61_000), true);
});

test("a character's talk blip is steady and in an audible range", () => {
  assert.equal(blipPitch(12345), blipPitch(12345));
  for (const hash of [0, 1, 7, -3, 2 ** 31]) assert.ok(blipPitch(hash) >= 330 && blipPitch(hash) <= 840);
  assert.notEqual(blipPitch(0), blipPitch(1));
});
