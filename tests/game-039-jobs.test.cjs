"use strict";
// GAME-039-A: the job controller (src/colony-jobs.js), its shadow on the legacy game (tools/sim/shadow.js) and the
// synthetic closed loop (tools/sim/plant.js). Nothing here touches the game path: colony-jobs.js is not loaded by
// index.html, and the shadow leaves the state bit-identical.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const jobs = require("../src/colony-jobs.js");
const params = require("../src/colony-params.js");
const colony = require("../src/colony.js");
const { start: startOf } = require("../tools/sim/lib.js");
const { createShadow } = require("../tools/sim/shadow.js");
const plant = require("../tools/sim/plant.js");

const root = path.join(__dirname, "..");
const hour = params.ticksPerHour;
const { categories } = jobs;
const P = params.defaults.jobs;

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

// A random allocation input: bees with ages, availability and previous jobs, and demands on every source.
function caseOf(seed, { bees: count = 1 + (seed % 90), emergency = false } = {}) {
  const next = random(seed);
  const pick = (n) => Math.floor(next() * n);
  const bees = [];
  for (let i = 0; i < count; i++) {
    const job = next() < 0.5 ? categories[pick(4)] : null;
    bees.push({ id: 1 + i * 3 + pick(3), age: pick(40 * params.ticksPerDay), available: next() < 0.8,
      job, jobSince: job ? pick(2000) : null, lastJob: job ?? (next() < 0.3 ? categories[pick(4)] : null) });
  }
  const demands = jobs.sources.map((source) => ({
    source: source.name, category: source.category, count: next() < 0.25 ? 0 : pick(seed % 3 ? 30 : 400),
    oldestWaitTicks: next() < 0.3 ? null : pick(3000), urgency: emergency && next() < 0.3 ? 900 : pick(800),
  }));
  return { demands, bees, tick: 2000 + pick(50) * hour };
}
const shuffled = (list, seed) => {
  const next = random(seed);
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
};
const plainOf = (result) => JSON.stringify({ desired: result.desired, granted: result.granted, reserve: result.reserve,
  assignment: [...result.assignment], jobs: [...result.next.jobs], categories: result.next.categories });
const sum = (object) => categories.reduce((total, name) => total + object[name], 0);

test("039-A property 1: allocate is deterministic and does not depend on the order of bees or demands", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const input = caseOf(seed, { emergency: seed % 5 === 0 });
    const a = jobs.allocate(input);
    const b = jobs.allocate({ ...input, bees: shuffled(input.bees, seed + 1), demands: shuffled(input.demands, seed + 2) });
    const c = jobs.allocate(structuredClone(input));
    assert.equal(plainOf(a), plainOf(b), "seed " + seed);
    assert.equal(plainOf(a), plainOf(c), "seed " + seed);
  }
});

test("039-A property 2: granted ≤ available bees and granted ≤ desired; only available bees get a job", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const input = caseOf(seed, { emergency: seed % 4 === 0 });
    const result = jobs.allocate(input);
    const available = input.bees.filter((bee) => bee.available).length;
    assert.equal(result.available, available);
    assert.ok(sum(result.granted) <= available, "seed " + seed);
    for (const name of categories) assert.ok(result.granted[name] <= result.desired[name], seed + " " + name);
    const byId = new Map(input.bees.map((bee) => [bee.id, bee]));
    for (const [id, job] of result.assignment) if (job !== null) assert.ok(byId.get(id).available, "seed " + seed);
  }
});

test("039-A property 2: availability uses the legacy rule (awake and stamina ≥ Colony.lowAt)", () => {
  const state = startOf("F1");
  for (const bee of state.bees) {
    const expected = bee.phase !== "sleep" && colony.staminaOf(bee) >= colony.lowAt(state.tick);
    assert.equal(jobs.available(state, bee), expected);
  }
});

test("039-A property 3: 10 % of the available bees stay in reserve unless there is an emergency", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const input = caseOf(seed, { bees: 40 + (seed % 60) });
    for (const demand of input.demands) { demand.urgency = 100; demand.count = 500; } // far more work than bees
    const result = jobs.allocate(input);
    const available = input.bees.filter((bee) => bee.available).length;
    const reserve = Math.min(Math.ceil(available * P.reserveShare / 1000), available - 4);
    assert.equal(result.reserve, reserve, "seed " + seed);
    // a fairness seat (property 4) may come out of the reserve, nothing else may
    const fairness = categories.filter((name) => result.reasons[name].limits.includes("fairness")).length;
    assert.ok(sum(result.granted) <= available - reserve + fairness, "seed " + seed);
    input.demands[0].urgency = 900;
    assert.equal(jobs.allocate(input).reserve, 0, "an emergency releases the reserve");
  }
});

test("039-A property 4: every category with demand gets at least one seat while there are enough bees", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const input = caseOf(seed, { bees: 20 + (seed % 50) });
    for (const demand of input.demands) demand.count = demand.source === "forage.nectar" ? 100000 : 0;
    input.demands.find((d) => d.source === "build.expansion").count = 1;
    input.demands.find((d) => d.source === "nurse.larva").count = 1;
    input.demands.find((d) => d.source === "indoor.ripen").count = 1;
    for (const bee of input.bees) bee.available = true;
    const result = jobs.allocate(input);
    for (const name of categories) assert.ok(result.granted[name] >= 1, seed + " " + name + " " + JSON.stringify(result.granted));
  }
});

test("039-A property 5: pressure is an integer and capped", () => {
  const input = caseOf(7, { bees: 30 });
  for (const demand of input.demands) { demand.count = 1e12; demand.oldestWaitTicks = 1e12; }
  const result = jobs.allocate(input);
  for (const name of categories) {
    const pressure = result.reasons[name].pressure;
    assert.ok(Number.isSafeInteger(pressure) && pressure >= 0 && pressure <= P.pressureCap, name + " " + pressure);
  }
});

