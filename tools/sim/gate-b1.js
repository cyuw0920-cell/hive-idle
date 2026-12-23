"use strict";
// GAME-039-B-1 Gate-Controller matrix (07 任務單第六節, 15.4, 16.2, 16.3, 17.4; D5, D6). Not loaded by the game.
//
//   node tools/sim/gate-b1.js <outDir> [--jobs N] [--only kind,...]
//
// Writes one JSON per run into <outDir>/runs and the judged summary into <outDir>/gate.json and gate.md.
// Every threshold is the A5 one (calibrated: false) with the 16.2 classification of reversals (emergency
// reversals listed apart, the R1 fairness seat counted); the economy rule of 15.7 3; water per 16.3 5.
const fs = require("fs");
const path = require("path");
const { fork } = require("child_process");

const lib = require("./lib.js");
const hoursPerYear = 360 * 24;
const syntheticIds = lib.syntheticSeeds.map((seed) => "S" + seed);
const stressStarts = ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"]; // B0 table 4: F1, F2, S7, S2024 + the first 3 others
const stressKinds = ["near-cap", "overload", "deaths", "starvation", "ripen-x2", "ripen-x4", "ripen-to-0", "nurse-burst",
  "nurse-emergency", "water-emergency", "forage-pulse", "forage-pollen", "indoor-bread"]; // the last two: GAME-039-B-3 E7
const sweepSizes = [4, 8, 12, 16, 20];

// Thresholds (A5, unchanged; 16.3 for water; 15.7 3 for the economy)
const limits = Object.freeze({
  switchesPerBeeDay: 0.5, reversalsPerDay: 4, t90Hours: 12, emergencyHours: 1, fairness: 0,
  popShare: 0.85, birthShare: 0.90, waterTimeoutsPerDay: 0.1, lowWaterFactor: 2,
});

function jobList(only) {
  const list = [];
  for (const id of ["F1", "F2", ...syntheticIds]) {
    list.push({ kind: "baseline", grade: "A", id });
    list.push({ kind: "legacy", grade: "A", id });
  }
  for (const id of stressStarts) for (const kind of stressKinds) list.push({ kind, grade: "A", id });
  for (const id of syntheticIds) {
    list.push({ kind: "robust", grade: "B", id, workers: 0 }); // the 1-bee synthetic start as it is
    for (const workers of [2, 4, 8]) list.push({ kind: "robust", grade: "B", id, workers });
  }
  for (const id of syntheticIds) for (const workers of sweepSizes) list.push({ kind: "sweep", grade: "info", id, workers });
  // 18.7 diagnostics (sim overrides only, never committed as values)
  for (const id of ["F2", "S7"]) for (const kind of ["diag-hold", "diag-slew"]) list.push({ kind, grade: "diag", id });
  for (const id of syntheticIds) for (const workers of [12, 16, 20]) list.push({ kind: "sweep-diag", grade: "diag", id, workers });
  return only ? list.filter((job) => only.includes(job.kind)) : list;
}

