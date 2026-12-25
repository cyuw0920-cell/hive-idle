"use strict";
// GAME-039-CTRL-1 step 1 (28 號; ctrl1-design 登記): one observed run of one existing E7 scenario on one side, through the
// side's own tools/sim/gate-b1.js runJob and judge (the code that produced the B1-B / B1-B2 matrices). READ-ONLY review:
// nothing is written into any checkout; src/ is never changed. The controller is observed by replacing, in THIS process
// only, the exports of <root>/src/colony-jobs.js in require's cache with a wrapper whose allocate() calls the real one,
// records it, and replays the same input on two script-local COPIES of allocate (text-patched from the root's own file):
//   A  the dead-band condition also needs !(cat[name].emergency && target > before)   (upward emergency exception)
//   B  the dead-band condition also needs !cat[name].emergency                         (whole dead band off in emergency)
// Each copy is run (1) one-step: on the real input, real prev (a local decision difference only), and (2) as a shadow
// chain: real demands / bees / working, but prev.categories from the copy's own previous result. Neither is the closed
// loop: a changed decision never feeds back into the colony. Decision changes are NOT actual job transfers.
//
//   node ctrl1-run.cjs <spec.json>
//   spec: { root, side, kind, id, noise: [name, at, honey] | null, out, fixedK?: number, window?: true, tickTrace?: [day,...] }
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const root = path.resolve(spec.root);
for (const k of ["SIM_CONSUMER", "SIM_NOISE", "SIM_SATIETY", "SIM_DRAIN", "SIM_DRAIN_FROM", "SIM_DIAG", "B4_CREW", "SIM_REVERSAL_DAYS"]) delete process.env[k];
if (spec.noise) process.env.SIM_NOISE = spec.noise[1] + ":" + spec.noise[2];
if (spec.kind === "overload") process.env.SIM_REVERSAL_DAYS = "1";
const cats = ["forage", "indoor", "nurse"];
const EMERGENCY_AT = 850;

// ---- copies of allocate --------------------------------------------------------------------------------------------
const jobsPath = require.resolve(root + "/src/colony-jobs.js");
const realJobs = require(jobsPath);
const Module = require("module");
const baseSrc = fs.readFileSync(jobsPath, "utf8").replace(/\r\n/g, "\n");
const DEAD = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
if (baseSrc.split(DEAD).length !== 2) throw new Error("dead-band anchor not unique");
function compile(src, tag) {
  const m = new Module(jobsPath + "." + tag, null);
  m.filename = jobsPath; m.paths = Module._nodeModulePaths(path.dirname(jobsPath));
  m._compile(src, jobsPath + "." + tag + ".js");
  return m.exports;
}
const variants = {
  A: compile(baseSrc.replace(DEAD, DEAD.replace("&& !short) {", "&& !short && !(cat[name].emergency && target > before)) {")), "planA"),
  B: compile(baseSrc.replace(DEAD, DEAD.replace("&& !short) {", "&& !short && !cat[name].emergency) {")), "planB"),
};
// instrumented copy of the REAL allocate: stage values in code order (checked equal to the real result every call)
function instrumentedCopy() {
  let src = baseSrc;
  const put = (anchor, text, after) => {
    if (src.split(anchor).length !== 2) throw new Error("instrument anchor: " + anchor.slice(0, 50));
    src = src.replace(anchor, () => (after ? anchor + text : text + anchor));
  };
  put("  function allocate(input) {", "\n    const __tr = {}; globalThis.__CTRL1 = __tr;", true);
  put("    // 3. Reserve and allocation within the budget.", "    __tr.need = { ...need }; __tr.inflow = Object.fromEntries(categories.map((n) => [n, cat[n].inflow])); __tr.work = Object.fromEntries(categories.map((n) => [n, cat[n].work]));\n");
  put("    // 4. Hysteresis against the previous target:", "    __tr.alloc = { ...alloc }; __tr.total = total; __tr.planBudget = budget; __tr.reserve = reserve; __tr.assignBudget = assignBudget; __tr.emergencyAny = emergencyAny; __tr.availableCount = availableCount; __tr.step = {}; __tr.st = {};\n");
  put("      let target = alloc[name];\n      const before = prev?.categories?.[name]?.desired;", "\n      const __s = { before: before ?? null, alloc: target };", true);
  put("          target = before;\n        }", "\n        __s.short = short; __s.dead = target;", true);
  put("          reasons[name].push(\"hold\");\n        }", "\n        __s.hold = target;", true);
  put("        if (target < before - step) { target = before - step; reasons[name].push(\"slew\"); }", "\n        __s.slew = target; __s.step = step;", true);
  put("      desired[name] = target;\n    }\n    // Trim back", "      __tr.st[name] = __s;\n");
  put("    // 5. Assignment, at most assignBudget bees", "    __tr.trimmed = { ...desired }; __tr.legal = { ...legal };\n");
  return compile(src, "instrumented");
}
const instr = instrumentedCopy();

