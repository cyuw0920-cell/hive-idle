"use strict";
// GAME-039-B-4 B1-B evidence (b4-design 9.9) on the branch's src/ (R025 = the defaults; no hooks, no SIM_SATIETY):
//   node ev.cjs f1                       E9/E15(2): F1 72 h after the switch, hourly (honey, min satiety, satiety-0 bees, starved)
//   node ev.cjs stress <id> <P1..P5|none> E15(3)(4): inject at hour 744 (after the 30-day grace), then 30 days, hourly
//   node ev.cjs ledger <id> <rate>       E1: 30 days from the switch under tools/sim/ledger.js, consumer rate 0, 1/4, 1, 2
//   node ev.cjs ledgerstress <id> <P>    E1 with deaths possible: hour 744, inject, then 10 days under the ledger
// Injections are B0c's (evidence3.cjs), with P2 = every bee at seekBelow (B0c: colony.seekAt, = seekBelow without jitter).
// Starvation is counted from the bee list: a bee gone at a tick with zeroSince set and below its lifespan (old age first).
const root = process.env.EV_ROOT; // GAME-039-CTRL-1 2a: B1-B ev.cjs with the checkout as EV_ROOT (the only change)
const N = require(root + "/tools/sim/natural.js");
const lib = require(root + "/tools/sim/lib.js");
const colony = require(root + "/src/colony.js");
const storage = require(root + "/src/hive-storage.js");
const ledger = require(root + "/tools/sim/ledger.js");
const sat = require(root + "/src/colony-params.js").defaults.satiety;
const [mode, a1, a2] = process.argv.slice(2);
const hour = 50, day = 1200, injectHour = 744;
const out = (x) => console.log(JSON.stringify(x));
function honeyDownTo(state, keep) {
  let cut = Math.max(0, storage.summary(state).honey - keep);
  const removed = cut;
  const order = state.stores.map((room, index) => ({ index, honey: room?.honey ?? 0 })).filter((x) => x.honey > 0).sort((a, b) => b.honey - a.honey || a.index - b.index);
  while (cut > 0) {
    let progress = false;
    for (const item of order) { if (cut <= 0) break; const room = state.stores[item.index]; if (room.honey <= 0) continue; room.honey--; cut--; progress = true; }
    if (!progress) break;
  }
  state.stores.forEach((room, index) => { if (room && !room.honey && !room.fresh.length) state.stores[index] = null; });
  return removed - cut;
}
const inject = {
  P1: (s) => ({ honeyRemoved: honeyDownTo(s, 20) }),
  P2: (s) => { for (const bee of s.bees) bee.satiety = sat.seekBelow; return { bees: s.bees.length }; },
  P3: (s) => { let honey = 0, fresh = 0; s.stores.forEach((room, i) => { if (!room) return; honey += room.honey; fresh += storage.amount(room) - room.honey; s.stores[i] = null; }); return { honeyRemoved: honey, freshRemoved: fresh }; },
  P4: (s) => ({ ...inject.P1(s), ...inject.P2(s) }),
  P5: (s) => { const r = inject.P3(s); for (const bee of s.bees) { bee.satiety = 0; delete bee.zeroSince; } return { ...r, bees: s.bees.length }; },
  none: () => ({}),
};
function counter() { // starvation deaths and meals of src/, tick by tick
  let last = [];
  const c = { starved: 0, starvedCargo: 0, meals: 0 };
  c.step = (s) => {
    const alive = new Set(s.bees.map((b) => b.id));
    for (const b of last) if (!alive.has(b.id) && b.zeroSince !== undefined && s.tick - b.bornAt < b.lifespanTicks) { c.starved++; c.starvedCargo += b.cargo || 0; }
    for (const b of s.bees) if (b.phase === "eat" && b.eat?.started === s.tick) c.meals++;
    last = s.bees.slice();
  };
  return c;
}
if (mode === "f1") {
  const hourly = [], c = counter();
  const r = N.run(lib.start("F1"), { hours: 72, onTick: (s) => {
    c.step(s);
    if (s.tick % hour) return;
    let mn = Infinity, eating = 0, zero = 0; for (const b of s.bees) { mn = Math.min(mn, b.satiety ?? 100); if (b.phase === "eat") eating++; if (b.satiety === 0) zero++; }
    hourly.push({ h: hourly.length + 1, bees: s.bees.length, honey: storage.summary(s).honey, minSat: mn, zero, eating, meals: c.meals, starved: c.starved });
  } });
  out({ daily: r.daily, starve: r.economy.starve, satiety: r.economy.satiety, minSat: Math.min(...hourly.map((x) => x.minSat)), zeroMax: Math.max(...hourly.map((x) => x.zero)), starved: c.starved, meals: c.meals, hourly });
} else if (mode === "stress") {
  const [id, kind] = [a1, a2];
  const a = N.gradeA(id);
  const t0 = a.state.tick, at = t0 + injectHour * hour, c = counter();
  let injected = null, startsHour = 0, honeyPre = null, beesPre = null, starvedAtInject = null;
  const hourly = [];
  const r = N.run(a.state, { hours: injectHour + 30 * 24, onTick: (s) => {
    c.step(s);
    if (s.tick === at) { honeyPre = storage.summary(s).honey; beesPre = s.bees.length; starvedAtInject = c.starved; injected = inject[kind](s); }
    for (const b of s.bees) if (b.phase === "eat" && b.elapsed === 0) startsHour++;
    if ((s.tick - t0) % hour) return;
    const h = (s.tick - t0) / hour;
    if (h < injectHour - 24) { startsHour = 0; return; }
    let zero = 0, eating = 0, low = 0;
    for (const b of s.bees) { if (b.satiety === 0) zero++; if (b.phase === "eat") eating++; if ((b.satiety ?? 100) < 30) low++; }
    hourly.push({ h, bees: s.bees.length, zero, low, eating, starts: startsHour, honey: storage.summary(s).honey, fresh: storage.summary(s).fresh,
      starved: c.starved - (starvedAtInject ?? c.starved) });
    startsHour = 0;
  } });
  const after = hourly.filter((x) => x.h >= injectHour);
  const last = after[after.length - 1];
  const goal = Math.min(honeyPre ?? 0, 100);
  const rec = after.find((x) => x.h > injectHour && x.honey >= goal && goal > 0);
  const zeroHours = after.filter((x) => x.h > injectHour && x.honey === 0).length;
  out({ id, kind, injected, summary: {
    starved: last.starved, extinct: last.bees === 0, extinctAtHour: (after.find((x) => x.bees === 0) ?? {}).h ?? null,
    beesPre, beesMin: Math.min(...after.map((x) => x.bees)), beesEnd: last.bees, honeyPre, honeyMin: Math.min(...after.map((x) => x.honey)), honeyEnd: last.honey,
    honeyGoal: goal, honeyRecoveredHours: rec ? rec.h - injectHour : null, honeyZeroHours: zeroHours,
    zeroMax: Math.max(...after.map((x) => x.zero)), zeroEnd: last.zero, startsMaxPerHour: Math.max(...after.map((x) => x.starts)) },
    starve: r.economy.starve, hourly });
} else if (mode === "ledger") {
  const [id, rate] = [a1, a2];
  const g = N.gradeA(id);
  if (!g.state) { out({ id, rate, dropped: true }); process.exit(0); }
  const s = colony.upgradeToNatural(g.state);
  const stats = {};
  let nan = false;
  const mismatch = ledger.check(s, 30 * day, stats, { consumer: rate === "0" ? undefined : rate });
  const walk = (o) => { for (const v of Object.values(o)) { if (typeof v === "number" && (!Number.isFinite(v) || v < 0) ) nan = true; else if (v && typeof v === "object") walk(v); } };
  walk({ resources: s.resources, stores: s.stores, pollenStore: s.pollenStore, satiety: s.bees.map((b) => b.satiety ?? 0) });
  out({ id, rate, mismatch, stats, nanOrNegative: nan, bees: s.bees.length, ended: !!s.ended });
} else if (mode === "ledgerstress") {
  const [id, kind] = [a1, a2];
  const g = N.gradeA(id);
  const r = N.run(g.state, { hours: injectHour });
  const s = r.state, injected = inject[kind](s);
  const stats = {};
  const mismatch = ledger.check(s, 10 * day, stats);
  out({ id, kind, injected, mismatch, stats, beesEnd: s.bees.length, deathLoss: stats.deathLoss ?? 0 });
}
