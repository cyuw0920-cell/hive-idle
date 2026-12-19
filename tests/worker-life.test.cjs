const { test } = require("node:test");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const colony = require("../src/colony");
const saves = require("../src/save");
const space = require("../src/hive-space");
const nursery = require("../src/nursery");
const { withoutLife } = require("./helpers/worker-life.cjs");

test("rates preserve elapsed fractions through switches, save and offline replay", () => {
  for (const speed of colony.speeds) {
    const state = colony.initialState(7);
    state.speed = speed;
    assert.equal(colony.advanceElapsed(state, 120_000 / speed), colony.ticksPerDay);
  }
  const state = colony.initialState(7);
  assert.equal(colony.advanceElapsed(state, 57), 0);
  state.speed = 2;
  assert.equal(colony.advanceElapsed(state, 22), 1);
  assert.equal(state.pendingMs, 1);
  state.speed = 4;
  const load = saves.read(saves.write(state, 1000)).save;
  assert.deepEqual(load.state, state);
  const ticks = colony.advanceElapsed(state, 120_000);
  assert.equal(ticks, 4800);
  assert.equal(saves.catchUp(load, 121000).ticks, ticks);
  assert.deepEqual(load.state, state);
  assert.equal(saves.catchUp(saves.read(saves.write(state, 0)).save, saves.offlineLimitMs + 1).ticks, 48000);
});

test("lifetimes are reproducible, bounded and concentrated around 45 days", () => {
  function sample() {
    const s = colony.initialState(97);
    return Array.from({ length: 12000 }, () => colony.newWorker(s).lifespanTicks / colony.ticksPerDay);
  }
  const days = sample();
  assert.deepEqual(days, sample());
  assert.ok(days.every(n => n >= 30 && n <= 60));
  assert.ok(Math.abs(days.reduce((sum, n) => sum + n, 0) / days.length - 45) < 0.25);
  const middle = days.filter(n => n >= 42 && n < 48).length;
  assert.ok(middle > 2 * days.filter(n => n < 36 || n >= 54).length);
});

test("v6 migration preserves trips and staggers age and natural death deadlines", () => {
  const fixture = fs.readFileSync(path.join(__dirname, "fixtures/game-021-stock-save-v6.json"), "utf8");
  const legacy = JSON.parse(fixture);
  const result = saves.read(fixture);
  assert.equal(result.sourceVersion, 6);
  assert.equal(result.save.saveVersion, 15);
  const { state } = result.save;
  const comparable = structuredClone(withoutLife(state));
  delete comparable.queen.wait;
  for (const young of comparable.brood) {
    delete young.feeds;
    delete young.paused;
  }
  assert.deepEqual(withoutV15(comparable), legacy.state);
  assert.deepEqual(saves.read(fixture), result);
  assert.ok(new Set(state.bees.map(b => b.bornAt)).size > state.bees.length / 2);
  const deadlines = state.bees.map(b => b.bornAt + b.lifespanTicks);
  assert.ok(new Set(deadlines).size === state.bees.length);
  assert.ok(Math.min(...deadlines) - state.tick >= 15 * colony.ticksPerDay);
  assert.ok(Math.max(...deadlines) - Math.min(...deadlines) > 14 * colony.ticksPerDay);
  for (const mutate of [
    s => { s.speed = 3; },
    s => { s.nextWorkerId = 1; },
    s => { s.bees[1].id = s.bees[0].id; },
    s => { s.bees[0].lifespanTicks = 2; },
    s => { s.bees[0].bornAt = s.tick + 1; },
  ]) {
    const invalid = structuredClone(state);
    mutate(invalid);
    assert.equal(saves.read(saves.write(invalid)).kind, "invalid");
  }
});

test("death precedes delivery, releases trips and retains IDs through extinction and hatching", () => {
  const state = colony.initialState(7);
  const last = state.bees[0];
  const survivor = colony.newWorker(state);
  const waterCarrier = colony.newWorker(state);
  const waterTarget = colony.flowerSites.length;
  state.tick = last.lifespanTicks - 1;
  function expireWithCargo(bee, target, cargo) {
    Object.assign(bee, { bornAt: state.tick + 1 - bee.lifespanTicks, phase: "inbound",
      target, cargo, elapsed: colony.phaseTicks("inbound", target) - 1 });
  }
  expireWithCargo(last, 0, 6);
  expireWithCargo(waterCarrier, waterTarget, 4);
  survivor.bornAt = state.tick;
  state.bees.push(survivor, waterCarrier);
  colony.advance(state, 1);
  assert.deepEqual(state.bees.map(b => b.id), [survivor.id]);
  assert.equal(state.delivered, 0);
  assert.equal(colony.waterStock(state), 0);

  state.bees[0].bornAt = state.tick + 1 - survivor.lifespanTicks;
  state.cells.push({ ...colony.hiveSite(1) });
  space.appendCell(state.hive3d);
  state.stores.push(null);
  state.brood.push({ cell: 1, bornAt: state.tick + 2 - nursery.lifetime });
  colony.advance(state, 1);
  assert.equal(state.bees.length, 0);
  const reloaded = saves.read(saves.write(state)).save.state;
  colony.advance(reloaded, 1);
  assert.equal(reloaded.bees.length, 1);
  assert.equal(reloaded.bees[0].id, 4);
  assert.equal(reloaded.bees[0].bornAt, reloaded.tick);
  assert.equal(reloaded.bees[0].elapsed, 0);
  assert.deepEqual(saves.read(saves.write(reloaded)).save.state, reloaded);
});
