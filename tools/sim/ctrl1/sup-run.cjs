"use strict";
// GAME-039-CTRL-1 補充審查 R1／R2／R4（30 號第三節；小6 D-CTRL-SUP-RUN-1～4）. READ-ONLY: nothing is written to any
// checkout. One existing step-1 run (same spec: side, kind, id, noise, fixed k) is run again through the side's own
// tools/sim/gate-b1.js runJob; this process only replaces the exports of <root>/src/colony-jobs.js in require's cache
// with a wrapper whose allocate() returns the REAL result unchanged, and replays the same input on five script-local
// instrumented COPIES (string-patched from the root's own file; never written):
//   O   the original allocate (instrumented; checked equal to the real result every call)
//   A   dead band also needs !(cat[name].emergency && target > before)                   (CTRL-1 方案 A)
//   T1  in the trim, an emergency category's legal = min(desired, alloc)               (30 號 T1, line 382 only)
//   AT1 A and T1
//   T2  in the trim, an emergency category's legal = min(desired, max(1, before))      (30 號 T2)
// Each copy: (1) one-step (real input, real prev); (2) shadow chain (real demands / bees / working; prev.categories
// from the copy's own previous result). Neither feeds back into the colony: decisions, not transfers, not closed loop.
//   node sup-run.cjs <spec.json>
//   spec: { root, side, kind, id, noise, fixedK?, out, step1, countsOnly? }   step1 = the step-1 output of the same run
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const root = path.resolve(spec.root);
for (const k of ["SIM_CONSUMER", "SIM_NOISE", "SIM_SATIETY", "SIM_DRAIN", "SIM_DRAIN_FROM", "SIM_DIAG", "B4_CREW", "SIM_REVERSAL_DAYS"]) delete process.env[k];
if (spec.noise) process.env.SIM_NOISE = spec.noise[1] + ":" + spec.noise[2];
if (spec.kind === "overload") process.env.SIM_REVERSAL_DAYS = "1";
const cats = ["forage", "indoor", "nurse"];
const S7_DAYS = [168, 395, 583, 674];

