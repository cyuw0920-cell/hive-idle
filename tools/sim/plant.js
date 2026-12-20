"use strict";
// GAME-039-A A5: a small synthetic load ("plant") to test the job controller in a CLOSED loop.
//
// One step = one game hour (tick += 50). Each category has one queue of work items: items arrive at a rate the
// scenario sets (with seeded noise), the bees the controller grants serve them first in, first out at RATE items per
// bee-hour, and the controller sees the queue the next hour. Bees die and are replaced, sleep at night and get tired
// as the scenario says. Everything is integer (milli-items) and seeded, so a run replays exactly.
//
// The service rate and the arrival rates below are TEST VALUES, NOT CALIBRATED (06 task sheet A2): they exist to
// exercise the controller's structure, including the build category, whose real work rate is unknown until D.
// They are passed to the controller as parameter overrides and never appear in src/colony-params.js.
const jobs = require("../../src/colony-jobs.js");
const params = require("../../src/colony-params.js");

const hour = params.ticksPerHour;
const hoursPerDay = 24;
const hoursPerYear = 360 * hoursPerDay;
const { categories } = jobs;

// TEST VALUES (非校準值): one item = one bee-hour of work in every category.
const RATE = 1000; // milli-items per bee-hour
const sourceOf = Object.freeze({ forage: "forage.nectar", indoor: "indoor.ripen", nurse: "nurse.larva", build: "build.expansion" });
const testOverrides = Object.freeze({
  jobs: { workPerBee: Object.fromEntries(categories.map((name) => [sourceOf[name], RATE])) },
});
// Balanced load (items per hour = bees busy): 42 of 60 bees, about 78 % of the budget after the 10 % reserve.
const BALANCED = Object.freeze({ forage: 18, indoor: 12, nurse: 8, build: 4 });

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// sin(2π·x) for x in [0, 1) by Bhaskara's approximation (error < 0.2 %): only + − × ÷, so the same bits on every
// Node version (Math.sin may differ in the last bit between engines).
function sinTurn(x) {
  const f = x - Math.floor(x);
  const half = f < 0.5 ? f : f - 0.5;
  const d = half * 180; // degrees within the half turn
  const value = 4 * d * (180 - d) / (40500 - d * (180 - d));
  return f < 0.5 ? value : -value;
}
const scale = (load, factor) => Object.fromEntries(categories.map((name) => [name, load[name] * factor]));
const stepAt = 10 * hoursPerDay; // the step / event hour of the step scenarios (day 10)

// Scenario: { name, load(hour) → items per hour by category, noise (±share), deaths ([min, max] share per day),
//             night (available share by night, 1 = none), urgency(hour, category) → permille, bees }
const scenarios = Object.freeze([
  { name: "const-low", group: "constant", load: () => scale(BALANCED, 0.3) },
  { name: "const-balanced", group: "constant", load: () => BALANCED },
  { name: "const-overload3x", group: "overload", load: () => scale(BALANCED, 3) },
  { name: "step-x2", group: "step", load: (h) => scale(BALANCED, h < stepAt ? 0.3 : 0.6) },
  // ×4 from 0.2 to 0.8 of BALANCED: after the step the load is about 62 % of the budget (a step, not saturation).
  { name: "step-x4", group: "step", load: (h) => scale(BALANCED, h < stepAt ? 0.2 : 0.8) },
  { name: "step-to-0", group: "step", load: (h) => scale(BALANCED, h < stepAt ? 0.6 : 0) },
  // Extra, no threshold: ×4 to 1.2 of BALANCED = 50.4 items per hour against a budget of 54 (near saturation).
  { name: "step-x4-nearcap", group: "step", extra: true, load: (h) => scale(BALANCED, h < stepAt ? 0.3 : 1.2) },
  { name: "seasonal-noise30", group: "noise", noise: 0.3,
    load: (h) => scale(BALANCED, 0.6 * (1 + 0.5 * sinTurn(h / hoursPerYear))) },
  { name: "nurse-burst", group: "burst",
    load: (h) => ({ ...scale(BALANCED, 0.5), nurse: BALANCED.nurse * 0.5 * (h >= stepAt && h < stepAt + 72 ? 6 : 1) }) },
  { name: "build-none", group: "constant", load: () => ({ ...scale(BALANCED, 0.6), build: 0 }) },
  { name: "population-night", group: "population", noise: 0.1, deaths: [0.01, 0.03], night: 0.3,
    load: () => scale(BALANCED, 0.6) },
  { name: "emergency", group: "emergency",
    load: (h) => ({ ...scale(BALANCED, 0.5), nurse: BALANCED.nurse * 0.5 * (h >= stepAt && h < stepAt + 12 ? 3 : 1) }),
    urgency: (h, name) => (name === "nurse" && h >= stepAt && h < stepAt + 12 ? 900 : 300) },
]);

