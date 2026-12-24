"use strict";
// GAME-039-B-1: the natural rules in a real closed loop (07 任務單第六節, 15.4, D5, D6). Not loaded by the game.
//
// run(state, options) advances a colony tick by tick (natural or legacy) and keeps
//   - one row per controller evaluation (natural only), with the same fields as tools/sim/plant.js, so the A5
//     metrics come from plant.newMetrics / collect / finish unchanged;
//   - the economy (population, births, nectar brought in, honey, water) for both rule sets, so natural can be put
//     side by side with legacy from the same start.
// Starts (15.4): grade A = F1, F2 and synthetic seeds warmed up under the LEGACY rules to the first tick with at
// least `gate.warmWorkers` workers; grade B = the 1-bee synthetic starts and small warm-ups (robustness only).
// The injections are the explicit state operations of the B0 report's table 4.
const colony = require("../../src/colony.js");
const jobs = require("../../src/colony-jobs.js");
const storage = require("../../src/hive-storage.js");
const nursery = require("../../src/nursery.js");
const consumers = require("./consumer.js");
const cureTicks = require("../../src/colony-params.js").defaults.pollen.cureTicks;
const lib = require("./lib.js");
const plant = require("./plant.js");

const hour = 50;
const day = 1200;
const year = 360 * day;
const categories = ["forage", "indoor", "nurse", "build"];
const emergencyAt = require("../../src/colony-params.js").defaults.jobs.urgencyEmergency;
const fieldPhases = new Set(["leave", "outbound", "gather", "inbound", "shelter"]);
// GAME-039-B-4 B0b: the indoor work a weak bee may still do under rule P (b4-design 第七節)
const weakWorkPhases = new Set(["fan", "haul", "process", "store", "unload", "receive"]);

// Test selection settings, NOT game rules (07 任務單 15.4): never in colony-params.js, the game or a golden.
const gate = Object.freeze({
  warmWorkers: 16, // source: Owner product direction, candidate 12–20; calibrated: false
  warmMinimum: 12, // a warm-up that never reaches warmMinimum workers within warmLimitTicks is dropped and listed
  warmLimitTicks: 2 * year,
  stepHour: plant.stepAt, // injections at hour 240 (day 10), as plant.js
  nearCap: [1.0, 1.4], // D5: Σneed ÷ planning budget after the step
  overload: [2.5, 3.5],
  calibrated: false,
});

// The first tick (legacy rules) at which the colony has at least `workers` bees; null if not within the limit.
function warmUp(id, workers, limit = gate.warmLimitTicks) {
  const state = lib.start(id);
  let peak = state.bees.length;
  for (let t = 0; state.bees.length < workers; t++) {
    if (t >= limit || state.ended) return { state: null, ticks: t, peak };
    colony.advance(state, 1);
    peak = Math.max(peak, state.bees.length);
  }
  return { state, ticks: state.tick, peak };
}

// Grade A start: F1/F2 as they are; a synthetic seed warmed to gate.warmWorkers (fallback gate.warmMinimum).
function gradeA(id) {
  if (!id.startsWith("S")) return { id, state: lib.start(id), warm: null };
  const full = warmUp(id, gate.warmWorkers);
  if (full.state) return { id, state: full.state, warm: { workers: gate.warmWorkers, tick: full.state.tick } };
  const low = warmUp(id, gate.warmMinimum);
  if (low.state) return { id, state: low.state, warm: { workers: gate.warmMinimum, tick: low.state.tick, fallback: true } };
  return { id, state: null, warm: { dropped: true, peak: full.peak } };
}

// ---- injections (B0 report table 4), each an explicit operation on the state at gate.stepHour ----------------
// GAME-039-B-3 (17.2): the two pollen injections repeat at the start of each of their first sustainedHours hours.
const sustainedHours = Object.freeze({ "forage-pollen": 12, "indoor-bread": 12 });
function freeStoreCells(state) {
  const out = [];
  for (let i = 0; i < state.cells.length; i++) if (!state.stores[i] && storage.roomAt(state, i) === storage.cellCapacity) out.push(i);
  return out;
}
const processableCount = (state) => state.stores.filter((room) => storage.processable(room)).length;
const injections = Object.freeze({
  // Fill n empty usable cells with full fresh nectar: n = factor × the processable cells before. Added nectar is returned.
  "ripen-x2": (state) => fillCells(state, 1),
  "ripen-x4": (state) => fillCells(state, 3),
  "ripen-to-0": (state) => {
    let moved = 0;
    for (const room of state.stores) {
      if (!room) continue;
      for (const batch of room.fresh) { room.honey += batch.amount; moved += batch.amount; }
      room.fresh = [];
    }
    return { ripened: moved };
  },
  "nurse-burst": (state) => addLarvae(state, 0),
  // 07 任務單 18.5 / 19.2 R9-1 / b1-design 10.5: all existing larvae (at least 1) set to have waited feedGap, applied
  // by run() in the tick right before an evaluation (holdHungry absorbs any wait in the next nursery step).
  "nurse-emergency": (state) => {
    const larvae = state.brood.filter((young) => nursery.stage(young, state.tick) === "larva" && (young.feeds || 0) < 4);
    if (larvae.length < 1) return null;
    for (const young of larvae) {
      const gate = nursery.times.egg + (young.feeds || 0) * nursery.feedGap;
      young.bornAt -= gate + nursery.feedGap - nursery.ageOf(young, state.tick);
    }
    return { larvae: larvae.length, cells: larvae.map((young) => young.cell) };
  },
  "water-emergency": (state) => {
    let removed = 0;
    for (const bee of state.bees) { removed += bee.heldWater || 0; if (bee.heldWater) bee.heldWater = 0; }
    return { waterRemoved: removed };
  },
  "forage-pulse": (state) => {
    let added = 0;
    for (const flower of state.flowers) { added += colony.settings.flowerCapacity - flower.nectar; flower.nectar = colony.settings.flowerCapacity; }
    return { flowerNectarAdded: added };
  },
  // GAME-039-B-3 (10 任務單 17.2, b3-design 13.1): sustained for sustainedHours game hours, one step at the start of
  // each hour from the injection on; acc carries the totals across the steps (legacy has no store: null).
  // forage-pollen: the test consumer at 6 bee bread an hour (taken down to 0; the shortfall is listed).
  "forage-pollen": (state, acc = { breadTaken: 0, notTaken: 0, hours: 0 }) => {
    const p = state.pollenStore;
    if (!p) return null;
    const take = Math.min(6, p.bread);
    p.bread -= take;
    acc.breadTaken += take; acc.notTaken += 6 - take; acc.hours++;
    return acc;
  },
  // indoor-bread: 24 raw pollen an hour, within the room (pollenRoom); what does not fit is not added and listed.
  "indoor-bread": (state, acc = { pollenAdded: 0, notInjected: 0, hours: 0, filled: 0 }) => {
    if (!state.pollenStore) return null;
    const add = Math.max(0, Math.min(24, colony.pollenRoom(state)));
    state.pollenStore.pollen += add;
    acc.pollenAdded += add; acc.notInjected += 24 - add; acc.hours++; acc.filled = acc.pollenAdded;
    return acc;
  },
  // Honey down to 5 % of its total, taken from the fullest cells first (by amount, then index: deterministic).
  starvation: (state) => {
    const total = storage.summary(state).honey;
    let cut = total - Math.floor(total * 5 / 100);
    const removed = cut;
    const order = state.stores.map((room, index) => ({ index, honey: room?.honey ?? 0 })).filter((item) => item.honey > 0)
      .sort((a, b) => b.honey - a.honey || a.index - b.index);
    while (cut > 0) {
      let progress = false;
      for (const item of order) {
        if (cut <= 0) break;
        const room = state.stores[item.index];
        if (room.honey <= 0) continue;
        room.honey--; cut--; progress = true;
      }
      if (!progress) break;
    }
    state.stores.forEach((room, index) => { if (room && !room.honey && !room.fresh.length) state.stores[index] = null; });
    return { honeyRemoved: removed - cut };
  },
});
function fillCells(state, factor) {
  const want = factor * processableCount(state);
  const cells = freeStoreCells(state).slice(0, want);
  for (const index of cells) state.stores[index] = { honey: 0, fresh: [{ amount: storage.cellCapacity, fan: 0 }] };
  return { wanted: want, filled: cells.length, nectarAdded: cells.length * storage.cellCapacity };
}
function addLarvae(state, waited) {
  const room = nursery.limit(state.cells.length) - state.brood.length;
  const cells = [];
  for (let i = 0; i < state.cells.length && cells.length < room; i++) {
    if (i !== state.queen?.cell && nursery.cellFree(state, i)) cells.push(i);
  }
  for (const cell of cells) state.brood.push({ cell, bornAt: state.tick - nursery.times.egg - waited, feeds: 0, paused: 0 });
  return { larvae: cells.length };
}

