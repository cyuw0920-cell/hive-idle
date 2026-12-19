const { withoutLife } = require("./helpers/worker-life.cjs");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony.js");
const space = require("../src/hive-space.js");
const saves = require("../src/save.js");

const legacyRaw = readFileSync(join(__dirname, "fixtures", "game-001-save-v1.json"), "utf8");
const legacy = JSON.parse(legacyRaw);

test("migration preserves all GAME-001 state and creates a stable layout", () => {
  const first = saves.read(legacyRaw);
  assert.equal(first.kind, "ready");
  assert.equal(first.sourceVersion, 1);
  assert.equal(first.save.saveVersion, 15);
  assert.equal(first.save.savedAt, legacy.savedAt);
  const { hive3d, queen, buildAt, emergence, brood, weatherStart, water, stores, legacyReserve, ...core } = withoutLife(first.save.state);
  const { brood: oldBrood, nectar, ...oldCore } = legacy.state;
  assert.deepEqual(withoutV15(core), oldCore);
  assert.equal(stock.summary(first.save.state).total + legacyReserve, nectar);
  assert.equal(weatherStart, core.tick);
  assert.equal(water, colony.initialWater(core.bees.length));
  assert.deepEqual(brood, []);
  assert.equal(queen.credit, oldBrood !== null);
  assert.ok(buildAt > core.tick);
  assert.equal(emergence, null);
  assert.equal(hive3d.cells.length, core.cells.length);
  assert.ok(space.validLayout(hive3d, core.cells.length));
  assert.deepEqual(saves.read(legacyRaw).save.state.hive3d, hive3d);
  const restored = saves.read(saves.write(first.save.state, legacy.savedAt));
  assert.equal(restored.sourceVersion, 15);
  assert.deepEqual(restored.save, first.save);
});

test("live and offline simulation append exactly one connected slot per expansion", () => {
  const offline = saves.read(legacyRaw).save;
  const start = structuredClone(offline.state);
  const live = structuredClone(start);
  // GAME-035: trips now walk through the entrance and unload in a cell, so the first new worker of this fixture
  // emerges at 2516 ticks (was 2296); the window grows from 2400 to 3000 ticks.
  const result = saves.catchUp(offline, legacy.savedAt + 300_000);
  assert.equal(result.ticks, 3000);
  colony.advance(live, result.ticks);
  assert.deepEqual(offline.state, live);
  assert.ok(live.cells.length > start.cells.length);
  assert.ok(live.bees.length > start.bees.length);
  assert.ok(live.delivered > start.delivered);
  assert.deepEqual(live.hive3d.cells.slice(0, start.cells.length), start.hive3d.cells);
  assert.equal(live.hive3d.cells.length, live.cells.length);
  assert.ok(space.validLayout(live.hive3d, live.cells.length));
  assert.deepEqual(saves.read(saves.write(live)).save.state, live);
});

test("current saves keep actual stored coordinates and rejects mismatched or disconnected layouts", () => {
  const snapshot = saves.read(legacyRaw).save;
  const cells = [{ q: 0, r: 0, layer: 0 }, { q: 0, r: 0, layer: 1 }, { q: 0, r: 0, layer: 2 }];
  snapshot.state.hive3d.cells = cells;
  const saved = saves.read(JSON.stringify(snapshot));
  assert.equal(saved.kind, "ready");
  assert.deepEqual(saved.save.state.hive3d.cells, cells);
  colony.advance(saved.save.state, 1200);
  assert.deepEqual(saved.save.state.hive3d.cells.slice(0, cells.length), cells);
  assert.ok(saved.save.state.hive3d.cells.length > cells.length);
  assert.ok(space.validLayout(saved.save.state.hive3d, saved.save.state.cells.length));
  for (const corrupt of [cells.slice(0, 2), [cells[0], cells[0], cells[2]], [cells[0], { q: 5, r: 0, layer: 0 }, cells[2]]]) {
    snapshot.state.hive3d.cells = corrupt;
    assert.equal(saves.read(JSON.stringify(snapshot)).kind, "invalid");
  }
  const invalidLegacy = structuredClone(legacy);
  invalidLegacy.state.cells = [];
  assert.equal(saves.read(JSON.stringify(invalidLegacy)).kind, "invalid");
});
