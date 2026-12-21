"use strict";
// GAME-039-B-1: the natural rules (stepNatural with the job controller). 07 任務單 D2, D4, 第五節, 第七節.
const test = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");
const lib = require("../tools/sim/lib.js");
const ledger = require("../tools/sim/ledger.js");

const natural = (id) => colony.upgradeToNatural(lib.start(id));
const strip = (bee) => { const { job, jobSince, jobDebt, satiety, weakUntil, ...rest } = bee; return rest; };
const NEW_TOP = ["rulesVersion", "naturalSince", "transitionGraceUntil", "resources", "cellStates", "jobs"];

// ---- D2: the switch -------------------------------------------------------------------------------------------
test("B-1 D2: the switch keeps every nectar, honey and water unit (carried ones too) and every bee's trip", () => {
  for (const id of ["F1", "F2", "S7", "S2024"]) {
    const before = lib.start(id);
    const after = colony.upgradeToNatural(structuredClone(before));
    // B-2 (09 任務單 3.1, 第九節 4): the flowers are scenery under the natural rules, outside the nectar ledger; they
    // stay as they were (the key loop below). So the totals are compared without the flowers on both sides.
    assert.deepEqual(ledger.totals(after, false), ledger.totals(before, false), id);
    assert.deepEqual(after.bees.map(strip), before.bees.map(strip), id + ": no bee is interrupted");
    for (const key of Object.keys(before)) if (!NEW_TOP.includes(key) && key !== "bread" && key !== "stats") {
      if (key === "brood" || key === "queen" || key === "bees") continue; // sparse natural defaults (039-0); bees above
      assert.deepEqual(after[key], before[key], id + " " + key);
    }
    for (const bee of after.bees) assert.equal(bee.job, colony.jobOfPhase(bee), id + " bee " + bee.id + " job by its phase");
  }
});

// D2 ③ as it can hold (see the B1 report): one tick after the switch, every bee that was on its way (not resting
// or fanning, the two phases both rule sets hand out again) is in the same phase as in the legacy tick, and the
// resource totals are the same. Bees that were idle may take different new work: legacy re-deals every 48 ticks,
// the controller every 50.
test("B-1 D2: one tick after the switch, bees on their way keep the legacy phase and the totals match", () => {
  let checked = 0;
  for (const id of ["F1", "F2", "S7", "S2024"]) {
    for (let extra = 0; extra < 150; extra += 7) {
      const legacy = lib.start(id);
      colony.advance(legacy, extra);
      const pre = structuredClone(legacy);
      const switched = colony.upgradeToNatural(structuredClone(legacy));
      colony.advance(legacy, 1);
      colony.advance(switched, 1);
      // B-2: without the flowers (scenery under the natural rules). A trip that finished gathering in this tick took
      // forageYield from the field under the natural rules, min(load, flower) from its flower under legacy: the
      // totals differ by exactly that.
      let picked = 0;
      pre.bees.forEach((bee, index) => {
        if (bee.phase === "gather" && !colony.isWaterTarget(bee.target) && switched.bees[index].phase === "inbound") {
          picked += switched.bees[index].cargo - legacy.bees[index].cargo;
        }
      });
      const [s, l] = [ledger.totals(switched, false), ledger.totals(legacy, false)];
      assert.deepEqual({ q: s.q - picked, w: s.w }, l, id + " +" + extra);
      pre.bees.forEach((bee, index) => {
        if (bee.phase === "rest" || bee.phase === "fan") return;
        assert.equal(switched.bees[index].phase, legacy.bees[index].phase, id + " +" + extra + " bee " + bee.id + " " + bee.phase);
        checked++;
      });
    }
  }
  assert.ok(checked > 100, "bees checked: " + checked);
});

// ---- conservation in the closed loop (第七節 2, 停止條件 8) ------------------------------------------------------
test("B-1: nectar, honey and water are conserved tick by tick under the natural rules (and the ledger under legacy)", () => {
  for (const id of ["F1", "S7"]) {
    assert.equal(ledger.check(natural(id), 1200 * 2), null, id + " natural");
    assert.equal(ledger.check(lib.start(id), 1200), null, id + " legacy (the ledger itself)");
  }
});

