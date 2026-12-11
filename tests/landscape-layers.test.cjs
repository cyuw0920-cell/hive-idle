const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const landscape = require("../src/hive-landscape");
const space = require("../src/hive-space");
const world = require("../src/hive-world");

// GAME-038-A layer contract: stateless draws, per-layer versions, golden snapshots, a seed-only cached base.
const goldenFile = path.join(__dirname, "fixtures", "landscape-golden.json");
const seeds = [425, 424242, 644649];
const worlds = [[1, 425], [120, 425], [192, 424242]];

function fnv(data) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
const sceneOf = ([count, seed]) => world.create(space.layoutForCount(count, seed).cells);
const entry = (data, version) => ({ version, vertices: data.length / 10, hash: fnv(data) });

function snapshot() {
  const out = { base: {}, near: {} };
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed);
    out.base[hiveSeed] = Object.fromEntries(landscape.baseOrder.map((name) =>
      [name, entry(landscape.layer(name, seed), landscape.layerVersions[name])]));
  }
  for (const key of worlds) {
    out.near[key.join("/")] = entry(landscape.near(sceneOf(key), landscape.landscapeSeed(key[1])), landscape.layerVersions.near);
  }
  return out;
}

test("every landscape layer matches its golden snapshot (vertex count and content hash, per layer version)", () => {
  const now = snapshot();
  if (process.env.UPDATE_LANDSCAPE_GOLDEN === "1") {
    fs.mkdirSync(path.dirname(goldenFile), { recursive: true });
    fs.writeFileSync(goldenFile, JSON.stringify(now, null, 1) + "\n");
  }
  const golden = JSON.parse(fs.readFileSync(goldenFile, "utf8"));
  for (const [group, entries] of Object.entries(golden)) {
    for (const [key, value] of Object.entries(entries)) {
      const layers = group === "base" ? value : { near: value };
      const current = group === "base" ? now.base[key] : { near: now.near[key] };
      for (const [name, expected] of Object.entries(layers)) {
        assert.deepEqual(current[name], expected,
          `${group} ${key} ${name} changed: bump layerVersions.${name} and refresh the snapshot only if the change is intended`);
      }
    }
  }
  // Every layer has a version and every base layer is in the snapshot.
  assert.deepEqual(Object.keys(landscape.layerVersions).sort(), [...landscape.baseOrder, "near"].sort());
  for (const hiveSeed of seeds) assert.deepEqual(Object.keys(golden.base[hiveSeed]).sort(), [...landscape.baseOrder].sort());
});

test("the base layer only depends on the landscape seed: bit-identical for any hive size and trunk position", () => {
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const cached = landscape.base(seed);
    const trunks = new Set();
    for (const count of [1, 19, 50, 96, 120, 192]) {
      const scene = sceneOf([count, hiveSeed]);
      trunks.add(scene.trunk[0]);
      // The base part of the full terrain, with the lift taken off again, is the cached base bit for bit.
      const whole = landscape.terrain(scene, seed);
      const lift = Math.fround(scene.ground);
      const part = whole.slice(0, cached.length);
      for (let i = 1; i < part.length; i += 10) part[i] = Math.fround(part[i] - lift);
      assert.equal(fnv(landscape.base(seed)), fnv(cached));
      for (let i = 0; i < cached.length; i++) {
        if (i % 10 === 1) assert.ok(Math.abs(part[i] - cached[i]) <= 1e-5);
        else assert.equal(part[i], cached[i]);
      }
    }
    assert.ok(trunks.size > 1, "the sample covers different trunk positions");
  }
  // Different saves get different landscapes.
  assert.notEqual(fnv(landscape.base(landscape.landscapeSeed(425))), fnv(landscape.base(landscape.landscapeSeed(424242))));
});

