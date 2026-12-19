const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const habitat = require("../src/hive-habitat");
const world = require("../src/hive-world");
const flight = require("../src/hive-flight");
const landscape = require("../src/hive-landscape");
const scenery = require("../src/hive-scenery");
const space = require("../src/hive-space");
const colony = require("../src/colony");

// GAME-038-C: the outside 3D look comes in habitat tiers chosen from cells.length only. These tests check the tier
// table, that each habitat world keeps every non-hive coordinate where it was, and that bees, rain and the landscape
// fit the new tree and nest.
const worlds = habitat.tiers.map((tier) => world.habitat(tier));
const legacyOne = world.create(space.layoutForCount(1, 425).cells);

test("one table decides the tier from the cell count, thresholds ascend and the last tier is open-ended", () => {
  assert.deepEqual(habitat.tiers.map((t) => t.name), ["small", "medium", "large"]);
  habitat.tiers.forEach((t, i) => i && assert.ok(t.from > habitat.tiers[i - 1].from));
  assert.equal(habitat.tiers[0].from, 1);
  const expected = { 1: "small", 20: "small", 21: "medium", 60: "medium", 61: "large", 192: "large", 5000: "large" };
  for (const [count, name] of Object.entries(expected)) assert.equal(habitat.tierFor(Number(count)).name, name, count);
  assert.equal(habitat.named("large"), habitat.tiers[2]);
  assert.equal(habitat.named("cells"), undefined);
  assert.equal(habitat.named(null), undefined);
  // Every cell count up to Colony.maxCells has a tier; nothing else of the cell layout is read.
  for (let n = 1; n <= colony.settings.maxCells; n++) assert.ok(habitat.tierFor(n));
});

test("every tier keeps the ground, flower and water targets of the old look at ground -5.05", () => {
  for (const w of worlds) {
    assert.equal(w.ground, -5.05);
    assert.equal(w.camera.ground, -5.05);
    assert.deepEqual(w.flowers, legacyOne.flowers);
    assert.deepEqual(w.waterSites, legacyOne.waterSites);
    assert.equal(w.sky, legacyOne.sky);
  }
});

test("the entrance sits on the nest surface, faces -x and is outside every obstacle", () => {
  for (const [i, w] of worlds.entries()) {
    const tier = habitat.tiers[i];
    const { center, radii } = w.nest[0];
    assert.deepEqual(w.portal.outward, [-1, 0, 0]);
    assert.deepEqual(w.entrance, w.portal.point);
    // On the collar mouth: just outside the drawn blob (at most its lumps plus the short collar away from it).
    const reach = Math.hypot(...w.entrance.map((v, k) => (v - center[k]) / radii[k]));
    assert.ok(reach > 1 + habitat.lumpy && reach < 1.16, `${tier.name} entrance at ${reach} radii`);
    assert.ok(w.obstacles.every(([min, max]) => !w.entrance.every((v, k) => v > min[k] && v < max[k])), tier.name);
    // Not in the trunk: farther from the trunk axis than the trunk radius.
    assert.ok(Math.hypot(w.entrance[0], w.entrance[2]) > tier.tree.trunk.base + .2);
    // The emergence ring of hive-view starts at the portal and moves outward (-x) and up.
    assert.ok(Math.abs(w.portal.x - w.entrance[0]) < .02);
  }
});

// Distance from point p to segment a-b, and where along it (0..1).
function toSegment(p, a, b) {
  const ab = b.map((v, i) => v - a[i]), ap = p.map((v, i) => v - a[i]);
  const t = Math.max(0, Math.min(1, ap.reduce((s, v, i) => s + v * ab[i], 0) / ab.reduce((s, v) => s + v * v, 0)));
  return { d: Math.hypot(...p.map((v, i) => v - (a[i] + ab[i] * t))), t };
}

