"use strict";
// GAME-039-A A4: the job controller watching the legacy game (open loop).
//
// Every game hour (tick % 50 === 0) it (a) observes the legacy headcount by category (ColonyJobs.observe),
// (b) measures the demand sources (ColonyJobs.measureAll) and (c) asks the controller how it would allocate.
// The controller's output never goes back into the game: this is observation, not control, and it cannot show
// closed-loop stability (that is tools/sim/plant.js in A and the real stepNatural loop in B).
//
// Zero side effects: everything the shadow keeps (the controller's previous state, the first sighting of pending
// items, the rows) lives in a WeakMap keyed by the state object. Nothing is written to the state or to a save.
// tests/game-039-jobs.test.cjs checks that a run with the shadow leaves a state bit-identical to one without.
const jobs = require("../../src/colony-jobs.js");
const params = require("../../src/colony-params.js");

const { categories } = jobs;

function createShadow({ params: overrides } = {}) {
  const p = params.values(overrides).jobs;
  const sides = new WeakMap();
  const sideOf = (state) => {
    let side = sides.get(state);
    if (!side) sides.set(state, side = { prev: null, firstSeen: null, rows: [], last: null });
    return side;
  };

  function evaluate(state) {
    const side = sideOf(state);
    const tick = state.tick;
    side.firstSeen = jobs.nextFirstSeen(side.firstSeen, jobs.waitKeys(state), tick);
    const demands = jobs.measureAll(state, { firstSeen: side.firstSeen });
    const observed = jobs.observe(state);
    // the same list as withJobs(…) gives, built in one pass
    const held = side.prev?.jobs;
    const bees = new Array(state.bees.length);
    for (let i = 0; i < state.bees.length; i++) {
      const bee = state.bees[i];
      const job = held?.get(bee.id);
      bees[i] = { id: bee.id, age: tick - bee.bornAt, available: jobs.available(state, bee),
        job: job ? job.job : null, jobSince: job ? job.jobSince : null, lastJob: job ? job.lastJob : null };
    }
    const working = Object.fromEntries(categories.map((name) => [name, observed[name]]));
    const result = jobs.allocate({ demands, bees, tick, prev: side.prev, params: p, working });
    let changes = 0;
    let switches = 0;
    if (side.prev) {
      for (const [id, now] of result.next.jobs) {
        const was = side.prev.jobs.get(id);
        if (!was || was.job === now.job) continue;
        changes++;
        if (was.job !== null && now.job !== null) switches++;
      }
    }
    const row = {
      tick, bees: state.bees.length, available: result.available, reserve: result.reserve, observed,
      desired: result.desired, granted: result.granted,
      need: Object.fromEntries(categories.map((name) => [name, result.reasons[name].need])),
      pressure: Object.fromEntries(categories.map((name) => [name, result.reasons[name].pressure])),
      emergency: categories.filter((name) => result.reasons[name].emergency),
      demand: Object.fromEntries(demands.map((demand) => [demand.source, demand.count])),
      changes, switches,
    };
    side.rows.push(row);
    side.prev = result.next;
    side.last = row;
    return row;
  }

  // The two sample fields 039-0 reserved (null without the shadow).
  const jobCounts = (state) => {
    const row = sides.get(state)?.last;
    return row ? { observed: row.observed, granted: row.granted, desired: row.desired, available: row.available } : null;
  };
  const backlogPressure = (state) => {
    const row = sides.get(state)?.last;
    return row ? { pressure: row.pressure, need: row.need, demand: row.demand, emergency: row.emergency } : null;
  };
  return { every: p.evaluateEveryTicks, evaluate, jobCounts, backlogPressure, rows: (state) => sides.get(state)?.rows ?? [] };
}

