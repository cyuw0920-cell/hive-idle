"use strict";
// GAME-039-B-4 B1-A: worker satiety, meals and the transition starvation (11 任務單第四版 3.1～3.7, 21 號指令 三 B1-A 1).
// States marked (synthetic) are set by hand (a shortened grace, cleared honey, a forced satiety or meal): R025 never
// reaches the 3-day threshold on its own (B0c), so the starvation chain is tested this way.
const test = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const params = require("../src/colony-params.js");
const storage = require("../src/hive-storage.js");
const saves = require("../src/save.js");
const ledger = require("../tools/sim/ledger.js");
const N = require("../tools/sim/natural.js");

const S = params.defaults.satiety;
const day = colony.ticksPerDay;
const starveTicks = S.starveDeathDays * day;
const gradeA = (id) => colony.upgradeToNatural(N.gradeA(id).state);
const honey = (state) => storage.summary(state).honey;
// (synthetic) helpers
const pastGrace = (state) => { state.transitionGraceUntil = state.tick; return state; };
const clearStores = (state) => { state.stores.forEach((room, index) => { state.stores[index] = null; }); return state; };
const beeOf = (state, id) => state.bees.find((bee) => bee.id === id);
const young = (state, bee) => bee.lifespanTicks - (state.tick - bee.bornAt) > 2 * day;
const forceMeal = (state, bee) => {
  delete bee.rest; delete bee.cargoKind;
  Object.assign(bee, { phase: "eat", elapsed: 0, target: null, cargo: 0, eat: { ticks: S.eatTicks, started: state.tick } });
};
// state.events keeps the latest 12: count the hunger entries of one tick
const starveEvents = (state, tick = state.tick) => state.events.filter((event) => event.tick === tick && event.text.includes("餓死"));
const withoutEvents = (state) => { const { events, ...rest } = state; return JSON.stringify(rest); };

test("B-4 params: R025 and the transition values in colony-params, all calibrated: false, from B0c", () => {
  const defs = params.definitions.satiety;
  const want = { decayTicks: 69, restorePerMeal: 70, seekBelow: 30, honeyPerMeal: 1, eatTicks: 15, initSpread: 30, starveDeathDays: 3,
    queenStarveMultiplierPermille: 2500 };
  for (const [key, value] of Object.entries(want)) {
    assert.equal(defs[key].value, value, key);
    assert.equal(defs[key].calibrated, false, key);
    assert.match(defs[key].source, /B0c 暫選／過渡/, key);
  }
  assert.equal(starveTicks, 3600);
  assert.ok(!("seekJitter" in defs) && !("eatCargo" in defs), "no seekJitter, no #4");
  assert.throws(() => colony.setNaturalParams(gradeA("F1"), { satiety: { decayTicks: 0 } }), /satiety params/);
});

// ---- 3.1 decay, 3.3 meals --------------------------------------------------------------------------------------------
test("B-4 3.1: −1 on each decay event awake, asleep only on every third event (×1/3); a meal ends with +restorePerMeal", () => {
  const state = gradeA("F1");
  let awake = 0, sleepEvents = 0, sleepDrops = 0, meals = 0;
  for (let t = 0; t < 4 * day; t++) {
    const before = new Map(state.bees.map((bee) => [bee.id, { satiety: bee.satiety, phase: bee.phase }]));
    colony.advance(state, 1);
    const tick = state.tick;
    for (const bee of state.bees) {
      const was = before.get(bee.id);
      if (!was) continue;
      const event = (tick + bee.id) % S.decayTicks === 0;
      // sleep starts and ends only in updateStamina, before the decay: the phase after the tick is the one it saw
      const asleep = bee.phase === "sleep";
      const had = was.satiety ?? S.max; // a bee born under the natural rules has no satiety until its first event (= max)
      const drops = event && (!asleep || Math.floor((tick + bee.id) / S.decayTicks) % 3 === 0) && had > 0 ? 1 : 0;
      if (event && asleep) { sleepEvents++; sleepDrops += drops; } else if (event) awake += drops;
      const ended = was.phase === "eat" && bee.phase !== "eat";
      if (ended) meals++;
      assert.equal(bee.satiety ?? S.max, ended ? Math.min(S.max, had - drops + S.restorePerMeal) : had - drops, "bee " + bee.id + " tick " + tick);
    }
  }
  assert.ok(awake > 1000 && sleepEvents > 50, [awake, sleepEvents].join());
  const share = sleepDrops / sleepEvents;
  assert.ok(share > 0.25 && share < 0.42, "asleep: about one event in three costs a point (" + share + ")");
  assert.ok(meals > 0, "meals happened");
});

