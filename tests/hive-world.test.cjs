const { withoutLife } = require("./helpers/worker-life.cjs");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");
const world = require("../src/hive-world.js");
const space = require("../src/hive-space.js");

const loadFixture = (name) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const v2 = loadFixture("game-003-save-v2.json");
const initial = () => saves.read(v2).save.state;
const xyz = (point) => [point.x, point.y, point.z];
const almost = (actual, expected) => actual.forEach((value, axis) =>
  assert.ok(Math.abs(value - expected[axis]) < 1e-8));

test("the v2 fixture round-trips unchanged and world layout derives only from saved cells", () => {
  const original = JSON.parse(v2);
  const restored = saves.read(v2);
  assert.equal(restored.sourceVersion, 2);
  assert.equal(restored.save.saveVersion, 15);
  const { queen, buildAt, emergence, brood, weatherStart, water, stores, legacyReserve, ...core } = withoutLife(restored.save.state);
  const { brood: oldBrood, nectar, ...legacyCore } = original.state;
  assert.deepEqual(withoutV15(core), legacyCore);
  assert.equal(stock.summary(restored.save.state).total + legacyReserve, nectar);
  assert.equal(weatherStart, core.tick);
  assert.equal(water, colony.initialWater(core.bees.length));
  assert.deepEqual(brood, []);
  assert.equal(queen.credit, oldBrood !== null);
  assert.ok(buildAt > core.tick);
  assert.equal(emergence, null);
  assert.deepEqual(saves.read(saves.write(restored.save.state, original.savedAt)).save, restored.save);
  assert.deepEqual(world.create(restored.save.state.hive3d.cells), world.create(original.state.hive3d.cells));
  assert.ok(restored.save.state.bees.length > 1);

  const legacy = saves.read(loadFixture("game-001-save-v1.json"));
  assert.equal(legacy.sourceVersion, 1);
  assert.equal(legacy.save.saveVersion, 15);
  assert.equal(world.create(legacy.save.state.hive3d.cells).flowers.length, colony.flowerSites.length);
});

test("each flight lands at the exact flower target and uses the exterior entrance", () => {
  const state = initial();
  const scene = world.create(state.hive3d.cells);
  const centers = state.hive3d.cells.map(space.center);
  assert.deepEqual(scene.entrance, scene.portal.point);
  assert.deepEqual(scene.entrance.slice(1), [0, 0]);
  assert.ok(scene.entrance[0] > scene.portal.x && scene.entrance[0] < scene.portal.x + scene.portal.depth);
  assert.ok(scene.ground < Math.min(...centers.map((center) => center[1])) - 1);
  assert.equal(world.create(colony.initialState().hive3d.cells).foot, -.49);
  assert.equal(scene.flowers.length, 6);

  for (const { id, name, bloom } of scene.flowers) {
    const original = colony.flowerSites[id];
    assert.equal(name, original.name);
    assert.ok(Math.abs(bloom[0] / .033 - (original.x - colony.home.x)) < 1e-8);
    assert.ok(Math.abs(bloom[2] / .036 - (original.y - colony.home.y)) < 1e-8);
    const aboveBloom = [bloom[0], bloom[1] + .25, bloom[2]];
    const outbound = { phase: "outbound", elapsed: 0, target: id, cargo: 0 };
    const inbound = { ...outbound, phase: "inbound", cargo: 3 };
    const duration = colony.phaseTicks("outbound", id);
    almost(xyz(world.flightPoint(scene, outbound, 0)), scene.entrance);
    almost(xyz(world.flightPoint(scene, outbound, 0, duration)), aboveBloom);
    almost(xyz(world.flightPoint(scene, inbound, 0)), aboveBloom);
    almost(xyz(world.flightPoint(scene, inbound, 0, duration)), scene.entrance);
    assert.equal(world.flightPoint(scene, inbound, 0).carrying, true);

    const collecting = { ...outbound, phase: "gather", elapsed: 5 };
    const near = world.flightPoint(scene, collecting, 2);
    assert.ok(Math.hypot(near.x - bloom[0], near.z - bloom[2]) < .40);
    assert.ok(near.y > bloom[1]);
    const halfway = world.flightPoint(scene, outbound, 0, duration / 2);
    assert.ok(halfway.y > scene.ground + .15);
    assert.notDeepEqual(halfway, world.flightPoint(scene, outbound, 1, duration / 2));
  }
});

test("rendering active workers never changes the colony or offline results", () => {
  const observed = initial();
  const unobserved = structuredClone(observed);
  let scene, count;
  for (let tick = 0; tick < 1400; tick++) {
    if (count !== observed.cells.length) {
      count = observed.cells.length;
      scene = world.create(observed.hive3d.cells);
    }
    const visible = world.workers(scene, observed.bees, .45, 16);
    const outside = observed.bees.filter((bee) => ["outbound", "inbound", "gather", "shelter"].includes(bee.phase)).length;
    assert.equal(visible.length, Math.min(16, outside));
    assert.ok(visible.every((marker) => xyz(marker).every(Number.isFinite)));
    colony.advance(observed, 1);
  }
  colony.advance(unobserved, 1400);
  assert.deepEqual(observed, unobserved);
  const offline = saves.read(v2).save;
  saves.catchUp(offline, offline.savedAt + 140_000);
  assert.deepEqual(offline.state, observed);
});
