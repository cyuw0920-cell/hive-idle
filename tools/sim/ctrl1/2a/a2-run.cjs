"use strict";
// GAME-039-CTRL-1 step 2a (31 號; ctrl1-design 第 5 節登記): one CLOSED-LOOP run of one gate-b1 job on one side, through the
// side's own tools/sim/gate-b1.js runJob (the code that produced the B1-B / B1-B2 / CTRL-1 matrices), with every
// allocate() call of the process (the main run AND every auxiliary run: chooseK trials, warm-up, near-cap checks …)
// replayed one step on the OTHER controller on the same complete input:
//   side "a"   root = the 2a checkout (src with the 方案 A clause);  other = the pre-fix text (the clause removed)
//   side "pre" root = the CTRL-1 checkout (src = 9df5d5d);          other = the 方案 A text (the clause added)
// The real result is returned unchanged (the wrapper never alters the run). The complete outputs are compared:
// desired, granted, reserve, planBudget, budget, available, assignment, reasons, next (jobs and categories).
//   node a2-run.cjs <spec.json>
//   spec: { root, side, set, kind, id, workers?, noise: [name, at, honey] | null, fixedK?, reversalDays?, out, runOut? }
//   runOut: where the plain runJob result is written (the gate-b1 runs/ file), so the matrix can be judged as gate-b1 does.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const root = path.resolve(spec.root);
for (const k of ["SIM_CONSUMER", "SIM_NOISE", "SIM_SATIETY", "SIM_DRAIN", "SIM_DRAIN_FROM", "SIM_DIAG", "B4_CREW", "SIM_REVERSAL_DAYS"]) delete process.env[k];
if (spec.noise) process.env.SIM_NOISE = spec.noise[1] + ":" + spec.noise[2];
if (spec.reversalDays) process.env.SIM_REVERSAL_DAYS = "1";
const cats = ["forage", "indoor", "nurse"];
const all = ["forage", "indoor", "nurse", "build"];
const EMERGENCY_AT = 850;

