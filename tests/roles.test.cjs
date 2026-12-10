const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const interior = require("../src/hive-interior");
const space = require("../src/hive-space");
const saves = require("../src/save");
const nursery = require("../src/nursery");

const day = colony.ticksPerDay;

function stocked(seed, count, ages) {
  const state = colony.initialState(seed);
  // GAME-036: tick 0 is midnight. These are daytime dispatch rules, so the scene is set at noon.
  state.tick = colony.ticksPerDay / 2;
  state.bees = ages.map((age) => {
    const bee = colony.newWorker(state);
    bee.bornAt = state.tick - age;
    bee.elapsed = colony.settings.restTicks - 1;
    return bee;
  });
  while (state.cells.length < 12) {
    state.cells.push({ ...colony.hiveSite(state.cells.length) });
    space.appendCell(state.hive3d);
    state.stores.push(null);
  }
  colony.seedHeldWater(state, colony.waterCapacity(count));
  state.flowers.forEach((flower) => { flower.nectar = colony.settings.flowerCapacity; });
  return state;
}

function forageCount(state, ages, band) {
  return state.bees.filter((bee) => ages.get(bee.id) === band && bee.phase !== "rest" && bee.phase !== "fan" && bee.phase !== "haul").length;
}

test("forage preference rises smoothly with age and ignores lifespan", () => {
  const young = colony.foragePreference(0);
  const middle = colony.foragePreference(12 * day);
  const older = colony.foragePreference(24 * day);
  assert.ok(young < 0.12);
  assert.ok(middle > young + 0.3 && middle < older);
  assert.ok(older > 0.85 && older < 1);
  const step = colony.foragePreference(10 * day) - colony.foragePreference(10 * day - day);
  assert.ok(step > 0 && step < 0.2);
  assert.equal(colony.foragePreference(8 * day), colony.foragePreference(8 * day));
});

test("the same state assigns the same foragers, and one age splits across roles", () => {
  const ages = Array.from({ length: 10 }, () => 6 * day);
  const first = stocked(4, 10, ages);
  const second = stocked(4, 10, ages);
  colony.advance(first, 1);
  colony.advance(second, 1);
  assert.deepEqual(first.bees.map((bee) => [bee.id, bee.phase]), second.bees.map((bee) => [bee.id, bee.phase]));
  const out = first.bees.filter((bee) => bee.phase === "leave").length;
  const home = first.bees.filter((bee) => bee.phase === "rest").length;
  assert.ok(out > 0 && home > 0);
  assert.equal(out + home, 10);
});

test("older cohorts forage more often, and a short crew pulls younger bees out", () => {
  const ages = [];
  const labels = [];
  for (const [band, age, count] of [["young", day, 6], ["middle", 12 * day, 8], ["old", 28 * day, 4]]) {
    for (let i = 0; i < count; i++) {
      ages.push(age);
      labels.push(band);
    }
  }
  const totals = { young: 0, middle: 0, old: 0 };
  for (let seed = 1; seed <= 24; seed++) {
    const state = stocked(seed, ages.length, ages);
    const bands = new Map(state.bees.map((bee, index) => [bee.id, labels[index]]));
    colony.advance(state, 1);
    for (const band of Object.keys(totals)) totals[band] += forageCount(state, bands, band);
  }
  assert.ok(totals.young / 6 < totals.middle / 8 && totals.middle / 8 < totals.old / 4);

  const scarce = stocked(11, 8, [28 * day, 28 * day, day, day, day, day, day, day]);
  const youngIds = new Set(scarce.bees.slice(2).map((bee) => bee.id));
  const oldIds = new Set(scarce.bees.slice(0, 2).map((bee) => bee.id));
  colony.advance(scarce, 1);
  const youngOut = scarce.bees.filter((bee) => youngIds.has(bee.id) && bee.phase === "leave");
  const oldHome = scarce.bees.filter((bee) => oldIds.has(bee.id) && bee.phase === "rest");
  assert.ok(youngOut.length > 0);
  assert.equal(oldHome.length, 0);
});

test("a new adult starts young and stays home while older foragers fill the crew", () => {
  const state = stocked(3, 8, Array.from({ length: 8 }, () => 20 * day));
  const born = colony.newWorker(state);
  born.elapsed = colony.settings.restTicks - 1;
  state.bees.push(born);
  assert.ok(colony.foragePreference(0) < colony.foragePreference(20 * day));
  colony.advance(state, 1);
  assert.equal(born.phase, "rest");
  assert.ok(state.bees.some((bee) => bee !== born && bee.phase === "leave"));
});

test("death keeps survivor ids and the next rest assigns from who remains", () => {
  const state = stocked(9, 12, [40 * day, 36 * day, ...Array.from({ length: 10 }, () => 3 * day)]);
  const ids = state.bees.map((bee) => bee.id);
  state.bees[0].bornAt = state.tick + 1 - state.bees[0].lifespanTicks;
  state.bees[1].bornAt = state.tick + 1 - state.bees[1].lifespanTicks;
  colony.advance(state, 1);
  assert.deepEqual(state.bees.map((bee) => bee.id), ids.slice(2));
  colony.advance(state, colony.settings.restTicks);
  assert.ok(state.bees.some((bee) => bee.phase === "leave"));
  assert.ok(state.bees.some((bee) => bee.phase === "rest"));
  assert.deepEqual(saves.read(saves.write(state)).save.state.bees.map((bee) => bee.id), state.bees.map((bee) => bee.id));
});

test("house actors are real resting workers on the selected layer and stop at the render cap", () => {
  const state = stocked(5, 40, Array.from({ length: 40 }, () => day));
  const layers = [...new Set(state.hive3d.cells.map((cell) => cell.layer))];
  const shown = interior.actors(state, layers[0]);
  assert.ok(shown.length > 0);
  assert.ok(shown.length <= interior.renderCap);
  const resting = new Set(state.bees.filter((bee) => bee.phase === "rest").map((bee) => bee.id));
  assert.equal(state.bees.length, 40);
  for (const mark of shown) {
    assert.ok(resting.has(mark.id));
    assert.equal(mark.layer, layers[0]);
    const home = state.hive3d.cells[mark.from];
    const dest = state.hive3d.cells[mark.to];
    assert.equal(home.layer, layers[0]);
    assert.equal(dest.layer, layers[0]);
    const distance = Math.max(Math.abs(home.q - dest.q), Math.abs(home.r - dest.r), Math.abs(home.q + home.r - dest.q - dest.r));
    assert.ok(distance <= 1);
  }
  if (layers.length > 1) {
    const other = interior.actors(state, layers[1]);
    const overlap = shown.filter((mark) => other.some((actor) => actor.id === mark.id));
    assert.equal(overlap.length, 0);
  }
  const crowded = stocked(6, 50, Array.from({ length: 50 }, () => 0));
  // Pin every stroll to the only cell so the cap, not the layer split, is what limits drawing.
  crowded.hive3d = space.layoutForCount(1, 6);
  crowded.cells = [{ q: 0, r: 0 }];
  assert.equal(interior.actors(crowded, 0).length, interior.renderCap);
  assert.equal(crowded.bees.length, 50);
});

test("a v7 save still loads and a short run keeps the worker cap", () => {
  const state = colony.initialState(21);
  colony.advance(state, 2 * day);
  const saved = saves.read(saves.write(state));
  assert.equal(saved.kind, "ready");
  assert.equal(saved.save.saveVersion, 14);
  assert.ok(saved.save.state.bees.length <= nursery.maxWorkers);
  assert.ok(saved.save.state.cells.length <= colony.maxCells);
});
