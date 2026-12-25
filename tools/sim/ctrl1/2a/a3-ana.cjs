"use strict";
// GAME-039-CTRL-1 2a 窄範圍補驗彙整 (ctrl1-design 7.3–7.5): consistency vs 2a, (b) emergency shortfalls, (c) over-assignment legality,
// (a) cross-job switches, stop conditions. Reads c3/out (new) and out (2a). Writes c3/ana/*.
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const HERE = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a";
const list = JSON.parse(fs.readFileSync(HERE + "/c3/run-list.json", "utf8"));
const ANA = HERE + "/c3/ana"; fs.mkdirSync(ANA, { recursive: true });
const all = ["forage", "indoor", "nurse", "build"], cats = ["forage", "indoor", "nurse"];
const I = { need: 0, urg: 1, alloc: 2, dead: 3, hold: 4, slew: 5, trim: 6, des: 7, gr: 8, wk: 9, lim: 10, em: 11, prev: 12, cnt: 13 };
const tag = (s) => [s.set, s.kind, s.id, s.noise ? s.noise[0] : "none"].join(" ");
const J = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const runs = {};
for (const s of list) { const k = tag(s); runs[k] = runs[k] || { items: s.items }; runs[k][s.side] = s; }
// ---- consistency (7.3)
const cons = {}, eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const H = {};
for (const [k, r] of Object.entries(runs)) for (const side of ["a", "pre"]) {
  const s = r[side], n = J(s.out), o = J(s.orig);
  const f = ["trajDigest", "hourDigest", "finalDigest", "k", "diffHourList", "shared", "aux", "instrBad", "agg", "allFails", "status", "emergencyCheck", "over4Days", "reversal", "overloadWhole", "eventHour", "mainCalls", "callsMatchRows"];
  const bad = f.filter((x) => !eq(n[x], o[x]));
  let runOut = null;
  if (s.runOut) runOut = fs.readFileSync(s.runOut).equals(fs.readFileSync(s.origRunOut));
  cons[k + " " + side] = { bad, runOut, instrBad: n.instrBad, transCheck: n.transCheck, seconds: n.seconds };
  H[k + " " + side] = J0(s.hourlyOut);
}
function J0(f) { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()).hours; }
const consOk = Object.values(cons).every((c) => c.bad.length === 0 && c.runOut !== false && c.instrBad === 0);
// ---- helpers
const classify = (x, n) => { // the 2a classify on the hourly record
  const c = x.cat[n], need = c[I.need], g = c[I.gr];
  if (g >= need) return [];
  const out = [];
  if (x.reserve > 0) out.push("預備池");
  const al = c[I.alloc];
  if (al < need) out.push(c[I.lim].split(",").includes("overload") && al <= 1 && need > 1 ? "輪流席" : "預算");
  if (c[I.prev] !== null && c[I.dead] !== null) {
    if (c[I.dead] < al) out.push("死區");
    if (c[I.hold] !== null && c[I.hold] < c[I.dead]) out.push("保持");
    if (c[I.slew] !== null && c[I.hold] !== null && c[I.slew] < c[I.hold]) out.push("減速");
    const afterH = c[I.slew] ?? c[I.hold] ?? c[I.dead] ?? al;
    if (c[I.trim] < afterH) out.push("修剪");
  } else if (c[I.trim] !== null && c[I.trim] < al) out.push("修剪");
  if (c[I.trim] !== null && g < c[I.trim]) out.push("可用蜂不足");
  if (!out.length) out.push("其他");
  return out;
};
const row = (x, n, next) => { const c = x.cat[n]; return { h: x.h, day: Math.floor(x.h / 24), em: c[I.em], urg: c[I.urg], need: c[I.need], alloc: c[I.alloc], prevDesired: c[I.prev], afterDeadband: c[I.dead], afterHold: c[I.hold], afterSlew: c[I.slew],
  trimmed: c[I.trim], desired: c[I.des], granted: c[I.gr], workingAtCall: c[I.wk], workingNextHour: next ? next.cat[n][I.wk] : null, limits: c[I.lim], available: x.available, assignBudget: x.assignBudget, planBudget: x.planBudget, reserve: x.reserve,
  sumGranted: x.sumGranted, sumDesired: x.sumDesired, fair: x.fair, jobCount: x.jobCount, changes: x.changes, switches: x.switches, trans: x.trans, water: x.water, lowWater: x.lowWater, waterField: x.waterField, bees: x.bees, src: x.src, sameOutputBothControllers: x.same }; };
