"use strict";
// GAME-039-CTRL-1 step 2a golden trace (ctrl1-design 5.6; 31 號 3.3-13): one natural golden start on one side, exactly as
// tests/game-039-natural-golden.test.cjs (upgradeToNatural(start(id)), advance to 1,000 / 12,000 / 48,000 ticks, full and
// projected hash), with every allocate() call also replayed on the other controller on the same complete input. The first
// call whose complete output differs is the first divergence of the two runs (every earlier call gave the same output on
// the same input, so the states are equal up to it); it is listed with the clause per category.
//   node a2-golden.cjs <side a|pre> <id> <outFile>
const fs = require("fs"), path = require("path"), Module = require("module");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad";
const ROOT = { a: "C:/Users/User/hive-idle-GAME-039-CTRL-1-2a", pre: SP + "/c2a/pre" };
const [side, id, outFile] = process.argv.slice(2);
for (const k of Object.keys(process.env)) if (k.startsWith("SIM_") || k === "B4_CREW") delete process.env[k];
const root = ROOT[side];
const jobsPath = require.resolve(root + "/src/colony-jobs.js");
const realJobs = require(jobsPath);
const text = fs.readFileSync(jobsPath, "utf8").replace(/\r\n/g, "\n");
const PRE = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
const A = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {";
const otherText = side === "a" ? text.replace(A, () => PRE) : text.replace(PRE, () => A);
if (otherText === text) throw new Error("clause");
const m = new Module(jobsPath + ".other", null); m.filename = jobsPath; m.paths = Module._nodeModulePaths(path.dirname(jobsPath)); m._compile(otherText, jobsPath + ".other.js");
const P = require(root + "/src/colony-params.js").defaults.jobs;
const plain = (r) => JSON.stringify({ desired: r.desired, granted: r.granted, reserve: r.reserve, planBudget: r.planBudget, budget: r.budget,
  available: r.available, assignment: [...r.assignment], reasons: r.reasons, jobs: [...r.next.jobs], categories: r.next.categories, tick: r.next.tick });
const cats = ["forage", "indoor", "nurse", "build"];
let calls = 0, diffs = 0, first = null, clauseCalls = 0;
require.cache[jobsPath].exports = Object.assign({}, realJobs, { allocate(input) {
  const copy = structuredClone(input);
  const r = realJobs.allocate(input);
  const o = m.exports.allocate(copy);
  calls++;
  const clause = {};
  for (const n of cats) {
    const before = input.prev?.categories?.[n]?.desired, t = r.reasons[n].alloc;
    const short = before !== undefined && t > before && before * 1000 < r.next.categories[n].inflow;
    clause[n] = !!r.reasons[n].emergency && before > 0 && t > before && t - before <= P.deadband && !short;
  }
  if (cats.some((n) => clause[n])) clauseCalls++;
  if (plain(o) !== plain(r)) {
    diffs++;
    if (!first) first = { tick: input.tick, call: calls, clause, emergency: Object.fromEntries(cats.map((n) => [n, !!r.reasons[n].emergency])),
      before: Object.fromEntries(cats.map((n) => [n, input.prev?.categories?.[n]?.desired ?? null])), alloc: Object.fromEntries(cats.map((n) => [n, r.reasons[n].alloc])),
      real: { desired: r.desired, granted: r.granted, limits: Object.fromEntries(cats.map((n) => [n, r.reasons[n].limits])) },
      other: { desired: o.desired, granted: o.granted, limits: Object.fromEntries(cats.map((n) => [n, o.reasons[n].limits])) } };
  }
  return r;
} });
const colony = require(root + "/src/colony.js");
const { start } = require(root + "/tools/sim/lib.js");
const { naturalHash, naturalProjectedHash } = require(root + "/tools/sim/golden-natural.js");
const state = colony.upgradeToNatural(start(id));
let done = 0;
const marks = {};
for (const mark of [1000, 12000, 48000]) {
  colony.advance(state, mark - done); done = mark;
  marks[mark] = { full: naturalHash(state), projected: naturalProjectedHash(state), callsSoFar: calls, diffsSoFar: diffs };
}
const out = { side, id, calls, diffs, clauseCalls, first, marks };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));
process.stdout.write(side + " " + id + " calls " + calls + " diffs " + diffs + " clause " + clauseCalls + " first " + (first ? first.tick : "-") + "\n");
