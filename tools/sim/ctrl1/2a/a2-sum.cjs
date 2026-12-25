"use strict";
// GAME-039-CTRL-1 step 2a summary (ctrl1-design 5.4 / 5.5): sums of the a2-run.cjs outputs, no new definitions.
//   node a2-sum.cjs > out/summary-runs.json
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad", H = SP + "/c2a", OUT = H + "/out";
const STEP1 = SP + "/ctrl1/out", MATRIX = SP + "/b1b/matrix/b4/runs";
const list = JSON.parse(fs.readFileSync(H + "/run-list.json", "utf8"));
const cats = ["forage", "indoor", "nurse"], cats4 = ["forage", "indoor", "nurse", "build"];
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const keyOf = ([set, , kind, id, workers, noise]) => [set, kind, id, workers ?? "", noise].join("|");
const fileOf = ([set, side, kind, id, workers, noise]) => path.join(OUT, set, side, [kind, id, workers ?? ""].join("-"), noise + ".json");
const runs = {};
const missing = [];
for (const e of list) {
  const f = fileOf(e);
  if (!fs.existsSync(f)) { missing.push(e.join(" ")); continue; }
  (runs[keyOf(e)] ??= { set: e[0], kind: e[2], id: e[3], workers: e[4], noise: e[5] })[e[1]] = read(f);
}
const pairs = Object.values(runs).filter((p) => p.a && p.pre);
// runs that keep no hourly rows (no agg): counted, and judged on the complete-output comparison only (item 5)
const rowsPairs = pairs.filter((p) => p.a.agg && p.pre.agg);
const out = { runs: list.length, missing: missing.length, missingList: missing.slice(0, 50), pairs: pairs.length, pairsWithRows: rowsPairs.length,
  noRows: Object.entries(pairs.filter((p) => !(p.a.agg && p.pre.agg)).reduce((m, p) => (m[p.set + " " + p.kind] = (m[p.set + " " + p.kind] ?? 0) + 1, m), {})) };

// ---- consistency (5.3) -------------------------------------------------------------------------------------------
const cons = { instrBad: 0, instrBadRuns: [], callsMatchRows: 0, matrixSame: 0, matrixDiff: [], matrixMissing: 0, step1Same: 0, step1Diff: [],
  step1Checked: 0, legacySame: 0, legacyDiff: [] };
const hashFile = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
for (const p of pairs) for (const side of ["a", "pre"]) {
  const r = p[side];
  if (r.instrBad) { cons.instrBad += r.instrBad; cons.instrBadRuns.push([side, p.set, p.kind, p.id, p.noise].join(" ")); }
  if (r.callsMatchRows === false) cons.callsMatchRows++;
}
for (const p of pairs.filter((p) => p.set === "G")) {
  const name = [p.kind, p.id, p.workers ?? ""].join("-") + ".json";
  const fp = path.join(OUT, "G", "pre", "runs", name), fa = path.join(OUT, "G", "a", "runs", name), fm = path.join(MATRIX, name);
  if (!fs.existsSync(fm)) cons.matrixMissing++;
  else if (hashFile(fp) === hashFile(fm)) cons.matrixSame++; else cons.matrixDiff.push(name);
  if (p.kind === "legacy") { if (hashFile(fp) === hashFile(fa)) cons.legacySame++; else cons.legacyDiff.push(name); }
}
// step 1: L (baseline), N (other emergency starts), M (nurse-emergency S99 + the supplementary 20), K (fixed k), S (S7 k = 11)
const step1Of = (p) => {
  const nm = p.noise === "none" ? "none" : p.noise;
  if (p.set === "G" && p.kind === "baseline") return path.join(STEP1, "L", "b4", "baseline-" + p.id, "none.json");
  if (p.set === "G" && /emergency$/.test(p.kind)) return path.join(STEP1, p.kind === "nurse-emergency" && p.id === "S99" ? "M" : "N", "b4", p.kind + "-" + p.id, "none.json");
  if (p.set === "NS" && p.kind === "nurse-emergency" && p.id === "S99") return path.join(STEP1, "M", "b4", "nurse-emergency-S99", nm + ".json");
  if (p.set === "KF") return path.join(STEP1, "K", "b4", "overload-" + p.id, nm + ".json");
  if (p.set === "SF") return path.join(STEP1, "S", "b4", "overload-S7", nm + ".json");
  return null;
};
for (const p of pairs) {
  const f = step1Of(p);
  if (!f || !fs.existsSync(f)) continue;
  cons.step1Checked++;
  const s1 = read(f);
  if (s1.trajDigest === p.pre.trajDigest) cons.step1Same++; else cons.step1Diff.push([p.set, p.kind, p.id, p.noise, s1.trajDigest, p.pre.trajDigest].join(" "));
}
out.consistency = cons;

