"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const saves = require("../src/save");
const colony = require("../src/colony");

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

function colonyOf(seed, tick) {
  const state = colony.initialState(seed);
  state.tick = tick;
  return state;
}

test("GAME-037: names, active slot and one legacy migration", () => {
  const store = installStorage();
  assert.equal(saves.getActiveSlot(), null);

  const names = saves.getSlotNames();
  assert.equal(names[1], "遊戲紀錄 1");
  assert.equal(names[2], "遊戲紀錄 2");
  assert.equal(names[3], "遊戲紀錄 3");

  const state = colonyOf(123, 4);
  const legacyRaw = saves.write(state, 1000);
  store.set(saves.key, legacyRaw);

  const slot1Read = saves.readSlot(1);
  assert.equal(slot1Read.kind, "ready");
  assert.equal(slot1Read.save.state.hive3d.seed, 123);
  assert.equal(slot1Read.save.savedAt, 1000);
  assert.equal(store.has(saves.key), false);
  assert.equal(store.get(saves.legacyBackupKey), legacyRaw);
  assert.equal(store.get(saves.legacyDoneKey), "1");
  assert.equal(saves.readSlot(2).kind, "empty");
  assert.equal(saves.readSlot(3).kind, "empty");

  saves.readSlot(1);
  assert.equal(store.get(saves.slotKey(1)), saves.write(state, 1000));

  const session = saves.createSlotSession();
  assert.equal(session.rename(1, "我的蜂巢 A").ok, true);
  assert.equal(saves.getSlotNames()[1], "我的蜂巢 A");
  assert.equal(session.rename(2, "空槽不能改名").ok, false);
  assert.equal(saves.getSlotNames()[2], "遊戲紀錄 2");
});

test("GAME-037: deleting slot 1 does not revive the archived legacy colony", () => {
  const store = installStorage();
  const legacyRaw = saves.write(colonyOf(7, 3), 1000);
  store.set(saves.key, legacyRaw);
  assert.equal(saves.readSlot(1).kind, "ready");

  saves.deleteSlot(1);
  assert.equal(saves.readSlot(1).kind, "empty");
  assert.equal(store.has(saves.slotKey(1)), false);
  assert.equal(store.has(saves.key), false);
  assert.equal(store.get(saves.legacyBackupKey), legacyRaw);

  saves.readSlot(1);
  saves.readSlot(2);
  assert.equal(store.has(saves.slotKey(1)), false);
});

test("GAME-037: a leftover legacy file does not refill slot 1 after the slot system was already used", () => {
  const store = installStorage();
  const legacyRaw = saves.write(colonyOf(8, 3), 1000);
  store.set(saves.key, legacyRaw);
  store.set(saves.slotNamesKey, JSON.stringify({ 1: "遊戲紀錄 1", 2: "遊戲紀錄 2", 3: "遊戲紀錄 3" }));
  assert.equal(saves.slotNamesKey, "hive-idle.slotNames");

  assert.equal(saves.readSlot(1).kind, "empty");
  assert.equal(store.has(saves.slotKey(1)), false);
  assert.equal(store.has(saves.key), false);
  assert.equal(store.get(saves.legacyBackupKey), legacyRaw);
});

test("GAME-037: a damaged legacy file is not an empty slot and is not migrated over", () => {
  const store = installStorage();
  store.set(saves.key, "{");
  assert.equal(saves.readSlot(1).kind, "invalid");
  assert.equal(store.get(saves.key), "{");
  assert.equal(store.has(saves.slotKey(1)), false);
  assert.equal(saves.slotControls("invalid").newGame, false);
  assert.equal(saves.slotControls("invalid").import, false);
  assert.equal(saves.slotControls("empty").rename, false);
  assert.deepEqual(
    [saves.slotControls("empty").newGame, saves.slotControls("empty").import],
    [true, true],
  );
});

test("GAME-037: creating a slot must not treat the previous slot raw as a cross-tab conflict", () => {
  const store = installStorage();
  const older = colonyOf(1, 11);
  const newer = colonyOf(2, 22);
  const slot1Raw = saves.writeSlot(1, older, 1000);
  assert.equal(store.get(saves.slotKey(1)), slot1Raw);

  assert.equal(saves.commitSlot(2, newer, 2000, slot1Raw), null);
  assert.equal(saves.readSlot(2).kind, "empty");
  assert.equal(store.get(saves.slotKey(1)), slot1Raw);

  const written = saves.commitSlot(2, newer, 2000, null);
  assert.equal(typeof written, "string");
  assert.equal(saves.readSlot(2).save.state.hive3d.seed, 2);
  assert.equal(saves.readSlot(1).save.state.hive3d.seed, 1);

  assert.equal(saves.commitSlot(2, colonyOf(3, 33), 3000, null), null);
  assert.equal(saves.readSlot(2).save.state.hive3d.seed, 2);
});