// ---- the run ---------------------------------------------------------------------------------------------------
// options: { hours, natural (upgrade first), overrides (controller params from the start), stepOverrides (params
// from gate.stepHour, D5), inject (a name of `injections`), deaths ([min, max] extra share per day, seeded) }
function run(start, options = {}) {
  const { hours = 2 * 360 * 24, natural = true, overrides, stepOverrides, inject, deaths, seed = 1, onTick } = options;
  // GAME-039-B-3 measurement switches (tools/sim only, never rules): the test consumer of bee bread (options.consumer
  // or env SIM_CONSUMER, "N/H", tools/sim/consumer.js) and the noise perturbation of 10 任務單 14.2 (options.noise or env
  // SIM_NOISE "t:n": take n honey through storage.spend once, after the t-th tick of the run).
  const consumer = consumers.parse(options.consumer ?? process.env.SIM_CONSUMER);
  const [noiseAt, noiseHoney] = String(options.noise ?? process.env.SIM_NOISE ?? "0:0").split(":").map(Number);
  // GAME-039-B-3 18.4 (b3-design 14.3) diagnostic switches, tools/sim only, never a candidate: SIM_DIAG
  // "process-honey-refund" gives each process's honey back after it is spent (the honey gate of a process is kept);
  // "no-pollen-forage" sets pollen.perBrood 0 at the switch (no pollen target: no pollen demand, no pollen trip).
  const diag = String(options.diag ?? process.env.SIM_DIAG ?? "");
  const diagRefund = { refunded: 0, missed: 0 };
  let startOverrides = diag === "no-pollen-forage" ? { ...overrides, pollen: { ...overrides?.pollen, perBrood: 0 } } : overrides;
  // GAME-039-B-4 B0 (b4-design 第三節) measurement switches, tools/sim only: SIM_SATIETY (JSON) overrides the satiety
  // parameters at the switch (only a prototype with those parameters accepts them); SIM_DRAIN (permille honey per bee
  // per day) takes honey hourly under the LEGACY rules through storage.spend (the "legacy + equal honey use" comparison).
  const satEnv = options.satiety ?? (process.env.SIM_SATIETY ? JSON.parse(process.env.SIM_SATIETY) : null);
  if (satEnv) startOverrides = { ...startOverrides, satiety: { ...startOverrides?.satiety, ...satEnv } };
  const drainPermille = natural ? 0 : Number(options.drain ?? process.env.SIM_DRAIN ?? 0);
  const drain = { carry: 0, taken: 0, missed: 0 };
  const sm = { zeroTicks: 0, weakTicks: 0, eatTicks: 0, beeTicks: 0, waitCargoTicks: 0, hourStarts: 0, starts: [], dawn: [], hourMin: [], hourMean: [],
    hourDawn: false, lastNight: null, dawnUntil: -1, dayWeak: false, weakDays: 0, dayZero: new Set(), lowHoneyHours: 0 };
  // GAME-039-B-4 B0b (b4-design 第七節), measurement only: what weak bees do, weak starts of a trip (rule P forbids them),
  // whether a meal keeps the bee's seat, and the field supply: the per-tick field quota (globalThis.__b4field, called
  // by the scratch prototypes only; never by src/) and the phases of the bees holding a forage seat.
  const wk = { workTicks: 0, eatTicks: 0, restTicks: 0, otherTicks: 0, leaves: 0, mealJob: new Map(), mealsKept: 0, mealsChangedAtEval: 0,
    mealsChangedNoEval: 0, lastEval: -1 };
  const sup = { ticks: 0, rain: 0, dayTicks: 0, nightTicks: 0, crewBound: 0, seatBound: 0, even: 0, nightCrewBound: 0, nightSeatBound: 0,
    sumBudget: 0, sumNeed: 0, sumFree: 0, sumField: 0, sumCommitted: 0, sumCrew: 0, forageBeeTicks: 0,
    phases: { field: 0, storeWalk: 0, storeWait: 0, sleepIn: 0, eat: 0, idle: 0, tired: 0, weakIdle: 0, other: 0 } };
  const prevFieldHook = globalThis.__b4field;
  // GAME-039-B-4 B0c (b4-design 第九節), measurement only: sleep, meals and satiety-0 spells per bee (kept on the per-bee
  // record below), and starvation deaths (globalThis.__b4death, called by the scratch prototype only).
  const zq = { sleepTicks: 0, sleepMax: 0, awakeNoMealMax: 0, mealGapMax: 0, starts: 0, spells: [], byDeath: 0, censored: [], starvedDays: [] };
  const prevDeathHook = globalThis.__b4death;
  // GAME-039-B-4 B1-B (b4-design 9.9): the same figures measured here when the code has no mealLog / __b4death (src/).
  const ml = { meals: 0, starts: 0, honey: 0, nectar: 0, failed: 0, starved: 0, starvedCargo: 0, cargoStarts: 0 };
  const hooked = typeof colony.mealLog === "function";
  let lastBees = [];
  const satDefaults = require("../../src/colony-params.js").defaults.satiety;
  if (natural) {
    globalThis.__b4death = (s, bee) => {
      const b = cargo.get(bee.id);
      if (b && b.z !== undefined) { zq.spells.push(s.tick - b.z); zq.byDeath++; b.z = undefined; }
      zq.starvedDays.push(+((s.tick - startTick) / day).toFixed(3));
      prevDeathHook?.(s, bee);
    };
  }
  if (natural) {
    globalThis.__b4field = (s, f) => {
      sup.ticks++;
      if (f.raining) { sup.rain++; return; }
      const crew = f.forageFree > f.fieldNeed, seat = f.fieldNeed > f.forageFree;
      if (f.night) { sup.nightTicks++; if (crew) sup.nightCrewBound++; if (seat) sup.nightSeatBound++; return; }
      sup.dayTicks++;
      if (crew) sup.crewBound++; else if (seat) sup.seatBound++; else sup.even++;
      sup.sumBudget += f.budget; sup.sumNeed += f.fieldNeed; sup.sumFree += f.forageFree; sup.sumField += f.field; sup.sumCommitted += f.committed; sup.sumCrew += f.nectarCrew;
    };
  }
  const pollenHours = [];
  const pe = { pollenIn: 0, fieldTicks: 0, pollenFieldTicks: 0, pollenTrips: 0, processes: 0, processTicks: 0, consumed: 0, shortHours: 0,
    hourRatios: [], zeroBreadHours: 0, bad: 0, counts: [], dayNectarTrips: 0, zeroNectarDays: 0, overBoundHours: 0, maxOverBound: null };
  const state = start;
  if (natural && state.rulesVersion !== 2) colony.upgradeToNatural(state, startOverrides);
  else if (natural && startOverrides) colony.setNaturalParams(state, startOverrides);
  const rows = [];
  const acc = plant.newMetrics({ name: options.name ?? "natural", group: inject ? "step" : "natural" });
  let lastJobs = null;
  let pending = null;
  if (natural) {
    colony.observeNatural(state, (result, demands) => { pending = { result, demands }; });
  }
  const econ = { births: 0, nectarIn: 0, waterTimeouts: 0, lowWaterTicks: 0, honeyHours: 0, honeySum: 0, honeyZeroHours: 0,
    popSum: 0, extinctAt: null, startPop: state.bees.length, startBorn: state.nextWorkerId };
  const daily = [];
  let injected = null;
  const rand = deaths ? seeded(seed * 7919 + 11) : null;
  const startTick = state.tick;
  const cargo = new Map();
  for (let t = 1; t <= hours * hour; t++) {
    colony.advance(state, 1);
    if (natural && !hooked) { // B1-B: starvation deaths and meals of src/, from the bee list
      const tickNow = state.tick, alive = new Set(state.bees.map((b) => b.id));
      for (const b of lastBees) {
        if (alive.has(b.id) || b.zeroSince === undefined || tickNow - b.bornAt >= b.lifespanTicks) continue;
        ml.starved++; ml.starvedCargo += b.cargo || 0;
        const rec = cargo.get(b.id);
        if (rec && rec.z !== undefined) { zq.spells.push(tickNow - rec.z); zq.byDeath++; rec.z = undefined; }
        zq.starvedDays.push(+((tickNow - startTick) / day).toFixed(3));
      }
      const satP = satDefaults; // B1-B runs the defaults (R025); SIM_SATIETY is a prototype switch
      for (const b of state.bees) {
        if (b.phase === "eat" && b.eat && b.eat.started === tickNow) { ml.meals++; ml.starts++; ml.honey += satP?.honeyPerMeal ?? 1; }
        else if (b.phase === "rest" && b.elapsed >= 0 && satP && (b.satiety ?? satP.max) < satP.seekBelow) ml.failed++;
      }
      lastBees = state.bees.slice();
    }
    if (natural && noiseHoney > 0 && t === noiseAt) storage.spend(state, noiseHoney);
    const tick = state.tick;
    onTick?.(state);
    // the nurse emergency (18.5): armed from gate.stepHour, applied in the tick before an evaluation
    if (inject === "nurse-emergency" && natural && !injected && rows.length >= gate.stepHour && (tick + 1) % hour === 0) {
      const done = injections[inject](state);
      if (done) injected = { ...done, hour: rows.length };
    }
    // the economy, every tick
    const stock = colony.waterStock(state);
    if (stock < colony.lowWater(state.bees.length)) econ.lowWaterTicks++;
    if (natural && state.pollenStore) {
      for (const c of state.pollenStore.curing) if (c.until === tick + cureTicks) { pe.processes++; if (diag === "process-honey-refund") refundHoney(state, diagRefund); }
    }
    if (natural) {
      const night = colony.isNight(tick);
      if (sm.lastNight === true && !night) sm.dawnUntil = tick + 3 * hour;
      sm.lastNight = night;
      if (tick < sm.dawnUntil) sm.hourDawn = true;
    }
    for (const bee of state.bees) {
      const before = cargo.get(bee.id);
      if (natural) { // 5.2 S1–S5 and the B-2 information figure (bee-ticks waiting in store with cargo)
        sm.beeTicks++;
        if (bee.satiety === 0) { sm.zeroTicks++; sm.dayZero.add(bee.id); }
        if (bee.phase === "sleep") zq.sleepTicks++;
        if (before) { // B0c: runs of sleep, awake time since the last meal, the gap between meals, satiety-0 spells
          if (bee.phase === "sleep") { before.sl = (before.sl ?? 0) + 1; if (before.sl > zq.sleepMax) zq.sleepMax = before.sl; }
          else { before.sl = 0; before.aw = (before.aw ?? 0) + 1; if (before.aw > zq.awakeNoMealMax) zq.awakeNoMealMax = before.aw; }
          if (before.phase === "eat" && bee.phase !== "eat") {
            before.aw = 0;
            if (before.me !== undefined && tick - before.me > zq.mealGapMax) zq.mealGapMax = tick - before.me;
            before.me = tick;
          }
          if (bee.satiety === 0) { if (before.z === undefined) { before.z = tick; zq.starts++; } }
          else if (before.z !== undefined) { zq.spells.push(tick - before.z); before.z = undefined; }
          before.seen = tick;
        }
        const weak = colony.weakNow?.(state, bee);
        if (weak) {
          sm.weakTicks++; sm.dayWeak = true;
          if (weakWorkPhases.has(bee.phase)) wk.workTicks++; else if (bee.phase === "eat") wk.eatTicks++; else if (bee.phase === "rest") wk.restTicks++; else wk.otherTicks++;
          if (bee.phase === "leave" && before && before.phase !== "leave") wk.leaves++;
        }
        if (bee.phase === "eat" && (!before || before.phase !== "eat")) wk.mealJob.set(bee.id, { job: bee.job ?? null, at: tick });
        else if (before && before.phase === "eat" && bee.phase !== "eat") {
          const meal = wk.mealJob.get(bee.id);
          if (meal) {
            // an evaluation in this very tick is seen through `pending` (lastEval is set after this loop)
            if (meal.job === (bee.job ?? null)) wk.mealsKept++; else if (wk.lastEval >= meal.at || pending) wk.mealsChangedAtEval++; else wk.mealsChangedNoEval++;
            wk.mealJob.delete(bee.id);
          }
        }
        if (bee.job === "forage") {
          sup.forageBeeTicks++;
          const ph = sup.phases;
          if (fieldPhases.has(bee.phase) || colony.sleepsOutside(bee)) ph.field++;
          else if (bee.phase === "store") { if (bee.store?.stage === "wait") ph.storeWait++; else ph.storeWalk++; }
          else if (bee.phase === "unload" || bee.phase === "receive") ph.storeWalk++;
          else if (bee.phase === "sleep") ph.sleepIn++;
          else if (bee.phase === "eat") ph.eat++;
          else if (bee.phase === "rest") { if (weak) ph.weakIdle++; else if (colony.staminaOf(bee) < colony.lowAt(tick)) ph.tired++; else ph.idle++; }
          else ph.other++;
        }
        if (bee.phase === "eat") { sm.eatTicks++; if (before && before.phase !== "eat") sm.hourStarts++; }
        if (bee.phase === "store" && bee.store?.stage === "wait" && bee.cargo > 0) sm.waitCargoTicks++;
      }
      const field = bee.phase === "leave" || bee.phase === "outbound" || bee.phase === "gather" || bee.phase === "inbound" || (bee.phase === "sleep" && bee.sleep?.outside);
      if (field && !(Number.isInteger(bee.target) && colony.isWaterTarget(bee.target))) { pe.fieldTicks++; if (bee.cargoKind === "pollen") pe.pollenFieldTicks++; }
      if (bee.phase === "process") pe.processTicks++;
      if (before && before.phase === "rest" && bee.phase === "leave" && !colony.isWaterTarget(bee.target)) {
        if (bee.cargoKind === "pollen") pe.pollenTrips++; else pe.dayNectarTrips++;
      }
      if (before && before.phase === "store" && before.cargo > (bee.cargo || 0)) {
        if (before.kind === "pollen") pe.pollenIn += before.cargo - (bee.cargo || 0);
        else econ.nectarIn += before.cargo - (bee.cargo || 0);
      }
      if (before && before.phase === "unload" && bee.phase === "rest" && bee.waterRestUntil === tick + 240) econ.waterTimeouts++;
      if (before) { before.phase = bee.phase; before.cargo = bee.cargo || 0; before.kind = bee.cargoKind; }
      else cargo.set(bee.id, { phase: bee.phase, cargo: bee.cargo || 0, kind: bee.cargoKind });
    }
    if (cargo.size > state.bees.length + 64) {
      const alive = new Set(state.bees.map((b) => b.id));
      for (const [id, b] of cargo) if (!alive.has(id)) { if (b.z !== undefined) zq.censored.push(b.seen - b.z); cargo.delete(id); }
    }
    if (!state.bees.length && econ.extinctAt === null) econ.extinctAt = tick - startTick;
    // a controller evaluation happened in this tick: one row
    if (pending) {
      const { result, demands } = pending;
      pending = null;
      wk.lastEval = tick;
      pe.counts.push(demands.find((d) => d.source === "forage.pollen")?.count ?? 0);
      const h = rows.length;
      const row = evaluationRow(state, result, demands, lastJobs, h);
      lastJobs = new Map(state.bees.map((bee) => [bee.id, bee.job ?? null]));
      plant.collect(acc, row, h);
      rows.push(row);
      if (h + 1 === gate.stepHour) { // the injection lands right after the row of hour stepHour − 1
        if (stepOverrides) colony.setNaturalParams(state, stepOverrides);
        if (inject && inject !== "nurse-emergency") injected = { ...injections[inject](state), hour: gate.stepHour };
      } else if (inject && injected && h + 1 > gate.stepHour && h + 1 < gate.stepHour + (sustainedHours[inject] ?? 1)) {
        injections[inject](state, injected); // GAME-039-B-3 17.2: the next hourly step of a sustained injection
      }
    } else if (!natural && (tick - startTick) % hour === 0) {
      const h = Math.floor((tick - startTick) / hour);
      if (h === gate.stepHour && inject) injected = injections[inject](state);
    }
    if ((tick - startTick) % hour === 0) {
      if (natural && state.pollenStore) {
        const { taken, due } = consumers.step(state, consumer, startTick);
        pe.consumed += taken;
        if (taken < due) pe.shortHours++;
        const p = state.pollenStore, held = colony.pollenHeld(state), target = colony.pollenTarget(state);
        if (!Number.isSafeInteger(held) || p.pollen < 0 || p.bread < 0 || p.curing.some((c) => !(c.amount > 0))) pe.bad++;
        pe.hourRatios.push(target > 0 ? held / target : 0);
        // 17.3 (b3-design 13.3): the structural bound of ⌈gap ÷ load⌉, this hour's target + one trip's load − 1
        const over = held - (target + colony.forageYield(state, "pollen") - 1);
        if (over > 0) pe.overBoundHours++;
        if (pe.maxOverBound === null || over > pe.maxOverBound) pe.maxOverBound = over;
        if (p.bread === 0) pe.zeroBreadHours++;
        // 18.2 (b3-design 14.1): hourly pollen samples around a sustained injection (T0 − 24 … T0 + 60)
        const hh = (tick - startTick) / hour;
        if (sustainedHours[inject] && hh >= gate.stepHour - 24 && hh <= gate.stepHour + 60) pollenHours.push(pollenSample(state, hh, rows.length, pe, held, target));
      }
      if (drainPermille > 0) { // SIM_DRAIN (legacy only)
        drain.carry += state.bees.length * drainPermille;
        const want = Math.floor(drain.carry / 24000);
        drain.carry -= want * 24000;
        const have = Math.min(want, storage.summary(state).honey);
        if (have > 0) storage.spend(state, have);
        drain.taken += have; drain.missed += want - have;
      }
      if (natural) {
        let mn = Infinity, sum = 0;
        for (const bee of state.bees) { const s = bee.satiety ?? 100; if (s < mn) mn = s; sum += s; }
        sm.hourMin.push(state.bees.length ? mn : null); sm.hourMean.push(state.bees.length ? sum / state.bees.length : null);
        sm.starts.push(sm.hourStarts); sm.dawn.push(sm.hourDawn); sm.hourStarts = 0; sm.hourDawn = false;
      }
      const honey = storage.summary(state).honey;
      if (honey < 20) sm.lowHoneyHours++;
      econ.honeyHours++; econ.honeySum += honey; if (!honey) econ.honeyZeroHours++;
      econ.popSum += state.bees.length;
    }
    if ((tick - startTick) % day === 0) {
      if (natural && pe.dayNectarTrips === 0) pe.zeroNectarDays++;
      pe.dayNectarTrips = 0;
      const meals = colony.mealLog?.(state);
      daily.push({ day: (tick - startTick) / day, pop: state.bees.length, brood: state.brood.length, honey: storage.summary(state).honey,
        born: state.nextWorkerId - econ.startBorn, nectarIn: econ.nectarIn,
        ...(natural && meals ? { honeyEaten: meals.honey, nectarEaten: meals.nectar, meals: meals.meals, zeroSatBees: sm.dayZero.size, weak: sm.dayWeak } : {}) });
      if (sm.dayWeak) sm.weakDays++;
      sm.dayWeak = false; sm.dayZero = new Set();
      if (rand && state.bees.length) {
        const share = deaths[0] + (deaths[1] - deaths[0]) * rand();
        const n = Math.round(state.bees.length * share);
        // the chosen bees reach the end of their life now: expireWorkers removes them in the next step (and the
        // natural step forgets them in its lists), as an ordinary death
        const alive = state.bees.filter((bee) => bee.bornAt + bee.lifespanTicks > tick);
        for (let i = 0; i < n && alive.length; i++) { const [bee] = alive.splice(Math.floor(rand() * alive.length), 1); bee.lifespanTicks = tick - bee.bornAt; }
      }
    }
    if (state.ended) break;
  }
  colony.observeNatural(state, null);
  if (natural) globalThis.__b4field = prevFieldHook;
  if (natural) {
    globalThis.__b4death = prevDeathHook;
    for (const b of cargo.values()) if (b.z !== undefined) zq.censored.push(b.seen - b.z); // open at the end, or gone by old age
  }
  const days = (state.tick - startTick) / day;
  econ.births = state.nextWorkerId - econ.startBorn;
  const economy = {
    days: +days.toFixed(2), startPop: econ.startPop, endPop: state.bees.length, extinctAtDay: econ.extinctAt === null ? null : +(econ.extinctAt / day).toFixed(2),
    birthsPerDay: +(econ.births / days).toFixed(3), nectarInPerDay: +(econ.nectarIn / days).toFixed(2),
    honeyMean: +(econ.honeySum / Math.max(1, econ.honeyHours)).toFixed(1), honeyZeroShare: +(econ.honeyZeroHours / Math.max(1, econ.honeyHours)).toFixed(4),
    popMean: +(econ.popSum / Math.max(1, econ.honeyHours)).toFixed(2),
    waterTimeoutsPerDay: +(econ.waterTimeouts / days).toFixed(3), lowWaterHoursPerDay: +(econ.lowWaterTicks / hour / days).toFixed(3),
  };
  if (natural && state.pollenStore) economy.pollen = pollenEconomy(state, pe, consumer, days);
  economy.lowHoneyHours = sm.lowHoneyHours;
  if (natural) economy.satiety = satietyEconomy(state, sm, econ, days, hooked ? null : ml);
  if (natural) economy.starve = starveEconomy(state, sm, zq, hooked ? null : ml);
  if (natural) {
    const h1 = (x) => +(x / hour).toFixed(2);
    economy.weakWork = { workBeeHours: h1(wk.workTicks), eatBeeHours: h1(wk.eatTicks), restBeeHours: h1(wk.restTicks), otherBeeHours: h1(wk.otherTicks),
      weakLeaves: wk.leaves, mealsKept: wk.mealsKept, mealsChangedAtEval: wk.mealsChangedAtEval, mealsChangedNoEval: wk.mealsChangedNoEval };
    economy.supply = supplyEconomy(rows, sup, econ, colony.mealLog?.(state) ?? (hooked ? undefined : ml), days);
  }
  if (drainPermille > 0) economy.drain = { permille: drainPermille, perDay: +(drain.taken / days).toFixed(2), missedPerDay: +(drain.missed / days).toFixed(2), taken: drain.taken, missed: drain.missed };
  if (diag) economy.diag = { switch: diag, ...(diag === "process-honey-refund" ? diagRefund : {}) };
  const metrics = natural ? finishNatural(acc, rows) : null;
  const out = { state, rows: natural ? rows : null, metrics, economy, daily, injected };
  if (pollenHours.length) out.pollenHours = pollenHours;
  if (natural && process.env.SIM_REVERSAL_DAYS) out.reversalDays = reversalDays(rows); // 18.3 (b3-design 14.2)
  return out;
}

