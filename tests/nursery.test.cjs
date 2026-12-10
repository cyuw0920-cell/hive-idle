const { withoutLife } = require("./helpers/worker-life.cjs");
const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const colony = require("../src/colony");
const nursery = require("../src/nursery");
const space = require("../src/hive-space");
const saves = require("../src/save");
const file = fs.readFileSync(path.join(__dirname, "fixtures/game-007-mature-v2.json"), "utf8");
const mature = () => saves.read(file).save;

test("mature upgrade preserves exact workers, positions and nectar, with no retroactive brood or offline advancement", () => {
  const source = JSON.parse(file);
  const result = saves.read(file);
  assert.equal(result.sourceVersion, 2);
  assert.equal(result.save.saveVersion, 14);
  const s = result.save.state;
  assert.equal(s.cells.length, 19);
  assert.equal(s.bees.length, 38);
  assert.equal(stock.summary(s).total + s.legacyReserve, 13000);
  for (const key of ["cells", "hive3d", "bees", "flowers", "tick", "events"]) {
    assert.deepEqual(withoutLife(s)[key], source.state[key]);
  }
  assert.deepEqual(s.queen, mature().state.queen);
  assert.deepEqual(s.brood, []);
  assert.equal(saves.catchUp(result.save, source.savedAt + 2000000, result.sourceVersion).ticks, 0);
  assert.deepEqual(s, mature().state);
  colony.advance(s, 600);
  assert.equal(s.cells.length, 19);
  assert.equal(s.bees.length, 38);
});

test("the 39th worker hatches only after an egg, larva and capped interval in the same cell", () => {
  const s = mature().state;
  let guard = 0;
  while (!s.brood.length && guard < 500) {
    colony.advance(s, 1);
    guard++;
  }
  const baby = s.brood[0];
  assert.ok(baby, "egg delivered");
  assert.equal(baby.cell, s.queen.cell);
  assert.equal(nursery.stage(baby, s.tick), "egg");
  assert.equal(s.bees.length, 38);
  colony.advance(s, nursery.times.egg);
  assert.equal(nursery.stage(baby, s.tick), "larva");
  assert.equal(baby.feeds, 0);
  guard = 0;
  while (baby.feeds < nursery.feedCount && guard < 2000) {
    colony.advance(s, 1);
    guard++;
  }
  assert.equal(baby.feeds, nursery.feedCount);
  guard = 0;
  while (nursery.stage(baby, s.tick) !== "capped" && guard < 2000) {
    colony.advance(s, 1);
    guard++;
  }
  assert.equal(nursery.stage(baby, s.tick), "capped");
  assert.ok(s.brood.some((other) => other !== baby && nursery.stage(other, s.tick) !== "capped"));
  const beforeHatch = s.bees.length;
  const remain = nursery.times.egg + nursery.times.larva + nursery.times.capped - nursery.ageOf(baby, s.tick);
  colony.advance(s, remain - 1);
  assert.equal(s.bees.length, beforeHatch);
  colony.advance(s, 1);
  assert.equal(s.bees.length, beforeHatch + 1);
  assert.deepEqual(s.emergence, { cell: baby.cell, tick: s.tick });
  assert.ok(!s.brood.includes(baby));
  assert.ok(!("target" in s.queen) && !("cargo" in s.queen));
});

test("resource and brood space limit laying, and offline replay is the same as foreground", () => {
  const s = mature().state;
  const dry = structuredClone(s);
  dry.legacyReserve = 0;
  dry.stores.fill(null);
  dry.queen.layAt = dry.tick;
  dry.bees.forEach((bee) => Object.assign(bee, { phase: "rest", elapsed: 0, target: null, cargo: 0 }));
  colony.advance(dry, 1);
  assert.deepEqual(dry.brood, []);
  const crowded = structuredClone(s);
  const slots = nursery.limit(crowded.cells.length);
  crowded.brood = Array.from({ length: slots }, (_, cell) => ({ cell, bornAt: crowded.tick - slots + cell }));
  crowded.queen.layAt = crowded.tick;
  colony.advance(crowded, 1);
  assert.equal(crowded.brood.length, slots);
  const online = colony.advance(structuredClone(s), 12000);
  const offline = saves.read(saves.write(s, 1)).save;
  saves.catchUp(offline, 6000001);
  assert.deepEqual(offline.state, online);
  assert.ok(online.cells.length > 20 && online.cells.length < 40);
  assert.ok(online.bees.length > 38 && online.bees.length < 60);
});

test("growth reaches the tested safety caps with varied layers and connected new cells", () => {
  const s = mature().state;
  s.legacyReserve = s.delivered = 1_000_000;
  stock.restore(s);
  colony.advance(s, 6 * 60 * 60 * 10);
  assert.ok(s.cells.length > 96 && s.cells.length <= colony.maxCells);
  assert.equal(s.cells.length, s.hive3d.cells.length);
  assert.equal(s.stores.length, s.cells.length);
  assert.ok(nursery.capacity(s) > 120);
  assert.ok(s.bees.length > 0 && s.bees.length <= nursery.capacity(s));
  assert.ok(nursery.capacity(s) <= nursery.maxWorkers);
  assert.equal(saves.read(saves.write(s)).kind, "ready");
  for (const seed of [424242, 9, 10643, 717738]) {
    const layout = space.layoutForCount(96, seed);
    const layers = new Map();
    const seen = new Set();
    layout.cells.forEach((cell, index) => {
      if (index > 0) assert.ok(space.adjacent(cell).some((neighbor) => seen.has(space.key(neighbor))));
      seen.add(space.key(cell));
      layers.set(cell.layer, (layers.get(cell.layer) ?? 0) + 1);
    });
    assert.ok(layers.size >= 4);
    assert.ok(new Set(layers.values()).size >= 3);
    assert.ok(Math.max(...layers.values()) < 38);
  }
});
