"use strict";
// GAME-039-B-2: low-store measures for E14 (09 任務單第十六節 16.1) and the reserve-ratio readings of B0 補充一,
// on the natural rules. Not loaded by the game.
//
//   node tools/sim/lowstore.js <outDir> [--root <repo>] [--jobs N]          measure (runs as child processes)
//   node tools/sim/lowstore.js <outDir> --judge <baseOutDir>                judge E14 against a baseline's outDir
//
// --root runs the same measures on another checkout (the baseline ba5a107, for instance); the default is this repo.
// Runs: F1, F2, S7, S2024, S1, S42, S99 for 30 days; F1 and F2 for 2 years (grade A starts, as tools/sim/natural.js).
// Definitions (B0 補充一 section 2, unchanged; fixed before any run):
//   honeyZeroHours  = hourly samples with ripe honey (storage.summary.honey) = 0.
//   dueNoHoneyHours = ticks in which a feeding is due (a larva with nursery.feedingDue, or the queen waiting on a
//                     free cell) while ripe honey in the stores is 0, so no porter could pick any up; ÷ 50, with
//                     episodes = entries into that state.
//   hungryLarvaHours = Σ over ticks of larvae whose meal is due and not yet delivered (any cause); information.
//   ratio           = (summary.total + nectar reserved) ÷ summary.capacity, hourly; the reserved nectar is
//                     planTripsNatural's nectarReserved when the colony offers it (B-2), else the planTrips rule.
//   expansions      = increases of state.cells.length; capacity changes without a new cell are counted apart.
// E14 (16.1, frozen): a) F1, F2 two years: dueNoHoney h and honeyZero h ≤ the baseline's;
//   b) the 7 starts' 30-day dueNoHoney h summed ≤ 1.10 × the baseline's sum;
//   c) every start's 30-day dueNoHoney h ≤ 1.5 × the baseline's (a baseline of 0 allows 0).
const fs = require("fs");
const path = require("path");
const { fork } = require("child_process");

const starts30 = ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"];
const starts2y = ["F1", "F2"];
const jobs = [...starts30.map((id) => ({ id, hours: 30 * 24 })), ...starts2y.map((id) => ({ id, hours: 2 * 360 * 24, series: true }))];
const nameOf = (job) => job.id + "-" + (job.hours === 30 * 24 ? "30d" : "2y");