const isNightHour = (h) => { const local = h % hoursPerDay; return local >= 20 || local < 6; };

// run(scenario, { hours, seed, bees, record }) → { rows, metrics }
function run(scenario, { hours = 50 * hoursPerYear, seed = 1, bees: initial = 60, record = true, overrides } = {}) {
  const p = params.values(overrides ?? testOverrides).jobs;
  const rand = random(seed * 7919 + scenario.name.length);
  const noiseRand = random(seed * 104729 + 17);
  let nextId = 1;
  let bees = [];
  for (let i = 0; i < initial; i++) bees.push({ id: nextId++, born: -Math.floor(rand() * 40 * hoursPerDay) });
  // FIFO queues of { hour, milli } with a head index and a running total (an overload backlog grows without bound)
  const queues = Object.fromEntries(categories.map((name) => [name, { items: [], head: 0, total: 0 }]));
  const carry = Object.fromEntries(categories.map((name) => [name, 0]));
  let prev = null;
  const rows = record ? [] : null;
  const acc = newMetrics(scenario);
  for (let h = 0; h < hours; h++) {
    const tick = h * hour;
    // population: once a day, 1–3 % die (the oldest die more often) and as many young bees join
    if (scenario.deaths && h % hoursPerDay === 0 && h) {
      const share = scenario.deaths[0] + (scenario.deaths[1] - scenario.deaths[0]) * rand();
      const deaths = Math.round(bees.length * share);
      for (let i = 0; i < deaths && bees.length; i++) bees.splice(Math.floor(rand() * bees.length), 1);
      for (let i = 0; i < deaths; i++) bees.push({ id: nextId++, born: h });
    }
    // availability: by night only `night` of the bees are awake (a fixed daily draw by id)
    const night = scenario.night && isNightHour(h) ? scenario.night : 1;
    const day = Math.floor(h / hoursPerDay);
    const awake = (bee) => night >= 1 || (jobs.hash32(bee.id, day + 7) % 1000) < night * 1000;
    // arrivals
    const load = scenario.load(h);
    for (const name of categories) {
      let rate = load[name] * 1000;
      if (scenario.noise) rate *= 1 + scenario.noise * (2 * noiseRand() - 1);
      const total = carry[name] + Math.max(0, Math.round(rate));
      carry[name] = 0;
      if (total > 0) { queues[name].items.push({ hour: h, milli: total }); queues[name].total += total; }
    }
    // measure → allocate
    const demands = categories.map((name) => {
      const queue = queues[name];
      const milli = queue.total;
      return {
        source: sourceOf[name], category: name, count: Math.ceil(milli / 1000),
        oldestWaitTicks: queue.head < queue.items.length ? (h - queue.items[queue.head].hour) * hour : null,
        urgency: scenario.urgency ? scenario.urgency(h, name) : (milli ? 300 : 0),
      };
    });
    const list = jobs.withJobs(bees.map((bee) => ({ id: bee.id, age: (h - bee.born) * hour, available: awake(bee) })), prev);
    const result = jobs.allocate({ demands, bees: list, tick, prev, params: p });
    // serve first in, first out
    for (const name of categories) {
      let capacity = result.granted[name] * RATE;
      const queue = queues[name];
      while (capacity > 0 && queue.head < queue.items.length) {
        const item = queue.items[queue.head];
        const take = Math.min(capacity, item.milli);
        item.milli -= take;
        queue.total -= take;
        capacity -= take;
        if (!item.milli) queue.head++;
      }
      if (queue.head > 4096 && queue.head * 2 > queue.items.length) { queue.items = queue.items.slice(queue.head); queue.head = 0; }
    }
    // switches against the previous hour
    let changes = 0, switches = 0;
    if (prev) {
      for (const [id, now] of result.next.jobs) {
        const was = prev.jobs.get(id);
        if (!was || was.job === now.job) continue;
        changes++;
        if (was.job !== null && now.job !== null) switches++;
      }
    }
    const row = {
      h, bees: bees.length, available: result.available, reserve: result.reserve, demand: Object.fromEntries(demands.map((d) => [d.category, d.count])),
      desired: result.desired, granted: result.granted, need: Object.fromEntries(categories.map((name) => [name, result.reasons[name].need])),
      emergency: categories.filter((name) => result.reasons[name].emergency), changes, switches,
      load: Object.fromEntries(categories.map((name) => [name, load[name]])),
    };
    collect(acc, row, h);
    if (rows) rows.push(row);
    prev = result.next;
  }
  return { scenario: scenario.name, hours, seed, rows, metrics: finish(acc, rows) };
}

