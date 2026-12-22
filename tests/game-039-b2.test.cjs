"use strict";
// GAME-039-B-2: abstract nectar foraging under the natural rules (09 任務單第三節, 第六節 E1–E3, E9, 第九節).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const colony = require("../src/colony.js");
const jobs = require("../src/colony-jobs.js");
const params = require("../src/colony-params.js");
const storage = require("../src/hive-storage.js");
const saves = require("../src/save.js");
const weather = require("../src/weather.js");
const lib = require("../tools/sim/lib.js");
const ledger = require("../tools/sim/ledger.js");

const N = require("../tools/sim/natural.js");
const natural = (id) => colony.upgradeToNatural(lib.start(id));
// A grade A start (a synthetic seed warmed up to 16 workers under legacy, tools/sim/natural.js), switched.
const gradeA = (id) => colony.upgradeToNatural(N.gradeA(id).state);
const withoutFlowers = (state) => { const { flowers, ...rest } = state; return JSON.stringify(rest); };
const raining = (state) => weather.phase(weather.position(state.tick, state.weatherStart)) === "rainy";
const plan = (state) => colony.planTripsNatural(state, state.bees.length, 0, raining(state), colony.waterStock(state));
const isNectarTrip = (bee) => Number.isInteger(bee.target) && !colony.isWaterTarget(bee.target);

// ---- E2: the result does not depend on the flowers -------------------------------------------------------------
test("B-2 E2: flowers all empty or all full give bit-identical natural runs apart from the flowers (1k / 12k ticks)", () => {
  for (const [id, ticks] of [["F1", 1000], ["F2", 1000], ["S7", 1000], ["S2024", 1000], ["F2", 12000]]) {
    const empty = natural(id), full = natural(id);
    for (const flower of empty.flowers) { flower.nectar = 0; flower.regen = 0; }
    for (const flower of full.flowers) { flower.nectar = colony.settings.flowerCapacity; flower.regen = 0; }
    colony.advance(empty, ticks);
    colony.advance(full, ticks);
    assert.equal(withoutFlowers(empty), withoutFlowers(full), id + " " + ticks);
  }
});

// ---- 第九節 4: the switch leaves the flowers alone, and the natural rules never touch them ---------------------------
test("B-2 第九節 4: upgradeToNatural keeps state.flowers bit for bit; they stay so for the whole natural run", () => {
  for (const id of ["F1", "F2", "S7", "S2024"]) {
    const before = lib.start(id);
    const flowers = JSON.stringify(before.flowers);
    const state = colony.upgradeToNatural(structuredClone(before));
    assert.equal(JSON.stringify(state.flowers), flowers, id + " at the switch");
    assert.deepEqual(ledger.totals(state, false), ledger.totals(before, false), id + " nectar, honey and water kept (flowers apart)");
    colony.advance(state, 3000);
    assert.equal(JSON.stringify(state.flowers), flowers, id + " after 3,000 natural ticks");
  }
});

// ---- E1: the ledger, exact ---------------------------------------------------------------------------------------
test("B-2 E1: nectar taken = Σ finished trips × that tick's forageYield, and every unit is conserved tick by tick", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const stats = {};
    assert.equal(ledger.check(gradeA(id), 1200 * 2, stats), null, id);
    assert.ok(stats.trips > 0, id + " some trips finished");
    assert.equal(stats.taken, stats.yieldSum, id);
    assert.equal(stats.taken, stats.trips * 6, id + " B-2 yield is 6");
  }
});

