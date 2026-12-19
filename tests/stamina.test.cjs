// GAME-036: stamina, sleep, the shared low-stamina threshold, night demand and save v14.
"use strict";

const test = require("node:test");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony.js");
const comb = require("../src/comb-walk.js");
const saves = require("../src/save.js");
const space = require("../src/hive-space.js");
const storage = require("../src/hive-storage.js");
const weather = require("../src/weather.js");
const interior = require("../src/hive-interior.js");
const world = require("../src/hive-world.js");
const hud = require("../src/hud-summary.js");

const day = colony.ticksPerDay;
const hour = day / 24;
const noon = 12 * hour;
const { stamina } = colony;
const fixture = (name) => readFileSync(join(__dirname, "fixtures", name), "utf8");

// A quiet daytime hive: sunny for a while, no building, no laying, flowers full, water topped up.
function scene({ seed = 7, tick = day + noon, cells = 8, bees = [] } = {}) {
  const state = colony.initialState(seed);
  state.tick = tick;
  state.weatherStart = tick;
  state.buildAt = tick + 100 * day;
  state.queen.layAt = tick + 100 * day;
  while (state.cells.length < cells) {
    state.cells.push({ ...colony.hiveSite(state.cells.length) });
    space.appendCell(state.hive3d);
    state.stores.push(null);
  }
  state.bees = bees.map((props) => Object.assign(colony.newWorker(state), { bornAt: tick - 10 * day }, props));
  colony.seedHeldWater(state, colony.initialWater(state.bees.length));
  return state;
}

const idle = (props = {}) => ({ phase: "rest", elapsed: colony.settings.restTicks - 1, target: null, cargo: 0, ...props });
const field = (phase, target, elapsed, props = {}) => ({ phase, target, elapsed, cargo: 0, ...props });
function trips(state) {
  const stock = storage.summary(state);
  const raining = weather.phase(weather.position(state.tick, state.weatherStart)) === "rainy";
  return colony.planTrips(state, state.bees.length, stock.capacity - stock.total, raining, colony.waterStock(state));
}
function until(state, done, limit) {
  for (let i = 0; i < limit; i++) {
    if (done(state)) return i;
    colony.advance(state, 1);
  }
  assert.fail("condition not reached in " + limit + " ticks");
}
const byId = (state, id) => state.bees.find((bee) => bee.id === id);

// ---- 1. Threshold, night window, recovery ----

test("one threshold by time of day: 300 by day, 450 at night, a 200-tick line at dusk and at dawn", () => {
  assert.ok(stamina.nightLow <= Math.min(stamina.wake - 300, stamina.max - 1));
  assert.deepEqual([stamina.max, stamina.drain, stamina.recover, stamina.low, stamina.wake, stamina.nightLow, stamina.ramp],
    [1000, 1, 3, 300, 900, 450, 200]);
  const at = (h, extra = 0) => day + h * hour + extra;
  assert.equal(colony.lowAt(at(12)), 300);
  assert.equal(colony.lowAt(at(20)), 300);
  assert.equal(colony.lowAt(at(20, 100)), 375);
  assert.equal(colony.lowAt(at(20, 200)), 450);
  assert.equal(colony.lowAt(at(24 + 3)), 450);
  assert.equal(colony.lowAt(at(24 + 6)), 450);
  assert.equal(colony.lowAt(at(24 + 6, 100)), 375);
  assert.equal(colony.lowAt(at(24 + 6, 200)), 300);
  assert.equal(colony.isNight(at(20) - 1), false);
  assert.equal(colony.isNight(at(20)), true);
  assert.equal(colony.isNight(at(24 + 6) - 1), true);
  assert.equal(colony.isNight(at(24 + 6)), false);
});

test("an idle bee below the shared threshold falls asleep; at the threshold it takes work (day and dusk)", () => {
  for (const [tick, low] of [[day + noon, 300], [day + 20 * hour + 100, 375]]) {
    const state = scene({ tick: tick - 1, bees: [idle({ stamina: low - 1 }), idle({ stamina: low })] });
    const [tired, fresh] = state.bees;
    colony.advance(state, 1);
    assert.equal(colony.lowAt(state.tick), low);
    assert.equal(tired.phase, "sleep");
    assert.deepEqual(tired.sleep, { at: state.tick, outside: false });
    assert.ok(comb.validPose(tired.pose, state.hive3d.cells.length));
    assert.equal(tired.rest, undefined);
    assert.equal(fresh.phase, "leave", "the bee at the threshold takes the field seat");
    assert.equal(fresh.stamina, low);
  }
});

