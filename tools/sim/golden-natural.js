"use strict";
// GAME-039-B-1 (07 任務單第七節 4): the natural golden, a new file (the legacy golden is never touched).
//
//   node tools/sim/golden-natural.js compare [ticks=48000]   (a) natural against legacy, tick by tick, every start
//   node tools/sim/golden-natural.js table [--projected]      (c) the natural tables for tests/game-039-natural-golden
//   node tools/sim/golden-natural.js previous <repo> [ticks=48000] [ids…]
//                                                              GAME-039-B-2 (09 任務單第七節 1): this natural against
//                                                              the natural rules of another checkout (B-1: ba5a107)
//
// (a) Both rule sets run in lockstep from the same start (natural = upgradeToNatural at the start). Fields that the
// job allocation cannot touch must stay bit-identical at every tick: tick, weatherStart and the weather phase,
// day/night, speed, pendingMs. For every other top-level field the first tick it differs is listed; each is a
// direct consequence of who does which work (the report gives the reason per field). Flower regrowth and water
// use are checked as rules (tools/sim/ledger.js: every tick's change is the rule's, under both rule sets): their
// state values differ only because gathering and the worker count differ.
// (c) Natural hashes at 1,000 / 12,000 / 48,000 ticks: full = the whole canonical state (lib.canonical, every v15
// and natural field included); projected = the same without the walk start headings, exactly the legacy table's
// projection (golden.js withoutStartHeadings, TECH-013).
const crypto = require("crypto");
const colony = require("../../src/colony.js");
const weather = require("../../src/weather.js");
const { start, startIds, canonical } = require("./lib.js");
const { marks, withoutStartHeadings } = require("./golden.js");

const naturalHash = (state) => crypto.createHash("sha256").update(JSON.stringify(canonical(state))).digest("hex");
const naturalProjectedHash = (state) => naturalHash(withoutStartHeadings(state));
const natural = (id) => colony.upgradeToNatural(start(id));

const unaffected = (state) => JSON.stringify({
  tick: state.tick, weatherStart: state.weatherStart,
  phase: weather.phase(weather.position(state.tick, state.weatherStart)), night: colony.isNight(state.tick),
  speed: state.speed, pendingMs: state.pendingMs,
});

function compare(id, ticks) {
  const legacy = start(id);
  const nat = natural(id);
  const firstDiff = {};
  let unaffectedDiffAt = null;
  for (let t = 1; t <= ticks; t++) {
    colony.advance(legacy, 1);
    colony.advance(nat, 1);
    if (unaffectedDiffAt === null && unaffected(legacy) !== unaffected(nat)) unaffectedDiffAt = legacy.tick;
    if (t % 10 && t !== ticks) continue; // field divergence sampled every 10 ticks (the unaffected set: every tick)
    for (const key of Object.keys(legacy)) {
      if (key in firstDiff) continue;
      if (JSON.stringify(legacy[key]) !== JSON.stringify(nat[key])) firstDiff[key] = legacy.tick;
    }
  }
  return { id, ticks, unaffectedDiffAt, firstDiff };
}

// B-2 (09 第七節 1): the natural rules of <root> (the B-1 checkout) and of this checkout, in lockstep from the same
// start. The fields no allocation and no nectar source can touch must be bit-identical at every tick (unaffected);
// for every other top-level field the first differing tick is listed (sampled every 10 ticks), and for the queen
// and water the first tick each differs, with the first differing tick of the bees, stores and flowers beside it.
function comparePrevious(root, id, ticks) {
  const before = require(root + "/src/colony.js");
  const beforeStart = require(root + "/tools/sim/lib.js").start;
  const old = before.upgradeToNatural(beforeStart(id));
  const nat = natural(id);
  const firstDiff = {};
  let unaffectedDiffAt = null;
  const waterOf = (state) => JSON.stringify(state.bees.map((bee) => [bee.id, bee.heldWater || 0, colony.isWaterTarget(bee.target ?? -1) ? bee.cargo : 0]));
  const queenOf = (state) => JSON.stringify(state.queen);
  const watched = { queen: queenOf, water: waterOf };
  const watchedAt = {};
  for (let t = 1; t <= ticks; t++) {
    before.advance(old, 1);
    colony.advance(nat, 1);
    if (unaffectedDiffAt === null && unaffected(old) !== unaffected(nat)) unaffectedDiffAt = nat.tick;
    for (const [name, f] of Object.entries(watched)) if (!(name in watchedAt) && f(old) !== f(nat)) watchedAt[name] = nat.tick;
    if (t % 10 && t !== ticks) continue;
    for (const key of Object.keys(nat)) {
      if (key in firstDiff) continue;
      if (JSON.stringify(old[key]) !== JSON.stringify(nat[key])) firstDiff[key] = nat.tick;
    }
  }
  return { id, ticks, start: nat.tick - ticks, unaffectedDiffAt, firstDiff, queenAndWater: watchedAt };
}

function table(hash) {
  const result = {};
  for (const id of startIds) {
    const state = natural(id);
    let done = 0;
    result[id] = {};
    for (const mark of marks) {
      colony.advance(state, mark - done);
      done = mark;
      result[id][mark] = hash(state);
    }
    process.stderr.write(id + " ");
  }
  return result;
}

if (require.main === module) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "previous") {
    const ticks = Number(process.argv[4] ?? 48000);
    const ids = process.argv.slice(5).length ? process.argv.slice(5) : startIds;
    for (const id of ids) process.stdout.write(JSON.stringify(comparePrevious(require("path").resolve(arg), id, ticks)) + "\n");
  } else if (mode === "compare") {
    const ticks = Number(arg ?? 48000);
    const ids = process.argv.slice(4).length ? process.argv.slice(4) : startIds;
    for (const id of ids) process.stdout.write(JSON.stringify(compare(id, ticks)) + "\n");
  } else {
    console.log(JSON.stringify(table(process.argv.includes("--projected") ? naturalProjectedHash : naturalHash), null, 1));
  }
}
module.exports = { naturalHash, naturalProjectedHash, compare, comparePrevious, table, unaffected };
