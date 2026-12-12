const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const weather = require("../src/weather");
const nursery = require("../src/nursery");
const saves = require("../src/save");
const world = require("../src/hive-world");
const landscape = require("../src/hive-landscape");

const weatherAt = (state) => weather.phase(weather.position(state.tick, state.weatherStart));
const bee = (phase, elapsed, target, cargo = 0) => ({ phase, elapsed, target, cargo });
const xyz = (point) => [point.x, point.y, point.z];
const near = (actual, expected) =>
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8));

test("weather repeats and fades between clear, overcast, rain and clearing", () => {
  const state = colony.initialState(10);
  for (const [tick, expected] of [[0, "sunny"], [weather.sun, "cloudy"], [weather.rainAt, "rainy"],
    [weather.clearAt, "cloudy"], [weather.cycle, "sunny"], [weather.cycle + weather.rainAt, "rainy"]]) {
    colony.advance(state, tick - state.tick);
    assert.equal(weatherAt(state), expected);
  }
  assert.deepEqual(weather.sample(weather.cycle, 0), { cover: 0, rainfall: 0 });
  assert.ok(weather.sample(weather.sun + 60, 0).cover > 0);
  assert.ok(weather.sample(weather.rainAt + 60, 0).rainfall > weather.sample(weather.rainAt, 0).rainfall);
  assert.ok(weather.sample(weather.clearAt + 60, 0).cover < 1);
});

test("rain recalls outgoing and gathering workers continuously and only completed loads arrive", () => {
  const state = colony.initialState(45);
  state.tick = weather.rainAt - 1;
  state.bees = [bee("outbound", 7, 0), bee("gather", 9, 1), bee("inbound", 8, 2, 6), bee("rest", 7, null)];
  colony.seedWorkerHistory(state);
  const scene = world.create(state.hive3d.cells);
  const before3D = state.bees.slice(0, 3).map((worker, i) => world.flightPoint(scene, worker, i, 1));
  const before2D = state.bees.slice(0, 3).map((worker) => colony.beePosition(worker, 1));
  const nectarBefore = state.flowers.map((flower) => flower.nectar);
  colony.advance(state, 1);
  assert.deepEqual(state.bees.map((worker) => worker.phase), ["shelter", "shelter", "inbound", "rest"]);
  state.bees.slice(0, 3).forEach((worker, i) => {
    near(xyz(world.flightPoint(scene, worker, i)), xyz(before3D[i]));
    const point = colony.beePosition(worker);
    near([point.x, point.y, point.progress], [before2D[i].x, before2D[i].y, before2D[i].progress]);
    const ticks = i < 2 ? colony.shelterTicks(worker) : colony.phaseTicks("inbound", worker.target) - worker.elapsed;
    near(xyz(world.flightPoint(scene, worker, i, ticks)), scene.entrance);
  });
  const restored = saves.read(saves.write(state, 5));
  assert.equal(restored.kind, "ready");
  assert.deepEqual(restored.save.state, state);
  restored.save.state.bees[0].recall.elapsed = 400;
  assert.equal(saves.read(saves.write(restored.save.state)).kind, "invalid");

  const afterRainStarts = structuredClone(state);
  for (let i = 0; i < weather.clearAt - weather.rainAt - 1; i++) {
    colony.advance(state, 1);
    assert.ok(state.bees.every((worker) => !["outbound", "gather"].includes(worker.phase)));
  }
  assert.deepEqual(state.flowers.map((flower) => flower.nectar), nectarBefore);
  assert.ok(state.bees.every((worker) => worker.phase === "rest" && !("recall" in worker)));
  assert.equal(state.delivered, 6);
  colony.advance(state, colony.settings.restTicks);
  // GAME-035: dispatch now starts with the walk to the entrance.
  assert.ok(state.bees.some((worker) => worker.phase === "leave"));

  const offline = saves.read(saves.write(afterRainStarts, 5000)).save;
  saves.catchUp(offline, 5000 + (state.tick - afterRainStarts.tick) * colony.settings.stepMs);
  assert.deepEqual(offline.state, state);
});

