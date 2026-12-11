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
