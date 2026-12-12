const { test } = require("node:test");
const assert = require("node:assert/strict");
const environment = require("../src/hive-environment");
const landscape = require("../src/hive-landscape");
const shell = require("../src/hive-shell");
const space = require("../src/hive-space");
const world = require("../src/hive-world");

// GAME-038-B B0: the world near plane grows with the camera distance, the hive interior keeps its own, and nothing
// the player looks at (hive, near meadow, functional flowers, bees) is cut off by the larger plane.
const screens = { desktop: 1440 / 900, phone: 375 / 812, narrow: 320 / 900 };
const layouts = [[1, 425], [40, 425], [120, 425], [192, 424242]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a, d, t) => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const triangles = (data) => {
  const out = [];
  for (let i = 0; i < data.length / 10; i += 3) out.push([0, 1, 2].map((j) => [data[(i + j) * 10], data[(i + j) * 10 + 1], data[(i + j) * 10 + 2]]));
  return out;
};
// Closest point of a triangle to p (Ericson, Real-Time Collision Detection 5.1.5).
function closest(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return along(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return along(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return along(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)));
  const den = 1 / (va + vb + vc);
  return along(along(a, ab, vb * den), ac, vc * den);
}
function segment(p, a, b) {
  const d = sub(b, a), length = dot(d, d);
  return length ? along(a, d, Math.max(0, Math.min(1, dot(sub(p, a), d) / length))) : a;
}
// Distance from p to a triangle; a zero-area triangle (flat strips meet in some meshes) falls back to its edges.
function reach(p, a, b, c) {
  const q = closest(p, a, b, c);
  const direct = Math.hypot(...sub(q, p));
  if (Number.isFinite(direct)) return direct;
  return Math.min(...[[a, b], [b, c], [a, c]].map(([s, t]) => Math.hypot(...sub(segment(p, s, t), p))));
}

test("near plane: 0.07 .. 0.4, growing 0.004 per unit of distance, never above 0.3 x the eye height", () => {
  assert.equal(environment.nearPlane(10, 5), .07);
  assert.equal(environment.nearPlane(30.4, 20), .004 * 30.4);
  assert.equal(environment.nearPlane(103.74, 60), .4);
  assert.equal(environment.nearPlane(62.24, .36), .3 * .36);
  assert.equal(environment.nearPlane(62.24, .1), .07);
  // The values measured in the GAME-038-B probe (desktop default .122, farthest .203; phone farthest .4; low cameras
  // limited by the eye height).
  const framing = world.create(space.layoutForCount(120, 425).cells).camera;
  const near = (aspect, pitch, zoom) => +environment.projection(framing, { pitch, zoom }, aspect).near.toFixed(3);
  assert.equal(near(screens.desktop, .61, 1), .122);
  assert.equal(near(screens.desktop, .61, .6), .203);
  assert.equal(near(screens.phone, .61, .6), .4);
  assert.equal(near(screens.desktop, -.48, 1), .108);
  assert.equal(near(screens.phone, -.48, 1), .108);
});

test("the hive interior (world false) keeps its near plane and pitch exactly as before", () => {
  for (const [count, seed] of layouts) {
    const framing = world.create(space.layoutForCount(count, seed).cells).camera;
    for (const aspect of Object.values(screens)) {
      for (const pitch of [-1.5, -.48, 0, .61, 1.5]) {
        for (const zoom of [.6, 1, 2, 3]) {
          for (const overview of [true, false]) {
            const v = environment.projection(framing, { pitch, zoom }, aspect, { overview, world: false });
            assert.equal(v.near, Math.max(.02, v.distance - framing.radius * 1.15));
            assert.equal(v.pitch, pitch);
          }
        }
      }
    }
  }
});

// A triangle can only be cut on screen where it passes inside the frustum's near corners, so the check is the
// distance from the eye to the triangle against the corner distance of the near plane.
test("at every zoom, pitch and screen the larger near plane cuts nothing the 0.07 plane showed", () => {
  let checked = 0, brushed = 0;
  for (const [count, seed] of layouts) {
    const cells = space.layoutForCount(count, seed).cells;
    const scene = world.create(cells);
    const hive = triangles(shell.create(cells, cells.length, scene.portal).data);
    const nearby = triangles(landscape.near(scene, landscape.landscapeSeed(seed)));
    const stateFlowers = Object.fromEntries(scene.flowers.map(({ id }) => [id, { nectar: 1 }]));
    const flowers = triangles(landscape.flowers(scene, stateFlowers, 1));
    // Bees: over every bloom and water site, and at the hive entrance.
    const bees = [...scene.flowers.map(({ bloom: [x, y, z] }) => [x, y + .39, z]), ...scene.waterSites.map(([x, y, z]) => [x, y + .045, z]),
      [...scene.entrance]];
    const radius = Math.max(...hive.flat().map((p) => Math.hypot(...sub(p, scene.camera.center))));
    for (const aspect of Object.values(screens)) {
      for (let yaw = 0; yaw < 2 * Math.PI; yaw += .25) {
        for (const pitch of [-.48, -.2, 0, .15, .3, .61, .9, 1.2, 1.5]) {
          for (const zoom of [3, 2, 1.4, 1, .8, .6]) {
            const v = environment.projection(scene.camera, { pitch, zoom }, aspect);
            const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(v.pitch), cp = Math.cos(v.pitch);
            const eye = along(scene.camera.center, [sy * cp, sp, cy * cp], v.distance);
            const tv = Math.tan(v.halfAngle), th = tv * aspect;
            const corner = (near) => near * Math.sqrt(1 + tv * tv + th * th);
            const where = `${count}/${seed} aspect ${aspect.toFixed(2)} zoom ${zoom} pitch ${pitch} yaw ${yaw}`;
            assert.ok(v.distance > v.near + radius, `hive inside the near plane at ${where}`);
            for (const [name, list] of [["hive", hive], ["flower", flowers]]) {
              for (const [a, b, c] of list) {
                assert.ok(reach(eye, a, b, c) >= corner(v.near), `${name} cut at ${where}`);
                checked++;
              }
            }
            for (const p of bees) assert.ok(Math.hypot(...sub(p, eye)) >= corner(v.near), `bee cut at ${where}`);
            // The near meadow may brush the lens on the lowest cameras, but only where the 0.07 plane already cut it.
            for (const [a, b, c] of nearby) {
              const gap = reach(eye, a, b, c);
              if (gap < corner(v.near)) {
                brushed++;
                assert.ok(gap < corner(.07), `near meadow newly cut at ${where}`);
              }
              checked++;
            }
          }
        }
      }
    }
  }
  assert.ok(checked > 1e6 && brushed < 100, `${checked} triangles, ${brushed} brushing the lens`);
});
