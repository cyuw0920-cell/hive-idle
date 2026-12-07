const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const comb = require("../src/comb-walk");
const interior = require("../src/hive-interior");
const space = require("../src/hive-space");

const radius = colony.settings.hexRadius;

function hive(count) {
  const layout = space.layoutForCount(count, 7);
  return layout.cells;
}

function distanceToFrame(cells, point) {
  let best = Infinity;
  for (const cell of cells) {
    if (cell.layer !== point.layer) continue;
    const center = colony.cellCenter(cell);
    best = Math.min(best, Math.hypot(point.x - center.x, point.y - center.y));
  }
  return best;
}

test("shared corners collapse and a neighbor trip stays on the frame", () => {
  const cells = hive(8);
  const seen = new Set();
  for (const cell of cells) {
    for (let k = 0; k < 6; k++) seen.add(comb.vertexQuant(cell.q, cell.r, cell.layer, k));
  }
  assert.ok(seen.size < cells.length * 6);
  const neighbor = cells.findIndex((cell, index) => index > 0 && cell.layer === cells[0].layer
    && Math.max(Math.abs(cell.q), Math.abs(cell.r), Math.abs(cell.q + cell.r)) === 1);
  assert.ok(neighbor > 0);
  const walk = comb.plan(cells, comb.workPose(0), neighbor);
  assert.ok(walk.steps >= comb.motion.ticksPerEdge);
  const edge = radius;
  for (let tick = 0; tick <= walk.steps; tick++) {
    const here = comb.sample(cells, walk, tick, radius, colony.cellCenter, neighbor);
    const before = tick === 0 ? here : comb.sample(cells, walk, tick - 1, radius, colony.cellCenter, neighbor);
    if (here.layer === cells[0].layer && before.layer === here.layer) {
      assert.ok(distanceToFrame(cells, here) >= radius * 0.84, "left the frame at tick " + tick);
      assert.ok(Math.hypot(here.x - before.x, here.y - before.y) <= edge / comb.motion.ticksPerEdge + 0.02);
    }
  }
  const end = comb.poseAt(cells, walk, walk.steps, neighbor);
  assert.deepEqual(end, comb.workPose(neighbor));
  const centers = [colony.cellCenter(cells[0]), colony.cellCenter(cells[neighbor])];
  const quarter = comb.sample(cells, walk, walk.steps / 4, radius, colony.cellCenter, neighbor);
  const centerLine = {
    x: centers[0].x + (centers[1].x - centers[0].x) * 0.25,
    y: centers[0].y + (centers[1].y - centers[0].y) * 0.25,
  };
  assert.ok(Math.hypot(quarter.x - centerLine.x, quarter.y - centerLine.y) > radius * 0.2);
});

test("two bees sidestep and a third keeps only the stable offset", () => {
  const angle = 0;
  const marks = [
    { id: 1, x: 0, y: 0, angle, edge: "a>b", t: 0.2, dir: 1 },
    { id: 2, x: 10, y: 0, angle: Math.PI, edge: "a>b", t: 0.45, dir: -1 },
    { id: 3, x: 4, y: 0, angle, edge: "a>b", t: 0.3, dir: 1 },
  ];
  comb.separate(marks);
  assert.ok(Math.abs(marks[0].y) > comb.motion.stackOffset * 2);
  assert.ok(Math.abs(marks[1].y) > comb.motion.stackOffset * 2);
  assert.ok(marks[0].y * marks[1].y < 0);
  assert.ok(Math.abs(marks[2].y) < comb.motion.passOffset);
  const again = marks.map((mark) => ({ ...mark, x: mark.id === 3 ? 4 : mark.id === 2 ? 10 : 0, y: 0 }));
  comb.separate(again);
  assert.deepEqual(again.map((mark) => [mark.x, mark.y]), marks.map((mark) => [mark.x, mark.y]));
});

test("the browser entry loads comb walk before the simulation", () => {
  const html = readFileSync(join(__dirname, "../index.html"), "utf8");
  const walk = html.indexOf("src/comb-walk.js");
  const nursery = html.indexOf("src/nursery.js");
  const colony = html.indexOf("src/colony.js");
  assert.ok(walk > -1 && walk < nursery && nursery < colony);
});

