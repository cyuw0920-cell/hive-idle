"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");

// Use a committed, populated colony so the workload is identical across runs.
const fixture = "game-012-stock-save-v5.json";
const raw = fs.readFileSync(path.join(__dirname, "../tests/fixtures", fixture), "utf8");
const elapsedMs = 20 * 60 * 1000;
const speed = Number(process.argv[2] ?? 1);
assert.ok(colony.speeds.includes(speed), "Use 1, 2 or 4");
const warmups = 2;
const samples = 9;

function run() {
  const { kind, save, sourceVersion } = saves.read(raw);
  assert.equal(kind, "ready");
  save.state.speed = speed;
  const now = save.savedAt + elapsedMs;
  const start = performance.now();
  const replay = saves.catchUp(save, now, sourceVersion);
  const duration = performance.now() - start;
  assert.equal(replay.ticks * colony.settings.stepMs, elapsedMs * speed);
  return duration;
}

const initial = saves.read(raw).save.state;
console.log(`${fixture} | tick ${initial.tick} | ${initial.bees.length} workers | ${initial.cells.length} cells`);
console.log(`${process.version} | ${process.platform} ${process.arch} | ${os.cpus()[0].model}`);
console.log(`catchUp: ${elapsedMs / 60000} min, ${elapsedMs * speed / colony.settings.stepMs} ticks at ${speed}×, ${warmups} warmups, ${samples} samples`);
for (let i = 0; i < warmups; i++) run();
const times = Array.from({ length: samples }, run);
const sorted = [...times].sort((a, b) => a - b);
console.log(`samples (ms): ${times.map(ms => ms.toFixed(2)).join(", ")}`);
console.log(`median (ms): ${sorted[Math.floor(samples / 2)].toFixed(2)}`);