test("idle and sheltering keep stamina; work costs 1 a tick; sleep restores 3 a tick indoors and out", () => {
  const state = scene({ bees: [idle({ stamina: 500 }), field("outbound", 0, 3, { stamina: 700 }),
    idle({ stamina: 100 }), field("outbound", 1, 4, { stamina: 1 })] });
  state.flowers.forEach((flower) => { flower.nectar = 0; });
  const [resting, flying, indoor, outdoor] = state.bees;
  colony.advance(state, 1);
  assert.equal(resting.stamina, 500);
  assert.equal(flying.stamina, 699);
  assert.equal(indoor.phase, "sleep");
  assert.equal(outdoor.phase, "sleep");
  assert.equal(outdoor.sleep.outside, true);
  colony.advance(state, 1);
  assert.equal(indoor.stamina, 103);
  assert.equal(outdoor.stamina, 3);
  // 0 → 900 takes 300 ticks.
  colony.advance(state, 298);
  assert.equal(outdoor.phase, "sleep");
  assert.equal(outdoor.stamina, 897);
  colony.advance(state, 1);
  assert.equal(outdoor.phase, "outbound");
  assert.equal(outdoor.stamina, 900);

  // A gathering bee shelters for its flight home plus the time it had gathered.
  const rain = scene({ bees: [field("gather", 0, 3, { stamina: 640 })] });
  rain.weatherStart = rain.tick - weather.rainAt + 1;
  colony.advance(rain, 1);
  assert.equal(rain.bees[0].phase, "shelter");
  const kept = rain.bees[0].stamina;
  colony.advance(rain, 5);
  assert.equal(rain.bees[0].phase, "shelter");
  assert.equal(rain.bees[0].stamina, kept);
});

// One long run per size across two nights, checked every tick.
function invariants(state, ticks) {
  const stuck = new Map();
  let sleeps = 0, outside = 0, wakes = 0, offers = 0;
  for (let t = 0; t < ticks; t++) {
    const before = new Map(state.bees.map((bee) => [bee.id, { phase: bee.phase, stamina: bee.stamina,
      resume: bee.sleep?.resume?.phase, outside: bee.sleep?.outside }]));
    colony.advance(state, 1);
    const low = colony.lowAt(state.tick);
    for (const bee of state.bees) {
      assert.ok(Number.isInteger(bee.stamina) && bee.stamina >= 0 && bee.stamina <= stamina.max, "stamina " + bee.id);
      const was = before.get(bee.id);
      if (!was) continue;
      if (was.phase !== "sleep" && bee.phase === "sleep") {
        sleeps++;
        if (bee.sleep.outside) {
          outside++;
          assert.equal(bee.stamina, 0, "outside sleep only at 0");
          assert.ok(["outbound", "gather", "inbound"].includes(bee.sleep.resume.phase));
        } else {
          // From idle; a water carrier whose handoff completes earlier in the same tick is idle by then.
          assert.ok(["rest", "unload"].includes(was.phase), "indoor sleep only from idle, not " + was.phase);
          assert.ok(bee.stamina < low, "asleep below the shared threshold");
          assert.ok(was.stamina < stamina.wake, "a rested idle bee never falls asleep");
        }
      }
      if (was.phase === "sleep" && bee.phase !== "sleep") {
        wakes++;
        assert.ok(bee.stamina >= stamina.wake);
        // Outside, the frozen trip carries on from where it stopped (and may finish on the same tick).
        if (was.outside) assert.ok(["outbound", "gather", "inbound", "shelter", "unload", "store", "rest"].includes(bee.phase));
        else assert.equal(bee.phase, "rest");
      }
      if (was.phase === "rest" && ["leave", "fan", "haul", "receive"].includes(bee.phase)) {
        offers++;
        assert.ok(bee.stamina >= low, "work only at or above the threshold (" + bee.phase + ")");
      }
      if (bee.phase === "rest" && bee.stamina < low) {
        stuck.set(bee.id, (stuck.get(bee.id) || 0) + 1);
        assert.ok(stuck.get(bee.id) <= stamina.stuckTicks, "awake and tired for too long: " + bee.id);
      } else stuck.delete(bee.id);
    }
  }
  return { sleeps, outside, wakes, offers };
}