// ---- instrumented copies ---------------------------------------------------------------------------------------
const jobsPath = require.resolve(root + "/src/colony-jobs.js");
const realJobs = require(jobsPath);
const Module = require("module");
const baseSrc = fs.readFileSync(jobsPath, "utf8").replace(/\r\n/g, "\n");
function patch(src, anchor, text, mode) { // mode: "after" | "before" | "replace"
  if (src.split(anchor).length !== 2) throw new Error("anchor not unique: " + anchor.slice(0, 60));
  return src.replace(anchor, () => (mode === "after" ? anchor + text : mode === "before" ? text + anchor : text));
}
let I = baseSrc;
I = patch(I, "  function allocate(input) {", "\n    const __T = { cuts: [] }; globalThis.__SUP = __T;", "after");
I = patch(I, "      for (const name of ring) if (left > 0) { alloc[name] = 1; left--; }", "\n      __T.ringOrder = ring.slice(); __T.afterRing = { ...alloc };", "after");
I = patch(I, "      // then the rest in proportion to need (largest remainder), never above need.", "      __T.afterUrgent = { ...alloc };\n", "before");
I = patch(I, "    // 4. Hysteresis against the previous target:", "    __T.alloc = { ...alloc }; __T.need = { ...need }; __T.total = total; __T.planBudget = budget; __T.reserve = reserve; __T.assignBudget = assignBudget; __T.available = availableCount; __T.overload = total > budget; __T.emergency = Object.fromEntries(categories.map((n) => [n, !!cat[n].emergency])); __T.pressure = Object.fromEntries(categories.map((n) => [n, cat[n].pressure])); __T.st = {};\n", "before");
I = patch(I, "      let target = alloc[name];\n      const before = prev?.categories?.[name]?.desired;", "\n      const __s = (__T.st[name] = { before: before ?? null, alloc: target });", "after");
I = patch(I, "          target = before;\n        }", "\n        __s.dead = target;", "after");
I = patch(I, "          reasons[name].push(\"hold\");\n        }", "\n        __s.hold = target;", "after");
I = patch(I, "        if (target < before - step) { target = before - step; reasons[name].push(\"slew\"); }", "\n        __s.slew = target;", "after");
I = patch(I, "    const step = Math.max(1, ceilDiv(availableCount * p.slewPerHour, 1000)) * hours;", " __T.step = step;", "after");
I = patch(I, "      const holding = last.direction > 0 && tick - last.turnedAt < p.reversalHoldHours * hour;", "\n      (__T.holding ??= {})[name] = holding;", "after");
I = patch(I, "    let over = categories.reduce((sum, name) => sum + desired[name], 0) - budget;", "\n    __T.legal = { ...legal }; __T.preTrim = { ...desired }; __T.overBefore = over;", "after");
I = patch(I, "    for (const [floorOf, forced] of passes) {", "    let __p = 0;\n    for (const [floorOf, forced] of passes) {\n      __p++;", "replace");
I = patch(I, "        if (cut > 0) { desired[name] -= cut; over -= cut; reasons[name].push(forced ? \"forced\" : \"budget\"); }", "\n        if (cut > 0) __T.cuts.push([__p, name, cut, forced, floor]);", "after");
I = patch(I, "    // 5. Assignment, at most assignBudget bees", "    __T.overAfter = over; __T.trimOrder = trimOrder.slice();\n", "before");
I = patch(I, "      if (held && granted[name] < desired[name]) reasons[name].push(\"dwell\");", "\n      (__T.held ??= {})[name] = held;\n      (__T.stop ??= {})[name] = granted[name] >= desired[name] ? \"met\" : assigned >= assignBudget ? \"assignBudget\" : held ? \"dwell\" : \"noFreeBee\";\n      (__T.afterPass2 ??= {})[name] = granted[name];", "after");
// incumbents kept: granted after pass 1 = the value before pass 2 starts
I = patch(I, "    const eligible = (bee, name) => {", "    __T.incumbents = { ...granted };\n", "before");
const DEAD = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
const LEGAL = "      if (before === undefined || cat[name].emergency) { legal[name] = 0; continue; }";
const vA = (s) => patch(s, DEAD, DEAD.replace("&& !short) {", "&& !short && !(cat[name].emergency && target > before)) {"), "replace");
const vT1 = (s) => patch(s, LEGAL, "      if (before === undefined) { legal[name] = 0; continue; }\n      if (cat[name].emergency) { legal[name] = Math.min(desired[name], alloc[name]); continue; }", "replace");
const vT2 = (s) => patch(s, LEGAL, "      if (before === undefined) { legal[name] = 0; continue; }\n      if (cat[name].emergency) { legal[name] = Math.min(desired[name], Math.max(1, before)); continue; }", "replace");
function compile(src, tag) {
  const m = new Module(jobsPath + "." + tag, null);
  m.filename = jobsPath; m.paths = Module._nodeModulePaths(path.dirname(jobsPath));
  m._compile(src, jobsPath + "." + tag + ".js");
  return m.exports;
}
const V = { O: compile(I, "O"), A: compile(vA(I), "A"), T1: compile(vT1(I), "T1"), AT1: compile(vT1(vA(I)), "AT1"), T2: compile(vT2(I), "T2") };
const VN = Object.keys(V);
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const variantHash = { O: sha(I), A: sha(vA(I)), T1: sha(vT1(I)), AT1: sha(vT1(vA(I))), T2: sha(vT2(I)), base: sha(baseSrc) };

