(() => {
  "use strict";

  const { riverSection } = typeof module === "object" ? require("./hive-world.js") : HiveWorld;
  const scenery = typeof module === "object" ? require("./hive-scenery.js") : HiveScenery;
  const blossom = [
    [.99, .67, .27], [.73, .62, .88], [.96, .55, .68],
    [.47, .71, .91], [.99, .72, .35], [.95, .59, .72],
  ];
  const bark = [.62, .41, .25];
  const leaf = [.39, .60, .32];
  const green = [.32, .53, .27];
  const tau = 2 * Math.PI;
  const shade = (color, weight) => color.map((part) => Math.min(1, part * weight));
  const length = (point) => Math.hypot(...point);
  const unit = (point) => point.map((v) => v / length(point));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  function shapes() {
    const data = [];
    function triangle(a, b, c, tint, water = 0) {
      for (const point of [a, b, c]) data.push(...point, ...tint, 0, water, 0, 0);
    }
    function quad(a, b, c, d, tint, water = 0) {
      triangle(a, b, c, tint, water);
      triangle(a, c, d, tint, water);
    }
    function tube(start, end, startRadius, endRadius, tint, sides = 8) {
      const axis = unit(end.map((value, i) => value - start[i]));
      const u = unit(cross(axis, Math.abs(axis[1]) > .9 ? [1, 0, 0] : [0, 1, 0]));
      const v = cross(axis, u);
      const ring = (center, radius, n) => {
        const angle = n / sides * tau;
        return center.map((value, i) => value + radius * (u[i] * Math.cos(angle) + v[i] * Math.sin(angle)));
      };
      for (let i = 0; i < sides; i++) {
        const a = ring(start, startRadius, i), b = ring(start, startRadius, i + 1);
        const c = ring(end, endRadius, i + 1), d = ring(end, endRadius, i);
        quad(a, b, c, d, shade(tint, .92 + .15 * Math.cos(i / sides * tau + .35)));
        triangle(end, d, c, shade(tint, 1.12));
      }
    }
    function oval(center, radii, tint, sides = 8, turn = 0, bands = 4) {
      const [x, y, z] = center;
      const [rx, ry, rz] = radii;
      const point = (index, latitude) => {
        const a = index / sides * tau;
        const dx = Math.cos(a) * Math.cos(latitude) * rx;
        const dz = Math.sin(a) * Math.cos(latitude) * rz;
        return [x + dx * Math.cos(turn) - dz * Math.sin(turn), y + ry * Math.sin(latitude),
          z + dx * Math.sin(turn) + dz * Math.cos(turn)];
      };
      for (let i = 0; i < sides; i++) {
        for (let j = 0; j < bands; j++) {
          const low = (j / bands - .5) * Math.PI;
          const high = ((j + 1) / bands - .5) * Math.PI;
          const tone = .80 + j * .36 / bands + .065 * Math.cos(i / sides * tau + .3);
          quad(point(i, low), point(i + 1, low), point(i + 1, high), point(i, high), shade(tint, tone));
        }
      }
    }
    function disk(x, y, z, rx, rz, tint, sides = 14) {
      const point = (i) => [x + rx * Math.cos(i / sides * tau), y, z + rz * Math.sin(i / sides * tau)];
      for (let i = 0; i < sides; i++) triangle([x, y, z], point(i), point(i + 1), tint);
    }
    return { triangle, quad, tube, oval, disk, finish: () => new Float32Array(data) };
  }

  function river(world, { quad, disk, oval }) {
    const wetBank = [.48, .60, .43];
    const sand = [.54, .65, .51];
    const shallows = [.35, .60, .60];
    const current = [.29, .52, .56];
    const bands = [-1.26, -1.10, -.96, -.71, -.24, .32, .75, .96, 1.10, 1.26];
    const colors = [wetBank, sand, shallows, current, [.33, .56, .59], current, shallows, sand, wetBank];
    const at = (x, t, lift) => {
      const { center, halfWidth } = riverSection(x);
      return [x, world.ground + lift, center + halfWidth * t];
    };
    for (let x = -110; x < 110; x += 1.6) {
      const next = Math.min(110, x + 1.6);
      for (let i = 0; i < colors.length; i++) {
        const a = bands[i], b = bands[i + 1];
        const flowing = i >= 2 && i <= 6 ? 1 : 0;
        const tint = shade(colors[i], 1 + .032 * Math.sin(x * .7 + i * 1.2));
        quad(at(x, a, .020), at(next, a, .020), at(next, b, .020), at(x, b, .020), tint, flowing);
      }
      // Thin current streaks follow the banks' bends.
      const t = .72 * Math.sin(x * .83);
      const stripe = .032 + .015 * Math.cos(x);
      const end = Math.min(next, x + .55 + .45 * (1 + Math.sin(x)));
      quad(at(x, t, .024), at(end, t - .018, .024), at(end, t + stripe, .024),
        at(x, t + stripe * .5, .024), [.45, .66, .67], 1);
    }
    for (const [x, , z] of world.waterSites) {
      disk(x, world.ground + .028, z, .58, .28, [.65, .70, .55], 9);
      oval([x, world.ground + .072, z], [.30, .061, .19], [.70, .73, .65], 7, .32);
      oval([x + .31, world.ground + .044, z + .16], [.16, .041, .11], [.56, .61, .55], 6);
    }
  }

  function terrain(world) {
    const { ground: y, trunk: [tx, tz], tree, flowers } = world;
    const terrainMesh = shapes();
    const { triangle, tube, oval, disk, finish } = terrainMesh;
    let seed = 8003;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const grass = [.61, .74, .43];
    // Continue the meadow far beyond the playing clearing. There is no visible raised island edge.
    const bands = [-110, -54, -30, -20, -12, -7, 0, 7, 12, 20, 30, 54, 110];
    for (let zi = 1; zi < bands.length; zi++) {
      for (let xi = 1; xi < bands.length; xi++) {
        const x0 = bands[xi - 1], x1 = bands[xi], z0 = bands[zi - 1], z1 = bands[zi];
        const middle = [(x0 + x1) / 2, y, (z0 + z1) / 2];
        const corners = [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
        const far = Math.min(.21, Math.hypot(middle[0], middle[2]) / 225);
        const tint = grass.map((value, index) => value + ([.79, .86, .64][index] - value) * far * 3);
        corners.forEach((p, i) => triangle(middle, p, corners[(i + 1) % 4], shade(tint, .96 + random() * .08)));
      }
    }
    river(world, terrainMesh);
    disk(tx + .25, y + .007, tz + .32, 1.44, .92, [.47, .60, .33]);
    disk(.05, y + .011, .14, 1.44, 1.12, [.51, .65, .35]);
    flowers.forEach(({ bloom: [x, , z] }) => disk(x, y + .008, z, .83, .52, [.53, .68, .36]));
    for (let i = 0; i < 245; i++) {
      const x = (random() - .5) * 32;
      const z = (random() - .5) * 28;
      const { center, halfWidth } = riverSection(x);
      if (Math.abs(z - center) < halfWidth * 1.12 || Math.hypot(x - tx, z - tz) < .85) continue;
      const tip = .12 + random() * .22;
      const tint = i % 4 === 0 ? [.79, .81, .45] : shade(green, 1.03 + random() * .35);
      triangle([x - .058, y + .013, z], [x + .06, y + .013, z], [x + .17, y + tip, z - .05], tint);
      triangle([x, y + .015, z - .06], [x, y + .015, z + .06], [x - .09, y + tip * .78, z + .15], tint);
      if (i % 8 === 0) oval([x + .19, y + .025, z - .15], [.14, .078, .11], [.75, .71, .53], 5);
    }

    for (const { from, to, start, end, sides, tone } of tree.branches) {
      tube(from, to, start, end, shade(bark, tone), sides);
    }
    for (const [dx, dz] of [[.78, .25], [-.61, .73], [-.42, -.84], [.30, -.92]]) {
      tube([tx, y + .41, tz], [tx + dx, y + .025, tz + dz], .25, .065, shade(bark, .94), 6);
    }
    for (const { center, radii, tint, sides, turn } of tree.crowns) {
      oval(center, radii, tint, sides, turn);
    }
    scenery.decorate(world, terrainMesh);

    return finish();
  }

  function flowers(world, stateFlowers, capacity) {
    const { tube, oval, finish } = shapes();
    world.flowers.forEach(({ id, bloom: [x, y, z] }) => {
      const amount = stateFlowers[id].nectar;
      const remaining = amount / capacity;
      const petal = shade(blossom[id % blossom.length], .79 + .21 * remaining);
      const stem = [x - .13, world.ground, z + .08];
      const node = [x + .06, y - .38, z + .04];
      tube(stem, node, .074, .051, green, 6);
      tube(node, [x, y, z], .051, .045, green, 6);
      oval([x - .19, y - .51, z + .12], [.30, .083, .14], leaf, 6, -.34);
      oval([x + .26, y - .35, z -.04], [.30, .074, .15], shade(leaf, 1.08), 6, -.47);
      for (let i = 0; i < 6; i++) {
        const angle = i / 6 * tau + id * .4;
        oval([x + Math.cos(angle) * .35, y, z + Math.sin(angle) * .35], [.35, .145, .212], petal, 7, angle);
      }
      oval([x, y + .057, z], [.26, .15, .26], shade([1, .77, .30], .67 + .33 * remaining));
      for (let i = 0; i < 3; i++) {
        const full = remaining > i / 3;
        const tint = full ? [1, .90, .46] : [.48, .59, .40];
        oval([x + (i - 1) * .23, world.ground + .115, z + .63], [.095, .12, .095], tint, 5);
      }
    });
    return finish();
  }

  function clouds(world, overcast) {
    const { oval, finish } = shapes();
    // Leave the central clearing visible in the default high camera angle.
    const clusters = overcast
      ? [[-9, -6, 3.1], [-11, 4, 2.6], [6, 8, 3.3], [10, 2, 3.7], [-2, -12, 3.0]]
      : [[-13, 6, 2.7], [9, -8, 2.8], [1, 13, 2.3]];
    const tint = overcast ? [.73, .78, .86] : [.88, .92, .95];
    for (const [x, z, size] of clusters) {
      const y = world.sky + 3.7 + .9 * Math.cos(x);
      oval([x, y, z], [size, .62, 1.39], tint, 12, .2);
      oval([x - size * .39, y + .49, z + .23], [size * .56, .94, 1.17], tint, 12, .2);
      oval([x + size * .24, y + .78, z - .22], [size * .51, 1.13, 1.11], tint, 12, -.3);
    }
    return finish();
  }

  function rain(world) {
    const dropCount = 600;
    const data = new Float32Array(dropCount * 20);
    const shelter = scenery.treesFor(world).map((site) => scenery.treeBounds(site, world.ground));
    const roofs = [...world.obstacles, ...shelter];
    let seed = 64591;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < dropCount; i++) {
      const span = i % 3 === 0 ? 12 : 27;
      const x = (random() - .5) * span, z = (random() - .5) * span * .86;
      let floor = world.ground + .08;
      for (const [min, max] of roofs) {
        if (x >= min[0] - .16 && x <= max[0] + .16 && z >= min[2] - .16 && z <= max[2] + .16) {
          floor = Math.max(floor, max[1] + .10);
        }
      }
      const timeShift = random();
      const tint = [.72, .82, .96];
      data.set([x, floor, z, ...tint, 0, 0, 0, timeShift,
        x - .10, floor, z + .05, ...tint, -.85, 0, 0, timeShift], i * 20);
    }
    return { data, ceiling: world.sky + 4.4 };
  }

  const landscape = Object.freeze({ terrain, flowers, clouds, rain });
  if (typeof module === "object") module.exports = landscape;
  else globalThis.HiveLandscape = landscape;
})();