test("every tick over two days: shared threshold, no rested bee asleep, waking at 900, nobody stuck tired", () => {
  for (const count of [10, 30, 60]) {
    const state = scene({ tick: day + 18 * hour, cells: 40,
      bees: Array.from({ length: count }, (_, i) => idle({ stamina: 200 + (i * 97) % 800, bornAt: day - (i % 28) * day })) });
    state.delivered = storage.deposit(state, storage.cellCapacity * 10, true);
    const seen = invariants(state, 2 * day);
    assert.ok(seen.sleeps > 0 && seen.wakes > 0 && seen.offers > 0, JSON.stringify(seen));
  }
});

// ---- 2. Safe wrap-up ----

test("a tired fanner leaves at any tick and the cell keeps its ripening count for the next fanner", () => {
  for (const offset of [0, 1]) {
    // offset 0: the next tick is a rebalance tick (tick % 48 === 0); offset 1: an ordinary tick.
    const base = day + noon;
    const tick = base - (base % 48) + 48 - 1 - offset;
    const state = scene({ tick, bees: [] });
    state.stores[3] = { honey: 0, fresh: [{ amount: storage.cellCapacity, fan: 100 }] };
    state.delivered = storage.cellCapacity;
    const fanner = Object.assign(colony.newWorker(state), { phase: "fan", cell: 3, elapsed: 50, target: null, cargo: 0,
      pose: comb.workPose(3), stamina: stamina.low - 50 });
    state.bees = [fanner, ...Array.from({ length: 8 }, () => Object.assign(colony.newWorker(state), idle()))];
    state.flowers.forEach((flower) => { flower.nectar = 0; });
    colony.advance(state, 1);
    assert.equal(fanner.phase, "rest", "released this tick");
    assert.equal(fanner.cell, undefined);
    assert.equal(state.stores[3].fresh[0].fan, 100, "the batch keeps its count");
    colony.advance(state, 1);
    assert.equal(fanner.phase, "sleep");
    until(state, (s) => s.bees.slice(1).some((bee) => bee.phase === "fan"), 100);
    until(state, (s) => !s.stores[3]?.fresh.length || s.stores[3].fresh[0].fan > 100, 200);
    assert.ok(!state.stores[3].fresh.length || state.stores[3].fresh[0].fan > 100, "the next fanner carries on from 100");
  }
});

test("a tired porter: one carrying honey delivers first, one without honey is released", () => {
  const read = saves.read(fixture("game-033-save-v11.json"));
  const state = read.save.state;
  const porter = state.bees.find((bee) => bee.phase === "haul" && bee.haul.picked);
  porter.stamina = 5;
  const target = porter.haul.target;
  const meals = () => state.brood.find((young) => young.cell === target)?.meal || 0;
  const before = meals();
  const steps = [];
  while (porter.phase === "haul") {
    colony.advance(state, 1);
    steps.push(porter.phase);
  }
  assert.ok(steps.length > 1, "it keeps walking at normal speed");
  assert.ok(meals() > before || state.brood.find((young) => young.cell === target)?.feeds > 0);
  colony.advance(state, 1);
  assert.equal(porter.phase, "sleep");

  // Wait for a porter on its way to pick up, then tire it.
  until(state, (s) => s.bees.some((bee) => bee.phase === "haul" && !bee.haul.picked && bee.stamina >= colony.lowAt(s.tick)), 4000);
  const walker = state.bees.find((bee) => bee.phase === "haul" && !bee.haul.picked);
  walker.stamina = 10;
  colony.advance(state, 1);
  assert.equal(walker.phase, "rest");
  assert.equal(walker.cargo, 0);
  colony.advance(state, 1);
  assert.equal(walker.phase, "sleep");
});

