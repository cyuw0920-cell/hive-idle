(() => {
  "use strict";

  const blend = (a, b, t) => a.map((value, axis) => value + (b[axis] - value) * t);
  const add = (a, b, scale = 1) => a.map((value, axis) => value + b[axis] * scale);
  const horizontal = (a, b) => {
    const [dx, , dz] = add(b, a, -1);
    const length = Math.hypot(dx, dz);
    return length > .001 ? [dx / length, 0, dz / length] : [1, 0, 0];
  };

  function point([a, b, c, d], t) {
    const v = 1 - t;
    return a.map((start, axis) => v ** 3 * start + 3 * v * v * t * b[axis]
      + 3 * v * t * t * c[axis] + t ** 3 * d[axis]);
  }

  function box(center, radii) {
    return [add(center, radii, -1), add(center, radii)];
  }

  function obstacles(cells, tree, portalIndex, portal) {
    const result = [];
    cells.forEach((center, index) => {
      const [min, max] = box(center, [.91, .54, 1.04]);
      if (index !== portalIndex) {
        result.push([min, max]);
        return;
      }
      // Keep only the short recessed corridor clear; the wax around and behind the mouth is solid.
      const back = portal.x + portal.depth - .012;
      const y = portal.halfY - .028, z = portal.halfZ - .034;
      result.push([[back, min[1], min[2]], max],
        [min, [back, -y, max[2]]],
        [[min[0], y, min[2]], [back, max[1], max[2]]],
        [[min[0], -y, min[2]], [back, y, -z]],
        [[min[0], -y, z], [back, y, max[2]]]);
    });
    return result.concat(treeBoxes(tree));
  }

  // GAME-038-C: the obstacles of a habitat tier: its nest boxes (HiveHabitat.nestBoxes), then the tree. The roots are
  // obstacles too (a large tree's roots rise well above the meadow).
  function solids(nest, tree) {
    return nest.concat(treeBoxes(tree), treeBoxes({ crowns: [], branches: tree.roots ?? [] }));
  }

  function treeBoxes(tree) {
    const result = [];
    for (const { center, radii, turn } of tree.crowns) {
      const c = Math.cos(turn), s = Math.sin(turn);
      const spread = [Math.hypot(radii[0] * c, radii[2] * s), radii[1], Math.hypot(radii[0] * s, radii[2] * c)];
      result.push(box(center, spread.map((radius) => radius + .035)));
    }
    for (const { from, to, start, end } of tree.branches) {
      // Smaller boxes follow the changing cross section of a tapered branch.
      const axis = to.map((value, i) => value - from[i]);
      const length = Math.hypot(...axis);
      const across = axis.map((component) => Math.sqrt(Math.max(0, 1 - (component / length) ** 2)));
      const sections = Math.max(1, Math.ceil(length / .52));
      for (let i = 0; i < sections; i++) {
        const a = blend(from, to, i / sections);
        const b = blend(from, to, (i + 1) / sections);
        const radius = Math.max(start + (end - start) * i / sections, start + (end - start) * (i + 1) / sections);
        const min = a.map((value, j) => Math.min(value, b[j]) - radius * across[j] - .045);
        const max = a.map((value, j) => Math.max(value, b[j]) + radius * across[j] + .045);
        result.push([min, max]);
      }
    }
    return result;
  }

  function clearBox(curve, [min, max], depth = 0) {
    for (let axis = 0; axis < 3; axis++) {
      if (curve.every((p) => p[axis] < min[axis]) || curve.every((p) => p[axis] > max[axis])) return true;
    }
    if (depth >= 8) return false;
    const [a, b, c, d] = curve;
    const ab = blend(a, b, .5), bc = blend(b, c, .5), cd = blend(c, d, .5);
    const abc = blend(ab, bc, .5), bcd = blend(bc, cd, .5);
    const middle = blend(abc, bcd, .5);
    return clearBox([a, ab, abc, middle], [min, max], depth + 1) &&
      clearBox([middle, bcd, cd, d], [min, max], depth + 1);
  }

  function clear(curves, scene) {
    return curves.every((curve) => curve.every((p) => p[1] > scene.ground + .15) &&
      scene.obstacles.every((bounds) => clearBox(curve, bounds)));
  }

  function planOffset(scene, bloom, offset, returning) {
    const from = scene.entrance;
    const forward = horizontal(from, bloom);
    const span = Math.hypot(bloom[0] - from[0], bloom[2] - from[2]);
    const landing = (origin, height) => {
      const heading = horizontal(bloom, origin);
      const lead = Math.min(3.35, Math.max(.90, Math.hypot(origin[0] - bloom[0], origin[2] - bloom[2]) * .44));
      return add(add(bloom, heading, lead), [-heading[2] * offset, height, heading[0] * offset]);
    };
    const leave = (rise, stretch) => add(from, [-stretch, Math.min(rise, stretch * 1.38), forward[2] * .65 + offset]);

    for (const rise of [.48, 1.35, 2.65, 4.4, 6.4, 9, 14]) {
      const cubic = [from, leave(rise + (returning ? .15 : 0), 1.45 + rise * .19),
        landing(from, .78 + Math.min(2.65, span * .105 + rise * .22)), bloom];
      if (clear([cubic], scene)) return [cubic];
    }

    // A separate rounded bend gives rear targets a route around the nest or canopy.
    // Matching control handles give the two segments the same tangent at the join.
    const tested = [Math.max(from[1] + .7, bloom[1] + 1), scene.sky + .1, scene.sky + 1.6, scene.sky + 4.2];
    const approaches = [[2.45, 0], [-2.45, 0], [0, 2.45], [0, -2.45]]
      .map(([x, z]) => [x + bloom[0], z + bloom[2]]);
    for (const height of [...tested, bloom[1] + 1.05, bloom[1] + 2.1]) {
      for (const [x, z] of [...scene.bends, ...approaches]) {
        const bend = [x + offset, height + (returning ? .17 : 0), z];
        const length = Math.min(1.48, Math.hypot(...add(bend, from, -1)) * .22, Math.hypot(...add(bloom, bend, -1)) * .22);
        const direction = horizontal(bend, bloom);
        const handle = [direction[0] * length, -length * .22, direction[2] * length];
        const curves = [
          [from, leave(Math.max(.44, (height - from[1]) * .64), 1.26), add(bend, handle, -1), bend],
          [bend, add(bend, handle), landing(bend, .91 + Math.min(2.8, (height - bloom[1]) * .22)), bloom],
        ];
        if (clear(curves, scene)) return curves;
      }
    }
    return null;
  }

  function plan(scene, bloom, lane, returning) {
    const preferred = (lane - 3) * .19 + (returning ? .20 : -.12);
    // A dense shell can leave less room alongside the door. Prefer the worker's own lane.
    for (const offset of [preferred, preferred * .45, 0, -.30, .30, -.62, .62]) {
      const route = planOffset(scene, bloom, offset, returning);
      if (route) return route;
    }
    return null;
  }

  function at(curves, t) {
    const scaled = t * curves.length;
    const index = Math.min(curves.length - 1, Math.floor(scaled));
    return point(curves[index], scaled - index);
  }

  const flight = Object.freeze({ obstacles, solids, plan, at });
  if (typeof module === "object") module.exports = flight;
  else globalThis.HiveFlight = flight;
})();
