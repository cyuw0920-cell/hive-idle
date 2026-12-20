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
  "nurse-emergency", "water-emergency", "forage-pulse"];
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
  if (job.kind === "legacy" || job.kind === "baseline" || stressKinds.includes(job.kind)) {
    const a = startA();
    out.warm = a.warm;
    if (!a.state) { out.dropped = true; return out; }
    if (job.kind === "legacy") {
      out.economy = N.run(a.state, { hours, natural: false }).economy;
      return out;
    }
    const options = { hours, name: job.kind };
    if (job.kind === "near-cap" || job.kind === "overload") {
      const range = job.kind === "near-cap" ? N.gate.nearCap : N.gate.overload;
      const choice = N.chooseK(() => N.gradeA(job.id).state, range);
      out.k = choice;
      if (choice.k === null) return out;
      options.stepOverrides = N.workDivided(choice.k);
      options.group = "step";
    } else if (job.kind === "deaths") options.deaths = [0.01, 0.03];
    else if (job.kind !== "baseline") options.inject = job.kind;
    const r = N.run(a.state, options);
    out.economy = r.economy;
    out.injected = r.injected;
    out.metrics = r.metrics;
    if (r.rows.length > N.gate.stepHour + 120) {
      out.ratioAfterStep = N.ratio(r.rows, N.gate.stepHour + 72, N.gate.stepHour + 120);
      out.response = responses(r.rows, N.gate.stepHour);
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

// ---- judging ---------------------------------------------------------------------------------------------------
function judge(results) {
  const fails = [];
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
      if (run.kind === "overload" && m.overload.seatDiffFails) fail(run, "overload seat share", m.overload.worstSeatDiff + " (" + m.overload.seatDiffFails + ")");
      // Step readings only where B0 表 4 measures them: the expected category of each injection; near-cap: all.
      const measured = { "near-cap": ["forage", "indoor", "nurse"], "ripen-x2": ["indoor"], "ripen-x4": ["indoor"], "ripen-to-0": ["indoor"],
        "nurse-burst": ["nurse"], "forage-pulse": ["forage"] }[run.kind] ?? [];
      if (run.response) {
        for (const [name, r] of Object.entries(run.response)) {
          if (!measured.includes(name)) continue;
          if (r.t90Hours !== undefined && (r.t90Hours === null || r.t90Hours > limits.t90Hours)) fail(run, "t90 " + name, r.t90Hours);
          if (r.overshoot !== undefined && r.overshoot > r.overshootLimit) fail(run, "overshoot " + name, r.overshoot + " > " + r.overshootLimit);
        }
        const emergencyCategory = { "nurse-emergency": "nurse", "water-emergency": "forage" }[run.kind];
        if (emergencyCategory) {
          const r = run.response[emergencyCategory];
          if (r.emergencyHours && (r.firstRiseHours === null || r.firstRiseHours > limits.emergencyHours)) fail(run, "emergency help " + emergencyCategory, r.firstRiseHours);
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
  fs.writeFileSync(path.join(outDir, "gate.json"), JSON.stringify({ limits, fails, results }, null, 1));
  process.stdout.write("runs " + results.length + ", missing " + results.filter((r) => r.missing).length + ", fails " + fails.length + "\n");
  for (const item of fails.slice(0, 60)) process.stdout.write(JSON.stringify(item) + "\n");
}

if (process.argv.includes("--child")) {
  process.on("message", (job) => { process.send(runJob(job), () => process.exit(0)); });
} else if (require.main === module) {
  main().catch((error) => { console.error(error); process.exit(1); });
}

module.exports = { jobList, runJob, judge, limits, responses };