test("low stamina keeps the normal speed: a tired forager brings its nectar in, unloads it, then sleeps", () => {
  const make = (energy) => {
    const state = scene({ bees: [field("inbound", 0, 2, { cargo: 6, stamina: energy })] });
    state.flowers.forEach((flower) => { flower.nectar = 0; });
    return state;
  };
  // 30 is enough to land (about 22 ticks) and then runs out indoors while unloading.
  const tired = make(30);
  const fresh = make(1000);
  const trail = [];
  while (fresh.bees[0].phase !== "rest") {
    colony.advance(tired, 1);
    colony.advance(fresh, 1);
    trail.push(fresh.bees[0].phase);
    assert.equal(tired.bees[0].phase, fresh.bees[0].phase, "same pace at tick " + trail.length);
    assert.equal(tired.bees[0].elapsed, fresh.bees[0].elapsed);
  }
  assert.ok(trail.includes("store"));
  assert.equal(tired.bees[0].stamina, 0, "indoor work at 0 is finished");
  assert.equal(tired.delivered, 6);
  assert.equal(fresh.delivered, 6);
  colony.advance(tired, 1);
  assert.equal(tired.bees[0].phase, "sleep");
  assert.equal(tired.delivered, 6);
});

test("a tired water carrier still hands its water over, then sleeps", () => {
  const water = colony.flowerSites.length;
  const state = scene({ bees: [field("inbound", water, 2, { cargo: colony.waterLoad, stamina: 50 }),
    idle(), idle(), idle()] });
  colony.seedHeldWater(state, 0);
  const carrier = state.bees[0];
  until(state, () => carrier.phase === "rest" || carrier.phase === "sleep", 300);
  assert.equal(colony.waterStock(state), colony.waterLoad);
  until(state, () => carrier.phase === "sleep", 20);
});

// ---- 3. Asleep out in the field ----

test("out in the field at 0: sleeps on the spot, keeps its claim, resumes once and delivers exactly once", () => {
  const state = scene({ bees: [field("outbound", 0, 5, { stamina: 1 }), idle()] });
  state.flowers.forEach((flower, index) => { flower.nectar = index === 0 ? colony.settings.load : 0; });
  const [sleeper, other] = state.bees;
  colony.advance(state, 1);
  assert.equal(sleeper.phase, "sleep");
  assert.deepEqual(sleeper.sleep, { at: state.tick, outside: true, resume: { phase: "outbound", elapsed: 5 } });
  assert.equal(sleeper.target, 0);
  assert.equal(sleeper.pose, undefined);
  assert.equal(trips(state).claims[0], 1, "the frozen trip still claims its flower");
  assert.equal(trips(state).nectarReserved, colony.settings.load);
  const spot = colony.beePosition(sleeper, 0);
  assert.deepEqual(colony.beePosition(sleeper, .7), spot, "drawn still");
  // The only nectar is claimed: the idle bee does not set out while the flowers regrow nothing (first 40 ticks).
  for (let i = 0; i < 40; i++) {
    colony.advance(state, 1);
    assert.equal(other.phase, "rest");
  }
  state.bees.splice(1, 1); // From here only the sleeper's own load is counted.
  until(state, () => sleeper.phase !== "sleep", 310);
  assert.equal(sleeper.phase, "outbound");
  assert.ok(sleeper.elapsed >= 5);
  until(state, () => sleeper.phase === "rest" || sleeper.phase === "sleep", 400);
  assert.equal(state.delivered, colony.settings.load, "stored exactly once");
});

test("an asleep forager whose flower ran dry comes home empty; waking in rain goes to shelter; rain never wakes it", () => {
  const dry = scene({ bees: [field("gather", 2, 4, { stamina: 1 })] });
  dry.flowers.forEach((flower) => { flower.nectar = 0; });
  colony.advance(dry, 1);
  assert.equal(dry.bees[0].phase, "sleep");
  // The flower is empty when it wakes.
  until(dry, (s) => s.bees[0].stamina >= stamina.wake - stamina.recover, 310);
  dry.flowers.forEach((flower) => { flower.nectar = 0; flower.regen = 0; });
  colony.advance(dry, 1);
  assert.equal(dry.bees[0].phase, "gather");
  until(dry, (s) => s.bees[0].phase === "rest" || s.bees[0].phase === "sleep", 200);
  assert.equal(dry.delivered, 0);
  assert.equal(dry.bees[0].cargo, 0);

  const wet = scene({ bees: [field("outbound", 0, 3, { stamina: 1 })] });
  colony.advance(wet, 1);
  const sleeper = wet.bees[0];
  assert.equal(sleeper.phase, "sleep");
  // Rain starts while it sleeps and is still falling when it wakes.
  wet.weatherStart = wet.tick - weather.rainAt + 10;
  for (let i = 0; i < 9; i++) colony.advance(wet, 1);
  assert.equal(sleeper.phase, "sleep", "rain does not wake a sleeper");
  sleeper.stamina = stamina.wake - stamina.recover;
  colony.advance(wet, 1);
  assert.equal(weather.phase(weather.position(wet.tick, wet.weatherStart)), "rainy");
  assert.equal(sleeper.phase, "shelter");
});

