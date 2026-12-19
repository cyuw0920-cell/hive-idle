const { test } = require("node:test");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const interior = require("../src/hive-interior");
const nursery = require("../src/nursery");
const saves = require("../src/save");
const space = require("../src/hive-space");
const storage = require("../src/hive-storage");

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
  state.buildAt = state.tick + 100000;
  state.queen.layAt = state.tick + 100000;
  state.queen.cell = 1;
  return state;
}

function honey(state, index, amount) {
  state.stores[index] = { honey: amount, fresh: [] };
  state.delivered += amount;
}

test("the queen waits on one cell and lays only after honey is carried there", () => {
  const state = colonyOf(4, [day]);
  state.queen.layAt = state.tick;
  const before = storage.summary(state).honey;
  colony.advance(state, 1);
  assert.equal(state.brood.length, 0);
  assert.equal(state.queen.cell, 1);
  assert.equal(state.queen.wait.need, nursery.cost(state));
  assert.equal(state.queen.wait.got, 0);
  assert.equal(storage.summary(state).honey, before);
  const locked = state.queen.cell;
  colony.advance(state, 40);
  assert.equal(state.queen.cell, locked);
  assert.equal(state.brood.length, 0);
  honey(state, 3, nursery.cost(state));
  const stock = storage.summary(state).honey;
  let guard = 0;
  // GAME-035: the lone bee's field trips now walk to the entrance and unload in a cell, so the haul starts later
  // (egg after 346 → 676 ticks on this seed).
  while (!state.brood.length && guard < 1000) {
    colony.advance(state, 1);
    guard++;
  }
  assert.equal(state.brood.length, 1);
  assert.equal(state.brood[0].cell, locked);
  assert.equal(state.queen.wait, null);
  assert.equal(storage.summary(state).honey, stock - nursery.cost(state));
  assert.ok(state.bees.every((bee) => bee.cargo === 0));
});

test("a larva pauses without a meal, keeps finished meals, and continues after four deliveries", () => {
  const state = colonyOf(8, [2 * day, 3 * day]);
  state.brood = [{ cell: 2, bornAt: state.tick - nursery.times.egg, feeds: 0, paused: 0 }];
  colony.advance(state, 5);
  const paused = state.brood[0].paused;
  assert.ok(paused > 0);
  assert.equal(state.brood[0].feeds, 0);
  assert.equal(nursery.stage(state.brood[0], state.tick), "larva");
  colony.advance(state, 10);
  assert.ok(state.brood[0].paused > paused);
  assert.equal(state.brood[0].feeds, 0);
  honey(state, 4, nursery.feedAmount * nursery.feedCount);
  let guard = 0;
  while (state.brood[0].feeds < nursery.feedCount && guard < 1500) {
    colony.advance(state, 1);
    guard++;
  }
  assert.equal(state.brood[0].feeds, nursery.feedCount);
  const held = state.brood[0].paused;
  colony.advance(state, 30);
  assert.equal(state.brood[0].feeds, nursery.feedCount);
  assert.equal(state.brood[0].paused, held);
  assert.ok(nursery.ageOf(state.brood[0], state.tick) > nursery.times.egg);
});

function driveHaul(state, source = 4) {
  honey(state, source, 6);
  state.queen.layAt = state.tick;
  state.queen.wait = { need: 6, got: 0 };
  state.bees[0].elapsed = colony.settings.restTicks - 1;
  let guard = 0;
  while (state.bees[0].phase !== "haul" && guard < 20) {
    colony.advance(state, 1);
    guard++;
  }
  return state.bees[0];
}

