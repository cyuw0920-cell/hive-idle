const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const environment = require("../src/hive-environment");
const landscape = require("../src/hive-landscape");
const space = require("../src/hive-space");
const world = require("../src/hive-world");

// GAME-038-B B2: half-transparent water, riverbed and fish. All presentation: the river, the water sites and the flight
// routes stay bit-identical to B1; the fish look is seed-only (golden snapshot); the fish schedule is renderer state.
const fishGoldenFile = path.join(__dirname, "fixtures", "fish-golden.json");
const worldGolden = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b1-world-golden.json"), "utf8"));
const seeds = [425, 424242, 644649];
const fnv = (data) => {
  const bytes = data instanceof Float32Array ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(new Float64Array(data).buffer);
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
};
const sites = world.sites().water;
const fish = landscape.fish;

// The renderer's view matrix (HiveRenderer viewMatrix) for an orbit camera, as the renderer builds it each frame.
function viewOf(camera, aspect = 1440 / 900, count = 120, seed = 425) {
  const scene = world.create(space.layoutForCount(count, seed).cells);
  const framing = scene.camera;
  const view = environment.projection(framing, camera, aspect, { overview: true, world: true });
  const { distance, near, far, halfAngle, pitch } = view;
  const f = 1 / Math.tan(halfAngle);
  const sy = Math.sin(camera.yaw), cy = Math.cos(camera.yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const right = [cy, 0, -sy], up = [-sy * sp, cp, -cy * sp], toward = [sy * cp, sp, cy * cp], center = framing.center;
  const [px, py, pz, pw] = [f / aspect, f, (far + near) / (far - near), 2 * far * near / (far - near)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const rows = [[px * right[0], px * right[1], px * right[2], -px * dot(right, center)],
    [py * up[0], py * up[1], py * up[2], -py * dot(up, center)], [0, 0, 0, 0],
    [-toward[0], -toward[1], -toward[2], distance + dot(toward, center)]];
  rows[2] = rows[3].map((value, i) => pz * value - (i === 3 ? pw : 0));
  return { matrix: new Float32Array([0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column]))), scene };
}

function fishSnapshot() {
  const out = { version: landscape.fishVersion, styles: {}, schedule: {} };
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed);
    const styles = landscape.fishStyles(seed);
    out.styles[hiveSeed] = { vertices: styles.data.length / 10, hash: fnv(styles.data),
      templates: styles.templates.map((t) => [t.members.length, +t.speed.toFixed(6), +t.lane.toFixed(6)]) };
    let state;
    const groups = new Map();
    for (let clock = 0; clock <= 600; clock += .25) {
      state = landscape.fishStep(state, { seed, clock, styles, focus: () => 30 * Math.sin(clock * .07) });
      for (const g of state.groups) groups.set(g.k, [g.k, g.template, g.dir, g.x0, g.start, g.end, g.speed]);
    }
    out.schedule[hiveSeed] = { groups: groups.size, hash: fnv([...groups.values()].flat()) };
  }
  return out;
}

test("fish look and schedule match their golden snapshot (fishVersion)", () => {
  const now = fishSnapshot();
  if (process.env.UPDATE_FISH_GOLDEN === "1") fs.writeFileSync(fishGoldenFile, JSON.stringify(now, null, 1) + "\n");
  assert.deepEqual(now, JSON.parse(fs.readFileSync(fishGoldenFile, "utf8")),
    "fish look or schedule changed: bump fishVersion and refresh the snapshot only if the change is intended");
  // Same seed, same look; another seed, another look.
  const a = landscape.fishStyles(landscape.landscapeSeed(425)), b = landscape.fishStyles(landscape.landscapeSeed(425));
  assert.deepEqual(a.data, b.data);
  assert.notDeepEqual(a.data, landscape.fishStyles(landscape.landscapeSeed(424242)).data);
});