// GAME-039-B-4 B0 (b4-design 第三節, 任務單 5.2): S1 satiety (hourly mean / min), S2 weak bee-hours and days, S3 food per
// bee per day, S4 eat starts per game hour (max; the 3 hours after night ends = dawn), S5 eating share of bee-ticks,
// plus the B-2 information figure (bee-hours waiting in store with cargo). Meals come from colony.mealLog (prototype only).
function satietyEconomy(state, sm, econ, days, ml) {
  const m = colony.mealLog?.(state) ?? ml ?? { honey: 0, nectar: 0, meals: 0, failed: 0, starts: 0 };
  const beeDays = sm.beeTicks / day;
  const mins = sm.hourMin.filter((x) => x !== null).sort((a, b) => a - b), means = sm.hourMean.filter((x) => x !== null);
  const q = (list, f) => list.length ? list[Math.min(list.length - 1, Math.floor(list.length * f))] : null;
  const dawnMax = Math.max(0, ...sm.starts.filter((_, i) => sm.dawn[i])), otherMax = Math.max(0, ...sm.starts.filter((_, i) => !sm.dawn[i]));
  const food = m.honey + m.nectar;
  return {
    meanSat: means.length ? +(means.reduce((a, b) => a + b, 0) / means.length).toFixed(2) : null, minSat: mins.length ? mins[0] : null,
    hourMinP5: q(mins, 0.05), hourMinMedian: q(mins, 0.5),
    zeroBeeHours: +(sm.zeroTicks / hour).toFixed(2), weakBeeHours: +(sm.weakTicks / hour).toFixed(2), weakDays: sm.weakDays,
    meals: m.meals, failed: m.failed, starts: m.starts, honeyEaten: m.honey, nectarEaten: m.nectar,
    mealsPerBeeDay: +(m.meals / Math.max(1e-9, beeDays)).toFixed(4), foodPerBeeDay: +(food / Math.max(1e-9, beeDays)).toFixed(4),
    foodPerBeeDayPermille: Math.round(food * 1000 / Math.max(1e-9, beeDays)), foodPerDay: +(food / days).toFixed(2),
    foodShareOfNectarIn: econ.nectarIn > 0 ? +(food / econ.nectarIn).toFixed(4) : null,
    startsMaxPerHour: Math.max(0, ...sm.starts), dawnStartsMax: dawnMax, otherStartsMax: otherMax,
    eatShare: +(sm.eatTicks / Math.max(1, sm.beeTicks)).toFixed(5), waitCargoBeeHours: +(sm.waitCargoTicks / hour).toFixed(2),
  };
}