test("honey is debited at pickup, lost if that bee dies, and kept if the bee dies first", () => {
  const state = colonyOf(5, [day]);
  const bee = driveHaul(state);
  assert.equal(bee.haul.picked, false);
  assert.equal(storage.summary(state).honey, 6);
  let guard = 0;
  while (bee.phase === "haul" && !bee.haul.picked && guard < 200) {
    colony.advance(state, 1);
    guard++;
  }
  assert.equal(bee.haul.picked, true);
  assert.equal(bee.cargo, 6);
  assert.equal(storage.summary(state).honey, 0);
  bee.lifespanTicks = state.tick - bee.bornAt;
  colony.advance(state, 1);
  assert.equal(state.bees.length, 0);
  assert.equal(storage.summary(state).honey, 0);
  assert.equal(state.brood.length, 0);

  for (const stage of ["toSource", "pickup"]) {
    const early = colonyOf(5, [day]);
    const doomed = driveHaul(early);
    let steps = 0;
    while (doomed.phase === "haul" && doomed.haul.stage !== stage && steps < 200) {
      colony.advance(early, 1);
      steps++;
    }
    assert.equal(doomed.haul.stage, stage);
    assert.equal(storage.summary(early).honey, 6);
    doomed.lifespanTicks = early.tick - doomed.bornAt;
    colony.advance(early, 1);
    assert.equal(early.bees.length, 0);
    assert.equal(storage.summary(early).honey, 6);
  }

  const feeding = colonyOf(5, [day]);
  const nurse = driveHaul(feeding);
  let feedingSteps = 0;
  while (nurse.phase === "haul" && nurse.haul.stage !== "feed" && feedingSteps < 200) {
    colony.advance(feeding, 1);
    feedingSteps++;
  }
  assert.equal(nurse.haul.stage, "feed");
  assert.equal(nurse.cargo, 6);
  assert.equal(storage.summary(feeding).honey, 0);
  assert.equal(feeding.brood.length, 0);
  nurse.lifespanTicks = feeding.tick - nurse.bornAt;
  colony.advance(feeding, 1);
  assert.equal(feeding.bees.length, 0);
  assert.equal(storage.summary(feeding).honey, 0);
  assert.equal(feeding.brood.length, 0);
});

test("picked-up cargo survives a save and matches a continuous run", () => {
  const state = colonyOf(9, [day, 2 * day]);
  state.tick = nursery.times.egg + 20;
  for (const bee of state.bees) bee.bornAt = state.tick - day;
  honey(state, 5, nursery.feedAmount);
  state.brood = [{ cell: 2, bornAt: state.tick - nursery.times.egg, feeds: 0, paused: 0 }];
  let guard = 0;
  while (!state.bees.some((bee) => bee.phase === "haul" && bee.cargo > 0) && guard < 200) {
    colony.advance(state, 1);
    guard++;
  }
  const carrier = state.bees.find((bee) => bee.phase === "haul" && bee.cargo > 0);
  assert.ok(carrier);
  const saved = saves.read(saves.write(state, 20));
  assert.equal(saved.kind, "ready");
  assert.equal(saved.save.saveVersion, 15);
  assert.deepEqual(saved.save.state, state);
  const live = structuredClone(state);
  colony.advance(live, 30);
  saves.catchUp(saved.save, 20 + 30 * colony.settings.stepMs);
  assert.deepEqual(saved.save.state, live);
  const layer = state.hive3d.cells[carrier.haul.source].layer;
  const marks = interior.actors(state, layer);
  assert.ok(marks.some((mark) => mark.id === carrier.id && mark.carrying && mark.target === carrier.haul.target));
});

test("one honey cell feeds the queen before a larva and never goes negative", () => {
  const first = colonyOf(11, [day, day, day]);
  const second = structuredClone(first);
  honey(first, 6, 6);
  first.queen.layAt = first.tick;
  first.queen.wait = { need: 12, got: 0 };
  first.brood = [{ cell: 2, bornAt: first.tick - nursery.times.egg, feeds: 0, paused: 0 }];
  colony.advance(first, 1);
  const hauls = first.bees.filter((bee) => bee.phase === "haul");
  assert.equal(hauls.length, 1);
  assert.equal(hauls[0].haul.role, "queen");
  assert.equal(hauls[0].haul.take, 6);
  assert.ok(storage.summary(first).honey >= 0);
  honey(second, 6, 6);
  second.queen.layAt = second.tick;
  second.queen.wait = { need: 12, got: 0 };
  second.brood = [{ cell: 2, bornAt: second.tick - nursery.times.egg, feeds: 0, paused: 0 }];
  colony.advance(second, 1);
  assert.deepEqual(second.bees.map((bee) => bee.haul || bee.phase), first.bees.map((bee) => bee.haul || bee.phase));
});