test("cached base lifted by the ground equals the base regenerated at that ground (same triangles, same order)", () => {
  for (const key of worlds) {
    const scene = sceneOf(key), seed = landscape.landscapeSeed(key[1]);
    const lifted = landscape.terrain(scene, seed);
    const regenerated = new Float32Array([...landscape.base(seed, scene.ground), ...landscape.near(scene, seed)]);
    assert.equal(lifted.length, regenerated.length);
    let worst = 0;
    for (let i = 0; i < lifted.length; i++) {
      if (i % 10 === 1) worst = Math.max(worst, Math.abs(lifted[i] - regenerated[i]));
      else assert.equal(lifted[i], regenerated[i]);
    }
    assert.ok(worst < 1e-5, `height difference ${worst}`);
    // Order-free check as in the stage-0 prototype: match triangles by their exact x, z and colours, then compare heights
    // within tolerance (keys never contain y, so rounding cannot split a pair).
    const triangles = (data) => {
      const list = [];
      for (let t = 0; t < data.length; t += 30) {
        list.push({ key: [0, 10, 20].map((o) => [0, 2, 3, 4, 5].map((k) => data[t + o + k]).join(",")).join("|"),
          heights: [0, 10, 20].map((o) => data[t + o + 1]) });
      }
      return list.sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : p.heights[0] - q.heights[0]));
    };
    const left = triangles(lifted), right = triangles(regenerated);
    left.forEach((triangle, i) => {
      assert.equal(triangle.key, right[i].key);
      triangle.heights.forEach((h, k) => assert.ok(Math.abs(h - right[i].heights[k]) < 1e-5));
    });
  }
});

test("near-layer candidates are stateless: moving the trunk only removes or restores items, it never reshuffles others", () => {
  const small = sceneOf([1, 425]), large = sceneOf([192, 424242]);
  assert.notEqual(small.trunk[0], large.trunk[0]);
  const seed = landscape.landscapeSeed(7);
  // Low ground details (grass, patch flowers, reeds, stones) away from both trunks and from every side tree.
  const trees = [small, large].flatMap((scene) => require("../src/hive-scenery").treesFor(scene));
  const keep = (scene) => (x, y, z) => y - scene.ground < .5 &&
    [small, large].every((s) => Math.hypot(x - s.trunk[0], z - s.trunk[1]) > 3.5) &&
    trees.every(([tx, tz, size]) => Math.hypot(x - tx, z - tz) > 2.2 * size);
  const details = (scene) => {
    const data = landscape.near(scene, seed), wanted = keep(scene), out = [];
    for (let t = 0; t < data.length; t += 30) {
      const corners = [0, 10, 20].map((o) => [data[t + o], data[t + o + 1], data[t + o + 2]]);
      if (corners.every(([x, y, z]) => wanted(x, y, z))) {
        // x and z are stored exactly; the height above ground differs only by float32 rounding of two grounds.
        out.push(corners.map(([x, y, z]) => [x, (y - scene.ground).toFixed(3), z].join(",")).join("|"));
      }
    }
    return out.sort();
  };
  const a = details(small), b = details(large);
  assert.ok(a.length > 300);
  assert.deepEqual(a, b);
});

test("landscape draws are pure and separated by layer and purpose", () => {
  assert.equal(landscape.draw(9, "grass", 3, 1), landscape.draw(9, "grass", 3, 1));
  assert.notEqual(landscape.draw(9, "grass", 3, 1), landscape.draw(9, "reeds", 3, 1));
  assert.notEqual(landscape.draw(9, "grass", 3, 1), landscape.draw(9, "grass", 3, 2));
  assert.notEqual(landscape.draw(9, "grass", 3, 1), landscape.draw(9, "grass", 4, 1));
  for (let i = 0; i < 200; i++) {
    const value = landscape.draw(12345, "meadow", i, 0);
    assert.ok(value >= 0 && value < 1);
  }
});

// GAME-038-A 1.5: the landscape flower meadow never competes with the functional flowers.
const saturation = ([r, g, b]) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);