// Flight numbers are compared rounded to 1e-6: a hash of raw doubles differs across Node/V8 versions (the B1 commit
// itself hashes 1/425 points as dad06740 on Node 22, 5511a7a0 on Node 26). The tolerance is one rounding step, so a
// value that sits on a rounding boundary and rounds the other way on another machine still matches; a real route
// change is far bigger.
const round6 = (v) => Math.round(v * 1e6) / 1e6;
function sameRounded(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: length`);
  actual.forEach((v, i) => assert.ok(Math.abs(round6(v) - expected[i]) <= 1.5e-6, `${label}[${i}]: ${round6(v)} vs ${expected[i]}`));
}

test("river, water sites and flight routes are the same as B1 (de58191)", () => {
  const river = [];
  for (let x = -110; x <= 110; x += .25) { const s = world.riverSection(x); river.push(s.center, s.halfWidth); }
  assert.equal(fnv(river), worldGolden.river);
  assert.deepEqual(world.sites().water, worldGolden.water);
  for (const [key, expected] of Object.entries(worldGolden.flight)) {
    const [count, seed] = key.split("/").map(Number);
    const w = world.create(space.layoutForCount(count, seed).cells);
    const points = [];
    for (let target = 0; target < w.flowers.length + w.waterSites.length; target++) for (let i = 0; i < 7; i++) for (const t of [.1, .5, .9]) {
      const p = world.flightPoint(w, { phase: "outbound", target, elapsed: 3, cargo: 0, progress: t }, i, t);
      if (p) points.push(p.x, p.y, p.z);
    }
    const now = { waterSites: w.waterSites.flat(), bends: w.bends.flat(), obstacles: w.obstacles.flat(2), points };
    assert.deepEqual(Object.keys(now), Object.keys(expected), key);
    for (const name of Object.keys(now)) sameRounded(now[name], expected[name], `${key} ${name}`);
  }
});

test("groups come 8 to 15 s apart, 3 to 5 fish each, at most two live, the same input gives the same output", () => {
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed);
    for (let k = 1; k < 2000; k++) {
      const gap = landscape.groupStart(seed, k + 1) - landscape.groupStart(seed, k);
      assert.ok(gap >= 8 - 1e-9 && gap <= 15 + 1e-9, `gap ${gap} at k ${k}`);
    }
    const styles = landscape.fishStyles(seed);
    for (const t of styles.templates) assert.ok(t.members.length >= 3 && t.members.length <= 5);
    const run = () => {
      const seen = [];
      let state;
      for (let clock = 50; clock <= 400; clock += 1 / 30) {
        state = landscape.fishStep(state, { seed, clock, styles, focus: () => 12 });
        assert.ok(state.groups.length <= 2);
        seen.push(state.groups.map((g) => g.k).join());
      }
      return seen.join("|");
    };
    assert.equal(run(), run());
    // A step does not change the state it is given.
    const before = landscape.fishStep(undefined, { seed, clock: 30, styles, focus: () => 0 });
    const copy = JSON.stringify(before);
    landscape.fishStep(before, { seed, clock: 60, styles, focus: () => 0 });
    assert.equal(JSON.stringify(before), copy);
  }
});

test("no river in view: no group is made (and that group is skipped, not delayed)", () => {
  const seed = landscape.landscapeSeed(425), styles = landscape.fishStyles(seed);
  let state;
  for (let clock = 0; clock <= 120; clock += .5) state = landscape.fishStep(state, { seed, clock, styles, focus: () => null });
  assert.equal(state.groups.length, 0);
  assert.ok(state.next > 5);
  // The camera turned to the sky: riverFocus finds nothing.
  const { matrix } = viewOf({ yaw: -.71, pitch: -.48, zoom: 3 });
  const sky = matrix.slice();
  // Look straight up: flip the view so every river point is behind the camera.
  for (const i of [3, 7, 11]) sky[i] = -sky[i];
  sky[15] = -Math.abs(sky[15]) - 500;
  assert.equal(landscape.riverFocus(sky, { lift: -5, halfHeight: 450 }), null);
});

test("every fish of every group stays in the river (x -45..45, inside the water) and 2.5 from every water site", () => {
  let nearest = Infinity, widest = 0;
  for (const hiveSeed of seeds) {
    const seed = landscape.landscapeSeed(hiveSeed), styles = landscape.fishStyles(seed);
    for (let k = 1; k <= 60; k++) for (const focus of [-60, -44, -20, -8, -1.3, 0, 6.4, 20, 44, 60]) {
      const group = landscape.fishGroup(seed, k, focus, styles);
      const members = styles.templates[group.template].members;
      for (let age = 0; age <= fish.life; age += .25) for (let m = 0; m < members.length; m++) {
        const p = landscape.fishPoint(group, m, group.start + age, styles);
        const reach = fish.length * fish.scaleMax * p.size * .52;
        assert.ok(p.x - reach >= -fish.reach && p.x + reach <= fish.reach, `x ${p.x}`);
        const { center, halfWidth } = world.riverSection(p.x);
        // At the largest far-camera size (fishScale), fins included.
        const side = (Math.abs(p.z - center) + .26 * p.size * fish.length * fish.scaleMax) / halfWidth;
        widest = Math.max(widest, side);
        assert.ok(side < .96, `fish leaves the water: ${side}`);
        for (const [sx, sz] of sites) nearest = Math.min(nearest, Math.hypot(p.x - sx, p.z - sz));
      }
    }
  }
  assert.ok(nearest >= fish.siteClear, `fish ${nearest} from a water site`);
  assert.ok(widest < .96);
});

test("the river focus is on screen, in front of the camera, big enough and not behind the hive", () => {
  for (const camera of [{ yaw: -.71, pitch: .61, zoom: 1 }, { yaw: 2.6, pitch: -.48, zoom: 1.6 }, { yaw: 2.6, pitch: 1.2, zoom: 1.1 }, { yaw: -.71, pitch: .61, zoom: .6 }]) {
    for (const aspect of [1440 / 900, 375 / 812]) {
      const { matrix: m, scene } = viewOf(camera, aspect);
      const cells = space.layoutForCount(120, 425).cells;
      const view = environment.projection(scene.camera, camera, aspect, { overview: true, world: true });
      const toward = [Math.sin(camera.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(camera.yaw) * Math.cos(view.pitch)];
      const spheres = cells.map((cell) => [...space.center(cell), 1.1]).concat(landscape.fishCover(scene, landscape.landscapeSeed(425)));
      const avoid = { eye: scene.camera.center.map((v, i) => v + toward[i] * view.distance), spheres };
      const x = landscape.riverFocus(m, { lift: scene.ground, halfHeight: 450, avoid });
      assert.notEqual(x, null, JSON.stringify(camera));
      assert.ok(Math.abs(x) <= fish.reach - 1);
      const y = scene.ground + .04, z = world.riverSection(x).center;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      assert.ok(w > 0 && Math.abs((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) <= .8 && Math.abs((m[1] * x + m[5] * y + m[9] * z + m[13]) / w) <= .8);
      assert.equal(landscape.riverFocus(m, { lift: scene.ground, halfHeight: 450, avoid }), x);
      // Not hidden: the lines from the eye to the focus and to the group's ends pass no hive cell and no crown.
      for (const at of [x - 2, x, x + 2]) {
        const d = [at, y, world.riverSection(at).center].map((v, i) => v - avoid.eye[i]);
        for (const sphere of spheres) {
          const c = [0, 1, 2].map((i) => sphere[i] - avoid.eye[i]), t = (c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
          if (t > 0 && t < 1) assert.ok(Math.hypot(c[0] - t * d[0], c[1] - t * d[1], c[2] - t * d[2]) >= sphere[3]);
        }
      }
    }
  }
  // A cell right on the line of sight hides the spot behind it.
  {
    const camera = { yaw: -.71, pitch: .61, zoom: 1 };
    const { matrix, scene } = viewOf(camera);
    const x = landscape.riverFocus(matrix, { lift: scene.ground, halfHeight: 450 });
    const target = [x, scene.ground + .04, world.riverSection(x).center];
    const view = environment.projection(scene.camera, camera, 1440 / 900, { overview: true, world: true });
    const toward = [Math.sin(camera.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(camera.yaw) * Math.cos(view.pitch)];
    const eye = scene.camera.center.map((v, i) => v + toward[i] * view.distance);
    const blocker = eye.map((v, i) => (v + target[i]) / 2);
    assert.notEqual(landscape.riverFocus(matrix, { lift: scene.ground, halfHeight: 450, avoid: { eye, spheres: [[...blocker, 1.1]] } }), x);
  }
  // A fish too small to see (minPixels huge): no focus.
  const { matrix, scene } = viewOf({ yaw: -.71, pitch: .61, zoom: 1 });
  assert.equal(landscape.riverFocus(matrix, { lift: scene.ground, halfHeight: 450, minPixels: 1e6 }), null);
});

test("water surface: over the bed bands only, between bed and level, faded out at the banks; looks light < medium < strong", () => {
  for (const level of [landscape.waterLevel, .045]) {
    const data = landscape.water(level);
    assert.equal(data.length % 24, 0);
    for (let i = 0; i < data.length; i += 4) {
      const [x, y, z, deep] = data.subarray(i, i + 4);
      const { center, halfWidth } = world.riverSection(x);
      assert.ok(Math.abs(z - center) <= .96 * halfWidth + 1e-4);
      assert.ok(y > landscape.riverBed && y <= level + 1e-6);
      if (deep === 0) assert.ok(Math.abs(Math.abs(z - center) / halfWidth - .96) < 1e-3, "only the bank rows are fully clear");
      assert.ok(deep >= 0 && deep <= 1);
    }
  }
  const { light, medium, strong } = landscape.waterLooks;
  assert.ok(light.opacity < medium.opacity && medium.opacity < strong.opacity);
  assert.ok(light.fade < medium.fade && medium.fade < strong.fade);
  assert.equal(landscape.waterLooks[landscape.waterLook], medium);
  // The fish swim between the bed and the surface: their thin body stays under the water at both levels.
  const styles = landscape.fishStyles(landscape.landscapeSeed(425));
  let top = -Infinity, bottom = Infinity;
  for (let i = 1; i < styles.data.length; i += 10) { top = Math.max(top, styles.data[i]); bottom = Math.min(bottom, styles.data[i]); }
  for (const level of [landscape.waterLevel, .045]) {
    const middle = (landscape.riverBed + level) / 2;
    assert.ok(middle + top < level && middle + bottom > landscape.riverBed);
  }
});

test("the fish and water shaders mirror riverSection and fishPoint", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "hive-renderer.js"), "utf8");
  for (const line of [
    "float x = swim.x + swim.y * (swim.w * age - member.x);",
    "float center = -11.8 + 1.42 * sin(x * .21) + .81 * sin(x * .41 + 1.25);",
    "float width = 2.09 + .39 * cos(x * .19 - .3) + .22 * sin(x * .39);",
    "float slope = 1.42 * .21 * cos(x * .21) + .81 * .41 * cos(x * .41 + 1.25);",
    "float across = member.y + surface.w * sin(age * 1.3 + member.z);",
    "gl.depthMask(false);",
  ]) assert.ok(source.includes(line), line);
  for (let x = -45; x <= 45; x += .37) {
    const s = world.riverSection(x);
    assert.ok(Math.abs(s.center - (-11.8 + 1.42 * Math.sin(x * .21) + .81 * Math.sin(x * .41 + 1.25))) < 1e-12);
    assert.ok(Math.abs(s.halfWidth - (2.09 + .39 * Math.cos(x * .19 - .3) + .22 * Math.sin(x * .39))) < 1e-12);
    const d = (world.riverSection(x + 1e-5).center - world.riverSection(x - 1e-5).center) / 2e-5;
    assert.ok(Math.abs(d - landscape.riverSlope(x)) < 1e-6);
  }
});