// ---- one decision, summarized -------------------------------------------------------------------------------------
function decide(v, input) {
  globalThis.__SUP = null;
  const r = V[v].allocate(input);
  const T = globalThis.__SUP;
  const o = { desired: {}, granted: {}, limits: {}, T, next: r.next, assignment: r.assignment };
  for (const n of cats) { o.desired[n] = r.desired[n]; o.granted[n] = r.granted[n]; o.limits[n] = r.reasons[n].limits.join(","); }
  return o;
}
// legal source of a non-emergency category: hold (holding and the before floor binds), slew (before − step binds), 0
function legalSource(T, n) {
  if (T.emergency[n]) return "emergency";
  const before = T.st[n]?.before;
  if (before == null) return "none";
  const fl = Math.max(0, before - T.step, T.holding?.[n] ? before : 0);
  if (T.legal[n] === 0) return "zero";
  if (T.holding?.[n] && fl === before) return "hold";
  return "slew";
}
// per-hour flags of one decision (registered definitions, ctrl1-design 3.4)
function flags(o) {
  const T = o.T, f = { emTrimCut: [], emBelowAlloc: [], forcedBreak: [], forced: false, infeasible: false, emFloorOver: false, plan0: [], assign0: [], seatPlanLost: [] };
  const cutBy = {};
  for (const [pass, n, cut, forced] of T.cuts) { cutBy[n] = (cutBy[n] ?? 0) + cut; if (forced) f.forced = true; }
  for (const n of cats) {
    const need = T.need[n];
    if (T.emergency[n] && need > 0) {
      if (o.desired[n] < T.alloc[n]) f.emBelowAlloc.push(n);
      if (cutBy[n] && o.desired[n] < T.alloc[n]) f.emTrimCut.push(n);
    }
    if (!T.emergency[n]) {
      const forcedCut = T.cuts.filter((c) => c[1] === n && c[3]).reduce((a, c) => a + c[2], 0);
      if (forcedCut > 0 && o.desired[n] < T.legal[n]) f.forcedBreak.push({ n, seats: T.legal[n] - o.desired[n], cut: forcedCut, source: legalSource(T, n), legal: T.legal[n], pre: T.preTrim[n], post: o.desired[n] });
    }
    if (need > 0 && o.desired[n] === 0) f.plan0.push(n);
    if (need > 0 && o.granted[n] === 0) f.assign0.push({ n, stop: T.stop?.[n] ?? null });
    if (need > 0 && T.alloc[n] > 0 && o.desired[n] === 0) f.seatPlanLost.push(n);
  }
  f.infeasible = T.overAfter > 0;
  f.emFloorOver = cats.filter((n) => T.emergency[n]).reduce((a, n) => a + T.legal[n], 0) > T.planBudget;
  return f;
}
const flagKeys = ["emTrimCut", "emBelowAlloc", "forcedBreak", "forced", "infeasible", "emFloorOver", "plan0", "assign0", "seatPlanLost"];
const has = (f, k) => (Array.isArray(f[k]) ? f[k].length > 0 : !!f[k]);
function layers(o, input, real) { // the four layers of one decision at one hour, kept apart
  const T = o.T;
  return {
    L1: { need: T.need, alloc: T.alloc, sumAlloc: cats.reduce((a, n) => a + T.alloc[n], 0), planBudget: T.planBudget, total: T.total, overload: T.overload,
      ringOrder: T.ringOrder ?? null, afterRing: T.afterRing ?? null, afterUrgent: T.afterUrgent ?? null, emergency: T.emergency, emergencyCount: cats.filter((n) => T.emergency[n]).length },
    L2: { before: Object.fromEntries(cats.map((n) => [n, T.st[n]?.before ?? null])), afterHyst: T.preTrim, legal: T.legal, legalSource: Object.fromEntries(cats.map((n) => [n, legalSource(T, n)])), step: T.step, pressure: T.pressure, trimOrder: T.trimOrder },
    L3: { overBefore: T.overBefore, cuts: T.cuts, overAfter: T.overAfter, trimmed: o.desired },
    L4: { assignBudget: T.assignBudget, available: T.available, reserve: T.reserve, incumbents: T.incumbents, afterPass2: T.afterPass2, held: T.held, stop: T.stop, granted: o.granted, limits: o.limits,
      working: real ? input.working : undefined },
  };
}

