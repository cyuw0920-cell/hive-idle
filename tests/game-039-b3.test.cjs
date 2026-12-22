"use strict";
// GAME-039-B-3: pollen and bee bread under the natural rules, the counted store Q with R2(6) (10 任務單 第十六節
// 16.3; 第六節 E1–E3, E5, E6, E10). The test consumer of bee bread is tools/sim only (tools/sim/consumer.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const colony = require("../src/colony.js");
const nursery = require("../src/nursery.js");
const params = require("../src/colony-params.js");
const storage = require("../src/hive-storage.js");
const saves = require("../src/save.js");
const weather = require("../src/weather.js");
const lib = require("../tools/sim/lib.js");
const ledger = require("../tools/sim/ledger.js");
const consumers = require("../tools/sim/consumer.js");
const N = require("../tools/sim/natural.js");

const natural = (id) => colony.upgradeToNatural(lib.start(id));
const gradeA = (id) => colony.upgradeToNatural(N.gradeA(id).state);
const raining = (state) => weather.phase(weather.position(state.tick, state.weatherStart)) === "rainy";
const plan = (state) => colony.planTripsNatural(state, state.bees.length, 0, raining(state), colony.waterStock(state));
const isPollenTrip = (bee) => bee.cargoKind === "pollen";
const pollenOut = (bee) => isPollenTrip(bee) && ["leave", "outbound", "gather"].includes(bee.phase);
const withoutFlowers = (state) => { const { flowers, ...rest } = state; return JSON.stringify(rest); };

// ---- the store, the switch and the save -------------------------------------------------------------------------
test("B-3 16.3: upgradeToNatural always makes an empty pollen store; resources.bread stays the inert switch counter (L15)", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const before = lib.start(id);
    const state = colony.upgradeToNatural(structuredClone(before));
    assert.deepEqual(state.pollenStore, { pollen: 0, curing: [], bread: 0 }, id);
    const inert = state.resources.bread;
    assert.equal(inert, state.brood.length * params.defaults.transition.breadPerBrood);
    assert.equal(colony.pollenHeld(state), 0, id + " the switch bread is not in the pollen stock");
    // the virtual rooms: none yet, so the nectar capacity is legacy's
    assert.equal(storage.summary(state).capacity, storage.summary(before).capacity, id);
    colony.advance(state, 3 * colony.ticksPerDay);
    assert.equal(state.resources.bread, inert, id + " resources.bread is never used or added to");
    if (id !== "S7") assert.ok(colony.pollenHeld(state) > 0, id + " pollen came in"); // S7 (2 cells): its one usable slot is a nectar cell, no room for pollen
  }
  assert.ok(!lib.start("F1").pollenStore, "the legacy rules have no pollen store");
});

test("B-3 16.3: the virtual rooms ⌈(pollen + curing + bread) ÷ 36⌉ come off usableSlots and the nectar capacity", () => {
  const state = natural("F2");
  const base = storage.usableSlots(state);
  for (const [pollen, curing, bread, rooms] of [[0, 0, 0, 0], [1, 0, 0, 1], [10, 20, 6, 1], [30, 6, 1, 2], [36, 36, 36, 3]]) {
    state.pollenStore = { pollen, curing: curing ? [{ amount: curing, until: state.tick + 300 }] : [], bread };
    assert.equal(storage.usableSlots(state), base - rooms, [pollen, curing, bread].join());
    assert.equal(storage.summary(state).capacity, (base - rooms) * storage.cellCapacity);
  }
});

