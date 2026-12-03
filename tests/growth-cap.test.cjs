const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const nursery = require("../src/nursery");
const space = require("../src/hive-space");
const storage = require("../src/hive-storage");
const saves = require("../src/save");

function disk(radius) {
  const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  const cells = [{ q: 0, r: 0 }];
  const seen = new Set(["0,0"]);
  for (const cell of cells) {
    for (const [dq, dr] of directions) {
      const next = { q: cell.q + dq, r: cell.r + dr };
      const key = next.q + "," + next.r;
      const reach = Math.max(Math.abs(next.q), Math.abs(next.r), Math.abs(next.q + next.r));
      if (reach > radius || seen.has(key)) continue;
      seen.add(key);
      cells.push(next);
    }
  }
  return cells;
}

test("wider 2D ring keeps the original radius-6 coordinates in front", () => {
  const original = disk(6);
  assert.equal(original.length, 127);
  original.forEach((cell, index) => {
    assert.deepEqual(colony.hiveSite(index), cell);
  });
  assert.ok(colony.hiveSite(127));
  assert.equal(colony.hiveSite(colony.maxCells - 1).q !== undefined, true);
  assert.equal(colony.maxCells, 192);
});

test("larger layouts extend the same 96-cell hives without renumbering them", () => {
  for (const seed of [424242, 9, 10643, 717738]) {
    const before = space.layoutForCount(96, seed);
    const after = space.layoutForCount(colony.maxCells, seed);
    assert.deepEqual(after.cells.slice(0, 96), before.cells);
    assert.equal(space.validLayout(after, colony.maxCells), true);
    const oldLayers = new Set(before.cells.map((cell) => cell.layer));
    const newLayers = new Set(after.cells.map((cell) => cell.layer));
    assert.ok(newLayers.size > oldLayers.size);
    const fattest = (cells) => Math.max(...cells.reduce((map, cell) => {
      map.set(cell.layer, (map.get(cell.layer) ?? 0) + 1);
      return map;
    }, new Map()).values());
    assert.ok(fattest(after.cells) > fattest(before.cells));
  }
});

test("worker cap stays on the old curve through 96 cells and then keeps climbing", () => {
  const cap = (count) => nursery.capacity({ cells: Array(count) });
  assert.equal(cap(1), 3);
  assert.equal(cap(18), 34);
  assert.equal(cap(82), 118);
  assert.equal(cap(83), 120);
  assert.equal(cap(96), 120);
  assert.equal(cap(97), 121);
  assert.equal(cap(192), 240);
  assert.equal(nursery.maxWorkers, 240);
});

test("expansion prices below 96 cells stay payable, and new cells never cost more than a full hive", () => {
  const previous = [];
  for (let count = 1; count < colony.maxCells; count++) {
    const state = { cells: Array(count) };
    const cost = colony.expansionCost(state);
    const reserved = count === 1 ? 0 : nursery.limit(count);
    const payable = (count - reserved) * storage.cellCapacity;
    assert.ok(cost <= payable, "payable at " + count);
    if (count < 96 && count >= 19) {
      const extra = count - 19;
      assert.equal(cost, 240 + extra * 14 + Math.floor(extra * extra / 4));
    }
    if (previous.length) assert.ok(cost >= previous.at(-1));
    previous.push(cost);
  }
});

test("saved cell identity survives, and growth past the old cap keeps both cell lists aligned", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-007-mature-v2.json"), "utf8");
  const saved = saves.read(raw).save.state;
  const cells = structuredClone(saved.cells);
  const hive = structuredClone(saved.hive3d.cells);
  const queen = saved.queen.cell;
  const stores = structuredClone(saved.stores);
  assert.deepEqual(saved.cells, cells);
  assert.deepEqual(saved.hive3d.cells, hive);
  assert.equal(saved.queen.cell, queen);
  assert.deepEqual(saved.stores, stores);

  const state = colony.initialState(425);
  const seen = [];
  while (state.cells.length < colony.maxCells) {
    const before = state.hive3d.cells.map((cell) => ({ ...cell }));
    state.brood = [];
    state.stores = Array(state.cells.length).fill(null);
    state.buildAt = state.tick;
    const cost = colony.expansionCost(state);
    assert.equal(storage.deposit(state, cost, true), cost);
    state.delivered += cost;
    colony.advance(state, 1);
    assert.equal(state.cells.length, before.length + 1);
    assert.deepEqual(state.hive3d.cells.slice(0, before.length), before);
    assert.equal(state.hive3d.cells.length, state.cells.length);
    assert.equal(state.stores.length, state.cells.length);
    assert.deepEqual(state.cells.at(-1), colony.hiveSite(before.length));
    seen.push(state.queen.cell);
  }
  state.buildAt = state.tick;
  state.delivered += storage.deposit(state, colony.expansionCost(state), true);
  colony.advance(state, 1);
  assert.equal(state.cells.length, colony.maxCells);
  assert.ok(seen.every((index) => index >= 0 && index < colony.maxCells));
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});
