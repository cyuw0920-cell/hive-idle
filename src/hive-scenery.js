(() => {
  "use strict";

  const { riverSection } = typeof module === "object" ? require("./hive-world.js") : HiveWorld;
  const tau = 2 * Math.PI;
  const treeSites = [
    [-16.0, 4.8, 1.08, -.18], [-11.8, 12.6, .92, .40], [11.7, 7.9, 1.04, -.33],
    [8.8, 15.4, .82, .27], [2.4, -19.2, .91, -.31], [11.1, -17.8, 1.21, .19],
    [-12.5, -19.8, 1.13, .31], [19.6, -4.1, .93, -.27],
  ];
  const flowerPatches = [
    [-8.6, .4, 1.65, 0], [-7.2, 4.9, 1.9, 1], [-1.5, 8.4, 1.58, 3],
    [1.3, 4.7, 1.24, 0], [5.1, 7.9, 1.83, 2], [6.8, -1.9, 1.35, 1],
    [9.9, -4.1, 1.7, 3], [3.1, -7.9, 1.6, 2], [-8.3, -6.9, 1.27, 3],
    [5.7, -16.1, 2.1, 1], [-12.7, 9.7, 1.55, 0],
  ];
  const petals = [[.98, .82, .59], [.86, .67, .87], [.96, .60, .66], [.83, .89, .71]];
  const butterflySites = [
    [-6.6, 4.5, [.98, .61, .31]], [2.3, 5.4, [.51, .78, .98]], [7.4, -1.7, [.83, .62, .91]],
  ];
  const shades = [[.45, .62, .34], [.53, .67, .35], [.38, .56, .36]];
  const bark = [.57, .41, .27];
  const stem = [.34, .55, .31];

  function treeBounds([x, z, size], ground) {
    const reach = 1.86 * size;
    return [[x - reach, ground, z - reach], [x + reach, ground + 4.4 * size, z + reach]];
  }

  function treesFor(world) {
    const bendX = world.bends.map(([x]) => x);
    const west = Math.min(...bendX) - 1.55, east = Math.max(...bendX) + 1.55;
    return treeSites.filter((site) => {
      const [x, z, size] = site;
      const [min, max] = treeBounds(site, world.ground);
      const { center, halfWidth } = riverSection(x);
      // Side trees stay beyond the detours the flight planner needs around large nests.
      if (z > -8 && z < 6 && (x < 0 ? max[0] > west : min[0] < east)) return false;
      return Math.abs(z - center) > halfWidth * 1.26 + .58 * size &&
        !world.obstacles.some(([a, b]) => a[0] <= max[0] && b[0] >= min[0] && a[2] <= max[2] && b[2] >= min[2]) &&
        world.flowers.every(({ bloom: [fx, , fz] }) => Math.hypot(x - fx, z - fz) > 2 + size) &&
        world.waterSites.every(([wx, , wz]) => Math.hypot(x - wx, z - wz) > 1.8 + size);
    });
  }

  // pick(layer, item, purpose) is the landscape's stateless draw (GAME-038-A): an excluded candidate never shifts another.
  function decorate(world, { triangle, quad, tube, oval, disk }, pick) {
    const { ground: y, trunk } = world;
    const trees = treesFor(world);
    const keptClear = (x, z, radius) => Math.hypot(x - trunk[0], z - trunk[1]) < 1.8 + radius ||
      Math.hypot(x, z) < 1.8 + radius ||
      world.flowers.some(({ bloom: [fx, , fz] }) => Math.hypot(x - fx, z - fz) < 1.14 + radius) ||
      world.waterSites.some(([wx, , wz]) => Math.hypot(x - wx, z - wz) < .92 + radius);

    for (const [i, [x, z, s, lean]] of trees.entries()) {
      const at = (dx, dy, dz) => [x + dx * s, y + dy * s, z + dz * s];
      const turn = i * 2.35;
      const main = shades[i % shades.length], light = main.map((part) => part * 1.12);
      const fork = at(lean * 1.5, 1.78, .10);
      const tip = at(lean * 1.9, 3.08, -.17);
      disk(x, y + .012, z, .75 * s, .56 * s, [.51, .64, .38], 8);
      tube(at(0, -.014, 0), fork, s * .22, s * .125, bark, 6);
      tube(fork, tip, s * .125, s * .047, bark, 6);
      const side = at(.73 * Math.cos(turn), 2.64, .76 * Math.sin(turn));
      tube(fork, side, s * .104, s * .045, bark, 5);
      oval(tip, [s * .99, s * (i % 3 === 0 ? 1.18 : .91), s * .89], light, 8, turn, 3);
      oval(side, [s * .80, s * .73, s * .77], main, 7, turn, 3);
      oval(at(-.58 * Math.cos(turn), 2.48, -.59 * Math.sin(turn)),
        [s * .79, s * .72, s * .67], main, 7, turn + .9, 3);
    }

    for (const [patch, [cx, cz, radius, color]] of flowerPatches.entries()) {
      disk(cx, y + .010, cz, radius * .64, radius * .40, [.58, .71, .43], 9);
      for (let i = 0; i < 14; i++) {
        const item = patch * 14 + i;
        const angle = pick("patches", item, 0) * tau, distance = Math.sqrt(pick("patches", item, 1)) * radius;
        const x = cx + Math.cos(angle) * distance, z = cz + Math.sin(angle) * distance * .69;
        const h = .13 + pick("patches", item, 2) * .16, r = .09 + pick("patches", item, 3) * .07;
        const { center, halfWidth } = riverSection(x);
        if (keptClear(x, z, r) || Math.abs(z - center) < halfWidth * 1.26 + r) continue;
        triangle([x - .021, y, z], [x + .021, y, z], [x, y + h, z], stem);
        for (let n = 0; n < 5; n++) {
          const a = angle + n * tau / 5;
          const dx = Math.cos(a) * r, dz = Math.sin(a) * r;
          triangle([x, y + h, z], [x + dx - dz * .48, y + h + .026, z + dz + dx * .48],
            [x + dx + dz * .48, y + h + .026, z + dz - dx * .48], petals[(color + Number(i % 5 === 0)) % petals.length]);
        }
        quad([x - .037, y + h + .012, z], [x, y + h + .023, z - .037],
          [x + .037, y + h + .012, z], [x, y + h + .023, z + .037], [.86, .69, .38]);
      }
    }

    for (let i = 0; i < 43; i++) {
      const x = -22 + i * 1.04 + pick("reeds", i, 0) * .72;
      const { center, halfWidth } = riverSection(x);
      const z = center + (i % 3 === 0 ? -1 : 1) * halfWidth * (1.23 + pick("reeds", i, 1) * .17);
      if (keptClear(x, z, .34)) continue;
      const h = .17 + pick("reeds", i, 2) * .19;
      const tint = i % 4 ? [.43, .57, .32] : [.69, .70, .40];
      for (let n = 0; n < 4; n++) {
        const k = (n - 1.5) * .17;
        triangle([x + k, y + .025, z - .032], [x + k * .75, y + .026, z + .042],
          [x + k * 1.64 + .08, y + h * (1 - Math.abs(k)), z + .05], tint);
      }
      if (i % 2 === 0) oval([x + .39, y + .036, z - .20], [.24, .052, .17], [.65, .67, .54], 5, i, 2);
    }

    for (const [x, z, s] of [[-10.2, 6.7, .68], [9.8, -.7, .53], [-12.4, -4.1, .84], [2.2, 11.2, .57]]) {
      if (!keptClear(x, z, s)) oval([x, y + s * .18, z], [s, s * .29, s * .63], [.64, .66, .53], 6, .4, 3);
    }
  }

  function butterflyPose(index, motion, cover, ground) {
    const [x, z] = butterflySites[index];
    const phase = motion * .59 + index * tau / butterflySites.length + .83;
    const flight = Math.min(1, (1 - cover) / .32);
    const lift = Math.max(0, Math.sin(phase)) * flight;
    return {
      x: x + Math.sin(phase * 1.72) * lift * 1.55,
      y: ground + .42 + lift * (1.50 + .22 * Math.sin(phase * 4)),
      z: z + Math.cos(phase * 1.44) * lift * .96,
      turn: index * 1.9 + .85 * Math.sin(phase * 1.07) * lift,
      flap: .82 + Math.sin(motion * 18 + index) * lift * .62,
    };
  }

  function butterflies() {
    const data = new Float32Array(butterflySites.length * 14 * 3 * 10);
    const body = [.32, .27, .23], border = [.38, .29, .27], spot = [.99, .92, .67];
    return (ground, motion, cover) => {
      let offset = 0;
      for (const [i, [, , color]] of butterflySites.entries()) {
        const { x, y, z, turn, flap } = butterflyPose(i, motion, cover, ground);
        const cos = Math.cos(turn), sin = Math.sin(turn);
        const point = (dx, dy, dz) => [x + dx * cos - dz * sin, y + dy, z + dx * sin + dz * cos];
        const triangle = (a, b, c, tint) => {
          for (const p of [a, b, c]) {
            data.set(p, offset);
            data.set(tint, offset + 3);
            offset += 10;
          }
        };
        for (const direction of [-1, 1]) {
          const at = (span, depth, rise = 0) => point(span * Math.cos(flap) * direction, span * Math.sin(flap) + rise, depth);
          const root = at(.025, .07), shoulder = at(.27, -.29), tip = at(.64, -.15);
          const outer = at(.58, .17), tail = at(.31, .29), inside = at(.34, -.015);
          triangle(root, shoulder, inside, color);
          triangle(shoulder, tip, inside, border);
          triangle(tip, outer, inside, color);
          triangle(outer, tail, inside, border);
          triangle(tail, root, inside, color.map((v) => v * .83));
          triangle(at(.36, -.095, .014), at(.49, -.038, .014), at(.39, .032, .014), spot);
        }
        triangle(point(-.045, .005, -.20), point(.045, .005, -.20), point(0, .024, .25), body);
        triangle(point(0, .075, -.27), point(-.055, .005, -.19), point(.055, .005, -.19), body);
      }
      return data;
    };
  }

  const scenery = Object.freeze({ decorate, treesFor, treeBounds, butterflyPose, butterflies,
    treeSites: Object.freeze(treeSites.map((site) => Object.freeze([...site]))) });
  if (typeof module === "object") module.exports = scenery;
  else globalThis.HiveScenery = scenery;
})();