// ---- item 5: non-emergency calls identical, clause attribution, layers ------------------------------------------------
const it5 = { calls: 0, diff: 0, diffNoEmergency: 0, diffNoClause: 0, auxCalls: 0, auxDiff: 0, auxDiffNoEmergency: 0, auxClause: 0,
  runsWithDiff: { a: 0, pre: 0 }, diffHours: { a: 0, pre: 0 }, layerHours: { l1: 0, l2: 0, l3: 0, otherOnly: 0 }, l2Runs: [], l3Runs: [], otherOnlyRuns: [] };
for (const p of pairs) for (const side of ["a", "pre"]) {
  const r = p[side];
  it5.calls += r.shared.calls; it5.diff += r.shared.diff; it5.diffNoEmergency += r.shared.diffNoEmergency; it5.diffNoClause += r.shared.diffNoClause;
  it5.auxCalls += r.aux.calls; it5.auxDiff += r.aux.diff; it5.auxDiffNoEmergency += r.aux.diffNoEmergency; it5.auxClause += r.aux.clause;
  if (r.diffHours) { it5.runsWithDiff[side]++; it5.diffHours[side] += r.diffHours; }
  if (side !== "a") continue;
  for (const d of r.diffDetail ?? []) {
    const L = d.layers;
    if (L.l1.length) it5.layerHours.l1++;
    if (L.l2.length) { it5.layerHours.l2++; it5.l2Runs.push([p.set, p.kind, p.id, p.noise, d.h, L.l2.join("+")].join(" ")); }
    if (L.l3) { it5.layerHours.l3++; it5.l3Runs.push([p.set, p.kind, p.id, p.noise, d.h].join(" ")); }
    if (L.otherOnly) { it5.layerHours.otherOnly++; it5.otherOnlyRuns.push([p.set, p.kind, p.id, p.noise, d.h].join(" ")); }
  }
}
it5.l2Runs = it5.l2Runs.slice(0, 200); it5.l3Runs = it5.l3Runs.slice(0, 200); it5.otherOnlyRuns = it5.otherOnlyRuns.slice(0, 200);
out.item5 = it5;

// ---- items 1 / 2: emergency status ---------------------------------------------------------------------------------
const emer = {};
for (const p of pairs.filter((p) => /emergency$/.test(p.kind) && (p.set === "G" || p.set === "NS"))) {
  const k = p.kind + " " + p.id;
  const e = emer[k] ??= { runs: 0, a: { pass: 0, fail: 0, untested: 0 }, pre: { pass: 0, fail: 0, untested: 0 }, newFail: [], fixed: [], aTraj: new Set(), preTraj: new Set(), effective: 0, eventHours: new Set() };
  e.runs++; e.a[p.a.status]++; e.pre[p.pre.status]++;
  if (p.pre.status === "pass" && p.a.status !== "pass") e.newFail.push(p.noise);
  if (p.pre.status !== "pass" && p.a.status === "pass") e.fixed.push(p.noise);
  e.aTraj.add(p.a.trajDigest); e.preTraj.add(p.pre.trajDigest); e.eventHours.add(p.a.eventHour);
}
for (const [k, e] of Object.entries(emer)) {
  // effective noise (TECH-041): the hour digests before the event hour differ from the no-noise run (same side)
  const base = pairs.find((p) => p.set === "G" && p.kind + " " + p.id === k);
  const ns = pairs.filter((p) => p.set === "NS" && p.kind + " " + p.id === k);
  e.effective = base ? ns.filter((p) => { const h = p.a.eventHour ?? 0; return JSON.stringify(p.a.hourDigest.slice(0, h)) !== JSON.stringify(base.a.hourDigest.slice(0, h)); }).length : null;
  e.aTraj = e.aTraj.size; e.preTraj = e.preTraj.size; e.eventHours = [...e.eventHours];
}
out.emergency = emer;