test("039-A property 6: targets move at most max(1, ⌈5 % × bees⌉) per hour and ignore ±1, except in an emergency", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const input = caseOf(seed, { bees: 60 });
    for (const bee of input.bees) bee.available = true;
    for (const demand of input.demands) { demand.count = 2; demand.urgency = 100; }
    const first = jobs.allocate(input);
    for (const demand of input.demands) demand.count = demand.category === "forage" ? 5000 : 2;
    const second = jobs.allocate({ ...input, tick: input.tick + hour, prev: first.next });
    const step = Math.max(1, Math.ceil(60 * P.slewPerHour / 1000));
    for (const name of categories) assert.ok(Math.abs(second.desired[name] - first.desired[name]) <= step, seed + " " + name);
    // a change of one bee is held by the dead band
    for (const demand of input.demands) demand.count = 2;
    const third = jobs.allocate({ ...input, tick: input.tick + 2 * hour, prev: first.next });
    for (const name of categories) assert.ok(Math.abs(third.desired[name] - first.desired[name]) <= step, seed + " " + name);
    // an emergency may rise at once
    for (const demand of input.demands) if (demand.category === "nurse") { demand.count = 30; demand.urgency = 900; }
    const urgent = jobs.allocate({ ...input, tick: input.tick + hour, prev: first.next });
    assert.ok(urgent.desired.nurse > first.desired.nurse + step, "seed " + seed + " " + urgent.desired.nurse);
  }
});

test("039-A property 7: a bee keeps its job for minDwell ticks unless there is an emergency", () => {
  const bees = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, age: i * 1000, available: true, job: "forage", jobSince: 1000, lastJob: "forage" }));
  const demands = [{ source: "nurse.larva", category: "nurse", count: 15, oldestWaitTicks: 0, urgency: 300 }];
  const early = jobs.allocate({ demands, bees, tick: 1000 + P.minDwellTicks - hour });
  const moved = [...early.assignment].filter(([, job]) => job === "nurse").length;
  assert.ok(moved <= 1, "only the fairness seat may move before minDwell (" + moved + ")");
  const late = jobs.allocate({ demands, bees, tick: 1000 + P.minDwellTicks });
  assert.ok([...late.assignment].filter(([, job]) => job === "nurse").length > 1);
  const urgent = jobs.allocate({ demands: [{ ...demands[0], urgency: 900 }], bees, tick: 1000 + hour });
  assert.ok([...urgent.assignment].filter(([, job]) => job === "nurse").length > 1);
});

test("039-A property 8: the ranking is stable over time (no time salt) and incumbents come first", () => {
  const input = caseOf(11, { bees: 50 });
  const a = jobs.allocate(input);
  const b = jobs.allocate({ ...input, tick: input.tick + 37 * hour });
  for (const name of categories) assert.deepEqual(a.order[name], b.order[name], name);
  for (const name of categories) {
    const mine = input.bees.filter((bee) => bee.available && bee.job === name).length;
    const head = a.order[name].slice(0, mine);
    const byId = new Map(input.bees.map((bee) => [bee.id, bee]));
    assert.ok(head.every((id) => byId.get(id).job === name), name);
  }
  assert.equal(jobs.score({ id: 5, age: 100 }, "forage"), jobs.score({ id: 5, age: 100 }, "forage"));
});

test("039-A property 9: evaluation is once a game hour", () => {
  assert.equal(P.evaluateEveryTicks, hour);
  assert.ok(jobs.shouldEvaluate(0) && jobs.shouldEvaluate(hour * 7));
  assert.ok(!jobs.shouldEvaluate(1) && !jobs.shouldEvaluate(hour - 1));
});

test("039-A property 10: edge cases give finite results and no crash", () => {
  const finite = (result) => categories.every((name) => Number.isSafeInteger(result.desired[name]) && Number.isSafeInteger(result.granted[name]));
  const demands = caseOf(3).demands;
  const many = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, age: i * 500, available: true }));
  const cases = [
    { name: "no bees", input: { demands, bees: [], tick: 0 } },
    { name: "all asleep", input: { demands, bees: many.map((bee) => ({ ...bee, available: false })), tick: 0 } },
    { name: "no demand", input: { demands: [], bees: many, tick: 0 } },
    { name: "zero counts", input: { demands: demands.map((d) => ({ ...d, count: 0 })), bees: many, tick: 0 } },
    { name: "one category far beyond the bees", input: { demands: [{ source: "forage.nectar", category: "forage", count: 1e15, oldestWaitTicks: 1e15, urgency: 1e9 }], bees: many, tick: 0 } },
    { name: "bad numbers", input: { demands: [{ source: "nurse.larva", category: "nurse", count: NaN, oldestWaitTicks: -5, urgency: Infinity }], bees: many, tick: 0 } },
  ];
  for (const { name, input } of cases) {
    let result = jobs.allocate(input);
    assert.ok(finite(result), name);
    for (let h = 1; h <= 30; h++) { result = jobs.allocate({ ...input, bees: jobs.withJobs(input.bees, result.next), tick: h * hour, prev: result.next }); assert.ok(finite(result), name + " h" + h); }
  }
  // all tired: the legacy rule on a real state
  const state = startOf("F2");
  for (const bee of state.bees) bee.stamina = 0;
  const bees = state.bees.map((bee) => ({ id: bee.id, age: 0, available: jobs.available(state, bee) }));
  assert.ok(bees.every((bee) => !bee.available));
  const result = jobs.allocate({ demands: jobs.measureAll(state, {}), bees, tick: state.tick });
  assert.equal(sum(result.granted), 0);
  assert.throws(() => jobs.allocate({ demands: [{ source: "x", category: "nope", count: 1 }], bees: [], tick: 0 }), /unknown category/);
});

