const { test } = require("node:test");
const assert = require("node:assert/strict");
const environment = require("../src/hive-environment");
const landscape = require("../src/hive-landscape");
const shell = require("../src/hive-shell");
const space = require("../src/hive-space");
const world = require("../src/hive-world");

// GAME-038-A: the environment function and the far landscape, checked with the renderer's own projection.
const screens = { desktop: 1440 / 900, phone: 375 / 812 };
const layouts = [[1, 425], [40, 425], [120, 425], [192, 425], [192, 424242], [192, 644649]];

function camera(framing, { yaw, pitch, zoom }, aspect) {
  const view = environment.projection(framing, { pitch, zoom }, aspect);
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(view.pitch), cp = Math.cos(view.pitch);
  return { ...view, framing, aspect, toward: [sy * cp, sp, cy * cp], right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp],
    f: 1 / Math.tan(view.halfAngle) };
}
// Same maths as the vertex shader: depth along the view axis, then the screen position.
function project(view, point) {
  const d = point.map((value, axis) => value - view.framing.center[axis]);
  const depth = view.distance - (d[0] * view.toward[0] + d[1] * view.toward[1] + d[2] * view.toward[2]);
  const x = (d[0] * view.right[0] + d[2] * view.right[2]) * view.f / view.aspect / depth;
  const y = (d[0] * view.up[0] + d[1] * view.up[1] + d[2] * view.up[2]) * view.f / depth;
  return { depth, onScreen: depth > view.near && Math.abs(x) <= 1 && Math.abs(y) <= 1 };
}
function* sweep() {
  for (const aspect of Object.values(screens)) {
    for (let yaw = 0; yaw < 2 * Math.PI; yaw += .25) {
      for (const pitch of [-.48, 0, .15, .3, .45, .61, .9, 1.5]) {
        for (const zoom of [.6, 1, 3]) yield { aspect, camera: { yaw, pitch, zoom } };
      }
    }
  }
}
const vertices = (data) => Array.from({ length: data.length / 10 }, (_, i) => data.subarray(i * 10, i * 10 + 10));

test("fog and the cleared sky are one colour from one function, and light keeps the old rain dimming", () => {
  for (const cover of [0, .35, .7, 1]) {
    const env = environment.environment({ cover, distance: 30 });
    assert.deepEqual(env.fog, env.clear);
    assert.ok(env.fogStart > 30 && env.fogEnd > env.fogStart);
  }
  assert.deepEqual(environment.environment({ cover: 0, distance: 1 }).clear, [.86, .93, .91]);
  assert.deepEqual(environment.environment({ cover: 1, distance: 1 }).light, [.70, .75, .85]);
  // The fog range follows the camera distance.
  const near = environment.environment({ distance: 20 }), far = environment.environment({ distance: 100 });
  assert.equal(far.fogStart - near.fogStart, 80);
  assert.equal(far.fogEnd - near.fogEnd, 80);
});

test("the hive keeps fog at or below 0.10 on desktop and phone, at the default and the farthest zoom", () => {
  for (const [count, seed] of layouts) {
    const cells = space.layoutForCount(count, seed).cells;
    const scene = world.create(cells);
    const hive = vertices(shell.create(cells, cells.length, scene.portal).data);
    for (const aspect of Object.values(screens)) {
      for (const zoom of [1, .6]) {
        for (let yaw = 0; yaw < 2 * Math.PI; yaw += .5) {
          const view = camera(scene.camera, { yaw, pitch: .61, zoom }, aspect);
          const env = environment.environment({ cover: 1, distance: view.distance });
          for (const v of hive) {
            const fog = environment.fogAt(env, project(view, [v[0], v[1], v[2]]).depth);
            assert.ok(fog <= .10, `hive fog ${fog} at ${count}/${seed} zoom ${zoom}`);
          }
        }
      }
    }
  }
});

test("far mountains stay inside R 112 and the far plane, and keep their outline through the fog", () => {
  for (const [count, seed] of layouts) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const data = landscape.terrain(scene, landscape.landscapeSeed(seed));
    const mountain = vertices(data).filter((v) => Math.hypot(v[0], v[2]) > 80 && Math.abs(v[1] - scene.ground) > 1e-4);
    assert.ok(mountain.length > 500);
    for (const v of mountain) assert.ok(Math.hypot(v[0], v[2]) <= landscape.limits.mountainReach + 1e-4);
    // Every base vertex is sunk below the ground (no coplanar fighting with the meadow).
    assert.ok(mountain.some((v) => v[1] < scene.ground - 1));
    const upper = mountain.filter((v) => v[1] > scene.ground + 2);
    let seen = 0;
    for (const { aspect, camera: c } of sweep()) {
      const view = camera(scene.camera, c, aspect);
      const env = environment.environment({ cover: 0, distance: view.distance });
      for (const v of mountain) assert.ok(project(view, [v[0], v[1], v[2]]).depth < view.far);
      for (const v of upper) {
        const p = project(view, [v[0], v[1], v[2]]);
        if (!p.onScreen) continue;
        seen++;
        assert.ok(environment.fogAt(env, p.depth) <= .90, `mountain fog at ${count}/${seed}`);
      }
    }
    assert.ok(seen > 0, "some camera sees the mountains");
  }
});

