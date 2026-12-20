"use strict";
// GAME-039-0 T7: the headless simulator (tools/sim).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const colony = require("../src/colony.js");
const { simulate, FIELDS } = require("../tools/sim/sim.js");
const { loadFixture } = require("../tools/sim/lib.js");

test("T7: same input, byte-identical output; fixed fields; nulls for what 039-0 cannot measure yet", () => {
  const a = simulate({ start: "F2", ticks: 6000, every: 1200 });
  const b = simulate({ start: "F2", ticks: 6000, every: 1200 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a.fields, FIELDS);
  assert.equal(a.samples.length, 6);
  for (const sample of a.samples) {
    assert.deepEqual(Object.keys(sample), FIELDS);
    for (const name of ["pollen", "bread", "wax", "starvationDeaths", "jobCounts", "backlogPressure", "msPerKTick"]) assert.equal(sample[name], null, name);
  }
  // the run is the game: the last sample is the state advance() gives
  const state = colony.advance(loadFixture("F2"), 6000);
  const last = a.samples.at(-1);
  assert.equal(last.tick, state.tick);
  assert.equal(last.population, state.bees.length);
  assert.equal(last.water, colony.waterStock(state));
  assert.equal(a.summary.error, null);
  assert.ok(!JSON.stringify(a).match(/20\d\d-\d\d-\d\dT/), "no timestamps");
});

// B-1 (07 任務單 D3): the natural rules exist now, so rules 2 runs instead of stopping; the purpose is unchanged.
test("T7: logic mode equals full mode in 039-0; rules 2 runs the natural rules (B-1); unknown params are refused", () => {
  const full = simulate({ start: "S7", ticks: 2400 });
  const logic = simulate({ start: "S7", ticks: 2400, mode: "logic" });
  assert.deepEqual(logic.samples, full.samples);
  assert.match(logic.input.modeNote, /logic runs as full/);
  const natural = simulate({ start: "F1", ticks: 100, rulesVersion: 2 });
  assert.equal(natural.summary.error, null);
  assert.equal(natural.summary.rulesVersion, 2);
  assert.equal(natural.summary.endTick, natural.samples[0].tick + 100);
  assert.equal(natural.samples[0].bread, 3 * 6, "F1: 3 brood × breadPerBrood after the switch");
  assert.throws(() => simulate({ start: "F1", ticks: 10, params: { nope: 1 } }), /unknown colony param/);
  const timed = simulate({ start: "F1", ticks: 1200, every: 600, timing: true });
  assert.ok(timed.samples.slice(1).every((s) => s.msPerKTick > 0));
});

test("T7: the CLI writes the JSON and one summary line", () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, "../tools/sim/run.js"), "--start", "F1", "--ticks", "1200", "--every", "600"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const result = JSON.parse(out);
  assert.equal(result.samples.length, 3);
  assert.equal(result.summary.start, "F1");
});
