"use strict";
// GAME-039-0 shared helpers for the headless simulator and the golden / equivalence tests.
// Starts: the two Owner fixtures (F1, F2) and 20 synthetic new games (initialState(seed) + 6,000 ticks).
const fs = require("fs");
const path = require("path");
const colony = require("../../src/colony.js");
const saves = require("../../src/save.js");

const fixtureDir = path.join(__dirname, "..", "..", "tests", "fixtures", "game-039");
const fixtures = Object.freeze({
  F1: "f1-y10m11d6-88cells-lowstock-v14.json",
  F2: "f2-y11m7d4-36cells-v14.json",
});
// Fixed seeds of the 20 synthetic starts. Do not change: the golden hashes depend on them.
const syntheticSeeds = Object.freeze([1, 7, 42, 99, 123, 425, 777, 1000, 2024, 4096, 9001, 12345, 31337, 65535,
  100000, 123456, 424242, 999999, 2160289453, 4294967295]);
const syntheticWarmup = 6000;

function fixtureRaw(name) {
  return fs.readFileSync(path.join(fixtureDir, fixtures[name] ?? name), "utf8");
}

function loadFixture(name) {
  const result = saves.read(fixtureRaw(name));
  if (result.kind !== "ready") throw new Error("fixture " + name + " did not load: " + result.kind);
  return result.save.state;
}

function synthetic(seed) {
  return colony.advance(colony.initialState(seed), syntheticWarmup);
}

// start ids: "F1", "F2", "S<seed>"
function start(id) {
  return id.startsWith("S") ? synthetic(Number(id.slice(1))) : loadFixture(id);
}
const startIds = Object.freeze(["F1", "F2", ...syntheticSeeds.map((seed) => "S" + seed)]);

// Fields added by GAME-039 (save v15). The legacy projection removes them, so that the same hash is expected
// before (c06dede) and after 039-0. Keep in step with src/colony.js naturalFields.
const newTop = ["rulesVersion", "paramsVersion", "naturalSince", "transitionGraceUntil", "ended", "resources",
  "cellStates", "zones", "temperature", "stats"];
const newBee = ["satiety", "job", "jobSince", "jobDebt", "weakUntil"];
const newBrood = ["food", "devProgress", "deathCause"];
const newQueen = ["emergency", "layCycle", "deadAt"];

function canonical(value) {
  if (typeof value === "number") return Number.isInteger(value) ? value : Math.round(value * 1e6) / 1e6;
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) if (value[key] !== undefined) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

function legacyProjection(state) {
  const omit = (object, keys) => {
    if (!object || typeof object !== "object") return object;
    const copy = { ...object };
    for (const key of keys) delete copy[key];
    return copy;
  };
  const top = omit(state, newTop);
  top.bees = state.bees.map((bee) => omit(bee, newBee));
  if (Array.isArray(state.brood)) top.brood = state.brood.map((young) => omit(young, newBrood));
  if (state.queen) top.queen = omit(state.queen, newQueen);
  return canonical(top);
}

function legacyHash(state) {
  return require("crypto").createHash("sha256").update(JSON.stringify(legacyProjection(state))).digest("hex");
}

module.exports = { fixtures, fixtureRaw, loadFixture, synthetic, syntheticSeeds, syntheticWarmup, start, startIds,
  legacyProjection, legacyHash, canonical, newTop, newBee, newBrood, newQueen };