const shortHours = (h, n) => h.filter((x) => x.cat[n][I.em] && x.cat[n][I.gr] < x.cat[n][I.need]).map((x) => x.h);
// ---- (b) + stop 1 over all 17 runs
const b = {}, stop = { s1: [], s2: [], s3: [], s4: consOk ? [] : Object.entries(cons).filter(([k, c]) => c.bad.length || c.runOut === false || c.instrBad).map(([k, c]) => k + " " + c.bad.join(",")) };
const KNOWN = { "NS water-emergency S99 noise-t1n2": [240, 241] };
for (const k of Object.keys(runs)) {
  const A = H[k + " a"], P = H[k + " pre"];
  for (const n of cats) {
    const sa = shortHours(A, n), sp = shortHours(P, n);
    const oa = J(runs[k].a.orig).agg.short[n], op = J(runs[k].pre.orig).agg.short[n];
    if (sa.length !== oa.shortHours || sp.length !== op.shortHours) stop.s1.push(k + " " + n + " hourly short ≠ 2a agg (" + sa.length + "/" + oa.shortHours + ", " + sp.length + "/" + op.shortHours + ")");
    const newA = sa.filter((h) => !sp.includes(h));
    if (sa.length > 0 || sp.length > 0) (b[k] = b[k] || {})[n] = { aHours: sa, preHours: sp, aNotPreSameTime: newA,
      a: sa.map((h) => ({ ...row(A[h], n, A[h + 1]), why: classify(A[h], n), preSameHour: row(P[h], n, P[h + 1]), preWhy: classify(P[h], n) })),
      pre: sp.map((h) => ({ ...row(P[h], n, P[h + 1]), why: classify(P[h], n), aSameHour: row(A[h], n, A[h + 1]), aWhy: classify(A[h], n) })) };
  }
  for (const n of all) { const z = (h) => { let r = 0, m = 0; for (const x of h) { if (x.cat[n][I.need] > 0 && x.cat[n][I.gr] === 0) { r++; m = Math.max(m, r); } else r = 0; } return m; };
    const za = z(A), zp = z(P); if (za > zp) stop.s1.push(k + " zero-seat " + n + " " + zp + "→" + za); }
}
// s1 rule: a short hours (minus known, minus the 2a-known G overload S42 one) more than pre at the same time
for (const [k, v] of Object.entries(b)) for (const [n, x] of Object.entries(v)) {
  const known = KNOWN[k] ?? [];
  const extra = x.aNotPreSameTime.filter((h) => !known.includes(h));
  const preNotA = x.preHours.filter((h) => !x.aHours.includes(h));
  x.sameTime = { aOnly: x.aNotPreSameTime, preOnly: preNotA };
  if (extra.length > preNotA.length && !(k === "G overload S42 none" && n === "forage" && extra.length === 1)) stop.s1.push(k + " " + n + " a-only short " + extra.join(",") + " vs pre-only " + preNotA.join(","));
}
// t1n2 water window
const t1 = "NS water-emergency S99 noise-t1n2";
const water = []; for (let h = 228; h <= 300; h++) { const a = H[t1 + " a"][h], p = H[t1 + " pre"][h];
  water.push({ h, a: { water: a.water, low: a.lowWater, field: a.waterField, need: a.cat.forage[I.need], desired: a.cat.forage[I.des], granted: a.cat.forage[I.gr], working: a.cat.forage[I.wk], em: a.cat.forage[I.em], avail: a.available, ab: a.assignBudget, bees: a.bees, sumG: a.sumGranted, src: a.src.filter((s) => s.startsWith("forage.water")).join(" ") },
    pre: { water: p.water, low: p.lowWater, field: p.waterField, need: p.cat.forage[I.need], desired: p.cat.forage[I.des], granted: p.cat.forage[I.gr], working: p.cat.forage[I.wk], em: p.cat.forage[I.em], avail: p.available, ab: p.assignBudget, bees: p.bees, sumG: p.sumGranted, src: p.src.filter((s) => s.startsWith("forage.water")).join(" ") } }); }
