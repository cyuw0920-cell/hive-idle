"use strict";
// GAME-039-B-1 (07 任務單第七節, 效能): natural against legacy on this branch, F1 and F2 × 12,000 and 48,000 ticks,
// with the method of bench-legacy.js: each round runs both sides in a fresh child process, alternating which side
// goes first; the warm-up runs on a second copy read from the same save (never structuredClone). Natural =
// upgradeToNatural right after reading (warm-up copy too). The result per case: the median per side and the median
// of the paired ratios (natural ÷ legacy). Also: the offline catch-up F1 natural 48,000 ticks, and the cost of one
// evaluation (evaluateJobs on a copy, the copy outside the timing).
//   node tools/sim/bench-natural.js [rounds=9]
const { execFileSync } = require("child_process");
const path = require("path");
const os = require("os");
const [roundsArg = "9"] = process.argv.slice(2);
const here = path.resolve(__dirname, "../..");
const fixtures = path.join(here, "tests/fixtures/game-039");
const one = `
const [repo, file, ticks, side] = process.argv.slice(1);
const colony = require(repo + "/src/colony.js"), saves = require(repo + "/src/save.js");
const raw = require("fs").readFileSync(file, "utf8");
const load = () => { const s = saves.read(raw).save.state; return side === "natural" ? colony.upgradeToNatural(s) : s; };
const state = load();
colony.advance(load(), 2000);
const t = process.hrtime.bigint();
colony.advance(state, +ticks);
process.stdout.write(String(Number(process.hrtime.bigint() - t) / 1e6));`;
const evaluation = `
const [repo, file] = process.argv.slice(1);
const colony = require(repo + "/src/colony.js"), saves = require(repo + "/src/save.js");
const raw = require("fs").readFileSync(file, "utf8");
const state = colony.upgradeToNatural(saves.read(raw).save.state);
colony.advance(colony.upgradeToNatural(saves.read(raw).save.state), 2000);
const samples = [];
for (let i = 0; i < 240; i++) {
  colony.advance(state, 50 + (i % 7));
  const copy = structuredClone(state);
  const t = process.hrtime.bigint();
  colony.evaluateJobs(copy);
  samples.push(Number(process.hrtime.bigint() - t) / 1e3);
}
process.stdout.write(JSON.stringify(samples));`;
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const quantile = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
const files = [["F1", "f1-y10m11d6-88cells-lowstock-v14.json"], ["F2", "f2-y11m7d4-36cells-v14.json"]];
const rounds = +roundsArg, out = { node: process.version, cpu: os.cpus()[0]?.model, rounds, cases: [], evaluation: [] };
for (const [id, name] of files) {
  for (const ticks of [12000, 48000]) {
    const file = path.join(fixtures, name);
    const run = (side) => +execFileSync(process.execPath, ["-e", one, here, file, String(ticks), side], { encoding: "utf8" });
    const legacy = [], natural = [];
    for (let r = 0; r < rounds; r++) {
      if (r % 2) { natural.push(run("natural")); legacy.push(run("legacy")); } else { legacy.push(run("legacy")); natural.push(run("natural")); }
    }
    const row = { case: id + " " + ticks, legacyMs: +median(legacy).toFixed(1), naturalMs: +median(natural).toFixed(1),
      ratio: +median(natural.map((v, i) => v / legacy[i])).toFixed(3), legacy, natural };
    out.cases.push(row);
    process.stderr.write(`${row.case}: legacy ${row.legacyMs} ms, natural ${row.naturalMs} ms, paired ratio ×${row.ratio}\n`);
  }
  const samples = JSON.parse(execFileSync(process.execPath, ["-e", evaluation, here, path.join(fixtures, name)], { encoding: "utf8" }));
  const row = { start: id, samples: samples.length, medianUs: +median(samples).toFixed(1), p95Us: +quantile(samples, 0.95).toFixed(1),
    maxUs: +Math.max(...samples).toFixed(1) };
  out.evaluation.push(row);
  process.stderr.write(`${id} evaluateJobs: median ${row.medianUs} µs, p95 ${row.p95Us} µs, max ${row.maxUs} µs\n`);
}
out.offlineF1Natural48k = out.cases.find((row) => row.case === "F1 48000").naturalMs;
console.log(JSON.stringify(out, null, 1));
