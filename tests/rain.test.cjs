const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const environment = require("../src/hive-environment");
const landscape = require("../src/hive-landscape");
const scenery = require("../src/hive-scenery");
const space = require("../src/hive-space");
const world = require("../src/hive-world");
const colony = require("../src/colony");

// GAME-038-B B1: rain in a zone that follows the camera, in its own shader. HiveLandscape.rainPoint is that shader line
// for line; these tests use it to check where drops fall and where they stop.
const layouts = [[1, 425], [40, 425], [120, 425], [192, 424242]];
const margin = .16;

// The old CPU rule (GAME-010 .. GAME-038-A): a drop stops .10 above the highest tree or shell box it is over (boxes
// widened by .16), else .08 above the ground.
function exactFloor(scene, x, z) {
  const roofs = [...scene.obstacles, ...scenery.treesFor(scene).map((site) => scenery.treeBounds(site, scene.ground))];
  let floor = scene.ground + .08;
  for (const [min, max] of roofs) {
    if (x >= min[0] - margin && x <= max[0] + margin && z >= min[2] - margin && z <= max[2] + margin) floor = Math.max(floor, max[1] + .10);
  }
  return floor;
}
// The shader's floor at world (x, z): the drop placed there by its (u, w), at the bottom of its fall.
function shaderFloor(scene, shelter, x, z) {
  const zone = landscape.rainZone(50);
  const u = ((x / zone[0] + .5) % 1 + 1) % 1, w = ((z / zone[0] + .5) % 1 + 1) % 1;
  const [px, y, pz] = landscape.rainPoint([u, w, 0, 0], { zone, centre: [x, 0, z], clock: 0, lift: scene.ground }, shelter);
  assert.ok(Math.abs(px - x) < 1e-6 && Math.abs(pz - z) < 1e-6);
  return y;
}
// Distance from (x, z) to the nearest edge of any shelter box (inside or outside).
function edgeGap(scene, x, z) {
  const roofs = [...scene.obstacles, ...scenery.treesFor(scene).map((site) => scenery.treeBounds(site, scene.ground))];
  let gap = Infinity;
  for (const [min, max] of roofs) {
    for (const [v, a, b] of [[x, min[0] - margin, max[0] + margin], [z, min[2] - margin, max[2] + margin]]) {
      gap = Math.min(gap, Math.abs(v - a), Math.abs(v - b));
    }
  }
  return gap;
}

test("rain on the hive lands on each part's own top, never at one height for the whole hive", () => {
  for (const [count, seed] of layouts) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const { shelter } = landscape.rain(scene);
    assert.ok(shelter.count > 1 && shelter.count <= landscape.shelterSlots);
    const tops = [];
    for (const [min, max] of scene.obstacles) {
      const x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2;
      const floor = shaderFloor(scene, shelter, x, z);
      assert.ok(Math.abs(floor - exactFloor(scene, x, z)) < 1e-5, `hive top at ${count}/${seed}`);
      tops.push(floor);
    }
    // A union box would stop every drop over the hive at the highest top; here lower parts keep lower tops.
    if (count >= 40) assert.ok(Math.min(...tops) < Math.max(...tops) - 1, `lower parts at ${count}/${seed}`);
  }
});

test("rain over a side tree's crown stops at the crown top", () => {
  for (const [count, seed] of layouts) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const { shelter } = landscape.rain(scene);
    for (const site of scenery.treesFor(scene)) {
      const [min, max] = scenery.treeBounds(site, scene.ground);
      const x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2;
      const floor = shaderFloor(scene, shelter, x, z);
      assert.ok(floor >= max[1] + .10 - 1e-5);
      assert.ok(Math.abs(floor - exactFloor(scene, x, z)) < 1e-5);
    }
  }
});

test("rain outside every shelter box reaches the ground, and inside it never stops lower than the old rule", () => {
  for (const [count, seed] of [...layouts, [192, 348436]]) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const { shelter } = landscape.rain(scene);
    let ground = 0, sheltered = 0;
    for (let i = 0; i < 6000; i++) {
      const x = -14 + 28 * landscape.draw(seed, "rain-test", i, 0), z = -14 + 28 * landscape.draw(seed, "rain-test", i, 1);
      const floor = shaderFloor(scene, shelter, x, z), exact = exactFloor(scene, x, z);
      // Never less shelter than the old rule; more only within the 0.01 rounding of a box edge.
      assert.ok(floor >= exact - 1e-5);
      if (floor > exact + 1e-5) assert.ok(edgeGap(scene, x, z) < .011, `extra shelter away from an edge at ${count}/${seed}`);
      if (exact === scene.ground + .08 && edgeGap(scene, x, z) > .011) {
        assert.ok(Math.abs(floor - (scene.ground + .08)) < 1e-6);
        ground++;
      } else sheltered++;
    }
    assert.ok(ground > 1000 && sheltered > 100);
  }
});

test("the shelter fits its uniform slots without merging boxes for every hive size", () => {
  for (let i = 0; i < 60; i++) {
    const count = [1, 40, 96, 150, colony.maxCells][i % 5];
    const scene = world.create(space.layoutForCount(count, 1 + i * 7919).cells);
    const { count: boxes, data } = landscape.rainShelter(scene);
    assert.ok(boxes <= landscape.shelterSlots);
    assert.equal(data.length, landscape.shelterSlots * 4);
    for (let b = 0; b < boxes; b++) {
      const packed = data[b * 4 + 3];
      assert.ok(Number.isInteger(packed) && packed < 2 ** 24);
    }
  }
});