test("B-4 3.3: a hungry idle bee pays 1 honey when its meal starts; eatTicks later it is back at rest, restored; no honey: no meal", () => {
  const origin = gradeA("F1");
  colony.advance(origin, day);
  let found = null;
  for (const candidate of origin.bees.filter((bee) => bee.phase === "rest" && bee.elapsed >= 0 && bee.stamina > 50)) {
    const hungry = structuredClone(origin);
    beeOf(hungry, candidate.id).satiety = 10;
    colony.advance(hungry, 1);
    if (beeOf(hungry, candidate.id).phase === "eat") { found = candidate.id; break; }
  }
  assert.ok(found !== null, "an idle bee starts a meal");
  const fed = structuredClone(origin), twin = structuredClone(origin);
  beeOf(fed, found).satiety = 10;
  beeOf(twin, found).satiety = 40;
  colony.advance(fed, 1);
  colony.advance(twin, 1);
  const bee = beeOf(fed, found);
  assert.deepEqual(bee.eat, { ticks: S.eatTicks, started: fed.tick });
  assert.equal(honey(twin) - honey(fed), S.honeyPerMeal, "paid at the start");
  const job = bee.job;
  colony.advance(fed, S.eatTicks - 1);
  assert.equal(beeOf(fed, found).phase, "eat", "still eating at +" + (S.eatTicks - 1));
  colony.advance(fed, 1);
  const after = beeOf(fed, found);
  assert.equal(after.phase, "rest");
  assert.equal(after.eat, undefined);
  assert.ok(after.satiety >= 10 + S.restorePerMeal - 1 && after.satiety <= 10 + S.restorePerMeal, String(after.satiety));
  assert.equal(after.job, job, "the meal keeps the job");
  // no honey: the same bee does not start, nothing is spent
  const empty = clearStores(structuredClone(origin));
  beeOf(empty, found).satiety = 10;
  colony.advance(empty, 1);
  assert.notEqual(beeOf(empty, found).phase, "eat");
  assert.equal(honey(empty), 0);
  assert.ok(!empty.bees.some((b) => b.phase === "eat"), "no meal without honey");
});

// ---- 3.5 starvation ---------------------------------------------------------------------------------------------------
test("B-4 3.5: 3,599 ticks at 0 lives, 3,600 dies (once, logged as hunger); a bee eating is never judged; its meal ends the spell", () => {
  const origin = clearStores(pastGrace(gradeA("F1"))); // (synthetic) no honey: nobody can eat
  colony.advance(origin, 50);
  const target = origin.bees.find((bee) => bee.phase !== "eat" && young(origin, bee));
  assert.ok(target);
  const at = (since) => { const s = structuredClone(origin); const bee = beeOf(s, target.id); bee.satiety = 0; bee.zeroSince = s.tick + 1 - since; return s; };
  const short = at(starveTicks - 1);
  colony.advance(short, 1);
  assert.ok(beeOf(short, target.id), "3,599: alive");
  colony.advance(short, 1);
  assert.equal(beeOf(short, target.id), undefined, "3,600 on the next tick");
  const exact = at(starveTicks);
  colony.advance(exact, 1);
  assert.equal(beeOf(exact, target.id), undefined, "3,600: dead");
  const diedAt = exact.tick;
  assert.equal(starveEvents(exact).length, 1, "one hunger entry");
  colony.advance(exact, 100);
  assert.ok(!exact.events.some((event) => event.tick > diedAt && event.text.includes("餓死")), "logged once");
  // eating: long past the threshold, still alive; the meal's end clears zeroSince
  const eating = structuredClone(origin);
  const eater = eating.bees.find((bee) => bee.phase === "rest" && young(eating, bee));
  forceMeal(eating, eater);
  Object.assign(eater, { satiety: 0, zeroSince: eating.tick - 5000 });
  colony.advance(eating, 1);
  assert.equal(beeOf(eating, eater.id).phase, "eat", "not judged while eating");
  colony.advance(eating, S.eatTicks);
  const fed = beeOf(eating, eater.id);
  assert.ok(fed && fed.phase !== "eat" && fed.satiety >= S.restorePerMeal - 1 && fed.zeroSince === undefined);
  colony.advance(eating, day);
  assert.ok(beeOf(eating, eater.id), "alive a day later");
});