// ---- 3b. Night demand ----

test("night scales only the nectar seats (×0.25, at least 1) and the fan seats (×0.5)", () => {
  assert.deepEqual([1, 2, 3, 4, 6, 8, 12].map(colony.nightNectar), [1, 1, 1, 1, 2, 2, 3]);
  assert.equal(colony.nightNectar(0), 0);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(colony.nightFan), [0, 1, 1, 2, 2, 3]);
  const dispatched = (tick) => {
    const state = scene({ tick: tick - 1, cells: 40, bees: Array.from({ length: 60 }, () => idle()) });
    colony.advance(state, 1);
    return state.bees.filter((bee) => bee.phase === "leave").length;
  };
  const daySeats = dispatched(day + noon);
  const nightSeats = dispatched(2 * day + 2 * hour);
  assert.ok(daySeats >= 6, "day " + daySeats);
  assert.equal(nightSeats, colony.nightNectar(daySeats));
  // Water seats are not on the night list.
  const thirsty = (tick) => {
    const state = scene({ tick: tick - 1, cells: 40, bees: Array.from({ length: 60 }, () => idle()) });
    colony.seedHeldWater(state, 0);
    colony.advance(state, 1);
    return state.bees.filter((bee) => bee.phase === "leave" && colony.isWaterTarget(bee.target)).length;
  };
  assert.equal(thirsty(2 * day + 2 * hour), thirsty(day + noon));
  // Fan seats halve at night.
  const fans = (tick) => {
    const state = scene({ tick: tick - 1, cells: 20, bees: Array.from({ length: 12 }, () => idle()) });
    for (const cell of [2, 3, 4, 5]) state.stores[cell] = { honey: 0, fresh: [{ amount: storage.cellCapacity, fan: 0 }] };
    state.delivered = 4 * storage.cellCapacity;
    state.flowers.forEach((flower) => { flower.nectar = 0; });
    colony.advance(state, 1);
    return state.bees.filter((bee) => bee.phase === "fan").length;
  };
  const midnight = 2 * day + 48 * Math.ceil(hour / 48);
  assert.equal(fans(day + noon - (day + noon) % 48 + 48), 4);
  assert.equal(fans(midnight), 2);
});

test("rain at night still recalls foragers", () => {
  const state = scene({ tick: 2 * day + 2 * hour, bees: [field("outbound", 0, 3), field("gather", 1, 2)] });
  state.weatherStart = state.tick - weather.rainAt + 1;
  colony.advance(state, 1);
  assert.ok(colony.isNight(state.tick));
  assert.deepEqual(state.bees.map((bee) => bee.phase), ["shelter", "shelter"]);
});

// ---- 4. Dying while asleep ----

