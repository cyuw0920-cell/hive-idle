const { withoutLife } = require("./helpers/worker-life.cjs");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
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
  assert.equal(colony.waterStock(state), 6);
  for (let i = 0; i < 100 && !waterWorkers(state).length; i++) colony.advance(state, 1);
  const [bee] = waterWorkers(state);
  assert.ok(bee);
  // GAME-035: the water carrier first walks to the entrance and goes through it ("leave"), then flies.
  assert.equal(bee.phase, "leave");
  colony.advance(state, bee.exit.walk.steps + colony.combMotion.portalTicks - bee.elapsed);
  assert.equal(bee.phase, "outbound");
  colony.advance(state, colony.phaseTicks("outbound", bee.target));
  assert.equal(bee.phase, "gather");
  assert.equal(bee.cargo, 0);
  colony.advance(state, colony.phaseTicks("gather", bee.target));
  assert.equal(bee.phase, "inbound");
  assert.equal(bee.cargo, colony.waterLoad);
  const nectar = state.delivered;
  const water = colony.waterStock(state);
  colony.advance(state, colony.phaseTicks("inbound", bee.target));
  assert.ok(colony.waterStock(state) <= water);
  assert.equal(bee.phase, "unload");
  assert.equal(bee.cargo, colony.waterLoad);
  assert.equal(state.delivered, nectar);
  colony.advance(state, colony.unloadTimeout);
  assert.equal(bee.cargo, 0);
  assert.ok(bee.waterRestUntil > state.tick);
  assert.equal(waterWorkers(state).length, 0);
});

test("urgent and ordinary water trips reserve supplies without creating workers or duplicating the nectar pool", () => {
  for (const [water, expected] of [[0, 6], [40, 4], [52, 0]]) {
    const state = colony.initialState(3);
    state.bees = Array.from({ length: 42 }, () => worker("rest", null, colony.settings.restTicks - 1));
  colony.seedWorkerHistory(state);
    colony.seedHeldWater(state, water);
    colony.advance(state, 1);
    const waterCrew = waterWorkers(state);
    assert.equal(waterCrew.length, expected);
    if (expected) assert.equal(new Set(waterCrew.map((bee) => bee.target)).size, 3);
    assert.equal(state.bees.length, 42);
    assert.ok(state.bees.some((bee) => bee.phase === "leave" && !colony.isWaterTarget(bee.target)));
    colony.advance(state, 2 * weather.cycle);
    assert.ok(colony.waterStock(state) > 0 && colony.waterStock(state) <= colony.waterCapacity(42));
    assert.ok(state.delivered > 0);
  }
});