// ---- one run (in a child process) ------------------------------------------------------------------------------
function runJob(job) {
  const N = require("./natural.js");
  const colony = require("../../src/colony.js");
  const saves = require("../../src/save.js");
  const ledger = require("./ledger.js");
  const hours = 2 * hoursPerYear;
  const startA = () => N.gradeA(job.id);
  const out = { ...job };
  if (job.kind === "legacy" || job.kind === "baseline" || stressKinds.includes(job.kind) || job.kind.startsWith("diag-")) {
    const a = startA();
    out.warm = a.warm;
    if (!a.state) { out.dropped = true; return out; }
    if (job.kind === "legacy") {
      // GAME-039-B-4 B0 (b4-design 第三節): SIM_DRAIN_FROM=<candidate out dir> takes the candidate's own food per bee-day
      // for this start as a legacy honey drain (the "legacy + equal honey use" comparison).
      let drain;
      if (process.env.SIM_DRAIN_FROM) {
        const from = require(path.join(process.env.SIM_DRAIN_FROM, "runs", "baseline-" + job.id + "-.json")).economy.satiety;
        drain = from.foodPerBeeDayPermille; out.drainFrom = { dir: process.env.SIM_DRAIN_FROM, permille: drain };
      }
      out.economy = N.run(a.state, { hours, natural: false, drain }).economy;
      return out;
    }
    const options = { hours, name: job.kind };
    const diagExtra = { "diag-hold": { reversalHoldHours: 2 }, "diag-slew": { slewPerHour: 25 } }[job.kind];
    if (diagExtra) options.hours = N.gate.stepHour + 24 * 30;
    if (job.kind === "near-cap" || job.kind === "overload" || diagExtra) {
      const range = job.kind === "overload" ? N.gate.overload : N.gate.nearCap;
      const choice = N.chooseK(() => N.gradeA(job.id).state, range);
      out.k = choice;
      if (choice.k === null) return out;
      const divided = N.workDivided(choice.k);
      options.stepOverrides = diagExtra ? { jobs: { ...divided.jobs, ...diagExtra } } : divided;
      options.group = "step";
    } else if (job.kind === "deaths") options.deaths = [0.01, 0.03];
    else if (job.kind !== "baseline") options.inject = job.kind;
    let larvaeMax = 0;
    if (job.kind === "nurse-emergency") {
      const nursery = require("../../src/nursery.js");
      options.onTick = (state) => {
        if ((state.tick + 1) % 50) return;
        const n = state.brood.filter((young) => nursery.stage(young, state.tick) === "larva" && (young.feeds || 0) < 4).length;
        if (n > larvaeMax) larvaeMax = n;
      };
    }
    const r = N.run(a.state, options);
    if (job.kind === "nurse-emergency") out.larvaeMax = larvaeMax;
    out.economy = r.economy;
    out.injected = r.injected;
    out.metrics = r.metrics;
    if (r.reversalDays) out.reversalDays = r.reversalDays; // 18.3 (b3-design 14.2), SIM_REVERSAL_DAYS only
    if (r.rows.length > N.gate.stepHour + 120) {
      const at = r.injected?.hour ?? N.gate.stepHour;
      out.ratioAfterStep = N.ratio(r.rows, N.gate.stepHour + 72, N.gate.stepHour + 120);
      out.response = responses(r.rows, at);
      const affected = { "ripen-x2": "indoor", "ripen-x4": "indoor", "ripen-to-0": "indoor", "forage-pulse": "forage", "nurse-burst": "nurse",
        "forage-pollen": "forage", "indoor-bread": "indoor" }[job.kind];
      if (affected) out.burst = burst(r.rows, at, affected, job.kind === "ripen-to-0");
      if (N.sustainedHours[job.kind]) { // 18.2 (b3-design 14.1): reaction (甲) and supply (乙)
        out.pollenHours = r.pollenHours;
        out.sustained = sustained(r.rows, at, affected, job.kind, r.pollenHours, r.economy, N.sustainedHours[job.kind]);
        out.sustained.ledger = sustainedLedger(N, job);
      }
      const urgent = { "nurse-emergency": "nurse", "water-emergency": "forage" }[job.kind];
      if (urgent) out.emergencyCheck = emergency(r.rows, at, urgent, job.kind === "nurse-emergency" ? "nurse.larva" : null);
      if (job.kind === "overload") out.overloadDaily = overloadDaily(r.rows, at);
      if (job.kind === "near-cap" || diagExtra) out.spikes = spikes(r.rows, at);
    }
    if (job.kind === "near-cap") {
      // counted for near-cap (18.7 2): conservation for 3 days after the step, determinism for 30 days
      const before = N.run(N.gradeA(job.id).state, { hours: N.gate.stepHour + 1, stepOverrides: options.stepOverrides });
      out.ledger = ledger.check(before.state, 3 * 1200);
      const one = N.run(N.gradeA(job.id).state, { hours: N.gate.stepHour + 720, stepOverrides: options.stepOverrides }).state;
      const two = N.run(N.gradeA(job.id).state, { hours: N.gate.stepHour + 720, stepOverrides: options.stepOverrides }).state;
      out.deterministic = JSON.stringify(one) === JSON.stringify(two);
    }
    return out;
  }
  if (job.kind === "robust") {
    const make = () => job.workers ? N.warmUp(job.id, job.workers).state : require("./lib.js").start(job.id);
    const first = make();
    if (!first) { out.dropped = true; return out; }
    out.startWorkers = first.bees.length;
    const conserved = ledger.check(colony.upgradeToNatural(make()), 1200 * 3);
    const r = N.run(first, { hours });
    const again = N.run(make(), { hours: 30 * 24 });
    const thirty = N.run(make(), { hours: 30 * 24 });
    const base = colony.upgradeToNatural(make());
    colony.advance(base, 777);
    const loaded = saves.read(saves.write(base, 9)).save.state;
    const validSave = saves.validNaturalState(loaded);
    colony.advance(base, 1300);
    colony.advance(loaded, 1300);
    out.robust = {
      ledger: conserved, deterministic: JSON.stringify(again.state) === JSON.stringify(thirty.state),
      saveLoadEqual: JSON.stringify(base) === JSON.stringify(loaded), validSave,
      checks: r.metrics?.checks ?? null, extinctAtDay: r.economy.extinctAtDay, births: r.economy.birthsPerDay * r.economy.days,
    };
    out.economy = r.economy;
    return out;
  }
  if (job.kind === "sweep-diag") {
    const warm = N.warmUp(job.id, job.workers);
    if (!warm.state) { out.dropped = true; return out; }
    const r = N.run(warm.state, { hours: hoursPerYear });
    const ratios = r.rows.map((row) => categories3.reduce((s, name) => s + row.need[name], 0) / Math.max(1, row.planBudget)).sort((a, b) => a - b);
    out.load = { mean: +(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(3), p90: +ratios[Math.floor(ratios.length * 0.9)].toFixed(3),
      max: +ratios[ratios.length - 1].toFixed(3), overShare: +(ratios.filter((x) => x > 1).length / ratios.length).toFixed(4) };
    out.reversals = Object.fromEntries(Object.entries(r.metrics.reversalClasses).map(([k, v]) => [k, v.nonEmergencyMaxPerDay]));
    out.fairness = r.metrics.fairnessEpisodes;
    out.starved = starved(r.rows, 0, r.rows.length);
    out.economy = r.economy;
    return out;
  }
  if (job.kind === "sweep") {
    const warm = N.warmUp(job.id, job.workers);
    if (!warm.state) { out.dropped = true; out.peak = warm.peak; return out; }
    const legacyStart = structuredClone(warm.state);
    out.natural = N.run(warm.state, { hours: hoursPerYear }).economy;
    out.legacy = N.run(legacyStart, { hours: hoursPerYear, natural: false }).economy;
    return out;
  }
  throw new Error("unknown job " + job.kind);
}

// Per category: the A5 step reading (plant.stepResponse's definition) and the first hour granted rose.
function responses(rows, at) {
  const out = {};
  for (const name of ["forage", "indoor", "nurse"]) {
    const mean = (from, to) => { let s = 0; for (let h = from; h < to; h++) s += rows[h].granted[name]; return s / (to - from); };
    const before = mean(at - 24, at), after = mean(at + 72, at + 120), delta = after - before;
    const item = { before: +before.toFixed(2), after: +after.toFixed(2) };
    let first = null;
    for (let h = at; h < at + 24; h++) if (rows[h].granted[name] > rows[at - 1].granted[name]) { first = h - at; break; }
    item.firstRiseHours = first;
    item.emergencyHours = rows.slice(at, at + 24).filter((row) => row.emergency.includes(name)).length;
    if (Math.abs(delta) >= 1) {
      const reached = (h) => (rows[h].granted[name] - before) / delta;
      let t90 = null;
      for (let h = at; h < at + 72; h++) if (reached(h) >= 0.9) { t90 = h - at; break; }
      let peak = 0;
      for (let h = at; h < at + 72; h++) peak = Math.max(peak, (rows[h].granted[name] - after) * Math.sign(delta));
      Object.assign(item, { t90Hours: t90, reachedAt6h: +reached(at + 6).toFixed(3), overshoot: +peak.toFixed(2),
        overshootLimit: +Math.max(1, 0.15 * Math.abs(after)).toFixed(2) });
    }
    out[name] = item;
  }
  return out;
}

const categories3 = ["forage", "indoor", "nurse"];
const meanOf = (rows, from, to, f) => { let s = 0, n = 0; for (let h = from; h < Math.min(to, rows.length); h++) { s += f(rows[h]); n++; } return n ? s / n : 0; };

// Fairness and starvation in a window: episodes of a category with need > 0 at 0 seats for more than 1 hour while
// the reserve is open; and drops to 0 seats from > 0 while need > 0.
function starved(rows, from, to) {
  const out = { emptyOver1h: 0, droppedToZero: 0 };
  for (const name of categories3) {
    let run = 0;
    for (let h = Math.max(1, from); h < Math.min(to, rows.length); h++) {
      const row = rows[h];
      if (row.need[name] > 0 && row.granted[name] === 0 && row.reserve > 0) { run++; if (run === 2) out.emptyOver1h++; } else run = 0;
      if (row.need[name] > 0 && row.granted[name] === 0 && rows[h - 1].granted[name] > 0) out.droppedToZero++;
    }
  }
  return out;
}

// 18.4 (b1-design 10.5): a one-off injection, judged with A's burstResponse readings and criteria 1–5.
function burst(rows, at, name, drop) {
  const before = meanOf(rows, at - 24, at, (row) => row.granted[name]);
  const prev = rows[at - 1].granted[name];
  const band = Math.max(1, 0.15 * before);
  let peak = prev, peakHour = null;
  for (let h = at; h < at + 72; h++) if (rows[h].granted[name] > peak) { peak = rows[h].granted[name]; peakHour = h - at; }
  const out = { category: name, before: +before.toFixed(2), prev, peak, peakHour, band: +band.toFixed(2),
    day5Mean: +meanOf(rows, at + 96, at + 120, (row) => row.granted[name]).toFixed(2), hour119: rows[at + 119].granted[name],
    fairness: starved(rows, at, at + 72) };
  // Fourth version (19.2): granted against need. R9-3 day 5; R9-4 hours 12–17; R9-5 the 24 h mean as reference.
  out.day5Need = +meanOf(rows, at + 96, at + 120, (row) => row.need[name]).toFixed(2);
  out.tracking5 = Math.abs(out.day5Mean - out.day5Need) <= Math.max(1, 0.15 * out.day5Need);
  if (drop) {
    out.h12to17 = { granted: +meanOf(rows, at + 12, at + 18, (row) => row.granted[name]).toFixed(2), need: +meanOf(rows, at + 12, at + 18, (row) => row.need[name]).toFixed(2) };
    out.down12to17 = out.h12to17.granted <= out.h12to17.need + Math.max(1, 0.15 * out.h12to17.need);
    let reached = null;
    for (let h = at; h < at + 12; h++) if (rows[h].granted[name] <= band) { reached = h - at; break; }
    out.dropHours = reached;
    return out;
  }
  let h0 = null;
  for (let h = at; h < at + 72; h++) if (rows[h].need[name] > prev) { h0 = h; break; }
  out.needAbovePrevAt = h0 === null ? null : h0 - at;
  if (h0 !== null) {
    let rise = null;
    for (let h = h0; h < h0 + 12; h++) if (rows[h].granted[name] > prev) { rise = h - h0; break; }
    out.firstRiseHours = rise;
  }
  out.ratchet = Math.abs(out.day5Mean - before) > band;
  let hB = null;
  for (let h = at; h < at + 72; h++) if (rows[h].need[name] > before) { hB = h; break; }
  out.needAboveMeanAt = hB === null ? null : hB - at;
  if (hB !== null) {
    let rise = null;
    for (let h = hB; h < hB + 12; h++) if (rows[h].granted[name] >= before + 1) { rise = h - hB; break; }
    out.firstRiseOverMeanHours = rise;
  }
  return out;
}

// GAME-039-B-3 18.2 (b3-design 14.1): the two sustained injections. T0 = at, T1 = at + span. 甲 reaction, 乙 supply.
function sustained(rows, at, name, kind, hours, economy, span) {
  const T1 = at + span;
  const before = meanOf(rows, at - 24, at, (row) => row.granted[name]);
  const out = { category: name, T0: at, T1, before: +before.toFixed(2) };
  let rise = null;
  for (let h = at; h < at + 24 && h < rows.length; h++) if (rows[h].granted[name] >= before + 1) { rise = h - at; break; }
  out.a1 = { firstRiseHours: rise, pass: rise !== null };
  let back = null;
  for (let h = T1; h <= T1 + 12 && h < rows.length; h++) if (Math.abs(rows[h].granted[name] - before) <= 1) { back = h - T1; break; }
  out.a2a = { backHours: back, pass: back !== null };
  let sign = 0;
  const byDay = {};
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i], prev = rows[i - 1];
    const s = Math.sign(row.desired[name] - prev.desired[name]);
    if (s && sign && s !== sign && !row.emergency.includes(name) && row.h >= T1) { const d = Math.floor(row.h / 24); byDay[d] = (byDay[d] ?? 0) + 1; }
    if (s) sign = s;
  }
  const maxDay = Math.max(0, ...Object.values(byDay));
  out.a2b = { maxPerDayFromT1: maxDay, pass: maxDay <= limits.reversalsPerDay };
  const at_ = (h) => hours.find((x) => x.h === h);
  const ratioAt = (h) => at_(h)?.ratio ?? null;
  out.injected = null;
  if (kind === "forage-pollen") {
    const s0 = at_(at), s1 = at_(T1);
    const fetched = s1 && s0 ? s1.pollenIn - s0.pollenIn : null;
    let below = null;
    for (const x of hours) if (x.h >= at && x.ratio < 0.85) { below = x.h - at; break; }
    let rec = null;
    for (let h = T1; h <= T1 + 12; h++) {
      if (!(ratioAt(h) >= 0.85)) continue;
      let ok = true;
      for (let k = h; k <= T1 + 24; k++) if (!(ratioAt(k) >= 0.85)) { ok = false; break; }
      if (ok) { rec = h - T1; break; }
    }
    const win = hours.filter((x) => x.h >= at && x.h <= T1 + 24);
    out.b = { fetched, unmet72: fetched === null ? null : 72 - fetched, ratioT1: ratioAt(T1), firstBelow085Hours: below,
      recoverHoursFromT1: rec, zeroBreadHours: win.filter((x) => x.bread === 0).length,
      nectarFieldMinInWindow: Math.min(...win.map((x) => x.nectarField)) };
    out.b1 = { pass: rec !== null };
  } else {
    const s1 = at_(T1);
    let le6 = null, zero = null;
    for (const x of hours) if (x.h >= T1) { if (le6 === null && x.raw <= 6) le6 = x.h - T1; if (zero === null && x.raw === 0) { zero = x.h - T1; break; } }
    const endH = zero === null ? T1 + 24 : T1 + zero;
    const p0 = at_(at), p1 = at_(endH);
    const win = hours.filter((x) => x.h >= at && x.h <= T1 + 24);
    out.b = { backlogT1: s1?.raw ?? null, rawBefore: at_(at - 1)?.raw ?? null, le6HoursFromT1: le6, zeroHoursFromT1: zero,
      processHoneyToClear: p0 && p1 ? p1.processes - p0.processes : null, ratioMin: Math.min(...win.map((x) => x.ratio)), ratioMax: Math.max(...win.map((x) => x.ratio)),
      nectarFieldMinInWindow: Math.min(...win.map((x) => x.nectarField)) };
    out.b2 = { pass: le6 !== null && le6 <= 12 };
  }
  out.b3 = { extinctAtDay: economy.extinctAtDay, zeroNectarTripDays: economy.pollen?.zeroNectarTripDays ?? null };
  out.b3.pass = economy.extinctAtDay === null && out.b3.zeroNectarTripDays === 0; // the ledger is added by runJob
  return out;
}