test("B-4 D-4-12: the grace — (a) no zeroSince inside it, (b) a bee still at 0 counts from its end, a later one from its own 0, (c) a save inside it reads back, (d) a meal at its end", () => {
  // (a)
  const inside = clearStores(gradeA("F1"));
  assert.ok(inside.transitionGraceUntil > inside.tick + 300);
  for (const bee of inside.bees.slice(0, 5)) bee.satiety = 0;
  colony.advance(inside, 300);
  assert.ok(inside.bees.every((bee) => bee.zeroSince === undefined), "(a) not recorded in the grace");
  assert.ok(!inside.events.some((event) => event.text.includes("餓死")));
  // (b)
  const ends = clearStores(gradeA("F1")); // (synthetic) the grace moved close
  ends.transitionGraceUntil = ends.tick + 10;
  const zero = ends.bees.find((bee) => young(ends, bee)), later = ends.bees.find((bee) => bee !== zero && young(ends, bee));
  zero.satiety = 0; later.satiety = 1;
  colony.advance(ends, 9);
  assert.equal(beeOf(ends, zero.id).zeroSince, undefined);
  colony.advance(ends, 1);
  assert.equal(beeOf(ends, zero.id).zeroSince, ends.transitionGraceUntil, "(b) from the grace's end");
  let reached = null;
  for (let t = 0; t < 3 * S.decayTicks + 1 && reached === null; t++) {
    colony.advance(ends, 1);
    if (beeOf(ends, later.id).satiety === 0) reached = ends.tick;
  }
  assert.equal(beeOf(ends, later.id).zeroSince, reached, "(b) a bee reaching 0 after the grace counts from then");
  // (c)
  const saved = clearStores(gradeA("F2"));
  saved.transitionGraceUntil = saved.tick + 20;
  const z = saved.bees.find((bee) => young(saved, bee));
  z.satiety = 0;
  const m = saved.bees.find((bee) => bee !== z && bee.phase === "rest" && young(saved, bee));
  forceMeal(saved, m); m.satiety = 0;
  colony.advance(saved, 5);
  const loaded = saves.read(saves.write(saved, 9)).save.state;
  assert.ok(saves.validNaturalState(loaded));
  assert.equal(JSON.stringify(loaded), JSON.stringify(saved), "(c) read back as saved");
  colony.advance(saved, 30);
  colony.advance(loaded, 30);
  assert.equal(JSON.stringify(loaded), JSON.stringify(saved), "(c) and continues the same");
  assert.equal(beeOf(loaded, z.id).zeroSince, loaded.transitionGraceUntil);
  // (d)
  const meal = clearStores(gradeA("F1"));
  meal.transitionGraceUntil = meal.tick + 3;
  const d = meal.bees.find((bee) => bee.phase === "rest" && young(meal, bee));
  forceMeal(meal, d); d.satiety = 0;
  colony.advance(meal, 5);
  assert.equal(beeOf(meal, d.id).phase, "eat", "(d) still eating past the grace's end");
  colony.advance(meal, S.eatTicks);
  const after = beeOf(meal, d.id);
  assert.ok(after.phase !== "eat" && after.satiety > 0 && after.zeroSince === undefined, "(d) the meal ends with no spell");
});

