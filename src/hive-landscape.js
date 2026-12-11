(() => {
  "use strict";

  const { riverSection, sites: planeSites } = typeof module === "object" ? require("./hive-world.js") : HiveWorld;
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
  const salts = new Map();
  function draw(seed, layer, item, purpose) {
    let salt = salts.get(layer);
    if (salt === undefined) salts.set(layer, salt = layerSalt(layer));
    let value = (seed ^ salt ^ Math.imul(item + 1, 0x9e3779b9) ^ Math.imul(purpose + 1, 0x85ebca6b)) >>> 0;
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
  const meadowBands = [-plateInner, -54, -30, -20, -12, -7, 0, 7, 12, 20, 30, 54, plateInner];
  const sites = planeSites();

  // GAME-038-A layer contract. The base layers depend on the landscape seed only and are built at ground height 0; the
  // view caches one copy per save and the renderer lifts it to the current ground with a uniform, so hive expansion never
  // rebuilds them. The near layer (support tree, trunk patch, grass, side trees, patches, reeds, stones) depends on the
  // hive and is rebuilt on every expansion. Bump a layer's version whenever its output changes on purpose, and refresh
  // its golden snapshot in tests/fixtures/landscape-golden.json; a new layer must leave every other snapshot untouched.
  const layerVersions = Object.freeze({ meadow: 5, rim: 2, mountains: 1, river: 1, clearings: 1, blooms: 6, stars0: 3, stars1: 3, riverbank: 1, stones: 1, logs: 1, groves: 1, near: 2 });
  // Closed solids (landscape trees, far mountains) come last: the renderer draws them with back-face culling, so their
  // hidden back halves are not rasterized, and a camera that drifts into a trunk or crown sees through it instead of a
  // wall. Moving them after the flat layers changes no pixel (nothing is coplanar). Every face must be wound outward.
  const baseOrder = Object.freeze(["meadow", "rim", "river", "clearings", "blooms", "stars0", "stars1", "riverbank", "stones", "logs", "groves", "mountains"]);
  const closedSolids = Object.freeze(["stones", "logs", "groves", "mountains"]);

  // Landscape flower meadow (GAME-038-A 1.5): pure scenery, never part of the simulation. Low-saturation colours, all
  // smaller and lower than the functional flowers. Kept clear (static, so the layer stays seed-only): every functional
  // flower within bloomClear, the water sites, the river, the hive centre, the whole range the trunk and its roots can
  // take as the hive grows, and the foot of every fixed tree site.
  const bloomClear = 1.6;
  // HSV saturation of every landscape flower colour stays below the palest functional petal (lilac, 0.30).
  const bloomPalette = [[.95, .94, .89], [.96, .91, .71], [.94, .75, .80], [.81, .73, .90], [.70, .74, .93], [.96, .83, .71]];
  const bloomCentre = [.94, .88, .69];
  // GAME-038-A 2B round 4 (Owner decision 2026-12-12): the landscape flowers no longer have to be paler than the
  // functional flowers. The meadow uses this stronger pastel palette (low-poly pastel, never neon: HSV saturation at most
  // .6); the functional flowers stay recognisable by their clear discs, checked by the Owner on screenshots.
  const meadowPalette = [[.78, .66, .95], [.97, .66, .80], [.98, .89, .55], [.62, .73, .97], [.98, .96, .86], [.98, .77, .62], [.70, .58, .92]];
  const trunkZone = { x0: -11, x1: -2.5, z0: -5.2, z1: -.4 };

  // split: ovals (closed, wound outward) go to a second segment after everything else, drawn with back-face culling.
  function shapes(split = false) {
    const solids = split ? shapes() : null;
    // Vertices go straight into a growing Float32Array (same values as a plain array converted at the end, without the
    // spread pushes: the near layer is rebuilt on every expansion, GAME-038-A budget <= 2 ms).
    let data = new Float32Array(4096 * 10), size = 0;
    function vertex(point, tint, slot6, slot7, slot8) {
      if (size + 10 > data.length) {
        const grown = new Float32Array(data.length * 2);
        grown.set(data);
        data = grown;
      }
      data[size] = point[0]; data[size + 1] = point[1]; data[size + 2] = point[2];
      data[size + 3] = tint[0]; data[size + 4] = tint[1]; data[size + 5] = tint[2];
      data[size + 6] = slot6; data[size + 7] = slot7; data[size + 8] = slot8; data[size + 9] = 0;
      size += 10;
    }
    function triangle(a, b, c, tint, water = 0) {
      vertex(a, tint, 0, water, 0);
      vertex(b, tint, 0, water, 0);
      vertex(c, tint, 0, water, 0);
    }
    function quad(a, b, c, d, tint, water = 0) {
      triangle(a, b, c, tint, water);
      triangle(a, c, d, tint, water);
    }
    // outward: wind every face outward (front faces seen from outside), for the culled closed solids of the base.
    function tube(start, end, startRadius, endRadius, tint, sides = 8, outward = false, startCap = false) {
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
        if (outward) {
          quad(a, d, c, b, shade(tint, .92 + .15 * Math.cos(i / sides * tau + .35)));
          triangle(end, c, d, shade(tint, 1.12));
          if (startCap) triangle(start, a, b, shade(tint, 1.12));
        } else {
          quad(a, b, c, d, shade(tint, .92 + .15 * Math.cos(i / sides * tau + .35)));
          triangle(end, d, c, shade(tint, 1.12));
        }
      }
    }
    function oval(center, radii, tint, sides = 8, turn = 0, bands = 4) {
      if (solids) return solids.oval(center, radii, tint, sides, turn, bands);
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
    // A low dome (stone): open bottom, which always sits in the ground or the water; wound outward. low/high: lower ring
    // and cap colours (a mossy top).
    // closed: add a flat underside (a mushroom cap seen from a low camera).
    function dome(center, radii, low, high, sides = 5, turn = 0, closed = false) {
      const [x, y, z] = center, [rx, ry, rz] = radii;
      const point = (i, latitude) => {
        const a = i / sides * tau;
        const dx = Math.cos(a) * Math.cos(latitude) * rx, dz = Math.sin(a) * Math.cos(latitude) * rz;
        return [x + dx * Math.cos(turn) - dz * Math.sin(turn), y + ry * Math.sin(latitude), z + dx * Math.sin(turn) + dz * Math.cos(turn)];
      };
      for (let i = 0; i < sides; i++) {
        quad(point(i, 0), point(i + 1, 0), point(i + 1, .8), point(i, .8), shade(low, .86 + .1 * Math.cos(i / sides * tau + .3)));
        triangle(point(i, .8), point(i + 1, .8), [x, y + ry, z], high);
        if (closed) triangle(point(i + 1, 0), point(i, 0), center, shade(low, .78));
      }
    }
    // A closed upright cone (base cap included), wound outward.
    function cone(base, radius, apex, tint, sides = 6, turn = 0) {
      const ring = (i) => [base[0] + radius * Math.cos(turn + i / sides * tau), base[1], base[2] + radius * Math.sin(turn + i / sides * tau)];
      for (let i = 0; i < sides; i++) {
        triangle(ring(i), ring(i + 1), apex, shade(tint, .86 + .2 * Math.cos(turn + i / sides * tau + .35)));
        triangle(ring(i + 1), ring(i), base, shade(tint, .72));
      }
    }
    function disk(x, y, z, rx, rz, tint, sides = 14) {
      const point = (i) => [x + rx * Math.cos(i / sides * tau), y, z + rz * Math.sin(i / sides * tau)];
      for (let i = 0; i < sides; i++) triangle([x, y, z], point(i), point(i + 1), tint);
    }
    // Per-vertex fog fade (0 = normal, 1 = fog colour); only the terrain draw reads it.
    function faded(points, fades, tints, marks) {
      points.forEach((point, i) => vertex(point, tints[i], 0, marks ? marks[i] : 0, fades[i]));
    }
    // A mountain face: slot 6 carries the peak's direction, slot 8 the negated camera reach at which the renderer sinks it.
    function peak(points, tint, angle, reach) {
      points.forEach((point) => vertex(point, tint, angle, 0, -reach));
    }
    const finish = () => (solids ? concat([data.subarray(0, size), solids.finish()]) : data.slice(0, size));
    // The mesh and the first vertex of its culled solids segment.
    const parts = () => ({ solidFrom: size / 10, data: finish() });
    return { triangle, quad, tube, oval, cone, dome, disk, faded, peak, finish, parts };
  }

  function river(y, { quad, disk, oval }) {
    const wetBank = [.48, .60, .43];
    const sand = [.54, .65, .51];
    const shallows = [.35, .60, .60];
    const current = [.29, .52, .56];
    const bands = [-1.26, -1.10, -.96, -.71, -.24, .32, .75, .96, 1.10, 1.26];
    const colors = [wetBank, sand, shallows, current, [.33, .56, .59], current, shallows, sand, wetBank];
    const at = (x, t, lift) => {
      const { center, halfWidth } = riverSection(x);
      return [x, y + lift, center + halfWidth * t];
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
    for (const [x, z] of sites.water) {
      disk(x, y + .028, z, .58, .28, [.65, .70, .55], 9);
      oval([x, y + .072, z], [.30, .061, .19], [.70, .73, .65], 7, .32);
      oval([x + .31, y + .044, z + .16], [.16, .041, .11], [.56, .61, .55], 6);
    }
  }

  // Ring from the square meadow (±90) to the disc edge. Inner vertices are exactly the band corners on the square, so
  // the ring shares edges with the tiles (no T-junction cracks).
  function groundRing(y, { faded }, seed) {
    const bands = fieldLines; // the ground grid's own boundary points: no T-junction where the two meet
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
      const look = (k) => shade(tint, .97 + draw(seed, "rim", i, k) * .06);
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

  // Meadow tiles inside ±90; each tile corner's shade is its own stateless draw.
  // GAME-038-A 2B: the ground itself carries the far flower fields. A coarse grid (about 5 units near the hive, 12 far
  // out) with one colour per vertex: grass with distance haze and a little jitter, single-hue flower patches (see
  // groundClaim) that grow from nothing near the hive to full strength by R 32 and run out to the mountains, and the
  // colour of each flower drift under its heads. No overlay, so no extra fill. Functional flowers and water sites keep
  // plain grass around them.
  const fieldLines = (() => {
    const lines = [meadowBands[0]];
    for (let i = 1; i < meadowBands.length; i++) {
      const a = meadowBands[i - 1], b = meadowBands[i];
      const n = Math.max(1, Math.round((b - a) / (Math.max(Math.abs(a), Math.abs(b)) > 30 ? 12 : 5)));
      for (let k = 1; k <= n; k++) lines.push(k === n ? b : a + (b - a) * k / n);
    }
    return Object.freeze(lines);
  })();
  const smooth = (t) => t * t * (3 - 2 * t);
  const clamp01 = (t) => Math.min(1, Math.max(0, t));
  // GAME-038-A 2B round 3: far fields read as flower patches, not coloured haze. Each patch is one hue only and varies
  // in lightness, never in hue; patches of different hues never share a ground triangle (a grass gap always separates
  // them), so vertex colours cannot smear one hue into another. Patches sit around jittered points of a coarse lattice
  // (one patch per lattice cell, a ragged edge from a small noise); the fog softens their edges.
  const patchCell = 30;
  const valueNoise = (seed, layerName, lattice, x, z) => {
    const gx = Math.floor(x / lattice), gz = Math.floor(z / lattice), u = smooth(x / lattice - gx), v = smooth(z / lattice - gz);
    const node = (ix, iz) => draw(seed, layerName, (ix + 60) * 131 + iz + 60, 0);
    return (node(gx, gz) * (1 - u) + node(gx + 1, gz) * u) * (1 - v) + (node(gx, gz + 1) * (1 - u) + node(gx + 1, gz + 1) * u) * v;
  };
  const patchHues = (seed) => {
    const order = meadowPalette.map((_, k) => k).sort((a, b) => draw(seed, "patchHues", a, 0) - draw(seed, "patchHues", b, 0));
    return order.slice(0, 3);
  };
  // The flower claim on a ground point: { hue (bloomPalette index), amount (0 = plain grass), bed (0..1: how deep inside
  // its patch or drift the point lies, without the fade-in toward the hive; star flowers grow where it is high) }. The
  // strongest of the field patch and the drifts wins; the hue is never blended.
  function groundClaim(seed, drifts, x, z) {
    const r = Math.hypot(x, z), gx = Math.floor(x / patchCell), gz = Math.floor(z / patchCell);
    // Nearest patch centre, and the nearest centre of another hue: the grass gap only runs between different hues. A seed
    // uses three of the palette's hues for its patches, so neighbouring patches often share a hue and run together.
    const hues = patchHues(seed), near = [];
    for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) {
      const id = (i + 50) * 101 + j + 50;
      near.push({ id, hue: hues[Math.floor(draw(seed, "patch", id, 3) * hues.length)],
        d: Math.hypot(x - (i + .2 + .6 * draw(seed, "patch", id, 0)) * patchCell, z - (j + .2 + .6 * draw(seed, "patch", id, 1)) * patchCell) });
    }
    near.sort((a, b) => a.d - b.d);
    const { id: cell, d: best } = near[0], other = near.find((p) => p.hue !== near[0].hue)?.d ?? Infinity;
    const radius = (.46 + .14 * draw(seed, "patch", cell, 2)) * patchCell;
    const q = best / radius + .5 * (valueNoise(seed, "patchEdge", 7, x, z) - .5);
    let hue = near[0].hue;
    // Near the hive the patches only tint the grass (the real flowers carry the colour there); full strength from R 62.
    let bed = smooth(clamp01((1 - q) / .25)) * clamp01((other - best) / 4);
    let amount = fieldStrength * clamp01((r - 10) / 14) * (.55 + .45 * clamp01((r - 32) / 30)) * bed;
    for (const { cx, cz, size, stretch, turn, colours } of drifts) {
      const dx = x - cx, dz = z - cz;
      if (Math.abs(dx) > size * 1.7 || Math.abs(dz) > size * 1.7) continue;
      const k = Math.hypot((dx * Math.cos(turn) + dz * Math.sin(turn)) / size, (dz * Math.cos(turn) - dx * Math.sin(turn)) / (size * stretch));
      const own = k < 1.4 ? .3 * (1 - k / 1.4) : 0;
      if (own > amount) { amount = own; bed = own / .3; hue = meadowPalette.indexOf(colours[0]); }
    }
    let keep = 1;
    for (const [fx, fz] of sites.flowers) keep *= clamp01((Math.hypot(x - fx, z - fz) - bloomClear) / 1.5);
    for (const [wx, wz] of sites.water) keep *= clamp01((Math.hypot(x - wx, z - wz) - 2) / 2);
    return { hue, amount: amount * keep, bed: bed * keep };
  }
  // The flower colour of a claimed point: its one hue, lighter or darker with a small noise.
  // The fog washes far colours toward the sky: far patches are drawn a little more saturated to make up for it.
  // Never past HSV saturation .58 (pastel, not neon).
  const saturate = (colour, amount) => {
    const l = (colour[0] + colour[1] + colour[2]) / 3, out = colour.map((c) => Math.min(1, Math.max(0, l + (c - l) * (1 + amount))));
    const top = Math.max(...out), sat = top ? (top - Math.min(...out)) / top : 0;
    return sat > .58 ? out.map((c) => top - (top - c) * .58 / sat) : out;
  };
  // GAME-038-A 2B rescue: the ground patches are paler and smaller than the flowers' own colours (not an aurora); the
  // real flowers near the hive and in the middle distance carry the strong colour.
  const claimTint = (seed, hue, x, z) => shade(saturate(meadowPalette[hue], -.18), .84 + .2 * valueNoise(seed, "patchLight", 6, x, z));
  const fieldStrength = .72;
  // The ground grid's claims, with every clash resolved: a vertex next to (8 neighbours, which covers both diagonals)
  // a stronger vertex of another hue falls back to grass.
  const fieldCache = new Map();
  function groundField(seed) {
    if (fieldCache.has(seed)) return fieldCache.get(seed);
    const lines = fieldLines, n = lines.length, drifts = driftsOf(seed);
    const claims = lines.map((z) => lines.map((x) => groundClaim(seed, drifts, x, z)));
    const order = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (claims[j][i].amount > 0) order.push([i, j]);
    order.sort(([ai, aj], [bi, bj]) => claims[bj][bi].amount - claims[aj][ai].amount || aj - bj || ai - bi);
    const accepted = lines.map(() => new Array(n).fill(false));
    for (const [i, j] of order) {
      let clash = false;
      for (let dj = -1; dj <= 1 && !clash; dj++) for (let di = -1; di <= 1; di++) {
        const a = accepted[j + dj]?.[i + di];
        if (a && claims[j + dj][i + di].hue !== claims[j][i].hue) { clash = true; break; }
      }
      if (clash) claims[j][i] = { hue: claims[j][i].hue, amount: 0 };
      else accepted[j][i] = true;
    }
    const field = Object.freeze({ lines, claims });
    if (fieldCache.size > 2) fieldCache.clear();
    fieldCache.set(seed, field);
    return field;
  }
  function meadow(y, { faded }, seed) {
    const { lines, claims } = groundField(seed), n = lines.length;
    const colours = lines.map((z, j) => lines.map((x, i) => {
      const r = Math.hypot(x, z), haze = Math.min(.21, r / 225) * 3;
      const key = (Math.round(x * 4) + 400) * 4099 + Math.round(z * 4) + 400;
      const grass = shade([.61, .74, .43].map((value, k) => value + ([.79, .86, .64][k] - value) * haze), .965 + draw(seed, "meadow", key, 0) * .07);
      const { hue, amount } = claims[j][i];
      if (!amount) return grass;
      const tint = claimTint(seed, hue, x, z);
      return grass.map((c, k) => c + (tint[k] - c) * amount);
    }));
    const corner = (i, j) => [lines[i], y, lines[j]];
    // Slot 7 = -1 on a vertex that carries a flower tint: a camera down at the grass turns the ground around itself back
    // to grass (renderer), so a patch under a low camera is never a flat coloured floor.
    const mark = (p) => claims[p[1]][p[0]].amount ? -1 : 0;
    const tri = (a, b, c) => faded([corner(...a), corner(...b), corner(...c)], [0, 0, 0], [colours[a[1]][a[0]], colours[b[1]][b[0]], colours[c[1]][c[0]]], [mark(a), mark(b), mark(c)]);
    for (let j = 1; j < n; j++) {
      for (let i = 1; i < n; i++) {
        if ((i + j) % 2) { tri([i - 1, j - 1], [i, j - 1], [i, j]); tri([i - 1, j - 1], [i, j], [i - 1, j]); }
        else { tri([i - 1, j - 1], [i, j - 1], [i - 1, j]); tri([i, j - 1], [i, j], [i - 1, j]); }
      }
    }
  }

  // Round keep-clear zones: functional flowers, water sites, the hive centre and the fixed tree sites.
  const bloomDiscs = [
    ...sites.flowers.map(([x, z]) => [x, z, bloomClear]),
    ...sites.water.map(([x, z]) => [x, z, 1.5]),
    [.05, .14, 2.2],
    ...scenery.treeSites.map(([x, z, size]) => [x, z, .95 * size]),
  ];
  // Free-space test for one drift: only the zones that can reach the drift's circle (centre, reach) are kept, so most
  // points pay for nothing. Same answer as testing every zone.
  function bloomArea(cx, cz, reach) {
    const discs = bloomDiscs.filter(([x, z, clear]) => Math.hypot(x - cx, z - cz) < reach + clear + .5);
    const trunk = cx + reach > trunkZone.x0 - .5 && cx - reach < trunkZone.x1 + .5 && cz + reach > trunkZone.z0 - .5 && cz - reach < trunkZone.z1 + .5;
    let river = false;
    for (let x = cx - reach - .5; x <= cx + reach + .5 && !river; x += .25) {
      const { center, halfWidth } = riverSection(x);
      river = Math.abs(cz - center) < reach + halfWidth * 1.3 + .5;
    }
    return (x, z, r) => {
      for (const [dx, dz, clear] of discs) if (Math.hypot(x - dx, z - dz) < clear + r) return false;
      if (trunk && x > trunkZone.x0 - r && x < trunkZone.x1 + r && z > trunkZone.z0 - r && z < trunkZone.z1 + r) return false;
      if (river) {
        const { center, halfWidth } = riverSection(x);
        if (Math.abs(z - center) < halfWidth * 1.3 + r) return false;
      }
      return true;
    };
  }

  // Drifts of flowers (GAME-038-A 1.5). Density comes from the flowers, not from a coloured floor: a faint tint on the
  // grass, then many small flower heads at slightly different heights, packed most tightly at the heart of each drift
  // and thinning out toward its ragged edge (three overlapping lobes, so no drift has a pond-like outline). Near the
  // clearing a few full flowers on stems, spikes and grass stand out of the heads. All draws are stateless.
  // The drifts' places, sizes and colours; the ground (meadow) tints under them, the blooms layer fills them.
  const driftCache = new Map();
  function driftsOf(seed) {
    if (driftCache.has(seed)) return driftCache.get(seed);
    const pick = (item, purpose) => draw(seed, "blooms", item, purpose);
    const drifts = [];
    for (let d = 0; d < 34; d++) {
      const angle = pick(d, 0) * tau, radius = 3.5 + 50 * pick(d, 1) ** 1.8;
      const cx = Math.cos(angle) * radius, cz = Math.sin(angle) * radius;
      const far = Math.min(1, Math.max(0, (radius - 18) / 24));
      const size = (1.4 + 2.0 * pick(d, 2)) * (1 + .5 * far), stretch = .55 + .4 * pick(d, 3), turn = pick(d, 4) * tau;
      const colours = [0, 1, 2].map((k) => meadowPalette[Math.floor(pick(d, 5 + k) * meadowPalette.length)]);
      drifts.push(Object.freeze({ d, cx, cz, far, size, stretch, turn, colours }));
    }
    if (driftCache.size > 2) driftCache.clear();
    driftCache.set(seed, drifts);
    return drifts;
  }
  // GAME-038-A 2B rescue: the near field (R 2.6-15) is carried by a few large, very low-poly flowers of one mother type,
  // the Owner's pink reference: five broad petals, a centre, three stamens, a stem and two leaves; 16 triangles, 48
  // vertices. They stand on a jittered grid, more of them where the ground clumps (noise) or a patch or drift lies.
  // Variation is free (each flower has its own vertices): height, size, turn, head tilt and colour. The leaf count is
  // fixed when the flower is built. The old rice-grain heads, spikes and small plants are gone.
  const nearBloom = Object.freeze({ cell: 1.7, from: 2.6, to: 15 });
  const leafBase = [.45, .63, .29], leafTip = [.66, .79, .40], stemGreen = [.42, .60, .32], stamenTip = [1, .88, .47];
  // Slot 7 = -2: a landscape flower, which the renderer sinks under the meadow right next to a camera down at the grass.
  const flowerMark = Object.freeze([-2, -2, -2]);
  const lighten = (colour, amount) => colour.map((c) => c + (1 - c) * amount);
  // A frame on the tilted head: point(radius, angle, rise) around top, rise along the head's normal.
  function headFrame(top, tiltX, tiltZ) {
    const n = unit([tiltX, 1, tiltZ]), u = unit(cross(n, [0, 0, 1])), v = cross(u, n);
    return (radius, angle, rise) => top.map((t, i) => t + (u[i] * Math.cos(angle) + v[i] * Math.sin(angle)) * radius + n[i] * rise);
  }
  function bigFlower(faded, y, x, z, { height, petal, leaf, spin, leanX, leanZ, tiltX, tiltZ, colour, leafTurn }) {
    const top = [x + leanX, y + height, z + leanZ], at = headFrame(top, tiltX, tiltZ), none = [0, 0, 0];
    const deep = shade(colour, .84), tip = lighten(colour, .16);
    // Stem: two thin crossed triangles, so it never vanishes edge-on.
    for (let k = 0; k < 2; k++) {
      const a = spin + k * Math.PI / 2, w = .045 * petal / .32, dx = Math.cos(a) * w, dz = Math.sin(a) * w;
      faded([[x - dx, y, z - dz], [x + dx, y, z + dz], at(0, 0, -.02)], none, [shade(stemGreen, .9), stemGreen, shade(stemGreen, 1.08)], flowerMark);
    }
    // Two broad leaves low on the stem, lying out over the grass.
    for (let k = 0; k < 2; k++) {
      const a = spin + leafTurn + k * (Math.PI + .5), h = y + .12 * height, w = .2 * leaf;
      const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
      faded([[x + px, h, z + pz], [x - px, h + .03, z - pz], [x + Math.cos(a) * leaf, h + .1 * leaf, z + Math.sin(a) * leaf]], none, [leafBase, shade(leafBase, 1.06), leafTip], flowerMark);
    }
    // Five petals: a broad base around the centre, a pointed tip.
    for (let k = 0; k < 5; k++) {
      const a = spin + k * tau / 5;
      faded([at(.36 * petal, a - .7, .03 * petal), at(.36 * petal, a + .7, .03 * petal), at(petal, a, .16 * petal)], none, [deep, deep, tip], flowerMark);
    }
    // Centre: a low four-sided cap.
    const apex = at(0, 0, .3 * petal);
    for (let k = 0; k < 4; k++) {
      const a = spin + .4 + k * tau / 4;
      faded([at(.3 * petal, a, .04 * petal), at(.3 * petal, a + tau / 4, .04 * petal), apex], none, [shade(colour, .92), shade(colour, .92), lighten(colour, k % 2 ? .1 : .22)], flowerMark);
    }
    // Three stamens: thin wedges from the centre, yellow at the top.
    for (let k = 0; k < 3; k++) {
      const a = spin + .5 + k * tau / 3;
      faded([at(.05 * petal, a, .26 * petal), at(.55 * petal, a - .13, .8 * petal), at(.55 * petal, a + .13, .8 * petal)], none, [colour, stamenTip, shade(stamenTip, .94)], flowerMark);
    }
  }
  function blooms(y, { faded }, seed) {
    const { cell, from, to } = nearBloom, n = Math.ceil(to / cell), drifts = driftsOf(seed);
    for (let gj = -n; gj < n; gj++) for (let gi = -n; gi < n; gi++) {
      const id = (gi + 100) * 211 + gj + 100, pick = (purpose) => draw(seed, "bigBloom", id, purpose);
      const x = (gi + .15 + .7 * pick(0)) * cell, z = (gj + .15 + .7 * pick(1)) * cell, r = Math.hypot(x, z);
      if (r < from || r > to) continue;
      const { hue, bed } = groundClaim(seed, drifts, x, z);
      if (pick(2) >= nearKeep + .5 * valueNoise(seed, "bigBloomClump", 5, x, z) + .3 * Math.min(1, bed)) continue;
      const size = .9 + .6 * pick(3), petal = (.38 + .14 * pick(4)) * size, leaf = (.42 + .16 * pick(5)) * size;
      const leanX = (pick(6) - .5) * .16 * size, leanZ = (pick(7) - .5) * .16 * size;
      if (!starFree(x, z, Math.max(petal * 1.2, leaf) + Math.hypot(leanX, leanZ) + .06)) continue;
      const colour = meadowPalette[bed > .25 && pick(8) < .7 ? hue : Math.floor(pick(9) * meadowPalette.length)];
      bigFlower(faded, y, x, z, { height: (.48 + .3 * pick(10)) * size, petal, leaf, spin: pick(11) * tau, leanX, leanZ,
        tiltX: (pick(12) - .5) * .9, tiltZ: (pick(13) - .5) * .9, colour: shade(colour, .94 + .1 * pick(14)), leafTurn: pick(15) * tau });
    }
  }
  const nearKeep = .2;

  // GAME-038-A 2B round 3: star flower sets for the middle distance, chosen by the renderer from the camera distance
  // (only one set is drawn per frame). Every star stands on a cell of one fine world grid; the cell's own draws fix its
  // place, size jitter and colour roll, and its colour is the hue the ground claims there, so a cell's flower looks the
  // same in every set. A coarser set takes one fine cell out of each group of fine cells (a subset of the finer set
  // where both reach) and draws it larger, further out. Each set overlaps the near drifts and the next set. Stars
  // grow only inside flower patches and drifts, never inside a keep-clear zone or the river.
  const starCell = 2.2;
  const starSets = Object.freeze([
    Object.freeze({ group: 1, from: 12, to: 34, size: 1 }),
    Object.freeze({ group: 2, from: 14, to: 44, size: 1.5 }),
  ]);
  // Camera distances where the renderer moves to the next set; it moves back only below switchAt * hold (hysteresis).
  const starSwitch = Object.freeze({ at: Object.freeze([42]), hold: .92 });
  const starFree = bloomArea(0, 0, 200);
  // GAME-038-A 2B rescue: the middle distance is carried by a simpler large flower (one five-cornered head, a stem and a
  // leaf; 7 triangles, 21 vertices), hundreds of them, more inside the ground's patches and drifts. Same set rules as
  // before: one fine world grid, a coarser set redraws one fine cell of each group larger, further out.
  const midKeep = .26;
  function stars(set) {
    return (y, { faded }, seed) => {
      const { group, from, to, size } = starSets[set], drifts = driftsOf(seed), cell = starCell * group;
      const n = Math.ceil(to / cell), none = [0, 0, 0];
      for (let gj = -n; gj < n; gj++) for (let gi = -n; gi < n; gi++) {
        const sub = group === 1 ? 0 : Math.floor(draw(seed, "starGroup", (gi + 500) * 1009 + gj + 500, set) * group * group);
        const fi = gi * group + sub % group, fj = gj * group + Math.floor(sub / group), id = (fi + 500) * 1009 + fj + 500;
        const pick = (purpose) => draw(seed, "stars", id, purpose);
        const x = (fi + .1 + .8 * pick(0)) * starCell, z = (fj + .1 + .8 * pick(1)) * starCell;
        const reach = Math.hypot(x, z);
        if (reach < from || reach > to) continue;
        const { hue, bed } = groundClaim(seed, drifts, x, z);
        if (pick(2) >= midKeep + .5 * smooth(Math.min(1, bed)) + .25 * valueNoise(seed, "bigBloomClump", 5, x, z)) continue;
        const r = (.42 + .16 * pick(3)) * (1 + .25 * clamp01((reach - 14) / 20)) * size;
        const height = (.1 + .12 * pick(4)) * Math.sqrt(size), leanX = (pick(5) - .5) * .1, leanZ = (pick(6) - .5) * .1;
        if (!starFree(x, z, r * 1.05 + .1)) continue;
        const colour = shade(meadowPalette[bed > .2 && pick(7) < .75 ? hue : Math.floor(pick(8) * meadowPalette.length)], .94 + .1 * pick(9));
        const spin = pick(10) * tau, top = [x + leanX, y + height, z + leanZ], at = headFrame(top, (pick(11) - .5) * .7, (pick(12) - .5) * .7);
        const w = .03 * Math.sqrt(size), dx = Math.cos(spin) * w, dz = Math.sin(spin) * w;
        faded([[x - dx, y, z - dz], [x + dx, y, z + dz], at(0, 0, -.02)], none, [shade(stemGreen, .9), stemGreen, stemGreen], flowerMark);
        const a = spin + 1.3 + pick(13) * 1.5, lw = .14 * r, lx = -Math.sin(a) * lw, lz = Math.cos(a) * lw, lh = y + .03;
        faded([[x + lx, lh, z + lz], [x - lx, lh, z - lz], [x + Math.cos(a) * r * .9, lh + .06, z + Math.sin(a) * r * .9]], none, [leafBase, leafBase, leafTip], flowerMark);
        // A tilted head never dips into the grass.
        const rim = (radius, angle) => { const p = at(radius, angle, .1 * r); return [p[0], Math.max(p[1], y + .02), p[2]]; };
        const middle = at(0, 0, .05 * r), heart = lighten(colour.map((c, k) => c + (stamenTip[k] - c) * .35), .1);
        for (let k = 0; k < 5; k++) {
          const a0 = spin + k * tau / 5, a1 = a0 + tau / 5;
          faded([middle, rim(r, a0), rim(r, a1)], none, [heart, k % 2 ? colour : shade(colour, .93), k % 2 ? shade(colour, .93) : colour], flowerMark);
        }
      }
    };
  }

  // Worn clearings under the hive centre and every flower target; their places never depend on the hive.
  function clearings(y, { disk }) {
    disk(.05, y + .011, .14, 1.44, 1.12, [.51, .65, .35]);
    for (const [x, z] of sites.flowers) disk(x, y + .008, z, .83, .52, [.53, .68, .36]);
  }

  // Multi-colour landscape trees (GAME-038-A 1.6): pure scenery, seed-only, never flight obstacles. Groves of 1-4 trees
  // between R 22 and R 60: every flight route of the fixed layouts stays within R 14.3, and the hand-placed side trees
  // (treesFor, unchanged) end near R 21. Kept out of the river and of a wedge around the default camera bearing, so the
  // default view of the entrance and the functional flowers stays open (tested with the real camera).
  const treePalette = [[.45, .62, .34], [.38, .56, .36], [.53, .67, .35], [.64, .72, .40], [.90, .72, .76], [.75, .67, .84],
    [.80, .57, .67], [.68, .48, .42], [.80, .62, .46]];
  const treeWeights = [.17, .14, .14, .13, .10, .09, .08, .07, .08];
  const defaultYaw = -.71; // HiveView's initial camera; towardEye on the ground plane is (sin yaw, cos yaw)
  const cameraBearing = Math.atan2(Math.cos(defaultYaw), Math.sin(defaultYaw));
  const groveRange = Object.freeze({ inner: 22, outer: 60, wedge: .6 });
  function groveTrees(seed) {
    const pick = (item, purpose) => draw(seed, "groves", item, purpose);
    const trees = [];
    for (let grove = 0; grove < 14; grove++) {
      const angle = pick(grove * 8, 0) * tau, distance = 24 + 32 * pick(grove * 8, 1);
      const count = 1 + Math.floor(pick(grove * 8, 2) * 4);
      for (let j = 0; j < count; j++) {
        const item = grove * 8 + 1 + j;
        const a = pick(item, 0) * tau, offset = j ? 1.7 + 2.3 * pick(item, 1) : 0;
        const x = Math.cos(angle) * distance + Math.cos(a) * offset, z = Math.sin(angle) * distance + Math.sin(a) * offset;
        const radius = Math.hypot(x, z);
        const size = (.85 + .55 * pick(item, 2)) * (1 + (radius - groveRange.inner) / 70);
        const style = pick(item, 3) < .6 ? "round" : pick(item, 3) < .85 ? "cone" : "column";
        const u = pick(item, 4);
        let colour = 0;
        for (let total = treeWeights[0]; u > total && colour < treeWeights.length - 1;) total += treeWeights[++colour];
        const reach = { round: 1.55, cone: 1.15, column: .8 }[style] * size;
        const height = { round: 3.6, cone: 4.6, column: 4.4 }[style] * size * (.85 + .3 * pick(item, 5));
        const off = Math.abs(((Math.atan2(z, x) - cameraBearing) % tau + tau + Math.PI) % tau - Math.PI);
        const { center, halfWidth } = riverSection(x);
        if (radius - reach < groveRange.inner || radius + reach > groveRange.outer || off < groveRange.wedge ||
          Math.abs(z - center) < halfWidth * 1.26 + reach + .5) continue;
        trees.push(Object.freeze({ x, z, size, style, reach, height, colour: treePalette[colour],
          girth: .8 + .5 * pick(item, 6), turn: pick(item, 7) * tau }));
      }
    }
    return trees;
  }
  function groves(y, { tube, oval, cone }, seed) {
    const bark = [.55, .40, .28];
    for (const { x, z, size: s, style, height: h, colour, girth, turn } of groveTrees(seed)) {
      const at = (dy) => [x, y + dy, z];
      if (style === "round") {
        tube(at(-.1), at(h * .45), .17 * s * girth, .09 * s * girth, bark, 5, true);
        oval(at(h * .62), [1.3 * s, h * .3, 1.2 * s], colour, 6, turn, 3);
        oval([x + Math.cos(turn) * .7 * s, y + h * .76, z + Math.sin(turn) * .7 * s], [.85 * s, h * .22, .8 * s], shade(colour, 1.08), 5, turn, 2);
      } else if (style === "cone") {
        tube(at(-.1), at(h * .3), .13 * s * girth, .07 * s * girth, bark, 4, true);
        cone(at(h * .18), 1.1 * s, at(h * .72), colour, 6, turn);
        cone(at(h * .5), .78 * s, at(h), shade(colour, 1.08), 6, turn + .5);
      } else {
        tube(at(-.1), at(h * .3), .12 * s * girth, .07 * s * girth, bark, 4, true);
        oval(at(h * .5), [.9 * s, .95 * s, .85 * s], colour, 6, turn, 3);
        oval(at(h * .5 + 1.25 * s), [.68 * s, .72 * s, .64 * s], shade(colour, 1.08), 6, turn + .6, 3);
      }
    }
  }

  // River bank scenery (GAME-038-A 1.7): pure scenery along the fixed river, seed-only. The river and the water sites
  // are unchanged; water sites, functional flowers and the hive centre stay clear. Stones in the water keep their tops at
  // least .12 above the ground, for 038-B's water surface.
  const bankRange = Object.freeze({ water: 2.2, reach: 62, inWaterTop: .12 });
  const bankClear = (x, z, r) => Math.hypot(x, z) + r < bankRange.reach && Math.hypot(x, z) > 2.4 + r &&
    sites.water.every(([wx, wz]) => Math.hypot(x - wx, z - wz) > bankRange.water + r) &&
    sites.flowers.every(([fx, fz]) => Math.hypot(x - fx, z - fz) > bloomClear + r);
  function riverbank(y, { triangle }, seed) {
    const pick = (item, purpose) => draw(seed, "riverbank", item, purpose);
    for (let i = 0; i < 150; i++) {
      const x = -62 + i * 124 / 150 + pick(i, 0) * .8;
      const { center, halfWidth } = riverSection(x);
      const z = center + (pick(i, 1) < .5 ? -1 : 1) * halfWidth * (1.12 + .4 * pick(i, 2));
      if (!bankClear(x, z, .45)) continue;
      const kind = pick(i, 3);
      if (kind < .45) { // reeds
        const h = .3 + .35 * pick(i, 4), tint = pick(i, 5) < .3 ? [.69, .70, .42] : [.45, .58, .33];
        const lean = (pick(i, 6) - .5) * .2;
        for (let n = 0; n < 4; n++) {
          const k = (n - 1.5) * .12;
          triangle([x + k - .03, y + .02, z], [x + k + .03, y + .02, z + .02], [x + k * 1.6 + lean, y + h * (1 - Math.abs(k)), z + .04], shade(tint, .9 + .07 * n));
        }
      } else if (kind < .8) { // bank grass
        const h = .16 + .14 * pick(i, 4);
        triangle([x - .07, y + .02, z], [x + .07, y + .02, z], [x + .12, y + h, z - .04], [.52, .66, .36]);
        triangle([x, y + .02, z - .07], [x, y + .02, z + .07], [x - .08, y + h * .8, z + .1], [.58, .70, .40]);
      } else { // gravel
        for (let n = 0; n < 3; n++) {
          const gx = x + (pick(i, 4 + n) - .5) * .6, gz = z + (pick(i, 7 + n) - .5) * .4, r = .05 + .04 * pick(i, 10 + n);
          triangle([gx - r, y + .028, gz], [gx + r * .4, y + .03, gz + r * .8], [gx + r * .6, y + .03, gz - r], [.70, .70, .62]);
        }
      }
    }
  }
  function stones(y, { dome }, seed) {
    const pick = (item, purpose) => draw(seed, "stones", item, purpose);
    const grey = [.62, .64, .57], pale = [.71, .72, .65], moss = [.50, .62, .38];
    for (let i = 0; i < 30; i++) { // mossy bank stones
      const x = -60 + i * 4 + pick(i, 0) * 2.5;
      const { center, halfWidth } = riverSection(x);
      const z = center + (pick(i, 1) < .5 ? -1 : 1) * halfWidth * (1.05 + .3 * pick(i, 2));
      const r = .25 + .3 * pick(i, 3);
      if (!bankClear(x, z, r)) continue;
      const mossy = pick(i, 4) < .6;
      dome([x, y + .01, z], [r, r * (.45 + .2 * pick(i, 5)), r * (.7 + .25 * pick(i, 6))], mossy ? grey : pale, mossy ? moss : pale, 5, pick(i, 7) * tau);
    }
    for (let i = 0; i < 12; i++) { // stones in the water
      const x = -50 + i * 8.5 + pick(30 + i, 0) * 4;
      const { center, halfWidth } = riverSection(x);
      const z = center + (pick(30 + i, 1) - .5) * 1.5 * halfWidth;
      const r = .18 + .14 * pick(30 + i, 2);
      if (!bankClear(x, z, r)) continue;
      const top = bankRange.inWaterTop + .04 + .08 * pick(30 + i, 3);
      dome([x, y + .02, z], [r, top - .02, r * .75], [.56, .59, .56], pick(30 + i, 4) < .4 ? moss : [.64, .66, .62], 5, pick(30 + i, 5) * tau);
    }
  }

  // Fallen logs with moss and colourful mushrooms (GAME-038-A 1.8): pure scenery, no life cycle or resource. The seed
  // decides whether each log appears, where, and the mushrooms' number and colours. Kept off the flower and water
  // targets, the river, the trunk's range, the side-tree sites, the grove trees and the hive centre.
  const mushroomPalette = [[.88, .54, .52], [.92, .68, .46], [.93, .84, .56], [.79, .68, .87], [.92, .68, .75], [.66, .73, .89]];
  function logSpots(seed) {
    const pick = (item, purpose) => draw(seed, "logs", item, purpose);
    const trees = groveTrees(seed);
    const free = (x, z, r) => bankClear(x, z, r) && Math.hypot(x, z) > 5 + r &&
      Math.abs(z - riverSection(x).center) > riverSection(x).halfWidth * 1.3 + r &&
      !(x > trunkZone.x0 - r && x < trunkZone.x1 + r && z > trunkZone.z0 - r && z < trunkZone.z1 + r) &&
      scenery.treeSites.every(([tx, tz, size]) => Math.hypot(x - tx, z - tz) > 1.9 * size + r) &&
      trees.every((tree) => Math.hypot(x - tree.x, z - tree.z) > tree.reach + r);
    const spots = [];
    for (let k = 0; k < 8; k++) {
      if (pick(k, 0) > .6) continue;
      const angle = pick(k, 1) * tau, radius = 9 + 21 * pick(k, 2), length = 2.2 + 1.6 * pick(k, 3);
      const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
      if (free(x, z, length / 2 + .9)) spots.push({ item: k, x, z, length, heading: pick(k, 4) * tau, girth: .3 + .14 * pick(k, 5) });
      if (spots.length === 3) break;
    }
    return spots;
  }
  function logs(y, { tube, oval, dome }, seed) {
    const pick = (item, purpose) => draw(seed, "logs", item, purpose);
    const bark = [.62, .48, .36], moss = [.52, .66, .38];
    for (const { item, x, z, length, heading, girth } of logSpots(seed)) {
      const dx = Math.cos(heading) * length / 2, dz = Math.sin(heading) * length / 2;
      tube([x - dx, y + girth * .92, z - dz], [x + dx, y + girth * .86, z + dz], girth, girth * .88, bark, 7, true, true);
      for (let m = 0; m < 2; m++) {
        const t = (pick(item, 10 + m) - .5) * .7;
        oval([x + dx * t * 2, y + girth * 1.75, z + dz * t * 2], [.32 * girth / .25, .07, .2], shade(moss, .95 + .1 * m), 5, heading, 2);
      }
      const count = 3 + Math.floor(pick(item, 6) * 5), colour = mushroomPalette[Math.floor(pick(item, 7) * mushroomPalette.length)];
      for (let n = 0; n < count; n++) {
        const along = (pick(item, 20 + n) - .5) * length, side = (pick(item, 30 + n) < .5 ? -1 : 1) * (girth + .12 + .25 * pick(item, 40 + n));
        const mx = x + Math.cos(heading) * along - Math.sin(heading) * side, mz = z + Math.sin(heading) * along + Math.cos(heading) * side;
        const h = .2 + .22 * pick(item, 50 + n), r = .13 + .12 * pick(item, 60 + n);
        const tint = pick(item, 70 + n) < .75 ? colour : mushroomPalette[Math.floor(pick(item, 80 + n) * mushroomPalette.length)];
        tube([mx, y - .02, mz], [mx, y + h, mz], r * .32, r * .26, [.93, .90, .82], 3, true);
        dome([mx, y + h, mz], [r, r * .62, r], tint, shade(tint, 1.06), 5, pick(item, 90 + n) * tau, true);
      }
    }
  }

  const builders = { meadow, rim: groundRing, mountains, river, clearings, blooms, stars0: stars(0), stars1: stars(1), riverbank, stones, logs, groves };
  function concat(parts) {
    const out = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
  // One base layer, built at ground height y (0 for the cached copy).
  function layer(name, seed, y = 0) {
    const mesh = shapes();
    builders[name](y, mesh, seed);
    return mesh.finish();
  }
  // The cached base: input is the landscape seed only.
  function base(seed, y = 0) {
    return baseParts(seed, y).data;
  }
  // The base plus the first vertex of its closed solids (drawn with back-face culling) and the vertex ranges of the star
  // sets, of which the renderer draws one (starChoice).
  function baseParts(seed, y = 0) {
    const parts = baseOrder.map((name) => layer(name, seed, y));
    let solidFrom = 0, at = 0;
    const ranges = [];
    baseOrder.forEach((name, index) => {
      const count = parts[index].length / 10;
      if (!closedSolids.includes(name)) solidFrom += count;
      if (name.startsWith("stars")) ranges[+name.slice(5)] = Object.freeze([at, count]);
      at += count;
    });
    return { data: concat(parts), solidFrom, starChoice: Object.freeze({ ranges: Object.freeze(ranges), ...starSwitch }) };
  }

  // Everything that depends on the hive: rebuilt on each expansion. Candidates come from stateless draws and are then
  // filtered by the exclusions, so a moved trunk only removes or restores items, never reshuffles the others.
  function near(world, seed) {
    return nearParts(world, seed).data;
  }
  // The near layer with its closed solids (crowns, stones: every oval) last, for back-face culling (GAME-038-A budget).
  function nearParts(world, seed) {
    const { ground: y, trunk: [tx, tz], tree } = world;
    const mesh = shapes(true);
    const { triangle, tube, oval, disk, finish } = mesh;
    const pick = (layerName, item, purpose) => draw(seed, layerName, item, purpose);
    disk(tx + .25, y + .007, tz + .32, 1.44, .92, [.47, .60, .33]);
    for (let i = 0; i < 245; i++) {
      const x = (pick("grass", i, 0) - .5) * 32;
      const z = (pick("grass", i, 1) - .5) * 28;
      const { center, halfWidth } = riverSection(x);
      if (Math.abs(z - center) < halfWidth * 1.12 || Math.hypot(x - tx, z - tz) < .85) continue;
      const tip = .12 + pick("grass", i, 2) * .22;
      const tint = i % 4 === 0 ? [.79, .81, .45] : shade(green, 1.03 + pick("grass", i, 3) * .35);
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
    scenery.decorate(world, mesh, pick);
    return mesh.parts();
  }

  // The whole terrain as the renderer shows it: the base lifted to the ground exactly as the lift uniform does it
  // (float32 add), then the near layer. Used by tests and measurement tools; the view uses base + near directly.
  function terrain(world, worldSeed = landscapeSeed(0)) {
    const lifted = base(worldSeed);
    const lift = Math.fround(world.ground);
    for (let i = 1; i < lifted.length; i += 10) lifted[i] += lift;
    return concat([lifted, near(world, worldSeed)]);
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

  const landscape = Object.freeze({ terrain, groundField, starSets, starSwitch, starCell, base, baseParts, shapes, groveTrees, groveRange, bankRange, logSpots, near, nearParts, layer, layerVersions, baseOrder, closedSolids, flowers, clouds, rain, landscapeSeed, draw,
    limits: Object.freeze({ plateInner, rimStart, plateRadius, mountainReach, mountainSink, bloomClear,
      bloomColours: Object.freeze([...bloomPalette, ...meadowPalette, bloomCentre, leafBase, leafTip, stemGreen, stamenTip]) }) });
  if (typeof module === "object") module.exports = landscape;
  else globalThis.HiveLandscape = landscape;
})();
