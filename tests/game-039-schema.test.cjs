"use strict";
// GAME-039-0 T4 (save v15 and its one migration), T5 (rulesVersion dispatch) and T6 (Game Over).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");
const params = require("../src/colony-params.js");
const { fixtureRaw, loadFixture, synthetic, syntheticSeeds } = require("../tools/sim/lib.js");
const { installStorage, v14Raw } = require("./helpers/game-039.cjs");

const defaultsOf = (state) => colony.naturalDefaults(state);
const sparseClear = (state) => state.bees.every((bee) => Object.keys(colony.beeDefaults).every((k) => !Object.hasOwn(bee, k))) &&
  state.brood.every((young) => Object.keys(colony.broodDefaults).every((k) => !Object.hasOwn(young, k))) &&
  ["emergency", "layCycle", "deadAt"].every((k) => !Object.hasOwn(state.queen, k));
function assertInert(state, label) {
  const { stats, ...rest } = defaultsOf(state);
  for (const [name, value] of Object.entries(rest)) assert.deepEqual(state[name], value, label + ": " + name);
  assert.ok(Number.isSafeInteger(state.stats.peakPopulation) && state.stats.peakPopulation >= state.bees.length, label + ": peak");
  assert.ok(sparseClear(state), label + ": no per-bee, brood or queen field");
}
const v14Starts = () => [["F1", fixtureRaw("F1")], ["F2", fixtureRaw("F2")],
  ...syntheticSeeds.map((seed) => ["S" + seed, v14Raw(synthetic(seed), 1_000_000 + seed)])];

// ---- T4 ----

test("T4: F1, F2 and 20 synthetic v14 saves migrate to v15 once, valid, with only the new fields added", () => {
  for (const [id, raw] of v14Starts()) {
    assert.equal(JSON.parse(raw).saveVersion, 14, id);
    const loaded = saves.read(raw);
    assert.equal(loaded.kind, "ready", id);
    assert.equal(loaded.sourceVersion, 14, id);
    assert.equal(loaded.save.saveVersion, 15, id);
    const state = loaded.save.state;
    assertInert(state, id);
    assert.equal(state.stats.peakPopulation, state.bees.length, id + ": peak starts at the population when migrated");
    // nothing old changed: the v14 state is the v15 state without the new top-level fields
    const old = JSON.parse(raw).state;
    const stripped = { ...state };
    for (const name of saves.NATURAL_KEYS) delete stripped[name];
    assert.deepEqual(stripped, old, id);
    // repeatable: the same bytes give the same result; and round-trips through write
    assert.deepEqual(saves.read(raw), loaded, id + ": migrating twice gives the same save");
    const again = saves.read(saves.write(state, loaded.save.savedAt));
    assert.equal(again.kind, "ready", id);
    assert.equal(again.sourceVersion, 15, id);
    assert.deepEqual(again.save, loaded.save, id + ": read(write(state))");
  }
});

test("T4: a new game starts at v15 with the defaults, and every new field is in the save checks", () => {
  const state = colony.initialState(5);
  assertInert(state, "new game");
  assert.equal(state.paramsVersion, params.paramsVersion);
  assert.equal(saves.read(saves.write(state, 1)).kind, "ready");
  const broken = [
    (s) => { s.rulesVersion = 0; }, (s) => { delete s.rulesVersion; }, (s) => { s.paramsVersion = 0; },
    (s) => { s.naturalSince = 5; }, (s) => { s.transitionGraceUntil = 9; }, (s) => { s.resources.bread = 3; },
    (s) => { s.resources.honey = 0; }, (s) => { s.resources = null; }, (s) => { s.cellStates = ["EMPTY"]; },
    (s) => { s.zones = []; }, (s) => { s.temperature = 30; }, (s) => { s.stats = {}; }, (s) => { s.stats.peakPopulation = -1; },
    (s) => { s.bees[0].satiety = 100; }, (s) => { s.bees[0].job = null; }, (s) => { s.queen.emergency = false; },
    (s) => { s.queen.layCycle = null; }, (s) => { s.ended = { cause: "queen" }; },
  ];
  for (const breaker of broken) {
    const copy = structuredClone(state);
    breaker(copy);
    assert.notEqual(saves.read(saves.write(copy, 1)).kind, "ready", breaker.toString());
  }
});