// ---- per-call recording ------------------------------------------------------------------------------------------
let mainRun = false, mainDone = false;
const calls = [];
const shadow = { A: null, B: null };
const clone = (x) => structuredClone(x);
function summarize(r, input) {
  const o = { desired: {}, granted: {}, need: {}, alloc: {}, limits: {}, emergency: {} };
  for (const n of cats) {
    o.desired[n] = r.desired[n]; o.granted[n] = r.granted[n]; o.need[n] = r.reasons[n].need; o.alloc[n] = r.reasons[n].alloc;
    o.limits[n] = r.reasons[n].limits.join(","); o.emergency[n] = r.reasons[n].emergency;
  }
  o.planBudget = r.planBudget; o.assignBudget = r.budget; o.reserve = r.reserve; o.available = r.available;
  let moves = 0, jobsHeld = 0;
  if (input) for (const bee of input.bees) {
    if (!bee.available) continue;
    const a = r.assignment.get(bee.id) ?? null;
    if (bee.job != null) jobsHeld++;
    if (a !== (bee.job ?? null)) moves++;
  }
  o.moves = moves; // assignment decisions that differ from the bee's current job (decisions, not transfers)
  Object.defineProperty(o, "assignment", { value: r.assignment, enumerable: false });
  return o;
}
const wrapped = Object.assign({}, realJobs, {
  allocate(input) {
    const r = realJobs.allocate(input);
    if (!mainRun) return r;
    const c = { tick: input.tick, prevTick: input.prev?.tick ?? null, working: { ...(input.working ?? {}) } };
    c.real = summarize(r, input);
    c.prevDesired = Object.fromEntries(cats.map((n) => [n, input.prev?.categories?.[n]?.desired ?? null]));
    c.inflow = Object.fromEntries(cats.map((n) => [n, r.next.categories[n].inflow]));
    c.emSrc = (input.demands ?? []).filter((d) => (d.urgency | 0) >= EMERGENCY_AT && d.count > 0).map((d) => d.source);
    c.src = Object.fromEntries((input.demands ?? []).filter((d) => d.count > 0).map((d) => [d.source, [d.count, d.urgency]]));
    // instrumented stages (every call; compact)
    globalThis.__CTRL1 = null;
    const ri = instr.allocate(clone(input));
    const tr = globalThis.__CTRL1;
    c.instrSame = cats.every((n) => ri.desired[n] === r.desired[n] && ri.granted[n] === r.granted[n]);
    c.st = Object.fromEntries(cats.map((n) => [n, tr.st[n] ? { s: tr.st[n].short ?? null, d: tr.st[n].dead ?? null, h: tr.st[n].hold ?? null, w: tr.st[n].slew ?? null, step: tr.st[n].step ?? null } : null]));
    c.trimmed = Object.fromEntries(cats.map((n) => [n, tr.trimmed[n]])); c.legal = Object.fromEntries(cats.map((n) => [n, tr.legal[n]]));
    c.total = tr.total; c.emergencyAny = tr.emergencyAny;
    // one-step and shadow-chain replays of the copies
    c.v = {};
    for (const v of ["A", "B"]) {
      const one = summarize(variants[v].allocate(clone(input)), input);
      const chainInput = clone(input);
      if (shadow[v]) chainInput.prev = { tick: input.prev?.tick ?? shadow[v].tick, categories: shadow[v].categories };
      const rc = variants[v].allocate(chainInput);
      shadow[v] = { tick: input.tick, categories: clone(rc.next.categories) };
      const chain = summarize(rc, input);
      const diff = (x) => { let d = 0; for (const bee of input.bees) if (bee.available && (x.assignment.get(bee.id) ?? null) !== (r.assignment.get(bee.id) ?? null)) d++; return d; };
      one.assignDiff = diff(one); chain.assignDiff = diff(chain);
      c.v[v] = { one, chain };
    }
    calls.push(c);
    return r;
  },
});
require.cache[jobsPath].exports = wrapped;