test("fanning and brood meals share one indoor crew, and younger bees take the meals", () => {
  let youngHauls = 0;
  let oldHauls = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const state = colonyOf(seed, [day, day, 30 * day, 30 * day]);
    state.stores[3] = { honey: 0, fresh: [{ amount: 36, fan: 0 }] };
    state.delivered += 36;
    honey(state, 4, 36);
    state.queen.layAt = state.tick;
    state.queen.wait = { need: 6, got: 0 };
    const young = new Set(state.bees.slice(0, 2).map((bee) => bee.id));
    colony.advance(state, 1);
    for (const bee of state.bees) {
      if (bee.phase !== "haul") continue;
      if (young.has(bee.id)) youngHauls++;
      else oldHauls++;
    }
    assert.ok(state.bees.some((bee) => bee.phase === "fan"));
    assert.ok(state.bees.some((bee) => bee.phase === "haul"));
  }
  assert.ok(youngHauls > oldHauls);

  const state = colonyOf(3, [day]);
  state.stores[3] = { honey: 0, fresh: [{ amount: 36, fan: 0 }] };
  state.delivered += 36;
  honey(state, 4, 18);
  state.queen.layAt = state.tick;
  let fanned = false;
  let fed = false;
  // GAME-035: same reason; the egg lands at 707 (was 419).
  for (let tick = 0; tick < 1000 && (!fanned || !fed); tick++) {
    const before = state.stores[3] && state.stores[3].fresh[0] ? state.stores[3].fresh[0].fan : 300;
    colony.advance(state, 1);
    if (state.stores[3] && state.stores[3].fresh[0] && state.stores[3].fresh[0].fan > before) fanned = true;
    if (state.brood.length) fed = true;
  }
  assert.ok(fanned);
  assert.ok(fed);
});

test("a v8 save keeps its honey, credits larva gates already passed, and does not lay a new egg", () => {
  const state = colonyOf(15, [day]);
  state.tick = nursery.times.egg + nursery.feedGap + 20;
  state.bees[0].bornAt = state.tick - day;
  honey(state, 4, 18);
  state.brood = [{ cell: 2, bornAt: state.tick - nursery.times.egg - nursery.feedGap, feeds: 0, paused: 0 }];
  const raw = JSON.parse(saves.write(state, 70));
  raw.saveVersion = 8;
  for (const bee of raw.state.bees) delete bee.stamina; // GAME-036: stamina arrives in v14
  raw.state.water = colony.waterStock(raw.state);
  for (const bee of raw.state.bees) delete bee.heldWater;
  delete raw.state.queen.wait;
  delete raw.state.brood[0].feeds;
  delete raw.state.brood[0].paused;
  const brood = raw.state.brood.length;
  const honeyBefore = raw.state.stores[4].honey;
  const loaded = saves.read(JSON.stringify(raw));
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.sourceVersion, 8);
  assert.equal(loaded.save.saveVersion, 15);
  assert.equal(loaded.save.state.queen.wait, null);
  assert.equal(loaded.save.state.brood.length, brood);
  assert.equal(loaded.save.state.brood[0].feeds, 1);
  assert.equal(loaded.save.state.brood[0].paused, 0);
  assert.equal(loaded.save.state.stores[4].honey, honeyBefore);
});

test("seat rotation gives every open job a turn when only one bee is free", () => {
  const needs = [
    { name: "fan", count: 2 },
    { name: "queen", count: 1 },
    { name: "larva", count: 1 },
    { name: "field", count: 1 },
  ];
  const seen = new Set();
  for (let turn = 0; turn < 4; turn++) {
    const quota = colony.seatQuotas(1, needs, turn);
    const winners = Object.entries(quota).filter(([, count]) => count > 0);
    assert.equal(winners.length, 1);
    assert.equal(winners[0][1], 1);
    seen.add(winners[0][0]);
  }
  assert.equal(seen.size, 4);
  assert.deepEqual(colony.seatQuotas(6, needs, 0), { fan: 2, queen: 1, larva: 1, field: 1 });
});

test("partial larva cargo survives reload and only six delivered drops complete a meal", () => {
  const state = colonyOf(8, [day, 2 * day]);
  state.tick = nursery.times.egg;
  state.brood = [{ cell: 2, bornAt: 0, feeds: 0, paused: 0 }];
  honey(state, 4, 2);
  colony.advance(state, 150);
  assert.equal(state.brood[0].meal, 2);
  assert.equal(state.brood[0].feeds, 0);
  const loaded = saves.read(saves.write(state));
  assert.equal(loaded.kind, "ready");
  assert.deepEqual(loaded.save.state, state);
  honey(loaded.save.state, 5, 4);
  for (let i = 0; i < 1000 && loaded.save.state.brood[0].feeds === 0; i++) colony.advance(loaded.save.state, 1);
  assert.equal(loaded.save.state.brood[0].feeds, 1);
  assert.equal(loaded.save.state.brood[0].meal, undefined);
});

test("a waiting queen keeps the last usable store from taking her chosen room", () => {
  const state = colonyOf(3, [day]);
  state.queen.wait = { need: 6, got: 0 };
  for (let cell = 0; cell < state.stores.length; cell++) {
    if (cell !== 1 && cell !== 2) honey(state, cell, storage.cellCapacity);
  }
  state.brood = [{ cell: 2, bornAt: 0, feeds: 0, paused: 0 }];
  assert.equal(storage.deposit(state, 1), 0);
  assert.equal(state.stores[1], null);
});