// ---- E3: a full store, and recovery ------------------------------------------------------------------------------
// Every usable slot is filled with unripe nectar (honey moved into it, so nothing changes in the totals): no cell
// takes nectar, no honey can be spent for a while. Bees coming home keep their nectar; nobody is sent for nectar;
// nothing is thrown away. Then most stores are emptied (an explicit operation): storing and dispatching resume.
test("B-2 E3: a full store keeps the nectar on the bees, sends no nectar forager, throws nothing away; room resumes both", () => {
  const state = natural("F1");
  colony.advance(state, 600);
  while (!state.bees.some((bee) => isNectarTrip(bee) && ["outbound", "gather", "inbound"].includes(bee.phase))) colony.advance(state, 1);
  for (const room of state.stores) if (room && room.honey) { room.fresh.unshift({ amount: room.honey, fan: 0 }); room.honey = 0; }
  const sum = storage.summary(state);
  storage.deposit(state, sum.capacity - sum.total, false);
  assert.equal(storage.summary(state).capacity - storage.summary(state).total, 0, "the store is full");
  let waitingSeen = 0, seatsSeen = 0;
  for (let t = 0; t < 250; t++) {
    const before = structuredClone(state);
    const room = storage.summary(before).capacity - storage.summary(before).total;
    const reserved = plan(before).nectarReserved;
    const problem = ledger.check(state, 1);
    assert.equal(problem, null, "conserved at tick " + state.tick);
    const sent = state.bees.filter((bee, index) => before.bees[index]?.id === bee.id && before.bees[index].phase === "rest" && bee.phase === "leave" && isNectarTrip(bee));
    if (room <= reserved) assert.equal(sent.length, 0, "no nectar forager sent while room ≤ reserved, tick " + state.tick);
    waitingSeen += state.bees.filter((bee) => bee.phase === "store" && bee.store.stage === "wait" && bee.cargo > 0).length;
    seatsSeen += state.bees.filter((bee) => bee.job === "forage" && bee.phase === "rest").length;
  }
  assert.ok(waitingSeen > 0, "bees waited with nectar on them");
  assert.ok(seatsSeen > 0, "idle forage seats existed, so the store-room guard was exercised");
  // Recovery: leave 5 % of the capacity, the rest of the stores emptied.
  const keep = Math.floor(storage.summary(state).capacity / 20);
  let kept = 0;
  state.stores.forEach((room, index) => {
    if (!room) return;
    const amount = storage.amount(room);
    if (kept + amount <= keep) { kept += amount; return; }
    state.stores[index] = null;
  });
  let stored = 0, dispatched = 0;
  for (let t = 0; t < 6 * 50; t++) {
    const before = structuredClone(state);
    const was = new Map(before.bees.map((bee) => [bee.id, bee]));
    assert.equal(ledger.check(state, 1), null, "conserved after the room came back, tick " + state.tick);
    for (const bee of state.bees) {
      const b = was.get(bee.id);
      if (b && b.phase === "store" && (b.cargo || 0) > (bee.cargo || 0)) stored++;
      if (b && b.phase === "rest" && bee.phase === "leave" && isNectarTrip(bee)) dispatched++;
    }
  }
  assert.ok(stored > 0, "the waiting nectar went into cells");
  assert.ok(dispatched > 0, "nectar foragers were sent again");
});

// ---- 第九節 5: the reservation ----------------------------------------------------------------------------------
// planTripsNatural rebuilds the reservation every tick from the bees, so nothing can leak: a trip called off by
// rain, a bee asleep indoors, a finished trip holds nothing. Checked against an independent count over 3 days.
test("B-2 第九節 5: the nectar reservation is exactly the trips under way (sleep, rain and cancelled trips hold nothing)", () => {
  let rainTicks = 0, outsideSleep = 0;
  for (const id of ["F2", "S2024"]) {
    const state = gradeA(id);
    for (let t = 0; t < 5 * 1200; t++) {
      // Field sleep is rare in these runs: twice a day, bees out on a nectar trip are left with no stamina, so they
      // fall asleep where they are (GAME-036) and their frozen trip is checked too.
      if (t % 600 === 300) for (const bee of state.bees) if (isNectarTrip(bee) && (bee.phase === "outbound" || bee.phase === "gather")) bee.stamina = 0;
      colony.advance(state, 1);
      const rain = raining(state);
      let expected = 0;
      if (!rain) {
        for (const bee of state.bees) {
          // GAME-039-B-3: a pollen trip (bee.cargoKind) holds pollen, not nectar, in the same reservation pass.
          if (bee.cargoKind === "pollen") continue;
          if (bee.phase === "store") { expected += bee.cargo; continue; }
          if (!isNectarTrip(bee)) continue;
          const asleepOut = bee.phase === "sleep" && bee.sleep.outside;
          if (asleepOut) outsideSleep++;
          const phase = asleepOut ? bee.sleep.resume.phase : bee.phase;
          if (phase === "inbound") expected += bee.cargo;
          else if (phase === "leave" || phase === "outbound" || phase === "gather") expected += colony.forageYield(state, "nectar");
        }
      } else rainTicks++;
      assert.equal(plan(state).nectarReserved, expected, id + " tick " + state.tick);
    }
  }
  assert.ok(rainTicks > 0 && outsideSleep > 0, "the runs had rain (" + rainTicks + " ticks) and bees asleep in the field (" + outsideSleep + ")");
});