test("the ground disc reaches R 130 and its rim is entirely fog colour", () => {
  const scene = world.create(space.layoutForCount(1, 425).cells);
  const ground = vertices(landscape.terrain(scene)).filter((v) => Math.abs(v[1] - scene.ground) < 1e-6);
  const radius = (v) => Math.hypot(v[0], v[2]);
  assert.ok(Math.abs(Math.max(...ground.map(radius)) - landscape.limits.plateRadius) < 1e-3);
  for (const v of ground) {
    if (radius(v) > landscape.limits.plateRadius - 1e-3) assert.equal(v[8], 1);
    if (v[8] > 0) assert.ok(radius(v) >= landscape.limits.rimStart - 1e-3);
  }
});

// Same rule as the vertex shader: a mountain sinks 90 below once the camera's reach along its direction passes -fade.
function sunk(v, eye) {
  if (!(v[8] < -.5)) return [v[0], v[1], v[2]];
  const reach = eye[0] * Math.cos(v[6]) + eye[2] * Math.sin(v[6]), edge = -v[8];
  const t = Math.min(1, Math.max(0, (reach - edge + 8) / 8));
  return [v[0], v[1] - 90 * t * t * (3 - 2 * t), v[2]];
}
// Möller–Trumbore: does the segment from origin to target cross the triangle?
function crosses(origin, target, a, b, c) {
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const crossP = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const dir = sub(target, origin), e1 = sub(b, a), e2 = sub(c, a), h = crossP(dir, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const s = sub(origin, a), u = dot(s, h) / det;
  if (u < 0 || u > 1) return false;
  const q = crossP(s, e1), w = dot(dir, q) / det;
  if (w < 0 || u + w > 1) return false;
  const t = dot(e2, q) / det;
  return t > 0 && t < 1;
}

test("no mountain stands between the camera and the hive, even on the narrowest screens at the farthest zoom", () => {
  for (const [count, seed] of [[1, 425], [192, 424242]]) {
    const scene = world.create(space.layoutForCount(count, seed).cells);
    const mountain = vertices(landscape.terrain(scene, landscape.landscapeSeed(seed))).filter((v) => v[8] < -.5);
    assert.ok(mountain.length > 500 && mountain.length % 3 === 0);
    let sunkSeen = 0;
    for (const aspect of [1440 / 900, 508 / 830, 375 / 812, 320 / 900]) {
      for (let yaw = 0; yaw < 2 * Math.PI; yaw += .25) {
        for (const pitch of [-.48, .2, .61, 1.5]) {
          for (const zoom of [.6, .8, 1]) {
            const view = camera(scene.camera, { yaw, pitch, zoom }, aspect);
            const eye = view.framing.center.map((value, axis) => value + view.toward[axis] * view.distance);
            const target = view.framing.center;
            for (let i = 0; i < mountain.length; i += 3) {
              const [a, b, c] = [0, 1, 2].map((j) => sunk(mountain[i + j], eye));
              if (a[1] < mountain[i][1] - 1) sunkSeen++;
              assert.ok(!crosses(eye, target, a, b, c), `mountain blocks the hive at aspect ${aspect.toFixed(2)} yaw ${yaw} pitch ${pitch} zoom ${zoom}`);
            }
          }
        }
      }
    }
    assert.ok(sunkSeen > 0, "narrow screens do sink some mountains");
  }
});

test("on desktop no mountain ever sinks", () => {
  const scene = world.create(space.layoutForCount(192, 424242).cells);
  const mountain = vertices(landscape.terrain(scene, landscape.landscapeSeed(424242))).filter((v) => v[8] < -.5);
  for (let yaw = 0; yaw < 2 * Math.PI; yaw += .25) {
    for (const pitch of [-.48, .61, 1.5]) {
      const view = camera(scene.camera, { yaw, pitch, zoom: .6 }, 1440 / 900);
      const eye = view.framing.center.map((value, axis) => value + view.toward[axis] * view.distance);
      for (const v of mountain) assert.equal(sunk(v, eye)[1], v[1]);
    }
  }
});

// GAME-038-A 2B round 3: one landscape star set per frame, chosen from the camera distance with hysteresis.
test("the star set follows the camera distance with hysteresis, and every acceptance camera gets a set", () => {

  const choice = landscape.starSwitch, [at] = choice.at;
  let set = 0;
  const walk = (distance) => (set = environment.starSet(distance, set, choice));
  assert.equal(walk(at - .1), 0);
  assert.equal(walk(at + .1), 1);
  assert.equal(walk(at * choice.hold + .1), 1, "comes back too early");
  assert.equal(walk(at * choice.hold - .1), 0);
  assert.equal(walk(at - .1), 0, "goes out too early");
  assert.ok(choice.hold > .9 && choice.hold < .95, "hysteresis about 8%");
  // A far jump moves straight to the last set and back.
  assert.equal(environment.starSet(500, 0, { at: [10, 20], hold: .92 }), 2);
  assert.equal(environment.starSet(1, 2, { at: [10, 20], hold: .92 }), 0);
});