// GAME-039-B-4 B0c (b4-design 第九節): Q1 sleep and meals, Q7 satiety-0 spells (ticks; 1 game day = 1,200), starvation.
// spells: ended by a meal or by starvation (byDeath); censored: still open at the end, or the bee died of old age.
function starveEconomy(state, sm, zq, ml) {
  const m = colony.mealLog?.(state) ?? ml ?? {};
  const all = [...zq.spells].sort((a, b) => a - b), cen = [...zq.censored].sort((a, b) => a - b);
  const q = (list, f) => list.length ? list[Math.min(list.length - 1, Math.floor(list.length * f))] : null;
  const edges = [300, 600, 1200, 2400, 3600];
  const hist = edges.map(() => 0).concat([0]);
  for (const x of all) { let i = edges.findIndex((e) => x < e); if (i < 0) i = edges.length; hist[i]++; }
  return {
    starved: m.starved ?? 0, starvedCargo: m.starvedCargo ?? 0, starvedDays: zq.starvedDays.slice(0, 100),
    sleepShare: +(zq.sleepTicks / Math.max(1, sm.beeTicks)).toFixed(4), sleepMaxTicks: zq.sleepMax,
    awakeNoMealMaxTicks: zq.awakeNoMealMax, mealGapMaxTicks: zq.mealGapMax,
    zeroStarts: zq.starts, spells: all.length, spellsByDeath: zq.byDeath, spellHist: { edges, counts: hist },
    spellMedian: q(all, 0.5), spellP90: q(all, 0.9), spellP99: q(all, 0.99), spellMax: all.length ? all[all.length - 1] : null,
    censored: cen.length, censoredMax: cen.length ? cen[cen.length - 1] : null,
    noHoneyRestTicks: m.failed ?? 0, cargoMeals: m.cargoStarts ?? 0,
  };
}

