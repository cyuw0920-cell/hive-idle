#!/usr/bin/env node
"use strict";
// GAME-039-0 T7 CLI. No dependencies.
//   node tools/sim/run.js --start F1 --ticks 48000 [--rules 1] [--every 1200] [--mode full] [--timing]
//                         [--params '{"satiety":{"max":80}}' | --params overrides.json] [--out result.json]
//                         [--shadow]   039-A: the job controller watches the legacy run (jobCounts, backlogPressure)
// Writes the JSON (samples) to --out or stdout and the one-line summary to stderr.
const fs = require("fs");
const { simulate, summaryLine } = require("./sim.js");

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i];
  if (!key.startsWith("--")) throw new Error("unexpected argument " + key);
  const name = key.slice(2);
  if (name === "timing") { opt.timing = true; continue; }
  if (name === "shadow") { opt.shadow = true; continue; }
  opt[name] = args[++i];
}
let overrides;
if (opt.params) overrides = opt.params.trim().startsWith("{") ? JSON.parse(opt.params) : JSON.parse(fs.readFileSync(opt.params, "utf8"));
let start = opt.start ?? "F1";
if (start.endsWith(".json")) {
  const saves = require("../../src/save.js");
  const loaded = saves.read(fs.readFileSync(start, "utf8"));
  if (loaded.kind !== "ready") throw new Error(start + ": " + loaded.kind);
  start = loaded.save.state;
}
const result = simulate({ start, ticks: Number(opt.ticks ?? 12000), rulesVersion: Number(opt.rules ?? 1), params: overrides,
  every: Number(opt.every ?? 1200), mode: opt.mode ?? "full", timing: !!opt.timing,
  ...(opt.shadow ? { shadow: require("./shadow.js").createShadow({ params: overrides }) } : {}) });
const text = JSON.stringify(result);
if (opt.out) fs.writeFileSync(opt.out, text); else process.stdout.write(text + "\n");
process.stderr.write(summaryLine(result) + "\n");
process.exitCode = result.summary.error ? 1 : 0;