test("rain still restores flowers, lays eggs, matures brood, and advances the queen", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-008-save-v3.json"), "utf8");
  const state = saves.read(raw).save.state;
  state.weatherStart = state.tick - weather.rainAt;
  state.bees.forEach((worker) => Object.assign(worker, bee("rest", 0, null)));
  const count = state.bees.length;
  state.brood = [{ cell: 0, bornAt: state.tick + 1 - nursery.lifetime }];
  Object.assign(state.queen, { cell: 0, stayUntil: state.tick, layAt: state.tick, moveAt: state.tick });
  state.flowers[0] = { nectar: 0, regen: colony.settings.regenTicks - 1 };
  colony.advance(state, 1);
  assert.equal(weatherAt(state), "rainy");
  assert.equal(state.bees.length, count + 1);
  assert.equal(state.emergence.tick, state.tick);
  assert.equal(state.flowers[0].nectar, 1);
  assert.equal(state.brood.length, 0);
  assert.equal(state.queen.cell, 0);
  assert.ok(state.queen.wait);
  let guard = 0;
  while (!state.brood.length && guard < 800) {
    colony.advance(state, 1);
    guard++;
  }
  assert.equal(state.queen.cell, 0);
  assert.equal(nursery.stage(state.brood[0], state.tick), "egg");
  colony.advance(state, nursery.times.pause + nursery.times.move);
  assert.equal(state.queen.cell, 0);
  let crawled = 0;
  while (state.queen.cell === 0 && crawled < 80) {
    colony.advance(state, 1);
    crawled++;
  }
  assert.notEqual(state.queen.cell, 0);
  assert.ok(state.bees.every((worker) => ["rest", "haul", "fan", "shelter"].includes(worker.phase)));
});

test("offline time crosses a rain window and delivers less than the same dry span", () => {
  const state = colony.advance(colony.initialState(19), 1300);
  state.weatherStart = state.tick - (weather.rainAt - 10);
  const dry = structuredClone(state);
  dry.weatherStart = dry.tick;
  const time = weather.clearAt - weather.rainAt + 45;
  const offline = saves.read(saves.write(state, 1000)).save;
  const result = saves.catchUp(offline, 1000 + time * colony.settings.stepMs);
  colony.advance(dry, time);
  colony.advance(state, time);
  assert.deepEqual(offline.state, state);
  assert.ok(dry.delivered > state.delivered);
  assert.equal(result.ticks, time);
});

// GAME-038-B B1: the rain moved into its own shader (a zone that follows the camera, sheltered by boxes). The same intent
// is checked through HiveLandscape.rainPoint, the shader's line-for-line JS twin, for every drop at several cameras and
// moments: a fixed number of drops, every streak between the ground and its column top, and a drop over a tree or shell
// obstacle stopping above it.
test("rain tracks stop above tree and shell obstacles at early and mature world sizes", () => {
  const space = require("../src/hive-space");
  for (const count of [1, 96]) {
    const scene = world.create(space.layoutForCount(count, 425).cells);
    const rain = landscape.rain(scene);
    assert.equal(rain.count, landscape.rainDrops);
    assert.ok(rain.count <= 1600);
    assert.equal(rain.drops.length, rain.count * 8);
    let stoppedAboveGround = 0;
    for (const distance of [13.33, 30.4, 103.74]) {
      const zone = landscape.rainZone(distance);
      for (const clock of [0, .37, .81]) {
        const at = { zone, centre: scene.camera.center, clock, lift: scene.ground };
        for (let i = 0; i < rain.drops.length; i += 8) {
          const drop = rain.drops.subarray(i, i + 4);
          const [x, low, z] = landscape.rainPoint(drop, at, rain.shelter);
          const high = landscape.rainPoint(rain.drops.subarray(i + 4, i + 8), at, rain.shelter)[1];
          // Where this drop's streak ends at the bottom of its fall: the rain floor here.
          const floor = landscape.rainPoint([drop[0], drop[1], 0, clock], at, rain.shelter)[1];
          assert.ok(low >= floor - 1e-9 && floor >= scene.ground);
          assert.ok(high > low && high <= Math.max(scene.ground + zone[1], floor + .25 * zone[1]) + zone[2] + 1e-9);
          for (const [min, max] of scene.obstacles) {
            if (x >= min[0] - .14 && x <= max[0] + .14 && z >= min[2] - .14 && z <= max[2] + .14) {
              assert.ok(floor > max[1]);
            }
          }
          if (clock === 0 && floor > scene.ground + .09) stoppedAboveGround++;
        }
      }
    }
    assert.ok(stoppedAboveGround > 0);
  }
});