test("a floor change uses the vertical connector and switches layer on the way", () => {
  const cells = hive(48);
  let low = -1;
  let high = -1;
  for (let index = 0; index < cells.length; index++) {
    high = cells.findIndex((cell) => cell.q === cells[index].q && cell.r === cells[index].r && cell.layer === cells[index].layer + 1);
    if (high > -1) {
      low = index;
      break;
    }
  }
  assert.ok(low > -1);
  const walk = comb.plan(cells, comb.workPose(low), high);
  assert.ok(walk.legs.some((leg) => leg.kind === "vert" && leg.ticks === comb.motion.verticalTicks));
  const layers = new Set();
  for (let tick = 0; tick <= walk.steps; tick++) {
    layers.add(comb.sample(cells, walk, tick, radius, colony.cellCenter, high).layer);
  }
  assert.ok(layers.has(cells[low].layer) && layers.has(cells[high].layer));
  assert.deepEqual(comb.poseAt(cells, walk, walk.steps, high), comb.workPose(high));
});

test("standing at a work site keeps the heading of the edge just walked", () => {
  const cells = hive(8);
  const neighbor = cells.findIndex((cell, index) => index > 0 && cell.layer === cells[0].layer
    && Math.max(Math.abs(cell.q), Math.abs(cell.r), Math.abs(cell.q + cell.r)) === 1);
  const walk = comb.plan(cells, comb.workPose(0), neighbor);
  const last = comb.sample(cells, walk, walk.steps - 1, radius, colony.cellCenter, neighbor);
  const end = comb.sample(cells, walk, walk.steps, radius, colony.cellCenter, neighbor);
  const pose = comb.arrivalPose(cells, neighbor, walk);
  const dwell = comb.sample(cells, { from: pose, steps: 0, legs: [] }, 0, radius, colony.cellCenter);
  const move = Math.atan2(end.y - last.y, end.x - last.x);
  let delta = Math.abs(move - dwell.angle);
  delta = Math.min(delta, Math.PI * 2 - delta);
  assert.ok(delta < 0.2, "dwell heading drifted by " + delta);
  assert.ok(Math.hypot(dwell.x - end.x, dwell.y - end.y) < 0.01);
  assert.equal(comb.validPose(pose, cells.length), true);
});

test("queen and worker draw scales stay explicit", () => {
  assert.ok(comb.motion.queenScaleX > comb.motion.workerScale);
  assert.ok(comb.motion.queenScaleY > comb.motion.workerScale);
  assert.ok(comb.motion.queenScaleX > comb.motion.queenScaleY);
  assert.equal(comb.motion.pickupTicks > 0, true);
  assert.equal(comb.motion.feedTicks > 0, true);
});

test("a resting worker and the queen are drawn from the comb pose", () => {
  const state = colony.initialState(4);
  colony.advance(state, 3);
  const layer = state.hive3d.cells[state.bees[0].pose.cell].layer;
  const marks = interior.actors(state, layer);
  const worker = marks.find((mark) => mark.id === state.bees[0].id);
  assert.ok(worker);
  const pose = state.bees[0].pose;
  const at = comb.vertexXY(state.hive3d.cells[pose.cell], pose.k, radius, colony.cellCenter);
  const next = comb.vertexXY(state.hive3d.cells[pose.cell], (pose.k + 1) % 6, radius, colony.cellCenter);
  const along = pose.s / comb.motion.ticksPerEdge;
  assert.ok(Math.hypot(worker.x - (at.x + (next.x - at.x) * along), worker.y - (at.y + (next.y - at.y) * along)) < 0.01);
  const queen = interior.queenMark(state, state.hive3d.cells[state.queen.cell].layer);
  const home = comb.vertexXY(state.hive3d.cells[state.queen.cell], 0, radius, colony.cellCenter);
  assert.ok(Math.hypot(queen.x - home.x, queen.y - home.y) < 0.01);
  assert.equal(interior.present(state, layer).some((mark) => mark.queen), queen.layer === layer);
});
