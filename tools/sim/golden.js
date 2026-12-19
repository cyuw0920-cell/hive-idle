"use strict";
// GAME-039-0 T9: prints the legacy-projection SHA-256 of every start after 1,000 / 12,000 / 48,000 ticks.
// Run once on c06dede to make the expected table in tests/game-039-golden.test.cjs:  node tools/sim/golden.js
const colony = require("../../src/colony.js");
const { start, startIds, legacyHash } = require("./lib.js");
const marks = [1000, 12000, 48000];
const table = {};
for (const id of startIds) {
  const state = start(id);
  let done = 0;
  table[id] = {};
  for (const mark of marks) {
    colony.advance(state, mark - done);
    done = mark;
    table[id][mark] = legacyHash(state);
  }
  process.stderr.write(id + " ");
}
console.log(JSON.stringify(table, null, 1));
