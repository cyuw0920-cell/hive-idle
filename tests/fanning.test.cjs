const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const interior = require("../src/hive-interior");
const nursery = require("../src/nursery");
const saves = require("../src/save");
const space = require("../src/hive-space");
const storage = require("../src/hive-storage");
const weather = require("../src/weather");

const day = colony.ticksPerDay;

function colonyOf(seed, ages) {
  const state = colony.initialState(seed);
  state.bees = ages.map((age) => {
    const bee = colony.newWorker(state);
    bee.bornAt = state.tick - age;
    bee.elapsed = colony.settings.restTicks - 1;
    return bee;
  });
  while (state.cells.length < 8) {
    state.cells.push({ ...colony.hiveSite(state.cells.length) });
    space.appendCell(state.hive3d);
    state.stores.push(null);
  }
  colony.seedHeldWater(state, colony.waterCapacity(state.bees.length));
  state.flowers.forEach((flower) => { flower.nectar = colony.settings.flowerCapacity; });
  return state;
}

function pack(state, index, amount = storage.cellCapacity, fan = 0, honey = 0) {
  const fresh = amount > 0 ? [{ amount, fan }] : [];
  state.stores[index] = honey || fresh.length ? { honey, fresh } : null;
  state.delivered += amount + honey;
  return state.stores[index];
}

test("new nectar does not inherit fan progress from nectar already in the cell", () => {
  const state = colonyOf(3, [day]);
  pack(state, 1);
  for (let i = 0; i < 300; i++) storage.fan(state, 1);
  assert.equal(storage.summary(state).honey, 36);
  assert.equal(storage.spend(state, 12), true);
  assert.equal(storage.deposit(state, 6), 6);
  assert.equal(storage.deposit(state, 6), 6);
  const room = state.stores[1];
  assert.equal(room.honey, 24);
  assert.deepEqual(room.fresh, [{ amount: 12, fan: 0 }]);
  for (let i = 0; i < 40; i++) storage.fan(state, 1);
  assert.equal(storage.spend(state, 6), true);
  assert.equal(storage.deposit(state, 6), 6);
  assert.deepEqual(state.stores[1].fresh.map((batch) => [batch.amount, batch.fan]), [[12, 40], [6, 0]]);
  for (let i = 0; i < 260; i++) storage.fan(state, 1);
  assert.equal(state.stores[1].honey, 30);
  assert.deepEqual(state.stores[1].fresh, [{ amount: 6, fan: 260 }]);
});

test("no bee means no progress, and only an arrived bee fans that cell", () => {
  const idle = colonyOf(5, []);
  idle.bees = [];
  pack(idle, 1);
  colony.advance(idle, 400);
  assert.equal(idle.stores[1].fresh[0].fan, 0);
  assert.equal(storage.summary(idle).honey, 0);

  const state = colonyOf(8, [day]);
  pack(state, 1);
  pack(state, 2);
  const traveler = state.bees[0];
  let cell = 2;
  let travel = colony.interiorTravel(state, traveler.id, cell);
  for (let index = 1; index < state.cells.length; index++) {
    const candidate = colony.interiorTravel(state, traveler.id, index);
    if (candidate > travel) {
      travel = candidate;
      cell = index;
    }
  }
  assert.ok(travel > 0);
  if (!state.stores[cell]) pack(state, cell);
  traveler.phase = "fan";
  traveler.cell = cell;
  traveler.elapsed = 0;
  traveler.target = null;
  const other = cell === 1 ? 2 : 1;
  colony.advance(state, 1);
  assert.equal(state.stores[cell].fresh[0].fan, 0);
  assert.equal(state.stores[other].fresh[0].fan, 0);
  colony.advance(state, travel - state.bees[0].elapsed);
  assert.equal(state.stores[cell].fresh[0].fan, 0);
  colony.advance(state, 1);
  assert.equal(state.stores[cell].fresh[0].fan, 1);
  assert.equal(state.stores[other].fresh[0].fan, 0);
});

test("leaving, death and a later bee keep the fan progress of the same nectar", () => {
  const state = colonyOf(9, [2 * day, 3 * day]);
  pack(state, 1);
  const [first, second] = state.bees;
  first.phase = "fan";
  first.cell = 1;
  first.elapsed = colony.interiorTravel(state, first.id, 1);
  colony.advance(state, 5);
  const kept = state.stores[1].fresh[0].fan;
  assert.ok(kept > 0);
  first.bornAt = state.tick + 1 - first.lifespanTicks;
  colony.advance(state, 1);
  assert.ok(state.bees.every((bee) => bee.id !== first.id));
  assert.equal(state.stores[1].fresh[0].fan, kept);
  colony.advance(state, 1);
  assert.equal(state.stores[1].fresh[0].fan, kept);
  second.phase = "fan";
  second.cell = 1;
  second.elapsed = colony.interiorTravel(state, second.id, 1);
  second.target = null;
  colony.advance(state, 1);
  assert.equal(state.stores[1].fresh[0].fan, kept + 1);
});

