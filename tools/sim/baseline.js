"use strict";
// GAME-039-0 T7: the legacy-rules baseline (docs/game-039/baseline-legacy.json). Made once; A～D compare with it
// and never rewrite it. F1 and F2: 1 year (432,000 ticks) and 10 years (4,320,000; if one run takes longer than
// 15 minutes it is cut to 2 years and marked). 20 synthetic starts: 1 year each. Sampled every 5 game days.
//   node tools/sim/baseline.js docs/game-039/baseline-legacy.json
const fs = require("fs");
const os = require("os");
const { simulate, summaryLine } = require("./sim.js");
const { syntheticSeeds } = require("./lib.js");
const year = 432000, every = 6000;
const runs = [];
const keep = (r) => ({ input: r.input, summary: r.summary,
  curve: r.samples.map((s) => [s.tick, s.population, s.births, s.deaths, s.honey, s.nectar, s.water, s.cells,
    s.broodCount.egg + s.broodCount.larva + s.broodCount.capped, s.queenAlive ? 1 : 0, s.msPerKTick]) });
function run(start, ticks, note) {
  const began = Date.now();
  const result = simulate({ start, ticks, every, timing: true });
  const minutes = (Date.now() - began) / 60000;
  process.stderr.write(summaryLine(result) + ` (${minutes.toFixed(1)} min)\n`);
  runs.push({ ...keep(result), note: note ?? null });
  return minutes;
}
for (const id of ["F1", "F2"]) {
  run(id, year);
  // 10 years, but stop at 2 if it would take more than 15 minutes (measured on the first 2 years)
  const two = run(id, 2 * year, "2 years (measured first)");
  if (two * 5 <= 15) run(id, 10 * year, "10 years");
  else runs.at(-1).note = "2 years: 10 years would take more than 15 minutes on this machine";
}
for (const seed of syntheticSeeds) run("S" + seed, year);
const out = {
  about: "GAME-039-0 legacy-rules baseline (rulesVersion 1, the game as c06dede). Do not rewrite: later phases compare against it.",
  curveColumns: ["tick", "population", "births", "deaths", "honey", "nectar", "water", "cells", "brood", "queenAlive", "msPerKTick"],
  machine: { node: process.version, cpu: os.cpus()[0]?.model, platform: process.platform },
  runs,
};
fs.writeFileSync(process.argv[2], JSON.stringify(out));
