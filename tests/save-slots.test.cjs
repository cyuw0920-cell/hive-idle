"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const saves = require("../src/save");
const colony = require("../src/colony");

test("GAME-037: 3 slots, legacy migration, rename and delete", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  store.clear();
  assert.equal(saves.getActiveSlot(), 1);

  const names = saves.getSlotNames();
  assert.equal(names[1], "遊戲紀錄 1");
  assert.equal(names[2], "遊戲紀錄 2");
  assert.equal(names[3], "遊戲紀錄 3");

  saves.setSlotName(1, "我的蜂巢 A");
  assert.equal(saves.getSlotNames()[1], "我的蜂巢 A");

  const state = colony.initialState(123);
  const legacyRaw = saves.write(state, 1000);
  store.set(saves.key, legacyRaw);

  const slot1Read = saves.readSlot(1);
  assert.equal(slot1Read.kind, "ready");

  saves.setActiveSlot(2);
  assert.equal(saves.getActiveSlot(), 2);
  saves.writeSlot(2, state, 2000);
  assert.equal(saves.readSlot(2).kind, "ready");

  saves.deleteSlot(2);
  assert.equal(saves.readSlot(2).kind, "empty");
});
