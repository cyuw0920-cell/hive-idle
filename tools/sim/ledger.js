"use strict";
// GAME-039-B-1 (07 任務單第七節 2, 停止條件 8): a tick-by-tick ledger of the existing resources, for either rule set.
//
// Nectar/honey Q = flowers + nectar carried by foragers + porters' honey + stores (fresh + honey) + legacyReserve
//                  + the queen's meal so far + larvae's partial meals.
// Water W = water held by bees + water carried by water carriers.
// Each tick ΔQ and ΔW must equal what the rules may create or use up in that tick, each computed from the state:
//   Q: + flower regrowth; − a laid egg (the meal: need), − a finished larva meal (partial meal + the delivered load),
//      − an expansion (expansionCost), − the cargo of a bee that died.
//   W: + a water load picked up at a source; − drinking (every waterUseTicks); − the cargo of a carrier who gave up
//      or died; − water held by a bee that died.
// Nothing else may change them. check(state, ticks) advances the state and returns the first mismatch (or null).
//
// GAME-039-B-2 (09 任務單 E1, 15.1 #3): under the natural rules the flowers are scenery, not nectar: Q leaves them
// out, there is no regrowth, and the source is the field itself: + the cargo of every nectar trip that finished
// gathering in the tick. That cargo must equal forageYield(state, "nectar") of that tick; check() counts the trips
// and the nectar taken (stats.trips, stats.taken, stats.yieldSum = Σ the tick's forageYield per trip) and reports
// a trip whose cargo differs as a mismatch. The legacy ledger is unchanged.
//
// GAME-039-B-3 (10 任務單 E1): pollen P = pollen carried by pollen trips (bee.cargoKind) + state.pollenStore (raw +
// curing + bee bread). Each tick ΔP = + the cargo of every pollen trip that finished gathering (must equal
// forageYield(state, "pollen"); stats.pollenTrips) − the cargo of a pollen bee that died − what the test consumer
// took (options.consumer, tools/sim/consumer.js). Processing (raw → curing) and curing (→ bread × breadPerPollen, 1)
// leave P unchanged; each process started curing this tick (a curing entry with until = tick + cureTicks) uses
// pollen.honeyPerProcess honey: ΔQ −= that (stats.processes). state.resources.bread (inert, L15) is in no account.
const colony = require("../../src/colony.js");
const storage = require("../../src/hive-storage.js");
const nursery = require("../../src/nursery.js");
const params = require("../../src/colony-params.js");
const consumers = require("./consumer.js");

const waterUseTicks = 120;
const isWater = (bee) => Number.isInteger(bee.target) && colony.isWaterTarget(bee.target);

const isNatural = (state) => state.rulesVersion === colony.rulesVersions.natural;

// flowers: whether Q counts the flowers' nectar (by default under the legacy rules only).
function totals(state, flowers = !isNatural(state)) {
  let q = 0, w = 0;
  if (flowers) for (const flower of state.flowers) q += flower.nectar;
  for (const room of state.stores) if (room) q += storage.amount(room);
  q += state.legacyReserve || 0;
  q += state.queen?.wait?.got || 0;
  for (const young of state.brood) q += young.meal || 0;
  for (const bee of state.bees) {
    w += bee.heldWater || 0;
    if (!bee.cargo) continue;
    if (bee.cargoKind === "pollen") continue;
    if (bee.phase === "haul" || bee.phase === "store" || !isWater(bee)) q += bee.cargo;
    else w += bee.cargo;
  }
  return { q, w };
}
// The pollen account P (natural rules): the store and the pollen carried by pollen trips.
function pollenTotal(state) {
  let p = state.pollenStore ? colony.pollenHeld(state) : 0;
  for (const bee of state.bees) if (bee.cargoKind === "pollen") p += bee.cargo || 0;
  return p;
}

