"use strict";
// GAME-039-CTRL-1 補充審查: tabulation of sup-batch outputs (no new definitions; ctrl1-design 3.4).
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "out");
const cats = ["forage", "indoor", "nurse"], VN = ["O", "A", "T1", "AT1", "T2"], modes = ["one", "chain"];
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith(".json") && !f.includes(".spec.")) files.push(p); } })(OUT);
const runs = files.map((p) => ({ p, rel: path.relative(OUT, p).replace(/\\/g, "/"), r: JSON.parse(fs.readFileSync(p, "utf8")) }));
const groupOf = (rel) => { const [R, set, side] = rel.split("/"); return R + " " + set + " " + side; };
const S = { consistency: {}, groups: {}, flagged: [], newAnomalies: {}, s7: [], independence: {} };
for (const { rel, r } of runs) {
  const g = groupOf(rel);
  const c = (S.consistency[g] ??= { runs: 0, trajMatch: 0, oSame: 0, mismatch: [] });
  c.runs++; if (r.trajMatch) c.trajMatch++; else c.mismatch.push(rel); if (r.oSame) c.oSame++;
  if (!r.trajMatch || !r.oSame) continue; // excluded from comparisons (3.3)
  const G = (S.groups[g] ??= { runs: 0, realFlagHours: 0, v: {} });
  G.runs++; G.realFlagHours += r.realFlagHours.length;
  for (const v of VN) for (const m of modes) {
    const a = r.agg[v + ":" + m], t = (G.v[v + ":" + m] ??= { flagHours: {}, newFlagHours: {}, forcedBreakSeats: 0, forcedBreakBy: {}, diffHours: 0, assignDiffSum: 0, maxRun: {}, runsOver4: {}, runsWithNew: {} });
    for (const [k, x] of Object.entries(a.flagHours)) t.flagHours[k] = (t.flagHours[k] ?? 0) + x;
    for (const [k, x] of Object.entries(a.newFlagHours)) { t.newFlagHours[k] = (t.newFlagHours[k] ?? 0) + x; if (x) t.runsWithNew[k] = (t.runsWithNew[k] ?? 0) + 1; }
    t.forcedBreakSeats += a.forcedBreakSeats; for (const [k, x] of Object.entries(a.forcedBreakBy)) t.forcedBreakBy[k] = (t.forcedBreakBy[k] ?? 0) + x;
    t.diffHours += a.diffHours; t.assignDiffSum += a.assignDiffSum;
    for (const n of cats) {
      const mr = (t.maxRun[n] ??= { plan0: 0, assign0: 0 }); mr.plan0 = Math.max(mr.plan0, a.maxRun[n].plan0); mr.assign0 = Math.max(mr.assign0, a.maxRun[n].assign0);
      if (a.daysOver4[n].length) t.runsOver4[n] = (t.runsOver4[n] ?? 0) + 1;
    }
  }
  // flagged hours (real original controller) with the four layers per variant (one-step) and the chain result
  for (const d of r.detail ?? []) {
    if (d.realFlag) {
      const L = d.layers, em = cats.filter((n) => L["O:one"].L1.emergency[n]);
      const row = { run: rel, h: d.h, emergency: em, emergencyCount: L["O:one"].L1.emergencyCount, sumAlloc: L["O:one"].L1.sumAlloc, planBudget: L["O:one"].L1.planBudget,
        ring: L["O:one"].L1.afterRing, alloc: L["O:one"].L1.alloc, need: L["O:one"].L1.need, assignBudget: L["O:one"].L4.assignBudget, available: L["O:one"].L4.available };
      for (const v of VN) for (const m of modes) {
        const x = L[v + ":" + m];
        row[v + ":" + m] = { afterHyst: x.L2.afterHyst, legal: x.L2.legal, legalSource: x.L2.legalSource, cuts: x.L3.cuts, overAfter: x.L3.overAfter, trimmed: x.L3.trimmed, granted: x.L4.granted,
          incumbents: x.L4.incumbents, afterPass2: x.L4.afterPass2, held: x.L4.held, stop: x.L4.stop };
      }
      S.flagged.push(row);
    } else {
      for (const w of d.why) { const k = groupOf(rel) + " " + w; S.newAnomalies[k] = (S.newAnomalies[k] ?? 0) + 1; }
    }
  }
  if (rel.includes("overload-S7")) {
    const s7 = { run: rel };
    for (const v of VN) for (const m of modes) s7[v + ":" + m] = { nurse: r.agg[v + ":" + m].s7Days.nurse, over4: r.agg[v + ":" + m].daysOver4 };
    S.s7.push(s7);
  }
  const ind = (S.independence[g] ??= { A: 0, T1: 0, AT1: 0, T2: 0, Achain: 0, T1chain: 0, AT1chain: 0 });
  ind.A += r.agg["A:one"].diffHours; ind.T1 += r.agg["T1:one"].diffHours; ind.AT1 += r.agg["AT1:one"].diffHours; ind.T2 += r.agg["T2:one"].diffHours;
  ind.Achain += r.agg["A:chain"].diffHours; ind.T1chain += r.agg["T1:chain"].diffHours; ind.AT1chain += r.agg["AT1:chain"].diffHours;
}
fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(S, null, 1));
console.log("summary", runs.length, "runs");