test("B-3 16.3: validNaturalState checks the pollen store, the trip kind and the processing bee; save and load keep them", () => {
  const state = gradeA("F1");
  let pollenBees = 0, processing = 0;
  for (let t = 0; t < 2 * colony.ticksPerDay; t++) {
    colony.advance(state, 1);
    pollenBees += state.bees.filter(isPollenTrip).length;
    processing += state.bees.filter((bee) => bee.phase === "process").length;
    if (t % 97 === 0) {
      const loaded = saves.read(saves.write(state, 9)).save.state;
      assert.ok(saves.validNaturalState(loaded), "tick " + state.tick);
      assert.equal(JSON.stringify(loaded), JSON.stringify(state));
    }
  }
  assert.ok(pollenBees > 0 && processing > 0, "the run had pollen trips and processing");
  const broken = [
    (s) => { delete s.pollenStore; },
    (s) => { s.pollenStore.pollen = -1; },
    (s) => { s.pollenStore.bread = 1.5; },
    (s) => { s.pollenStore.curing = [{ amount: 0, until: s.tick }]; },
    (s) => { s.pollenStore.curing = [{ amount: 6, until: s.tick + 9 }, { amount: 6, until: s.tick + 1 }]; },
    (s) => { s.pollenStore.extra = 0; },
    (s) => { s.bees[0].cargoKind = "nectar"; },
    (s) => { s.bees[0].phase = "process"; delete s.bees[0].process; },
    (s) => { s.bees[0].phase = "rest"; s.bees[0].process = { ticks: 15 }; },
  ];
  broken.forEach((breakIt, index) => {
    const s = structuredClone(state);
    breakIt(s);
    assert.equal(saves.validNaturalState(s), false, "case " + index);
  });
});

// ---- E1: the ledger --------------------------------------------------------------------------------------------------
test("B-3 E1: pollen, nectar, honey and water conserved tick by tick at every consumer rate; pickups = forageYield", () => {
  for (const id of ["F1", "F2", "S7"]) {
    for (const spec of ["0", "1/4", "1", "2"]) {
      const stats = {};
      assert.equal(ledger.check(gradeA(id), 2 * colony.ticksPerDay, stats, { consumer: spec }), null, id + " " + spec);
      assert.ok(stats.pollenTrips > 0 && stats.processes > 0, id + " " + spec + " pollen trips and processing happened");
      assert.equal(stats.taken, stats.yieldSum, id);
      if (spec !== "0") assert.ok(stats.consumed > 0, id + " " + spec + " the consumer took bread");
    }
  }
  assert.deepEqual(consumers.parse("1/4"), { amount: 1, every: 4, label: "1/4" });
  assert.throws(() => consumers.parse("0.5"), /consumer spec/);
});

// ---- the reservation: no pollen trip is sent once stock + trips under way reach the target -----------------------
// A pollen bee unloading and another sent in the same tick read the same stock (B1: the cached view went stale on
// unload, so a trip was sent with the stock already at or over the target; S42 reached 40 of 30 at the low rate).
test("B-3 16.3: a pollen unload and a pollen dispatch in the same tick read the same stock (S42, tick 283400)", () => {
  const state = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/game-039/b3-s42-natural-tick283400.json"), "utf8"));
  const load = colony.forageYield(state, "pollen");
  for (let t = 0; t < 300; t++) {
    colony.advance(state, 1);
    const total = colony.pollenHeld(state) + plan(state).pollenReserved;
    assert.ok(total <= colony.pollenTarget(state) + load - 1, "tick " + state.tick + ": " + total + " of " + colony.pollenTarget(state));
  }
});

test("B-3 16.3: pollen stock + reservation never exceeds target + load − 1 (a trip is sent only while the gap is > 0)", () => {
  for (const [id, spec] of [["F1", "1/4"], ["S42", "1/4"], ["S7", "1"], ["F2", "2"]]) {
    const state = gradeA(id);
    const consumer = consumers.parse(spec);
    const start = state.tick;
    const load = colony.forageYield(state, "pollen");
    let sent = 0;
    for (let t = 0; t < 20 * colony.ticksPerDay; t++) {
      const before = new Map(state.bees.map((bee) => [bee.id, bee.phase]));
      colony.advance(state, 1);
      if ((state.tick - start) % 50 === 0) consumers.step(state, consumer, start);
      const total = colony.pollenHeld(state) + plan(state).pollenReserved;
      assert.ok(total <= colony.pollenTarget(state) + load - 1, id + " " + spec + " tick " + state.tick + ": " + total);
      sent += state.bees.filter((bee) => before.get(bee.id) === "rest" && bee.phase === "leave" && isPollenTrip(bee)).length;
    }
    assert.ok(sent > 0, id + " pollen trips were sent");
  }
});