test("every route of every tier exists and never enters the trunk, limbs, roots, crowns or nest blobs", () => {
  for (const w of worlds) {
    const targets = [...w.flowers.map(({ bloom: [x, y, z] }) => [x, y + .25, z]), ...w.waterSites];
    const solidAt = (p) => {
      for (const { center, radii } of w.nest) {
        if (Math.hypot(...p.map((v, k) => (v - center[k]) / (radii[k] * (1 + habitat.lumpy)))) < 1) return "nest";
      }
      for (const { from, to, start, end } of [...w.tree.branches, ...w.tree.roots]) {
        const { d, t } = toSegment(p, from, to);
        if (d < start + (end - start) * t) return "wood";
      }
      for (const { center, radii } of w.tree.crowns) {
        if (Math.hypot(...p.map((v, k) => (v - center[k]) / radii[k])) < 1) return "crown";
      }
      return null;
    };
    let routes = 0;
    for (const target of targets) for (let lane = 0; lane < 7; lane++) for (const returning of [false, true]) {
      const route = flight.plan(w, target, lane, returning);
      assert.ok(route, `${w.habitat}: no route to ${target} lane ${lane}`);
      routes++;
      for (let s = 1; s < 120; s++) {
        const p = flight.at(route, s / 120);
        assert.ok(p[1] > w.ground + .15, `${w.habitat}: route below the meadow`);
        assert.equal(solidAt(p), null, `${w.habitat}: route through ${solidAt(p)} at ${p.map((v) => v.toFixed(2))}`);
      }
    }
    assert.equal(routes, 126);
  }
});

test("a bee leaves from the entrance and lands at the flower, the same as before", () => {
  for (const w of worlds) {
    const bee = { phase: "outbound", elapsed: 0, target: 2, cargo: 0 };
    const start = world.flightPoint(w, bee, 0);
    [start.x, start.y, start.z].forEach((v, k) => assert.ok(Math.abs(v - w.entrance[k]) < 1e-9));
    const end = world.flightPoint(w, bee, 0, colony.phaseTicks("outbound", 2));
    assert.ok(Math.abs(end.x - w.flowers[2].bloom[0]) < 1e-9 && Math.abs(end.y - w.flowers[2].bloom[1] - .25) < 1e-9);
  }
});

test("routes start fresh for a new habitat world (the routes WeakMap is keyed by the world object)", () => {
  const bee = { phase: "outbound", elapsed: 0, target: 0, cargo: 0 };
  const small = world.habitat(habitat.tiers[0]), large = world.habitat(habitat.tiers[2]);
  const half = colony.phaseTicks("outbound", 0) / 2;
  const a = world.flightPoint(small, bee, 0, half), b = world.flightPoint(large, bee, 0, half);
  assert.notDeepEqual([a.x, a.y, a.z], [b.x, b.y, b.z]);
  assert.deepEqual(world.flightPoint(small, bee, 0, half), a);
});

test("the nest mesh is one fixed buffer per tier, independent of the cell count, and grows with the tier", () => {
  const sizes = habitat.tiers.map((tier) => {
    const mesh = habitat.mesh(tier);
    assert.equal(mesh.data.length % 30, 0);
    assert.ok(mesh.data.every(Number.isFinite));
    for (let i = 6; i < mesh.data.length; i += 10) assert.deepEqual([...mesh.data.subarray(i, i + 4)], [0, 0, 0, 0]);
    assert.deepEqual(habitat.mesh(tier).data, mesh.data);
    return mesh;
  });
  assert.ok(sizes[0].radius < sizes[1].radius && sizes[1].radius < sizes[2].radius);
  // The tree grows too: a thicker trunk, a higher fork, more crowns, wider roots.
  const trees = habitat.tiers.map((t) => t.tree);
  for (let i = 1; i < trees.length; i++) {
    assert.ok(trees[i].trunk.base > trees[i - 1].trunk.base && trees[i].trunk.forkHeight > trees[i - 1].trunk.forkHeight);
    assert.ok(trees[i].crowns.length >= trees[i - 1].crowns.length && trees[i].roots.reach > trees[i - 1].roots.reach);
  }
});

test("the tree and nest stay inside the cleared ground: no landscape tree, log, side tree or decoration crosses them", () => {
  const seeds = [425, 424242].map(landscape.landscapeSeed);
  for (const w of worlds) {
    // On the ground: the roots. In the air (the nest starts well above the meadow flowers): the nest and the roots.
    const ground = Math.max(...w.tree.roots.map((r) => Math.hypot(r.to[0], r.to[2]) + r.end));
    const footprint = Math.max(ground,
      ...w.nest.map(({ center, radii }) => Math.hypot(center[0], center[2]) + Math.max(radii[0], radii[2]) * (1 + habitat.lumpy)));
    for (const { center, radii } of w.nest) assert.ok(center[1] - radii[1] * (1 + habitat.lumpy) > w.ground + .6, `${w.habitat} nest low`);
    // The landscape base keeps a 2.2 disc around the old hive centre (.05, .14) free of its flowers.
    assert.ok(ground + Math.hypot(.05, .14) < 2.2, `${w.habitat} roots reach ${ground}`);
    for (const seed of seeds) {
      for (const tree of landscape.groveTrees(seed)) assert.ok(Math.hypot(tree.x, tree.z) > footprint + tree.reach);
      for (const log of landscape.logSpots(seed)) assert.ok(Math.hypot(log.x, log.z) > footprint + 1);
    }
    // The side trees are the same ones as with the old one-cell look, all clear of the habitat.
    assert.deepEqual(scenery.treesFor(w), scenery.treesFor(legacyOne));
    for (const [x, z, size] of scenery.treesFor(w)) assert.ok(Math.hypot(x, z) > footprint + 1.86 * size);
  }
});