// ---- demand sources against the code ------------------------------------------------------------------------
test("039-A sources: every source measures a real state purely (no change to the state, same answer twice)", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const state = startOf(id);
    const before = JSON.stringify(state);
    const first = jobs.measureAll(state, { firstSeen: jobs.nextFirstSeen(null, jobs.waitKeys(state), state.tick) });
    const second = jobs.measureAll(state, { firstSeen: jobs.nextFirstSeen(null, jobs.waitKeys(state), state.tick) });
    assert.equal(JSON.stringify(state), before, id);
    assert.deepEqual(first, second, id);
    assert.deepEqual(first.map((d) => d.source).sort(), jobs.sources.map((s) => s.name).sort());
    for (const demand of first) {
      assert.ok(categories.includes(demand.category), demand.source);
      assert.ok(Number.isSafeInteger(demand.count) && demand.count >= 0, id + " " + demand.source + " " + demand.count);
      assert.ok(demand.oldestWaitTicks === null || Number.isSafeInteger(demand.oldestWaitTicks), demand.source);
    }
  }
});

test("039-A sources: the counts follow the legacy definitions", () => {
  const storage = require("../src/hive-storage.js");
  const nursery = require("../src/nursery.js");
  const state = startOf("F1");
  const by = Object.fromEntries(jobs.measureAll(state, {}).map((d) => [d.source, d]));
  assert.equal(by["indoor.ripen"].count, state.stores.filter((room) => storage.processable(room)).length);
  assert.equal(by["indoor.water"].count, state.bees.filter((bee) => bee.phase === "unload" && (bee.cargo ?? 0) > 0).length);
  assert.equal(by["nurse.larva"].count, (state.brood ?? []).filter((young) => nursery.feedingDue(young, state.tick)).length);
  assert.ok(by["build.expansion"].count === 0 || by["build.expansion"].count === 1);
});

test("039-A observe: the legacy phase map covers every bee once", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const state = startOf(id);
    const observed = jobs.observe(state);
    assert.equal(Object.values(observed).reduce((a, b) => a + b, 0), state.bees.length, id);
    assert.equal(observed.build, 0, "legacy has no build job");
  }
  assert.equal(jobs.observeBee({ phase: "sleep", sleep: { outside: true } }), "forage");
  assert.equal(jobs.observeBee({ phase: "sleep" }), "sleep");
  assert.equal(jobs.observeBee({ phase: "haul", haul: { role: "queen" } }), "nurse");
  assert.equal(jobs.observeBee({ phase: "rest" }), "reserve");
});

// ---- params -------------------------------------------------------------------------------------------------
test("039-A params: the jobs group is integer, documented, and the unknown-key check covers its new keys", () => {
  const defs = params.definitions.jobs;
  for (const [key, def] of Object.entries(defs)) {
    if (def && typeof def === "object" && "value" in def) {
      assert.ok(def.value === null || Number.isSafeInteger(def.value), key);
      assert.ok(typeof def.calibrated === "boolean", key);
    }
  }
  for (const source of jobs.sources) assert.ok(Object.hasOwn(params.defaults.jobs.workPerBee, source.name), source.name);
  assert.equal(params.defaults.jobs.workPerBee["build.expansion"], null, "build is not calibrated before D");
  assert.equal(params.values({ jobs: { workPerBee: { "forage.nectar": 1000 } } }).jobs.workPerBee["forage.nectar"], 1000);
  assert.throws(() => params.values({ jobs: { nope: 1 } }), /unknown colony param/);
  assert.throws(() => params.values({ jobs: { workPerBee: { nope: 1 } } }), /unknown colony param jobs\.workPerBee\.nope/);
  assert.throws(() => params.values({ jobs: { urgencyWeight: { nope: 1 } } }), /unknown colony param/);
  assert.equal(params.paramsVersion, 1);
});