test("T4: under the legacy rules the new fields stay at their defaults for 12,000 and 48,000 ticks (F1, F2)", () => {
  for (const id of ["F1", "F2"]) {
    const state = loadFixture(id);
    const natural = colony.naturalStepCount();
    colony.advance(state, 12000);
    assertInert(state, id + " 12,000");
    colony.advance(state, 36000);
    assertInert(state, id + " 48,000");
    assert.equal(colony.naturalStepCount(), natural, "T5: the natural rules never ran");
    assert.equal(state.ended, null);
    assert.equal(saves.read(saves.write(state, 1)).kind, "ready");
    assert.ok(state.bees.length > 0 && state.queen && !colony.detectQueenDeath(state), id);
  }
});

test("T4: the first read of an old save keeps its original bytes once per slot; a failed backup does not load", () => {
  const store = installStorage();
  const raw = fixtureRaw("F2");
  store.set(saves.slotKey(2), raw);
  assert.equal(saves.readSlot(2).kind, "ready");
  assert.equal(store.get(saves.preV15Key(2)), raw);
  assert.equal(store.get(saves.slotKey(2)), raw, "reading does not rewrite the slot");
  // the game later writes v15; the backup stays, and a later old save in the slot does not replace it
  const state = saves.read(raw).save.state;
  store.set(saves.slotKey(2), saves.write(state, 5));
  assert.equal(saves.readSlot(2).kind, "ready");
  store.set(saves.slotKey(2), fixtureRaw("F1"));
  assert.equal(saves.readSlot(2).kind, "ready");
  assert.equal(store.get(saves.preV15Key(2)), raw);
  // a v15 save makes no backup
  store.set(saves.slotKey(3), saves.write(state, 6));
  assert.equal(saves.readSlot(3).kind, "ready");
  assert.equal(store.get(saves.preV15Key(3)), undefined);
  // a backup that cannot be written: the slot does not load and the session locks without writing
  const real = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (k, v) => { if (!k.endsWith(".v14")) real(k, v); };
  store.set(saves.slotKey(1), raw);
  assert.equal(saves.readSlot(1).kind, "backupFailed");
  store.set(saves.activeSlotKey, "1");
  const session = saves.createSlotSession();
  assert.equal(session.boot().kind, "backupFailed");
  assert.equal(session.writable, false);
  assert.equal(store.get(saves.slotKey(1)), raw);
  globalThis.localStorage.setItem = real;
});

// ---- T5 ----