// ---- 3.5 the twin: starving = dying of old age, bee state by bee state -------------------------------------------------
test("B-4 3.5: in 18 bee states a starved bee leaves exactly what the same bee dying of old age leaves (now and a day later)", () => {
  const kinds = {
    inboundCargo: (b) => b.phase === "inbound" && b.cargo > 0 && b.cargoKind !== "pollen" && !colony.isWaterTarget(b.target),
    inboundPollen: (b) => b.phase === "inbound" && b.cargo > 0 && b.cargoKind === "pollen",
    outbound: (b) => b.phase === "outbound",
    gather: (b) => b.phase === "gather",
    leave: (b) => b.phase === "leave",
    sleepOutside: (b) => b.phase === "sleep" && b.sleep.outside,
    sleepInside: (b) => b.phase === "sleep" && !b.sleep.outside,
    storeWalk: (b) => b.phase === "store" && b.store?.stage !== "wait" && b.cargo > 0,
    storeReserved: (b) => b.phase === "store" && Number.isInteger(b.store?.cell) && b.cargo > 0,
    storeWait: (b) => b.phase === "store" && b.store?.stage === "wait" && b.cargo > 0,
    unloadWater: (b) => b.phase === "unload",
    receiveWater: (b) => b.phase === "receive",
    haulCarrying: (b) => b.phase === "haul" && b.haul.picked,
    haulApproach: (b) => b.phase === "haul" && !b.haul.picked,
    fan: (b) => b.phase === "fan",
    process: (b) => b.phase === "process",
    rest: (b) => b.phase === "rest",
    eating: (b) => b.phase === "eat",
  };
  const captured = {};
  for (const id of ["F1", "F2", "S2024", "S42", "S1"]) {
    const s = gradeA(id);
    if (id === "F2") { // (synthetic) a full store and one bee waiting with a load that has nowhere to go
      for (let i = 0; i < s.cells.length; i++) { const room = storage.roomAt(s, i); if (room <= 0) continue; if (!s.stores[i]) s.stores[i] = { honey: room, fresh: [] }; else s.stores[i].honey += room; }
      const comb = require("../src/comb-walk.js"), bee = s.bees.find((b) => b.phase === "rest");
      delete bee.rest; Object.assign(bee, { phase: "store", elapsed: 0, target: 0, cargo: colony.settings.load, pose: comb.entrancePose(s.hive3d.cells, 0) });
      bee.store = { stage: "wait", cell: null, since: s.tick };
    }
    for (let t = 0; t < 4 * day && Object.keys(kinds).some((k) => !captured[k]); t++) {
      if (id === "S2024" && !captured.sleepOutside) { const g = s.bees.find((x) => x.phase === "gather" && x.stamina > 1); if (g) g.stamina = 1; } // (synthetic)
      if (!captured.eating && t === day) for (const bee of s.bees) if (bee.phase === "rest") bee.satiety = Math.min(bee.satiety, 5); // (synthetic) hungry
      colony.advance(s, 1);
      for (const [k, f] of Object.entries(kinds)) if (!captured[k]) { const bee = s.bees.find(f); if (bee) captured[k] = { from: id, id: bee.id, state: structuredClone(s) }; }
    }
  }
  if (!captured.inboundPollen) { // (synthetic) a nectar trip turned into a pollen one
    const c = captured.inboundCargo, s = structuredClone(c.state); beeOf(s, c.id).cargoKind = "pollen"; captured.inboundPollen = { ...c, state: s, synthetic: true };
  }
  if (!captured.process) { // (synthetic) an idle bee put to processing, raw pollen in store
    const c = captured.rest, s = structuredClone(c.state), bee = beeOf(s, c.id);
    delete bee.rest; Object.assign(bee, { phase: "process", elapsed: 0, target: null, cargo: 0, process: { ticks: params.defaults.pollen.processTicks } });
    if (!(s.pollenStore.pollen > 0)) s.pollenStore.pollen = 6;
    captured.process = { ...c, state: s, synthetic: true };
  }
  assert.deepEqual(Object.keys(kinds).filter((k) => !captured[k]), [], "every state captured");
  for (const [k, c] of Object.entries(captured)) {
    const make = (cause) => {
      const s = pastGrace(structuredClone(c.state)); // (synthetic) past the grace
      const bee = beeOf(s, c.id);
      bee.satiety = 0; bee.zeroSince = s.tick + 1 - starveTicks;
      if (cause === "age") bee.lifespanTicks = s.tick + 1 - bee.bornAt;
      return s;
    };
    const A = make("age"), B = make("starve");
    const label = k + " (" + c.from + (c.synthetic ? ", synthetic" : "") + ")";
    const statsB = {};
    assert.equal(ledger.check(A, 1, {}), null, label + " ledger A");
    assert.equal(ledger.check(B, 1, statsB), null, label + " ledger B");
    if (k === "eating") { // a meal protects: the old-age twin dies, the starving one does not
      assert.ok(beeOf(B, c.id), label);
      assert.equal(starveEvents(B).length, 0, label);
      continue;
    }
    assert.equal(beeOf(B, c.id), undefined, label + " starved");
    assert.equal(withoutEvents(A), withoutEvents(B), label + " same as old age");
    assert.equal(starveEvents(B).length, 1, label + " one hunger entry");
    assert.equal(starveEvents(A).length, 0, label + " old age is not hunger");
    assert.ok(!Object.values(B.jobs.order).some((ids) => ids.includes(c.id)) && !B.jobs.lastJob.some(([id]) => id === c.id), label + " jobs lists");
    assert.ok(saves.validNaturalState(saves.read(saves.write(B, 9)).save.state), label + " save");
    assert.equal(ledger.check(A, day, {}), null, label + " ledger A +1 day");
    assert.equal(ledger.check(B, day, statsB), null, label + " ledger B +1 day");
    assert.equal(withoutEvents(A), withoutEvents(B), label + " a day later");
    const cargo = c.state.bees.find((b) => b.id === c.id);
    if (k === "inboundCargo") assert.equal(statsB.deathLoss >= cargo.cargo, true, label + " cargo lost with the bee");
  }
});