// ---- controllers -----------------------------------------------------------------------------------------------
const jobsPath = require.resolve(root + "/src/colony-jobs.js");
const realJobs = require(jobsPath);
const Module = require("module");
const text = fs.readFileSync(jobsPath, "utf8").replace(/\r\n/g, "\n");
const PRE = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
const A = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {";
const count = (s, a) => s.split(a).length - 1;
let otherText;
if (spec.side === "a") { if (count(text, A) !== 1) throw new Error("A clause not found once"); otherText = text.replace(A, () => PRE); }
else { if (count(text, PRE) !== 1) throw new Error("pre clause not found once"); otherText = text.replace(PRE, () => A); }
function compile(src, tag) {
  const m = new Module(jobsPath + "." + tag, null);
  m.filename = jobsPath; m.paths = Module._nodeModulePaths(path.dirname(jobsPath));
  m._compile(src, jobsPath + "." + tag + ".js");
  return m.exports;
}
const other = compile(otherText, "other");
// instrumented copy of the REAL text: the hysteresis stage values and the trim result (checked equal every call)
function instrumented() {
  let src = text;
  const put = (anchor, add, after) => {
    if (count(src, anchor) !== 1) throw new Error("instrument anchor: " + anchor.slice(0, 50));
    src = src.replace(anchor, () => (after ? anchor + add : add + anchor));
  };
  put("  function allocate(input) {", "\n    const __tr = { st: {} }; globalThis.__C2A = __tr;", true);
  put("      let target = alloc[name];\n      const before = prev?.categories?.[name]?.desired;", "\n      const __s = { before: before ?? null, alloc: target };", true);
  put("          target = before;\n        }", "\n        __s.dead = target; __s.short = short;", true);
  put("        const last = prev.categories[name];", "        if (__s.dead === undefined) { __s.dead = target; __s.short = short; }\n");
  put("          reasons[name].push(\"hold\");\n        }", "\n        __s.hold = target;", true);
  put("        if (target < before - step) { target = before - step; reasons[name].push(\"slew\"); }", "\n        __s.slew = target;", true);
  put("      desired[name] = target;\n    }\n    // Trim back", "      __tr.st[name] = __s;\n");
  put("    // 5. Assignment, at most assignBudget bees", "    __tr.trimmed = { ...desired };\n");
  return compile(src, "instrumented");
}
const instr = instrumented();
const P = require(root + "/src/colony-params.js").defaults.jobs;

// ---- comparison of complete outputs -------------------------------------------------------------------------------
const plain = (r) => JSON.stringify({ desired: r.desired, granted: r.granted, reserve: r.reserve, planBudget: r.planBudget, budget: r.budget,
  available: r.available, assignment: [...r.assignment], reasons: r.reasons, jobs: [...r.next.jobs], categories: r.next.categories, tick: r.next.tick });
const clone = (x) => structuredClone(x);
// the 方案 A clause at this call, per category: emergency, before > 0, target > 0, target − before in (0, deadband], not short
function clauseOf(input, r, tr) {
  const out = {};
  for (const n of all) {
    const s = tr.st[n];
    if (!s || s.before === null) { out[n] = false; continue; }
    const target = s.alloc, before = s.before;
    out[n] = !!r.reasons[n].emergency && target > before && target > 0 && before > 0 && target - before <= P.deadband && !s.short;
  }
  return out;
}

// ---- recording -------------------------------------------------------------------------------------------------------
let mainRun = false, mainDone = false;
const calls = []; // main run, one per hour
const aux = { calls: 0, diff: 0, diffNoEmergency: 0, clause: 0, firstDiff: null };
const shared = { calls: 0, diff: 0, diffNoEmergency: 0, diffNoClause: 0 };
let instrBad = 0;
const wrapped = Object.assign({}, realJobs, {
  allocate(input) {
    const copy = clone(input);
    const r = realJobs.allocate(input);
    const o = other.allocate(clone(copy));
    globalThis.__C2A = null;
    const ri = instr.allocate(clone(copy));
    const tr = globalThis.__C2A;
    if (plain(ri) !== plain(r)) instrBad++;
    const same = plain(o) === plain(r);
    const emAny = all.some((n) => r.reasons[n].emergency);
    const clause = clauseOf(copy, r, tr);
    const clauseAny = all.some((n) => clause[n]);
    shared.calls++;
    if (!same) { shared.diff++; if (!emAny) shared.diffNoEmergency++; if (!clauseAny) shared.diffNoClause++; }
    if (!mainRun) {
      aux.calls++; if (clauseAny) aux.clause++;
      if (!same) { aux.diff++; if (!emAny) aux.diffNoEmergency++; if (!aux.firstDiff) aux.firstDiff = { tick: input.tick, clause }; }
      return r;
    }
    const c = { tick: input.tick, same, emAny, clause, working: { ...(input.working ?? {}) } };
    c.real = sum(r, input); c.other = sum(o, input);
    c.prevDesired = Object.fromEntries(all.map((n) => [n, input.prev?.categories?.[n]?.desired ?? null]));
    c.st = Object.fromEntries(cats.map((n) => [n, tr.st[n] ? { d: tr.st[n].dead ?? null, s: !!tr.st[n].short, h: tr.st[n].hold ?? null, w: tr.st[n].slew ?? null } : null]));
    c.trimmed = Object.fromEntries(cats.map((n) => [n, tr.trimmed[n]]));
    c.emSrc = (input.demands ?? []).filter((d) => (d.urgency | 0) >= EMERGENCY_AT && d.count > 0).map((d) => d.source);
    let ad = 0; for (const bee of input.bees) if (bee.available && (o.assignment.get(bee.id) ?? null) !== (r.assignment.get(bee.id) ?? null)) ad++;
    c.assignDiff = ad;
    c.reasonsSame = JSON.stringify(o.reasons) === JSON.stringify(r.reasons);
    c.nextSame = JSON.stringify(o.next.categories) === JSON.stringify(r.next.categories) && JSON.stringify([...o.next.jobs]) === JSON.stringify([...r.next.jobs]);
    calls.push(c);
    return r;
  },
});
function sum(r, input) {
  const o = { desired: {}, granted: {}, need: {}, alloc: {}, limits: {}, emergency: {} };
  for (const n of all) { o.desired[n] = r.desired[n]; o.granted[n] = r.granted[n]; o.need[n] = r.reasons[n].need; o.alloc[n] = r.reasons[n].alloc; o.limits[n] = r.reasons[n].limits.join(","); o.emergency[n] = !!r.reasons[n].emergency; }
  o.planBudget = r.planBudget; o.assignBudget = r.budget; o.reserve = r.reserve; o.available = r.available;
  return o;
}
require.cache[jobsPath].exports = wrapped;

// ---- the run ---------------------------------------------------------------------------------------------------------
const N = require(root + "/tools/sim/natural.js");
const gate = require(root + "/tools/sim/gate-b1.js");
if (spec.fixedK != null) N.chooseK = () => ({ k: spec.fixedK, ratio: null, tried: [], fixed: true });
const run0 = N.run;
let rows = null, finalState = null;
N.run = (state, options = {}) => {
  const isMain = !mainDone && (options.name === spec.kind || (spec.kind === "baseline" && options.name === "baseline"));
  if (!isMain) return run0(state, options);
  mainRun = true;
  const r = run0(state, options);
  mainRun = false; mainDone = true; rows = r.rows; finalState = r.state;
  return r;
};
const t0 = Date.now();
const job = { kind: spec.kind, grade: spec.grade ?? "A", id: spec.id, ...(spec.workers != null ? { workers: spec.workers } : {}) };
const result = gate.runJob(job);
if (spec.runOut) { fs.mkdirSync(path.dirname(spec.runOut), { recursive: true }); fs.writeFileSync(spec.runOut, JSON.stringify(result)); }
const judged = gate.judge([result]);
const out = { spec, k: result.k ?? null, injected: result.injected ?? null, dropped: !!result.dropped, mainCalls: calls.length, shared, aux, instrBad };
out.allFails = [...judged, ...(judged.exceptions ?? [])].map((f) => f.what + " = " + (typeof f.value === "string" ? f.value : JSON.stringify(f.value)));
if (rows) {
  const hourDigest = rows.map((r) => crypto.createHash("sha1").update(JSON.stringify([r.need, r.desired, r.granted, r.bees])).digest("hex").slice(0, 10));
  out.trajDigest = crypto.createHash("sha256").update(hourDigest.join("")).digest("hex").slice(0, 16);
  out.hourDigest = hourDigest;
  out.finalDigest = finalState ? crypto.createHash("sha256").update(JSON.stringify(finalState)).digest("hex").slice(0, 16) : null;
  out.callsMatchRows = calls.length === rows.length && calls.every((c, i) => cats.every((n) => c.real.granted[n] === rows[i].granted[n] && c.real.desired[n] === rows[i].desired[n]));
  out.economy = { starved: result.economy?.starve?.starved ?? null, extinct: !!(result.economy?.extinct || result.extinct) };
  const at = result.injected?.hour ?? null;
  if (spec.kind === "nurse-emergency" || spec.kind === "water-emergency") {
    const x = result.emergencyCheck;
    out.emergencyCheck = x;
    out.status = !x || !x.tested ? "untested" : (!(x.firstRiseHours !== null && x.firstRiseHours <= 1) && !x.grantedAtLeastNeed ? "fail" : "pass");
    if (x?.tested) out.eventHour = at + x.hour;
  } else if (spec.kind === "overload" && spec.reversalDays) {
    out.overloadWhole = result.overloadDaily?.whole ?? null;
    out.reversal = Object.fromEntries(cats.map((n) => [n, result.metrics.reversalClasses[n]]));
    out.over4Days = (result.reversalDays?.over4 ?? []).map((x) => [x.category, x.day, x.count]);
    out.status = { S7: out.reversal.nurse.nonEmergencyMaxPerDay > 4, S1: out.reversal.forage.nonEmergencyMaxPerDay > 4, S99: out.overloadWhole > 1 }[spec.id] ? "fail" : "pass";
  }
  out.agg = aggregate(calls, rows, out.eventHour ?? null);
  // the per-call difference list (main run), capped; and the first one in full
  const diffs = [];
  calls.forEach((c, h) => { if (!c.same) diffs.push(h); });
  out.diffHours = diffs.length;
  out.diffHourList = diffs.slice(0, 2000);
  out.firstDiff = diffs.length ? detail(diffs[0]) : null;
  out.diffDetail = diffs.slice(0, 120).map(detail);
}
function detail(h) {
  const c = calls[h];
  return { h, tick: c.tick, emAny: c.emAny, clause: c.clause, prevDesired: c.prevDesired, st: c.st, trimmed: c.trimmed, real: c.real, other: c.other,
    assignDiff: c.assignDiff, reasonsSame: c.reasonsSame, nextSame: c.nextSame, layers: layers(c), row: rows[h] ? { changes: rows[h].changes, switches: rows[h].switches, jobCount: rows[h].jobCount } : null };
}
// 31 號 3.2-5 layers of one differing hour: (1) the emergency category itself (the clause), (2) other categories' targets
// (budget / trim competition), (3) assignment only (granted / bees) with equal targets.
function layers(c) {
  const clauseCats = all.filter((n) => c.clause[n]);
  const dDiff = all.filter((n) => c.real.desired[n] !== c.other.desired[n]);
  const gDiff = all.filter((n) => c.real.granted[n] !== c.other.granted[n]);
  return { clauseCats, desiredDiff: dDiff, grantedDiff: gDiff, l1: dDiff.filter((n) => clauseCats.includes(n)), l2: dDiff.filter((n) => !clauseCats.includes(n)),
    l3: dDiff.length === 0 && (gDiff.length > 0 || c.assignDiff > 0), otherOnly: dDiff.length === 0 && gDiff.length === 0 && c.assignDiff === 0 };
}
out.seconds = Math.round((Date.now() - t0) / 1000);
fs.mkdirSync(path.dirname(spec.out), { recursive: true });
fs.writeFileSync(spec.out, JSON.stringify(out));
process.stdout.write([spec.set, spec.side, spec.kind, spec.id + (spec.workers != null ? "/" + spec.workers : ""), spec.noise?.[0] ?? "none", "k" + (out.k?.k ?? "-"),
  out.status ?? "-", "diff " + (out.diffHours ?? "-") + "/" + shared.diff, "noEm " + shared.diffNoEmergency, "instr " + instrBad, out.seconds + "s"].join(" ") + "\n");

// ---- whole-run aggregates (registered, ctrl1-design 5.4) ---------------------------------------------------------------
function aggregate(calls, rows, eventHour) {
  const A = { up1: {}, short: {}, zeroRun: {}, seat: { overPlan: 0, overAssign: 0, overAssignNoFair: 0 }, multiEm: 0, multiEmHours: [], jobs: {} };
  for (const n of cats) {
    // 3.1-3: emergency and alloc = previous desired + 1 (before > 0): the dead band, and the four layers that hour
    const u = { hours: 0, blocked: 0, shortHours: 0, released: 0, list: [] };
    // 3.1-4 / 3.3-10: emergency hours with granted < need, by cause in code order (CTRL-1 step-1 classify)
    const s = { emHours: 0, shortHours: 0, primary: {}, deadband: 0, trim: 0, assign: 0, maxRun: 0 };
    let run = 0;
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      const before = c.prevDesired[n], al = c.real.alloc[n], em = c.real.emergency[n];
      if (em && before !== null && before > 0 && al === before + 1) {
        u.hours++;
        const dead = c.real.limits[n].split(",").includes("deadband");
        if (dead) u.blocked++;
        if (c.st[n]?.s) u.shortHours++;
        if (!dead && c.st[n]?.d === al) u.released++;
        if (u.list.length < 400) u.list.push([i, before, al, c.st[n]?.d ?? null, c.trimmed[n], c.real.granted[n], calls[i + 1]?.working?.[n] ?? null, c.real.need[n]]);
      }
      if (em) {
        s.emHours++;
        const why = classify(c, n);
        if (why.length) {
          s.shortHours++; run++; s.maxRun = Math.max(s.maxRun, run);
          s.primary[why[0]] = (s.primary[why[0]] ?? 0) + 1;
          if (why.includes("死區")) s.deadband++;
          if (why.includes("修剪")) s.trim++;
          if (why.includes("可用蜂不足")) s.assign++;
        } else run = 0;
      } else run = 0;
    }
    A.up1[n] = u; A.short[n] = s;
  }
  // 3.2-8: need > 0 and granted = 0, longest run per category; seat conservation; several emergencies at once
  for (const n of all) {
    let r = 0, m = 0, hrs = 0;
    for (const c of calls) { if (c.real.need[n] > 0 && c.real.granted[n] === 0) { r++; hrs++; m = Math.max(m, r); } else r = 0; }
    A.zeroRun[n] = { max: m, hours: hrs };
  }
  calls.forEach((c, i) => {
    const sd = all.reduce((a, n) => a + c.real.desired[n], 0), sg = all.reduce((a, n) => a + c.real.granted[n], 0);
    if (sd > c.real.planBudget) A.seat.overPlan++;
    if (sg > c.real.assignBudget) { A.seat.overAssign++; if (!all.some((n) => c.real.limits[n].includes("fairness"))) A.seat.overAssignNoFair++; }
    const em = all.filter((n) => c.real.emergency[n]);
    if (em.length >= 2) { A.multiEm++; if (A.multiEmHours.length < 200) A.multiEmHours.push([i, em, Object.fromEntries(em.map((n) => [n, [c.real.need[n], c.real.alloc[n], c.real.desired[n], c.real.granted[n]]]))]); }
  });
  // 3.2-7: actual job changes and cross-job switches (rows), whole run and the window [e, e + 6)
  const tot = (a, b) => rows.slice(a, b).reduce((x, r) => ({ changes: x.changes + (r.changes ?? 0), switches: x.switches + (r.switches ?? 0) }), { changes: 0, switches: 0 });
  A.jobs.whole = tot(0, rows.length);
  if (eventHour !== null) A.jobs.window = tot(eventHour, eventHour + 6);
  A.jobs.perDayMax = (() => { let m = 0; for (let d = 0; d * 24 < rows.length; d++) m = Math.max(m, tot(d * 24, d * 24 + 24).switches); return m; })();
  return A;
}
function classify(c, n) {
  const need = c.real.need[n], g = c.real.granted[n];
  if (g >= need) return [];
  const out = [];
  if (c.real.reserve > 0) out.push("預備池");
  const al = c.real.alloc[n];
  if (al < need) out.push(c.real.limits[n].split(",").includes("overload") && al <= 1 && need > 1 ? "輪流席" : "預算");
  const s = c.st[n];
  if (s && c.prevDesired[n] !== null) {
    if (s.d !== null && s.d < al) out.push("死區");
    if (s.h !== null && s.d !== null && s.h < s.d) out.push("保持");
    if (s.w !== null && s.h !== null && s.w < s.h) out.push("減速");
    const afterH = s.w ?? s.h ?? s.d ?? al;
    if (c.trimmed[n] < afterH) out.push("修剪");
  } else if (c.trimmed[n] < al) out.push("修剪");
  if (g < c.trimmed[n]) out.push("可用蜂不足");
  if (!out.length) out.push("其他");
  return out;
}
