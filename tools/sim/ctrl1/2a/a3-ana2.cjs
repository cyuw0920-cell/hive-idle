"use strict";
// 7.5-3 第三要件：方向交替跨職的每一小時，是否由目標變化（需求、emergency）說明。
// 說明 = 該小時 X>Y 的移動與目標變化同向：desired[Y] > 前一小時 desired[Y]，或 desired[X] < 前一小時 desired[X]，或 X／Y 的 emergency 狀態在該小時改變。
const fs = require("fs"), zlib = require("zlib");
const HERE = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a";
const list = JSON.parse(fs.readFileSync(HERE + "/c3/run-list.json", "utf8"));
const I = { des: 7, prev: 12, em: 11 };
const tag = (s) => [s.set, s.kind, s.id, s.noise ? s.noise[0] : "none", s.side].join(" ");
function alt(h) {
  const ev = {}; for (const x of h) for (const [t, n] of Object.entries(x.trans)) { const [f, to] = t.split(">"); if (f === "res" || to === "res") continue; const key = [f, to].sort().join("|"); (ev[key] = ev[key] || []).push([x.h, f < to ? 1 : -1, f, to]); }
  const hits = [];
  for (const [key, l] of Object.entries(ev)) for (let i = 0; i < l.length; i++) { let seq = [l[i]]; for (let j = i + 1; j < l.length && l[j][0] - l[i][0] < 24; j++) if (l[j][1] !== seq[seq.length - 1][1]) seq.push(l[j]);
    if (seq.length >= 3) { hits.push({ pair: key, ev: seq }); i = l.findIndex((e) => e[0] > seq[seq.length - 1][0]) - 1; if (i < -1) break; } }
  return hits;
}
const out = {}; let tot = { hits: 0, hours: 0, unexplainedHours: 0 };
for (const s of list) {
  const H = JSON.parse(zlib.gunzipSync(fs.readFileSync(s.hourlyOut)).toString()).hours;
  const hits = alt(H); let un = [];
  const chk = ([h, , f, to]) => { const x = H[h], p = H[h - 1];
    const up = x.cat[to][I.des] > x.cat[to][I.prev], down = x.cat[f][I.des] < x.cat[f][I.prev];
    const emc = p && (x.cat[to][I.em] !== p.cat[to][I.em] || x.cat[f][I.em] !== p.cat[f][I.em]);
    return up || down || emc; };
  let hours = 0; for (const hit of hits) for (const e of hit.ev) { hours++; if (!chk(e)) un.push({ pair: hit.pair, h: e[0], move: e[2] + ">" + e[3], desFrom: [H[e[0]].cat[e[2]][I.prev], H[e[0]].cat[e[2]][I.des]], desTo: [H[e[0]].cat[e[3]][I.prev], H[e[0]].cat[e[3]][I.des]] }); }
  out[tag(s)] = { hits: hits.length, hours, unexplained: un.length, unexplainedList: un.slice(0, 50) };
  tot.hits += hits.length; tot.hours += hours; tot.unexplainedHours += un.length;
}
fs.writeFileSync(HERE + "/c3/ana/s3-explain.json", JSON.stringify({ tot, out }, null, 1));
console.log(JSON.stringify(tot)); for (const [k, v] of Object.entries(out)) console.log(k, v.hits, v.hours, v.unexplained, JSON.stringify(v.unexplainedList.slice(0, 3)));