test("no landscape flower inside the clear radius of a functional flower or the hive centre, on any seed", () => {
  const plane = world.sites();
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) for (const name of ["blooms", "stars0", "stars1"]) {
    const data = landscape.layer(name, landscape.landscapeSeed(hiveSeed));
    assert.ok(data.length > 0);
    for (let i = 0; i < data.length; i += 10) {
      for (const [fx, fz] of plane.flowers) {
        assert.ok(Math.hypot(data[i] - fx, data[i + 2] - fz) >= landscape.limits.bloomClear, `seed ${hiveSeed}: ${name} vertex inside a flower's clear radius`);
      }
      assert.ok(Math.hypot(data[i] - .05, data[i + 2] - .14) >= 2.2, `seed ${hiveSeed}: ${name} vertex in the hive centre clearing`);
    }
  }
});

// GAME-038-A 2B round 4 (Owner decision 2026-12-12): the three numeric limits of 1.5 (height under 2/3 of the lowest
// functional petal, parts narrower than .5, saturation under the palest functional petal) are lifted. What stays: the
// clear radii above, and a pastel ceiling for the whole meadow (no neon); recognisability is checked by the Owner.
// GAME-038-A 2B rescue: the large near flowers may stand taller than the functional flower heads (Owner checks that the
// functional flowers still read first); they stay flower-sized, under 2 units, and grow from the ground up.
test("landscape flower colours stay pastel (HSV saturation at most .6) and flowers stay flower-sized", () => {
  for (const colour of landscape.limits.bloomColours) assert.ok(saturation(colour) <= .6, `palette colour ${colour} is neon`);
  for (const hiveSeed of seeds) for (const name of ["blooms", "stars0", "stars1"]) {
    const data = landscape.layer(name, landscape.landscapeSeed(hiveSeed));
    for (let i = 0; i < data.length; i += 10) {
      assert.ok(saturation([data[i + 3], data[i + 4], data[i + 5]]) <= .6, `seed ${hiveSeed}: ${name} colour is neon`);
      assert.ok(data[i + 1] >= -.001 && data[i + 1] < 2, `seed ${hiveSeed}: ${name} vertex at height ${data[i + 1]}`);
    }
  }
});

// GAME-038-A: the far mountains are drawn with back-face culling (SwiftShader rasterizes hidden back faces at full cost).
test("closed solids come last in the base and every mountain face is wound outward, so culling only hides back halves", () => {
  const solids = landscape.closedSolids;
  assert.deepEqual(landscape.baseOrder.slice(-solids.length), [...solids]);
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const { data, solidFrom } = landscape.baseParts(seed);
    assert.deepEqual(data, landscape.base(seed));
    const flat = landscape.baseOrder.filter((name) => !solids.includes(name)).reduce((total, name) => total + landscape.layer(name, seed).length / 10, 0);
    assert.equal(solidFrom, flat);
    assert.equal(data.length - solidFrom * 10, solids.reduce((total, name) => total + landscape.layer(name, seed).length, 0));
    const d = landscape.layer("mountains", seed);
    // Each mountain's vertices share its direction (slot 6); its apex is the highest of them.
    const apex = new Map();
    for (let i = 0; i < d.length; i += 10) if (!apex.has(d[i + 6]) || d[i + 1] > apex.get(d[i + 6])[1]) apex.set(d[i + 6], [d[i], d[i + 1], d[i + 2]]);
    for (let t = 0; t < d.length; t += 30) {
      const [a, b, c] = [0, 10, 20].map((o) => [d[t + o], d[t + o + 1], d[t + o + 2]]);
      const u = b.map((v, i) => v - a[i]), v = c.map((x, i) => x - a[i]);
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const [ax, , az] = apex.get(d[t + 6]);
      const outward = [(a[0] + b[0] + c[0]) / 3 - ax, (a[2] + b[2] + c[2]) / 3 - az];
      // One winding for every culled solid: -normal points away from the axis. The renderer draws this winding as the
      // front face (gl.frontFace(CW)); checked pixel for pixel against unculled rendering.
      assert.ok(-(normal[0] * outward[0] + normal[2] * outward[1]) > 0, `seed ${hiveSeed}: an inward-wound mountain face`);
    }
  }
});

