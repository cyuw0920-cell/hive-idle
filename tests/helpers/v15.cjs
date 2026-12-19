"use strict";
// GAME-039-0: the same state without the save v15 top-level fields (Colony.naturalDefaults). Tests written before
// v15 that compare a migrated state with the original save use this, so the comparison of every older field
// stays exactly as strict as before.
const saves = require("../../src/save.js");

function withoutV15(state) {
  const copy = { ...state };
  for (const name of saves.NATURAL_KEYS) delete copy[name];
  return copy;
}

module.exports = { withoutV15 };