// GAME-039-B-4 B0b (b4-design 第七節): the field supply of a run. Hourly rows: forage seats (bees with job forage), bees out
// (field phases or asleep outside), idle forage seats, the forage.nectar count, the controller's desired / granted / need for
// forage and the hours each limit held it. Per tick (only when a prototype calls globalThis.__b4field): by day, whether the
// field quota stopped at the crew budget (idle forage seats left: "crew-bound") or at the forage seats (budget left:
// "seat-bound"), night separately; and the share of forage-seat bee-ticks in each phase.
function supplyEconomy(rows, sup, econ, meals, days) {
  const mean = (f) => rows.length ? +(rows.reduce((a, r) => a + f(r), 0) / rows.length).toFixed(3) : null;
  const limitHours = {};
  for (const r of rows) for (const reason of r.limits.forage ?? []) limitHours[reason] = (limitHours[reason] ?? 0) + 1;
  const share = (x, n) => n ? +(x / n).toFixed(4) : null;
  return {
    nectarInPerDay: +(econ.nectarIn / days).toFixed(2), nectarEatenPerDay: meals ? +(meals.nectar / days).toFixed(2) : 0,
    nectarEatenArrivePerDay: meals?.nectarArrive !== undefined ? +(meals.nectarArrive / days).toFixed(2) : null,
    forageSeats: mean((r) => r.jobCount.forage), out: mean((r) => r.field), forageIdle: mean((r) => r.forageIdle),
    nectarDemand: mean((r) => r.sources["forage.nectar"] ?? 0), desiredForage: mean((r) => r.desired.forage), grantedForage: mean((r) => r.granted.forage),
    needForage: mean((r) => r.need.forage), limitHours, hours: rows.length,
    hook: sup.ticks ? {
      ticks: sup.ticks, rainShare: share(sup.rain, sup.ticks), dayTicks: sup.dayTicks, nightTicks: sup.nightTicks,
      crewBoundShare: share(sup.crewBound, sup.dayTicks), seatBoundShare: share(sup.seatBound, sup.dayTicks), evenShare: share(sup.even, sup.dayTicks),
      nightCrewBoundShare: share(sup.nightCrewBound, sup.nightTicks), nightSeatBoundShare: share(sup.nightSeatBound, sup.nightTicks),
      dayMeans: { budget: share(sup.sumBudget, sup.dayTicks), nectarCrew: share(sup.sumCrew, sup.dayTicks), committed: share(sup.sumCommitted, sup.dayTicks),
        fieldNeed: share(sup.sumNeed, sup.dayTicks), forageFree: share(sup.sumFree, sup.dayTicks), fieldQuota: share(sup.sumField, sup.dayTicks) },
    } : null,
    foragePhaseShare: Object.fromEntries(Object.entries(sup.phases).map(([k, v]) => [k, share(v, sup.forageBeeTicks)])),
  };
}

