(() => {
  "use strict";

  // GAME-038-C: the outside 3D look of the colony's home, in habitat tiers (Small / Medium / Large). state.hive3d.cells
  // stays the only game truth; the outside view only reads cells.length through tierFor(). Each tier is a fixed scene
  // of its own: a tree and a nest that grow up together, the visible entrance, the camera framing and the cloud height.
  // Nothing here depends on the cell layout, so crossing a threshold swaps one fixed habitat for the next.
  //
  // To add a tier (Huge, Giant...): add one entry to `tiers` with its threshold `from` (ascending) and its definition.
  // Nothing else assumes three tiers. The thresholds are tentative values for the first version, to be tuned by the
  // Owner after looking at it; they are not a game-balance decision.
  const ground = -5.05;
  const tau = 2 * Math.PI;

  // tree: trunk (base radius, fork height above ground and radius there), limbs [to (relative to the fork), start and
  //   end radius], crowns [centre relative to the ground, radii, tint index], roots (count, reach, start and end radius).
  // nest: blobs [centre relative to the ground, radii]; blob 0 carries the entrance on its -x side (the flight planner
  //   always leaves toward -x). door: entrance radius. camera: orbit centre and radius (the default, farthest and low
  //   cameras must show the whole habitat). sky: the cloud base, the same for every tier so clouds never jump.
  const tiers = Object.freeze([
    Object.freeze({
      name: "small", from: 1,
      tree: {
        trunk: { base: .40, forkHeight: 3.3, fork: .29, lean: [.05, -.05] },
        limbs: [
          { to: [.60, 1.25, -.50], start: .23, end: .14 },
          { to: [-.42, 1.15, -.62], start: .21, end: .13 },
          { to: [.12, 1.60, -.12], start: .24, end: .15 },
        ],
        crowns: [
          { center: [.80, 5.20, -.78], radii: [1.10, .92, 1.02], tint: 0 },
          { center: [-.58, 5.05, -.92], radii: [.98, .82, .94], tint: 1 },
          { center: [.12, 5.75, -.34], radii: [1.06, .88, .98], tint: 2 },
        ],
        roots: { count: 4, reach: .95, start: .19, end: .06, height: .42 },
      },
      nest: {
        blobs: [
          { center: [-.22, 2.55, .14], radii: [.56, .60, .54] },
          { center: [-.04, 3.02, .02], radii: [.42, .36, .40] },
          { center: [.12, 2.18, .36], radii: [.36, .33, .34] },
        ],
        door: .16,
      },
      camera: { center: [0, -2.08, .38], radius: 10.1 },
    }),
    Object.freeze({
      name: "medium", from: 21,
      tree: {
        trunk: { base: .66, forkHeight: 4.0, fork: .48, lean: [.08, -.08] },
        limbs: [
          { to: [.95, 1.45, -.70], start: .38, end: .21 },
          { to: [-.70, 1.40, -.85], start: .35, end: .20 },
          { to: [.18, 2.05, -.20], start: .39, end: .22 },
          { to: [1.10, .85, .55], start: .26, end: .13 },
        ],
        crowns: [
          { center: [1.25, 6.10, -1.05], radii: [1.38, 1.12, 1.28], tint: 0 },
          { center: [-.92, 5.90, -1.25], radii: [1.26, 1.02, 1.18], tint: 1 },
          { center: [.22, 6.90, -.45], radii: [1.40, 1.12, 1.30], tint: 2 },
          { center: [1.75, 5.20, .85], radii: [.98, .80, .92], tint: 1 },
        ],
        roots: { count: 5, reach: 1.35, start: .32, end: .08, height: .66 },
      },
      nest: {
        blobs: [
          { center: [-.38, 2.80, .24], radii: [.95, 1.03, .88] },
          { center: [-.06, 3.75, .02], radii: [.70, .60, .66] },
          { center: [-.22, 1.95, .33], radii: [.68, .55, .62] },
          { center: [.44, 2.70, .68], radii: [.62, .68, .57] },
          { center: [.55, 4.20, -.30], radii: [.48, .42, .46] },
        ],
        door: .22,
      },
      camera: { center: [-.25, -1.55, .38], radius: 10.4 },
    }),
    Object.freeze({
      name: "large", from: 61,
      tree: {
        trunk: { base: 1.05, forkHeight: 4.9, fork: .80, lean: [.10, -.10] },
        limbs: [
          { to: [1.70, 1.90, -1.20], start: .62, end: .32 },
          { to: [-1.30, 1.90, -1.40], start: .58, end: .30 },
          { to: [.30, 2.80, -.40], start: .64, end: .34 },
          { to: [2.00, 1.10, .60], start: .44, end: .20 },
          { to: [-1.50, 1.20, -.10], start: .38, end: .18 },
        ],
        crowns: [
          { center: [2.10, 7.30, -1.70], radii: [1.90, 1.45, 1.75], tint: 0 },
          { center: [-1.60, 7.10, -2.00], radii: [1.75, 1.35, 1.60], tint: 1 },
          { center: [.35, 8.50, -.70], radii: [1.95, 1.50, 1.80], tint: 2 },
          { center: [2.90, 6.20, .70], radii: [1.35, 1.05, 1.25], tint: 1 },
          { center: [-2.60, 6.50, -.50], radii: [1.25, 1.00, 1.15], tint: 0 },
          { center: [1.00, 8.00, -2.40], radii: [1.35, 1.05, 1.25], tint: 2 },
        ],
        roots: { count: 6, reach: 1.85, start: .52, end: .11, height: 1.10 },
      },
      nest: {
        blobs: [
          { center: [-.45, 3.05, .55], radii: [1.55, 1.45, 1.35] },
          { center: [.05, 4.45, .05], radii: [1.10, .85, 1.05] },
          { center: [-.15, 1.95, .70], radii: [.95, .70, .88] },
          { center: [1.05, 3.00, 1.05], radii: [1.05, 1.05, .95] },
          { center: [1.55, 5.00, -.55], radii: [.85, .68, .80] },
          { center: [.95, 2.60, -.80], radii: [.90, .95, .85] },
          { center: [-1.05, 5.00, -.55], radii: [.72, .60, .68] },
        ],
        door: .30,
      },
      camera: { center: [-.5, -.8, .38], radius: 11.4 },
    }),
  ]);
  const sky = 3.2;

  // The tier for a cell count: the last tier whose threshold is reached.
  function tierFor(count) {
    let found = tiers[0];
    for (const tier of tiers) if (count >= tier.from) found = tier;
    return found;
  }
  const named = (name) => tiers.find((tier) => tier.name === name);

  const bark = [.57, .41, .27];
  const leaves = [[.52, .69, .36], [.42, .61, .34], [.57, .72, .40]];
  const add = (a, b) => a.map((value, i) => value + b[i]);

  // The tree in the shape HiveLandscape draws and HiveFlight avoids: branches (tapered tubes), crowns (ovals), roots, the
  // grass clearance around the trunk and the radii of the worn patch under it. The trunk stands at (0, 0) of the meadow,
  // the old hive centre clearing (kept free of landscape flowers since GAME-038-A).
  function tree({ tree: spec }) {
    const { base, forkHeight, fork: forkRadius, lean } = spec.trunk;
    const foot = [0, ground - .02, 0];
    const fork = [lean[0], ground + forkHeight, lean[1]];
    const knee = [lean[0] * .4, ground + forkHeight * .45, lean[1] * .4];
    const branches = [
      { from: foot, to: knee, start: base, end: (base + forkRadius) / 2 + .02, sides: 10, tone: 1 },
      { from: knee, to: fork, start: (base + forkRadius) / 2 + .02, end: forkRadius, sides: 10, tone: 1 },
      ...spec.limbs.map(({ to, start, end }) => ({ from: fork, to: add(fork, to), start, end, sides: 8, tone: 1.05 })),
    ];
    const crowns = spec.crowns.map(({ center, radii, tint }, i) => ({
      center: [center[0], ground + center[1], center[2]], radii, tint: leaves[tint], sides: 9, turn: .3 + i * .7 }));
    const { count, reach, start, end, height } = spec.roots;
    const roots = Array.from({ length: count }, (_, i) => {
      const angle = .4 + i / count * tau;
      return { from: [0, ground + height, 0], to: [Math.cos(angle) * reach, ground + .025, Math.sin(angle) * reach], start, end };
    });
    return { branches, crowns, roots, clear: Math.max(.85, base + .25), patch: [1.44 * (base / .4) ** .5, .92 * (base / .4) ** .5] };
  }

  // The nest blobs in world coordinates; blob 0 carries the entrance.
  const blobs = ({ nest }) => nest.blobs.map(({ center, radii }) => ({ center: [center[0], ground + center[1], center[2]], radii }));

  // Lumps: every blob vertex is pushed out or in by at most `lumpy` of its radius (a stateless hash). Flight boxes use
  // radii x (1 + lumpy), so they always hold the drawn blob.
  const lumpy = .07;
  const sides = 12, bands = 8;
  const hash = (a, b, c) => {
    let h = Math.imul(a * 73856093 ^ b * 19349663 ^ c * 83492791, 2654435761) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 1274126177) >>> 0;
    return (h >>> 8) / 8388608 - 1;
  };

  // The visible entrance: a short wax collar on the -x side of blob 0, the bee's start and end point just outside it.
  function portal(tier) {
    const { center: [x, y, z], radii: [rx] } = blobs(tier)[0];
    const r = tier.nest.door;
    const mouth = x - rx * (1 + lumpy + .03);
    return { x: mouth, y, z, halfY: r, halfZ: r, point: [mouth - .015, y, z], outward: [-1, 0, 0], depth: .04, base: x - rx * .90 };
  }

  // Flight obstacles of the nest: each blob as four horizontal slabs, each the box around the blob's widest section in
  // that slab, grown by the lumps. They hold the drawn nest; the entrance point stays outside every one of them.
  function nestBoxes(tier) {
    const boxes = [];
    for (const { center: [x, y, z], radii } of blobs(tier)) {
      const [rx, ry, rz] = radii.map((r) => r * (1 + lumpy));
      for (let k = 0; k < 4; k++) {
        const y0 = -1 + k / 2, y1 = y0 + .5;
        const widest = y0 < 0 && y1 > 0 ? 1 : Math.sqrt(1 - Math.min(y0 * y0, y1 * y1));
        boxes.push([[x - rx * widest, y + ry * y0, z - rz * widest], [x + rx * widest, y + ry * y1, z + rz * widest]]);
      }
    }
    return boxes;
  }

  // Spheres [x, y, z, radius] around the blobs: what hides the river from the fish schedule (HiveLandscape.riverFocus).
  const cover = (tier) => blobs(tier).map(({ center, radii }) => [...center, Math.max(...radii) * (1 + lumpy)]);

  // ---- The nest mesh (one static buffer, one draw: TECH-002). Vertex layout of the shared program, slots 6-9 zero.
  const wax = [.93, .66, .27];
  const sun = (() => { const v = [-.45, .82, .38]; const n = Math.hypot(...v); return v.map((c) => c / n); })();
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => a.map((value, i) => value - b[i]);
  const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((c) => c / n); };
  const shade = (rgb, light) => rgb.map((c) => Math.min(1, c * light));

  function mesh(tier) {
    const data = [];
    const vertex = (p, color) => data.push(p[0], p[1], p[2], color[0], color[1], color[2], 0, 0, 0, 0);
    // Flat-shaded triangle: the colour is lit by a fixed sun (the shared program has no normals). outside: a point the
    // face looks away from, to orient the normal.
    function face(a, b, c, color, inside) {
      let n = unit(cross(sub(b, a), sub(c, a)));
      const mid = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
      if (inside && n.reduce((t, v, i) => t + v * (mid[i] - inside[i]), 0) < 0) n = n.map((v) => -v);
      const light = .70 + .42 * Math.max(0, n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]) + .06 * Math.max(0, n[1]);
      for (const p of [a, b, c]) vertex(p, shade(color, light));
    }

    blobs(tier).forEach(({ center, radii }, index) => {
      const [x, y, z] = center, [rx, ry, rz] = radii;
      const point = (i, j) => {
        const lat = (j / bands - .5) * Math.PI, a = i / sides * tau;
        // The poles and the entrance side of blob 0 keep their exact radius (the collar sits on it).
        const door = index === 0 && j > 2 && j < 6 && (i % sides === 6 || i % sides === 5 || i % sides === 7);
        const r = j === 0 || j === bands || door ? 1 : 1 + lumpy * hash(i % sides, j, index + 1);
        return [x + Math.cos(a) * Math.cos(lat) * rx * r, y + Math.sin(lat) * ry * r, z + Math.sin(a) * Math.cos(lat) * rz * r];
      };
      for (let i = 0; i < sides; i++) {
        for (let j = 0; j < bands; j++) {
          // Comb tiers: alternate bands a little lighter and darker, a slight per-face variation, a darker underside.
          const tier = j % 2 ? .92 : 1.03;
          const under = j < 2 ? .86 : 1;
          const color = shade(wax, tier * under * (1 + .045 * hash(i, j, 40 + index)));
          const a = point(i, j), b = point(i + 1, j), c = point(i + 1, j + 1), d = point(i, j + 1);
          if (j > 0) face(a, b, c, color, center);
          if (j < bands - 1) face(a, c, d, color, center);
        }
      }
    });

    // The entrance collar on blob 0: a short wax tube along -x, a lighter rim and a dark recessed opening.
    const { x: mouth, y, z, halfY: r, base } = portal(tier);
    const ring = (px, radius, i) => [px, y + radius * Math.sin(i / 10 * tau), z + radius * Math.cos(i / 10 * tau)];
    const axisPoint = [base, y, z];
    for (let i = 0; i < 10; i++) {
      face(ring(base, r * 1.28, i), ring(base, r * 1.28, i + 1), ring(mouth, r * 1.12, i + 1), shade(wax, 1.06), axisPoint);
      face(ring(base, r * 1.28, i), ring(mouth, r * 1.12, i + 1), ring(mouth, r * 1.12, i), shade(wax, 1.06), axisPoint);
      face(ring(mouth, r * 1.12, i), ring(mouth, r * 1.12, i + 1), ring(mouth, r * .78, i + 1), [.99, .80, .44], [mouth + 1, y, z]);
      face(ring(mouth, r * 1.12, i), ring(mouth, r * .78, i + 1), ring(mouth, r * .78, i), [.99, .80, .44], [mouth + 1, y, z]);
      const hole = [.21, .12, .06];
      for (const p of [[mouth + .035, y, z], ring(mouth + .035, r * .78, i), ring(mouth + .035, r * .78, i + 1)]) vertex(p, hole);
      for (const p of [ring(mouth, r * .78, i), ring(mouth + .035, r * .78, i), ring(mouth + .035, r * .78, i + 1)]) vertex(p, [.36, .22, .10]);
      for (const p of [ring(mouth, r * .78, i), ring(mouth + .035, r * .78, i + 1), ring(mouth, r * .78, i + 1)]) vertex(p, [.36, .22, .10]);
    }

    const out = new Float32Array(data);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < out.length; i += 10) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], out[i + k]);
      max[k] = Math.max(max[k], out[i + k]);
    }
    const middle = min.map((v, i) => (v + max[i]) / 2);
    return { data: out, center: middle, radius: Math.hypot(...max.map((v, i) => v - middle[i])) };
  }

  const habitat = Object.freeze({ tiers, tierFor, named, ground, sky, tree, blobs, portal, nestBoxes, cover, mesh, lumpy });
  if (typeof module === "object") module.exports = habitat;
  else globalThis.HiveHabitat = habitat;
})();