// 18.2 乙3: the E1 ledger from the injection on for 36 hours, the injection applied by ledger.check's inject option.
function sustainedLedger(N, job) {
  const ledger = require("./ledger.js");
  const colony = require("../../src/colony.js");
  const state = N.run(N.gradeA(job.id).state, { hours: N.gate.stepHour }).state;
  const span = N.sustainedHours[job.kind];
  let acc;
  const inject = (s, i) => {
    if (i % 50 || i / 50 >= span) return 0;
    const before = acc ? { ...acc } : null;
    acc = N.injections[job.kind](s, acc);
    if (!acc) return 0;
    return job.kind === "forage-pollen" ? -(acc.breadTaken - (before?.breadTaken ?? 0)) : acc.pollenAdded - (before?.pollenAdded ?? 0);
  };
  const mismatch = ledger.check(state, 36 * 50, {}, { inject });
  return { mismatch, injected: acc ?? null, rulesVersion: state.rulesVersion === colony.rulesVersions.natural ? "natural" : "legacy" };
}

// 18.5: the first emergency hour of the category (for the nurse: proven by nurse.larva at urgency ≥ 850).
function emergency(rows, at, name, source) {
  let e = null;
  for (let h = at; h < at + 24; h++) {
    const row = rows[h];
    if (!row.emergency.includes(name)) continue;
    if (source && !row.emergencySources.some((item) => item.startsWith(source + ":"))) continue;
    e = h; break;
  }
  if (e === null) return { tested: false };
  const prev = rows[e - 1].granted[name];
  let rise = null;
  for (let h = e; h < e + 24; h++) if (rows[h].granted[name] > prev) { rise = h - e; break; }
  const row = rows[e];
  return { tested: true, hour: e - at, sources: row.emergencySources, need: row.need[name], desired: row.desired[name], granted: row.granted[name], prev,
    firstRiseHours: rise, grantedAtLeastNeed: row.granted[name] >= row.need[name] };
}