test("a sleeper dies on its lifespan like any bee: claims and reservations go, nothing is stored twice", () => {
  const water = colony.flowerSites.length;
  const cases = [
    { name: "asleep indoors with held water", bee: idle({ stamina: 10 }) },
    { name: "asleep outside bringing nectar", bee: field("inbound", 0, 4, { cargo: 6, stamina: 1 }) },
    { name: "asleep outside holding a flower claim", bee: field("outbound", 0, 4, { stamina: 1 }) },
    { name: "asleep outside on a water trip", bee: field("gather", water, 4, { stamina: 1 }) },
  ];
  for (const { name, bee } of cases) {
    const state = scene({ bees: [bee] });
    state.delivered = storage.deposit(state, 20, true);
    const sleeper = state.bees[0];
    sleeper.heldWater = 3;
    colony.advance(state, 1);
    assert.equal(sleeper.phase, "sleep", name);
    const bornAt = sleeper.bornAt;
    colony.advance(state, 5);
    assert.equal(sleeper.bornAt, bornAt, "sleep does not pause ageing");
    const before = { plan: trips(state), stock: colony.waterStock(state), delivered: state.delivered, total: storage.summary(state).total };
    // Due on the next tick.
    sleeper.lifespanTicks = state.tick + 1 - sleeper.bornAt;
    colony.advance(state, 1);
    assert.equal(byId(state, sleeper.id), undefined, name);
    const after = trips(state);
    assert.equal(state.delivered, before.delivered, name + ": no extra delivery");
    assert.equal(storage.summary(state).total, before.total, name + ": stores untouched");
    assert.equal(colony.waterStock(state), before.stock - 3, name + ": held water goes with the bee");
    if (name.includes("nectar")) assert.equal(after.nectarReserved, before.plan.nectarReserved - 6);
    if (name.includes("claim")) {
      assert.equal(before.plan.claims[0], 1);
      assert.equal(after.claims[0], 0);
    }
    if (name.includes("water trip")) {
      assert.equal(before.plan.waterCrew, 1);
      assert.equal(after.waterCrew, 0);
      assert.equal(after.waterReserved, 0);
    }
    assert.equal(hud.selectionInfo(state, { kind: "bee", id: sleeper.id }, 100), null);
    assert.equal(interior.locate(state, sleeper.id), null);
  }
});

// ---- 5. Save v14 ----

test("a real v13 save and a v12 save load as v14 with full stamina and nothing else changed", () => {
  const raw = fixture("game-035-save-v13.json");
  const old = JSON.parse(raw);
  const read = saves.read(raw);
  assert.equal(read.kind, "ready");
  assert.equal(read.sourceVersion, 13);
  assert.equal(read.save.saveVersion, 15);
  const state = read.save.state;
  assert.ok(state.bees.every((bee) => bee.stamina === stamina.max));
  assert.deepEqual(state.bees.map(({ stamina: _, ...bee }) => bee), old.state.bees);
  assert.deepEqual(withoutV15({ ...state, bees: [] }), { ...old.state, bees: [] });
  assert.ok(!state.bees.some((bee) => bee.phase === "sleep"));
  colony.advance(state, 10);
  assert.equal(saves.read(saves.write(state)).kind, "ready");

  const seam = saves.read(fixture("game-034-seam-save-v12.json"));
  assert.equal(seam.kind, "ready");
  assert.equal(seam.save.saveVersion, 15);
  assert.ok(seam.save.state.bees.every((bee) => bee.stamina === stamina.max));
  const oldBees = JSON.parse(fixture("game-034-seam-save-v12.json")).state.bees;
  assert.deepEqual(seam.save.state.bees.map((bee) => [bee.id, bee.phase, bee.cargo, bee.target]),
    oldBees.map((bee) => [bee.id, bee.phase, bee.cargo, bee.target]));
  // A v13 file that already has v14 fields is not trusted.
  for (const bad of [{ stamina: 500 }, { phase: "sleep", sleep: { at: 0, outside: false } }]) {
    const forged = JSON.parse(raw);
    Object.assign(forged.state.bees[0], bad);
    assert.equal(saves.read(JSON.stringify(forged)).kind, "invalid");
  }
});

function sleepers() {
  const state = scene({ bees: [idle({ stamina: 10 }), field("inbound", 0, 3, { cargo: 6, stamina: 1 }),
    field("gather", colony.flowerSites.length, 2, { stamina: 1 }), idle(), idle()] });
  colony.advance(state, 1);
  assert.deepEqual(state.bees.slice(0, 3).map((bee) => bee.phase), ["sleep", "sleep", "sleep"]);
  return state;
}