// B-1 (07 任務單 D3): rulesVersion 2 now runs stepNatural; the purpose (one dispatch, no mixing) is unchanged.
test("T5: every rule entry goes through one dispatch; rulesVersion 2 runs only stepNatural and never mixes with 1", () => {
  const state = loadFixture("F2");
  const v2 = colony.upgradeToNatural(structuredClone(state));
  assert.equal(v2.rulesVersion, 2);
  const before = colony.naturalStepCount();
  const one = colony.advance(structuredClone(v2), 1);
  assert.equal(colony.naturalStepCount(), before + 1, "advance: one natural step per tick");
  const elapsed = structuredClone(v2);
  colony.advanceElapsed(elapsed, 1000);
  assert.equal(colony.naturalStepCount(), before + 1 + (elapsed.tick - v2.tick), "advanceElapsed: natural steps only");
  assert.equal(one.rulesVersion, 2);
  assert.equal(elapsed.rulesVersion, 2);
  const legacyCount = colony.naturalStepCount();
  colony.advance(structuredClone(state), 50);
  assert.equal(colony.naturalStepCount(), legacyCount, "a legacy colony never runs a natural step");
  assert.throws(() => colony.advance({ ...structuredClone(state), rulesVersion: 3 }, 1), /unknown rulesVersion 3/);
  // a save of the natural rules is kept, never simulated: its own kind, no crash, and the session locks
  const raw = saves.write(v2, 9);
  assert.equal(saves.read(raw).kind, "unsupportedRules");
  assert.equal(saves.read(saves.write({ ...v2, rulesVersion: 7 }, 9)).kind, "unsupportedRules");
  assert.equal(saves.read(saves.write({ ...v2, rulesVersion: "2" }, 9)).kind, "invalid");
  assert.equal(saves.catchUp, saves.catchUp);
  const store = installStorage();
  store.set(saves.slotKey(1), raw);
  store.set(saves.activeSlotKey, "1");
  const session = saves.createSlotSession();
  assert.equal(session.boot().kind, "unsupportedRules");
  assert.equal(session.writable, false);
  assert.equal(store.get(saves.slotKey(1)), raw);
  // the step body was moved, not changed: stepLegacy holds the old step() text line for line
  const source = fs.readFileSync(path.join(__dirname, "../src/colony.js"), "utf8").replace(/\r\n/g, "\n");
  const legacy = source.slice(source.indexOf("  function stepLegacy(state) {"), source.indexOf("  // ---- GAME-039-0: rules version"));
  assert.match(legacy, /function stepLegacy\(state\) \{\n    state\.tick\+\+;\n    expireWorkers\(state\);\n    storage\.restore\(state\);/);
});

test("T5: upgradeToNatural (not used by the game in 039-0) fills satiety, bee bread and the grace period, dates unchanged", () => {
  for (const id of ["F1", "F2"]) {
    const state = loadFixture(id);
    const tick = state.tick;
    colony.upgradeToNatural(state);
    assert.equal(state.tick, tick);
    assert.equal(state.rulesVersion, 2);
    // GAME-039-B-4 (3.6): max − hash(id) % initSpread, an integer in (max − initSpread, max], spread over the bees
    const { max, initSpread } = params.defaults.satiety;
    assert.ok(state.bees.every((bee) => Number.isInteger(bee.satiety) && bee.satiety <= max && bee.satiety > max - initSpread));
    assert.ok(new Set(state.bees.map((bee) => bee.satiety)).size > 1);
    assert.equal(state.resources.bread, state.brood.length * params.defaults.transition.breadPerBrood);
    assert.equal(state.naturalSince, tick);
    assert.equal(state.transitionGraceUntil, tick + params.defaults.transition.graceTicks);
    assert.equal(state.cellStates.length, state.cells.length);
    assert.equal(state.cellStates.filter((s) => s === "BROOD" || s === "CAPPED").length, state.brood.length);
    assert.throws(() => colony.upgradeToNatural(state), /not a living legacy colony/);
  }
  for (const file of ["app.js", "save.js", "hive-view.js"]) {
    assert.ok(!fs.readFileSync(path.join(__dirname, "../src", file), "utf8").includes("upgradeToNatural"), file);
  }
});

// The switch protection acceptance tests. They turn green in 039-A/B, when the natural rules exist.
for (const id of ["F1", "F2"]) {
  test.skip("T5 acceptance (039-A/B): " + id + " after the switch: no starvation death in the grace period, queen alive, no NaN", () => {
    const state = colony.upgradeToNatural(loadFixture(id));
    const workers = state.bees.length;
    colony.advance(state, state.transitionGraceUntil - state.tick);
    assert.equal(workers - state.bees.length, 0);
    assert.ok(!colony.detectQueenDeath(state));
    const finite = (value) => typeof value === "number" ? Number.isFinite(value) : !value || typeof value !== "object" || Object.values(value).every(finite);
    assert.ok(finite(state), "no NaN or Infinity anywhere in the state");
  });
}

// ---- T6 ----

const killQueen = (state) => { state.queen.deadAt = state.tick; return state; };

test("T6: a dead queen ends the colony once; the snapshot is kept and the colony is never simulated again", () => {
  const state = killQueen(loadFixture("F2"));
  const tick = state.tick;
  colony.advance(state, 50);
  assert.equal(state.tick, tick + 1, "advance stops at the end");
  const ended = state.ended;
  assert.deepEqual(Object.keys(ended).sort(), ["ageDays", "at", "cause", "expansions", "finalCells", "finalPopulation", "peakPopulation", "tick", "totalBorn"]);
  assert.equal(ended.cause, "queen");
  assert.equal(ended.tick, tick + 1);
  assert.equal(ended.ageDays, Math.floor((tick + 1) / colony.ticksPerDay));
  assert.equal(ended.finalCells, 36);
  assert.equal(ended.expansions, 35);
  assert.equal(ended.totalBorn, state.nextWorkerId - 1);
  assert.equal(state.events[0].text, "女王死亡，這一局在此結束。");
  const frozen = structuredClone(state);
  colony.advance(state, 1000);
  colony.advanceElapsed(state, 60_000);
  assert.deepEqual(state.ended, frozen.ended);
  assert.equal(state.tick, frozen.tick);
  // the save layer: kind "ended", never "ready"
  const raw = saves.write(state, 77);
  const read = saves.read(raw);
  assert.equal(read.kind, "ended");
  assert.deepEqual(read.save.state.ended, ended);
  assert.deepEqual(saves.slotControls("ended"), { rename: false, export: false, delete: true, newGame: false, import: false, switch: false, results: true });
  const bad = structuredClone(state);
  bad.ended.finalCells = 0;
  assert.equal(saves.read(saves.write(bad, 1)).kind, "invalid");
});

test("T6: an ended active slot starts the new-game flow, cannot be switched to, can be deleted, and keeps the old backup", () => {
  const store = installStorage();
  const raw14 = fixtureRaw("F1");
  store.set(saves.slotKey(1), raw14);
  store.set(saves.activeSlotKey, "1");
  let session = saves.createSlotSession();
  const boot = session.boot();
  assert.equal(boot.kind, "ready");
  const state = boot.save.state;
  killQueen(state);
  colony.advance(state, 1);
  assert.ok(state.ended);
  assert.ok(session.persist(state, 500));
  assert.ok(session.retire());
  assert.equal(saves.getActiveSlot(), null);
  assert.equal(store.get(saves.preV15Key(1)), raw14, "the final save does not touch the backup");
  // reload: the active mark points at the ended slot → no game, new-game flow
  store.set(saves.activeSlotKey, "1");
  session = saves.createSlotSession();
  const again = session.boot();
  assert.equal(again.kind, "none");
  assert.equal(again.ended, 1);
  assert.equal(session.activeSlot, null);
  assert.equal(session.writable, true);
  assert.equal(saves.readSlot(1).kind, "ended");
  assert.deepEqual(session.switchTo(1), { ok: false, reason: "ended" });
  // a new game in another slot, then delete the ended one
  const next = colony.initialState(3);
  assert.equal(session.newGame(2, state, next, 600).ok, true);
  assert.equal(saves.readSlot(1).kind, "ended", "starting elsewhere does not rewrite the ended slot");
  const removed = session.deleteRecord(1, store.get(saves.slotKey(1)));
  assert.equal(removed.ok, true);
  assert.equal(saves.readSlot(1).kind, "empty");
  assert.equal(store.get(saves.preV15Key(1)), raw14);
});

test("T6: catch-up stops at the death tick and gives the same end however it is split", () => {
  const base = killQueen(loadFixture("F1"));
  const whole = { saveVersion: 15, savedAt: 0, state: structuredClone(base) };
  const result = saves.catchUp(whole, 20 * 60 * 1000);
  assert.equal(result.ticks > 0, true);
  assert.ok(whole.state.ended);
  const split = { saveVersion: 15, savedAt: 0, state: structuredClone(base) };
  saves.catchUp(split, 1000);
  const reread = saves.read(saves.write(split.state, 1000));
  assert.equal(reread.kind, "ended", "after the end it only loads as a record");
  assert.deepEqual(reread.save.state.ended, whole.state.ended);
  assert.equal(reread.save.state.tick, whole.state.tick);
});

test("T6: under the legacy rules the queen cannot die (nothing in the rules removes or marks her)", () => {
  // colony.js up to the 039-0 block (which only reads deadAt, for the natural rules), and the files the legacy rules use
  const read = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");
  const sources = [read("colony.js").split("// ---- GAME-039-0: rules version")[0], ...["nursery.js", "hive-storage.js", "comb-walk.js"].map(read)];
  for (const source of sources) {
    assert.ok(!/state\.queen\s*=[^=]|delete state\.queen\b|deadAt/.test(source));
  }
});