// 18.6: overload shares by day (after the step), the whole span, and the hourly worst (information).
function overloadDaily(rows, at) {
  const days = [];
  const fresh = () => { const x = { hours: 0, g: {}, n: {}, gSum: 0 }; for (const name of categories3) { x.g[name] = 0; x.n[name] = 0; } return x; };
  const total = fresh();
  let worstHourly = 0;
  for (let d = at; d + 24 <= rows.length; d += 24) {
    const day = fresh();
    for (let h = d; h < d + 24; h++) {
      const row = rows[h];
      const active = categories3.filter((name) => row.need[name] > 0);
      const needSum = active.reduce((s, name) => s + row.need[name], 0);
      if (needSum <= row.planBudget || active.every((name) => row.need[name] >= row.bees)) continue;
      const grantedSum = active.reduce((s, name) => s + row.granted[name], 0);
      for (const target of [day, total]) {
        target.hours++; target.gSum += grantedSum;
        for (const name of categories3) {
          target.g[name] += grantedSum && active.includes(name) ? row.granted[name] / grantedSum : 0;
          target.n[name] += active.includes(name) ? row.need[name] / needSum : 0;
        }
      }
      for (const name of active) worstHourly = Math.max(worstHourly, Math.abs(row.granted[name] - grantedSum * row.need[name] / needSum));
    }
    if (day.hours) days.push(day);
  }
  const diff = (item) => Math.max(...categories3.map((name) => Math.abs(item.g[name] - item.n[name]) / item.hours * (item.gSum / item.hours)));
  const dailyDiffs = days.map(diff);
  return { days: days.length, worstDaily: +Math.max(0, ...dailyDiffs).toFixed(3), daysOver2: dailyDiffs.filter((x) => x > 2).length,
    whole: total.hours ? +diff(total).toFixed(3) : 0, worstHourly: +worstHourly.toFixed(2),
    needShare: Object.fromEntries(categories3.map((name) => [name, total.hours ? +(total.n[name] / total.hours).toFixed(4) : 0])),
    grantedShare: Object.fromEntries(categories3.map((name) => [name, total.hours ? +(total.g[name] / total.hours).toFixed(4) : 0])) };
}