// ---- metrics (A5 table; thresholds are provisional, calibrated: false) ---------------------------------------
function newMetrics(scenario) {
  return {
    scenario, beeHours: 0, changes: 0, switches: 0, lastChangeHour: -1,
    reversals: Object.fromEntries(categories.map((name) => [name, { sign: 0, byDay: new Map() }])),
    fairness: Object.fromEntries(categories.map((name) => [name, { run: 0, episodes: 0, longest: 0 }])),
    zeroRun: Object.fromEntries(categories.map((name) => [name, { run: 0, longest: 0 }])),
    prevDesired: null, finite: true, withinAvailable: true, grantedWithinDesired: true,
    grantedSum: Object.fromEntries(categories.map((name) => [name, 0])), pressureLoad: Object.fromEntries(categories.map((name) => [name, 0])),
  };
}
function collect(acc, row, h) {
  acc.beeHours += row.bees;
  acc.changes += row.changes;
  acc.switches += row.switches;
  if (row.changes) acc.lastChangeHour = h;
  const sum = categories.reduce((total, name) => total + row.granted[name], 0);
  if (sum > row.available) acc.withinAvailable = false;
  for (const name of categories) {
    if (!Number.isFinite(row.granted[name]) || !Number.isFinite(row.desired[name])) acc.finite = false;
    if (row.granted[name] > row.desired[name]) acc.grantedWithinDesired = false;
    if (acc.prevDesired) {
      const sign = Math.sign(row.desired[name] - acc.prevDesired[name]);
      const rev = acc.reversals[name];
      if (sign && rev.sign && sign !== rev.sign) {
        const day = Math.floor(h / hoursPerDay);
        rev.byDay.set(day, (rev.byDay.get(day) ?? 0) + 1);
      }
      if (sign) rev.sign = sign;
    }
    // fairness: demand, no seat, an idle reserve bee available
    const fair = acc.fairness[name];
    if (row.demand[name] > 0 && row.granted[name] === 0 && row.available - sum > 0) {
      fair.run++;
      fair.longest = Math.max(fair.longest, fair.run);
      if (fair.run === 2) fair.episodes++; // an empty seat lasting more than one hour
    } else fair.run = 0;
    const zero = acc.zeroRun[name];
    if (row.demand[name] > 0 && row.granted[name] === 0) { zero.run++; zero.longest = Math.max(zero.longest, zero.run); } else zero.run = 0;
    acc.grantedSum[name] += row.granted[name];
    acc.pressureLoad[name] += row.load[name];
  }
  acc.prevDesired = row.desired;
}
function finish(acc, rows) {
  const days = rows ? rows.length / hoursPerDay : 0;
  const reversalMax = {};
  const reversalMean = {};
  for (const name of categories) {
    const values = [...acc.reversals[name].byDay.values()];
    reversalMax[name] = values.length ? Math.max(...values) : 0;
    reversalMean[name] = days ? +(values.reduce((a, b) => a + b, 0) / days).toFixed(4) : 0;
  }
  const out = {
    changesPerBeeDay: +(acc.changes / Math.max(1, acc.beeHours / hoursPerDay)).toFixed(4),
    switchesPerBeeDay: +(acc.switches / Math.max(1, acc.beeHours / hoursPerDay)).toFixed(4),
    lastChangeHour: acc.lastChangeHour,
    reversalsMaxPerCategoryDay: reversalMax, reversalsMeanPerCategoryDay: reversalMean,
    fairnessEpisodes: Object.fromEntries(categories.map((name) => [name, acc.fairness[name].episodes])),
    fairnessLongestHours: Object.fromEntries(categories.map((name) => [name, acc.fairness[name].longest])),
    longestZeroWithDemandHours: Object.fromEntries(categories.map((name) => [name, acc.zeroRun[name].longest])),
    checks: { finite: acc.finite, withinAvailable: acc.withinAvailable, grantedWithinDesired: acc.grantedWithinDesired },
  };
  const totalGranted = categories.reduce((sum, name) => sum + acc.grantedSum[name], 0);
  const totalLoad = categories.reduce((sum, name) => sum + acc.pressureLoad[name], 0);
  out.grantedShare = Object.fromEntries(categories.map((name) => [name, totalGranted ? +(acc.grantedSum[name] / totalGranted).toFixed(4) : 0]));
  out.loadShare = Object.fromEntries(categories.map((name) => [name, totalLoad ? +(acc.pressureLoad[name] / totalLoad).toFixed(4) : 0]));
  if (rows && acc.scenario.group === "step") out.step = stepResponse(rows);
  if (rows && (acc.scenario.group === "burst" || acc.scenario.group === "emergency")) out.burst = burstResponse(rows, "nurse");
  if (rows && acc.scenario.group === "constant") out.settle = settle(rows);
  return out;
}

