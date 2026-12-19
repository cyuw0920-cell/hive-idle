const { withoutLife } = require("./helpers/worker-life.cjs");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const nursery = require("../src/nursery");
const saves = require("../src/save");
const storage = require("../src/hive-storage");
const space = require("../src/hive-space");
const weather = require("../src/weather");
const levels = require("../src/world-levels");

function hive(count) {
  const state = colony.initialState(425);
  state.cells = Array.from({ length: count }, (_, i) => ({ ...colony.hiveSite(i) }));
  state.hive3d = space.layoutForCount(count, 425);
  state.stores = Array(count).fill(null);
  return state;
}

function loadStock(state, amount, mature) {
  const stored = storage.deposit(state, amount, mature);
  state.delivered += stored;
  return stored;
}

const total = (state) => storage.summary(state).total + state.legacyReserve;
const incoming = (target, cargo) => ({ phase: "inbound", elapsed: colony.phaseTicks("inbound", target) - 1, target, cargo });

test("a full cell can be fanned, a partial cell cannot, and expenses debit only honey", () => {
  const state = hive(4);
  assert.equal(loadStock(state, 35), 35);
  state.tick = 500;
  assert.equal(loadStock(state, 5), 5);
  assert.deepEqual(state.stores.map(room => room && storage.amount(room)), [null, 36, 4, null]);
  assert.equal(storage.processable(state.stores[1]), true);
  assert.equal(storage.processable(state.stores[2]), false);
  assert.equal(state.stores[1].fresh.length, 1);
  assert.equal(state.stores[1].fresh[0].fan, 0);
  for (let i = 0; i < storage.ripenTicks; i++) storage.fan(state, 2);
  assert.equal(storage.summary(state).honey, 0);
  assert.equal(state.stores[2].fresh[0].fan, 0);
  for (let i = 0; i < storage.ripenTicks - 1; i++) storage.fan(state, 1);
  assert.equal(storage.summary(state).honey, 0);
  assert.equal(state.stores[1].fresh[0].fan, storage.ripenTicks - 1);
  storage.fan(state, 1);
  assert.equal(storage.summary(state).honey, 36);
  assert.equal(storage.summary(state).fresh, 4);
  const before = structuredClone(state);
  assert.equal(storage.spend(state, 37), false);
  assert.deepEqual(state, before);
  assert.equal(storage.spend(state, 36), true);
  assert.equal(storage.summary(state).honey, 0);
  assert.equal(storage.summary(state).fresh, 4);
  assert.equal(state.stores[1], null);
  state.tick += 500;
  storage.fan(state, 2);
  assert.equal(storage.summary(state).honey, 0);
});

// GAME-035: replaces "true full and partial arrivals free workers; capacity reopens through existing expansion".
// Old contract: what did not fit was dropped on landing and both bees went back to rest. New contract: nothing is
// dropped; the rest stays on the bee, it waits, and it unloads once expansion has spent honey and freed room.
test("a full hive keeps leftover nectar on the bees, and room freed by expansion lets them unload it", () => {
  const state = hive(1);
  loadStock(state, 34, true);
  state.bees = [incoming(0, 6), incoming(1, 6)];
  colony.seedWorkerHistory(state);
  colony.seedHeldWater(state, 8);
  state.buildAt = 300;
  colony.advance(state, 1);
  assert.ok(state.bees.every(({ phase, cargo }) => phase === "store" && cargo === 6));
  assert.equal(storage.summary(state).total, 34);
  while (state.bees.some((bee) => bee.phase === "store" && bee.store.stage !== "wait") && state.tick < 200) colony.advance(state, 1);
  assert.equal(storage.summary(state).total, 36);
  assert.equal(state.delivered, 36);
  assert.deepEqual(state.bees.map((bee) => [bee.phase, bee.store.stage, bee.cargo]), [["store", "wait", 4], ["store", "wait", 6]]);
  assert.equal(state.events.filter((event) => event.text.includes("巢房已滿")).length, 1);
  while (state.cells.length === 1 && state.tick < 400) colony.advance(state, 1);
  assert.equal(state.cells.length, 2);
  while (state.bees.some((bee) => bee.phase === "store") && state.tick < 800) colony.advance(state, 1);
  assert.ok(state.bees.every((bee) => bee.phase !== "store" && !(colony.isWaterTarget(bee.target) || bee.cargo)));
  assert.equal(state.delivered, 46);
  assert.equal(storage.summary(state).total, 46 - colony.expansionCost({ cells: [{}] }));
  assert.equal(saves.read(saves.write(state)).kind, "ready");
  for (let count = 1; count < colony.maxCells; count++) {
    const s = hive(count);
    assert.ok(storage.summary(s).capacity >= colony.expansionCost(s), "capacity at " + count);
  }
});

