"use strict";
// 7.5-3 逐件判定：事件（同一對工種 24 小時內方向交替 ≥ 3 小時）× 第三要件（含未說明小時）× pre 對應窗（同對工種、起點相差 < 24 小時）
const fs = require("fs"), zlib = require("zlib");
const HERE = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a";
const list = JSON.parse(fs.readFileSync(HERE + "/c3/run-list.json", "utf8"));
const I = { des: 7, gr: 8, prev: 12, em: 11 };
function alt(h) {
  const ev = {}; for (const x of h) for (const [t] of Object.entries(x.trans)) { const [f, to] = t.split(">"); if (f === "res" || to === "res") continue; const key = [f, to].sort().join("|"); (ev[key] = ev[key] || []).push([x.h, f < to ? 1 : -1, f, to]); }
  const hits = [];
  for (const [key, l] of Object.entries(ev)) for (let i = 0; i < l.length; i++) { let seq = [l[i]]; for (let j = i + 1; j < l.length && l[j][0] - l[i][0] < 24; j++) if (l[j][1] !== seq[seq.length - 1][1]) seq.push(l[j]);
    if (seq.length >= 3) { hits.push({ pair: key, ev: seq }); i = l.findIndex((e) => e[0] > seq[seq.length - 1][0]) - 1; if (i < -1) break; } }
  return hits;
}
const by = {};
for (const s of list) { const k = [s.set, s.kind, s.id, s.noise ? s.noise[0] : "none"].join(" "); by[k] = by[k] || {}; by[k][s.side] = JSON.parse(zlib.gunzipSync(fs.readFileSync(s.hourlyOut)).toString()).hours; }
const res = {}; const T = { a: { hits: 0, withUnexplained: 0 }, pre: { hits: 0, withUnexplained: 0 }, aTrigger: 0, preMirror: 0 };
for (const [k, v] of Object.entries(by)) {
  const ex = (H, [h, , f, to]) => { const x = H[h], p = H[h - 1];
    return x.cat[to][I.des] > x.cat[to][I.prev] || x.cat[f][I.des] < x.cat[f][I.prev] || (p && (x.cat[to][I.em] !== p.cat[to][I.em] || x.cat[f][I.em] !== p.cat[f][I.em])); };
  const side = (H) => alt(H).map((x) => ({ ...x, un: x.ev.filter((e) => !ex(H, e)).map((e) => e[0]) }));
  const A = side(v.a), P = side(v.pre);
  const near = (x, L) => L.some((y) => y.pair === x.pair && Math.abs(y.ev[0][0] - x.ev[0][0]) < 24);
  const aTrig = A.filter((x) => x.un.length && !near(x, P)), pMir = P.filter((x) => x.un.length && !near(x, A));
  res[k] = { a: { hits: A.length, withUnexplained: A.filter((x) => x.un.length).length, trigger: aTrig.length, list: aTrig.map((x) => x.pair + "@" + x.ev.map((e) => e[0] + (x.un.includes(e[0]) ? "*" : "")).join("/")) },
    pre: { hits: P.length, withUnexplained: P.filter((x) => x.un.length).length, mirror: pMir.length } };
  T.a.hits += A.length; T.a.withUnexplained += res[k].a.withUnexplained; T.pre.hits += P.length; T.pre.withUnexplained += res[k].pre.withUnexplained; T.aTrigger += aTrig.length; T.preMirror += pMir.length;
}
fs.writeFileSync(HERE + "/c3/ana/s3-events.json", JSON.stringify({ T, res }, null, 1));
console.log(JSON.stringify(T)); for (const [k, v] of Object.entries(res)) console.log(k, JSON.stringify({ a: [v.a.hits, v.a.withUnexplained, v.a.trigger], pre: [v.pre.hits, v.pre.withUnexplained, v.pre.mirror] }), v.a.list.slice(0, 4).join(" "));