// ---- whole-run accumulators ---------------------------------------------------------------------------------------
const modes = ["one", "chain"];
const acc = {};
for (const v of VN) for (const m of modes) {
  acc[v + ":" + m] = { flagHours: Object.fromEntries(flagKeys.map((k) => [k, 0])), newFlagHours: Object.fromEntries(flagKeys.map((k) => [k, 0])),
    forcedBreakSeats: 0, forcedBreakBy: {}, diffHours: 0, assignDiffSum: 0, run: {}, maxRun: {}, turns: {}, sign: {}, prevDesired: null, newList: [] };
  for (const n of cats) { acc[v + ":" + m].run[n] = { plan0: 0, assign0: 0 }; acc[v + ":" + m].maxRun[n] = { plan0: 0, assign0: 0 }; acc[v + ":" + m].turns[n] = {}; acc[v + ":" + m].sign[n] = 0; }
}
const shadow = Object.fromEntries(VN.map((v) => [v, null]));
const clone = (x) => structuredClone(x);
let mainRun = false, mainDone = false, hIdx = 0, oSame = true, oSameFails = 0;
const realFlagHours = []; // the original controller's emergency-trim hours on the real trajectory (the 101 of step 1 are among these)
const keepDetail = []; // { h, why, layers per variant/mode }
const compact = []; // per hour: real + each variant/mode desired / granted (for windows)
const MAX_NEW = 60;
function step(v, m, o, h, real, emergencyNow) {
  const a = acc[v + ":" + m];
  const f = flags(o);
  for (const k of flagKeys) if (has(f, k)) a.flagHours[k]++;
  for (const b of f.forcedBreak) { a.forcedBreakSeats += b.seats; a.forcedBreakBy[b.n + ":" + b.source] = (a.forcedBreakBy[b.n + ":" + b.source] ?? 0) + 1; }
  for (const n of cats) {
    for (const key of ["plan0", "assign0"]) {
      const on = key === "plan0" ? f.plan0.includes(n) : f.assign0.some((x) => x.n === n);
      a.run[n][key] = on ? a.run[n][key] + 1 : 0;
      a.maxRun[n][key] = Math.max(a.maxRun[n][key], a.run[n][key]);
    }
    // non-emergency turns of desired per day (the gate's classification: the category not in emergency this hour)
    if (a.prevDesired) {
      const s = Math.sign(o.desired[n] - a.prevDesired[n]);
      if (s && a.sign[n] && s !== a.sign[n] && !emergencyNow[n]) { const d = Math.floor(h / 24); a.turns[n][d] = (a.turns[n][d] ?? 0) + 1; }
      if (s) a.sign[n] = s;
    }
  }
  a.prevDesired = { ...o.desired };
  if (cats.some((n) => o.desired[n] !== real.desired[n] || o.granted[n] !== real.granted[n])) a.diffHours++;
  return f;
}
const wrapped = Object.assign({}, realJobs, {
  allocate(input) {
    const r = realJobs.allocate(input);
    if (!mainRun) return r;
    const h = hIdx++;
    const real = { desired: Object.fromEntries(cats.map((n) => [n, r.desired[n]])), granted: Object.fromEntries(cats.map((n) => [n, r.granted[n]])) };
    const out = {}, fl = {};
    for (const v of VN) {
      out[v + ":one"] = decide(v, clone(input));
      const ci = clone(input);
      if (shadow[v]) ci.prev = { tick: input.prev?.tick ?? shadow[v].tick, categories: shadow[v].categories };
      const oc = decide(v, ci);
      shadow[v] = { tick: input.tick, categories: clone(oc.next.categories) };
      out[v + ":chain"] = oc;
    }
    const O1 = out["O:one"];
    if (!cats.every((n) => O1.desired[n] === r.desired[n] && O1.granted[n] === r.granted[n])) { oSame = false; oSameFails++; }
    const emergencyNow = O1.T.emergency;
    for (const key of Object.keys(out)) { const [v, m] = key.split(":"); fl[key] = step(v, m, out[key], h, real, emergencyNow); }
    // assignment differences (decisions): bees whose assignment differs from the real one
    for (const key of Object.keys(out)) {
      let d = 0; for (const bee of input.bees) if (bee.available && (out[key].assignment.get(bee.id) ?? null) !== (r.assignment.get(bee.id) ?? null)) d++;
      acc[key].assignDiffSum += d;
    }
    // new anomalies: a flag of a variant not present in the original of the same mode at the same hour
    // (chain is compared with the original's own chain; one-step with the real = original one-step)
    const reasons = [];
    for (const v of VN) if (v !== "O") for (const m of modes) {
      const base = fl["O:" + m], f = fl[v + ":" + m];
      for (const k of flagKeys) if (has(f, k) && !has(base, k)) {
        acc[v + ":" + m].newFlagHours[k]++;
        reasons.push(v + ":" + m + ":" + k);
      }
    }
    const isRealFlag = has(fl["O:one"], "emTrimCut");
    if (isRealFlag) realFlagHours.push(h);
    if (!spec.countsOnly) {
      compact.push([h, ...VN.flatMap((v) => modes.map((m) => cats.map((n) => out[v + ":" + m].desired[n] + "/" + out[v + ":" + m].granted[n]).join(" ")))]);
      if ((isRealFlag || reasons.length) && keepDetail.length < 400) {
        const why = (isRealFlag ? ["O:one:emTrimCut(real)"] : []).concat(reasons);
        const newOnly = !isRealFlag;
        if (!newOnly || keepDetail.filter((x) => !x.realFlag).length < MAX_NEW * 4) {
          keepDetail.push({ h, tick: input.tick, realFlag: isRealFlag, why, flags: Object.fromEntries(Object.entries(fl).map(([k, f]) => [k, Object.fromEntries(flagKeys.filter((q) => has(f, q)).map((q) => [q, f[q]]))])),
            layers: Object.fromEntries(Object.keys(out).map((k) => [k, layers(out[k], input, k === "O:one")])) });
        }
      }
    } else compact.push(null);
    return r;
  },
});
require.cache[jobsPath].exports = wrapped;