// 18.4 (b3-design 14.3) diagnostic: one process's honey back into the first store with room for it.
const honeyPerProcess = require("../../src/colony-params.js").defaults.pollen.honeyPerProcess;
function refundHoney(state, out) {
  for (let i = 0; i < state.stores.length; i++) {
    const room = state.stores[i];
    if (room && storage.roomAt(state, i) >= honeyPerProcess) { room.honey += honeyPerProcess; out.refunded += honeyPerProcess; return; }
  }
  out.missed += honeyPerProcess;
}

// 18.2 (b3-design 14.1): one hourly sample of the pollen chain and of the field (water, pollen, nectar bees out).
function pollenSample(state, h, row, pe, held, target) {
  let pollenField = 0, nectarField = 0, waterField = 0;
  for (const bee of state.bees) {
    const field = bee.phase === "leave" || bee.phase === "outbound" || bee.phase === "gather" || bee.phase === "inbound" || (bee.phase === "sleep" && bee.sleep?.outside);
    if (!field) continue;
    if (Number.isInteger(bee.target) && colony.isWaterTarget(bee.target)) waterField++;
    else if (bee.cargoKind === "pollen") pollenField++;
    else nectarField++;
  }
  const weather = require("../../src/weather.js");
  const raining = weather.phase(weather.position(state.tick, state.weatherStart)) === "rainy";
  const plan = colony.planTripsNatural(state, state.bees.length, 0, raining, colony.waterStock(state));
  const p = state.pollenStore;
  return { h, row, held, target, ratio: target > 0 ? +(held / target).toFixed(4) : null, raw: p.pollen,
    curing: p.curing.reduce((sum, c) => sum + c.amount, 0), bread: p.bread, pollenIn: pe.pollenIn, processes: pe.processes,
    pollenTrips: pe.pollenTrips, pollenField, nectarField, waterField, pollenReserved: plan.pollenReserved, honey: storage.summary(state).honey };
}

