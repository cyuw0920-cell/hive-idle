"use strict";
// GAME-039-CTRL-1 step 2a E12 (ctrl1-design 5.7; 31 號 3.4-B): B1-A2 bench9.cjs's method (fresh child per measurement, the
// warm-up on a second copy read from the same save, median of 5 paired runs per round and case, 9 rounds, the judged
// number = the median of the 9 round values), with all sides of a mode in ONE batch, interleaved: in repetition k of round
// r the side order is rotated by (5r + k) mod (number of sides). Ratios are paired within a repetition.
//   node a2-bench.cjs natural > nat.json    F1/F2 × 12k/48k on a, pre (9df5d5d), b3 (c39871e = src 45391fa), b1 (ba5a107)
//   node a2-bench.cjs legacy  > leg.json    F1/F2 × 12k/48k on a, pre, c06 (c06dede)
const { execFileSync } = require("child_process");
const path = require("path"), os = require("os");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad";
const REPO = { a: "C:/Users/User/hive-idle-GAME-039-CTRL-1-2a", pre: SP + "/c2a/pre", b3: SP + "/b1/w-b3", b1: SP + "/b1b2/wt-ba", c06: SP + "/b1/w-c06" };
const [mode, roundsArg = "9", repsArg = "5"] = process.argv.slice(2);
const fixtures = "C:/Users/User/hive-idle-GAME-039-B-4/tests/fixtures/game-039";
const bodies = {
  legacy: `
const [repo, file, ticks] = process.argv.slice(1);
const colony = require(repo + "/src/colony.js"), saves = require(repo + "/src/save.js");
const raw = require("fs").readFileSync(file, "utf8");
const state = saves.read(raw).save.state;
colony.advance(saves.read(raw).save.state, 2000);
const t = process.hrtime.bigint();
colony.advance(state, +ticks);
process.stdout.write(String(Number(process.hrtime.bigint() - t) / 1e6));`,
  natural: `
const [repo, file, ticks] = process.argv.slice(1);
const colony = require(repo + "/src/colony.js"), saves = require(repo + "/src/save.js");
const raw = require("fs").readFileSync(file, "utf8");
const load = () => colony.upgradeToNatural(saves.read(raw).save.state);
const state = load();
colony.advance(load(), 2000);
const t = process.hrtime.bigint();
colony.advance(state, +ticks);
process.stdout.write(String(Number(process.hrtime.bigint() - t) / 1e6));`,
};
const files = { F1: "f1-y10m11d6-88cells-lowstock-v14.json", F2: "f2-y11m7d4-36cells-v14.json" };
const sides = mode === "legacy" ? ["a", "pre", "c06"] : ["a", "pre", "b3", "b1"];
const pairs = mode === "legacy" ? [["a", "c06"], ["pre", "c06"], ["a", "pre"]] : [["a", "pre"], ["a", "b3"], ["pre", "b3"], ["a", "b1"], ["pre", "b1"]];
const cases = [["F1", 12000], ["F1", 48000], ["F2", 12000], ["F2", 48000]].map(([id, ticks]) => ({ key: id + " " + ticks / 1000 + "k", file: path.join(fixtures, files[id]), ticks }));
const rounds = +roundsArg, reps = +repsArg;
const median = (a) => { const b = [...a].sort((x, y) => x - y); const n = b.length; return n % 2 ? b[n >> 1] : (b[n / 2 - 1] + b[n / 2]) / 2; };
const env = { ...process.env };
for (const k of Object.keys(env)) if (k.startsWith("SIM_") || k.startsWith("B3") || k === "B4_CREW") delete env[k];
const run = (side, c) => +execFileSync(process.execPath, ["-e", bodies[mode], REPO[side], c.file, String(c.ticks)], { env, encoding: "utf8" });
const out = { mode, node: process.version, cpu: os.cpus()[0].model, repos: Object.fromEntries(sides.map((s) => [s, REPO[s]])), rounds, reps, perRound: [] };
for (let r = 0; r < rounds; r++) {
  const row = {};
  for (const c of cases) {
    const ms = Object.fromEntries(sides.map((s) => [s, []]));
    for (let k = 0; k < reps; k++) {
      const rot = (reps * r + k) % sides.length;
      for (const s of [...sides.slice(rot), ...sides.slice(0, rot)]) ms[s].push(run(s, c));
    }
    row[c.key] = { ms, medianMs: Object.fromEntries(sides.map((s) => [s, +median(ms[s]).toFixed(1)])),
      ratio: Object.fromEntries(pairs.map(([x, y]) => [x + "/" + y, +median(ms[x].map((v, i) => v / ms[y][i])).toFixed(4)])) };
  }
  out.perRound.push(row);
  process.stderr.write("round " + (r + 1) + " " + new Date().toTimeString().slice(0, 8) + " " + cases.map((c) => c.key + " " + JSON.stringify(row[c.key].ratio)).join(" ") + "\n");
}
out.summary = {};
for (const c of cases) {
  const o = {};
  for (const [x, y] of pairs) { const v = out.perRound.map((row) => row[c.key].ratio[x + "/" + y]), s = [...v].sort((a, b) => a - b); o[x + "/" + y] = { median: median(v), min: s[0], max: s[s.length - 1], rounds: v }; }
  o.medianMs = Object.fromEntries(sides.map((sd) => [sd, median(out.perRound.map((row) => row[c.key].medianMs[sd]))]));
  out.summary[c.key] = o;
}
console.log(JSON.stringify(out, null, 1));