// ---- items 3 / 4 / 8 / 10: per run aggregates ----------------------------------------------------------------------
const it3 = { a: {}, pre: {} };
for (const side of ["a", "pre"]) for (const c of cats) it3[side][c] = { hours: 0, blocked: 0, shortHours: 0, released: 0, deadRelease: 0, trimCut: 0, assignCut: 0, workingCut: 0, blockedRuns: [] };
const it4 = { a: { deadband: 0, trim: 0, assign: 0 }, pre: { deadband: 0, trim: 0, assign: 0 }, aDeadbandRuns: [], worse: [], better: [] };
const it8 = { zeroWorse: [], zeroMax: { a: 0, pre: 0 }, overPlan: { a: 0, pre: 0 }, overAssign: { a: 0, pre: 0 }, overAssignNoFair: { a: 0, pre: 0 },
  overAssignRuns: [], multiEm: { a: 0, pre: 0 }, multiEmRuns: [], starved: { a: 0, pre: 0 }, extinct: { a: 0, pre: 0 }, starvedRuns: [] };
const it7 = { more: [], wholeSum: { a: { changes: 0, switches: 0 }, pre: { changes: 0, switches: 0 } }, windowSum: { a: { changes: 0, switches: 0 }, pre: { changes: 0, switches: 0 } },
  perDayMaxWorse: [], runsSame: 0 };
for (const p of rowsPairs) {
  const tag = [p.set, p.kind, p.id, p.workers ?? "", p.noise].join(" ");
  for (const side of ["a", "pre"]) {
    const g = p[side].agg;
    for (const c of cats) {
      const u = g.up1[c], t = it3[side][c];
      t.hours += u.hours; t.blocked += u.blocked; t.shortHours += u.shortHours; t.released += u.released;
      for (const [h, before, alloc, dead, trimmed, granted, nextWorking] of u.list) {
        if (dead === alloc) t.deadRelease++;
        if (trimmed < dead) t.trimCut++;
        if (granted < trimmed) t.assignCut++;
        if (nextWorking !== null && nextWorking < granted) t.workingCut++;
      }
      if (u.blocked) t.blockedRuns.push(tag + " " + c + " " + u.blocked);
      const s = g.short[c];
      it4[side].deadband += s.deadband; it4[side].trim += s.trim; it4[side].assign += s.assign;
      if (side === "a" && s.deadband) it4.aDeadbandRuns.push(tag + " " + c + " " + s.deadband);
    }
    it8.overPlan[side] += g.seat.overPlan; it8.overAssign[side] += g.seat.overAssign; it8.overAssignNoFair[side] += g.seat.overAssignNoFair;
    it8.multiEm[side] += g.multiEm; it8.starved[side] += p[side].economy.starved; it8.extinct[side] += p[side].economy.extinct ? 1 : 0;
    for (const c of cats4) it8.zeroMax[side] = Math.max(it8.zeroMax[side], g.zeroRun[c].max);
    it7.wholeSum[side].changes += g.jobs.whole.changes; it7.wholeSum[side].switches += g.jobs.whole.switches;
    if (g.jobs.window) { it7.windowSum[side].changes += g.jobs.window.changes; it7.windowSum[side].switches += g.jobs.window.switches; }
  }
  const A = p.a.agg, B = p.pre.agg;
  for (const c of cats) {
    const a = A.short[c], b = B.short[c];
    const d = { trim: a.trim - b.trim, assign: a.assign - b.assign, maxRun: a.maxRun - b.maxRun, deadband: a.deadband - b.deadband };
    if (d.trim > 0 || d.assign > 0 || d.maxRun > 0) it4.worse.push({ run: tag, cat: c, a: { trim: a.trim, assign: a.assign, maxRun: a.maxRun, emHours: a.emHours, shortHours: a.shortHours },
      pre: { trim: b.trim, assign: b.assign, deadband: b.deadband, maxRun: b.maxRun, emHours: b.emHours, shortHours: b.shortHours } });
    else if (a.shortHours < b.shortHours) it4.better.push(tag + " " + c + " short " + b.shortHours + "→" + a.shortHours);
  }
  for (const c of cats4) if (A.zeroRun[c].max > B.zeroRun[c].max) it8.zeroWorse.push(tag + " " + c + " " + B.zeroRun[c].max + "→" + A.zeroRun[c].max);
  if (A.seat.overAssignNoFair || A.seat.overPlan) it8.overAssignRuns.push(tag + " plan " + A.seat.overPlan + " assignNoFair " + A.seat.overAssignNoFair);
  if (A.multiEm) it8.multiEmRuns.push({ run: tag, a: A.multiEm, pre: B.multiEm, aHours: (A.multiEmHours ?? []).slice(0, 5) });
  if (p.a.economy.starved || p.a.economy.extinct) it8.starvedRuns.push(tag + " a starved " + p.a.economy.starved + " extinct " + p.a.economy.extinct + " | pre " + p.pre.economy.starved + " " + p.pre.economy.extinct);
  const ja = A.jobs, jb = B.jobs;
  if (JSON.stringify(ja) === JSON.stringify(jb)) it7.runsSame++;
  else if (ja.whole.switches > jb.whole.switches || (ja.window && jb.window && ja.window.switches > jb.window.switches))
    it7.more.push({ run: tag, a: ja, pre: jb, diffHours: p.a.diffHours, firstDiffHour: p.a.firstDiff?.h ?? null });
  if (ja.perDayMax > jb.perDayMax) it7.perDayMaxWorse.push(tag + " " + jb.perDayMax + "→" + ja.perDayMax);
}
it4.worse = it4.worse.slice(0, 300);
out.item3 = it3; out.item4 = it4; out.item7 = { ...it7, moreCount: it7.more.length, more: it7.more.slice(0, 200) }; out.item8 = it8;