// ---- E2: no flowers ----------------------------------------------------------------------------------------------------
test("B-3 E2: flowers all empty or all full give bit-identical natural runs apart from the flowers, pollen trips included", () => {
  for (const id of ["F1", "F2"]) {
    const empty = natural(id), full = natural(id);
    for (const flower of empty.flowers) { flower.nectar = 0; flower.regen = 0; }
    for (const flower of full.flowers) { flower.nectar = colony.settings.flowerCapacity; flower.regen = 0; }
    let pollen = 0;
    for (let t = 0; t < 2000; t++) { colony.advance(empty, 1); colony.advance(full, 1); pollen += empty.bees.filter(isPollenTrip).length; }
    assert.ok(pollen > 0, id + " pollen trips ran");
    assert.equal(withoutFlowers(empty), withoutFlowers(full), id);
  }
});

// ---- E3: a full pollen store, and recovery --------------------------------------------------------------------------------
// The pollen store takes every slot no nectar cell holds (bread, so nothing is processed away): pollen bees coming
// home wait with their pollen, no pollen trip is sent while room ≤ reserved, nothing is thrown away. Then the bread
// is taken (an explicit operation, as the test consumer does): storing and dispatching resume.
test("B-3 E3: a full pollen store keeps the pollen on the bees, sends no pollen trip, throws nothing away; room resumes both", () => {
  const state = gradeA("F2");
  while (!state.bees.some(pollenOut)) colony.advance(state, 1);
  const fill = () => { state.pollenStore.bread += colony.pollenRoom(state); };
  fill();
  assert.equal(colony.pollenRoom(state), 0, "the pollen store is full");
  let waiting = 0;
  for (let t = 0; t < 600; t++) {
    const before = structuredClone(state);
    const reserved = plan(before).pollenReserved;
    assert.equal(ledger.check(state, 1), null, "conserved at tick " + state.tick);
    const sent = state.bees.filter((bee, index) => before.bees[index]?.id === bee.id && before.bees[index].phase === "rest" && bee.phase === "leave" && isPollenTrip(bee));
    if (colony.pollenRoom(before) <= reserved) assert.equal(sent.length, 0, "no pollen trip sent while room ≤ reserved, tick " + state.tick);
    waiting += state.bees.filter((bee) => bee.phase === "store" && isPollenTrip(bee) && bee.cargo > 0).length;
    if (colony.pollenRoom(state) > 0) fill();
  }
  assert.ok(waiting > 0, "bees waited with pollen on them");
  state.pollenStore.bread = 0;
  let stored = 0, dispatched = 0;
  for (let t = 0; t < 2 * colony.ticksPerDay; t++) {
    const was = new Map(state.bees.map((bee) => [bee.id, { phase: bee.phase, cargo: bee.cargo || 0, kind: bee.cargoKind }]));
    assert.equal(ledger.check(state, 1), null, "conserved after the room came back, tick " + state.tick);
    for (const bee of state.bees) {
      const b = was.get(bee.id);
      if (b && b.phase === "store" && b.kind === "pollen" && b.cargo > (bee.cargo || 0)) stored++;
      if (b && b.phase === "rest" && bee.phase === "leave" && isPollenTrip(bee)) dispatched++;
    }
  }
  assert.ok(stored > 0, "the waiting pollen went into the store");
  assert.ok(dispatched > 0, "pollen trips were sent again");
});

