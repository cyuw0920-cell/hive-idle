const { withoutLife } = require("./helpers/worker-life.cjs");
const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const weather = require("../src/weather");
const space = require("../src/hive-space");
const flight = require("../src/hive-flight");
const world = require("../src/hive-world");
const saves = require("../src/save");

const waterTarget = colony.flowerSites.length;
const worker = (phase = "rest", target = null, elapsed = 0, cargo = 0) => ({ phase, target, elapsed, cargo });
const waterWorkers = (state) => state.bees.filter((bee) => colony.isWaterTarget(bee.target));
const coordinates = ({ x, y, z }) => [x, y, z];
const near = (point, expected) =>
  coordinates(point).forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-8));

test("water is consumed and a lone worker switches from nectar to shore as the reserve falls", () => {
  const state = colony.initialState(1);
  state.bees[0].elapsed = colony.settings.restTicks - 1;
  colony.advance(state, 1);
  assert.equal(waterWorkers(state).length, 0);
  colony.advance(state, 240 - state.tick);
  assert.equal(state.water, 6);
  for (let i = 0; i < 100 && !waterWorkers(state).length; i++) colony.advance(state, 1);
  const [bee] = waterWorkers(state);
  assert.ok(bee);
  assert.equal(bee.phase, "outbound");
  colony.advance(state, colony.phaseTicks("outbound", bee.target));
  assert.equal(bee.phase, "gather");
  assert.equal(bee.cargo, 0);
  colony.advance(state, colony.phaseTicks("gather", bee.target));
  assert.equal(bee.phase, "inbound");
  assert.equal(bee.cargo, colony.waterLoad);
  const nectar = state.delivered;
  const water = state.water;
  colony.advance(state, colony.phaseTicks("inbound", bee.target));
  assert.ok(state.water >= water + colony.waterLoad - 1);
  assert.equal(state.delivered, nectar);
  assert.ok(state.events.some(({ text }) => text.includes("滴水")));
  colony.advance(state, colony.settings.restTicks);
  assert.equal(waterWorkers(state).length, 0);
});

test("urgent and ordinary water trips reserve supplies without creating workers or duplicating the nectar pool", () => {
  for (const [water, expected] of [[0, 6], [40, 4], [52, 0]]) {
    const state = colony.initialState(3);
    state.bees = Array.from({ length: 42 }, () => worker("rest", null, colony.settings.restTicks - 1));
  colony.seedWorkerHistory(state);
    state.water = water;
    colony.advance(state, 1);
    const waterCrew = waterWorkers(state);
    assert.equal(waterCrew.length, expected);
    if (expected) assert.equal(new Set(waterCrew.map((bee) => bee.target)).size, 3);
    assert.equal(state.bees.length, 42);
    assert.ok(state.bees.some((bee) => bee.phase === "outbound" && !colony.isWaterTarget(bee.target)));
    colony.advance(state, 2 * weather.cycle);
    assert.ok(state.water > 0 && state.water <= colony.waterCapacity(42));
    assert.ok(state.delivered > 0);
  }
});

test("rain recalls outgoing and gathering water carriers, deposits existing cargo and resumes after clearing", () => {
  const state = colony.initialState(11);
  state.tick = weather.rainAt - 1;
  state.water = 0;
  state.bees = [worker("outbound", waterTarget, 8), worker("gather", waterTarget + 1, 15),
    worker("inbound", waterTarget + 2, 7, colony.waterLoad), worker("rest", null, 7)];
  colony.seedWorkerHistory(state);
  const scene = world.create(state.hive3d.cells);
  const prior = state.bees.slice(0, 3).map((bee, index) => coordinates(world.flightPoint(scene, bee, index, 1)));
  colony.advance(state, 1);
  assert.deepEqual(state.bees.map((bee) => bee.phase), ["shelter", "shelter", "inbound", "rest"]);
  assert.equal(state.water, 0);
  assert.equal(state.bees[2].cargo, colony.waterLoad);
  assert.deepEqual(saves.read(saves.write(state)).save.state, state);
  state.bees.slice(0, 3).forEach((bee, index) => near(world.flightPoint(scene, bee, index), prior[index]));
  const beforeOffline = saves.read(saves.write(state, 1000)).save;

  for (let tick = state.tick; tick < weather.clearAt - 1; tick++) {
    colony.advance(state, 1);
    assert.ok(state.bees.every((bee) => ["shelter", "inbound", "rest"].includes(bee.phase)));
  }
  assert.equal(state.water, colony.waterLoad - 1);
  assert.equal(stock.summary(state).total, 0);
  assert.equal(state.bees.filter((bee) => bee.phase === "rest").length, 4);
  colony.advance(state, 8);
  assert.ok(waterWorkers(state).some((bee) => bee.phase === "outbound"));
  saves.catchUp(beforeOffline, 1000 + (state.tick - beforeOffline.state.tick) * colony.settings.stepMs);
  assert.deepEqual(beforeOffline.state, state);
});