// ---- (c)
const c = {};
for (const k of Object.keys(runs)) {
  if (!runs[k].items.includes("c")) continue;
  c[k] = {};
  for (const side of ["a", "pre"]) {
    const h = H[k + " " + side], over = [], illegal = [], noFairOver = [];
    for (const x of h) {
      if (x.sumGranted > x.assignBudget) {
        const ok = x.fair.length >= 1 && x.sumGranted - x.assignBudget <= x.fair.length && x.fair.every((n) => x.cat[n][I.gr] === 1 && x.cat[n][I.des] > 0) && x.sumGranted <= x.available;
        over.push({ h: x.h, excess: x.sumGranted - x.assignBudget, fair: x.fair, fairGranted: x.fair.map((n) => x.cat[n][I.gr]), fairDesired: x.fair.map((n) => x.cat[n][I.des]), sumGranted: x.sumGranted, assignBudget: x.assignBudget, available: x.available, reserve: x.reserve, legal: ok });
        if (!ok) illegal.push(x.h);
      }
      if (!x.fair.length && x.sumGranted > x.assignBudget) noFairOver.push(x.h);
    }
    const orig = J(runs[k][side].orig).agg.seat.overAssign;
    if (over.length !== orig) stop.s4.push(k + " " + side + " overAssign hourly " + over.length + " ≠ 2a " + orig);
    if (illegal.length || noFairOver.length) stop.s2.push(k + " " + side + " illegal " + illegal.join(",") + " noFair " + noFairOver.join(","));
    c[k][side] = { overHours: over.length, legal: over.filter((o) => o.legal).length, illegal: illegal.length, noFairOver: noFairOver.length, excessDist: over.reduce((m, o) => (m[o.excess] = (m[o.excess] ?? 0) + 1, m), {}), fairCount: over.reduce((m, o) => (m[o.fair.length] = (m[o.fair.length] ?? 0) + 1, m), {}), list: over };
  }
  const ha = new Set(c[k].a.list.map((o) => o.h)), hp = new Set(c[k].pre.list.map((o) => o.h));
  c[k].sameTime = { aOnly: [...ha].filter((h) => !hp.has(h)).length, preOnly: [...hp].filter((h) => !ha.has(h)).length, both: [...ha].filter((h) => hp.has(h)).length };
}
// ---- (a)
const a = {};
for (const k of Object.keys(runs)) {
  if (!runs[k].items.includes("a")) continue;
  const A = H[k + " a"], P = H[k + " pre"], oa = J(runs[k].a.orig), op = J(runs[k].pre.orig);
  const ea = oa.eventHour, ep = op.eventHour;
  const sw = (h, e) => h.slice(e, e + 6).filter((x) => x.switches > 0).map((x) => ({ h: x.h, rel: x.h - e, switches: x.switches, ts: x.ts, trans: x.trans,
    em: all.filter((n) => x.cat[n][I.em]), cat: Object.fromEntries(all.map((n) => [n, [x.cat[n][I.need], x.cat[n][I.prev], x.cat[n][I.des], x.cat[n][I.gr], x.cat[n][I.urg]]])), src: x.src }));
  const winA = sw(A, ea), winP = sw(P, ep);
  const same = []; for (let h = Math.min(ea, ep); h < Math.max(ea, ep) + 6; h++) if (A[h].switches !== P[h].switches) same.push({ h, a: A[h].switches, pre: P[h].switches, aTrans: A[h].trans, preTrans: P[h].trans });
  a[k] = { eventHour: { a: ea, pre: ep }, window: { a: A.slice(ea, ea + 6).reduce((s, x) => s + x.switches, 0), pre: P.slice(ep, ep + 6).reduce((s, x) => s + x.switches, 0) },
    ownWindow: { a: winA, pre: winP }, sameTimeSwitchDiff: same,
    around: { a: A.slice(Math.max(0, ea - 12), ea + 18).map((x) => row(x, "forage", A[x.h + 1])).map((r, i) => ({ h: r.h, trans: r.trans, sw: r.switches, ch: r.changes, em: all.filter((n) => A[r.h].cat[n][I.em]), des: Object.fromEntries(all.map((n) => [n, A[r.h].cat[n][I.des]])), gr: Object.fromEntries(all.map((n) => [n, A[r.h].cat[n][I.gr]])) })),
      pre: P.slice(Math.max(0, ep - 12), ep + 18).map((x) => ({ h: x.h, trans: x.trans, sw: x.switches, ch: x.changes, em: all.filter((n) => x.cat[n][I.em]), des: Object.fromEntries(all.map((n) => [n, x.cat[n][I.des]])), gr: Object.fromEntries(all.map((n) => [n, x.cat[n][I.gr]])) })) } };
}
// stop 3 on all 17 runs, both sides: alternating direction switches of one pair, ≥ 3 hours within 24 h
function alt(h) {
  const ev = {}; for (const x of h) for (const [t, n] of Object.entries(x.trans)) { const [f, to] = t.split(">"); if (f === "res" || to === "res") continue; const key = [f, to].sort().join("|"); (ev[key] = ev[key] || []).push([x.h, f < to ? 1 : -1]); }
  const hits = [];
  for (const [key, l] of Object.entries(ev)) for (let i = 0; i < l.length; i++) { let seq = [l[i]]; for (let j = i + 1; j < l.length && l[j][0] - l[i][0] < 24; j++) if (l[j][1] !== seq[seq.length - 1][1]) seq.push(l[j]);
    if (seq.length >= 3) { hits.push({ pair: key, hours: seq.map((s) => s[0]) }); i = l.findIndex((e) => e[0] > seq[seq.length - 1][0]) - 1; if (i < -1) break; } }
  return hits;
}
const s3 = {};
for (const k of Object.keys(runs)) { const ha = alt(H[k + " a"]), hp = alt(H[k + " pre"]);
  const aOnly = ha.filter((x) => !hp.some((y) => y.pair === x.pair && Math.abs(y.hours[0] - x.hours[0]) < 24));
  s3[k] = { a: ha.length, pre: hp.length, aOnly };
  if (aOnly.length) stop.s3.push(k + " " + aOnly.map((x) => x.pair + "@" + x.hours.join("/")).join("; ")); }
const out = { consOk, cons, stop, b, water, c, a, s3 };
fs.writeFileSync(ANA + "/ana.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify({ consOk, cons: Object.fromEntries(Object.entries(cons).map(([k, v]) => [k, [v.bad.join(",") || "ok", v.runOut, v.instrBad, JSON.stringify(v.transCheck)]])), stop,
  bKeys: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, x]) => [n, { a: x.aHours.length, pre: x.preHours.length, sameTime: x.sameTime }]))])),
  c: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { a: [v.a.overHours, v.a.legal, v.a.illegal, v.a.noFairOver], pre: [v.pre.overHours, v.pre.legal, v.pre.illegal, v.pre.noFairOver], same: v.sameTime }])),
  s3: Object.fromEntries(Object.entries(s3).map(([k, v]) => [k, [v.a, v.pre, v.aOnly.length]])) }, null, 1));