// Constant load: the hour after which no assignment changes any more, and changes per bee-day after it.
function settle(rows) {
  let last = -1;
  for (const row of rows) if (row.changes) last = row.h;
  const after = rows.filter((row) => row.h > last);
  return { settledByHour: last + 1, changesAfter: 0, hoursChecked: after.length };
}

// Step: per category, before = mean granted over the 24 h before the step, after = mean over days 3–5 after it.
function stepResponse(rows) {
  const at = (h) => rows[h];
  const out = {};
  for (const name of categories) {
    const mean = (from, to) => { let s = 0; for (let h = from; h < to; h++) s += at(h).granted[name]; return s / (to - from); };
    const before = mean(stepAt - 24, stepAt);
    const after = mean(stepAt + 72, stepAt + 120);
    const delta = after - before;
    const item = { before: +before.toFixed(2), after: +after.toFixed(2) };
    if (Math.abs(delta) >= 1) {
      const reached = (h) => (at(h).granted[name] - before) / delta;
      let t90 = null;
      for (let h = stepAt; h < stepAt + 72; h++) if (reached(h) >= 0.9) { t90 = h - stepAt; break; }
      item.t90Hours = t90;
      item.reachedAt6h = +reached(stepAt + 6).toFixed(3);
      let peak = 0;
      for (let h = stepAt; h < stepAt + 72; h++) peak = Math.max(peak, (at(h).granted[name] - after) * Math.sign(delta));
      item.overshoot = +peak.toFixed(2);
      item.overshootLimit = +Math.max(1, 0.15 * Math.abs(after)).toFixed(2);
      let firstUp = null;
      for (let h = stepAt; h < stepAt + 24; h++) if ((at(h).granted[name] - at(stepAt - 1).granted[name]) * Math.sign(delta) > 0) { firstUp = h - stepAt; break; }
      item.firstResponseHours = firstUp;
    }
    out[name] = item;
  }
  return out;
}

// A temporary burst in one category: how fast it gets help, how far it rises, and that the others keep a seat.
function burstResponse(rows, name) {
  const before = rows[stepAt - 1].granted[name];
  let firstResponseHours = null, peak = before, peakHour = null;
  for (let h = stepAt; h < stepAt + 72; h++) {
    const value = rows[h].granted[name];
    if (firstResponseHours === null && value > before) firstResponseHours = h - stepAt;
    if (value > peak) { peak = value; peakHour = h - stepAt; }
  }
  let t90Hours = null;
  for (let h = stepAt; h < stepAt + 72; h++) if (rows[h].granted[name] - before >= 0.9 * (peak - before)) { t90Hours = h - stepAt; break; }
  const othersMin = Object.fromEntries(categories.filter((other) => other !== name).map((other) => {
    let low = Infinity;
    for (let h = stepAt; h < stepAt + 72; h++) if (rows[h].demand[other] > 0) low = Math.min(low, rows[h].granted[other]);
    return [other, low === Infinity ? null : low];
  }));
  const backTo = rows[stepAt + 119].granted[name];
  return { category: name, before, peak, peakHour, firstResponseHours, t90Hours, reachedAt6h: peak > before ? +((rows[stepAt + 6].granted[name] - before) / (peak - before)).toFixed(3) : null,
    grantedAfter5Days: backTo, othersMinWhileBurst: othersMin };
}

// newMetrics / collect / finish are shared with the B-1 natural gate (tools/sim/natural.js): one definition of the A5 metrics.
module.exports = { run, scenarios, BALANCED, RATE, testOverrides, stepAt, hoursPerYear, newMetrics, collect, finish };

if (require.main === module) {
  // node tools/sim/plant.js [years=50] [out.json] [scenario…]
  const years = Number(process.argv[2] ?? 50);
  const out = process.argv[3];
  const only = process.argv.slice(4);
  const results = [];
  for (const scenario of scenarios) {
    if (only.length && !only.includes(scenario.name)) continue;
    const started = Date.now();
    const result = run(scenario, { hours: years * hoursPerYear });
    results.push({ scenario: scenario.name, years, metrics: result.metrics,
      // the first 30 days hour by hour (for the time-series figures), then one row a day for the first 2 years
      series: result.rows.filter((row) => row.h < 30 * hoursPerDay || (row.h % hoursPerDay === 0 && row.h < 2 * hoursPerYear)).map((row) =>
        ({ h: row.h, available: row.available, granted: row.granted, desired: row.desired, need: row.need, demand: row.demand })) });
    process.stderr.write(scenario.name + " " + ((Date.now() - started) / 1000).toFixed(1) + " s " + JSON.stringify(result.metrics.checks) + "\n");
  }
  const text = JSON.stringify({ years, rate: RATE, note: "test values, not calibrated", results });
  if (out) require("fs").writeFileSync(out, text); else process.stdout.write(text + "\n");
}