// ---- the run -----------------------------------------------------------------------------------------------------
const N = require(root + "/tools/sim/natural.js");
const gate = require(root + "/tools/sim/gate-b1.js");
if (spec.fixedK != null) {
  N.chooseK = () => ({ k: spec.fixedK, ratio: null, tried: [], fixed: true }); // this process only
}
const T_OBS = N.gate.stepHour * 50 - 1; // the tick before the injection / step hour (observation window start)
let obsDigest = null;
// per-tick nurse trace (overload items with tickTrace): job, eating, busy counts and job changes into / out of nurse
const MAXT = 2 * 360 * 24 * 50 + 50;
const ticks = spec.tickTrace ? new Int16Array(5 * MAXT) : null;
let tickN = 0;
let lastJob = new Map();
const myTick = (state) => {
  if (obsDigest === null && runTick === T_OBS) obsDigest = crypto.createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 16);
  if (spec.tickTrace) {
    let job = 0, eat = 0, inN = 0, outN = 0, sleep = 0;
    for (const b of state.bees) {
      const j = b.job ?? null, was = lastJob.has(b.id) ? lastJob.get(b.id) : j;
      if (j === "nurse") { job++; if (b.phase === "eat") eat++; if (b.phase === "sleep") sleep++; }
      if (was !== j) { if (j === "nurse") inN++; if (was === "nurse") outN++; }
    }
    if (tickN < MAXT) { ticks.set([job, eat, sleep, inN, outN], 5 * tickN); tickN++; }
    lastJob = new Map(state.bees.map((b) => [b.id, b.job ?? null]));
  }
  runTick++;
};
let runTick = 0;
const run0 = N.run;
let rows = null;
N.run = (state, options = {}) => {
  if (options.name !== spec.kind || mainDone) return run0(state, options);
  mainRun = true;
  const inner = options.onTick;
  const r = run0(state, { ...options, onTick: (s) => { myTick(s); inner?.(s); } });
  mainRun = false; mainDone = true; rows = r.rows;
  return r;
};
const t0 = Date.now();
const result = gate.runJob({ kind: spec.kind, grade: "A", id: spec.id });
const judged = gate.judge([result]);
const allFails = [...judged, ...(judged.exceptions ?? [])].map((f) => f.what + " = " + (typeof f.value === "string" ? f.value : JSON.stringify(f.value)));
const out = { spec, k: result.k ?? null, injected: result.injected ?? null, seconds: null, allFails, obsDigest };
out.callsMatchRows = !!rows && calls.length === rows.length && calls.every((c, i) => cats.every((n) => c.real.granted[n] === rows[i].granted[n] && c.real.desired[n] === rows[i].desired[n]));
out.instrAllSame = calls.every((c) => c.instrSame);
out.updateTicks = { first: calls[0]?.tick ?? null, allHourly: calls.every((c, i) => i === 0 || c.tick - calls[i - 1].tick === 50), count: calls.length };
// row digests (TECH-041): per hour, from the hour of the observation window on
const hourDigest = rows.map((r) => crypto.createHash("sha1").update(JSON.stringify([r.need, r.desired, r.granted, r.bees])).digest("hex").slice(0, 10));
out.trajDigest = crypto.createHash("sha256").update(hourDigest.join("")).digest("hex").slice(0, 16);
out.hourDigest = hourDigest;
const at = result.injected?.hour ?? N.gate.stepHour;
out.at = at;
// judged item
if (spec.kind === "nurse-emergency" || spec.kind === "water-emergency") {
  const x = result.emergencyCheck;
  out.emergencyCheck = x;
  out.status = !x || !x.tested ? "untested" : (!(x.firstRiseHours !== null && x.firstRiseHours <= 1) && !x.grantedAtLeastNeed ? "fail" : "pass");
  if (x?.tested) out.eventHour = at + x.hour;
} else if (spec.kind === "overload") {
  out.overloadWhole = result.overloadDaily?.whole ?? null;
  out.reversal = Object.fromEntries(cats.map((n) => [n, result.metrics.reversalClasses[n]]));
  out.over4Days = (result.reversalDays?.over4 ?? []).map((x) => [x.category, x.day, x.count]);
  out.status = { S7: out.reversal.nurse.nonEmergencyMaxPerDay > 4, S1: out.reversal.forage.nonEmergencyMaxPerDay > 4, S99: out.overloadWhole > 1 }[spec.id] ? "fail" : "pass";
}
out.gateFails = allFails;
// keep every call (compact) for the summary scripts
const P = require(root + "/src/colony-params.js").defaults.jobs;
out.agg = aggregate(calls, P);
// detail windows (kept compact): emergency items [e − 24, e + 48]; overload: days with > 4 reversals ± 1 day, and tickTrace days
const keep = new Set();
const addRange = (a, b) => { for (let h = Math.max(0, a); h < Math.min(calls.length, b); h++) keep.add(h); };
if (out.eventHour != null) addRange(out.eventHour - 24, out.eventHour + 48);
if (spec.kind === "overload") {
  for (const [, day] of out.over4Days ?? []) addRange((day - 1) * 24, (day + 2) * 24);
  for (const day of (spec.tickTrace === "auto" ? [] : spec.tickTrace ?? [])) addRange((day - 1) * 24, (day + 2) * 24);
}
out.detail = [...keep].sort((a, b) => a - b).map((h) => ({ h, ...calls[h], row: { emergencySources: rows[h].emergencySources, sources: rows[h].sources, jobCount: rows[h].jobCount, changes: rows[h].changes, switches: rows[h].switches, bees: rows[h].bees } }));
if (spec.tickTrace) {
  // "auto": the days with > 4 non-emergency nurse reversals of this run; else the listed days (the paired B-4 run's)
  const days = spec.tickTrace === "auto" ? (out.over4Days ?? []).filter((x) => x[0] === "nurse").map((x) => x[1]) : spec.tickTrace;
  out.tickDays = days;
  out.tickWindows = {};
  for (const day of days) {
    const from = Math.max(0, day * 24 * 50), to = Math.min(tickN, (day + 1) * 24 * 50);
    const list = [];
    for (let i = from; i < to; i++) list.push(Array.from(ticks.subarray(5 * i, 5 * i + 5)));
    out.tickWindows[day] = { fromRunTick: from, cols: ["nurseJob", "nurseEat", "nurseSleep", "intoNurse", "outOfNurse"], rows: list };
  }
}
out.seconds = Math.round((Date.now() - t0) / 1000);
fs.mkdirSync(path.dirname(spec.out), { recursive: true });
fs.writeFileSync(spec.out, JSON.stringify(out));
process.stdout.write([spec.side, spec.kind, spec.id, spec.noise?.[0] ?? "none", "k" + (out.k?.k ?? "-"), out.status ?? "-", out.callsMatchRows, out.instrAllSame, out.seconds + "s"].join(" ") + "\n");