// Winding of the shape helpers the culled solids use: every non-degenerate face has the same outward winding as the
// mountains (see the culling test above).
const faceSigns = (data, centreOf) => {
  const signs = [];
  for (let t = 0; t < data.length; t += 30) {
    const [a, b, c] = [0, 10, 20].map((o) => [data[t + o], data[t + o + 1], data[t + o + 2]]);
    const u = b.map((v, i) => v - a[i]), v = c.map((x, i) => x - a[i]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(...normal) < 1e-9) continue;
    const centroid = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3), centre = centreOf(centroid);
    signs.push(-normal.reduce((sum, n, i) => sum + n * (centroid[i] - centre[i]), 0) > 0);
  }
  return signs;
};

test("the solid shape helpers (oval, cone, outward tube) wind every face outward", () => {
  const cases = [
    [(m) => m.oval([1, 2, -1], [1.2, .8, 1], [.5, .6, .3], 6, .7, 3), () => [1, 2, -1]],
    [(m) => m.oval([0, 2, 0], [.8, 1.1, .7], [.5, .6, .3], 5, 2.1, 2), () => [0, 2, 0]],
    [(m) => m.cone([2, 1, 0], 1, [2, 3.5, 0], [.5, .6, .3], 6, .4), () => [2, 1.8, 0]],
    [(m) => m.tube([0, -.1, 0], [0, 2, 0], .3, .1, [.5, .4, .3], 5, true), () => [0, .95, 0]],
    [(m) => m.tube([0, -.1, 0], [0, 1.4, 0], .2, .1, [.5, .4, .3], 4, true), () => [0, .65, 0]],
    [(m) => m.dome([1, .02, 2], [.4, .2, .3], [.6, .6, .5], [.5, .6, .4], 5, 1.1), () => [1, -.05, 2]],
    [(m) => m.dome([1, .3, 2], [.2, .12, .2], [.6, .6, .5], [.5, .6, .4], 5, .4, true), () => [1, .34, 2]],
    [(m) => m.tube([-1, .3, 0], [1.2, .28, .4], .3, .26, [.5, .4, .3], 7, true, true), () => [.1, .29, .2]],
  ];
  for (const [build, centre] of cases) {
    const mesh = landscape.shapes();
    build(mesh);
    const signs = faceSigns(mesh.finish(), centre);
    assert.ok(signs.length > 0 && signs.every(Boolean));
  }
});