// ---- determinism and order -----------------------------------------------------------------------------------
test("B-1: the natural rules replay exactly, and an evaluation does not depend on the order of state.bees", () => {
  const a = colony.advance(natural("F2"), 3000);
  const b = colony.advance(natural("F2"), 3000);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const state = colony.advance(natural("F1"), 1234);
  const one = structuredClone(state), two = structuredClone(state);
  two.bees.reverse();
  colony.evaluateJobs(one);
  colony.evaluateJobs(two);
  const jobsOf = (s) => Object.fromEntries(s.bees.map((bee) => [bee.id, [bee.job, bee.jobSince, bee.jobDebt]]));
  assert.deepEqual(jobsOf(two), jobsOf(one));
  assert.deepEqual(two.jobs, one.jobs);
});

// ---- D4 / 第五節: the save -------------------------------------------------------------------------------------
test("B-1 D4: a natural save stays unsupportedRules for the game, and its state is a valid natural state", () => {
  const state = colony.advance(natural("F1"), 777);
  const result = saves.read(saves.write(state, 9));
  assert.equal(result.kind, "unsupportedRules");
  assert.ok(saves.validNaturalState(result.save.state));
  assert.ok(Array.isArray(state.jobs.lastJob) && Array.isArray(state.jobs.ripenSince));
});

// Save → load → run equals run, at the evaluation tick and one tick either side (D4: lastJob, order, ripenSince,
// queenSince included: the whole state is compared, nothing excluded).
test("B-1 第五節: save and load anywhere, including the evaluation tick ± 1, then run: the same colony", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const base = natural(id);
    const firstEval = Math.ceil((base.tick + 1) / 50) * 50;
    for (const at of [firstEval - 1, firstEval, firstEval + 1, firstEval + 50 * 30 - 1, firstEval + 50 * 30, firstEval + 50 * 30 + 1, base.tick + 4321]) {
      const state = colony.advance(structuredClone(base), at - base.tick);
      const raw = saves.write(state, 9);
      const loaded = saves.read(raw).save.state;
      assert.ok(saves.validNaturalState(loaded), id + " @" + at);
      colony.advance(state, 1300);
      colony.advance(loaded, 1300);
      assert.equal(JSON.stringify(loaded), JSON.stringify(state), id + " @" + at);
    }
  }
});

test("B-1 D4: validNaturalState refuses broken job fields", () => {
  const good = colony.advance(natural("F1"), 2000);
  assert.ok(saves.validNaturalState(good));
  const broken = [
    (s) => { s.jobs.order.forage.push(999999); },
    (s) => { const bee = s.bees.find((b) => b.job === "nurse" || b.job === "indoor"); s.jobs.order.forage.push(bee.id); },
    (s) => { const bee = s.bees.find((b) => b.job); bee.jobDebt = (bee.jobDebt ?? 0) + 1; },
    (s) => { const bee = s.bees.find((b) => b.job); bee.job = "build"; },
    (s) => { s.jobs.lastJob = [[s.bees.find((b) => b.job).id, "forage"]]; },
    (s) => { s.jobs.ripenSince = [[s.stores.length, s.tick]]; },
    (s) => { s.jobs.ripenSince = [[3, s.tick], [1, s.tick]]; },
    (s) => { s.jobs.queenSince = s.tick + 1; },
    (s) => { s.jobs.categories.nurse.direction = 2; },
    (s) => { delete s.jobs.categories.build; },
    (s) => { s.jobs.extra = 1; },
    (s) => { s.jobs.at = s.tick + 1; },
  ];
  broken.forEach((breakIt, index) => {
    const state = structuredClone(good);
    breakIt(state);
    assert.equal(saves.validNaturalState(state), false, "case " + index);
  });
});

// ---- the controller is really in charge ----------------------------------------------------------------------
test("B-1: work follows bee.job: field trips only by forage bees, fanning by indoor bees, meals by nurse bees", () => {
  const state = natural("F2");
  const seen = { forage: 0, indoor: 0, nurse: 0 };
  const startedBy = new Map();
  for (let t = 0; t < 1200 * 3; t++) {
    const before = new Map(state.bees.map((bee) => [bee.id, bee.phase]));
    colony.advance(state, 1);
    for (const bee of state.bees) {
      const was = before.get(bee.id);
      if (was === "rest" && bee.phase === "leave") { assert.equal(bee.job, "forage", "leave " + bee.id); seen.forage++; }
      if (was === "rest" && bee.phase === "fan") { assert.equal(bee.job, "indoor", "fan " + bee.id); seen.indoor++; }
      if (was === "rest" && bee.phase === "haul") { assert.equal(bee.job, "nurse", "haul " + bee.id); seen.nurse++; }
      startedBy.set(bee.id, bee.job);
    }
  }
  assert.ok(seen.forage > 0 && seen.indoor > 0 && seen.nurse > 0, JSON.stringify(seen));
});