// ---- not on the game path -----------------------------------------------------------------------------------
test("039-A: index.html and the service worker do not load colony-jobs, the shadow or the plant", () => {
  const files = ["index.html", ...fs.readdirSync(root).filter((name) => /^(sw|service-worker).*\.js$/.test(name))];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(!/colony-jobs|shadow\.js|plant\.js/.test(text), file);
  }
  // B-1 (07 任務單 D3): colony.js may reach colony-jobs only through the lazy jobsOf() (as paramsOf()), and only from
  // the natural rules; no other game file may name it.
  for (const file of fs.readdirSync(path.join(root, "src"))) {
    if (file === "colony-jobs.js" || file === "colony.js") continue;
    assert.ok(!/require\(["'][^"']*colony-jobs|ColonyJobs/.test(fs.readFileSync(path.join(root, "src", file), "utf8")), file);
  }
  const source = fs.readFileSync(path.join(root, "src", "colony.js"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!/ColonyJobs/.test(source), "colony.js never reads a ColonyJobs global");
  assert.equal(source.match(/require\("\.\/colony-jobs\.js"\)/g).length, 1, "one require of colony-jobs");
  assert.match(source, /const jobsOf = \(\) => colonyJobs \?\?= typeof module === "object" \? require\("\.\/colony-jobs\.js"\)/);
  const natural = new Set(["advanceWorkersNatural", "evaluateJobs", "rankJobs", "upgradeToNatural"]);
  const callers = new Set();
  for (const match of source.matchAll(/jobsOf\(\)/g)) {
    const before = source.slice(0, match.index);
    if (/const jobsOf = \($/.test(before.slice(-17))) continue; // the definition itself
    callers.add([...before.matchAll(/\n {2}function (\w+)\(/g)].pop()[1]);
  }
  assert.deepEqual([...callers].filter((name) => !natural.has(name)), [], "jobsOf() only on the natural path: " + [...callers]);
});

test("B-1 (D3): in the browser (no module) the natural rules cannot start: no colony-jobs, upgrade and natural step throw", () => {
  const vm = require("node:vm");
  const context = vm.createContext({ console, Math, structuredClone });
  context.globalThis = context;
  for (const file of ["hive-space.js", "comb-walk.js", "nursery.js", "weather.js", "hive-storage.js", "colony-params.js", "colony.js", "world-time.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, "src", file), "utf8"), context, { filename: file });
  }
  const Colony = context.Colony;
  assert.equal(typeof Colony?.advance, "function");
  assert.equal(context.ColonyJobs, undefined);
  const legacy = Colony.advance(Colony.initialState(7), 200); // the legacy rules still run in the page
  assert.equal(legacy.rulesVersion ?? 1, 1);
  assert.throws(() => Colony.upgradeToNatural(Colony.advance(Colony.initialState(7), 6000)), /tools\/sim and tests only/);
  const natural = require("../src/colony.js").upgradeToNatural(require("../tools/sim/lib.js").start("F2"));
  assert.throws(() => Colony.advance(JSON.parse(JSON.stringify(natural)), 50), /tools\/sim and tests only/);
});

// ---- the shadow -------------------------------------------------------------------------------------------
// The state after `ticks`, advanced hour by hour, with or without the shadow evaluating at each hour.
function runState(id, ticks, shadow) {
  const state = startOf(id);
  const end = state.tick + ticks;
  while (state.tick < end && !state.ended) {
    const piece = Math.min(end - state.tick, hour - (state.tick % hour));
    colony.advance(state, piece);
    if (shadow && state.tick % hour === 0) shadow.evaluate(state);
  }
  return state;
}
const digest = (state) => crypto.createHash("sha256").update(JSON.stringify(state)).digest("hex");

for (const id of ["F1", "F2", "S7", "S2024"]) {
  test("039-A shadow: zero side effects on " + id + " × 48,000 ticks (the state is bit-identical)", () => {
    const shadow = createShadow();
    const plain = runState(id, 48000, null);
    const watched = runState(id, 48000, shadow);
    assert.equal(digest(watched), digest(plain));
    const rows = shadow.rows(watched);
    assert.ok(rows.length >= 900, "the shadow ran every hour (" + rows.length + ")");
    const report = require("../tools/sim/shadow.js").report(rows);
    assert.deepEqual(report.checks, { finite: true, withinAvailable: true, grantedWithinDesired: true });
  });
}

// sha256 of tools/sim/run.js output at d9955a6 (before 039-A): without --shadow it must not change by a byte.
// (F2 --every 600: f534e5953f9a…fef23 and S7: 3271fd2e8f0e…34855 were checked by hand in the 039-A report.)
const runReference = [
  [["--start", "F1", "--ticks", "48000"], "5beb16f39aab1ced350eafa4975675f0ef84b78987c19acf9678ca8f6cfa95b7"],
  [["--start", "S2024", "--ticks", "12000", "--every", "50"], "c96a7d39dffe75d7bcb93e38ef4d625433b488f537773897bcdba81f72b430b0"],
];
test("039-A sim: output without --shadow is byte-identical to before 039-A; --shadow adds jobCounts", () => {
  for (const [args, expected] of runReference) {
    const out = execFileSync(process.execPath, [path.join(root, "tools", "sim", "run.js"), ...args], { cwd: root, maxBuffer: 1 << 28 });
    const hash = crypto.createHash("sha256").update(out).digest("hex");
    assert.equal(hash, expected, args.join(" "));
  }
  const out = JSON.parse(execFileSync(process.execPath, [path.join(root, "tools", "sim", "run.js"), "--start", "F2", "--ticks", "2400", "--shadow"], { cwd: root }));
  assert.equal(out.input.shadow, true);
  assert.ok(out.samples.at(-1).jobCounts && Number.isSafeInteger(out.samples.at(-1).jobCounts.granted.forage));
  assert.ok(out.samples.at(-1).backlogPressure);
  assert.deepEqual(out.shadow.checks, { finite: true, withinAvailable: true, grantedWithinDesired: true });
});

// ---- the plant (closed loop) --------------------------------------------------------------------------------
test("039-A plant: one year of each scenario is finite, within the available bees and replays exactly", () => {
  for (const scenario of plant.scenarios) {
    const a = plant.run(scenario, { hours: 60 * 24 });
    const b = plant.run(scenario, { hours: 60 * 24 });
    assert.deepEqual(a.metrics, b.metrics, scenario.name);
    assert.deepEqual(a.metrics.checks, { finite: true, withinAvailable: true, grantedWithinDesired: true }, scenario.name);
    assert.ok(Object.values(a.metrics.fairnessEpisodes).every((n) => n === 0), scenario.name);
  }
});

test("039-A plant: constant loads settle with no change of job; steps meet the provisional thresholds", () => {
  const byName = Object.fromEntries(plant.scenarios.map((s) => [s.name, s]));
  for (const name of ["const-low", "const-balanced", "build-none"]) {
    const { metrics } = plant.run(byName[name], { hours: 30 * 24 });
    assert.ok(metrics.settle.settledByHour <= 24, name + " " + metrics.settle.settledByHour);
  }
  for (const name of ["step-x2", "step-x4", "step-to-0", "step-x4-nearcap"]) {
    const { metrics } = plant.run(byName[name], { hours: 30 * 24 });
    for (const [category, item] of Object.entries(metrics.step)) {
      if (item.t90Hours === undefined) continue;
      assert.ok(item.t90Hours !== null && item.t90Hours <= 12, name + " " + category + " t90 " + item.t90Hours);
      assert.ok(item.overshoot <= item.overshootLimit, name + " " + category + " overshoot " + item.overshoot);
    }
  }
  const { metrics } = plant.run(byName.emergency, { hours: 30 * 24 });
  assert.ok(metrics.burst.firstResponseHours <= 1, "emergency help within one hour");
});

// 039-A rework (06 任務單第九節): hold and slew act on the final target, and the overload split follows need.
// A previous controller state in which every category changed direction one hour ago.
function heldPrev(tick, desired, direction) {
  return { tick: tick - hour, jobs: new Map(), categories: Object.fromEntries(categories.map((name) => [name, {
    work: desired[name] * 1000, inflow: desired[name] * 1000, desired: desired[name], granted: desired[name],
    direction: direction[name], turnedAt: tick - hour }])) };
}
function beesFor(desired, extra) {
  const bees = [];
  let id = 1;
  for (const name of categories) for (let i = 0; i < desired[name]; i++) bees.push({ id: id++, age: id * 500, available: true, job: name, jobSince: 0, lastJob: name });
  for (let i = 0; i < extra; i++) bees.push({ id: id++, age: id * 500, available: true, job: null, jobSince: null, lastJob: null });
  return bees;
}
const overloaded = (nurse) => [
  { source: "forage.nectar", category: "forage", count: 100000, oldestWaitTicks: 0, urgency: 100 },
  { source: "indoor.ripen", category: "indoor", count: 100000, oldestWaitTicks: 0, urgency: 100 },
  { source: "build.expansion", category: "build", count: 100, oldestWaitTicks: 0, urgency: 100 },
  ...(nurse ? [{ source: "nurse.larva", category: "nurse", ...nurse }] : []),
];

test("039-A rework: an emergency starts help within one game hour even when its category is held falling", () => {
  const tick = 100 * hour;
  const desired = { forage: 20, indoor: 20, nurse: 6, build: 5 };
  const prev = heldPrev(tick, desired, { forage: 1, indoor: 1, nurse: -1, build: 1 }); // everyone inside the hold
  const bees = beesFor(desired, 9);
  const calm = jobs.allocate({ demands: overloaded({ count: 6, oldestWaitTicks: 0, urgency: 100 }), bees, tick, prev });
  assert.ok(calm.desired.nurse <= desired.nurse, "without an emergency the falling nurse target may not turn up: " + calm.desired.nurse);
  const urgent = jobs.allocate({ demands: overloaded({ count: 400, oldestWaitTicks: 0, urgency: 900 }), bees, tick, prev });
  assert.ok(urgent.desired.nurse > desired.nurse && urgent.granted.nurse > desired.nurse,
    "nurse " + urgent.desired.nurse + "/" + urgent.granted.nurse);
});

test("039-A rework: the fairness seat is not blocked by the hold, even when every other category is held rising", () => {
  const tick = 100 * hour;
  const desired = { forage: 20, indoor: 18, nurse: 16, build: 0 };
  const prev = heldPrev(tick, desired, { forage: 1, indoor: 1, nurse: 1, build: 0 });
  const bees = beesFor(desired, 6);
  const demands = overloaded({ count: 100000, oldestWaitTicks: 0, urgency: 100 });
  demands.find((d) => d.category === "build").count = 1;
  const result = jobs.allocate({ demands, bees, tick, prev });
  assert.ok(result.desired.build >= 1 && result.granted.build >= 1, JSON.stringify(result.granted));
  for (const name of categories) assert.ok(result.granted[name] <= result.desired[name], name);
  assert.ok(sum(result.desired) <= result.planBudget, "the target still fits the planning budget");
});

test("039-A rework: trimming to the budget does not reverse a category held rising while a legal cut exists", () => {
  const tick = 100 * hour;
  const desired = { forage: 20, indoor: 20, nurse: 10, build: 4 };
  const prev = heldPrev(tick, desired, { forage: 1, indoor: -1, nurse: 1, build: 1 });
  const bees = beesFor(desired, 6);
  const result = jobs.allocate({ demands: overloaded({ count: 100000, oldestWaitTicks: 0, urgency: 100 }), bees, tick, prev });
  for (const name of ["forage", "nurse", "build"]) {
    if (result.reasons[name].limits.includes("forced")) continue;
    assert.ok(result.desired[name] >= desired[name], name + " reversed: " + result.desired[name]);
  }
  const step = Math.max(1, Math.ceil(bees.length * P.slewPerHour / 1000));
  for (const name of categories) {
    if (result.reasons[name].limits.includes("forced")) continue;
    assert.ok(result.desired[name] >= desired[name] - step, name + " fell faster than the slew");
  }
});

test("039-A rework: in overload the seats follow need, not the instantaneous pressure", () => {
  const bees = beesFor({ forage: 0, indoor: 0, nurse: 0, build: 0 }, 40);
  const tick = 100 * hour;
  const demands = overloaded({ count: 100000, oldestWaitTicks: 0, urgency: 100 });
  const base = jobs.allocate({ demands, bees, tick });
  // the same work, but forage waiting long: its pressure is five times higher, its need is the same
  const waiting = demands.map((d) => (d.category === "forage" ? { ...d, oldestWaitTicks: 1e9 } : d));
  const late = jobs.allocate({ demands: waiting, bees, tick });
  assert.ok(late.reasons.forage.pressure > 2 * base.reasons.forage.pressure);
  for (const name of categories) assert.ok(Math.abs(late.desired[name] - base.desired[name]) <= 1, name + " " + base.desired[name] + " → " + late.desired[name]);
});

test("039-A rework: near-cap ×4 meets reversal and overshoot thresholds over a year", () => {
  const scenario = plant.scenarios.find((s) => s.name === "step-x4-nearcap");
  const { metrics } = plant.run(scenario, { hours: plant.hoursPerYear });
  for (const name of categories) assert.ok(metrics.reversalsMaxPerCategoryDay[name] <= 4, name + " reversals " + metrics.reversalsMaxPerCategoryDay[name]);
});

// B-1 R1 (A controller fix, 07 任務單 15.2): the real sequence found in the B-1 closed loop. A category falls to 0
// seats (direction −1, inside the reversal hold), and work for it appears the next hour: the hold must keep one seat.
function fellToZero(tick) {
  const desired = { forage: 10, indoor: 8, nurse: 0, build: 0 };
  return { desired, prev: heldPrev(tick, desired, { forage: 1, indoor: 1, nurse: -1, build: 0 }), bees: beesFor(desired, 20) };
}
const nurseLoad = (nurse) => [
  { source: "forage.nectar", category: "forage", count: 10 * 785, oldestWaitTicks: 0, urgency: 100 },
  { source: "indoor.ripen", category: "indoor", count: 8 * 167, oldestWaitTicks: 0, urgency: 100 },
  { source: "nurse.queen", category: "nurse", ...nurse },
];

test("B-1 R1: a category held falling at 0 seats gets one seat at the first evaluation after work appears", () => {
  const tick = 100 * hour;
  const { prev, bees } = fellToZero(tick);
  const result = jobs.allocate({ demands: nurseLoad({ count: 18, oldestWaitTicks: 0, urgency: 100 }), bees, tick, prev });
  assert.ok(result.reasons.nurse.limits.includes("hold"), "the case is inside the hold: " + JSON.stringify(result.reasons.nurse));
  assert.ok(result.desired.nurse >= 1 && result.granted.nurse >= 1, "nurse " + result.desired.nurse + "/" + result.granted.nurse);
  assert.ok(result.desired.nurse <= 1, "the hold still holds: one seat, not the whole rise (" + result.desired.nurse + ")");
});

test("B-1 R1: an emergency is not affected by the one-seat floor (it rises past the hold at once)", () => {
  const tick = 100 * hour;
  const { prev, bees } = fellToZero(tick);
  const result = jobs.allocate({ demands: nurseLoad({ count: 400, oldestWaitTicks: 0, urgency: 900 }), bees, tick, prev });
  assert.ok(result.reasons.nurse.emergency, "the nurse demand is an emergency");
  assert.ok(!result.reasons.nurse.limits.includes("hold"), JSON.stringify(result.reasons.nurse));
  assert.ok(result.desired.nurse > 1 && result.granted.nurse > 1, "nurse " + result.desired.nurse + "/" + result.granted.nurse);
});

// B-1 R5 (A controller change, 07 任務單 16.2): an optional per-category inflowSmoothing. Absent (the A default and
// the plant) changes nothing; a value applies to its category only.
test("B-1 R5: per-category inflowSmoothing is optional and applies to its category only", () => {
  const tick = 100 * hour;
  const desired = { forage: 10, indoor: 8, nurse: 3, build: 0 };
  const prev = heldPrev(tick, desired, { forage: 1, indoor: 1, nurse: 1, build: 0 });
  const bees = beesFor(desired, 20);
  const demands = nurseLoad({ count: 18, oldestWaitTicks: 0, urgency: 100 });
  const base = jobs.allocate({ demands, bees, tick, prev });
  const same = jobs.allocate({ demands, bees, tick, prev, params: { ...P, inflowSmoothingByCategory: {} } });
  assert.deepStrictEqual(same.next.categories, base.next.categories, "an empty override is the default");
  const slow = jobs.allocate({ demands, bees, tick, prev, params: { ...P, inflowSmoothingByCategory: { nurse: 42 } } });
  for (const name of ["forage", "indoor", "build"]) assert.strictEqual(slow.next.categories[name].inflow, base.next.categories[name].inflow, name);
  const before = prev.categories.nurse.inflow;
  const raw = (base.next.categories.nurse.inflow - before) * 1000 / P.inflowSmoothing; // the same raw estimate
  assert.ok(Math.abs(slow.next.categories.nurse.inflow - (before + Math.trunc(raw * 42 / 1000))) <= 1, "nurse uses 42 ‰");
  assert.notStrictEqual(slow.next.categories.nurse.inflow, base.next.categories.nurse.inflow);
});

// B-1 R7 (A controller change, 07 任務單 17.2/17.3): standby seats. With standbyByCategory[c], a category with nothing
// queued (count 0) needs floor((inflow + standbyRoundMilli) ÷ 1000) bees; count > 0 is unchanged; absent = before.
const standbyP = (on) => ({ ...P, inflowSmoothingByCategory: { nurse: 42 }, ...(on ? { standbyByCategory: { nurse: true } } : {}) });
function idleNurse(inflow) {
  const tick = 100 * hour;
  const desired = { forage: 10, indoor: 8, nurse: 2, build: 0 };
  const prev = heldPrev(tick, desired, { forage: 1, indoor: 1, nurse: 1, build: 0 });
  prev.categories.nurse.inflow = inflow;
  prev.categories.nurse.work = 0;
  return { tick, prev, bees: beesFor(desired, 20), demands: nurseLoad({ count: 0, oldestWaitTicks: null, urgency: 0 }) };
}

test("B-1 R7: standby keeps the expected arrivals as seats while nothing is queued; below half a bee it lets go", () => {
  const busy = idleNurse(2000);
  const on = jobs.allocate({ ...busy, params: standbyP(true) });
  assert.ok(on.reasons.nurse.need >= 1 && on.desired.nurse >= 1, "need " + on.reasons.nurse.need + ", desired " + on.desired.nurse);
  const off = jobs.allocate({ ...busy, params: standbyP(false) });
  assert.strictEqual(off.reasons.nurse.need, 0, "without standby count 0 means need 0, as before");
  const faint = idleNurse(400);
  const low = jobs.allocate({ ...faint, params: standbyP(true) });
  assert.ok(low.next.categories.nurse.inflow < 500);
  assert.strictEqual(low.reasons.nurse.need, 0, "under half a bee of expected arrivals: no standby seat");
});

test("B-1 R7: standby off (the default) is the behaviour before the change, count > 0 is unchanged", () => {
  assert.strictEqual(P.standbyByCategory, undefined, "the A defaults mark no category");
  const busy = idleNurse(2000);
  const base = jobs.allocate({ ...busy });
  const empty = jobs.allocate({ ...busy, params: { ...P, standbyByCategory: {} } });
  assert.deepStrictEqual(empty.next.categories, base.next.categories);
  assert.deepStrictEqual(empty.desired, base.desired);
  const queued = { ...busy, demands: nurseLoad({ count: 18, oldestWaitTicks: 0, urgency: 100 }) };
  const a = jobs.allocate({ ...queued });
  const b = jobs.allocate({ ...queued, params: { ...P, standbyByCategory: { nurse: true } } });
  assert.deepStrictEqual(b.reasons.nurse, a.reasons.nurse, "count > 0: the same need");
});

// A pulsed nurse load in the plant's style (one step = one game hour; queued items served at workPerBee).
function nursePulse(on, { mealEvery = 20, mealItems = 17, larvaEvery = 0, larvaItems = 0, days = 30 } = {}) {
  const p = standbyP(on);
  const rate = p.workPerBee["nurse.queen"];
  const bees = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, born: -(i + 1) * 500 }));
  let queue = 0, prev = null;
  const rows = [];
  for (let h = 0; h < days * 24; h++) {
    if (h % mealEvery === 0) queue += mealItems * 1000;
    if (larvaEvery && h % larvaEvery === 0) queue += larvaItems * 1000;
    const demands = [
      { source: "nurse.queen", category: "nurse", count: Math.ceil(queue / 1000), oldestWaitTicks: null, urgency: queue ? 500 : 0 },
      { source: "indoor.ripen", category: "indoor", count: 1, oldestWaitTicks: null, urgency: 300 },
    ];
    const list = jobs.withJobs(bees.map((bee) => ({ id: bee.id, age: (h - bee.born) * hour, available: true })), prev);
    const result = jobs.allocate({ demands, bees: list, tick: h * hour, prev, params: p });
    queue = Math.max(0, queue - result.granted.nurse * rate);
    rows.push({ h, desired: result.desired.nurse, limits: result.reasons.nurse.limits, emergency: result.reasons.nurse.emergency });
    prev = result.next;
  }
  let sign = 0, oneSeat = 0;
  const byDay = new Map();
  for (let i = 1; i < rows.length; i++) {
    const s = Math.sign(rows[i].desired - rows[i - 1].desired);
    if (s && sign && s !== sign && !rows[i].emergency) {
      const d = Math.floor(rows[i].h / 24);
      byDay.set(d, (byDay.get(d) ?? 0) + 1);
      if (rows[i - 1].desired === 0 && rows[i].desired === 1 && rows[i].limits.includes("hold") && rows[i].h >= 5 * 24) oneSeat++;
    }
    if (s) sign = s;
  }
  const values = [...byDay.values()];
  return { maxPerDay: Math.max(0, ...values), daysOver4: values.filter((v) => v > 4).length, oneSeat };
}

test("B-1 R7 pulse (17.3 as registered): a meal of 17 every 20 h for 30 days, standby on: ≤ 4 reversals a day, no 0 → 1 seat", () => {
  const on = nursePulse(true);
  assert.ok(on.maxPerDay <= 4 && on.oneSeat === 0, JSON.stringify(on));
  // Measured: with standby off this sequence does NOT reproduce the problem (max 3 a day, no 0 → 1 seat): the 11 h
  // or more between meals outlast the reversal hold. The test below adds the larva meals of the real colony.
});

test("B-1 R7 pulse with larva meals (queen 17 / 20 h, larva 1 / 3 h): standby off reproduces the problem, on removes it", () => {
  const shape = { larvaEvery: 3, larvaItems: 1 };
  const off = nursePulse(false, shape);
  assert.ok(off.daysOver4 >= 1 && off.oneSeat > 0, "standby off must show the problem: " + JSON.stringify(off));
  const on = nursePulse(true, shape);
  assert.ok(on.maxPerDay <= 4 && on.daysOver4 === 0 && on.oneSeat === 0, JSON.stringify(on));
});

// GAME-039-CTRL-1 step 2a (方案 A, TECH-028-a; 31 號第二節): the dead band no longer keeps an EMERGENCY category from rising
// (target > before); falling in an emergency, ±1 out of an emergency, the short case, before = 0 and target = 0 are as before.
// The pre-fix controller is compiled here from src with only that clause taken out, so each case compares the two.
const PLAN_A = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {";
const PRE_FIX = "        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {";
function preFixJobs() {
  const Module = require("node:module");
  const file = path.join(root, "src", "colony-jobs.js");
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  assert.equal(text.split(PLAN_A).length, 2, "the 方案 A clause is in src exactly once");
  const m = new Module(file + ".prefix", null);
  m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(text.replace(PLAN_A, () => PRE_FIX), file + ".prefix.js");
  return m.exports;
}
const pre2a = preFixJobs();
const fullOf = (r) => JSON.stringify({ desired: r.desired, granted: r.granted, reserve: r.reserve, planBudget: r.planBudget, budget: r.budget,
  available: r.available, assignment: [...r.assignment], reasons: r.reasons, jobs: [...r.next.jobs], categories: r.next.categories });
// Nurse at `before` seats one hour ago (no change of direction for 100 hours: no hold), plenty of free bees (no overload),
// and a nurse.larva demand: the first case (over the previous inflow and the count) whose result meets `pick`.
function nurseCase({ before = 7, urgency, pick, overload = false }) {
  const tick = 200 * hour;
  const desired = { forage: 10, indoor: 8, nurse: before, build: 0 };
  for (let prevInflow = 500; prevInflow <= 12000; prevInflow += 250) for (let count = 1; count <= 600; count++) {
    const prev = { tick: tick - hour, jobs: new Map(), categories: Object.fromEntries(categories.map((name) => [name, {
      work: name === "nurse" ? prevInflow : desired[name] * 1000, inflow: name === "nurse" ? prevInflow : desired[name] * 1000,
      desired: desired[name], granted: desired[name], direction: 0, turnedAt: tick - 100 * hour }])) };
    const demands = overload ? overloaded({ count, oldestWaitTicks: 0, urgency }) : [
      { source: "forage.nectar", category: "forage", count: 4, oldestWaitTicks: 0, urgency: 100 },
      { source: "indoor.ripen", category: "indoor", count: 3, oldestWaitTicks: 0, urgency: 100 },
      { source: "nurse.larva", category: "nurse", count, oldestWaitTicks: 0, urgency },
    ];
    const input = { demands, bees: beesFor(desired, overload ? 4 : 40), tick, prev };
    const result = jobs.allocate(structuredClone(input));
    if (pick(result)) return { input, result, pre: pre2a.allocate(structuredClone(input)), before };
  }
  throw new Error("no case found");
}
const isShort = (r, before) => r.reasons.nurse.alloc > before && before * 1000 < r.next.categories.nurse.inflow;

test("CTRL-1 2a (a): an emergency at the previous target + 1 passes the dead band (desired = target); before the fix it was held", () => {
  const c = nurseCase({ urgency: 900, pick: (r) => r.reasons.nurse.emergency && r.reasons.nurse.alloc === 8 && !isShort(r, 7) });
  assert.equal(c.result.desired.nurse, 8);
  assert.ok(!c.result.reasons.nurse.limits.includes("deadband"), JSON.stringify(c.result.reasons.nurse));
  assert.equal(c.pre.desired.nurse, 7, "the pre-fix controller holds it at the previous target");
  assert.ok(c.pre.reasons.nurse.limits.includes("deadband"));
});

test("CTRL-1 2a (b): an emergency at the previous target − 1 is still held by the dead band", () => {
  const c = nurseCase({ urgency: 900, pick: (r) => r.reasons.nurse.emergency && r.reasons.nurse.alloc === 6 });
  assert.equal(c.result.desired.nurse, 7);
  assert.ok(c.result.reasons.nurse.limits.includes("deadband"));
  assert.equal(fullOf(c.result), fullOf(c.pre));
});

test("CTRL-1 2a (c): out of an emergency ±1 is still held by the dead band, exactly as before the fix", () => {
  for (const alloc of [8, 6]) {
    const c = nurseCase({ urgency: 100, pick: (r) => !r.reasons.nurse.emergency && r.reasons.nurse.alloc === alloc && !isShort(r, 7) });
    assert.equal(c.result.desired.nurse, 7, "alloc " + alloc);
    assert.ok(c.result.reasons.nurse.limits.includes("deadband"));
    assert.equal(fullOf(c.result), fullOf(c.pre), "alloc " + alloc);
  }
});

test("CTRL-1 2a (d): an emergency + 1 that is short (inflow above the previous target) is released as before the fix", () => {
  const c = nurseCase({ urgency: 900, pick: (r) => r.reasons.nurse.emergency && r.reasons.nurse.alloc === 8 && isShort(r, 7) });
  assert.equal(c.result.desired.nurse, 8);
  assert.equal(fullOf(c.result), fullOf(c.pre));
});

test("CTRL-1 2a (e): before = 0 and target = 0 give the pre-fix result", () => {
  const zero = nurseCase({ before: 0, urgency: 900, pick: (r) => r.reasons.nurse.emergency && r.reasons.nurse.alloc >= 1 });
  assert.equal(fullOf(zero.result), fullOf(zero.pre), "before = 0");
  // target = 0: no nurse work at all (so no nurse emergency) while forage is an emergency
  const tick = 200 * hour;
  const desired = { forage: 10, indoor: 8, nurse: 3, build: 0 };
  const prev = heldPrev(tick, desired, { forage: 0, indoor: 0, nurse: 0, build: 0 });
  const input = { tick, prev, bees: beesFor(desired, 30), demands: [
    { source: "forage.nectar", category: "forage", count: 5, oldestWaitTicks: 0, urgency: 900 },
    { source: "indoor.ripen", category: "indoor", count: 3, oldestWaitTicks: 0, urgency: 100 }] };
  const now = jobs.allocate(structuredClone(input)), was = pre2a.allocate(structuredClone(input));
  assert.equal(now.reasons.nurse.alloc, 0);
  assert.equal(now.desired.nurse, was.desired.nurse, "target = 0");
});

test("CTRL-1 2a (f): a released emergency rise is still bound by the trim and the budgets", () => {
  const c = nurseCase({ urgency: 900, overload: true, pick: (r) => r.reasons.nurse.emergency && r.reasons.nurse.alloc === 8 && !isShort(r, 7) && r.reasons.nurse.limits.includes("overload") });
  const r = c.result;
  assert.ok(sum(r.desired) <= r.planBudget, "Σdesired " + sum(r.desired) + " ≤ planBudget " + r.planBudget);
  for (const name of categories) assert.ok(r.granted[name] <= r.desired[name], name);
  assert.ok(sum(r.granted) <= r.available, "Σgranted ≤ available bees");
  assert.ok(r.desired.nurse <= r.reasons.nurse.alloc, "never above the allocation");
  assert.ok(!r.reasons.nurse.limits.includes("deadband"), "the rise is not held by the dead band");
});

test("CTRL-1 2a property: with no category meeting the clause the complete output equals the pre-fix one; a difference needs the clause", () => {
  let differing = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const first = caseOf(seed, { emergency: true });
    const r1 = jobs.allocate(first);
    const next = random(seed * 7 + 1);
    const input = { ...caseOf(seed, { emergency: true }), tick: first.tick + hour, prev: r1.next };
    for (const d of input.demands) if (d.count) d.count = Math.max(1, d.count + Math.floor(next() * 7) - 3);
    const now = jobs.allocate(structuredClone(input)), was = pre2a.allocate(structuredClone(input));
    const clause = categories.some((name) => {
      const before = input.prev.categories[name]?.desired, target = now.reasons[name].alloc;
      const short = target > before && before * 1000 < now.next.categories[name].inflow;
      return now.reasons[name].emergency && before > 0 && target > before && target - before <= P.deadband && !short;
    });
    if (fullOf(now) !== fullOf(was)) { differing++; assert.ok(clause, "seed " + seed + ": differs without the clause"); }
    if (!clause) assert.equal(fullOf(now), fullOf(was), "seed " + seed);
  }
  assert.ok(differing >= 0);
});