// 18.7 (b): spikes of need and granted after the step, and sd(granted) ÷ sd(need).
function spikes(rows, at) {
  const out = {};
  const runs = (values, limit) => { const list = []; let run = 0; for (const v of values) { if (v > limit) run++; else if (run) { list.push(run); run = 0; } } if (run) list.push(run); return list.sort((a, b) => a - b); };
  const q = (list, p) => list.length ? list[Math.min(list.length - 1, Math.floor(list.length * p))] : null;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
  for (const name of categories3) {
    const need = rows.slice(at).map((row) => row.need[name]);
    const granted = rows.slice(at).map((row) => row.granted[name]);
    const sortedNeed = [...need].sort((a, b) => a - b);
    const needRuns = runs(need, 1.5 * mean(need)), grantedRuns = runs(granted, 1.5 * mean(granted));
    out[name] = { needMean: +mean(need).toFixed(2), needMax: sortedNeed[sortedNeed.length - 1], needP90: q(sortedNeed, 0.9),
      needSpikes: needRuns.length, needSpikeHours: { median: q(needRuns, 0.5), p90: q(needRuns, 0.9), max: needRuns[needRuns.length - 1] ?? null },
      grantedMean: +mean(granted).toFixed(2), grantedHighRuns: grantedRuns.length,
      grantedHighHours: { median: q(grantedRuns, 0.5), p90: q(grantedRuns, 0.9), max: grantedRuns[grantedRuns.length - 1] ?? null },
      sdRatio: +(sd(granted) / Math.max(1e-9, sd(need))).toFixed(3) };
  }
  return out;
}

