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

  // GAME-038-A: stateless draws. Every landscape property is hash(landscape seed, layer, item, purpose), never a shared
  // sequence, so removing one item cannot move or recolour another. Same mixer as Colony's lifeDraw.
  const layerSalt = (name) => [...name].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0;
  function draw(seed, layer, item, purpose) {
    let value = (seed ^ layerSalt(layer) ^ Math.imul(item + 1, 0x9e3779b9) ^ Math.imul(purpose + 1, 0x85ebca6b)) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
  }
  // The landscape seed comes from the saved hive seed plus a fixed salt: no new save field.
  const landscapeSeed = (hiveSeed) => draw(hiveSeed >>> 0, "landscape", 0, 0) * 0x100000000 >>> 0;

  // Ground disc: the meadow tiles end at ±90 and a ring reaches R 130. From R 112 outwards the ground fades into the fog
  // colour (vertex "fade" read by the shader), so no clear-colour edge can show at any zoom or pitch.
  const plateInner = 90, rimStart = 112, plateRadius = 130;
  // Far mountains: every vertex stays within R 112 (inside the far plane at any camera), bases sink below the ground.
  const mountainReach = 112, mountainSink = 3;
  const mountainTints = [[.63, .69, .76], [.69, .71, .81], [.60, .71, .67], [.74, .71, .80], [.66, .74, .72]];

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
    // Per-vertex fog fade (0 = normal, 1 = fog colour); only the terrain draw reads it.
    function faded(points, fades, tints) {
      points.forEach((point, i) => data.push(...point, ...tints[i], 0, 0, fades[i], 0));
    }
    // A mountain face: slot 6 carries the peak's direction, slot 8 the negated camera reach at which the renderer sinks it.
    function peak(points, tint, angle, reach) {
      points.forEach((point) => data.push(...point, ...tint, angle, 0, -reach, 0));
    }
    return { triangle, quad, tube, oval, disk, faded, peak, finish: () => new Float32Array(data) };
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

  // Ring from the square meadow (±90) to the disc edge. Inner vertices are exactly the band corners on the square, so
  // the ring shares edges with the tiles (no T-junction cracks).
  function groundRing(y, { faded }, bands) {
    const grass = [.61, .74, .43], far = [.79, .86, .64];
    const tint = grass.map((value, i) => value + (far[i] - value) * .63);
    const edge = [];
    for (const t of bands.slice(0, -1)) edge.push([t, -plateInner]);
    for (const t of bands.slice(0, -1)) edge.push([plateInner, t]);
    for (const t of bands.slice(0, -1)) edge.push([-t, plateInner]);
    for (const t of bands.slice(0, -1)) edge.push([-plateInner, -t]);
    const rings = [[rimStart, 0], [121, .62], [plateRadius, 1]];
    const at = ([x, z], radius) => { const r = Math.hypot(x, z); return [x / r * radius, y, z / r * radius]; };
    edge.forEach((a, i) => {
      const b = edge[(i + 1) % edge.length];
      const look = (k) => shade(tint, .97 + draw(0, "groundRing", i, k) * .06);
      faded([[a[0], y, a[1]], [b[0], y, b[1]], at(b, rimStart)], [0, 0, 0], [look(0), look(0), look(0)]);
      faded([[a[0], y, a[1]], at(b, rimStart), at(a, rimStart)], [0, 0, 0], [look(0), look(0), look(0)]);
      for (let k = 1; k < rings.length; k++) {
        const [r0, f0] = rings[k - 1], [r1, f1] = rings[k];
        faded([at(a, r0), at(b, r0), at(b, r1)], [f0, f0, f1], [tint, tint, tint]);
        faded([at(a, r0), at(b, r1), at(a, r1)], [f0, f1, f1], [tint, tint, tint]);
      }
    });
  }

  // Low-poly mountains in two staggered rows: smaller hills in front, big peaks behind, some sharp and some rounded.
  // Two big peaks sit where the river meets the ring so the water runs out under a mountain foot. Sizes are chosen so every
  // summit stays inside the far plane at any camera (tests/environment.test.cjs).
  function mountains(y, { peak }, seed) {
    const sun = unit([-.45, .78, .42]);
    const river = [Math.atan2(-11.8, 103), Math.atan2(-11.8, -103)];
    const nearRiver = (angle) => river.some((r) => Math.abs(Math.atan2(Math.sin(angle - r), Math.cos(angle - r))) < .13);
    const peaks = [];
    const back = 18, front = 24;
    for (let k = 0; k < back; k++) {
      const angle = (k + .7 * draw(seed, "mountains", k, 0)) / back * tau;
      const size = draw(seed, "mountains", k, 1) ** 1.4;
      peaks.push({ angle, centre: 88 + 7 * draw(seed, "mountains", k, 2), base: 16 + 12 * size, height: 19 + 26 * size });
    }
    for (let k = 0; k < front; k++) {
      const i = back + k, angle = (k + .5 + .8 * (draw(seed, "mountains", i, 0) - .5)) / front * tau;
      if (nearRiver(angle)) continue;
      const size = draw(seed, "mountains", i, 1);
      peaks.push({ angle, centre: 78 + 9 * draw(seed, "mountains", i, 2), base: 8 + 7 * size, height: 7 + 13 * size });
    }
    river.forEach((angle) => peaks.push({ angle, centre: 99, base: 13, height: 30 }));
    // Nearer (front-row) peaks first: from inside the ring they usually hide the back row, so the depth test rejects
    // most hidden back-row pixels before shading (less overdraw on software renderers).
    peaks.map((peak, k) => ({ ...peak, k })).sort((a, b) => a.centre - b.centre).forEach(({ angle, centre, base, height, k }) => {
      const cx = Math.cos(angle) * centre, cz = Math.sin(angle) * centre;
      const sides = 7, turn = draw(seed, "mountains", k, 4) * tau;
      const rounded = draw(seed, "mountains", k, 10) < .45;
      const tint = mountainTints[Math.floor(draw(seed, "mountains", k, 5) * mountainTints.length)];
      const clampReach = (x, z) => { const r = Math.hypot(x, z); return r > mountainReach ? [x / r * mountainReach, z / r * mountainReach] : [x, z]; };
      const wobble = (i, purpose, amount) => 1 - amount + 2 * amount * draw(seed, "mountains", k * 32 + i, purpose);
      // [radius fraction, height fraction] of each ring; a rounded top adds a wide shoulder close under a low crown.
      const profile = rounded ? [[1, null], [.66, .40], [.46, .70], [.26, .90]] : [[1, null], [.55, .42], [.22, .78]];
      const rings = profile.map(([radius, h], level) => Array.from({ length: sides }, (_, i) => {
        const a = turn + (i + .25 * (draw(seed, "mountains", k * 32 + i, 20 + level) - .5)) / sides * tau;
        const r = base * radius * wobble(i, 6 + level, .16);
        const [x, z] = clampReach(cx + Math.cos(a) * r, cz + Math.sin(a) * r);
        return [x, h === null ? y - mountainSink : y + height * h * wobble(i, 12 + level, .06), z];
      }));
      const lean = base * (rounded ? .06 : .14);
      const top = clampReach(cx + (draw(seed, "mountains", k, 7) - .5) * lean, cz + (draw(seed, "mountains", k, 8) - .5) * lean);
      const apex = [top[0], y + height, top[1]];
      const face = (a, b, c) => {
        const normal = unit(cross(b.map((v, i) => v - a[i]), c.map((v, i) => v - a[i])));
        const lightness = .80 + .26 * Math.abs(normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
        const t = shade(tint, lightness);
        peak([a, b, c], t, angle, centre - base - 4);
      };
      for (let level = 1; level < rings.length; level++) {
        const low = rings[level - 1], high = rings[level];
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides;
          face(low[i], low[j], high[j]);
          face(low[i], high[j], high[i]);
        }
      }
      const crown = rings[rings.length - 1];
      for (let i = 0; i < sides; i++) face(crown[i], crown[(i + 1) % sides], apex);
    });
  }

  function terrain(world, worldSeed = landscapeSeed(0)) {
    const { ground: y, trunk: [tx, tz], tree, flowers } = world;
    const terrainMesh = shapes();
    const { triangle, tube, oval, disk, finish } = terrainMesh;
    let seed = 8003;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const grass = [.61, .74, .43];
    // Continue the meadow far beyond the playing clearing. There is no visible raised island edge.
    const bands = [-plateInner, -54, -30, -20, -12, -7, 0, 7, 12, 20, 30, 54, plateInner];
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
    groundRing(y, terrainMesh, bands);
    mountains(y, terrainMesh, worldSeed);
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

  const landscape = Object.freeze({ terrain, flowers, clouds, rain, landscapeSeed, draw,
    limits: Object.freeze({ plateInner, rimStart, plateRadius, mountainReach, mountainSink }) });
  if (typeof module === "object") module.exports = landscape;
  else globalThis.HiveLandscape = landscape;
})();
