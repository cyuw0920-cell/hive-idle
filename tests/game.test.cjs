const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");
const nursery = require("../src/nursery.js");

// GAME-035: the bee now walks to the entrance and goes through it before flying, and after landing it comes in,
// walks to a cell and unloads there (old: outbound on the dispatch tick, nectar stored on the landing tick).
test("a worker flies both ways, collects from a flower, deposits, and departs again", () => {
  const state = colony.initialState();
  const bee = state.bees[0];
  const motion = colony.combMotion;
  assert.equal(state.cells.length, 1);
  assert.equal(state.bees.length, 1);
  assert.equal(state.flowers.length, 6);
  colony.advance(state, colony.settings.restTicks);
  assert.equal(bee.phase, "leave");
  const out = bee.exit.walk.steps + motion.portalTicks;
  colony.advance(state, out - 1);
  assert.equal(bee.phase, "leave");
  colony.advance(state, 1);
  assert.equal(bee.phase, "outbound");
  const target = bee.target;
  const flight = colony.phaseTicks(bee.phase, target);
  colony.advance(state, 1);
  assert.notEqual(colony.beePosition(bee).x, colony.home.x);
  colony.advance(state, flight - 1);
  assert.equal(bee.phase, "gather");
  colony.advance(state, colony.settings.gatheringTicks);
  assert.equal(bee.phase, "inbound");
  assert.equal(state.flowers[target].nectar, 12);
  assert.equal(bee.cargo, 6);
  assert.equal(stock.summary(state).total, 0);
  colony.advance(state, flight);
  assert.equal(bee.phase, "store");
  assert.equal(bee.store.stage, "enter");
  assert.equal(bee.target, null);
  assert.equal(bee.cargo, 6);
  assert.equal(stock.summary(state).total, 0);
  colony.advance(state, motion.portalTicks);
  assert.equal(bee.store.stage, "walk");
  colony.advance(state, bee.store.walk.steps);
  assert.equal(bee.store.stage, "unload");
  assert.equal(stock.summary(state).total, 0);
  colony.advance(state, motion.unloadTicks - 1);
  assert.equal(stock.summary(state).total, 0);
  colony.advance(state, 1);
  assert.equal(bee.phase, "rest");
  assert.equal(bee.cargo, 0);
  assert.equal(stock.summary(state).total, 6);
  assert.equal(state.delivered, 6);
  colony.advance(state, colony.settings.restTicks);
  assert.equal(bee.phase, "leave");
});

test("flowers recover and workers wait while all flowers are empty", () => {
  const state = colony.initialState();
  state.flowers.forEach((flower) => { flower.nectar = 0; });
  colony.advance(state, colony.settings.regenTicks - 1);
  assert.equal(state.bees[0].phase, "rest");
  colony.advance(state, colony.settings.restTicks);
  // GAME-035: dispatched means "leave" (walking to the entrance) instead of "outbound".
  assert.equal(state.bees[0].phase, "leave");
  assert.ok(state.flowers.every((flower) => flower.nectar === 1));
});

test("first expansion, timed brood, connected cell growth and long-run foraging", (context) => {
  const state = colony.initialState();
  // GAME-035: walking, going through the entrance and unloading make each trip longer. Default seed, before → after:
  // first expansion 1172 → 2501, first egg 1913 → 3136, second worker 7653 → 11790 (Owner: no compensation).
  // GAME-036: the lone bee now sleeps after about 700 ticks of work. 2501 → 2985, 3136 → 3684, 11790 → 15840.
  while (state.cells.length === 1 && state.tick < 3600) colony.advance(state, 1);
  assert.equal(state.cells.length, 2);
  assert.equal(state.delivered, 36);
  assert.equal(stock.summary(state).honey, 18);
  assert.equal(stock.summary(state).fresh, 0);
  const expansionSeconds = state.tick / 10;
  while (!state.brood.length && state.tick < 4400) colony.advance(state, 1);
  assert.equal(nursery.stage(state.brood[0], state.tick), "egg");
  const bees = state.bees.length;
  while (state.bees.length === bees && state.tick < 18000) colony.advance(state, 1);
  assert.equal(state.bees.length, bees + 1);
  context.diagnostic("首擴 " + expansionSeconds + " 秒，第二隻工蜂 " + state.tick / 10 + " 秒");
  colony.advance(state, 6 * 60 * 60 * 10);
  assert.ok(state.cells.length > 19 && state.cells.length <= colony.maxCells);
  assert.ok(state.bees.length <= nursery.maxWorkers);
  assert.equal(new Set(state.cells.map(colony.cellKey)).size, state.cells.length);
  state.cells.forEach((cell, index) => {
    if (index === 0) return;
    assert.ok(state.cells.slice(0, index).some(({ q, r }) => colony.radius({ q: q - cell.q, r: r - cell.r }) === 1));
  });
  const delivered = state.delivered;
  colony.advance(state, 60 * 10);
  assert.ok(state.delivered > delivered);
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});

test("save restores mid-flight progress and replays elapsed time using the same simulation", () => {
  const state = colony.initialState();
  while (state.bees[0].phase !== "inbound") colony.advance(state, 1);
  colony.advance(state, 3);
  assert.equal(state.bees[0].phase, "inbound");
  const raw = saves.write(state, 10_000);
  const result = saves.read(raw);
  assert.equal(result.kind, "ready");
  assert.equal(result.save.saveVersion, 14);
  assert.equal(result.save.savedAt, 10_000);
  assert.deepEqual(result.save.state, state);
  const offline = saves.catchUp(result.save, 75_000);
  assert.equal(offline.ticks, 650);
  assert.ok(offline.delivered > 0);
  assert.deepEqual(result.save.state, colony.advance(state, 650));
});

test("offline replay caps elapsed time and tolerates clock rollback", () => {
  const load = saves.read(saves.write(colony.initialState(), 10_000)).save;
  assert.equal(saves.catchUp(load, 9_000).ticks, 0);
  const result = saves.catchUp(load, 10_000 + saves.offlineLimitMs * 2);
  assert.equal(result.ticks * colony.settings.stepMs, saves.offlineLimitMs);
  assert.equal(result.capped, true);
});

test("empty, malformed or future saves never enter the simulation", () => {
  assert.equal(saves.read(null).kind, "empty");
  assert.equal(saves.read("{").kind, "invalid");
  assert.equal(saves.read('{"saveVersion":15}').kind, "future");
  const state = colony.initialState();
  state.cells[0].q = 2;
  assert.equal(saves.read(saves.write(state)).kind, "invalid");
  state.cells[0].q = 0;
  state.bees[0].phase = "outbound";
  assert.equal(saves.read(saves.write(state)).kind, "invalid");
});