// ---- judging ---------------------------------------------------------------------------------------------------
function judge(results) {
  const fails = [];
  const notes = [];
  const notApplicableRuns = [];
  const fail = (run, what, value) => fails.push({ kind: run.kind, id: run.id, what, value });
  const byKey = new Map(results.map((run) => [run.kind + ":" + run.id + ":" + (run.workers ?? ""), run]));
  for (const run of results) {
    if (run.dropped) continue;
    const m = run.metrics;
    if (run.grade === "A" && m) {
      if (run.kind === "baseline" && m.switchesPerBeeDay > limits.switchesPerBeeDay) fail(run, "switches/bee/day", m.switchesPerBeeDay);
      for (const [name, c] of Object.entries(m.reversalClasses)) {
        if (c.nonEmergencyMaxPerDay > limits.reversalsPerDay) fail(run, "non-emergency reversals " + name, c.nonEmergencyMaxPerDay + " (" + c.daysOver4 + " days)");
        if (c.emergencyUnproven) fail(run, "emergency reversal without an urgent source " + name, c.emergencyUnproven);
      }
      for (const [name, n] of Object.entries(m.fairnessEpisodes)) if (n > limits.fairness) fail(run, "fairness " + name, n);
      for (const [key, value] of Object.entries(m.checks)) if (!value) fail(run, "check " + key, value);
      for (const [source, b] of Object.entries(m.backlog)) if (!b.bounded) fail(run, "backlog " + source, b);
      // Third version (b1-design 10.5, 07 第十八節).
      // near-cap overshoot and t90: known limitation with diagnosis (18.7), not judged.
      if (run.kind === "near-cap") {
        if (run.ledger) fail(run, "near-cap ledger", JSON.stringify(run.ledger));
        if (run.deterministic === false) fail(run, "near-cap determinism", false);
        if (run.economy.extinctAtDay !== null) fail(run, "near-cap extinct", run.economy.extinctAtDay);
      }
      // Fourth version (19.2, frozen): the whole span counts; daily and hourly are information.
      if (run.kind === "overload" && run.overloadDaily && run.overloadDaily.whole > 1) fail(run, "overload whole-span share > 1 seat", run.overloadDaily.whole);
      // b1-design 10.5: an injection of nothing (no free cell for a larva or a batch) is "not injected": listed, not judged.
      const injectedNothing = run.injected && (run.injected.larvae === 0 || run.injected.filled === 0);
      // GAME-039-B-2 (09 任務單 15.1 #2): forage-pulse fills the flowers, which no natural rule reads any more, so
      // the injection has no effect: "not applicable, not judged", as an injection of nothing. The only change to the
      // frozen fourth version, because the mechanism is gone; the run's other checks are judged as before.
      const notApplicable = run.kind === "forage-pulse";
      if (notApplicable) notApplicableRuns.push({ kind: run.kind, id: run.id, what: "not applicable (09 15.1 #2): the flowers are scenery under the natural rules; burst not judged", value: JSON.stringify(run.injected) });
      if (run.sustained) { // 18.2 (b3-design 14.1): 甲, 乙 and tracking5 replace the burst criteria for these two
        const x = run.sustained;
        if (!x.a1.pass) fail(run, "sustained 甲1 first rise > T0+24 " + x.category, null);
        if (!x.a2a.pass) fail(run, "sustained 甲2 not back within T1+12 " + x.category, null);
        if (!x.a2b.pass) fail(run, "sustained 甲2 reversals/day after T1 " + x.category, x.a2b.maxPerDayFromT1);
        if (run.burst && !run.burst.tracking5) fail(run, "burst day-5 granted vs need " + x.category, run.burst.day5Mean + " vs " + run.burst.day5Need);
        if (x.b1 && !x.b1.pass) fail(run, "sustained 乙1 stock not back ≥ 0.85", JSON.stringify(x.b));
        if (x.b2 && !x.b2.pass) fail(run, "sustained 乙2 backlog > 6 at T1+12", JSON.stringify(x.b));
        if (!x.b3.pass) fail(run, "sustained 乙3 extinct / zero-nectar days", JSON.stringify(x.b3));
        if (x.ledger.mismatch) fail(run, "sustained 乙3 ledger", JSON.stringify(x.ledger.mismatch));
      } else if (run.burst && !injectedNothing && !notApplicable) {
        const x = run.burst;
        if (x.fairness.emptyOver1h || x.fairness.droppedToZero) fail(run, "burst fairness / starved", JSON.stringify(x.fairness));
        if (run.kind === "ripen-to-0") {
          if (!x.down12to17) fail(run, "ripen-to-0 hours 12-17 granted above need", JSON.stringify(x.h12to17));
        } else {
          if (x.needAboveMeanAt !== null && (x.firstRiseOverMeanHours === null || x.firstRiseOverMeanHours === undefined)) fail(run, "burst first rise > 12 h " + x.category, x.needAboveMeanAt);
          if (!x.tracking5) fail(run, "burst day-5 granted vs need " + x.category, x.day5Mean + " vs " + x.day5Need);
        }
      }
      if (run.emergencyCheck) {
        const x = run.emergencyCheck;
        const name = run.kind === "nurse-emergency" ? "nurse" : "forage";
        if (!x.tested) notes.push({ kind: run.kind, id: run.id, what: "emergency not triggered (urgency ≥ 850 not proven): neither pass nor fail", value: JSON.stringify(run.injected) });
        else if (!(x.firstRiseHours !== null && x.firstRiseHours <= limits.emergencyHours) && !x.grantedAtLeastNeed) {
          fail(run, "emergency help " + name, JSON.stringify(x));
        }
      }
      if (run.kind === "near-cap" || run.kind === "overload") {
        if (run.k.k === null) fail(run, "no k lands in the D5 range", JSON.stringify(run.k.tried));
      }
    }
    if (run.grade === "A" && run.kind === "baseline") {
      const legacy = byKey.get("legacy:" + run.id + ":");
      const e = run.economy, l = legacy?.economy;
      if (l) {
        if (e.endPop < limits.popShare * l.endPop) fail(run, "population (end) vs legacy", e.endPop + " / " + l.endPop);
        if (e.popMean < limits.popShare * l.popMean) fail(run, "population (mean) vs legacy", e.popMean + " / " + l.popMean);
        if (e.birthsPerDay < limits.birthShare * l.birthsPerDay) fail(run, "births vs legacy", e.birthsPerDay + " / " + l.birthsPerDay);
        if (l.lowWaterHoursPerDay > 0 && e.lowWaterHoursPerDay > limits.lowWaterFactor * l.lowWaterHoursPerDay) fail(run, "low-water hours vs legacy", e.lowWaterHoursPerDay + " / " + l.lowWaterHoursPerDay);
      }
      if (!(e.honeyMean > 0)) fail(run, "honey mean", e.honeyMean);
      if (e.extinctAtDay !== null) fail(run, "grade A extinct", e.extinctAtDay);
      if (e.waterTimeoutsPerDay > limits.waterTimeoutsPerDay) fail(run, "water timeouts/day", e.waterTimeoutsPerDay);
    }
    if (run.grade === "B" && run.robust) {
      const r = run.robust;
      if (r.ledger) fail(run, "B ledger", JSON.stringify(r.ledger));
      if (!r.deterministic) fail(run, "B determinism", false);
      if (!r.saveLoadEqual || !r.validSave) fail(run, "B save/load", r);
      if (r.checks) for (const [key, value] of Object.entries(r.checks)) if (!value) fail(run, "B check " + key, value);
    }
  }
  // 18.8: exactly one non-emergency reversal day over 4 in the whole matrix, not in a grade A baseline: a known
  // exception (reported with its hourly trace), not a stop. More than one, or in a baseline: kept as failures.
  const reversal = fails.filter((item) => item.what.startsWith("non-emergency reversals "));
  fails.exceptions = [];
  fails.notes = notes;
  fails.notApplicable = notApplicableRuns;
  if (reversal.length === 1 && reversal[0].kind !== "baseline" && /^5 \(1 days\)$/.test(reversal[0].value)) {
    fails.exceptions.push(reversal[0]);
    fails.splice(fails.indexOf(reversal[0]), 1);
  }
  return fails;
}

