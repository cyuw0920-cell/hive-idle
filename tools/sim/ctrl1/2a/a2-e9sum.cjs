"use strict";
// GAME-039-CTRL-1 step 2a E9 (31 號 3.4-A, ctrl1-design 5.5): paired Δ = a − pre per start and mapped noise, standard medians
// (mean of the two middle values of 20), the seven-start sums, E9-3 against B-1 (ba5a107) from B1-B2 e9sum.json (mapped, ba).
//   node a2-e9sum.cjs <e9sum.json> > out/e9-summary.json
const fs = require("fs"), path = require("path");
const H = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a";
const ref = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).mapped;
const starts = ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"];
const names = JSON.parse(fs.readFileSync("C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/b4/noise-list.json", "utf8")).map((n) => n[0]);
const read = (side, id, n) => JSON.parse(fs.readFileSync(path.join(H, "out/E9", side, id + "-" + n + ".json"), "utf8"));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length / 2; return s.length % 2 ? s[(s.length - 1) / 2] : +((s[m - 1] + s[m]) / 2).toFixed(3); };
const r1 = (x) => +x.toFixed(1);
const out = { perStart: {}, sum7: {}, controller: { calls: 0, diff: 0, diffNoEmergency: 0, emUpWithinDeadband: 0 }, consistency: { preVsB4: 0, preVsB4Diff: [] } };
for (const side of ["a", "pre"]) for (const id of starts) for (const n of ["none", ...names]) {
  const c = read(side, id, n).controller; for (const k of Object.keys(out.controller)) out.controller[k] += c[k];
}
for (const id of starts) {
  const v = (side) => names.map((n) => read(side, id, n).dueNoHoneyHours);
  const a = v("a"), pre = v("pre"), d = a.map((x, i) => r1(x - pre[i]));
  const aN = read("a", id, "none").dueNoHoneyHours, pN = read("pre", id, "none").dueNoHoneyHours;
  // pre must equal B1-B2's b4 values (src 9df5d5d = B-4 final)
  const b4 = ref.perStart[id].b4.values;
  pre.forEach((x, i) => { if (x === b4[i]) out.consistency.preVsB4++; else out.consistency.preVsB4Diff.push(id + " " + names[i] + " " + b4[i] + " " + x); });
  out.perStart[id] = { aNone: aN, preNone: pN, deltaNone: r1(aN - pN), aMedian: med(a), preMedian: med(pre), deltaMedian: med(d), deltaMax: Math.max(...d), deltaMin: Math.min(...d),
    positive: d.filter((x) => x > 0).length, zero: d.filter((x) => x === 0).length, over25: names.filter((n, i) => d[i] > 25).map((n, i) => n), deltas: d, a, pre,
    baNone: ref.perStart[id].ba.none, baMedian: med(ref.perStart[id].ba.values) };
}
const sums = (side) => names.map((n) => r1(starts.reduce((s, id) => s + read(side, id, n).dueNoHoneyHours, 0)));
const sa = sums("a"), sp = sums("pre"), sd = sa.map((x, i) => r1(x - sp[i])), sba = ref.sum7.ba.sums;
out.sum7 = { a: sa, pre: sp, delta: sd, deltaMedian: med(sd), positive: sd.filter((x) => x > 0).length, over25: names.filter((n, i) => sd[i] > 25),
  aMedian: med(sa), preMedian: med(sp), baMedian: med(sba), aNone: r1(starts.reduce((s, id) => s + read("a", id, "none").dueNoHoneyHours, 0)),
  preNone: r1(starts.reduce((s, id) => s + read("pre", id, "none").dueNoHoneyHours, 0)) };
const ps = out.perStart;
out.judge = {
  "E9-2a sum7 Δ median ≤ +1.0": [out.sum7.deltaMedian, out.sum7.deltaMedian <= 1.0],
  "E9-2b per start Δ median ≤ +2.0 (F1 ≤ +1.0)": [Object.fromEntries(starts.map((id) => [id, ps[id].deltaMedian])), starts.every((id) => ps[id].deltaMedian <= (id === "F1" ? 1.0 : 2.0))],
  "E9-2c single group Δ > +25 (disclose)": [Object.fromEntries([...starts.map((id) => [id, ps[id].over25]), ["sum7", out.sum7.over25]])],
  "E9-2 observation: sum7 Δ > 0 groups": out.sum7.positive,
  "E9-3 sum7 a median ÷ B-1 median ≤ ×0.81": [+(out.sum7.aMedian / out.sum7.baMedian).toFixed(4), out.sum7.aMedian / out.sum7.baMedian <= 0.81, "pre " + +(out.sum7.preMedian / out.sum7.baMedian).toFixed(4)],
  "E9-3 S42 a none ÷ B-1 none ≤ ×1.46": [+(ps.S42.aNone / ps.S42.baNone).toFixed(4), ps.S42.aNone / ps.S42.baNone <= 1.46, "pre " + +(ps.S42.preNone / ps.S42.baNone).toFixed(4)],
  "info S42 median ratio": [+(ps.S42.aMedian / ps.S42.baMedian).toFixed(4), "pre " + +(ps.S42.preMedian / ps.S42.baMedian).toFixed(4)],
  "E9-1 F2 30-day none = 0": [ps.F2.aNone, ps.F2.aNone === 0, "mapped a " + JSON.stringify(ps.F2.a)],
};
process.stdout.write(JSON.stringify(out, null, 1));