test("landscape trees stay between the grove radii, off every flight route and out of the default camera's view lines", () => {
  const flight = require("../src/hive-flight");
  const environment = require("../src/hive-environment");
  const inside = (point, tree, ground, margin = 0) =>
    Math.hypot(point[0] - tree.x, point[2] - tree.z) <= tree.reach + margin && point[1] >= ground - .1 && point[1] <= ground + tree.height + margin;
  const treesBySeed = new Map();
  for (const hiveSeed of [...seeds, 1, 7, 23, 99, 2024]) {
    const trees = landscape.groveTrees(landscape.landscapeSeed(hiveSeed));
    assert.ok(trees.length >= 12, `seed ${hiveSeed}: only ${trees.length} trees`);
    for (const tree of trees) {
      const radius = Math.hypot(tree.x, tree.z);
      assert.ok(radius - tree.reach >= landscape.groveRange.inner && radius + tree.reach <= landscape.groveRange.outer);
    }
    treesBySeed.set(hiveSeed, trees);
  }
  for (const [count, hiveSeed] of [[1, 1], [19, 23], [50, 425], [96, 425], [96, 424242], [96, 644649], [192, 425], [192, 2024]]) {
    const scene = world.create(space.layoutForCount(count, hiveSeed).cells);
    const trees = treesBySeed.get(hiveSeed);
    const targets = scene.flowers.map(({ bloom: [x, y, z] }) => [x, y + .25, z]).concat(scene.waterSites);
    for (const target of targets) {
      for (let lane = 0; lane < 7; lane++) {
        for (const returning of [false, true]) {
          const route = flight.plan(scene, target, lane, returning);
          if (!route) continue; // TECH-001 (large nests): not this layer's concern
          for (let sample = 0; sample <= 36; sample++) {
            const point = flight.at(route, sample / 36);
            assert.ok(!trees.some((tree) => inside(point, tree, scene.ground, .5)), `tree on a route at ${count}/${hiveSeed}`);
          }
        }
      }
    }
    // The default camera (yaw -.71, pitch .61, zoom 1) on desktop and phone sees the entrance and every flower.
    for (const aspect of [1440 / 900, 375 / 812]) {
      const view = environment.projection(scene.camera, { pitch: .61, zoom: 1 }, aspect);
      const sy = Math.sin(-.71), cy = Math.cos(-.71), sp = Math.sin(view.pitch), cp = Math.cos(view.pitch);
      const eye = scene.camera.center.map((value, axis) => value + [sy * cp, sp, cy * cp][axis] * view.distance);
      for (const target of [scene.entrance, ...scene.flowers.map(({ bloom }) => bloom)]) {
        for (let step = 0; step <= 200; step++) {
          const point = eye.map((value, axis) => value + (target[axis] - value) * step / 200);
          assert.ok(!trees.some((tree) => inside(point, tree, scene.ground, .3)), `a tree hides the default view at ${count}/${hiveSeed}`);
        }
      }
    }
  }
});

test("river bank scenery keeps clear of the water sites, flowers and routes; stones in the water stand at least .12 high", () => {
  const flight = require("../src/hive-flight");
  const plane = world.sites();
  for (const hiveSeed of [...seeds, 1, 7, 23]) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const bank = [landscape.layer("riverbank", seed), landscape.layer("stones", seed)];
    assert.ok(bank[0].length > 0 && bank[1].length > 0);
    for (const data of bank) {
      for (let i = 0; i < data.length; i += 10) {
        for (const [wx, wz] of plane.water) assert.ok(Math.hypot(data[i] - wx, data[i + 2] - wz) >= landscape.bankRange.water);
        for (const [fx, fz] of plane.flowers) assert.ok(Math.hypot(data[i] - fx, data[i + 2] - fz) >= landscape.limits.bloomClear);
      }
    }
    // Every stone is one five-sided dome (45 vertices); its highest vertex is the apex above its centre. A stone centred
    // over the water band must stand .12 above the ground.
    const stones = bank[1];
    assert.equal(stones.length % 450, 0);
    let inWater = 0;
    for (let k = 0; k < stones.length; k += 450) {
      let apex = [0, -Infinity, 0];
      for (let i = k; i < k + 450; i += 10) if (stones[i + 1] > apex[1]) apex = [stones[i], stones[i + 1], stones[i + 2]];
      const { center, halfWidth } = world.riverSection(apex[0]);
      if (Math.abs(apex[2] - center) < halfWidth * .96) { inWater++; assert.ok(apex[1] >= landscape.bankRange.inWaterTop); }
    }
    assert.ok(inWater > 0, `seed ${hiveSeed}: no stone in the water`);
    for (const [count, layoutSeed] of [[1, 1], [50, 425], [96, 644649], [192, hiveSeed]]) {
      const scene = world.create(space.layoutForCount(count, layoutSeed).cells);
      const targets = scene.flowers.map(({ bloom: [x, y, z] }) => [x, y + .25, z]).concat(scene.waterSites);
      for (const target of targets) {
        for (let lane = 0; lane < 7; lane += 3) {
          for (const returning of [false, true]) {
            const route = flight.plan(scene, target, lane, returning);
            if (!route) continue;
            for (let sample = 0; sample <= 36; sample++) {
              const point = flight.at(route, sample / 36);
              if (point[1] - scene.ground > 1) continue;
              for (const data of bank) {
                for (let i = 0; i < data.length; i += 10) {
                  assert.ok(Math.hypot(point[0] - data[i], point[2] - data[i + 2]) > .6 || point[1] - scene.ground > data[i + 1] + .1, "bank scenery on a route");
                }
              }
            }
          }
        }
      }
    }
  }
});

