"use strict";
// GAME-039-0 T7: the headless colony simulator. It runs the game's own Colony.advance (no copy of the rules).
//
// simulate({ start, ticks, rulesVersion, params, every, mode, timing }) → { input, samples, summary }
//   start         "F1" | "F2" | "S<seed>" (tools/sim/lib.js) or a state object
//   rulesVersion  1 (legacy, default) or 2 (natural: the state is switched with Colony.upgradeToNatural; in 039-0
//                 the natural rules do not exist yet, so a run with 2 stops with that error in summary.error)
//   params        overrides for ColonyParams.values (used by the natural rules only)
//   every         sample interval in ticks (default 1,200 = one game day); the last tick is always sampled
//   mode          "full" (the game, default) or "logic". 039-0: there is no visual-only state to skip yet, so
//                 "logic" runs exactly as "full" (the output says so in input.modeNote)
//   timing        true adds msPerKTick (wall-clock ms per 1,000 ticks since the last sample). Off by default, so
//                 the same input gives byte-identical output.
//   shadow        039-A: a tools/sim/shadow.js shadow. The run then stops at every game hour for it and the samples
//                 fill jobCounts and backlogPressure. Without it the run and its output are exactly as in 039-0.
// Sample fields are fixed. A field 039-0 cannot measure yet is null; later phases fill it, never rename it.
const colony = require("../../src/colony.js");
const storage = require("../../src/hive-storage.js");
const nursery = require("../../src/nursery.js");
const params = require("../../src/colony-params.js");
const calendar = require("../../src/bee-calendar.js");
const { start: startOf } = require("./lib.js");

// day: total game days; year: whole years since day 0 (survival years, not the bee-calendar year).
const FIELDS = Object.freeze(["tick", "day", "year", "season", "seasonName", "dayOfSeason", "population", "births", "deaths",
  "queenAlive", "queenEmergency", "honey", "nectar", "pollen", "bread", "wax", "water", "starvationDeaths", "broodCount",
  "jobCounts", "cells", "expansions", "gameOver", "backlogPressure", "msPerKTick"]);

function finiteState(value) {
  if (typeof value === "number") return Number.isFinite(value);
  if (!value || typeof value !== "object") return true;
  return Object.values(value).every(finiteState);
}

function simulate({ start = "F1", ticks = 12000, rulesVersion = 1, params: overrides, every = 1200, mode = "full", timing = false, shadow = null } = {}) {
  if (mode !== "full" && mode !== "logic") throw new Error("mode must be full or logic");
  params.values(overrides); // refuse unknown keys before running
  const state = typeof start === "string" ? startOf(start) : structuredClone(start);
  if (rulesVersion === 2) colony.upgradeToNatural(state, overrides);
  else if (rulesVersion !== 1) throw new Error("rulesVersion must be 1 or 2");
  const first = { tick: state.tick, population: state.bees.length, nextId: state.nextWorkerId, cells: state.cells.length };
  const samples = [];
  let clock = timing ? process.hrtime.bigint() : 0n, clockTick = state.tick, error = null;

  function sample() {
    const season = calendar.seasonAt(state.tick);
    const stock = storage.summary(state);
    const brood = { egg: 0, larva: 0, capped: 0 };
    for (const young of state.brood) brood[nursery.stage(young, state.tick)]++;
    const births = state.nextWorkerId - first.nextId;
    const natural = state.rulesVersion === 2;
    let msPerKTick = null;
    if (timing) {
      const now = process.hrtime.bigint();
      msPerKTick = state.tick > clockTick ? +(Number(now - clock) / 1e6 / (state.tick - clockTick) * 1000).toFixed(3) : null;
      clock = now; clockTick = state.tick;
    }
    samples.push({
      tick: state.tick, day: calendar.totalDaysAt(state.tick), year: season.cycle, season: season.season,
      seasonName: season.seasonName, dayOfSeason: season.dayOfSeason,
      population: state.bees.length, births, deaths: first.population + births - state.bees.length,
      queenAlive: !colony.detectQueenDeath(state), queenEmergency: state.queen?.emergency ?? false,
      honey: stock.honey, nectar: natural ? state.resources.nectar : stock.fresh,
      pollen: natural ? state.resources.pollen : null, bread: natural ? state.resources.bread : null,
      wax: natural ? state.resources.wax : null, water: colony.waterStock(state),
      starvationDeaths: null, broodCount: brood, jobCounts: shadow ? shadow.jobCounts(state) : null,
      cells: state.cells.length, expansions: state.cells.length - first.cells,
      gameOver: !!state.ended, backlogPressure: shadow ? shadow.backlogPressure(state) : null, msPerKTick,
    });
  }

  sample();
  const end = state.tick + ticks;
  try {
    while (state.tick < end && !state.ended) {
      const chunk = Math.min(every - ((state.tick - first.tick) % every), end - state.tick);
      if (!shadow) colony.advance(state, chunk);
      else {
        for (let left = chunk; left > 0 && !state.ended;) {
          const piece = Math.min(left, shadow.every - (state.tick % shadow.every));
          colony.advance(state, piece);
          left -= piece;
          if (state.tick % shadow.every === 0) shadow.evaluate(state);
        }
      }
      sample();
      if (!finiteState(state)) throw new Error("non-finite number in the state at tick " + state.tick);
    }
  } catch (caught) {
    error = String(caught.message || caught);
  }
  const last = samples[samples.length - 1];
  const summary = {
    start: typeof start === "string" ? start : "state", rulesVersion, ticks: last.tick - first.tick, endTick: last.tick,
    population: [first.population, last.population], minPopulation: Math.min(...samples.map((s) => s.population)),
    maxPopulation: Math.max(...samples.map((s) => s.population)), births: last.births, deaths: last.deaths,
    expansions: last.expansions, cells: last.cells, queenAlive: last.queenAlive, gameOver: last.gameOver,
    honey: last.honey, error,
  };
  if (timing) {
    const times = samples.map((s) => s.msPerKTick).filter((v) => v !== null);
    summary.msPerKTick = times.length ? +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(3) : null;
  }
  return {
    input: { start: summary.start, ticks, rulesVersion, params: overrides ?? null, paramsVersion: params.paramsVersion, every, mode,
      modeNote: mode === "logic" ? "039-0: no visual-only state to skip; logic runs as full" : undefined, timing,
      ...(shadow ? { shadow: true } : {}) },
    fields: FIELDS, samples, summary,
    ...(shadow ? { shadow: require("./shadow.js").report(shadow.rows(state)) } : {}),
  };
}

const summaryLine = ({ summary: s }) => `${s.start} rules=${s.rulesVersion} ticks=${s.ticks} pop ${s.population[0]}→${s.population[1]} ` +
  `(min ${s.minPopulation}, max ${s.maxPopulation}) births=${s.births} deaths=${s.deaths} cells=${s.cells} (+${s.expansions}) ` +
  `honey=${s.honey} queen=${s.queenAlive ? "alive" : "dead"}${s.gameOver ? " GAME OVER" : ""}` +
  (s.msPerKTick != null ? ` ${s.msPerKTick} ms/kTick` : "") + (s.error ? ` ERROR: ${s.error}` : "");

module.exports = { simulate, summaryLine, FIELDS };
