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
const colony = require("../../src/colony.js");
const storage = require("../../src/hive-storage.js");
const nursery = require("../../src/nursery.js");

const waterUseTicks = 120;
const isWater = (bee) => Number.isInteger(bee.target) && colony.isWaterTarget(bee.target);

function totals(state) {
  let q = 0, w = 0;
  for (const flower of state.flowers) q += flower.nectar;
  for (const room of state.stores) if (room) q += storage.amount(room);
  q += state.legacyReserve || 0;
  q += state.queen?.wait?.got || 0;
  for (const young of state.brood) q += young.meal || 0;
  for (const bee of state.bees) {
    w += bee.heldWater || 0;
    if (!bee.cargo) continue;
    if (bee.phase === "haul" || bee.phase === "store" || !isWater(bee)) q += bee.cargo;
    else w += bee.cargo;
  }
  return { q, w };
}

// What the coming tick may create or use, read from the state before it, completed after it.
function expectations(before, after) {
  let regrow = 0;
  for (const flower of before.flowers) if (flower.nectar < colony.settings.flowerCapacity && flower.regen === colony.settings.regenTicks - 1) regrow++;
  let q = regrow, w = 0;
  const notes = [];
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
  for (const bee of before.bees) {
    if (alive.has(bee.id)) continue;
    w -= bee.heldWater || 0;
    if (bee.cargo) { if (bee.phase === "haul" || bee.phase === "store" || !isWater(bee)) q -= bee.cargo; else w -= bee.cargo; }
    notes.push("death");
  }
  // water: picked up, drunk, given up
  for (const bee of after.bees) {
    const was = beforeBees.get(bee.id);
    if (!was) continue;
    if (isWater(was) && !was.cargo && isWater(bee) && bee.cargo) w += bee.cargo;
    if (was.phase === "unload" && was.cargo && !bee.cargo && bee.waterRestUntil === after.tick + 240) { w -= was.cargo; notes.push("timeout"); }
  }
  if (after.tick % waterUseTicks === 0) {
    let held = 0;
    for (const bee of before.bees) if (alive.has(bee.id)) held += bee.heldWater || 0;
    w -= Math.min(Math.ceil(before.bees.filter((bee) => alive.has(bee.id)).length / 8), held);
  }
  return { q, w, notes };
}

function check(state, ticks) {
  let now = totals(state);
  for (let i = 0; i < ticks && !state.ended; i++) {
    const before = structuredClone(state);
    colony.advance(state, 1);
    const next = totals(state);
    const expected = expectations(before, state);
    if (next.q - now.q !== expected.q || next.w - now.w !== expected.w) {
      return { tick: state.tick, dq: next.q - now.q, expectedQ: expected.q, dw: next.w - now.w, expectedW: expected.w, notes: expected.notes };
    }
    now = next;
  }
  return null;
}

module.exports = { totals, expectations, check };