test("pickup and feeding wait out their own dwell, and the picture uses that progress", () => {
  const state = colonyOf(6, [day]);
  const bee = driveHaul(state, 3);
  const started = state.tick;
  let pickupAt = 0;
  let takenAt = 0;
  let feedAt = 0;
  let laidAt = 0;
  for (let guard = 0; guard < 400 && !laidAt; guard++) {
    const honeyBefore = storage.summary(state).honey;
    const stage = bee.haul && bee.haul.stage;
    colony.advance(state, 1);
    if (!pickupAt && bee.haul && bee.haul.stage === "pickup") pickupAt = state.tick;
    if (!takenAt && bee.cargo > 0) {
      takenAt = state.tick;
      assert.equal(honeyBefore - storage.summary(state).honey, bee.cargo);
      assert.equal(stage === "pickup" || bee.haul.stage !== "pickup", true);
    }
    if (!feedAt && bee.haul && bee.haul.stage === "feed") feedAt = state.tick;
    if (state.brood.length) laidAt = state.tick;
    if (bee.phase === "haul" && bee.cargo === 0) assert.equal(storage.summary(state).honey, 6);
  }
  assert.equal(takenAt - pickupAt, colony.combMotion.pickupTicks);
  assert.equal(laidAt - feedAt, colony.combMotion.feedTicks);
  assert.ok(started < pickupAt && pickupAt < takenAt && takenAt < feedAt && feedAt < laidAt);
  const replay = colonyOf(6, [day]);
  driveHaul(replay, 3);
  while (replay.bees[0].haul?.stage !== "toTarget") colony.advance(replay, 1);
  const saved = saves.read(saves.write(replay, 30));
  const live = structuredClone(replay);
  colony.advance(live, 25);
  saves.catchUp(saved.save, 30 + 25 * colony.settings.stepMs);
  assert.deepEqual(saved.save.state, live);
  const layer = replay.hive3d.cells[replay.bees[0].haul.source].layer;
  const carried = interior.present(replay, layer).find((mark) => mark.id === replay.bees[0].id);
  assert.equal(carried.carrying, true);
  assert.equal(replay.bees[0].cargo > 0, true);
});

test("a v10 in-flight haul keeps its cargo and does not take honey while migrating", () => {
  const state = colonyOf(9, [day]);
  honey(state, 5, 6);
  state.queen.layAt = state.tick;
  state.queen.wait = { need: 6, got: 0 };
  let guard = 0;
  while (!state.bees.some((bee) => bee.phase === "haul" && bee.cargo > 0) && guard < 400) {
    colony.advance(state, 1);
    guard++;
  }
  const raw = JSON.parse(saves.write(state, 40));
  raw.saveVersion = 10;
  for (const bee of raw.state.bees) {
    delete bee.stamina; // GAME-036: stamina arrives in v14
    delete bee.pose;
    if (!bee.haul) continue;
    delete bee.haul.stage;
    delete bee.haul.walk;
  }
  const loaded = saves.read(JSON.stringify(raw));
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.sourceVersion, 10);
  assert.equal(loaded.save.saveVersion, 15);
  const carrier = loaded.save.state.bees.find((bee) => bee.cargo > 0);
  assert.equal(carrier.haul.stage === "toTarget" || carrier.haul.stage === "feed", true);
  assert.equal(storage.summary(loaded.save.state).honey, storage.summary(state).honey);
});

test("an actual GAME-025 snapshot round-trips through v8 migration", () => {
  const raw = require("node:fs").readFileSync(require("node:path").join(__dirname, "fixtures/game-025-save-v8.json"), "utf8");
  const old = JSON.parse(raw).state;
  const parsed = saves.read(raw);
  assert.equal(parsed.kind, "ready");
  assert.equal(parsed.sourceVersion, 8);
  const { state } = parsed.save;
  const { brood, queen, bees, ...rest } = state;
  const { brood: oldBrood, queen: oldQueen, bees: oldBees, water, ...oldRest } = old;
  assert.deepEqual(withoutV15(rest), oldRest);
  assert.deepEqual(bees.map(({ heldWater, stamina, ...bee }) => bee), oldBees);
  assert.equal(colony.waterStock(state), water);
  assert.deepEqual(queen, { ...oldQueen, wait: null });
  assert.deepEqual(brood.map(({ feeds, paused, ...young }) => young), oldBrood);
  assert.deepEqual(saves.read(saves.write(state)).save.state, state);
});