// What the coming tick may create or use, read from the state before it, completed after it.
function expectations(before, after) {
  const natural = isNatural(after);
  let regrow = 0;
  if (!natural) for (const flower of before.flowers) if (flower.nectar < colony.settings.flowerCapacity && flower.regen === colony.settings.regenTicks - 1) regrow++;
  let q = regrow, w = 0, p = 0;
  const notes = [];
  const pickups = [], pollenPickups = [];
  // processing: each curing entry started this tick used the honey of one process
  let processes = 0;
  if (natural && after.pollenStore) {
    const due = after.tick + params.defaults.pollen.cureTicks;
    for (const c of after.pollenStore.curing) if (c.until === due) processes++;
    if (processes) { q -= processes * params.defaults.pollen.honeyPerProcess; notes.push("process"); }
  }
  // a laid egg: the queen's meal is used
  if (after.brood.some((young) => young.bornAt === after.tick) && before.queen?.wait) { q -= before.queen.wait.need; notes.push("lay"); }
  // finished larva meals
  const beforeYoung = new Map(before.brood.map((young) => [young.cell + ":" + young.bornAt, young]));
  const beforeBees = new Map(before.bees.map((bee) => [bee.id, bee]));
  for (const young of after.brood) {
    const was = beforeYoung.get(young.cell + ":" + young.bornAt);
    if (!was || (young.feeds || 0) <= (was.feeds || 0)) continue;
    const porter = after.bees.find((bee) => { const b = beforeBees.get(bee.id); return b && b.phase === "haul" && b.haul.role === "larva" && b.haul.target === young.cell && b.cargo > 0 && !bee.cargo; });
    q -= (was.meal || 0) + (porter ? beforeBees.get(porter.id).cargo : 0);
    notes.push("feed");
  }
  if (after.cells.length > before.cells.length) { q -= colony.expansionCost(before); notes.push("expand"); }
  // deaths
  const alive = new Set(after.bees.map((bee) => bee.id));
  let deathLoss = 0;
  for (const bee of before.bees) {
    if (alive.has(bee.id)) continue;
    w -= bee.heldWater || 0;
    if (bee.cargo) {
      if (bee.cargoKind === "pollen") p -= bee.cargo;
      else if (bee.phase === "haul" || bee.phase === "store" || !isWater(bee)) { q -= bee.cargo; deathLoss += bee.cargo; }
      else w -= bee.cargo;
    }
    notes.push("death");
  }
  // water: picked up, drunk, given up
  for (const bee of after.bees) {
    const was = beforeBees.get(bee.id);
    if (!was) continue;
    // natural: a nectar trip that finished gathering brings its cargo from the field
    if (natural && was.phase === "gather" && !isWater(was) && bee.phase === "inbound") {
      if (bee.cargoKind === "pollen") { p += bee.cargo || 0; pollenPickups.push(bee.cargo || 0); }
      else { q += bee.cargo || 0; pickups.push(bee.cargo || 0); }
    }
    if (isWater(was) && !was.cargo && isWater(bee) && bee.cargo) w += bee.cargo;
    if (was.phase === "unload" && was.cargo && !bee.cargo && bee.waterRestUntil === after.tick + 240) { w -= was.cargo; notes.push("timeout"); }
  }
  if (after.tick % waterUseTicks === 0) {
    let held = 0;
    for (const bee of before.bees) if (alive.has(bee.id)) held += bee.heldWater || 0;
    w -= Math.min(Math.ceil(before.bees.filter((bee) => alive.has(bee.id)).length / 8), held);
  }
  // GAME-039-B-4 B0 (b4-design 第三節): a meal that ended in this tick (eat → other phase, satiety went up) used one
  // nectar from the bee's own cargo or honeyPerMeal honey through storage.spend.
  // B0b (b4-design 第七節): with the comparison switch spendAtStart the honey is taken when the meal starts (bee.eat.paid).
  // B1 (src/colony.js, eat = { ticks, started }): always taken when the meal starts.
  const paidAtStart = (eat) => eat.paid === true || !Object.hasOwn(eat, "from");
  if (natural) {
    for (const bee of after.bees) {
      const was = beforeBees.get(bee.id);
      if (bee.phase === "eat" && bee.eat && paidAtStart(bee.eat) && (!was || was.phase !== "eat")) {
        // B0c (b4-design 第九節): a meal of the bee's own load (#4) takes one nectar of it
        q -= bee.eat.from === "cargo" ? 1 : params.defaults.satiety.honeyPerMeal;
        notes.push("meal-paid");
        continue;
      }
      if (!was || was.phase !== "eat" || bee.phase === "eat" || !((bee.satiety ?? 0) > (was.satiety ?? 0))) continue;
      if (paidAtStart(was.eat)) continue;
      q -= was.eat.from === "cargo" ? 1 : params.defaults.satiety.honeyPerMeal;
      notes.push("meal");
    }
  }
  if (pickups.length) notes.push("pickup");
  if (pollenPickups.length) notes.push("pollen");
  return { q, w, p, notes, pickups, pollenPickups, processes, deathLoss };
}

// options.consumer: a consumer spec ("N/H") run after every tick, as tools/sim/natural.js does; its take is expected.
// options.inject (18.2, b3-design 14.1): (state, i) → the change of P it made, called before tick i; P must move by it.
function check(state, ticks, stats = {}, options = {}) {
  stats.trips ??= 0; stats.taken ??= 0; stats.yieldSum ??= 0; stats.pollenTrips ??= 0; stats.processes ??= 0; stats.consumed ??= 0;
  const consumer = consumers.parse(options.consumer), startTick = options.startTick ?? state.tick;
  let now = { ...totals(state), p: pollenTotal(state) };
  for (let i = 0; i < ticks && !state.ended; i++) {
    if (options.inject) {
      const delta = options.inject(state, i) || 0;
      if (delta) {
        const p = pollenTotal(state);
        if (p - now.p !== delta) return { tick: state.tick, injectDelta: delta, dp: p - now.p };
        now = { ...totals(state), p };
      }
    }
    const before = structuredClone(state);
    colony.advance(state, 1);
    const eaten = isNatural(state) ? consumers.step(state, consumer, startTick).taken : 0;
    const next = { ...totals(state), p: pollenTotal(state) };
    const expected = expectations(before, state);
    expected.p -= eaten;
    stats.consumed += eaten;
    stats.processes += expected.processes;
    stats.deathLoss = (stats.deathLoss ?? 0) + expected.deathLoss;
    for (const cargo of expected.pollenPickups) {
      stats.pollenTrips++;
      if (cargo !== colony.forageYield(state, "pollen")) return { tick: state.tick, pollenPickup: cargo, forageYield: colony.forageYield(state, "pollen"), notes: expected.notes };
    }
    const yieldNow = isNatural(state) ? colony.forageYield(state, "nectar") : null;
    for (const cargo of expected.pickups) {
      stats.trips++; stats.taken += cargo; stats.yieldSum += yieldNow;
      if (cargo !== yieldNow) return { tick: state.tick, pickup: cargo, forageYield: yieldNow, notes: expected.notes };
    }
    if (next.q - now.q !== expected.q || next.w - now.w !== expected.w || next.p - now.p !== expected.p) {
      return { tick: state.tick, dq: next.q - now.q, expectedQ: expected.q, dw: next.w - now.w, expectedW: expected.w,
        ...(next.p - now.p !== expected.p ? { dp: next.p - now.p, expectedP: expected.p } : {}), notes: expected.notes };
    }
    now = next;
  }
  return null;
}

module.exports = { totals, pollenTotal, expectations, check };