// Sanity statistics of one shadow run (A4). No pass/fail thresholds: the shadow is open loop.
function report(rows) {
  const hours = rows.length;
  const out = { hours, days: hours / 24, categories: {}, checks: {} };
  const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  for (const name of categories) {
    const observed = rows.map((row) => row.observed[name]);
    const granted = rows.map((row) => row.granted[name]);
    const mo = mean(observed);
    const mg = mean(granted);
    let cov = 0, vo = 0, vg = 0, reversals = 0, lastSign = 0;
    for (let i = 0; i < hours; i++) {
      cov += (observed[i] - mo) * (granted[i] - mg);
      vo += (observed[i] - mo) ** 2;
      vg += (granted[i] - mg) ** 2;
      if (i) {
        const sign = Math.sign(rows[i].desired[name] - rows[i - 1].desired[name]);
        if (sign && lastSign && sign !== lastSign) reversals++;
        if (sign) lastSign = sign;
      }
    }
    out.categories[name] = {
      observedMean: +mo.toFixed(3), grantedMean: +mg.toFixed(3), desiredMean: +mean(rows.map((row) => row.desired[name])).toFixed(3),
      needMean: +mean(rows.map((row) => row.need[name])).toFixed(3),
      meanAbsDiff: +mean(observed.map((value, i) => Math.abs(value - granted[i]))).toFixed(3),
      correlation: vo > 0 && vg > 0 ? +(cov / Math.sqrt(vo * vg)).toFixed(3) : null,
      underSupplyShare: +(observed.filter((value, i) => granted[i] < value).length / Math.max(1, hours)).toFixed(4),
      reversalsPerDay: +(reversals / Math.max(1, hours / 24)).toFixed(3),
    };
  }
  const beeDays = rows.reduce((sum, row) => sum + row.bees, 0) / 24;
  out.changesPerBeeDay = +(rows.reduce((sum, row) => sum + row.changes, 0) / Math.max(1, beeDays)).toFixed(4);
  out.switchesPerBeeDay = +(rows.reduce((sum, row) => sum + row.switches, 0) / Math.max(1, beeDays)).toFixed(4);
  out.reserveMean = +mean(rows.map((row) => row.available - categories.reduce((sum, name) => sum + row.granted[name], 0))).toFixed(3);
  out.emergencyShare = +(rows.filter((row) => row.emergency.length).length / Math.max(1, hours)).toFixed(4);
  const finite = (value) => (typeof value === "number" ? Number.isFinite(value)
    : !value || typeof value !== "object" || Object.values(value).every(finite));
  out.checks.finite = rows.every(finite);
  out.checks.withinAvailable = rows.every((row) => categories.reduce((sum, name) => sum + row.granted[name], 0) <= row.available);
  out.checks.grantedWithinDesired = rows.every((row) => categories.every((name) => row.granted[name] <= row.desired[name]));
  return out;
}

module.exports = { createShadow, report };

// node tools/sim/shadow.js <out.json> [days=360] [start…]   (default: F1, F2 and the 20 synthetic starts)
if (require.main === module) {
  const { simulate } = require("./sim.js");
  const { startIds } = require("./lib.js");
  const out = process.argv[2];
  const days = Number(process.argv[3] ?? 360);
  const only = process.argv.slice(4);
  const results = [];
  for (const id of only.length ? only : startIds) {
    const started = Date.now();
    const shadow = createShadow();
    const result = simulate({ start: id, ticks: days * params.ticksPerDay, every: params.ticksPerDay, shadow });
    results.push({ start: id, days, summary: result.summary, shadow: result.shadow,
      daily: result.samples.map((sample) => ({ day: sample.day, jobCounts: sample.jobCounts })) });
    process.stderr.write(id + " " + ((Date.now() - started) / 1000).toFixed(1) + " s " + JSON.stringify(result.shadow.checks) + "\n");
  }
  const text = JSON.stringify({ days, note: "open-loop observation of the legacy rules; no pass/fail thresholds", results });
  if (out) require("fs").writeFileSync(out, text); else process.stdout.write(text + "\n");
}
