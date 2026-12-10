const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const space = require("../src/hive-space");
const storage = require("../src/hive-storage");

function finishingPhase(phase, target, cargo = 0) {
  return { phase, target, cargo, elapsed: colony.phaseTicks(phase, target) - 1 };
}

test("water use and flower regrowth are visible to workers departing on the same tick", () => {
  const s = colony.initialState(425);
  s.tick = 119;
  s.flowers.forEach(flower => { flower.nectar = 0; });
  s.flowers[3].regen = colony.settings.regenTicks - 1;
  s.bees = [finishingPhase("rest", null), finishingPhase("rest", null)];
  colony.seedWorkerHistory(s);
  colony.seedHeldWater(s, 7);

  colony.advance(s, 1);

  assert.equal(colony.waterStock(s), 6);
  assert.equal(s.flowers[3].nectar, 1);
  // GAME-035: a dispatched bee first walks to the entrance ("leave"); the targets are the same as before.
  assert.deepEqual(s.bees.map(bee => [bee.phase, bee.target]), [
    ["leave", colony.flowerSites.length], ["leave", 3],
  ]);
});

test("a partial harvest frees reserved space only for workers later in the same tick", () => {
  for (const harvestFirst of [false, true]) {
    const s = colony.initialState(425);
    s.tick = colony.ticksPerDay / 2; // GAME-036: daytime demand (tick 0 is midnight)
    s.delivered = storage.deposit(s, storage.cellCapacity - 3, true);
    s.flowers[0].nectar = 2;
    const harvesting = finishingPhase("gather", 0);
    const waiting = finishingPhase("rest", null);
    s.bees = harvestFirst ? [harvesting, waiting] : [waiting, harvesting];
    Object.assign(harvesting, colony.newWorker(s), finishingPhase("gather", 0));
    Object.assign(waiting, colony.newWorker(s), finishingPhase("rest", null));
    colony.seedHeldWater(s, 8);

    colony.advance(s, 1);

    assert.equal(harvesting.cargo, 2);
    assert.equal(harvesting.phase, "inbound");
    assert.equal(waiting.phase, harvestFirst ? "leave" : "rest");
    assert.equal(waiting.target, harvestFirst ? 1 : null);
  }
});

test("expansion spends honey before the queen, and arriving nectar cannot make up the cost", () => {
  const s = colony.initialState(425);
  s.cells.push({ ...colony.hiveSite(1) });
  space.appendCell(s.hive3d);
  s.stores.push(null);
  const cargo = colony.settings.load;
  const initialStock = storage.deposit(s, colony.expansionCost(s), true);
  s.delivered = initialStock;
  s.tick = 149;
  s.buildAt = 150;
  s.bees = [finishingPhase("inbound", 0, cargo)];
  colony.seedWorkerHistory(s);

  colony.advance(s, 1);

  // GAME-035: the arriving bee now carries its nectar in through the entrance instead of storing it on landing,
  // so on this tick nothing is delivered yet; expansion still spends only the mature honey.
  assert.equal(s.delivered, initialStock);
  assert.equal(s.bees[0].phase, "store");
  assert.equal(s.bees[0].cargo, cargo);
  assert.equal(s.cells.length, 3);
  assert.equal(storage.summary(s).honey, 0);
  assert.equal(storage.summary(s).fresh, 0);
  assert.deepEqual(s.brood, []);
});