// ---- the run ---------------------------------------------------------------------------------------------------
const N = require(root + "/tools/sim/natural.js");
const gate = require(root + "/tools/sim/gate-b1.js");
if (spec.fixedK != null) N.chooseK = () => ({ k: spec.fixedK, ratio: null, tried: [], fixed: true });
const run0 = N.run;
let rows = null;
N.run = (state, options = {}) => {
  if (options.name !== spec.kind || mainDone) return run0(state, options);
  mainRun = true;
  const r = run0(state, options);
  mainRun = false; mainDone = true; rows = r.rows;
  return r;
};
const t0 = Date.now();
const result = gate.runJob({ kind: spec.kind, grade: "A", id: spec.id });
const hourDigest = rows.map((r) => crypto.createHash("sha1").update(JSON.stringify([r.need, r.desired, r.granted, r.bees])).digest("hex").slice(0, 10));
const trajDigest = crypto.createHash("sha256").update(hourDigest.join("")).digest("hex").slice(0, 16);
const step1 = JSON.parse(fs.readFileSync(spec.step1, "utf8"));
const out = { spec, variantHash, k: result.k ?? null, trajDigest, step1TrajDigest: step1.trajDigest, trajMatch: trajDigest === step1.trajDigest,
  oSame, oSameFails, hours: hIdx, realFlagHours };
// real trajectory: job changes / switches per hour around the real flagged hours (actual transfers, kept apart)
out.realTransfers = realFlagHours.map((h) => ({ h, window: [h - 6, h + 6], changes: rows.slice(Math.max(0, h - 6), h + 7).reduce((a, r) => a + r.changes, 0), switches: rows.slice(Math.max(0, h - 6), h + 7).reduce((a, r) => a + r.switches, 0) }));
out.agg = {};
for (const [key, a] of Object.entries(acc)) {
  const turnMax = {}, daysOver4 = {}, s7 = {};
  for (const n of cats) {
    const vals = Object.values(a.turns[n]);
    turnMax[n] = vals.length ? Math.max(...vals) : 0;
    daysOver4[n] = Object.entries(a.turns[n]).filter(([, c]) => c > 4).map(([d, c]) => [Number(d), c]);
    s7[n] = Object.fromEntries(S7_DAYS.map((d) => [d, a.turns[n][d] ?? 0]));
  }
  out.agg[key] = { flagHours: a.flagHours, newFlagHours: a.newFlagHours, forcedBreakSeats: a.forcedBreakSeats, forcedBreakBy: a.forcedBreakBy, diffHours: a.diffHours,
    assignDiffSum: a.assignDiffSum, maxRun: a.maxRun, turnMax, daysOver4, s7Days: s7 };
}
out.assignGap = { hoursAssignLtPlan: rows.filter((r) => r.budget < r.planBudget).length, maxGap: Math.max(0, ...rows.map((r) => r.planBudget - r.budget)) };
if (!spec.countsOnly) {
  out.detail = keepDetail;
  // ±24 h windows around the real flagged hours: compact desired/granted of every decision
  const keep = new Set();
  for (const h of realFlagHours) for (let x = Math.max(0, h - 24); x <= Math.min(hIdx - 1, h + 24); x++) keep.add(x);
  out.windowCols = ["h", ...VN.flatMap((v) => modes.map((m) => v + ":" + m + " (forage indoor nurse desired/granted)"))];
  out.windows = [...keep].sort((a, b) => a - b).map((h) => compact[h]);
}
out.seconds = Math.round((Date.now() - t0) / 1000);
fs.mkdirSync(path.dirname(spec.out), { recursive: true });
fs.writeFileSync(spec.out, JSON.stringify(out));
process.stdout.write([spec.set, spec.side, spec.kind, spec.id, spec.noise?.[0] ?? "none", "traj " + out.trajMatch, "O " + oSame, "flags " + realFlagHours.length, out.seconds + "s"].join(" ") + "\n");
