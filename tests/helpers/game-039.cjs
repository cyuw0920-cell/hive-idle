"use strict";
// GAME-039-0 test helpers: a fake localStorage, and a v14 save string made from a current state.
const saves = require("../../src/save.js");

function installStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

// The bytes a c06dede game would have written for this state: no v15 field, saveVersion 14.
function v14Raw(state, savedAt) {
  const save = JSON.parse(saves.write(state, savedAt));
  for (const name of saves.NATURAL_KEYS) delete save.state[name];
  save.saveVersion = 14;
  return JSON.stringify(save);
}

module.exports = { installStorage, v14Raw };