// ---- whole-run aggregates (registered definitions, ctrl1-design 1.4) --------------------------------------------
function aggregate(calls, P) {
  const hold = P.reversalHoldHours;
  const A = { q1: {}, q2: {}, q4: {}, q3: {}, q5: {} };
  const catOf = (src) => src.split(".")[0];
  for (const n of cats) {
    // Q2: emergency flag per hour, its recomputation from the hour's sources (urgency ≥ 850, count > 0), runs
    let hours = 0, entries = 0, exits = 0, mismatch = 0, run = 0; const runs = [];
    for (let i = 0; i < calls.length; i++) {
      const e = calls[i].real.emergency[n];
      const recomputed = calls[i].emSrc.some((s) => catOf(s) === n);
      if (e !== recomputed) mismatch++;
      if (e) { hours++; run++; if (i === 0 || !calls[i - 1].real.emergency[n]) entries++; }
      else if (run) { runs.push(run); run = 0; exits++; }
    }
    if (run) runs.push(run);
    A.q2[n] = { hours, entries, exits, mismatch, runs: hist(runs) };
    // Q4: emergency and target (alloc) = previous desired + 1, and what the dead band did
    const q = { emUp1: 0, emUp1Dead: 0, emUp1Short: 0, emUp1Kept: 0, emDown1Dead: 0, emUpMore: 0, calmUp1Dead: 0, emDeadAny: 0, emUp1DeadHours: [] };
    for (const c of calls) {
      const before = c.prevDesired[n], al = c.real.alloc[n], em = c.real.emergency[n], lim = c.real.limits[n];
      if (before === null) continue;
      const dead = lim.split(",").includes("deadband");
      if (em && dead) q.emDeadAny++;
      if (em && before > 0 && al === before + 1) {
        q.emUp1++;
        if (dead) { q.emUp1Dead++; if (q.emUp1DeadHours.length < 50) q.emUp1DeadHours.push(Math.round(c.tick / 50)); }
        if (c.st[n]?.s) q.emUp1Short++;
        if (c.real.desired[n] < al) q.emUp1Kept++;
      }
      if (em && before > 0 && al > before + 1) q.emUpMore++;
      if (em && before > 0 && al === before - 1 && dead) q.emDown1Dead++;
      if (!em && before > 0 && al === before + 1 && dead) q.calmUp1Dead++;
    }
    A.q4[n] = q;
    // Q1: every emergency hour of the category with granted < need, by stage in code order (registered 1.4 Q1)
    const cls = { hours: 0, short: 0, primary: {}, combos: {} };
    for (const c of calls) {
      if (!c.real.emergency[n]) continue;
      cls.hours++;
      const why = classify(c, n);
      if (!why.length) continue;
      cls.short++;
      cls.primary[why[0]] = (cls.primary[why[0]] ?? 0) + 1;
      const key = why.join("+");
      cls.combos[key] = (cls.combos[key] ?? 0) + 1;
    }
    A.q1[n] = cls;
  }
  // Q3 / Q5 per variant and mode
  for (const v of ["A", "B"]) for (const mode of ["one", "chain"]) {
    const key = v + "-" + mode;
    const s = { diffHours: {}, up: {}, down: {}, assignDiffHours: 0, assignDiffSum: 0, overPlan: 0, overAssign: 0, lowerThanReal: {}, maxLowerRun: {}, maxZeroRunNeed: {}, realMaxZeroRunNeed: {} };
    for (const n of cats) { s.diffHours[n] = 0; s.up[n] = 0; s.down[n] = 0; s.lowerThanReal[n] = 0; s.maxLowerRun[n] = 0; s.maxZeroRunNeed[n] = 0; s.realMaxZeroRunNeed[n] = 0; }
    const runLower = {}, runZero = {}, runZeroReal = {};
    for (const n of cats) { runLower[n] = 0; runZero[n] = 0; runZeroReal[n] = 0; }
    for (const c of calls) {
      const x = c.v[v][mode];
      if (x.assignDiff) { s.assignDiffHours++; s.assignDiffSum += x.assignDiff; }
      const sumD = cats.reduce((a, n) => a + x.desired[n], 0), sumG = cats.reduce((a, n) => a + x.granted[n], 0);
      if (sumD > x.planBudget) s.overPlan++;
      if (sumG > x.assignBudget && !cats.some((n) => x.limits[n].includes("fairness"))) s.overAssign++;
      for (const n of cats) {
        const d = x.desired[n] - c.real.desired[n];
        if (d) { s.diffHours[n]++; if (d > 0) s.up[n]++; else s.down[n]++; }
        if (x.granted[n] < c.real.granted[n]) { s.lowerThanReal[n]++; runLower[n]++; s.maxLowerRun[n] = Math.max(s.maxLowerRun[n], runLower[n]); } else runLower[n] = 0;
        if (x.need[n] > 0 && x.granted[n] === 0) { runZero[n]++; s.maxZeroRunNeed[n] = Math.max(s.maxZeroRunNeed[n], runZero[n]); } else runZero[n] = 0;
        if (c.real.need[n] > 0 && c.real.granted[n] === 0) { runZeroReal[n]++; s.realMaxZeroRunNeed[n] = Math.max(s.realMaxZeroRunNeed[n], runZeroReal[n]); } else runZeroReal[n] = 0;
      }
    }
    A.q5[key] = s;
    if (mode === "chain") A.q3[v] = turns(calls.map((c) => c.v[v].chain), calls, hold);
  }
  A.q3.real = turns(calls.map((c) => c.real), calls, hold);
  return A;
}
// Turns of desired along a sequence: in emergency (this and the previous hour), across the emergency boundary, calm;
// and "hold-bypass returns": a turn in an emergency hour within reversalHoldHours of the category's previous turn.
function turns(seq, calls, hold) {
  const out = {};
  for (const n of cats) {
    let sign = 0, lastTurn = -Infinity;
    const o = { inEmergency: 0, boundary: 0, calm: 0, holdBypassReturns: 0, changes: 0 };
    for (let i = 1; i < seq.length; i++) {
      const s = Math.sign(seq[i].desired[n] - seq[i - 1].desired[n]);
      if (s) o.changes++;
      if (s && sign && s !== sign) {
        const e1 = calls[i].real.emergency[n], e0 = calls[i - 1].real.emergency[n];
        if (e1 && e0) o.inEmergency++; else if (e1 !== e0) o.boundary++; else o.calm++;
        if (e1 && i - lastTurn < hold) o.holdBypassReturns++;
        lastTurn = i;
      }
      if (s) sign = s;
    }
    out[n] = o;
  }
  return out;
}
function hist(xs) {
  if (!xs.length) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const b = { "1": 0, "2-3": 0, "4-12": 0, "13-24": 0, ">24": 0 };
  for (const x of s) b[x === 1 ? "1" : x <= 3 ? "2-3" : x <= 12 ? "4-12" : x <= 24 ? "13-24" : ">24"]++;
  return { n: s.length, min: s[0], median: (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2, max: s[s.length - 1], bins: b };
}

// Stages that put the category below its need this hour, in code order: 預備池 (reserve > 0), 預算 / 輪流席 (alloc < need;
// 輪流席 = the overload split left only the ring's first seat), 死區 / 保持 / 減速 (hysteresis, Δ against the stage
// before), 修剪 (trim to the planning budget), 可用蜂不足 (granted < desired). "其他" if none of these explains it.
function classify(c, n) {
  const need = c.real.need[n], g = c.real.granted[n];
  if (g >= need) return [];
  const out = [];
  if (c.real.reserve > 0) out.push("預備池");
  const al = c.real.alloc[n];
  if (al < need) out.push(c.real.limits[n].split(",").includes("overload") && al <= 1 && need > 1 ? "輪流席" : "預算");
  const s = c.st[n];
  if (s && c.prevDesired[n] !== null) {
    const before = c.prevDesired[n];
    if (before !== null && s.d !== null && s.d < al) out.push("死區");
    if (s.h !== null && s.d !== null && s.h < s.d) out.push("保持");
    if (s.w !== null && s.h !== null && s.w < s.h) out.push("減速");
    const afterH = s.w ?? al;
    if (c.trimmed[n] < afterH) out.push("修剪");
  } else if (c.trimmed[n] < al) out.push("修剪");
  if (g < c.trimmed[n]) out.push("可用蜂不足");
  if (!out.length) out.push("其他");
  return out;
}
