const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const space = require("../src/hive-space.js");
const flight = require("../src/hive-flight.js");
const world = require("../src/hive-world.js");

const minus = (a, b) => a.map((value, axis) => value - b[axis]);
const length = (point) => Math.hypot(...point);

test("curves clear the meadow, branches, canopy and every occupied cell", () => {
  const layouts = [space.layoutForCount(1).cells];
  for (const seed of [424242, 105943, 2648575, 344, 917]) layouts.push(space.layoutForCount(19, seed).cells);
  layouts.push(Array.from({ length: 19 }, (_, i) => ({ q: 0, r: -i, layer: 0 })));
  let joined = 0;

  for (const cells of layouts) {
    const scene = world.create(cells);
    for (const { bloom } of scene.flowers) {
      const arrival = [bloom[0], bloom[1] + .25, bloom[2]];
      for (let lane = 0; lane < 7; lane++) {
        const paths = [false, true].map((returning) => flight.plan(scene, arrival, lane, returning));
        assert.notDeepEqual(paths[0], paths[1]);
        for (const path of paths) {
          assert.ok(path, "each phase has a route for this layout");
          assert.deepEqual(flight.at(path, 0), scene.entrance);
          assert.deepEqual(flight.at(path, 1), arrival);
          const delta = minus(arrival, flight.at(path, .9));
          assert.ok(delta[1] < -.09 && Math.hypot(delta[0], delta[2]) > .12, "descent still moves horizontally");
          if (path.length === 2) {
            joined++;
            const [first, second] = path;
            assert.deepEqual(first[3], second[0]);
            const slopeIn = minus(first[3], first[2]);
            const slopeOut = minus(second[1], second[0]);
            assert.ok(length(minus(slopeIn, slopeOut)) < 1e-10);
          }
          for (let step = 0; step <= 40; step++) {
            const p = flight.at(path, step / 40);
            assert.ok(p[1] > scene.ground);
            assert.ok(!scene.obstacles.some(([min, max]) =>
              p.every((value, axis) => value >= min[axis] && value <= max[axis])));
          }
        }
      }
    }
  }
  assert.ok(joined, "covered routes that require a detour");
});

test("workers have stable differences, share the same target and retain cargo", () => {
  const scene = world.create(space.layoutForCount(19, 424242).cells);
  const worker = { phase: "outbound", target: 1, elapsed: 9, cargo: 0 };
  const first = world.flightPoint(scene, worker, 0, .6);
  assert.deepEqual(world.flightPoint(scene, worker, 0, .6), first);
  assert.notDeepEqual(world.flightPoint(scene, worker, 1, .6), first);
  const lastFrame = colony.phaseTicks(worker.phase, worker.target) - worker.elapsed;
  assert.deepEqual(world.flightPoint(scene, worker, 0, lastFrame), world.flightPoint(scene, worker, 1, lastFrame));
  const returner = { ...worker, phase: "inbound", elapsed: 0, cargo: 6 };
  const departure = world.flightPoint(scene, returner, 0, 0);
  const moving = world.flightPoint(scene, returner, 0, 3);
  assert.equal(moving.carrying, true);
  assert.ok(moving.y > departure.y);
  assert.ok(Math.hypot(moving.x - departure.x, moving.z - departure.z) > .05);
});