test("fallen logs and mushrooms appear by seed, off every target, route, river, trunk range and tree", () => {
  const flight = require("../src/hive-flight");
  const scenery = require("../src/hive-scenery");
  const plane = world.sites();
  let withLogs = 0;
  for (let hiveSeed = 1; hiveSeed <= 40; hiveSeed++) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const spots = landscape.logSpots(seed);
    const data = landscape.layer("logs", seed);
    assert.equal(spots.length > 0, data.length > 0);
    if (spots.length) withLogs++;
    const trees = landscape.groveTrees(seed);
    for (let i = 0; i < data.length; i += 10) {
      const [x, y, z] = [data[i], data[i + 1], data[i + 2]];
      assert.ok(y < 1, "logs and mushrooms stay low");
      for (const [fx, fz] of plane.flowers) assert.ok(Math.hypot(x - fx, z - fz) >= landscape.limits.bloomClear);
      for (const [wx, wz] of plane.water) assert.ok(Math.hypot(x - wx, z - wz) >= landscape.bankRange.water);
      const { center, halfWidth } = world.riverSection(x);
      assert.ok(Math.abs(z - center) > halfWidth * 1.26, "logs stay out of the river and its banks");
      assert.ok(!(x > -11 && x < -2.5 && z > -5.2 && z < -.4), "logs stay out of the trunk's range");
      assert.ok(Math.hypot(x, z) > 4.5);
      for (const [tx, tz, size] of scenery.treeSites) assert.ok(Math.hypot(x - tx, z - tz) > 1.86 * size);
      for (const tree of trees) assert.ok(Math.hypot(x - tree.x, z - tree.z) > tree.reach);
    }
    if (hiveSeed > 8) continue;
    for (const [count, layoutSeed] of [[1, 1], [96, 425], [192, hiveSeed]]) {
      const scene = world.create(space.layoutForCount(count, layoutSeed).cells);
      for (const target of scene.flowers.map(({ bloom: [x, y, z] }) => [x, y + .25, z]).concat(scene.waterSites)) {
        for (let lane = 0; lane < 7; lane += 3) {
          for (const returning of [false, true]) {
            const route = flight.plan(scene, target, lane, returning);
            if (!route) continue;
            for (let sample = 0; sample <= 36; sample++) {
              const point = flight.at(route, sample / 36);
              for (let i = 0; i < data.length; i += 10) {
                assert.ok(Math.hypot(point[0] - data[i], point[2] - data[i + 2]) > .6 || point[1] - scene.ground > data[i + 1] + .1, "a log on a route");
              }
            }
          }
        }
      }
    }
  }
  assert.ok(withLogs >= 30, `only ${withLogs} of 40 seeds have a fallen log`);
});

