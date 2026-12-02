(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : HiveGrowth;
  const corner = Array.from({ length: 6 }, (_, i) => {
    const angle = Math.PI / 6 + i * Math.PI / 3;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const directions = [[0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0]];
  const depth = .18;
  const half = .49;
  const halfX = Math.sqrt(3) / 2;

  function entrance(cells) {
    // The founding cell pins the lane. Unrelated growth cannot move the opening.
    let cell = cells[0];
    for (const candidate of cells) {
      if (candidate.r === 0 && candidate.layer === 0 && candidate.q < cell.q) cell = candidate;
    }
    const x = space.center(cell)[0] - halfX;
    return { cell: space.key(cell), x, y: 0, z: 0, halfY: .215, halfZ: .28,
      point: [x + .075, 0, 0], outward: [-1, 0, 0], depth };
  }

  function create(cells, growFrom = cells.length, portal = entrance(cells)) {
    const occupied = new Set(cells.map(space.key));
    const data = [];
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let exposed = 0, openings = 0;
    const tint = (rgb, light) => rgb.map((v) => Math.min(1, v * light));

    cells.forEach((cell, index) => {
      const id = space.key(cell);
      const origin = space.center(cell);
      origin.forEach((n, axis) => {
        const pad = [.99, .545, 1.03][axis];
        min[axis] = Math.min(min[axis], n - pad);
        max[axis] = Math.max(max[axis], n + pad);
      });
      const [ox, oy, oz] = origin;
      const variation = .96 + ((cell.q * 13 + cell.r * 7 + cell.layer * 19) & 7) * .009;
      const mark = Number(index >= growFrom);
      function triangle(a, b, c, color) {
        for (const p of [a, b, c]) data.push(...p, ...color, ...origin, mark);
      }
      function quad(a, b, c, d, color) {
        triangle(a, b, c, color);
        triangle(a, c, d, color);
      }
      const edge = (i, y, scale = 1) => {
        const [x, z] = corner[i % 6];
        return [ox + x * scale, oy + y, oz + z * scale];
      };
      for (const sign of [-1, 1]) {
        if (occupied.has(space.key({ ...cell, layer: cell.layer + sign }))) continue;
        exposed++;
        const outerY = sign * half, innerY = sign * (half + .027);
        const light = variation * (sign > 0 ? 1 : .76);
        for (let i = 0; i < 6; i++) {
          quad(edge(i, outerY), edge(i + 1, outerY), edge(i + 1, innerY, .80), edge(i, innerY, .80),
            tint([.93, .67, .31], light * (.96 + .06 * Math.cos(i))));
          triangle([ox, oy + innerY, oz], edge(i, innerY, .80), edge(i + 1, innerY, .80),
            tint([.99, .77, .40], light));
        }
      }
      directions.forEach(([q, r], i) => {
        if (occupied.has(space.key({ q: cell.q + q, r: cell.r + r, layer: cell.layer }))) return;
        exposed++;
        const color = tint([.86, .56, .24], variation * (.95 + .12 * Math.cos(i + 1.1)));
        if (i === 2 && id === portal.cell) {
          openings++;
          const { x, y, z, halfY, halfZ } = portal;
          const left = z - .5, right = z + .5, bottom = y - half, top = y + half;
          const u = z - halfZ, v = z + halfZ, low = y - halfY, high = y + halfY;
          const panel = (px, a, b, c, d, ink) => quad([px, c, a], [px, c, b], [px, d, b], [px, d, a], ink);
          panel(x, left, right, bottom, low, color);
          panel(x, left, right, high, top, tint(color, 1.14));
          panel(x, left, u, low, high, color);
          panel(x, v, right, low, high, color);
          panel(x + depth, u, v, low, high, [.20, .116, .064]);
          quad([x, low, u], [x, low, v], [x + depth, low, v], [x + depth, low, u], [.62, .38, .16]);
          quad([x, high, u], [x, high, v], [x + depth, high, v], [x + depth, high, u], [.47, .27, .12]);
          for (const side of [u, v]) {
            quad([x, low, side], [x, high, side], [x + depth, high, side], [x + depth, low, side], [.51, .29, .12]);
          }
          quad([x - .11, low, u - .06], [x - .11, low, v + .06], [x, low, v + .06], [x, low, u - .06],
            [.98, .70, .31]);
          return;
        }
        quad(edge(i, -half), edge(i + 1, -half), edge(i + 1, half), edge(i, half), color);
        // Shallow ridges pick out the wax seams without cutting holes into the walls.
        const band = (j, y) => edge(j, y, 1.012);
        quad(band(i, .31), band(i + 1, .31), band(i + 1, .385), band(i, .385), tint(color, 1.16));
      });
    });
    const center = min.map((v, i) => (v + max[i]) / 2);
    return { data: new Float32Array(data), center, radius: Math.hypot(...max.map((v, i) => v - center[i])),
      exposed, openings };
  }

  const shell = Object.freeze({ entrance, create });
  if (typeof module === "object") module.exports = shell;
  else globalThis.HiveShell = shell;
})();