// ---- E9: forageYield is the one interface --------------------------------------------------------------------------
test("B-2 E9: forageYield 3 changes the cargo, the reservation and the demand; the water yield is colony.waterLoad", () => {
  assert.equal(colony.forageYield(natural("F1"), "nectar"), 6);
  assert.equal(colony.forageYield(natural("F1"), "water"), colony.waterLoad);
  assert.ok(params.defaults.forage.nectarLoad <= colony.settings.load, "nectarLoad ≤ settings.load (the save's cargo limit)");
  const state = natural("F2");
  colony.setNaturalParams(state, { forage: { nectarLoad: 3 } });
  assert.equal(colony.forageYield(state, "nectar"), 3);
  const stats = {};
  assert.equal(ledger.check(state, 1200, stats), null);
  assert.ok(stats.trips > 0);
  assert.equal(stats.taken, stats.trips * 3, "every trip took 3");
  const out = state.bees.filter((bee) => isNectarTrip(bee) && ["leave", "outbound", "gather"].includes(bee.phase)).length;
  if (!raining(state)) {
    const carried = state.bees.reduce((s, bee) => s + (bee.phase === "store" || (isNectarTrip(bee) && bee.phase === "inbound") ? bee.cargo || 0 : 0), 0);
    assert.equal(plan(state).nectarReserved, carried + 3 * out, "the reservation counts 3 per trip out");
  }
  // The demand divides the gap by the yield (⌈gap ÷ 3⌉ against ⌈gap ÷ 6⌉).
  const demandWith = (load, permille) => {
    const s = structuredClone(state);
    colony.setNaturalParams(s, { forage: { nectarLoad: load, reserveTargetPermille: permille } });
    let seen;
    colony.observeNatural(s, (result, demands) => { seen = demands.find((d) => d.source === "forage.nectar"); });
    colony.evaluateJobs(s);
    const sum = storage.summary(s);
    const held = sum.total + plan(s).nectarReserved;
    const target = Math.floor(sum.capacity * permille / 1000);
    return { count: seen.count, expected: Math.ceil(Math.max(0, Math.min(target - held, sum.capacity - held)) / load) };
  };
  const three = demandWith(3, 1000), six = demandWith(6, 1000);
  assert.ok(three.count > 0);
  assert.equal(three.count, three.expected, "the gap in trips of 3");
  assert.equal(six.count, six.expected, "the gap in trips of 6");
  assert.ok(three.count >= 2 * six.count - 1, "about twice the trips at half the yield: " + three.count + " vs " + six.count);
});

test("B-2 E9: forageYield 0 sends nobody, makes no demand, brings trips under way home empty, conserved, no stall", () => {
  const state = natural("F2");
  colony.advance(state, 300);
  while (!state.bees.some((bee) => isNectarTrip(bee) && (bee.phase === "outbound" || bee.phase === "gather"))) colony.advance(state, 1);
  colony.setNaturalParams(state, { forage: { nectarLoad: 0 } });
  let seen = null;
  colony.observeNatural(state, (result, demands) => { seen = demands.find((d) => d.source === "forage.nectar"); });
  const stats = {};
  let sent = 0, emptyHome = 0;
  for (let t = 0; t < 600; t++) {
    const before = new Map(state.bees.map((bee) => [bee.id, { phase: bee.phase, target: bee.target }]));
    assert.equal(ledger.check(state, 1, stats), null, "conserved at tick " + state.tick);
    for (const bee of state.bees) {
      const b = before.get(bee.id);
      if (b && b.phase === "rest" && bee.phase === "leave" && isNectarTrip(bee)) sent++;
      if (b && b.phase === "inbound" && Number.isInteger(b.target) && !colony.isWaterTarget(b.target) && bee.phase === "rest") emptyHome++;
    }
  }
  colony.observeNatural(state, null);
  assert.equal(sent, 0, "nobody sent for nectar");
  assert.ok(seen && seen.count === 0, "the demand is 0 (no division by zero)");
  assert.equal(stats.taken, 0, "nothing taken");
  assert.ok(emptyHome > 0, "trips under way came home empty-handed");
  assert.ok(!state.bees.some((bee) => isNectarTrip(bee) && ["leave", "outbound", "gather", "inbound"].includes(bee.phase)), "no nectar trip is stuck");
});