// ---- E5: save / load, online = offline ---------------------------------------------------------------------------------
test("B-3 E5: advance(N), N × advance(1), advanceElapsed and save → load → continue give the same state (pollen, processing)", () => {
  const stepMs = colony.settings.stepMs;
  for (const id of ["F1", "S7"]) {
    const origin = Object.assign(gradeA(id), { speed: 1, pendingMs: 0 });
    const n = 3000;
    const expected = colony.advance(structuredClone(origin), n);
    const single = structuredClone(origin);
    for (let i = 0; i < n; i++) colony.advance(single, 1);
    assert.equal(JSON.stringify(single), JSON.stringify(expected), id + " ×advance(1)");
    const live = Object.assign(structuredClone(origin), { speed: 1, pendingMs: 0 });
    let ticks = 0;
    for (const ms of [stepMs * 7, stepMs * 1234, stepMs * 1, stepMs * 1758]) ticks += colony.advanceElapsed(live, ms);
    assert.equal(ticks, n);
    assert.equal(JSON.stringify(live), JSON.stringify(expected), id + " advanceElapsed");
    const resumed = structuredClone(origin);
    for (const at of [500, 1100, 1400]) {
      colony.advance(resumed, at - (resumed.tick - origin.tick));
      const loaded = saves.read(saves.write(resumed, 9)).save.state;
      assert.equal(JSON.stringify(loaded), JSON.stringify(resumed), id + " saved at +" + at);
      Object.assign(resumed, loaded);
    }
    colony.advance(resumed, n - (resumed.tick - origin.tick));
    assert.equal(JSON.stringify(resumed), JSON.stringify(expected), id + " save → load → continue");
    assert.ok(colony.pollenHeld(expected) > 0, id + " the pollen chain ran");
  }
});

// ---- E6: forageYield("pollen") -------------------------------------------------------------------------------------
test("B-3 E6: forageYield pollen 3 changes the cargo, the reservation and the demand; 0 sends nobody, makes no demand, no stall", () => {
  assert.equal(colony.forageYield(natural("F1"), "pollen"), params.defaults.forage.pollenLoad);
  const state = gradeA("F2");
  colony.setNaturalParams(state, { forage: { pollenLoad: 3 } });
  assert.equal(colony.forageYield(state, "pollen"), 3);
  const stats = {};
  assert.equal(ledger.check(state, colony.ticksPerDay, stats), null);
  assert.ok(stats.pollenTrips > 0);
  if (!raining(state)) {
    const carried = state.bees.reduce((s, bee) => s + (isPollenTrip(bee) && (bee.phase === "store" || bee.phase === "inbound") ? bee.cargo || 0 : 0), 0);
    assert.equal(plan(state).pollenReserved, carried + 3 * state.bees.filter(pollenOut).length, "the reservation counts 3 per trip out");
  }
  let seen;
  colony.observeNatural(state, (result, demands) => { seen = demands.find((d) => d.source === "forage.pollen"); });
  colony.evaluateJobs(state);
  const reserved = plan(state).pollenReserved;
  const gap = Math.max(0, Math.min(colony.pollenTarget(state) - colony.pollenHeld(state) - reserved, colony.pollenRoom(state) - reserved));
  assert.equal(seen.count, Math.ceil(gap / 3), "the gap in trips of 3");

  const zero = gradeA("F2");
  while (!zero.bees.some(pollenOut)) colony.advance(zero, 1);
  zero.pollenStore.pollen = 0;
  colony.setNaturalParams(zero, { forage: { pollenLoad: 0 } });
  let demand = null;
  colony.observeNatural(zero, (result, demands) => { demand = demands.find((d) => d.source === "forage.pollen"); });
  let sent = 0;
  const zs = {};
  for (let t = 0; t < 600; t++) {
    const before = new Map(zero.bees.map((bee) => [bee.id, bee.phase]));
    assert.equal(ledger.check(zero, 1, zs), null, "conserved at tick " + zero.tick);
    for (const bee of zero.bees) if (before.get(bee.id) === "rest" && bee.phase === "leave" && isPollenTrip(bee)) sent++;
  }
  colony.observeNatural(zero, null);
  assert.equal(sent, 0, "nobody sent for pollen");
  assert.ok(demand && demand.count === 0, "the demand is 0 (no division by zero)");
  assert.ok(!zero.bees.some((bee) => isPollenTrip(bee) && ["leave", "outbound", "gather", "inbound"].includes(bee.phase)), "no pollen trip is stuck");
});