test("young bees take the fan seats and older bees cover them when no young bee is free", () => {
  let youngFans = 0;
  let oldFans = 0;
  let youngFields = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const state = colonyOf(seed, [day, day, day, day, 28 * day, 28 * day, 28 * day, 28 * day]);
    pack(state, 1);
    pack(state, 2);
    const young = new Set(state.bees.slice(0, 4).map((bee) => bee.id));
    colony.advance(state, 1);
    for (const bee of state.bees) {
      if (bee.phase !== "fan") continue;
      if (young.has(bee.id)) youngFans++;
      else oldFans++;
    }
    // GAME-035: a dispatched bee first walks to the entrance ("leave"), so it is not "outbound" yet.
    youngFields += state.bees.filter((bee) => young.has(bee.id) && bee.phase === "leave").length;
  }
  assert.ok(youngFans > oldFans);
  assert.ok(youngFields > 0);

  const rain = colonyOf(4, [30 * day, 32 * day, 34 * day]);
  pack(rain, 1);
  pack(rain, 2);
  rain.tick = weather.rainAt - 1;
  rain.weatherStart = 0;
  colony.advance(rain, 1);
  const fanning = rain.bees.filter((bee) => bee.phase === "fan");
  assert.equal(fanning.length, 2);
  assert.deepEqual(fanning.map((bee) => bee.cell).sort((a, b) => a - b), [1, 2]);
});

test("a one-bee hive still matures a full cell, and mature honey is the only spendable stock", () => {
  const state = colony.initialState(12);
  let guarded = 0;
  while (state.cells.length === 1 && state.tick < 4000) {
    colony.advance(state, 1);
    guarded++;
  }
  assert.equal(state.cells.length, 2, "expanded at tick " + state.tick);
  assert.ok(state.delivered >= storage.cellCapacity);
  assert.ok(state.delivered - storage.summary(state).total >= 18);
  assert.ok(guarded < 4000);

  const brood = colonyOf(6, [day]);
  brood.queen.layAt = brood.tick;
  brood.queen.cell = 1;
  pack(brood, 2, 36, 0, 0);
  const eggs = brood.brood.length;
  colony.advance(brood, 1);
  assert.equal(brood.brood.length, eggs);
  assert.equal(storage.spend(brood, 1), false);
  brood.stores[3] = { honey: nursery.cost(brood), fresh: [] };
  brood.delivered += nursery.cost(brood);
  let fed = 0;
  // GAME-035: the lone bee's field trips now include walking, the entrance and unloading; the egg lands near 840.
  // GAME-036: the lone bee also sleeps once on the way (stamina 1000 → below 300), so 1075 → 1323 ticks here.
  while (brood.brood.length === eggs && fed < 1600) {
    colony.advance(brood, 1);
    fed++;
  }
  assert.ok(brood.brood.length > eggs);
  assert.ok(fed > nursery.times.pause);
});

test("fanning survives a save, and drawing fewer bees does not change the simulation", () => {
  const state = colonyOf(15, [day, 20 * day]);
  pack(state, 1);
  colony.advance(state, 1);
  assert.ok(state.bees.some((bee) => bee.phase === "fan" && bee.cell === 1));
  const layer = state.hive3d.cells[1].layer;
  const marks = interior.actors(state, layer);
  const fanner = state.bees.find((bee) => bee.phase === "fan");
  assert.ok(marks.some((mark) => mark.id === fanner.id && mark.cell === 1 && mark.layer === layer));
  assert.ok(interior.actors(state, layer, 0, 0).length === 0);

  const saved = saves.read(saves.write(state, 50));
  assert.equal(saved.kind, "ready");
  assert.equal(saved.save.saveVersion, 14);
  assert.deepEqual(saved.save.state, state);
  const live = structuredClone(state);
  colony.advance(live, 80);
  saves.catchUp(saved.save, 50 + 80 * colony.settings.stepMs);
  assert.deepEqual(saved.save.state, live);
  assert.ok(live.stores[1].fresh[0].fan > state.stores[1].fresh[0].fan || storage.summary(live).honey > 0);
});

test("a v7 readyAt clock becomes an unfanned batch and does not mature on the first tick", () => {
  const state = colonyOf(21, [day]);
  pack(state, 1, 20, 0, 16);
  const raw = JSON.parse(saves.write(state, 80));
  raw.saveVersion = 7;
  for (const bee of raw.state.bees) delete bee.stamina; // GAME-036: stamina arrives in v14
  raw.state.water = colony.waterStock(raw.state);
  for (const bee of raw.state.bees) delete bee.heldWater;
  raw.state.stores[1].fresh = [{ amount: 20, readyAt: raw.state.tick + 1 }];
  const loaded = saves.read(JSON.stringify(raw));
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.sourceVersion, 7);
  assert.equal(loaded.save.saveVersion, 14);
  assert.equal(loaded.save.state.stores[1].honey, 16);
  assert.deepEqual(loaded.save.state.stores[1].fresh, [{ amount: 20, fan: 0 }]);
  loaded.save.state.bees = [];
  colony.advance(loaded.save.state, 1);
  assert.equal(loaded.save.state.stores[1].fresh[0].fan, 0);
  assert.equal(loaded.save.state.stores[1].honey, 16);
  const broken = structuredClone(loaded.save);
  broken.state.stores[1].fresh[0].fan = storage.ripenTicks;
  assert.equal(saves.read(saves.write(broken.state)).kind, "invalid");
});