// ---- 3.4 seats and job changes -----------------------------------------------------------------------------------------
test("B-4 3.4 / D-4-13: a meal keeps the bee's job and the granted seats; a job change leaves satiety, zeroSince and the meal alone", () => {
  const state = gradeA("F2");
  colony.advance(state, 2 * day);
  for (const bee of state.bees) if (bee.phase === "rest") bee.satiety = Math.min(bee.satiety, 20); // (synthetic) meals soon
  let starts = 0, changes = 0;
  for (let t = 0; t < 2 * day; t++) {
    const jobs = new Map(state.bees.map((bee) => [bee.id, { job: bee.job, phase: bee.phase, satiety: bee.satiety, zeroSince: bee.zeroSince, eat: JSON.stringify(bee.eat) }]));
    const granted = JSON.stringify(Object.values(state.jobs.categories).map((c) => c.granted));
    colony.advance(state, 1);
    const evaluated = state.jobs.at === state.tick;
    if (!evaluated) assert.equal(JSON.stringify(Object.values(state.jobs.categories).map((c) => c.granted)), granted, "granted only at an evaluation");
    for (const bee of state.bees) {
      const was = jobs.get(bee.id);
      if (!was) continue;
      if (bee.phase === "eat" && was.phase !== "eat") { starts++; assert.equal(bee.job, was.job, "a meal starts in its job"); }
      if (!evaluated) assert.equal(bee.job, was.job, "the job changes only at an evaluation");
      else if (bee.job !== was.job) changes++;
    }
  }
  assert.ok(starts > 0, "meals started");
  // a job change by the controller alone (evaluateJobs on its own) touches no satiety, spell or meal
  let checked = 0;
  for (let h = 0; h < 48 && checked < 3; h++) {
    colony.advance(state, 50);
    const copy = structuredClone(state);
    const [zeroBee, eatBee] = copy.bees.filter((bee) => bee.phase === "rest");
    if (!eatBee) continue;
    Object.assign(zeroBee, { satiety: 0, zeroSince: copy.tick });
    forceMeal(copy, eatBee); eatBee.satiety = 3;
    const before = JSON.stringify(copy.bees.map((bee) => [bee.id, bee.satiety, bee.zeroSince ?? null, bee.eat ?? null, bee.phase, bee.elapsed]));
    const jobsBefore = copy.bees.map((bee) => bee.job).join();
    colony.evaluateJobs(copy);
    assert.equal(JSON.stringify(copy.bees.map((bee) => [bee.id, bee.satiety, bee.zeroSince ?? null, bee.eat ?? null, bee.phase, bee.elapsed])), before);
    if (copy.bees.map((bee) => bee.job).join() !== jobsBefore) checked++;
  }
  assert.ok(checked > 0 || changes > 0, "some job changed");
});

