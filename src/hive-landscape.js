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
  const layerVersions = Object.freeze({ meadow: 5, rim: 2, mountains: 1, river: 2, clearings: 1, blooms: 6, riverbank: 1, stones: 1, logs: 1, groves: 1, near: 2 });
  // Closed solids (landscape trees, far mountains) come last: the renderer draws them with back-face culling, so their
  // hidden back halves are not rasterized, and a camera that drifts into a trunk or crown sees through it instead of a
  // wall. Moving them after the flat layers changes no pixel (nothing is coplanar). Every face must be wound outward.
  const baseOrder = Object.freeze(["meadow", "rim", "river", "clearings", "blooms", "riverbank", "stones", "logs", "groves", "mountains"]);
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

  // GAME-038-B B2: the river layer is now the riverbed seen through the half-transparent water surface (water()). The
  // bands keep their places; under the water (|t| < .96) they are sand, gravel and a darker, deeper middle, and the
  // current streaks became pale sand ripples. The bed does not move (no flowing flag): the water surface shimmers.
  function river(y, { quad, disk, oval }) {
    const wetBank = [.48, .60, .43];
    const sand = [.54, .65, .51];
    const shallowBed = [.64, .64, .50];
    const gravel = [.53, .55, .45];
    const deepBed = [.43, .47, .41];
    const bands = [-1.26, -1.10, -.96, -.71, -.24, .32, .75, .96, 1.10, 1.26];
    const colors = [wetBank, sand, shallowBed, gravel, deepBed, gravel, shallowBed, sand, wetBank];
    const at = (x, t, lift) => {
      const { center, halfWidth } = riverSection(x);
      return [x, y + lift, center + halfWidth * t];
    };
    for (let x = -110; x < 110; x += 1.6) {
      const next = Math.min(110, x + 1.6);
      for (let i = 0; i < colors.length; i++) {
        const a = bands[i], b = bands[i + 1];
        const tint = shade(colors[i], 1 + .032 * Math.sin(x * .7 + i * 1.2));
        quad(at(x, a, .020), at(next, a, .020), at(next, b, .020), at(x, b, .020), tint);
      }
      // Pale sand ripples on the bed follow the banks' bends (the B1 current streaks, same places).
      const t = .72 * Math.sin(x * .83);
      const stripe = .032 + .015 * Math.cos(x);
      const end = Math.min(next, x + .55 + .45 * (1 + Math.sin(x)));
      quad(at(x, t, .024), at(end, t - .018, .024), at(end, t + stripe, .024),
        at(x, t + stripe * .5, .024), [.70, .70, .58]);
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
  // its patch or drift the point lies, without the fade-in toward the hive; near flowers grow denser where it is high) }. The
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
      if (!nearFree(x, z, Math.max(petal * 1.2, leaf) + Math.hypot(leanX, leanZ) + .06)) continue;
      const colour = meadowPalette[bed > .25 && pick(8) < .7 ? hue : Math.floor(pick(9) * meadowPalette.length)];
      bigFlower(faded, y, x, z, { height: (.48 + .3 * pick(10)) * size, petal, leaf, spin: pick(11) * tau, leanX, leanZ,
        tiltX: (pick(12) - .5) * .9, tiltZ: (pick(13) - .5) * .9, colour: shade(colour, .94 + .1 * pick(14)), leafTurn: pick(15) * tau });
    }
  }
  const nearKeep = .2;

  // Free-space test for the near flowers: every keep-clear zone, the trunk and the river.
  const nearFree = bloomArea(0, 0, 200);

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

  const builders = { meadow, rim: groundRing, mountains, river, clearings, blooms, riverbank, stones, logs, groves };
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
  // The base plus the first vertex of its closed solids (drawn with back-face culling).
  function baseParts(seed, y = 0) {
    const parts = baseOrder.map((name) => layer(name, seed, y));
    let solidFrom = 0;
    baseOrder.forEach((name, index) => { if (!closedSolids.includes(name)) solidFrom += parts[index].length / 10; });
    return { data: concat(parts), solidFrom };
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
    // GAME-038-C: a habitat tree (HiveHabitat.tree) brings its own roots, grass clearance and worn patch size; the cell
    // look keeps the old ones (same output as before).
    const [patchX, patchZ] = tree.patch ?? [1.44, .92];
    const clear = tree.clear ?? .85;
    disk(tx + .25, y + .007, tz + .32, patchX, patchZ, [.47, .60, .33]);
    for (let i = 0; i < 245; i++) {
      const x = (pick("grass", i, 0) - .5) * 32;
      const z = (pick("grass", i, 1) - .5) * 28;
      const { center, halfWidth } = riverSection(x);
      if (Math.abs(z - center) < halfWidth * 1.12 || Math.hypot(x - tx, z - tz) < clear) continue;
      const tip = .12 + pick("grass", i, 2) * .22;
      const tint = i % 4 === 0 ? [.79, .81, .45] : shade(green, 1.03 + pick("grass", i, 3) * .35);
      triangle([x - .058, y + .013, z], [x + .06, y + .013, z], [x + .17, y + tip, z - .05], tint);
      triangle([x, y + .015, z - .06], [x, y + .015, z + .06], [x - .09, y + tip * .78, z + .15], tint);
      if (i % 8 === 0) oval([x + .19, y + .025, z - .15], [.14, .078, .11], [.75, .71, .53], 5);
    }

    for (const { from, to, start, end, sides, tone } of tree.branches) {
      tube(from, to, start, end, shade(bark, tone), sides);
    }
    if (tree.roots) {
      for (const { from, to, start, end } of tree.roots) tube(from, to, start, end, shade(bark, .94), 7);
    } else {
      for (const [dx, dz] of [[.78, .25], [-.61, .73], [-.42, -.84], [.30, -.92]]) {
        tube([tx, y + .41, tz], [tx + dx, y + .025, tz + dz], .25, .065, shade(bark, .94), 6);
      }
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

  // GAME-038-B B1: rain in a zone that follows the camera. Every drop keeps a fixed place (u, w) in a unit square; the
  // rain program wraps that square around the orbit centre at side S, so the drops stay put in the world while the camera
  // turns and fill the screen at every zoom. Zone size, column height and streak length grow with the camera distance.
  const rainDrops = 1600;
  const shelterSlots = 80;
  const shelterMargin = .16, shelterLift = .10, rainFloor = .08;
  const rainZone = (distance) => [1.2 * distance, .45 * distance, .012 * distance];
  const fract = (value) => value - Math.floor(value);

  // Shelter boxes for the rain program: one per ground cell (xz footprint) of the hive tree's obstacles with the highest
  // top there, plus the hand-placed side trees; never one union box. Recomputed on every rebuild or expansion. A box that a
  // higher box covers entirely changes no drop and is left out. Packed per box as [centre x, centre z, top, half widths]
  // with both half widths rounded up to 0.01 and stored as 2048 * hx + hz (exact in a float, decoded by the shader).
  function rainShelter(world) {
    const roofs = [...world.obstacles, ...scenery.treesFor(world).map((site) => scenery.treeBounds(site, world.ground))];
    const cells = new Map();
    for (const [min, max] of roofs) {
      const box = [min[0] - shelterMargin, min[2] - shelterMargin, max[0] + shelterMargin, max[2] + shelterMargin, max[1] + shelterLift];
      const key = box.slice(0, 4).join();
      if (!cells.has(key) || cells.get(key)[4] < box[4]) cells.set(key, box);
    }
    let boxes = [...cells.values()];
    boxes = boxes.filter((box, i) => !boxes.some((other, j) => j !== i && (other[4] > box[4] || (other[4] === box[4] && j < i)) &&
      other[0] <= box[0] && other[1] <= box[1] && other[2] >= box[2] && other[3] >= box[3]));
    // Past the uniform budget (not reached by any hive up to Colony.maxCells), the two boxes whose merge adds the least
    // sheltered volume are joined; a merged box only ever shelters more, never less.
    const volume = (b) => (b[2] - b[0]) * (b[3] - b[1]) * b[4];
    const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4])];
    while (boxes.length > shelterSlots) {
      let best;
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const cost = volume(join(boxes[i], boxes[j])) - volume(boxes[i]) - volume(boxes[j]);
          if (!best || cost < best.cost) best = { i, j, cost };
        }
      }
      boxes.splice(best.j, 1, join(boxes[best.i], boxes[best.j]));
      boxes.splice(best.i, 1);
    }
    const data = new Float32Array(shelterSlots * 4);
    boxes.forEach(([x0, z0, x1, z1, top], i) => {
      const hx = Math.ceil((x1 - x0) * 50 - 1e-9), hz = Math.ceil((z1 - z0) * 50 - 1e-9);
      data.set([(x0 + x1) / 2, (z0 + z1) / 2, top, hx * 2048 + hz], i * 4);
    });
    return { data, count: boxes.length };
  }

  // drops: per drop two vertices [u, w, tip, time shift]; tip 0 is the lower end, 1 the upper end. The program shows the
  // first rainfall x rainDrops drops, so rain grows and fades one drop at a time in this fixed order.
  function rain(world) {
    const drops = new Float32Array(rainDrops * 8);
    let seed = 64591;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < rainDrops; i++) {
      const u = random(), w = random(), shift = random();
      drops.set([u, w, 0, shift, u, w, 1, shift], i * 8);
    }
    return { drops, count: rainDrops, shelter: rainShelter(world) };
  }

  // How much of the rain a rainfall of 0 .. 1 shows: the first drops in their fixed order, and their opacity.
  const rainAmount = (rainfall) => ({ drops: Math.floor(rainDrops * rainfall), opacity: .22 + .42 * rainfall });

  // The rain program's vertex shader (HiveRenderer) line for line, for the tests. drop: [u, w, tip, shift];
  // zone: rainZone(distance); centre: the orbit centre; clock: 0 .. 1; lift: the ground height.
  function rainPoint([u, w, tip, shift], { zone: [size, height, streak], centre, clock, lift }, shelter) {
    const x = centre[0] + (fract(u - centre[0] / size) - .5) * size;
    const z = centre[2] + (fract(w - centre[2] / size) - .5) * size;
    let floorY = lift + rainFloor;
    for (let i = 0; i < shelter.count; i++) {
      const [bx, bz, top, packed] = shelter.data.subarray(i * 4, i * 4 + 4);
      const hx = Math.floor(packed / 2048) / 100, hz = (packed % 2048) / 100;
      if (Math.abs(x - bx) <= hx && Math.abs(z - bz) <= hz) floorY = Math.max(floorY, top);
    }
    const y = floorY + fract(shift - clock) * Math.max(lift + height - floorY, .25 * height);
    return [x + tip * streak * .12, y + tip * streak, z - tip * streak * .06];
  }

  // GAME-038-B B2: half-transparent water, riverbed and fish. All of it is 3D presentation: no simulation, no save.
  // Heights above the ground: the bed is the river layer (.020), fish swim at the middle, the surface is waterLevel.
  const riverBed = .02, waterLevel = .06;
  // Water looks the Owner picks from (surface opacity and how much the water tints the fish below; tuned together).
  const waterLooks = Object.freeze({
    light: Object.freeze({ opacity: .40, fade: .18 }),
    medium: Object.freeze({ opacity: .52, fade: .28 }),
    strong: Object.freeze({ opacity: .64, fade: .38 }),
  });
  const waterLook = "medium";
  const waterShallow = [.55, .78, .76], waterDeep = [.27, .53, .58];
  // Across the river (t = offset / halfWidth): the surface covers the bed bands (|t| < .96). Its outer rows slope down
  // to just above the bed and fade out, so a low camera sees no raised board at the bank.
  const waterRows = [-.96, -.80, -.45, 0, .45, .80, .96];
  const waterDepth = (t) => Math.abs(t) >= .96 ? 0 : 1 - (Math.abs(t) / .96) ** 2;

  // The water surface at ground 0 (the renderer lifts it): per vertex [x, y, z, deep], deep 0 at the bank .. 1 mid-river.
  function water(level = waterLevel) {
    const rows = waterRows.length;
    const out = [];
    const at = (x, t) => {
      const { center, halfWidth } = riverSection(x);
      return [x, Math.abs(t) >= .96 ? riverBed + .006 : level, center + halfWidth * t, waterDepth(t)];
    };
    for (let x = -110; x < 110; x += 1.6) {
      const next = Math.min(110, x + 1.6);
      for (let i = 0; i < rows - 1; i++) {
        const a = waterRows[i], b = waterRows[i + 1];
        out.push(...at(x, a), ...at(next, a), ...at(next, b), ...at(x, a), ...at(next, b), ...at(x, b));
      }
    }
    return new Float32Array(out);
  }

  // Fish (GAME-038-B B2). The look of every group comes from the landscape seed (fishStyles, golden snapshot,
  // fishVersion); when and where a group swims is presentation state of the renderer (fishStep), never saved.
  const fishVersion = 1;
  const fishTemplates = 4;
  const fishLength = .85;             // body length in world units at size 1 (Owner-tunable)
  const fishSpeed = [.42, .62];       // units per second, per group
  const fishWag = .10, fishSway = .04;
  const fishPeriod = 11.5, fishJitter = 1.75, fishLife = 9, fishGrow = 1;
  const fishReach = 45, fishSiteClear = 2.5;
  const fishLane = [-.54, -.40];      // group lane across the river (t), on the bank away from the water sites
  // Far cameras (the phone's default view is about twice as far as the desktop's) show the fish up to 1.7x larger so a
  // fish stays about 1/40 of the screen; at desktop distances and closer the size is exactly 1 (no giant near fish).
  const fishScaleFrom = 34, fishScaleMax = 1.7;
  const fishScale = (distance) => Math.min(fishScaleMax, Math.max(1, distance / fishScaleFrom));
  const fishPalette = [[.70, .73, .74], [.66, .58, .46], [.55, .63, .70], [.60, .62, .52], [.76, .74, .70]];
  const fishWarm = [.80, .62, .46];
  // One fish, nose at +.5 and tail at -.52 along x, its width along z; [x, y, z] with y in world units (a thin body).
  const fishModel = (() => {
    const N = [.50, 0, 0], HL = [.28, 0, .10], HR = [.28, 0, -.10], ML = [.05, 0, .14], MR = [.05, 0, -.14];
    const TL = [-.22, 0, .06], TR = [-.22, 0, -.06], P = [-.30, 0, 0], FL = [-.52, 0, .17], FR = [-.52, 0, -.17];
    const Q = [-.44, 0, 0], R1 = [.25, .010, 0], R2 = [-.05, .012, 0];
    const body = [[N, HL, R1], [N, R1, HR], [HL, ML, R1], [R1, ML, R2], [R1, R2, MR], [HR, R1, MR], [ML, TL, R2],
      [R2, TL, P], [R2, P, TR], [MR, R2, TR]];
    const fins = [[P, FL, Q], [P, Q, FR], [[.12, 0, .13], [-.02, -.002, .26], [0, 0, .13]], [[.12, 0, -.13], [0, 0, -.13], [-.02, -.002, -.26]]];
    const eyes = [[[.36, .006, .05], [.30, .006, .075], [.30, .006, .03]], [[.36, .006, -.05], [.30, .006, -.03], [.30, .006, -.075]]];
    return { body, fins, eyes };
  })();

  // Per vertex [x, y, z, tail weight, r, g, b, back, across, phase]: x and z already scaled by the fish's own size.
  function fishStyles(seed) {
    const pick = (template, member, purpose) => draw(seed, "fish", template * 16 + member, purpose);
    const data = [];
    const templates = [];
    for (let k = 0; k < fishTemplates; k++) {
      const count = 3 + Math.floor(pick(k, 15, 0) * 3);
      const speed = fishSpeed[0] + (fishSpeed[1] - fishSpeed[0]) * pick(k, 15, 1);
      const lane = fishLane[0] + (fishLane[1] - fishLane[0]) * pick(k, 15, 2);
      const from = data.length / 10;
      const members = [];
      for (let m = 0; m < count; m++) {
        const size = .85 + .3 * pick(k, m, 0);
        const back = m === 0 ? 0 : members[m - 1].back + .75 + .35 * pick(k, m, 1);
        const across = lane + (pick(k, m, 2) - .5) * .12;
        const phase = pick(k, m, 3) * tau;
        const base = pick(k, m, 4) < .12 ? fishWarm : fishPalette[Math.floor(pick(k, m, 5) * fishPalette.length)];
        const color = base.map((v, i) => Math.min(1, v * (.94 + .1 * pick(k, m, 6 + i))));
        members.push({ size, back, across, phase, color });
        const put = ([x, y, z], tint) => {
          const tail = Math.min(1, Math.max(0, (.05 - x) / .57)) ** 1.5;
          data.push(x * size, y, z * size, tail, ...tint, back, across, phase);
        };
        for (const [a, b, c] of fishModel.body) {
          for (const p of [a, b, c]) put(p, shade(color, p[1] > 0 ? .62 : 1.06));
        }
        for (const tri of fishModel.fins) for (const p of tri) put(p, shade(color, .92));
        for (const tri of fishModel.eyes) for (const p of tri) put(p, [.16, .15, .14]);
      }
      templates.push(Object.freeze({ from, count: data.length / 10 - from, members: Object.freeze(members), speed, lane }));
    }
    return { data: new Float32Array(data), templates: Object.freeze(templates) };
  }

  // Group k's start time (presentation seconds) and look. Starts are k periods apart with a per-group jitter, so the
  // gap between two groups is fishPeriod +- 2 fishJitter (8 .. 15 s) without any saved or accumulated schedule.
  const groupStart = (seed, k) => (k - .6) * fishPeriod + (draw(seed, "fishgroup", k, 0) * 2 - 1) * fishJitter;
  function fishGroup(seed, k, focus, styles) {
    const template = Math.floor(draw(seed, "fishgroup", k, 1) * fishTemplates);
    const { speed, members } = styles.templates[template];
    const dir = draw(seed, "fishgroup", k, 2) < .5 ? -1 : 1;
    const start = groupStart(seed, k);
    const run = speed * fishLife, trail = members[members.length - 1].back + fishLength;
    // The group swims through the focus at mid-life; the whole group (lead to last fish) stays within +-fishReach.
    let x0 = focus - dir * run / 2;
    const low = (x) => Math.min(x, x + dir * run) - (dir > 0 ? trail : 0);
    const high = (x) => Math.max(x, x + dir * run) + (dir < 0 ? trail : 0);
    const limit = fishReach - fishLength;
    if (low(x0) < -limit) x0 += -limit - low(x0);
    if (high(x0) > limit) x0 -= high(x0) - limit;
    return Object.freeze({ k, template, dir, x0, start, end: start + fishLife, speed });
  }

  // The renderer's fish schedule, one pure step per frame. state: { next, groups } (at most two live groups);
  // focus(): the river x the camera looks at, or null when no river is in view (then that group is skipped).
  function fishStep(state, { seed, clock, focus, styles }) {
    let next = state?.next ?? Math.max(1, Math.floor(clock / fishPeriod) - 1);
    const groups = (state?.groups ?? []).filter((group) => clock < group.end);
    while (groupStart(seed, next) <= clock) {
      if (clock < groupStart(seed, next) + fishLife) {
        const x = focus();
        if (x !== null) groups.push(fishGroup(seed, next, x, styles));
      }
      next++;
    }
    return { next, groups: groups.slice(-2) };
  }

  const riverSlope = (x) => 1.42 * .21 * Math.cos(x * .21) + .81 * .41 * Math.cos(x * .41 + 1.25);
  // Where fish member m of a group is at a clock (its centre; the fish shader moves it the same way), its heading and
  // its size factor (grows in and out over fishGrow seconds).
  function fishPoint(group, m, clock, styles) {
    const member = styles.templates[group.template].members[m];
    const age = clock - group.start;
    const x = group.x0 + group.dir * (group.speed * age - member.back);
    const { center, halfWidth } = riverSection(x);
    const across = member.across + fishSway * Math.sin(age * 1.3 + member.phase);
    const grow = Math.min(1, Math.max(0, age / fishGrow), Math.max(0, (fishLife - age) / fishGrow));
    return { x, z: center + across * halfWidth, heading: [group.dir, group.dir * riverSlope(x)], grow, size: member.size, across };
  }

  // The river x with the best score (camera depth w times 1 + 1.5 x its distance from the screen centre: near and
  // central, so the group is big and away from the near trees at the screen edges) among river points inside the
  // middle of the screen where a fish is at least minPixels long and that nothing hides (avoid: the eye and spheres
  // [x, y, z, radius] of the hive cells and tree crowns: a river point is hidden when the line from the eye to it passes
  // through a sphere); null when none.
  // matrix: the column-major view matrix of the renderer; halfHeight: half the drawing buffer height in pixels.
  function riverFocus(matrix, { lift = 0, halfHeight, minPixels = 5, avoid, scale: size = 1 }) {
    const m = matrix;
    const scale = Math.hypot(m[1], m[5], m[9]) * halfHeight;
    const hidden = (point) => avoid && avoid.spheres.some((sphere) => {
      const d = point.map((v, i) => v - avoid.eye[i]), c = [0, 1, 2].map((i) => sphere[i] - avoid.eye[i]);
      const t = (c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
      return t > 0 && t < 1 && Math.hypot(c[0] - t * d[0], c[1] - t * d[1], c[2] - t * d[2]) < sphere[3];
    });
    let best = null, bestScore = Infinity;
    for (let x = -fishReach + 1; x <= fishReach - 1; x += 1) {
      const z = riverSection(x).center, y = lift + (riverBed + waterLevel) / 2;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) continue;
      const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      const score = w * (1 + 1.5 * Math.max(Math.abs(cx), Math.abs(cy)));
      // The group swims about 2 either side of the focus: those ends must not be hidden either.
      if (score >= bestScore || Math.abs(cx) > .8 || Math.abs(cy) > .8 || fishLength * size * scale / w < minPixels ||
        [x - 2, x, x + 2].some((at) => hidden([at, y, riverSection(at).center]))) continue;
      best = x;
      bestScore = score;
    }
    return best;
  }

  // The crowns that can stand between the camera and the river, as spheres [x, y, z, radius] for riverFocus: the hive
  // tree's crowns (world coordinates) and the grove crowns (base layer, lifted to the ground).
  function fishCover(world, seed) {
    const crowns = world.tree.crowns.map(({ center, radii }) => [...center, Math.max(...radii)]);
    const groves = groveTrees(seed).map(({ x, z, height, reach }) => [x, world.ground + height * .62, z, Math.max(reach, height * .4)]);
    return crowns.concat(groves);
  }

  const landscape = Object.freeze({ terrain, groundField, base, baseParts, shapes, groveTrees, groveRange, bankRange, logSpots, near, nearParts, layer, layerVersions, baseOrder, closedSolids, flowers, clouds, rain, rainShelter, rainPoint, rainZone, rainAmount, rainDrops, shelterSlots, landscapeSeed, draw,
    water, waterLevel, riverBed, waterLooks, waterLook, waterShallow, waterDeep, fishStyles, fishVersion, fishStep, fishGroup, fishPoint, groupStart, riverFocus, riverSlope, fishScale, fishCover,
    fish: Object.freeze({ length: fishLength, wag: fishWag, sway: fishSway, period: fishPeriod, jitter: fishJitter, life: fishLife, grow: fishGrow, reach: fishReach, siteClear: fishSiteClear, lane: fishLane, speed: fishSpeed, scaleMax: fishScaleMax }),
    limits: Object.freeze({ plateInner, rimStart, plateRadius, mountainReach, mountainSink, bloomClear,
      bloomColours: Object.freeze([...bloomPalette, ...meadowPalette, bloomCentre, leafBase, leafTip, stemGreen, stamenTip]) }) });
  if (typeof module === "object") module.exports = landscape;
  else globalThis.HiveLandscape = landscape;
})();
