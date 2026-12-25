"use strict";
// GAME-039-CTRL-1 補充審查 步驟 0（30 號第三節）：既有步驟 1 輸出的資料盤點。只讀 out/，不跑模擬。
//   node sup0-inventory.cjs <step1 out dir> <output json>
const fs = require("fs"), path = require("path");
const [OUT, DEST] = process.argv.slice(2);
const cats = ["forage", "indoor", "nurse"];
const trimCount = (q) => Object.entries(q.combos).filter(([k]) => k.includes("修剪")).reduce((a, [, v]) => a + v, 0);
const res = { sets: {}, runs: [], belowAllocInDetail: {}, fieldsPresent: null };
for (const set of ["K", "S", "M", "N", "L"]) for (const side of ["b4", "b3"]) {
  const dir = path.join(OUT, set, side);
  const s = { runs: 0, runsWithFlag: 0, flaggedHours: 0, flaggedInDetail: 0, detailHours: 0 };
  for (const it of fs.readdirSync(dir)) for (const f of fs.readdirSync(path.join(dir, it))) {
    if (f.includes(".spec.")) continue;
    const r = JSON.parse(fs.readFileSync(path.join(dir, it, f), "utf8"));
    s.runs++; s.detailHours += r.detail.length;
    const flagged = cats.reduce((a, c) => a + trimCount(r.agg.q1[c]), 0);
    const inDetail = [];
    for (const x of r.detail) for (const c of cats) {
      if (!x.real.emergency[c] || x.real.granted[c] >= x.real.need[c]) continue;
      const afterH = x.st[c]?.w ?? x.real.alloc[c];
      if (x.trimmed[c] < afterH) inDetail.push({ h: x.h, c, need: x.real.need[c], alloc: x.real.alloc[c], afterHyst: afterH, trimmed: x.trimmed[c], granted: x.real.granted[c] });
      if (x.trimmed[c] < x.real.alloc[c]) {
        const k = `${set} ${side} ${c} ${x.trimmed[c] < afterH ? "trim" : "deadband/hysteresis"}`;
        res.belowAllocInDetail[k] = (res.belowAllocInDetail[k] ?? 0) + 1;
      }
    }
    // contiguity of the detail windows around each flagged-in-detail hour
    const hs = new Set(r.detail.map((x) => x.h));
    for (const e of inDetail) { let a = 0, b = 0; while (hs.has(e.h - a - 1)) a++; while (hs.has(e.h + b + 1)) b++; e.contiguousBefore = a; e.contiguousAfter = b; }
    s.flaggedHours += flagged; s.flaggedInDetail += inDetail.length;
    if (flagged) { s.runsWithFlag++; res.runs.push({ set, side, item: it, noise: f.replace(".json", ""), flagged, inDetail, trajDigest: r.trajDigest, over4Days: r.over4Days ?? [] }); }
  }
  res.sets[set + "-" + side] = s;
}
const any = JSON.parse(fs.readFileSync(path.join(OUT, "S", "b4", "overload-S7", "none.json"), "utf8")).detail[0];
res.fieldsPresent = { detail: Object.keys(any), real: Object.keys(any.real), st: Object.keys(any.st.forage), note: "no pressure / trimOrder, no per-pass cuts, no allocate input (bees, demands, prev.categories direction/turnedAt), no assignment breakdown (incumbent/dwell/fairness counts), no flagged-hour index outside detail windows" };
fs.writeFileSync(DEST, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res.sets), JSON.stringify(res.belowAllocInDetail));