test("v14 saves keep indoor and outdoor sleepers, reject broken ones, and replay like live play", () => {
  const state = sleepers();
  const read = saves.read(saves.write(state, 5));
  assert.equal(read.kind, "ready");
  assert.deepEqual(read.save.state, state);
  const broken = [
    (s) => { delete s.bees[0].stamina; },
    (s) => { s.bees[0].stamina = 1001; },
    (s) => { s.bees[0].stamina = stamina.wake; },
    (s) => { delete s.bees[0].sleep; },
    (s) => { s.bees[0].sleep.at = s.tick + 1; },
    (s) => { s.bees[0].cargo = 2; },
    (s) => { delete s.bees[0].pose; },
    (s) => { s.bees[0].rest = { woke: 0, at: 0 }; },
    (s) => { s.bees[0].sleep.resume = { phase: "outbound", elapsed: 0 }; },
    (s) => { s.bees[1].pose = comb.workPose(0); },
    (s) => { s.bees[1].sleep.resume.phase = "rest"; },
    (s) => { s.bees[1].sleep.resume.elapsed = 999; },
    (s) => { delete s.bees[1].sleep.resume; },
    (s) => { s.bees[1].cargo = 99; },
    (s) => { s.bees[3].sleep = { at: 0, outside: false }; },
    (s) => { s.bees[0].sleep.outside = "no"; },
  ];
  broken.forEach((mutate, index) => {
    const copy = structuredClone(state);
    mutate(copy);
    assert.equal(saves.read(saves.write(copy, 5)).kind, "invalid", "mutation " + index);
  });
});

test("live play, save/load in the middle and offline replay agree across a night with sleep and wrap-up", () => {
  const start = scene({ tick: day + 19 * hour, cells: 30,
    bees: Array.from({ length: 30 }, (_, i) => idle({ stamina: 250 + (i * 131) % 700 })) });
  start.delivered = storage.deposit(start, storage.cellCapacity * 6, true);
  const live = structuredClone(start);
  const ticks = 3000;
  let slept = false;
  for (let i = 0; i < ticks; i++) {
    colony.advance(live, 1);
    slept ||= live.bees.some((bee) => bee.phase === "sleep");
  }
  assert.ok(slept);
  const half = structuredClone(start);
  colony.advance(half, 1700);
  const reloaded = saves.read(saves.write(half, 0)).save;
  colony.advance(reloaded.state, ticks - 1700);
  assert.deepEqual(reloaded.state, live);
  const offline = saves.read(saves.write(start, 0)).save;
  const caught = saves.catchUp(offline, ticks * colony.settings.stepMs);
  assert.equal(caught.ticks, ticks);
  assert.deepEqual(offline.state, live);
  assert.ok(ticks * colony.settings.stepMs <= saves.offlineLimitMs);
});

// ---- 6. Drawing and selection read the same state ----

test("indoor sleepers are drawn on their comb pose and found by ID; outdoor sleepers in the field, still", () => {
  const state = sleepers();
  const [indoor, outdoor] = state.bees;
  const layer = state.hive3d.cells[indoor.pose.cell].layer;
  const mark = interior.actors(state, layer).find((item) => item.id === indoor.id);
  assert.ok(mark && mark.sleeping && Number.isFinite(mark.x) && Number.isFinite(mark.y));
  assert.deepEqual(interior.locate(state, indoor.id), interior.present(state, layer).find((item) => item.id === indoor.id));
  assert.equal(interior.locate(state, outdoor.id), null);
  const scene3d = world.create(state.hive3d.cells);
  assert.equal(world.flightPoint(scene3d, indoor, 0), null);
  const point = world.flightPoint(scene3d, outdoor, 1);
  assert.ok(point && [point.x, point.y, point.z].every(Number.isFinite));
  assert.deepEqual(world.flightPoint(scene3d, outdoor, 1, .9), point, "still");
  assert.ok(world.workers(scene3d, state.bees, 0, 24).length >= 2);
  const inside = hud.selectionInfo(state, { kind: "bee", id: indoor.id }, 100).details;
  const outside = hud.selectionInfo(state, { kind: "bee", id: outdoor.id }, 100).details;
  assert.match(inside, /狀態 睡眠中/);
  assert.match(inside, /位置 第 \d+ 層/);
  assert.match(inside, /體力 1[0-9]／1000/);
  assert.match(outside, /狀態 睡著了/);
  assert.match(outside, /位置 地表（巢外）/);
  assert.match(outside, /攜帶 花蜜 6 滴/);
  const counts = Object.fromEntries(hud.activity(state).map((row) => [row.key, row.count]));
  assert.equal(counts.sleep, 3);
  assert.equal(counts.work + counts.rest + counts.sleep, state.bees.length);
});