test("stock shares a reserved set of rooms with brood and queen seeks actual empty adjacent rooms", () => {
  const state = hive(20);
  state.brood = [{ cell: 2, bornAt: 0 }];
  state.queen.cell = 0;
  const capacity = storage.summary(state).capacity;
  assert.equal(loadStock(state, capacity + 50, true), capacity);
  assert.equal(state.stores[2], null);
  assert.equal(state.stores[0], null);
  state.queen.cell = 1;
  state.queen.layAt = 0;
  const previous = structuredClone(state.brood);
  colony.advance(state, 1);
  assert.equal(state.brood.length, previous.length);
  assert.equal(state.brood[0].cell, previous[0].cell);
  assert.equal(state.brood[0].bornAt, previous[0].bornAt);
  state.buildAt = state.tick + 100000;
  let laid = 0;
  while (state.brood.length === previous.length && laid < 1200) {
    colony.advance(state, 1);
    laid++;
  }
  assert.ok(state.brood.length > 1);
  assert.ok(state.brood.every(({ cell }) => state.stores[cell] === null));
  assert.ok(storage.summary(state).occupied + nursery.limit(state.cells.length) <= state.cells.length);
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});

test("oversized v5 savings and ongoing jobs survive migration; reserves drain into actual rooms only", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-012-stock-save-v5.json"), "utf8");
  const original = JSON.parse(raw);
  const upgrade = saves.read(raw);
  assert.equal(upgrade.sourceVersion, 5);
  assert.equal(upgrade.kind, "ready");
  const s = upgrade.save.state;
  const { nectar, ...core } = original.state;
  const { stores, legacyReserve, ...migrated } = structuredClone(withoutLife(s));
  delete migrated.queen.wait;
  for (const young of migrated.brood) {
    delete young.feeds;
    delete young.paused;
  }
  assert.deepEqual(withoutV15(migrated), core);
  assert.equal(total(s), nectar);
  assert.ok(legacyReserve > storage.summary(s).capacity);
  assert.ok(s.brood.length > 0 && s.brood.every(({ cell }) => stores[cell] === null));
  assert.deepEqual(saves.read(raw).save.state, s);
  assert.deepEqual(saves.read(saves.write(s, 42)).save.state, s);
  const cash = storage.summary(s).total;
  assert.equal(storage.spend(s, cash + 1), false);
  s.buildAt = s.tick + 1;
  colony.advance(s, 1);
  assert.equal(s.cells.length, original.state.cells.length + 1);
  colony.advance(s, 1);
  assert.ok(s.legacyReserve < legacyReserve);
  assert.ok(total(s) < nectar);
});

test("rain deposits only flower cargo in rooms; offline uses the same maturity, storage and costs", () => {
  const state = hive(2);
  state.tick = weather.rainAt - 1;
  colony.seedHeldWater(state, 0);
  state.queen.layAt = 9000;
  state.bees = [incoming(0, 6), incoming(colony.flowerSites.length, 4)];
  colony.seedWorkerHistory(state);
  for (const bee of state.bees) bee.stamina = colony.stamina.max; // GAME-036: v14 saves carry stamina
  state.buildAt = state.tick + 360;
  const saved = saves.read(saves.write(state, 1000)).save;
  colony.advance(state, 1);
  assert.equal(colony.waterStock(state), 0);
  assert.equal(state.bees[1].phase, "unload");
  // GAME-035: the flower load is carried in and unloaded in a cell (old: stored on the landing tick).
  assert.equal(state.bees[0].phase, "store");
  assert.equal(storage.summary(state).fresh, 0);
  assert.equal(state.delivered, 0);
  while (state.bees[0].phase === "store") colony.advance(state, 1);
  assert.equal(storage.summary(state).fresh, 6);
  assert.equal(state.delivered, 6);
  // The only possible receiver is that same bee, free once it has unloaded.
  for (let i = 0; i < 80 && !colony.waterStock(state); i++) colony.advance(state, 1);
  assert.equal(colony.waterStock(state), 4);
  colony.advance(state, 951 - (state.tick - (weather.rainAt - 1)));
  const replay = saves.catchUp(saved, 1000 + 951 * colony.settings.stepMs);
  assert.equal(replay.ticks, 951);
  assert.deepEqual(state, saved.state);
  assert.ok(storage.summary(state).total <= state.delivered);
  assert.ok(state.cells.length >= 2);
});

test("v6 rejects overlapping brood, excess and duplicate or expired maturity batches", () => {
  for (const mutate of [
    (s) => { s.brood = [{ cell: 1, bornAt: 0 }]; },
    (s) => { s.stores[1].honey = 37; },
    (s) => { s.stores[1].fresh.push({ amount: 1, readyAt: storage.ripenTicks }); },
    (s) => { s.stores[1].fresh[0].readyAt = 0; },
    (s) => { s.stores.pop(); },
    (s) => { s.nectar = 8; },
  ]) {
    const state = hive(3);
    loadStock(state, 8);
    mutate(state);
    assert.equal(saves.read(saves.write(state)).kind, "invalid");
  }
});

test("cell inspection uses the matching pointy hex boundary only", () => {
  const [{ cell, x, y }] = levels.project(space.layoutForCount(1, 425).cells).positions;
  assert.equal(levels.pick([cell], { x, y }), cell);
  assert.equal(levels.pick([cell], { x: x + 26, y: y + 27 }), undefined);
});
