const { withoutLife } = require("./helpers/worker-life.cjs");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const stock = require("../src/hive-storage.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const Colony = require("../src/colony.js");
const shell = require("../src/hive-shell.js");
const space = require("../src/hive-space.js");
const world = require("../src/hive-world.js");
const flight = require("../src/hive-flight.js");
const saves = require("../src/save.js");

test("exterior removes contact faces while top and side faces keep one recessed door", () => {
  const root = { q: 0, r: 0, layer: 0 };
  const single = shell.create([root]);
  assert.equal(single.exposed, 8);
  assert.equal(single.openings, 1);
  assert.equal(shell.create([root, { ...root, layer: 1 }]).exposed, 14);
  assert.equal(shell.create([root, { ...root, q: 1 }]).exposed, 14);
  const far = [{ ...root, r: 1 }, { ...root, q: -1, r: 1 }];
  assert.deepEqual(shell.entrance([root, ...far]), shell.entrance([root]));
  const extend = shell.entrance([root, ...far, { ...root, q: -1 }]);
  assert.equal(extend.cell, "-1,0,0");
  assert.ok(Math.abs(extend.x - shell.entrance([root]).x + Math.sqrt(3)) < 1e-8);
});

test("96-cell shells are deterministic and leave a safe approach through the single door", () => {
  for (const seed of [424242, 9, 10643, 717738, 344, 917, 2648575, 105943]) {
    const hive = space.create(seed);
      for (const n of [20, 24, 25, 40, 96]) {
      while (hive.cells.length < n) hive.grow();
      const before = JSON.stringify(hive.cells);
      const mesh = shell.create(hive.cells, n - 1);
      const scene = world.create(hive.cells);
      assert.equal(mesh.openings, 1);
      assert.equal(JSON.stringify(hive.cells), before);
      assert.ok(mesh.data.length > 0 && mesh.data.length < n * 324 * 10);
      for (const { bloom } of scene.flowers) for (let lane = 0; lane < 7; lane++) {
        for (const returning of [false, true]) {
          const route = flight.plan(scene, [bloom[0], bloom[1] + .25, bloom[2]], lane, returning);
          assert.ok(route, `seed ${seed} · ${n} cells · lane ${lane}`);
          assert.deepEqual(flight.at(route, 0), scene.entrance);
          assert.ok(flight.at(route, .04)[0] < scene.portal.x);
        }
      }
    }
  }
});

test("192-cell shells still have one door even when some flight lanes have no curve", () => {
  for (const seed of [424242, 9, 10643, 717738]) {
    const cells = space.layoutForCount(192, seed).cells;
    const before = JSON.stringify(cells);
    const mesh = shell.create(cells, 191);
    const scene = world.create(cells);
    assert.equal(mesh.openings, 1);
    assert.equal(JSON.stringify(cells), before);
    assert.ok(scene.entrance);
    let routed = 0;
    for (const { bloom } of scene.flowers) for (let lane = 0; lane < 7; lane++) {
      for (const returning of [false, true]) {
        const route = flight.plan(scene, [bloom[0], bloom[1] + .25, bloom[2]], lane, returning);
        if (!route) continue;
        routed++;
        assert.deepEqual(flight.at(route, 0), scene.entrance);
      }
    }
    assert.ok(routed > 0, "seed " + seed);
  }
});

test("v3 nursery fields survive migration and deriving both geometry views", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-008-save-v3.json"), "utf8");
  const saved = JSON.parse(raw);
  const parsed = saves.read(raw);
  assert.equal(parsed.sourceVersion, 3);
  assert.equal(parsed.kind, "ready");
  assert.ok(saved.state.brood.length >= 2);
  shell.create(parsed.save.state.hive3d.cells);
  world.create(parsed.save.state.hive3d.cells);
  const { nectar, ...oldState } = saved.state;
  const { stores, legacyReserve, water, weatherStart, ...restored } = withoutLife(parsed.save.state);
  delete restored.queen.wait;
  for (const young of restored.brood) {
    delete young.feeds;
    delete young.paused;
  }
  assert.deepEqual(withoutV15(restored), oldState);
  assert.equal(water, Colony.initialWater(saved.state.bees.length));
  assert.equal(weatherStart, saved.state.tick);
  assert.equal(stock.summary(parsed.save.state).total + legacyReserve, nectar);
});