// 18.3 (b3-design 14.2): non-emergency reversals by day (as reversalClasses), and the hourly trace of the days over 4.
function reversalDays(rows) {
  const out = { byDay: {}, over4: [], trace: [] };
  for (const name of ["forage", "indoor", "nurse"]) {
    let sign = 0;
    const byDay = {};
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i], prev = rows[i - 1];
      const s = Math.sign(row.desired[name] - prev.desired[name]);
      if (s && sign && s !== sign && !row.emergency.includes(name)) { const d = Math.floor(row.h / 24); byDay[d] = (byDay[d] ?? 0) + 1; }
      if (s) sign = s;
    }
    out.byDay[name] = byDay;
    for (const [d, n] of Object.entries(byDay)) if (n > 4) out.over4.push({ category: name, day: +d, count: n });
  }
  for (const item of out.over4) {
    const from = Math.max(0, (item.day - 1) * 24), to = Math.min(rows.length, (item.day + 2) * 24);
    out.trace.push({ ...item, rows: rows.slice(from, to).map((r) => ({ h: r.h, desired: r.desired[item.category], need: r.need[item.category],
      granted: r.granted[item.category], emergency: r.emergency.includes(item.category),
      sources: Object.fromEntries(Object.entries(r.sources).filter(([k]) => k.startsWith(item.category + "."))) })) });
  }
  return out;
}

// GAME-039-B-3 (10 任務單 16.2): the pollen chain's health. S1 the 2-year median and the max of hourly stock ÷ target;
// S2 hours with no bee bread; S3 |year-2 mean − year-1 mean| of stock ÷ target; S4 the pollen share of the field
// bee-ticks (water trips left out) and the days with no nectar trip; S5 bad hours (NaN, negative); the count's
// reversals per day are information only, its maximum is checked against ⌈target ÷ pollenLoad⌉.
function pollenEconomy(state, pe, consumer, days) {
  const r = pe.hourRatios, sorted = [...r].sort((a, b) => a - b);
  const mean = (list) => list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
  const year = 360 * 24;
  let worst = 0, last = 0, dayRev = 0;
  for (let h = 1; h < pe.counts.length; h++) {
    if (h % 24 === 0) { worst = Math.max(worst, dayRev); dayRev = 0; }
    const d = Math.sign(pe.counts[h] - pe.counts[h - 1]);
    if (d && last && d !== last) dayRev++;
    if (d) last = d;
  }
  const target = colony.pollenTarget(state), load = colony.forageYield(state, "pollen");
  return {
    consumer: consumer.label, consumedPerDay: +(pe.consumed / days).toFixed(2), consumerShortHours: pe.shortHours,
    ratioMedian: +(sorted[sorted.length >> 1] ?? 0).toFixed(4), ratioMax: +(sorted[sorted.length - 1] ?? 0).toFixed(4),
    ratioYear1: +mean(r.slice(0, year)).toFixed(4), ratioYear2: +mean(r.slice(year, 2 * year)).toFixed(4),
    zeroBreadHours: pe.zeroBreadHours, pollenFieldShare: +(pe.pollenFieldTicks / Math.max(1, pe.fieldTicks)).toFixed(4),
    zeroNectarTripDays: pe.zeroNectarDays, badHours: pe.bad, overBoundHours: pe.overBoundHours, maxOverBound: pe.maxOverBound,
    countMax: Math.max(0, ...pe.counts), countCap: load > 0 ? Math.ceil(target / load) : 0, countReversalsMaxPerDay: Math.max(worst, dayRev),
    pollenInPerDay: +(pe.pollenIn / days).toFixed(2), pollenTripsPerDay: +(pe.pollenTrips / days).toFixed(2),
    processesPerDay: +(pe.processes / days).toFixed(2), processBeeHoursPerDay: +(pe.processTicks / hour / days).toFixed(2),
    target, end: { ...state.pollenStore, curing: state.pollenStore.curing.reduce((sum, c) => sum + c.amount, 0) },
  };
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evaluationRow(state, result, demands, lastJobs, h) {
  const demand = Object.fromEntries(categories.map((name) => [name, 0]));
  const sources = {};
  for (const item of demands) { demand[item.category] += item.count; sources[item.source] = item.count; }
  let changes = 0, switches = 0;
  const jobCount = { forage: 0, indoor: 0, nurse: 0, reserve: 0 };
  let field = 0, forageIdle = 0, forageAwake = 0;
  for (const bee of state.bees) {
    const job = bee.job ?? null;
    jobCount[job ?? "reserve"]++;
    if (fieldPhases.has(bee.phase) || colony.sleepsOutside(bee)) field++;
    if (job === "forage") {
      const busy = colony.workPhases.has(bee.phase) || colony.sleepsOutside(bee);
      if (!busy && bee.phase !== "sleep") forageIdle++;
      if (bee.phase !== "sleep") forageAwake++;
    }
    if (lastJobs && lastJobs.has(bee.id)) {
      const was = lastJobs.get(bee.id);
      if (was !== job) { changes++; if (was !== null && job !== null) switches++; }
    }
  }
  const need = Object.fromEntries(categories.map((name) => [name, result.reasons[name].need]));
  const emergencySources = demands.filter((item) => result.reasons[item.category].emergency && item.urgency >= emergencyAt).map((item) => item.source + ":" + item.urgency);
  return {
    h, bees: state.bees.length, available: result.available, reserve: result.reserve, planBudget: result.planBudget, budget: result.budget,
    demand, sources, desired: result.desired, granted: result.granted, need,
    emergency: categories.filter((name) => result.reasons[name].emergency), limits: Object.fromEntries(categories.map((name) => [name, result.reasons[name].limits])),
    changes, switches, load: need, emergencySources, jobCount, field, forageIdle, forageAwake,
  };
}

// The A5 metrics (plant.finish) plus the B-1 additions: overload by need share, backlog, reserve, forage idle.
function finishNatural(acc, rows) {
  const out = plant.finish(acc, rows);
  if (!rows.length) return out;
  // Overload (new measure, 07 第六節): Σneed > planning budget and not every active category at the colony cap.
  let hours = 0, capped = 0, worst = 0, fails = 0;
  const needShareSum = Object.fromEntries(categories.map((name) => [name, 0]));
  for (const row of rows) {
    const active = categories.filter((name) => row.need[name] > 0);
    const needSum = active.reduce((s, name) => s + row.need[name], 0);
    if (needSum <= row.planBudget) continue;
    if (active.every((name) => row.need[name] >= row.bees)) { capped++; for (const name of active) needShareSum[name] += row.need[name] / needSum; continue; }
    hours++;
    const grantedSum = active.reduce((s, name) => s + row.granted[name], 0);
    for (const name of active) {
      needShareSum[name] += row.need[name] / needSum;
      const diff = Math.abs(row.granted[name] - grantedSum * row.need[name] / needSum);
      worst = Math.max(worst, diff);
      if (diff >= 2) fails++; // 1 seat plus the rounding (< 1)
    }
  }
  const overloadHours = hours + capped;
  out.overload = { hours, cappedHours: capped, worstSeatDiff: +worst.toFixed(2), seatDiffFails: fails,
    needShare: Object.fromEntries(categories.map((name) => [name, overloadHours ? +(needShareSum[name] / overloadHours).toFixed(4) : 0])) };
  // Backlog: per source, the daily mean of its count; bounded = the last 90 days' mean is not above the max of the
  // first 360 days' daily means (no steady growth) — and the max is listed.
  const daysN = Math.floor(rows.length / 24);
  const sourcesSeen = Object.keys(rows[0].sources);
  out.backlog = {};
  for (const source of sourcesSeen) {
    const daily = [];
    for (let d = 0; d < daysN; d++) { let s = 0; for (let k = 0; k < 24; k++) s += rows[d * 24 + k].sources[source] ?? 0; daily.push(s / 24); }
    const firstYear = daily.slice(0, Math.min(360, daily.length));
    const last = daily.slice(-90);
    const lastMean = last.reduce((a, b) => a + b, 0) / Math.max(1, last.length);
    out.backlog[source] = { max: +Math.max(...daily, 0).toFixed(2), firstYearMax: +Math.max(...firstYear, 0).toFixed(2), last90Mean: +lastMean.toFixed(2),
      bounded: daily.length < 450 || lastMean <= Math.max(...firstYear, 0) };
  }
  // Reserve, forage idle, field bees, job counts (means; reserve min)
  const mean = (f) => +(rows.reduce((s, row) => s + f(row), 0) / rows.length).toFixed(2);
  out.reserve = { mean: mean((r) => r.reserve), min: Math.min(...rows.map((r) => r.reserve)), reserveBeesMean: mean((r) => r.jobCount.reserve),
    reserveShareMean: mean((r) => (r.bees ? r.jobCount.reserve / r.bees : 0)) };
  out.forage = { grantedMean: mean((r) => r.granted.forage), fieldMean: mean((r) => r.field), jobMean: mean((r) => r.jobCount.forage),
    idleMean: mean((r) => r.forageIdle), idleShareOfJob: +(rows.reduce((s, r) => s + r.forageIdle, 0) / Math.max(1, rows.reduce((s, r) => s + r.jobCount.forage, 0))).toFixed(4),
    needMean: mean((r) => r.need.forage) };
  out.reversalClasses = reversalClasses(rows);
  out.jobsMean = { forage: mean((r) => r.jobCount.forage), indoor: mean((r) => r.jobCount.indoor), nurse: mean((r) => r.jobCount.nurse), reserve: mean((r) => r.jobCount.reserve) };
  // numeric checks beyond plant's: no negative, Σgranted ≤ available, granted ≤ desired (plant), desired finite
  out.checks.nonNegative = rows.every((r) => categories.every((name) => r.granted[name] >= 0 && r.desired[name] >= 0 && r.need[name] >= 0));
  return out;
}
// Reversals of desired (plant's definition), classified (07 任務單 16.2): emergency = the category is in emergency
// in that hour (each one proven by a source with urgency ≥ urgencyEmergency); R1 = the hold's one-seat floor
// (0 → 1 while "hold"); the rest after the hold. The gate counts every reversal that is NOT emergency (R1 included).
function reversalClasses(rows) {
  const out = {};
  for (const name of ["forage", "indoor", "nurse"]) {
    let sign = 0;
    const byDay = new Map(), emergencyByDay = new Map();
    const count = { nonEmergency: 0, r1OneSeat: 0, emergency: 0, emergencyUnproven: 0 };
    const sources = {};
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i], prev = rows[i - 1];
      const s = Math.sign(row.desired[name] - prev.desired[name]);
      if (s && sign && s !== sign) {
        const d = Math.floor(row.h / 24);
        if (row.emergency.includes(name)) {
          count.emergency++;
          emergencyByDay.set(d, (emergencyByDay.get(d) ?? 0) + 1);
          const proof = row.emergencySources.filter((item) => item.startsWith(name + "."));
          if (!proof.length) count.emergencyUnproven++;
          for (const item of proof) { const key = item.split(":")[0]; sources[key] = (sources[key] ?? 0) + 1; }
        } else {
          count.nonEmergency++;
          if (prev.desired[name] === 0 && row.desired[name] === 1 && row.limits[name].includes("hold")) count.r1OneSeat++;
          byDay.set(d, (byDay.get(d) ?? 0) + 1);
        }
      }
      if (s) sign = s;
    }
    const days = Math.max(1, Math.floor(rows.length / 24));
    const values = [...byDay.values()], emergencyValues = [...emergencyByDay.values()];
    out[name] = { ...count, nonEmergencyMaxPerDay: values.length ? Math.max(...values) : 0, nonEmergencyMeanPerDay: +(count.nonEmergency / days).toFixed(3),
      daysOver4: values.filter((v) => v > 4).length,
      emergencyMaxPerDay: emergencyValues.length ? Math.max(...emergencyValues) : 0, emergencyMeanPerDay: +(count.emergency / days).toFixed(3), emergencySources: sources };
  }
  return out;
}