test("no grass blade or flower stands inside the trunk, and the near layer only changes around the tree", () => {
  for (const w of worlds) {
    const data = landscape.near(w, landscape.landscapeSeed(425));
    const base = habitat.named(w.habitat).tree.trunk.base;
    for (let i = 0; i < data.length; i += 30) {
      // Grass blades: green triangles that start on the meadow (y within .02 of the ground) away from the river.
      const ys = [1, 11, 21].map((k) => data[i + k] - w.ground);
      if (Math.min(...ys) > .03 || Math.max(...ys) < .1) continue;
      const xz = [0, 10, 20].map((k) => Math.hypot(data[i + k], data[i + k + 2]));
      // Wood (roots, trunk) is brown; ground items are green or flower coloured with green above red.
      const isTree = Math.max(...ys) > .45 || data[i + 3] > data[i + 4];
      if (!isTree && Math.min(...xz) < base) assert.fail(`${w.habitat}: a ground item inside the trunk at ${Math.min(...xz)}`);
    }
  }
});

// The old CPU rule (GAME-010 .. GAME-038-A): a drop stops .10 above the highest box it is over (boxes widened by .16).
test("rain stops on each crown and the nest, and nowhere else around the tree", () => {
  for (const w of worlds) {
    const shelter = landscape.rainShelter(w);
    assert.ok(shelter.count <= landscape.shelterSlots);
    const zone = landscape.rainZone(50);
    const floorAt = (x, z) => {
      const u = ((x / zone[0] + .5) % 1 + 1) % 1, v = ((z / zone[0] + .5) % 1 + 1) % 1;
      return landscape.rainPoint([u, v, 0, 0], { zone, centre: [x, 0, z], clock: 0, lift: w.ground }, shelter)[1];
    };
    for (const { center: [x, y, z], radii } of w.tree.crowns) assert.ok(floorAt(x, z) >= y + radii[1], `${w.habitat} crown`);
    for (const { center: [x, y, z], radii } of w.nest) assert.ok(floorAt(x, z) >= y + radii[1], `${w.habitat} nest`);
    // Away from the tree (beyond its widest crown, the side trees and the flowers) rain reaches the ground.
    const far = Math.max(...w.obstacles.flatMap(([min, max]) => [min[0], max[0], min[2], max[2]].map(Math.abs))) + .5;
    for (const [x, z] of [[far, 0], [-far, 0], [0, far], [0, -far]]) assert.ok(floorAt(x, z) < w.ground + .1, `${w.habitat} open ground`);
  }
});

test("the view picks the habitat from the cell count and offers the development switch without saving it", () => {
  const view = fs.readFileSync(path.join(__dirname, "../src/hive-view.js"), "utf8");
  assert.match(view, /HiveHabitat\.tierFor\(cells\.length\)/);
  assert.match(view, /new URLSearchParams\(location\.search\)\.get\("habitat"\)/);
  // The switch only reads the URL: nothing of it reaches the state or the save.
  assert.doesNotMatch(view, /habitatParam[^\n]*state\./);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../src/save.js"), "utf8"), /habitat/i);
  // B2's fish clock and its pause hook are untouched.
  assert.match(view, /let fishPaused = false;/);
  assert.match(view, /fishClock = fishClockStep\(fishClock, \{ dt: fishFrameAt === undefined \? 0 : \(time - fishFrameAt\) \/ 1000, paused: fishPaused, reducedMotion \}\);/);
  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  assert.ok(html.indexOf("src/hive-habitat.js") > html.indexOf("src/hive-flight.js") &&
    html.indexOf("src/hive-habitat.js") < html.indexOf("src/hive-world.js"));
  assert.doesNotMatch(html, /habitat=/);
});