test("B-2 E9: the natural foraging code has no season, calendar or weather logic and no settings.load", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/colony.js"), "utf8").replace(/\r\n/g, "\n");
  const body = (name) => {
    const at = source.indexOf("function " + name + "(");
    assert.ok(at >= 0, name);
    return source.slice(at, source.indexOf("\n  }\n", at)).replace(/\/\/.*$/gm, "");
  };
  for (const name of ["forageYield", "planTripsNatural", "dispatchNatural", "gatherNatural"]) {
    const text = body(name);
    assert.ok(!/settings\.load/.test(text), name + " has no settings.load");
    assert.ok(!/calendar|season|weather|isNight|lowAt|ticksPerDay|dayOf/i.test(text), name + " reads no calendar, season or weather");
    assert.ok(!/flower\.nectar|state\.flowers|chooseFlower|regrowFlowers/.test(text), name + " reads no flower");
  }
  assert.ok(!/regrowFlowers\(/.test(body("stepNatural")), "the natural step does not regrow flowers");
  const jobsSource = fs.readFileSync(path.join(__dirname, "../src/colony-jobs.js"), "utf8");
  const nectar = jobsSource.slice(jobsSource.indexOf('name: "forage.nectar"'), jobsSource.indexOf('name: "forage.water"'));
  const naturalPart = nectar.slice(nectar.indexOf("const reserved"));
  assert.ok(!/settings\.load|flower|calendar|season|weather/.test(naturalPart), "the natural forage.nectar demand reads only its inputs");
});

// ---- 3.3: the demand ----------------------------------------------------------------------------------------------
test("B-2 3.3: forage.nectar = ⌈max(0, min(target − stock, capacity − stock)) ÷ yield⌉ with planTripsNatural's reservation", () => {
  let checked = 0;
  for (const id of ["F1", "F2", "S7"]) {
    const state = natural(id);
    colony.observeNatural(state, (result, demands) => {
      const sum = storage.summary(state);
      const held = sum.total + plan(state).nectarReserved;
      const target = Math.floor(sum.capacity * 200 / 1000);
      const expected = Math.ceil(Math.max(0, Math.min(target - held, sum.capacity - held)) / 6);
      assert.equal(demands.find((d) => d.source === "forage.nectar").count, expected, id + " tick " + state.tick);
      checked++;
    });
    colony.advance(state, 1200 * 3);
    colony.observeNatural(state, null);
  }
  assert.ok(checked >= 3 * 72);
  assert.equal(params.defaults.forage.reserveTargetPermille, 200);
  assert.equal(params.definitions.forage.reserveTargetPermille.calibrated, false);
  assert.throws(() => jobs.measureAll(natural("F1"), { rules: "natural" }), /nectarReserved/, "the natural demand needs the reservation");
});