test("the rain zone follows the camera: drops stay in the zone, keep their world place and fill it at every zoom", () => {
  const scene = world.create(space.layoutForCount(120, 425).cells);
  const rain = landscape.rain(scene);
  for (const distance of [13.33, 30.4, 50.66, 103.74]) {
    const zone = landscape.rainZone(distance);
    assert.deepEqual(zone, [1.2 * distance, .45 * distance, .012 * distance]);
    const centre = scene.camera.center, moved = [centre[0] + .3, centre[1], centre[2] - .2];
    let kept = 0, quarters = [0, 0, 0, 0];
    for (let i = 0; i < rain.drops.length; i += 8) {
      const drop = rain.drops.subarray(i, i + 4);
      const a = landscape.rainPoint(drop, { zone, centre, clock: .4, lift: scene.ground }, rain.shelter);
      const b = landscape.rainPoint(drop, { zone, centre: moved, clock: .4, lift: scene.ground }, rain.shelter);
      assert.ok(Math.abs(a[0] - centre[0]) <= zone[0] / 2 + 1e-9 && Math.abs(a[2] - centre[2]) <= zone[0] / 2 + 1e-9);
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9) kept++;
      quarters[(a[0] > centre[0] ? 1 : 0) + (a[2] > centre[2] ? 2 : 0)]++;
    }
    // Only drops that wrap across the zone edge move when the centre moves a little.
    assert.ok(kept > rain.count * .97);
    for (const q of quarters) assert.ok(q > rain.count * .2);
  }
});

test("rainfall shows the drops one by one in a fixed order and fades their opacity, with no jump", () => {
  assert.deepEqual(landscape.rainAmount(0), { drops: 0, opacity: .22 });
  assert.equal(landscape.rainAmount(1).drops, landscape.rainDrops);
  let last = landscape.rainAmount(0);
  for (let r = .001; r <= 1.0000001; r += .001) {
    const now = landscape.rainAmount(Math.min(1, r));
    assert.ok(now.drops >= last.drops && now.drops - last.drops <= 2);
    assert.ok(now.opacity >= last.opacity);
    last = now;
  }
  // Fixed order: the same drops, every time.
  const scene = world.create(space.layoutForCount(40, 425).cells);
  assert.deepEqual(landscape.rain(scene).drops, landscape.rain(world.create(space.layoutForCount(120, 425).cells)).drops);
});

test("still rain (reduced motion keeps the clock at 0) draws the same drops every frame", () => {
  const scene = world.create(space.layoutForCount(40, 425).cells);
  const rain = landscape.rain(scene);
  const at = (clock) => ({ zone: landscape.rainZone(30.4), centre: scene.camera.center, clock, lift: scene.ground });
  const drop = rain.drops.subarray(0, 4);
  assert.deepEqual(landscape.rainPoint(drop, at(0), rain.shelter), landscape.rainPoint(drop, at(0), rain.shelter));
  assert.notDeepEqual(landscape.rainPoint(drop, at(.2), rain.shelter), landscape.rainPoint(drop, at(0), rain.shelter));
});

test("rainPoint is the rain shader line for line", () => {
  const source = readFileSync(join(__dirname, "..", "src", "hive-renderer.js"), "utf8").replace(/\s+/g, " ");
  for (const line of [
    "float x = wrap.x + (fract(drop.x - wrap.x / zone.x) - .5) * zone.x;",
    "float z = wrap.y + (fract(drop.y - wrap.y / zone.x) - .5) * zone.x;",
    "float floorY = zone.w + .08;",
    "float hx = floor(box.w / 2048.) / 100., hz = mod(box.w, 2048.) / 100.;",
    "if (abs(x - box.x) <= hx && abs(z - box.y) <= hz) floorY = max(floorY, box.z);",
    "float y = floorY + fract(drop.w - wrap.z) * max(zone.w + zone.y - floorY, .25 * zone.y);",
    "gl_Position = view * vec4(x + drop.z * zone.z * .12, y + drop.z * zone.z, z - drop.z * zone.z * .06, 1.);",
  ]) assert.ok(source.includes(line), line);
});

test("rain makes the sky greyer, darker and cooler through one art factor, without moving the fog", () => {
  const lum = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
  const saturation = (c) => { const hi = Math.max(...c), lo = Math.min(...c), l = (hi + lo) / 2; return (hi - lo) / (1 - Math.abs(2 * l - 1)); };
  for (const distance of [13.33, 30.4, 103.74]) {
    const overcast = environment.environment({ cover: 1, distance });
    assert.deepEqual(environment.environment({ cover: 1, distance, rainfall: 0 }), overcast);
    const rain = environment.environment({ cover: 1, distance, rainfall: 1 });
    assert.deepEqual(rain.fog, rain.clear);
    assert.equal(rain.fogStart, overcast.fogStart);
    assert.equal(rain.fogEnd, overcast.fogEnd);
    assert.ok(lum(rain.clear) < lum(overcast.clear) && lum(rain.light) < lum(overcast.light));
    assert.ok(saturation(rain.clear) < saturation(overcast.clear));
    assert.ok(rain.clear[2] / rain.clear[0] > overcast.clear[2] / overcast.clear[0]);
    assert.ok(rain.light[2] / rain.light[0] > overcast.light[2] / overcast.light[0]);
    // The art factor: 0 is the overcast look, more is a heavier rain look.
    assert.deepEqual(environment.environment({ cover: 1, distance, rainfall: 1, mood: 0 }), overcast);
    const heavy = environment.environment({ cover: 1, distance, rainfall: 1, mood: 1 });
    assert.ok(lum(heavy.clear) < lum(rain.clear));
  }
  assert.ok(environment.rainMood > 0 && environment.rainMood <= 1);
});