// ---- driver ----------------------------------------------------------------------------------------------------
async function main() {
  const [outDir, ...rest] = process.argv.slice(2);
  const jobsAt = rest.indexOf("--jobs");
  const parallel = jobsAt >= 0 ? Number(rest[jobsAt + 1]) : 20;
  const onlyAt = rest.indexOf("--only");
  const only = onlyAt >= 0 ? rest[onlyAt + 1].split(",") : null;
  const runsDir = path.join(outDir, "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  const queue = jobList(only);
  const fileOf = (job) => path.join(runsDir, [job.kind, job.id, job.workers ?? ""].join("-") + ".json");
  const todo = queue.filter((job) => !fs.existsSync(fileOf(job)));
  let next = 0, done = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= todo.length) { resolve(); return; }
      const job = todo[next++];
      const child = fork(__filename, ["--child"], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      child.send(job);
      child.on("message", (result) => {
        fs.writeFileSync(fileOf(job), JSON.stringify(result));
        done++;
        if (done % 10 === 0) process.stderr.write(done + "/" + todo.length + " " + Math.round((Date.now() - started) / 1000) + " s\n");
      });
      child.on("exit", (code) => { if (code) process.stderr.write("FAILED " + JSON.stringify(job) + " exit " + code + "\n"); take(); });
    };
    take();
  })));
  const results = queue.map((job) => fs.existsSync(fileOf(job)) ? JSON.parse(fs.readFileSync(fileOf(job), "utf8")) : { ...job, missing: true });
  const fails = judge(results);
  fs.writeFileSync(path.join(outDir, "gate.json"), JSON.stringify({ version: 4, limits, fails, exceptions: fails.exceptions, notes: fails.notes,
    notApplicable: fails.notApplicable, results }, null, 1));
  process.stdout.write("runs " + results.length + ", missing " + results.filter((r) => r.missing).length + ", fails " + fails.length +
    ", not applicable " + fails.notApplicable.length + " (forage-pulse, 09 15.1 #2)\n");
  for (const item of fails.slice(0, 60)) process.stdout.write(JSON.stringify(item) + "\n");
}

if (process.argv.includes("--child")) {
  process.on("message", (job) => { process.send(runJob(job), () => process.exit(0)); });
} else if (require.main === module) {
  main().catch((error) => { console.error(error); process.exit(1); });
}

module.exports = { jobList, runJob, judge, limits, responses };