// ---- E5 determinism, with starvation ---------------------------------------------------------------------------------
test("B-4 E5: with bees starving, advance(N), N × advance(1), advanceElapsed and save → load → continue agree, deaths included", () => {
  const stepMs = colony.settings.stepMs;
  for (const id of ["F1", "S7"]) {
    const origin = Object.assign(clearStores(pastGrace(gradeA(id))), { speed: 1, pendingMs: 0 }); // (synthetic)
    for (const bee of origin.bees) if (bee.id % 2) { bee.satiety = 0; bee.zeroSince = origin.tick - (starveTicks - 400); } // half of them
    const n = 1500;
    const expected = colony.advance(structuredClone(origin), n);
    const alive = new Set(expected.bees.map((bee) => bee.id));
    const starved = origin.bees.filter((bee) => bee.zeroSince !== undefined && !alive.has(bee.id) && bee.lifespanTicks - (origin.tick - bee.bornAt) > n);
    assert.ok(starved.length > 0 && expected.bees.length > 0, id + " some starve (" + starved.length + "), the colony lives");
    const single = structuredClone(origin);
    for (let i = 0; i < n; i++) colony.advance(single, 1);
    assert.equal(JSON.stringify(single), JSON.stringify(expected), id + " ×advance(1)");
    const live = structuredClone(origin);
    let ticks = 0;
    for (const ms of [stepMs * 7, stepMs * 401, stepMs * 1, stepMs * (n - 409)]) ticks += colony.advanceElapsed(live, ms);
    assert.equal(ticks, n);
    assert.equal(JSON.stringify(live), JSON.stringify(expected), id + " advanceElapsed");
    const resumed = structuredClone(origin);
    let withZero = 0, withEat = 0;
    for (const at of [200, 399, 401, 700, 1100]) {
      colony.advance(resumed, at - (resumed.tick - origin.tick));
      const loaded = saves.read(saves.write(resumed, 9)).save.state;
      assert.ok(saves.validNaturalState(loaded), id + " valid at +" + at);
      assert.equal(JSON.stringify(loaded), JSON.stringify(resumed), id + " saved at +" + at);
      if (loaded.bees.some((bee) => bee.zeroSince !== undefined)) withZero++;
      if (loaded.bees.some((bee) => bee.phase === "eat")) withEat++;
      Object.assign(resumed, loaded);
    }
    colony.advance(resumed, n - (resumed.tick - origin.tick));
    assert.equal(JSON.stringify(resumed), JSON.stringify(expected), id + " save → load → continue");
    assert.ok(withZero > 0, id + " a save held zeroSince");
  }
});

// ---- 3.7 save whitelist -------------------------------------------------------------------------------------------------
test("B-4 3.7: validNaturalState refuses 10 broken satiety / meal states and takes 3 good ones (saveVersion unchanged)", () => {
  const base = gradeA("F1");
  colony.advance(base, day + 7);
  const rest = (s) => s.bees.find((bee) => bee.phase === "rest");
  const meal = (s, extra = {}) => { const b = rest(s); b.phase = "eat"; b.elapsed = 0; b.eat = { ticks: 15, started: s.tick, ...extra }; return b; };
  const broken = {
    zeroSinceWithSatiety: (s) => { const b = s.bees[0]; b.satiety = 5; b.zeroSince = s.tick - 1; },
    zeroSinceFuture: (s) => { const b = s.bees[0]; b.satiety = 0; b.zeroSince = s.tick + 1; },
    zeroSinceNotInteger: (s) => { const b = s.bees[0]; b.satiety = 0; b.zeroSince = 1.5; },
    satietyOver: (s) => { s.bees[0].satiety = S.max + 1; },
    satietyNegative: (s) => { s.bees[0].satiety = -1; },
    eatWithoutMeal: (s) => { rest(s).phase = "eat"; },
    mealWithoutEat: (s) => { rest(s).eat = { ticks: 15, started: s.tick }; },
    mealExtraKey: (s) => { meal(s, { from: "cargo" }); },
    mealElapsedOver: (s) => { meal(s).elapsed = 15; },
    mealWithCargo: (s) => { meal(s).cargo = 3; },
  };
  for (const [name, f] of Object.entries(broken)) { const s = structuredClone(base); f(s); assert.equal(saves.validNaturalState(s), false, name); }
  assert.ok(saves.validNaturalState(structuredClone(base)), "base");
  const goodEat = structuredClone(base); { const b = meal(goodEat); b.elapsed = 3; b.eat.started = goodEat.tick - 3; }
  assert.ok(saves.validNaturalState(goodEat), "a meal");
  const goodZero = structuredClone(base); Object.assign(goodZero.bees[0], { satiety: 0, zeroSince: goodZero.tick - 10 });
  assert.ok(saves.validNaturalState(goodZero), "a spell");
  assert.ok(saves.validNaturalState(saves.read(saves.write(goodEat, 9)).save.state), "a meal saved and read");
});

// ---- E1 ledger with meals ---------------------------------------------------------------------------------------------
test("B-4 E1: honey, nectar, pollen and water conserved tick by tick with meals paid at their start (F1, S42, 3 days)", () => {
  for (const id of ["F1", "S42"]) {
    const state = gradeA(id);
    colony.advance(state, day);
    for (const bee of state.bees) bee.satiety = Math.min(bee.satiety, 31 + (bee.id % 10)); // (synthetic) meals soon
    const stats = {};
    assert.equal(ledger.check(state, 3 * day, stats), null, id);
  }
});