// ---- 第九節 6 and the save --------------------------------------------------------------------------------------
test("B-2 第九節 6: no new save field; a trip's resource is read from isWaterTarget(bee.target)", () => {
  const state = natural("F1");
  const topKeys = Object.keys(state).sort();
  const beeKeys = new Set(state.bees.flatMap((bee) => Object.keys(bee)));
  colony.advance(state, 2400);
  assert.deepEqual(Object.keys(state).sort(), topKeys, "no new top-level field");
  // every bee field the legacy rules use over the same span, plus the natural (B-1, v15) defaults
  const legacy = lib.start("F1");
  const allowed = new Set([...beeKeys, ...Object.keys(colony.beeDefaults)]);
  for (let t = 0; t < 2400; t++) { colony.advance(legacy, 1); for (const bee of legacy.bees) for (const key of Object.keys(bee)) allowed.add(key); }
  for (const bee of state.bees) for (const key of Object.keys(bee)) assert.ok(allowed.has(key), "bee field " + key);
  for (const bee of state.bees) if (bee.target !== null && bee.target !== undefined) {
    assert.ok(Number.isInteger(bee.target) && bee.target >= 0 && bee.target < colony.tripSites.length);
  }
  const loaded = saves.read(saves.write(state, 9)).save.state;
  assert.ok(saves.validNaturalState(loaded));
  assert.equal(JSON.stringify(loaded), JSON.stringify(state));
  assert.equal(saves.read(saves.write(state, 9)).save.state.flowers.length, state.flowers.length);
});

// ---- E10: online = offline, determinism (F1, F2, S7; nothing excluded) ------------------------------------------------
// A natural save is unsupportedRules for the game (B-1 D4), so the routes are advance(N), N × advance(1) and
// advanceElapsed in irregular pieces at every speed (with a pendingMs remainder); save and load anywhere is
// tests/game-039-natural.test.cjs (B-1 第五節). The whole state is compared.
test("B-2 E10: under the natural rules advance(N), N × advance(1) and advanceElapsed give the same state; replays match", () => {
  const stepMs = colony.settings.stepMs;
  const pieces = (total, salt) => {
    const out = [];
    let left = total, k = salt;
    while (left > 0) {
      k = (Math.imul(k ^ (k >>> 13), 0x5bd1e995) + 0x9e3779b9) >>> 0;
      const piece = Math.min(left, [0, 1, 37, 99, 100, 101, 250, 1234, 4999][k % 9]);
      out.push(piece);
      left -= piece;
    }
    return out;
  };
  for (const id of ["F1", "F2", "S7"]) {
    const origin = natural(id);
    for (const n of [599, 6000]) {
      const expected = colony.advance(structuredClone(origin), n);
      assert.equal(JSON.stringify(colony.advance(structuredClone(origin), n)), JSON.stringify(expected), id + " N=" + n + " replay");
      const single = structuredClone(origin);
      for (let i = 0; i < n; i++) colony.advance(single, 1);
      assert.equal(JSON.stringify(single), JSON.stringify(expected), id + " N=" + n + " ×advance(1)");
      for (const speed of colony.speeds) {
        const remainder = Math.floor((stepMs - 1) / speed);
        const from = Object.assign(structuredClone(origin), { speed, pendingMs: 0 });
        const reference = colony.advance(structuredClone(from), n);
        reference.pendingMs = remainder * speed;
        const live = structuredClone(from);
        let ticks = 0;
        for (const ms of pieces(n * stepMs / speed + remainder, n + speed)) ticks += colony.advanceElapsed(live, ms);
        assert.equal(ticks, n);
        assert.equal(JSON.stringify(live), JSON.stringify(reference), id + " N=" + n + " advanceElapsed ×" + speed);
      }
    }
  }
});

// ---- B-1 leftover fixed in B-2 (09 18.1): state.jobs.lastJob does not depend on the order of state.bees --------------
test("B-2 18.1: shuffling state.bees before an evaluation leaves state.jobs.lastJob unchanged (lists of 2+ entries)", () => {
  const state = gradeA("F1");
  let checked = 0;
  for (let t = 0; t < 3 * colony.ticksPerDay && checked < 6; t++) {
    if (jobs.shouldEvaluate(state.tick + 1)) {
      const plain = structuredClone(state), shuffled = structuredClone(state);
      // a fixed permutation (reverse, then rotate by 3): no randomness in the test
      shuffled.bees.reverse();
      shuffled.bees.push(...shuffled.bees.splice(0, 3));
      colony.advance(plain, 1);
      colony.advance(shuffled, 1);
      if (plain.jobs.lastJob.length >= 2) {
        assert.deepEqual(shuffled.jobs.lastJob, plain.jobs.lastJob, "tick " + plain.tick);
        checked++;
      }
    }
    colony.advance(state, 1);
  }
  assert.ok(checked >= 3, "evaluations with a lastJob list of 2+ entries: " + checked);
});