function measure(root, job) {
  const N = require(root + "/tools/sim/natural.js");
  const storage = require(root + "/src/hive-storage.js");
  const nursery = require(root + "/src/nursery.js");
  const colony = require(root + "/src/colony.js");
  const weather = require(root + "/src/weather.js");
  const A = N.gradeA(job.id);
  const legacyReserved = (state) => {
    let r = 0;
    for (const bee of state.bees) {
      if (bee.phase === "store") { r += bee.cargo || 0; continue; }
      if (["rest", "shelter", "fan", "haul", "receive", "unload"].includes(bee.phase)) continue;
      if (bee.phase === "sleep" && !bee.sleep.outside) continue;
      if (bee.target === null || bee.target === undefined || colony.isWaterTarget(bee.target)) continue;
      const phase = bee.phase === "sleep" ? bee.sleep.resume.phase : bee.phase;
      r += phase === "inbound" ? (bee.cargo || 0) : colony.settings.load;
    }
    return r;
  };
  const reservedOf = colony.planTripsNatural
    ? (state) => colony.planTripsNatural(state, state.bees.length, 0, weather.phase(weather.position(state.tick, state.weatherStart)) === "rainy",
      colony.waterStock(state)).nectarReserved
    : legacyReserved;
  const ratios = [], series = [];
  let honeyZero = 0, dueNoHoney = 0, episodes = 0, wasDue = false, hungry = 0, expansions = 0, lastCells = A.state.cells.length;
  let capChanges = 0, capChangesNotCells = 0, lastCap = null, lastCellsForCap = A.state.cells.length;
  const startTick = A.state.tick;
  const onTick = (state) => {
    if (state.cells.length > lastCells) { expansions += state.cells.length - lastCells; lastCells = state.cells.length; }
    const sum = storage.summary(state);
    const due = state.brood.some((y) => nursery.feedingDue(y, state.tick)) || (!!state.queen?.wait && nursery.cellFree(state, state.queen.cell));
    for (const y of state.brood) if (nursery.feedingDue(y, state.tick)) hungry++;
    const noHoney = due && sum.honey === 0;
    if (noHoney) { dueNoHoney++; if (!wasDue) episodes++; }
    wasDue = noHoney;
    if ((state.tick - startTick) % 50 === 0) {
      if (sum.honey === 0) honeyZero++;
      const ratio = sum.capacity ? (sum.total + reservedOf(state)) / sum.capacity : 0;
      ratios.push(ratio);
      if (lastCap !== null && sum.capacity !== lastCap) { capChanges++; if (state.cells.length === lastCellsForCap) capChangesNotCells++; }
      lastCap = sum.capacity; lastCellsForCap = state.cells.length;
      if (job.series && (state.tick - startTick) % 1200 === 0) {
        series.push([(state.tick - startTick) / 1200, state.cells.length, state.brood.length, nursery.limit(state.cells.length), sum.capacity, sum.total, +ratio.toFixed(3)]);
      }
    }
  };
  const r = N.run(A.state, { hours: job.hours, onTick });
  const sorted = [...ratios].sort((a, b) => a - b);
  const rows = r.rows, m = r.metrics;
  const mean = (f) => +(rows.reduce((s, x) => s + f(x), 0) / rows.length).toFixed(2);
  const out = { ...job, name: nameOf(job), node: process.version, warm: A.warm, economy: r.economy,
    ratio: { mean: +(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(4), min: +sorted[0].toFixed(4), p5: +sorted[Math.floor(sorted.length * 0.05)].toFixed(4) },
    honeyZeroHours: honeyZero, dueNoHoneyHours: +(dueNoHoney / 50).toFixed(1), dueNoHoneyEpisodes: episodes, hungryLarvaHours: +(hungry / 50).toFixed(1),
    expansions, endCells: r.state.cells.length, capacity: { changes: capChanges, changesWithoutNewCell: capChangesNotCells },
    need: Object.fromEntries(["forage", "indoor", "nurse"].map((c) => [c, mean((x) => x.need[c])])),
    granted: Object.fromEntries(["forage", "indoor", "nurse"].map((c) => [c, mean((x) => x.granted[c])])),
    fieldMean: m.forage.fieldMean, idle: m.forage.idleShareOfJob,
    reversals: Object.fromEntries(Object.entries(m.reversalClasses).map(([c, v]) => [c, v.nonEmergencyMaxPerDay])),
    queenBacklogMax: m.backlog["nurse.queen"].max,
    first7: [] };
  for (let d = 0; d < 7 && (d + 1) * 24 <= rows.length; d++) {
    const day = rows.slice(d * 24, (d + 1) * 24);
    const avg = (f) => +(day.reduce((s, x) => s + f(x), 0) / 24).toFixed(1);
    out.first7.push({ day: d + 1, need: avg((x) => x.need.forage), granted: avg((x) => x.granted.forage), field: avg((x) => x.field), nurse: avg((x) => x.granted.nurse) });
  }
  if (job.series) out.series = series;
  return out;
}

function judge(outDir, baseDir) {
  const read = (dir, job) => JSON.parse(fs.readFileSync(path.join(dir, nameOf(job) + ".json"), "utf8"));
  const items = [];
  for (const id of starts2y) {
    const job = jobs.find((j) => j.id === id && j.hours > 30 * 24);
    const now = read(outDir, job), base = read(baseDir, job);
    items.push({ item: "E14a", id, dueNoHoneyHours: now.dueNoHoneyHours, base: base.dueNoHoneyHours, pass: now.dueNoHoneyHours <= base.dueNoHoneyHours });
    items.push({ item: "E14a", id, honeyZeroHours: now.honeyZeroHours, base: base.honeyZeroHours, pass: now.honeyZeroHours <= base.honeyZeroHours });
  }
  let sum = 0, baseSum = 0;
  for (const id of starts30) {
    const job = jobs.find((j) => j.id === id && j.hours === 30 * 24);
    const now = read(outDir, job), base = read(baseDir, job);
    sum += now.dueNoHoneyHours; baseSum += base.dueNoHoneyHours;
    items.push({ item: "E14c", id, dueNoHoneyHours: now.dueNoHoneyHours, base: base.dueNoHoneyHours,
      ratio: base.dueNoHoneyHours ? +(now.dueNoHoneyHours / base.dueNoHoneyHours).toFixed(3) : null, pass: now.dueNoHoneyHours <= 1.5 * base.dueNoHoneyHours });
  }
  items.push({ item: "E14b", sum: +sum.toFixed(1), base: +baseSum.toFixed(1), ratio: +(sum / baseSum).toFixed(3), pass: sum <= 1.1 * baseSum });
  return { pass: items.every((x) => x.pass), items };
}

async function main() {
  const [outDir, ...rest] = process.argv.slice(2);
  const opt = (name) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : null; };
  if (opt("--judge")) {
    const result = judge(outDir, opt("--judge"));
    fs.writeFileSync(path.join(outDir, "e14.json"), JSON.stringify(result, null, 1));
    for (const item of result.items) process.stdout.write(JSON.stringify(item) + "\n");
    process.stdout.write("E14 " + (result.pass ? "pass" : "FAIL") + "\n");
    return;
  }
  const root = path.resolve(opt("--root") ?? path.join(__dirname, "..", ".."));
  const parallel = Number(opt("--jobs") ?? 9);
  fs.mkdirSync(outDir, { recursive: true });
  const todo = jobs.filter((job) => !fs.existsSync(path.join(outDir, nameOf(job) + ".json")));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= todo.length) { resolve(); return; }
      const job = todo[next++];
      const child = fork(__filename, ["--child"], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      child.send({ root, job });
      child.on("message", (result) => { fs.writeFileSync(path.join(outDir, nameOf(job) + ".json"), JSON.stringify(result, null, 1)); process.stderr.write("ok " + nameOf(job) + "\n"); });
      child.on("exit", (code) => { if (code) process.stderr.write("FAILED " + nameOf(job) + " exit " + code + "\n"); take(); });
    };
    take();
  })));
}

if (process.argv.includes("--child")) {
  process.on("message", ({ root, job }) => { process.send(measure(root, job), () => process.exit(0)); });
} else if (require.main === module) {
  main().catch((error) => { console.error(error); process.exit(1); });
}

module.exports = { jobs, measure, judge };