test("rain recalls outgoing and gathering water carriers, hands off existing cargo and resumes after clearing", () => {
  const state = colony.initialState(11);
  state.tick = weather.rainAt - 1;
  colony.seedHeldWater(state, 0);
  state.bees = [worker("outbound", waterTarget, 8), worker("gather", waterTarget + 1, 15),
    worker("inbound", waterTarget + 2, 7, colony.waterLoad), worker("rest", null, 7)];
  colony.seedWorkerHistory(state);
  const scene = world.create(state.hive3d.cells);
  const prior = state.bees.slice(0, 3).map((bee, index) => coordinates(world.flightPoint(scene, bee, index, 1)));
  colony.advance(state, 1);
  assert.deepEqual(state.bees.map((bee) => bee.phase), ["shelter", "shelter", "inbound", "rest"]);
  assert.equal(colony.waterStock(state), 0);
  assert.equal(state.bees[2].cargo, colony.waterLoad);
  assert.deepEqual(saves.read(saves.write(state)).save.state, state);
  state.bees.slice(0, 3).forEach((bee, index) => near(world.flightPoint(scene, bee, index), prior[index]));
  const beforeOffline = saves.read(saves.write(state, 1000)).save;

  for (let tick = state.tick; tick < weather.clearAt - 1; tick++) {
    colony.advance(state, 1);
    assert.ok(state.bees.every((bee) => ["shelter", "inbound", "rest", "receive", "unload"].includes(bee.phase)));
  }
  assert.equal(colony.waterStock(state), colony.waterLoad - 1);
  assert.equal(stock.summary(state).total, 0);
  assert.equal(state.bees.filter((bee) => bee.phase === "rest").length, 4);
  colony.advance(state, 8);
  assert.ok(waterWorkers(state).some((bee) => bee.phase === "leave"));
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
  assert.deepEqual({ ...upgraded.save, state: withoutV15(withoutLife(upgraded.save.state)) }, { ...old, saveVersion: 15,
    state: { ...oldState, queen: { ...oldState.queen, wait: null }, water: colony.initialWater(old.state.bees.length), stores: [null], legacyReserve: 0 } });
  const v5 = upgraded.save.state;
  assert.ok(v5.bees.some((bee) => bee.phase === "shelter"));
  const live = colony.advance(structuredClone(v5), 1400);
  saves.catchUp(upgraded.save, old.savedAt + 1400 * colony.settings.stepMs, upgraded.sourceVersion);
  assert.deepEqual(upgraded.save.state, live);
  for (const invalid of [
    (s) => { s.bees[0].heldWater = colony.heldWaterCapacity + 1; },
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

function waterColony(count, tick = 1000) {
  const state = colony.initialState(81);
  state.tick = tick;
  state.weatherStart = tick - weather.rainAt;
  while (state.bees.length < count) state.bees.push(colony.newWorker(state));
  for (const bee of state.bees) bee.elapsed = colony.settings.restTicks - 1;
  colony.seedHeldWater(state, 0);
  return state;
}

function waiting(bee, elapsed = 0) {
  Object.assign(bee, worker("unload", waterTarget, elapsed, colony.waterLoad));
}

function replayable(state) {
  const saved = saves.read(saves.write(state, 5000));
  assert.equal(saved.kind, "ready");
  assert.deepEqual(saved.save.state, state);
  return saved.save;
}

test("water moves only after an identified receiver reaches a waiting collector", () => {
  const state = waterColony(2);
  const [donor, receiver] = state.bees;
  Object.assign(donor, worker("inbound", waterTarget, colony.phaseTicks("inbound", waterTarget) - 1, 4));
  replayable(state);
  colony.advance(state, 1);
  assert.equal(donor.phase, "unload");
  replayable(state);
  assert.equal(colony.waterStock(state), 0);
  colony.advance(state, 6);
  assert.equal(receiver.waterFrom, donor.id);
  assert.equal(receiver.phase, "receive");
  assert.equal(receiver.heldWater, undefined);
  const offline = replayable(state);
  colony.advance(state, colony.receiveTicks);
  saves.catchUp(offline, 5000 + colony.receiveTicks * colony.settings.stepMs);
  assert.deepEqual(offline.state, state);
  assert.equal(donor.cargo, 0);
  assert.equal(receiver.heldWater, 4);
  assert.match(state.events[0].text, new RegExp("#" + donor.id + ".*#" + receiver.id));
  replayable(state);
});

test("two donors resolve deterministically and a nearly full receiver splits the load", () => {
  const state = waterColony(12);
  const [oldest, newest, receiver] = state.bees;
  waiting(oldest, 19);
  waiting(newest, 18);
  receiver.heldWater = 11;
  for (const bee of state.bees.slice(3)) {
    Object.assign(bee, worker("gather", 0));
    bee.recall = { phase: "outbound", elapsed: 15 };
    bee.phase = "shelter";
  }
  colony.advance(state, 1);
  assert.equal(receiver.waterFrom, oldest.id);
  colony.advance(state, colony.receiveTicks);
  assert.equal(receiver.heldWater, colony.heldWaterCapacity);
  assert.equal(oldest.cargo, 3);
  assert.equal(newest.cargo, 4);
  assert.equal(colony.waterStock(state) + oldest.cargo + newest.cargo, 19);
  const invalid = structuredClone(state);
  for (const bee of invalid.bees.slice(3, 5)) {
    delete bee.recall;
    Object.assign(bee, worker("receive"), { waterFrom: oldest.id });
  }
  assert.equal(saves.read(saves.write(invalid)).kind, "invalid");
});

test("either partner can die during a handoff and held water dies with its receiver", () => {
  for (const role of ["donor", "receiver"]) {
    const state = waterColony(2);
    const [donor, receiver] = state.bees;
    waiting(donor, 9);
    Object.assign(receiver, worker("receive", null, colony.receiveTicks - 1), { waterFrom: donor.id, heldWater: 2 });
    const doomed = role === "donor" ? donor : receiver;
    doomed.bornAt = state.tick + 1 - doomed.lifespanTicks;
    colony.advance(state, 1);
    assert.equal(state.bees.length, 1);
    assert.equal(colony.waterStock(state), role === "donor" ? 2 : 0);
    assert.equal(state.bees[0].cargo, role === "donor" ? 0 : 4);
    replayable(state);
  }
});

test("water shortage unloads sooner, balance waits, and surplus times out with a cooldown", () => {
  const samples = [];
  for (const held of [0, 5, 12]) {
    const state = waterColony(2, 2000);
    const [donor, receiver] = state.bees;
    waiting(donor);
    receiver.heldWater = held || undefined;
    let elapsed = 0;
    let firstDelivery;
    while (donor.phase === "unload" && elapsed <= colony.unloadTimeout) {
      colony.advance(state, 1);
      elapsed++;
      if (donor.cargo < colony.waterLoad && state.events[0].text.includes("交給")) firstDelivery ??= elapsed;
    }
    samples.push(firstDelivery ?? elapsed);
    if (held === 0) assert.equal(donor.waterRestUntil, undefined);
    if (held === 5) assert.equal(donor.waterRestUntil, state.tick + 12);
    if (held === 12) assert.equal(donor.waterRestUntil, state.tick + 240);
  }
  assert.deepEqual(samples, [14, 26, 96]);
});

test("the real GAME-026 v9 fixture migrates without losing water or mail in flight", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-026-save-v9.json"), "utf8");
  const old = JSON.parse(raw).state;
  const parsed = saves.read(raw);
  assert.equal(parsed.sourceVersion, 9);
  assert.equal(parsed.save.saveVersion, 15);
  const { state } = parsed.save;
  const { water, bees, ...core } = old;
  assert.deepEqual(state.bees.map(({ heldWater, stamina, ...bee }) => bee), bees);
  assert.ok(state.bees.every((bee) => bee.stamina === colony.stamina.max));
  assert.deepEqual(withoutV15({ ...state, bees }), { ...core, bees });
  assert.equal(colony.waterStock(state), water);
  assert.deepEqual(saves.read(raw), parsed);
  for (const count of [0, 1, 2, 6]) {
    const sample = waterColony(Math.max(1, count));
    if (!count) sample.bees = [];
    const old = JSON.parse(saves.write(sample));
    old.saveVersion = 9;
    for (const bee of old.state.bees) delete bee.stamina; // GAME-036: stamina arrives in v14
    old.state.water = colony.waterCapacity(count);
    const migrated = saves.read(JSON.stringify(old)).save.state;
    assert.equal(colony.waterStock(migrated), count ? old.state.water : 0);
  }
});

test("one available seat rotates through field, receiver, fanning and both brood roles", () => {
  const names = ["field", "receive", "fan", "queen", "larva"];
  const demand = names.map((name) => ({ name, count: 2 }));
  const turns = names.map((_, turn) => {
    const quota = colony.seatQuotas(1, demand, turn);
    assert.equal(Object.values(quota).reduce((sum, n) => sum + n), 1);
    return Object.keys(quota).find((name) => quota[name] === 1);
  });
  assert.deepEqual(turns, names);
});