// ---- item 14: overload k ----------------------------------------------------------------------------------------
const it14 = {};
for (const p of pairs.filter((p) => ["KS", "KF", "SF"].includes(p.set))) {
  const k = p.set + " " + p.id;
  const e = it14[k] ??= { runs: 0, a: { pass: 0, fail: 0 }, pre: { pass: 0, fail: 0 }, newFail: [], fixed: [], over4: { a: 0, pre: 0 }, over4Worse: [], kDiff: [], triedDiff: 0, aux: { a: 0, pre: 0 }, auxClause: { a: 0, pre: 0 }, runsDiffer: 0, perRun: [] };
  e.runs++; e.a[p.a.status]++; e.pre[p.pre.status]++;
  if (p.pre.status === "pass" && p.a.status !== "pass") e.newFail.push(p.noise);
  if (p.pre.status !== "pass" && p.a.status === "pass") e.fixed.push(p.noise);
  const o4 = (r) => (r.over4Days ?? []).length;
  e.over4.a += o4(p.a); e.over4.pre += o4(p.pre);
  if (o4(p.a) > o4(p.pre)) e.over4Worse.push(p.noise + " " + o4(p.pre) + "→" + o4(p.a));
  if (p.a.k?.k !== p.pre.k?.k) e.kDiff.push(p.noise + " k " + p.pre.k?.k + "→" + p.a.k?.k);
  if (JSON.stringify(p.a.k?.tried) !== JSON.stringify(p.pre.k?.tried)) e.triedDiff++;
  e.aux.a += p.a.aux.diff; e.aux.pre += p.pre.aux.diff; e.auxClause.a += p.a.aux.clause; e.auxClause.pre += p.pre.aux.clause;
  if (p.a.trajDigest !== p.pre.trajDigest) e.runsDiffer++;
  e.perRun.push({ noise: p.noise, k: [p.pre.k?.k ?? p.pre.spec?.fixedK ?? null, p.a.k?.k ?? p.a.spec?.fixedK ?? null], status: [p.pre.status, p.a.status],
    over4: [p.pre.over4Days, p.a.over4Days], overloadWhole: [p.pre.overloadWhole, p.a.overloadWhole], diffHours: p.a.diffHours });
}
out.item14 = it14;

// ---- trajectories: how many runs the fix changed at all, per set/kind ------------------------------------------------
const changed = {};
for (const p of rowsPairs) { const k = p.set + " " + p.kind; const c = changed[k] ??= { runs: 0, trajDiffer: 0, finalDiffer: 0, clauseRuns: 0 }; c.runs++;
  if (p.a.trajDigest !== p.pre.trajDigest) c.trajDiffer++; if (p.a.finalDigest !== p.pre.finalDigest) c.finalDiffer++;
  if (p.a.diffHours || p.pre.diffHours || p.a.aux.clause || p.pre.aux.clause) c.clauseRuns++; }
out.changed = changed;
process.stdout.write(JSON.stringify(out, null, 1));
