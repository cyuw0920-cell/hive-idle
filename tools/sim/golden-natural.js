"use strict";
// GAME-039-B-1 (07 任務單第七節 4): the natural golden, a new file (the legacy golden is never touched).
//
//   node tools/sim/golden-natural.js compare [ticks=48000]   (a) natural against legacy, tick by tick, every start
//   node tools/sim/golden-natural.js table [--projected]      (c) the natural tables for tests/game-039-natural-golden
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
  if (mode === "compare") {
    const ticks = Number(arg ?? 48000);
    const ids = process.argv.slice(4).length ? process.argv.slice(4) : startIds;
    for (const id of ids) process.stdout.write(JSON.stringify(compare(id, ticks)) + "\n");
  } else {
    console.log(JSON.stringify(table(process.argv.includes("--projected") ? naturalProjectedHash : naturalHash), null, 1));
  }
}
module.exports = { naturalHash, naturalProjectedHash, compare, table, unaffected };
