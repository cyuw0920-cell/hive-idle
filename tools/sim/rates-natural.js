"use strict";
// GAME-039-B-2 (09 任務單第八節; plan: B-2 B0 報告第五節): forage.nectar's work rate re-measured on the natural path.
// Not loaded by the game.
//
//   node tools/sim/rates-natural.js <outFile> [--days 30] [--jobs N]
//
// Method of B-1 R2 on the natural rules: grade A starts (tools/sim/natural.js gradeA), upgradeToNatural, 30 days.
// A trip runs from the tick a bee enters "leave" to the tick it is back to work that is not a trip (rest, or any
// other phase): indoor walking, waiting, sheltering and a trip frozen by sleep out in the field all count.
// The resource of a trip is read from isWaterTarget(bee.target) (第九節 6; no save field).
// 第八節 2: (a) trips with more than 1 game hour (50 ticks) of store waiting with nectar on the bee (store stage
// "wait", cargo > 0) are left out, with the share listed; (b) all trips. P = (a) pooled over the starts:
// 1000 × Σ trips ÷ Σ bee-hours (milli-trip per bee-hour). Judged as registered (第八節 3): |P − 351| ÷ 351 ≤ 10 %
// keeps 351, otherwise round(P). forage.water (664) is only reported (3.6).
// GAME-039-B-3 (10 任務單 16.3): pollen trips (bee.cargoKind "pollen" at any tick of the trip) are counted apart, by
// the same method (forage.pollen against 399, the B0 value kept: 10 任務單 17.4); nectar trips against 399 (B-2's value). Processing (indoor.bread):
// a process runs from the tick a bee enters "process" to the tick it leaves it (sleep included, as for trips);
// rate = 1000 × processes ÷ bee-hours, against 2000 (kept, 17.4). Each is reported |P − value| ÷ value; for these two it is information only in B-3 (17.4, L17).
const fs = require("fs");
const { fork } = require("child_process");

const starts = ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"];
const tripPhases = new Set(["leave", "outbound", "gather", "inbound", "store", "unload", "shelter", "receive"]);

function measure(id, days) {
  const colony = require("../../src/colony.js");
  const N = require("./natural.js");
  const state = colony.upgradeToNatural(N.gradeA(id).state);
  const trips = new Map();
  const acc = { all: { n: 0, t: 0 }, a: { n: 0, t: 0 }, excluded: 0, water: { n: 0, t: 0 }, pollen: { n: 0, t: 0 }, pollenExcluded: 0, process: { n: 0, t: 0 } };
  const processing = new Map();
  for (let t = 0; t < days * 1200; t++) {
    colony.advance(state, 1);
    for (const bee of state.bees) {
      const trip = trips.get(bee.id);
      const proc = processing.get(bee.id);
      if (bee.phase === "process" && !proc) processing.set(bee.id, 1);
      else if (proc && (bee.phase === "process" || (bee.phase === "sleep" && !bee.sleep.outside))) processing.set(bee.id, proc + 1);
      else if (proc) { processing.delete(bee.id); acc.process.n++; acc.process.t += proc; }
      if (bee.phase === "leave" && !trip) { trips.set(bee.id, { t: 1, wait: 0, water: null, pollen: bee.cargoKind === "pollen" }); continue; }
      if (!trip) continue;
      if (trip.water === null && Number.isInteger(bee.target)) trip.water = colony.isWaterTarget(bee.target);
      if (bee.cargoKind === "pollen") trip.pollen = true;
      if (tripPhases.has(bee.phase) || (bee.phase === "sleep" && bee.sleep.outside)) {
        trip.t++;
        if (bee.phase === "store" && bee.store.stage === "wait" && bee.cargo > 0) trip.wait++;
      } else {
        trips.delete(bee.id);
        if (trip.water) { acc.water.n++; acc.water.t += trip.t; continue; }
        if (trip.pollen) { if (trip.wait > 50) acc.pollenExcluded++; else { acc.pollen.n++; acc.pollen.t += trip.t; } continue; }
        acc.all.n++; acc.all.t += trip.t;
        if (trip.wait > 50) acc.excluded++; else { acc.a.n++; acc.a.t += trip.t; }
      }
    }
  }
  const rate = (x) => x.t ? Math.round(1000 * x.n / (x.t / 50)) : null;
  return { start: id, days, trips: acc.all.n, a: rate(acc.a), b: rate(acc.all), excludedShare: +(acc.excluded / Math.max(1, acc.all.n)).toFixed(4),
    aTrips: acc.a.n, aBeeHours: +(acc.a.t / 50).toFixed(1), water: rate(acc.water), waterTrips: acc.water.n, waterBeeHours: +(acc.water.t / 50).toFixed(1),
    pollen: rate(acc.pollen), pollenTrips: acc.pollen.n, pollenBeeHours: +(acc.pollen.t / 50).toFixed(1), pollenExcluded: acc.pollenExcluded,
    process: rate(acc.process), processes: acc.process.n, processBeeHours: +(acc.process.t / 50).toFixed(1) };
}