// Mean Σneed ÷ planning budget over rows [from, to) (D5's registered measure: days 3–5 after the step).
function ratio(rows, from, to) {
  let s = 0, n = 0;
  for (let h = from; h < Math.min(to, rows.length); h++) { const r = rows[h]; s += categories.reduce((a, name) => a + r.need[name], 0) / Math.max(1, r.planBudget); n++; }
  return n ? +(s / n).toFixed(3) : null;
}

// D5: the smallest integer k for which workPerBee ÷ k puts Σneed ÷ planning budget (days 3–5 after the step) inside [lo, hi].
function workDivided(k) {
  const base = require("../../src/colony-params.js").defaults.jobs.workPerBee;
  const workPerBee = {};
  for (const [source, value] of Object.entries(base)) if (value !== null) workPerBee[source] = Math.max(1, Math.floor(value / k));
  return { jobs: { workPerBee } };
}
function chooseK(makeStart, [lo, hi], maxK = 40) {
  const tried = [];
  for (let k = 1; k <= maxK; k++) {
    const { rows } = run(makeStart(), { hours: gate.stepHour + 6 * 24, stepOverrides: workDivided(k) });
    const r = ratio(rows, gate.stepHour + 72, gate.stepHour + 120);
    tried.push({ k, ratio: r });
    if (r >= lo && r <= hi) return { k, ratio: r, tried };
    if (r > hi) return { k: null, ratio: r, tried };
  }
  return { k: null, ratio: null, tried };
}

module.exports = { gate, warmUp, gradeA, injections, sustainedHours, run, chooseK, workDivided, ratio, categories };
