const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const flight = require("../src/hive-flight");
const landscape = require("../src/hive-landscape");
const saves = require("../src/save");
const scenery = require("../src/hive-scenery");
const space = require("../src/hive-space");
const world = require("../src/hive-world");

test("the terrain mesh is deterministic and scenery adds no resource or save state", () => {
  const state = colony.initialState(425);
  const prior = saves.write(state, 500);
  const scene = world.create(state.hive3d.cells);
  const reloaded = saves.read(prior).save.state;
  const sameScene = world.create(reloaded.hive3d.cells);
  assert.equal(scenery.treesFor(scene).length, 8);
  assert.deepEqual(landscape.terrain(scene), landscape.terrain(sameScene));
  assert.equal(scene.flowers.length, 6);
  assert.equal(scene.waterSites.length, 3);
  assert.equal(saves.write(state, 500), prior);
  colony.advance(state, 2400);
  for (const { target } of state.bees) {
    assert.ok(target === null || target < scene.flowers.length + scene.waterSites.length);
  }
  assert.equal(saves.read(saves.write(state)).sourceVersion, 14);
});

test("extra tree canopies stay outside the current flower and water routes", () => {
  for (const [count, seed] of [[1, 1], [19, 23], [50, 425], [96, 425], [96, 424242], [96, 644649]]) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const bounds = scenery.treesFor(scene).map((site) => scenery.treeBounds(site, scene.ground));
    assert.ok(bounds.length >= 6);
    const targets = scene.flowers.map(({ bloom: [x, y, z] }) => [x, y + .25, z]).concat(scene.waterSites);
    for (const target of targets) {
      for (let lane = 0; lane < 7; lane++) {
        for (const returning of [false, true]) {
          const path = flight.plan(scene, target, lane, returning);
          assert.ok(path);
          for (let sample = 0; sample <= 36; sample++) {
            const point = flight.at(path, sample / 36);
            assert.ok(!bounds.some(([min, max]) =>
              point.every((v, i) => v >= min[i] && v <= max[i])),
            `scenery intercept: ${point.join(",")} at layout ${count}/${seed}`);
          }
        }
      }
    }
  }
});

test("three decorative butterflies move deterministically and settle when the sky reaches rain cover", () => {
  const ground = -5;
  const frames = scenery.butterflies();
  const first = frames(ground, 1, 0).slice();
  assert.notDeepEqual(frames(ground, 2, 0), first);
  assert.deepEqual(frames(ground, 1, 0), first);
  assert.equal(first.length / 10, 126);
  const underRain = frames(ground, 101, 1).slice();
  assert.deepEqual(frames(ground, 106, 1), underRain);
  assert.notDeepEqual(underRain, first);
  for (let i = 0; i < 3; i++) {
    const pose = scenery.butterflyPose(i, 1, 1, ground);
    assert.equal(pose.y, ground + .42);
    assert.deepEqual(pose, scenery.butterflyPose(i, 20, 1, ground));
  }
});