// GAME-038-A 2B: the far flower fields are the ground's own vertex colour. Ground at a functional flower or a water
// site stays plain grass; past R 40 a good share of the ground carries a flower colour, out to the mountains.
test("ground flower fields: plain grass at functional flowers and water sites, coloured far out", () => {
  const plane = world.sites();
  const grassy = ([r, g, b]) => g > r && g > b && (g - Math.min(r, g, b)) / g > .25;
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) {
    const data = landscape.layer("meadow", landscape.landscapeSeed(hiveSeed));
    let close = 0, far = 0, coloured = 0, outer = 0;
    for (let i = 0; i < data.length; i += 10) {
      const x = data[i], z = data[i + 2], colour = [data[i + 3], data[i + 4], data[i + 5]];
      if (plane.flowers.some(([fx, fz]) => Math.hypot(x - fx, z - fz) < landscape.limits.bloomClear) ||
        plane.water.some(([wx, wz]) => Math.hypot(x - wx, z - wz) < 2)) {
        close++;
        assert.ok(grassy(colour), `seed ${hiveSeed}: flower colour on the ground at a functional flower or water site`);
      }
      const r = Math.hypot(x, z);
      if (r > 40) { far++; if (!grassy(colour)) coloured++; }
      if (r > 75 && !grassy(colour)) outer++;
    }
    assert.ok(close > 0, "the check reached ground near the sites");
    assert.ok(coloured / far > .4, `seed ${hiveSeed}: only ${(coloured / far).toFixed(2)} of the far ground carries flowers`);
    assert.ok(outer > 0, `seed ${hiveSeed}: no flower colour near the foot of the mountains`);
  }
});

// GAME-038-A 2B (round 2): no tiny flower heads far out, where they would only shimmer; the ground colour carries the
// field there. Drifts centred within R 35 may spill a few units past it.
test("no landscape flower heads beyond the middle distance", () => {
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024, 3, 5]) {
    const data = landscape.layer("blooms", landscape.landscapeSeed(hiveSeed));
    for (let i = 0; i < data.length; i += 10) assert.ok(Math.hypot(data[i], data[i + 2]) < 43, `seed ${hiveSeed}: flower head at R ${Math.hypot(data[i], data[i + 2]).toFixed(1)}`);
  }
});

// GAME-038-A 2B round 3: far flower patches carry one hue each; a ground triangle never blends two flower hues (the
// clash rule leaves grass between patches of different hues). Plain grass wherever nothing claims the ground.
test("far flower patches: one hue each, never two flower hues in one ground triangle", () => {
  const grassy = ([r, g, b]) => g > r && g > b && (g - Math.min(r, g, b)) / g > .25;
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const { lines, claims } = landscape.groundField(seed), n = lines.length;
    let claimed = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (!claims[j][i].amount) continue;
      claimed++;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const other = claims[j + dj]?.[i + di];
        if (other?.amount) assert.equal(other.hue, claims[j][i].hue, `seed ${hiveSeed}: two hues meet at grid ${i},${j}`);
      }
    }
    assert.ok(claimed > n * n * .2, `seed ${hiveSeed}: only ${claimed} claimed ground vertices`);
    const data = landscape.layer("meadow", seed), at = new Map(lines.map((v, k) => [v, k]));
    for (let k = 0; k < data.length; k += 10) {
      const claim = claims[at.get(data[k + 2])][at.get(data[k])];
      if (!claim.amount) assert.ok(grassy([data[k + 3], data[k + 4], data[k + 5]]), `seed ${hiveSeed}: unclaimed ground is not grass`);
    }
  }
});