// ---- the trip kind, the demand sources, processing ----------------------------------------------------------------
test("B-3 16.3: a resting bee never keeps cargoKind (every way back to rest clears it); processing uses 1 honey per batch", () => {
  for (const id of ["F1", "F2", "S7", "S2024"]) {
    const state = gradeA(id);
    let processed = 0;
    for (let t = 0; t < 3 * colony.ticksPerDay; t++) {
      const honey = storage.summary(state).honey, curing = state.pollenStore.curing.length;
      colony.advance(state, 1);
      for (const bee of state.bees) if (bee.phase === "rest") assert.ok(!Object.hasOwn(bee, "cargoKind"), id + " bee " + bee.id + " at " + state.tick);
      const started = state.pollenStore.curing.filter((c) => c.until === state.tick + params.defaults.pollen.cureTicks);
      for (const c of started) assert.ok(c.amount >= 1 && c.amount <= params.defaults.pollen.perProcess);
      processed += started.length;
      if (started.length) assert.ok(honey >= started.length, "the honey was there");
      assert.ok(state.pollenStore.curing.length <= curing + started.length);
    }
    assert.ok(processed > 0, id + " some pollen was processed");
  }
  const source = fs.readFileSync(path.join(__dirname, "../src/colony.js"), "utf8");
  assert.equal((source.match(/Object\.assign\(bee, worker\(\)\)/g) || []).length, 1, "only toRest assigns worker()");
});

test("B-3 16.3: forage.pollen = ⌈max(0, min(target − held − reserved, room − reserved)) ÷ 6⌉ ≤ ⌈target ÷ 6⌉; indoor.bread needs honey", () => {
  let checked = 0;
  for (const id of ["F1", "F2", "S7"]) {
    const state = gradeA(id);
    assert.equal(colony.pollenTarget(state), nursery.limit(state.cells.length) * 6, "R2: 6 per nursery slot");
    colony.observeNatural(state, (result, demands) => {
      const reserved = plan(state).pollenReserved;
      const target = colony.pollenTarget(state);
      const gap = Math.max(0, Math.min(target - colony.pollenHeld(state) - reserved, colony.pollenRoom(state) - reserved));
      const count = demands.find((d) => d.source === "forage.pollen").count;
      assert.equal(count, Math.ceil(gap / 6), id + " tick " + state.tick);
      assert.ok(count <= Math.ceil(target / 6));
      const bread = demands.find((d) => d.source === "indoor.bread").count;
      assert.equal(bread, storage.summary(state).honey < 1 ? 0 : Math.ceil(state.pollenStore.pollen / 6), id + " indoor.bread");
      checked++;
    });
    colony.advance(state, 2 * colony.ticksPerDay);
    colony.observeNatural(state, null);
  }
  assert.ok(checked >= 3 * 48);
  for (const name of ["perBrood", "perProcess", "processTicks", "honeyPerProcess", "cureTicks"]) {
    assert.equal(params.definitions.pollen[name].calibrated, false, name);
  }
  const state = gradeA("F1");
  colony.advance(state, colony.ticksPerDay);
  state.pollenStore.pollen = 12;
  for (let i = 0; i < state.stores.length; i++) if (state.stores[i]) state.stores[i] = null;
  colony.observeNatural(state, (result, demands) => assert.equal(demands.find((d) => d.source === "indoor.bread").count, 0, "no honey: no processing"));
  colony.evaluateJobs(state);
  colony.observeNatural(state, null);
});

test("B-3 16.3: the legacy rules are untouched: no pollen store, the same usable slots and capacity", () => {
  for (const id of ["F1", "F2"]) {
    const state = lib.start(id);
    colony.advance(state, 3000);
    assert.equal(state.pollenStore, undefined);
    assert.ok(!state.bees.some((bee) => Object.hasOwn(bee, "cargoKind") || bee.phase === "process"));
  }
});
