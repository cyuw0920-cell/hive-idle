"use strict";
// GAME-039-CTRL-1 step 2a E9 (ctrl1-design 5.5; 31 號 3.4-A): the E14 30-day low-store measure for one start, one side,
// one noise, exactly as B1-B2 e9run.cjs (the B-4 lowstore.js measure(), noise = one honey spend after the <at>-th tick
// through an onTick wrapper), CLOSED LOOP on the side's controller, every allocate() call also replayed on the other
// controller (same complete input) and counted: calls, differing calls, differing calls with no emergency, clause calls.
//   node a2-e9.cjs <side a|pre> <id> <noiseName|none> <at> <honey> <outFile>
const fs = require("fs");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad";
const ROOT = { a: "C:/Users/User/hive-idle-GAME-039-CTRL-1-2a", pre: SP + "/c2a/pre" };
const [side, id, noiseName, atS, honeyS, outFile] = process.argv.slice(2);
for (const k of ["SIM_CONSUMER", "SIM_NOISE", "SIM_SATIETY", "SIM_DRAIN", "SIM_DRAIN_FROM", "SIM_DIAG", "B4_CREW", "SIM_REVERSAL_DAYS"]) delete process.env[k];
const at = Number(atS), honey = Number(honeyS);
const root = ROOT[side];
const path = require("path"), Module = require("module");
const jobsPath = require.resolve(root + "/src/colony-jobs.js");
const realJobs = require(jobsPath);
const text = fs.readFileSync(jobsPath, "utf8").replace(/\r\n/g, "\n");
const PRE = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
const A = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {";
const once = (s, a) => s.split(a).length === 2;
if (side === "a" ? !once(text, A) : !once(text, PRE)) throw new Error("clause");
const otherText = side === "a" ? text.replace(A, () => PRE) : text.replace(PRE, () => A);
const m = new Module(jobsPath + ".other", null); m.filename = jobsPath; m.paths = Module._nodeModulePaths(path.dirname(jobsPath)); m._compile(otherText, jobsPath + ".other.js");
const other = m.exports;
const plain = (r) => JSON.stringify({ desired: r.desired, granted: r.granted, reserve: r.reserve, planBudget: r.planBudget, budget: r.budget,
  available: r.available, assignment: [...r.assignment], reasons: r.reasons, jobs: [...r.next.jobs], categories: r.next.categories, tick: r.next.tick });
const cnt = { calls: 0, diff: 0, diffNoEmergency: 0, emUpWithinDeadband: 0, firstDiffTick: null };
require.cache[jobsPath].exports = Object.assign({}, realJobs, { allocate(input) {
  const copy = structuredClone(input);
  const r = realJobs.allocate(input);
  const o = other.allocate(copy);
  cnt.calls++;
  for (const n of ["forage", "indoor", "nurse", "build"]) {
    const before = input.prev?.categories?.[n]?.desired;
    const t = r.reasons[n].alloc;
    if (r.reasons[n].emergency && before > 0 && t > before && t - before <= 1) cnt.emUpWithinDeadband++;
  }
  if (plain(o) !== plain(r)) { cnt.diff++; if (cnt.firstDiffTick === null) cnt.firstDiffTick = input.tick; if (!["forage", "indoor", "nurse", "build"].some((n) => r.reasons[n].emergency)) cnt.diffNoEmergency++; }
  return r;
} });
const N = require(root + "/tools/sim/natural.js");
const storage = require(root + "/src/hive-storage.js");
const run0 = N.run;
N.run = (state, options = {}) => {
  if (noiseName === "none") return run0(state, options);
  let t = 0;
  const inner = options.onTick;
  return run0(state, { ...options, onTick: (s) => { t++; if (t === at) storage.spend(s, honey); inner?.(s); } });
};
const ls = require(root + "/tools/sim/lowstore.js");
const r = ls.measure(root, { id, hours: 30 * 24 });
const out = { side, id, noise: noiseName, dueNoHoneyHours: r.dueNoHoneyHours, honeyZeroHours: r.honeyZeroHours, episodes: r.dueNoHoneyEpisodes, controller: cnt };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));
process.stdout.write(JSON.stringify(out) + "\n");