// GAME-038-A 2B round 3: star sets. Each set stays in its own ring; a coarser set only redraws, larger, flowers of the
// finer set (same place, same colour), so switching sets changes shapes, never which flower stands where.
// 2B rescue: the sets now hold the middle-distance flowers, 21 vertices each (stem, leaf, five-cornered head); a flower
// stands where its stem's two foot vertices meet, its colour is the head's first rim vertex.
const midFlower = 21;
const starsOf = (data) => {
  const out = [], step = midFlower * 10;
  assert.equal(data.length % step, 0);
  for (let t = 0; t < data.length; t += step) {
    const x = (data[t] + data[t + 10]) / 2, z = (data[t + 2] + data[t + 12]) / 2;
    let top = -Infinity, reach = 0;
    for (let v = 0; v < midFlower; v++) { top = Math.max(top, data[t + v * 10 + 1]); reach = Math.max(reach, Math.hypot(data[t + v * 10] - x, data[t + v * 10 + 2] - z)); }
    out.push({ x, z, top, reach, colour: [data[t + 70 + 3], data[t + 70 + 4], data[t + 70 + 5]] });
  }
  return out;
};
test("star sets: each in its ring, off every keep-clear zone, and a coarser set reuses the finer set's flowers", () => {
  const plane = world.sites();
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const sets = landscape.starSets.map((_, k) => starsOf(landscape.layer("stars" + k, seed)));
    sets.forEach((stars, k) => {
      const { from, to } = landscape.starSets[k];
      assert.ok(stars.length > 100, `seed ${hiveSeed}: set ${k} has only ${stars.length} stars`);
      for (const { x, z, top, reach, colour } of stars) {
        const r = Math.hypot(x, z);
        assert.ok(r >= from - 1e-3 && r <= to + 1e-3, `seed ${hiveSeed}: set ${k} star at R ${r}`);
        assert.ok(top < .8 && reach < 1.3, `a middle flower of radius ${reach} at height ${top} is not a low flower`);
        assert.ok(saturation(colour) <= .6, "a star colour is neon");
        for (const [fx, fz] of plane.flowers) assert.ok(Math.hypot(x - fx, z - fz) >= landscape.limits.bloomClear + reach - 1e-3, "star in a flower's clear radius");
        for (const [wx, wz] of plane.water) assert.ok(Math.hypot(x - wx, z - wz) >= 1.5 + reach - 1e-3, "star on a water site");
      }
    });
    const fine = sets[0], { from, to } = landscape.starSets[0];
    let shared = 0;
    for (const star of sets[1]) {
      const r = Math.hypot(star.x, star.z);
      if (r < from + .5 || r > to - .5) continue;
      const twin = fine.find((other) => Math.hypot(other.x - star.x, other.z - star.z) < 1e-3);
      assert.ok(twin, `seed ${hiveSeed}: a coarse star at R ${r.toFixed(1)} has no fine twin`);
      assert.deepEqual(twin.colour, star.colour, "a flower changes colour between sets");
      assert.ok(twin.reach < star.reach, "the coarser set draws its flowers larger");
      shared++;
    }
    assert.ok(shared > 20, `seed ${hiveSeed}: only ${shared} stars shared between the sets`);
    const { starChoice, data } = landscape.baseParts(seed);
    let at = 0;
    for (const name of landscape.baseOrder) {
      const count = landscape.layer(name, seed).length / 10;
      if (name.startsWith("stars")) assert.deepEqual([...starChoice.ranges[+name.slice(5)]], [at, count]);
      at += count;
    }
    assert.equal(at, data.length / 10);
    assert.deepEqual([...starChoice.at], [...landscape.starSwitch.at]);
  }
});

// GAME-038-A 2B rescue: slot 7 marks for the low camera (renderer): -1 on a ground vertex that carries a flower tint
// (turned back to grass around a camera down at the grass), -2 on every landscape flower vertex (sunk right next to it).
test("low camera marks: tinted ground vertices -1, landscape flower vertices -2, nothing else marked", () => {
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed), { lines, claims } = landscape.groundField(seed), at = new Map(lines.map((v, k) => [v, k]));
    const meadow = landscape.layer("meadow", seed);
    let marked = 0;
    for (let i = 0; i < meadow.length; i += 10) {
      const claim = claims[at.get(meadow[i + 2])][at.get(meadow[i])];
      assert.equal(meadow[i + 7], claim.amount ? -1 : 0);
      if (meadow[i + 7]) marked++;
    }
    assert.ok(marked > 0);
    for (const name of ["blooms", "stars0", "stars1"]) {
      const data = landscape.layer(name, seed);
      for (let i = 0; i < data.length; i += 10) assert.equal(data[i + 7], -2, `${name} vertex not marked as a landscape flower`);
    }
    for (const name of landscape.baseOrder) if (!["meadow", "blooms", "stars0", "stars1"].includes(name)) {
      const data = landscape.layer(name, seed);
      for (let i = 0; i < data.length; i += 10) assert.ok(data[i + 7] >= 0, `${name} vertex carries a low camera mark`);
    }
  }
});
