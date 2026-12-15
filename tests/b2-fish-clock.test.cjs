const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fishClockStep, fishMaxStep } = require("../src/hive-view");

// GAME-038-B B2 fix: the fish run on their own clock (real time between frames, never the game speed), which stands
// still while paused and takes at most fishMaxStep per frame.
const run = (clock, frames, options) => { for (let i = 0; i < frames; i++) clock = fishClockStep(clock, options); return clock; };

test("fish clock: paused stands still, and resume carries on from the same value", () => {
  const before = run(0, 120, { dt: 1 / 60 });
  assert.ok(Math.abs(before - 2) < 1e-9);
  const held = run(before, 600, { dt: 1 / 60, paused: true });
  assert.equal(held, before);
  // The first frame after resume adds one frame, no catch-up for the paused time.
  const next = fishClockStep(held, { dt: 1 / 60 });
  assert.ok(Math.abs(next - before - 1 / 60) < 1e-12);
  assert.ok(Math.abs(run(held, 60, { dt: 1 / 60 }) - (before + 1)) < 1e-9);
});

test("fish clock: one real second adds one second at game speed 1, 2 and 4", () => {
  // The game clock runs speed x faster; the fish clock only ever sees the real frame time.
  for (const speed of [1, 2, 4]) {
    let fish = 10, game = 0;
    for (let i = 0; i < 60; i++) {
      game += speed / 60;
      fish = fishClockStep(fish, { dt: 1 / 60 });
    }
    assert.ok(Math.abs(game - speed) < 1e-9);
    assert.ok(Math.abs(fish - 11) < 1e-9, `speed ${speed}: ${fish}`);
  }
  // hive-view feeds the frame time in seconds and nothing of the game speed.
  const view = fs.readFileSync(path.join(__dirname, "..", "src", "hive-view.js"), "utf8");
  const line = view.split("\n").find((l) => l.includes("fishClock = fishClockStep("));
  assert.match(line, /dt: fishFrameAt === undefined \? 0 : \(time - fishFrameAt\) \/ 1000, paused: fishPaused, reducedMotion/);
  assert.doesNotMatch(line, /speed|tick|fraction/);
});

test("fish clock: a long gap (background tab, other view) is clamped to one step", () => {
  assert.equal(fishMaxStep, .1);
  assert.equal(fishClockStep(5, { dt: 3600 }), 5.1);
  assert.equal(fishClockStep(5, { dt: .25 }), 5.1);
  assert.equal(fishClockStep(5, { dt: .05 }), 5.05);
  // No frame time yet, a clock that went back, or nonsense: nothing added.
  for (const dt of [undefined, 0, -3, NaN]) assert.equal(fishClockStep(5, { dt }), 5);
  assert.equal(fishClockStep(undefined, { dt: .05 }), .05);
});

test("fish clock: reduced motion has no clock (no fish), paused or not", () => {
  for (const paused of [false, true]) for (const dt of [0, 1 / 60, 10]) {
    assert.equal(fishClockStep(3, { dt, paused, reducedMotion: true }), undefined);
    assert.equal(fishClockStep(undefined, { dt, paused, reducedMotion: true }), undefined);
  }
});