test("v4 rain saves retain weather, shelter records and worker cargo while the current format rejects impossible targets or water amounts", () => {
  const v4 = readFileSync(join(__dirname, "fixtures", "game-010-rain-save-v4.json"), "utf8");
  const old = JSON.parse(v4);
  const upgraded = saves.read(v4);
  assert.equal(upgraded.sourceVersion, 4);
  assert.equal(upgraded.kind, "ready");
  assert.equal(old.state.nectar, 0);
  const { nectar, ...oldState } = old.state;
  assert.deepEqual({ ...upgraded.save, state: withoutLife(upgraded.save.state) }, { ...old, saveVersion: 9,
    state: { ...oldState, queen: { ...oldState.queen, wait: null }, water: colony.initialWater(old.state.bees.length), stores: [null], legacyReserve: 0 } });
  const v5 = upgraded.save.state;
  assert.ok(v5.bees.some((bee) => bee.phase === "shelter"));
  const live = colony.advance(structuredClone(v5), 1400);
  saves.catchUp(upgraded.save, old.savedAt + 1400 * colony.settings.stepMs, upgraded.sourceVersion);
  assert.deepEqual(upgraded.save.state, live);
  for (const invalid of [
    (s) => { s.water = colony.waterCapacity(s.bees.length) + 1; },
    (s) => { s.bees[0].target = waterTarget + colony.waterSites.length; },
    (s) => { s.bees[0] = worker("inbound", waterTarget, 5, 6); },
  ]) {
    const copy = structuredClone(v5);
    invalid(copy);
    assert.equal(saves.read(saves.write(copy)).kind, "invalid");
  }
});

test("three riverbank destinations and natural paths remain clear of flowers, ground and obstacles", () => {
  for (const [count, seed] of [[1, 1], [19, 23], [50, 425], [96, 425], [96, 424242], [96, 644649]]) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    assert.equal(scene.waterSites.length, 3);
    assert.ok(scene.flowers.every(({ bloom: [x, , z] }) => {
      const { center, halfWidth } = world.riverSection(x);
      return z > center + halfWidth * 1.26;
    }));
    for (const [index, landing] of scene.waterSites.entries()) {
      const [x, y, z] = landing;
      const { center, halfWidth } = world.riverSection(x);
      assert.ok(y > scene.ground + .15 && z > center + halfWidth);
      for (let lane = 0; lane < 7; lane++) {
        for (const returning of [false, true]) {
          const route = flight.plan(scene, landing, lane, returning);
          assert.ok(route, `layout ${count}/${seed} source ${index} lane ${lane} returning ${returning}`);
          assert.deepEqual(flight.at(route, 0), scene.entrance);
          assert.deepEqual(flight.at(route, 1), landing);
          for (let i = 0; i <= 30; i++) {
            const point = flight.at(route, i / 30);
            assert.ok(point[1] > scene.ground);
            assert.ok(!scene.obstacles.some(([min, max]) => point.every((v, axis) => v >= min[axis] && v <= max[axis])));
          }
        }
        const target = waterTarget + index;
        near(world.flightPoint(scene, worker("outbound", target), lane), scene.entrance);
        near(world.flightPoint(scene, worker("gather", target), lane), landing);
        const returning = worker("inbound", target, 0, colony.waterLoad);
        near(world.flightPoint(scene, returning, lane, colony.phaseTicks("inbound", target)), scene.entrance);
      }
    }
  }
});