function judge(rows) {
  const pool = rows.reduce((s, x) => ({ n: s.n + x.aTrips, h: s.h + x.aBeeHours, wn: s.wn + x.waterTrips, wh: s.wh + x.waterBeeHours }), { n: 0, h: 0, wn: 0, wh: 0 });
  const P = Math.round(1000 * pool.n / pool.h);
  const all = rows.reduce((s, x) => ({ n: s.n + x.trips, h: s.h + x.trips / Math.max(1e-9, x.b) * 1000 }), { n: 0, h: 0 });
  const within = Math.abs(P - 351) / 351 <= 0.10;
  const water = Math.round(1000 * pool.wn / pool.wh);
  const pooled = (n, h, value) => { const p = Math.round(1000 * rows.reduce((s, x) => s + x[n], 0) / rows.reduce((s, x) => s + x[h], 0));
    return { P: p, value, ratio: +(p / value).toFixed(3), within10: Math.abs(p - value) / value <= 0.10, next: Math.abs(p - value) / value <= 0.10 ? value : p }; };
  return { P, Pall: Math.round(1000 * all.n / all.h), ratioTo351: +(P / 351).toFixed(3), within10: within, value: within ? 351 : P,
    water, waterRatioTo664: +(water / 664).toFixed(3), waterWithin2x: water <= 2 * 664 && water >= 664 / 2,
    b3: { nectar: { P, value: 399, ratio: +(P / 399).toFixed(3), within10: Math.abs(P - 399) / 399 <= 0.10 },
      pollen: pooled("pollenTrips", "pollenBeeHours", 399), bread: pooled("processes", "processBeeHours", 2000) } };
}

async function main() {
  const [outFile, ...rest] = process.argv.slice(2);
  const opt = (name, d) => { const at = rest.indexOf(name); return at >= 0 ? Number(rest[at + 1]) : d; };
  const days = opt("--days", 30), parallel = opt("--jobs", 7);
  const rows = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, starts.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= starts.length) { resolve(); return; }
      const id = starts[next++];
      const child = fork(__filename, ["--child"], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      child.send({ id, days });
      child.on("message", (row) => rows.push(row));
      child.on("exit", (code) => { if (code) process.stderr.write("FAILED " + id + "\n"); take(); });
    };
    take();
  })));
  rows.sort((x, y) => starts.indexOf(x.start) - starts.indexOf(y.start));
  const result = { node: process.version, days, starts, rows, judged: judge(rows) };
  fs.writeFileSync(outFile, JSON.stringify(result, null, 1));
  for (const row of rows) process.stdout.write(JSON.stringify(row) + "\n");
  process.stdout.write(JSON.stringify(result.judged) + "\n");
}

if (process.argv.includes("--child")) {
  process.on("message", ({ id, days }) => { process.send(measure(id, days), () => process.exit(0)); });
} else if (require.main === module) {
  main().catch((error) => { console.error(error); process.exit(1); });
}

module.exports = { starts, measure, judge };