test("GAME-037: new game, delete of the active slot, and import stay on the right record", () => {
  installStorage();
  const session = saves.createSlotSession();
  assert.equal(session.boot().kind, "none");
  assert.equal(session.persist(colonyOf(9, 9), 900), false);
  assert.equal(saves.readSlot(1).kind, "empty");

  const first = colonyOf(1, 11);
  const started = session.newGame(1, null, first, 1000);
  assert.equal(started.ok, true);
  assert.equal(session.activeSlot, 1);
  assert.equal(session.writable, true);
  assert.equal(session.savedRaw, localStorage.getItem(saves.slotKey(1)));

  const second = colonyOf(2, 22);
  const created = session.newGame(2, first, second, 2000);
  assert.equal(created.ok, true);
  assert.equal(session.lockReason, null);
  assert.equal(session.activeSlot, 2);
  assert.equal(session.savedRaw, localStorage.getItem(saves.slotKey(2)));
  assert.equal(saves.readSlot(1).save.state.hive3d.seed, 1);
  assert.equal(saves.readSlot(1).save.state.tick, 11);
  assert.equal(saves.readSlot(2).save.state.hive3d.seed, 2);
  assert.notEqual(session.savedRaw, localStorage.getItem(saves.slotKey(1)));

  const slot2Raw = localStorage.getItem(saves.slotKey(2));
  const deleted = session.deleteRecord(2, slot2Raw);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.clearedActive, true);
  assert.equal(session.activeSlot, null);
  assert.equal(session.persist(colonyOf(5, 55), 2500), false);
  assert.equal(saves.readSlot(2).kind, "empty");
  assert.equal(localStorage.getItem(saves.slotKey(2)), null);
  assert.equal(saves.readSlot(1).save.state.tick, 11);

  const resumed = saves.createSlotSession();
  assert.equal(resumed.boot().kind, "none");
  assert.equal(resumed.activeSlot, null);
  assert.equal(saves.readSlot(1).save.state.tick, 11);
  const again = colonyOf(2, 44);
  assert.equal(resumed.newGame(2, null, again, 2600).ok, true);
  const imported = colonyOf(4, 40);
  assert.equal(resumed.importToEmpty(3, imported, 4000).ok, true);
  assert.equal(resumed.activeSlot, 2);
  assert.equal(saves.readSlot(3).save.state.hive3d.seed, 4);
  assert.equal(saves.readSlot(3).save.savedAt, 4000);
  assert.equal(resumed.importToEmpty(3, colonyOf(6, 60), 5000).ok, false);
  assert.equal(saves.readSlot(3).save.state.hive3d.seed, 4);

  const otherRaw = localStorage.getItem(saves.slotKey(3));
  assert.equal(resumed.deleteRecord(3, otherRaw).ok, true);
  assert.equal(resumed.activeSlot, 2);
  assert.equal(saves.readSlot(3).kind, "empty");
  assert.equal(resumed.persist(again, 2700), true);
  assert.equal(saves.readSlot(3).kind, "empty");
  assert.equal(saves.readSlot(2).kind, "ready");
});

test("GAME-037: a stale source save locks before the new slot is written", () => {
  installStorage();
  const session = saves.createSlotSession();
  const first = colonyOf(1, 11);
  assert.equal(session.newGame(1, null, first, 1000).ok, true);
  localStorage.setItem(saves.slotKey(1), saves.write(colonyOf(9, 19), 1500));

  const created = session.newGame(2, first, colonyOf(2, 22), 2000);
  assert.equal(created.ok, false);
  assert.equal(created.reason, "source");
  assert.equal(session.writable, false);
  assert.equal(session.activeSlot, 1);
  assert.equal(saves.readSlot(2).kind, "empty");
  assert.match(session.lockReason, /另一分頁/);
});

test("GAME-037: another tab's slot pointer or legacy key does not lock this tab", () => {
  installStorage();
  const session = saves.createSlotSession();
  assert.equal(session.newGame(1, null, colonyOf(1, 11), 1000).ok, true);
  session.noteExternal(saves.key);
  session.noteExternal(saves.activeSlotKey);
  session.noteExternal(saves.slotKey(2));
  assert.equal(session.writable, true);

  localStorage.setItem(saves.slotKey(1), saves.write(colonyOf(3, 33), 3000));
  session.noteExternal(saves.slotKey(1));
  assert.equal(session.writable, false);
  assert.equal(session.persist(colonyOf(1, 11), 4000), false);
  assert.equal(saves.readSlot(1).save.state.hive3d.seed, 3);
});

test("GAME-037: delete confirmation misses when the slot changed, and switch keeps the destination raw", () => {
  installStorage();
  const session = saves.createSlotSession();
  const first = colonyOf(1, 11);
  const second = colonyOf(2, 22);
  session.newGame(1, null, first, 1000);
  session.newGame(2, first, second, 2000);
  const seen = localStorage.getItem(saves.slotKey(1));
  localStorage.setItem(saves.slotKey(1), saves.write(colonyOf(8, 80), 1800));
  assert.equal(session.deleteRecord(1, seen).ok, false);
  assert.equal(saves.readSlot(1).save.state.hive3d.seed, 8);

  assert.equal(session.persist(second, 2100), true);
  const destination = localStorage.getItem(saves.slotKey(1));
  const switched = session.switchTo(1);
  assert.equal(switched.ok, true);
  assert.equal(session.activeSlot, 1);
  assert.equal(session.savedRaw, destination);
  assert.equal(session.persist(switched.save.state, 2200), true);
  assert.equal(saves.readSlot(2).save.state.tick, 22);
});
