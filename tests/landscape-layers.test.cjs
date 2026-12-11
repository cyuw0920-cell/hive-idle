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

test("no landscape flower inside the clear radius of a functional flower, on any seed", () => {
  const plane = world.sites();
  for (const hiveSeed of [...seeds, 1, 7, 99, 2024]) {
    const data = landscape.layer("blooms", landscape.landscapeSeed(hiveSeed));
    assert.ok(data.length > 0);
    for (let i = 0; i < data.length; i += 10) {
      for (const [fx, fz] of plane.flowers) {
        assert.ok(Math.hypot(data[i] - fx, data[i + 2] - fz) >= landscape.limits.bloomClear, `seed ${hiveSeed}: bloom vertex inside a flower's clear radius`);
      }
    }
  }
});

test("landscape flowers are lower, smaller and paler than the functional flowers", () => {
  const scene = sceneOf([1, 425]);
  const functional = landscape.flowers(scene, scene.flowers.map(() => ({ nectar: 1 })), 1);
  // Lowest functional petal height above the ground, and the functional petal colours.
  let lowestPetal = Infinity;
  const petalColours = [];
  for (let i = 0; i < functional.length; i += 10) {
    const [r, g, b] = [functional[i + 3], functional[i + 4], functional[i + 5]];
    if (g >= r && g >= b) continue; // stems and leaves
    if (functional[i + 1] - scene.ground > .5) lowestPetal = Math.min(lowestPetal, functional[i + 1] - scene.ground);
    petalColours.push([r, g, b]);
  }
  const palest = Math.min(...petalColours.map(saturation));
  for (const colour of landscape.limits.bloomColours) assert.ok(saturation(colour) < palest, `colour ${colour} is not paler than ${palest}`);
  for (const hiveSeed of seeds) {
    const data = landscape.layer("blooms", landscape.landscapeSeed(hiveSeed));
    for (let t = 0; t < data.length; t += 30) {
      const heights = [0, 10, 20].map((o) => data[t + o + 1]);
      for (const h of heights) assert.ok(h < lowestPetal * 2 / 3, `bloom height ${h} vs lowest functional petal ${lowestPetal}`);
      if (Math.max(...heights) < .01) continue; // the flat tint under a drift
      const xs = [0, 10, 20].map((o) => data[t + o]), zs = [0, 10, 20].map((o) => data[t + o + 2]);
      assert.ok(Math.max(...xs) - Math.min(...xs) < .5 && Math.max(...zs) - Math.min(...zs) < .5, "a landscape flower part is wider than .5");
      const colour = [data[t + 3], data[t + 4], data[t + 5]];
      if (!(colour[1] >= colour[0] && colour[1] >= colour[2])) assert.ok(saturation(colour) < palest);
    }
  }
});
