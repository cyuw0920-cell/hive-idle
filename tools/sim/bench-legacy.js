"use strict";
// GAME-039-0 T8 performance: the legacy rules on this branch against c06dede, F1 and F2 × 12,000 and 48,000 ticks.
// Each round runs both sides in a fresh child process, alternating which side goes first; the result is the median
// per side and the median of the paired ratios (this ÷ c06dede).
//   node tools/sim/bench-legacy.js <c06dede checkout> [rounds=9]
const { execFileSync } = require("child_process");
const path = require("path");
const os = require("os");
const [baseRepo, roundsArg = "9"] = process.argv.slice(2);
const here = path.resolve(__dirname, "../..");
const fixtures = path.join(here, "tests/fixtures/game-039");
const one = `
const [repo, file, ticks] = process.argv.slice(1);
const colony = require(repo + "/src/colony.js"), saves = require(repo + "/src/save.js");
const raw = require("fs").readFileSync(file, "utf8");
const state = saves.read(raw).save.state;
// Warm-up on a second copy read from the same save, as the game reads it. Not structuredClone: a warm-up on a
// structuredClone copy makes V8 TurboFan optimise CombWalk differently and the timing depends on that (039-0 report).
colony.advance(saves.read(raw).save.state, 2000);
const t = process.hrtime.bigint();
colony.advance(state, +ticks);
process.stdout.write(String(Number(process.hrtime.bigint() - t) / 1e6));`;
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const cases = [];
for (const [id, file] of [["F1", "f1-y10m11d6-88cells-lowstock-v14.json"], ["F2", "f2-y11m7d4-36cells-v14.json"]]) {
  for (const ticks of [12000, 48000]) cases.push({ id, file: path.join(fixtures, file), ticks });
}
const rounds = +roundsArg, out = { node: process.version, cpu: os.cpus()[0]?.model, rounds, cases: [] };
for (const c of cases) {
  const run = (repo) => +execFileSync(process.execPath, ["-e", one, repo, c.file, String(c.ticks)], { encoding: "utf8" });
  const base = [], branch = [];
  for (let r = 0; r < rounds; r++) {
    if (r % 2) { branch.push(run(here)); base.push(run(baseRepo)); } else { base.push(run(baseRepo)); branch.push(run(here)); }
  }
  const row = { case: c.id + " " + c.ticks, baseMs: +median(base).toFixed(1), branchMs: +median(branch).toFixed(1),
    ratio: +median(branch.map((v, i) => v / base[i])).toFixed(3), base, branch };
  out.cases.push(row);
  process.stderr.write(`${row.case}: c06dede ${row.baseMs} ms, 039-0 ${row.branchMs} ms, paired ratio ×${row.ratio}\n`);
}
console.log(JSON.stringify(out, null, 1));
