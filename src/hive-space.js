(() => {
  "use strict";

  // q and r are axial coordinates. The signed layer axis is perpendicular to the hexagonal plane.
  const neighbors = [
    [1, 0, 0], [0, 1, 0], [-1, 1, 0], [-1, 0, 0], [0, -1, 0], [1, -1, 0],
    [0, 0, 1], [0, 0, -1],
  ];
  const key = ({ q, r, layer }) => q + "," + r + "," + layer;
  const center = ({ q, r, layer }) => [Math.sqrt(3) * (q + r / 2), layer * .98, r * 1.5];
  const adjacent = (cell) => neighbors.map(([q, r, layer]) =>
    ({ q: cell.q + q, r: cell.r + r, layer: cell.layer + layer }));

  const legacySeed = 424242;
  const nextRandom = (value) => (Math.imul(value, 1664525) + 1013904223) >>> 0;

  function create(seed, existing) {
    const cells = [];
    const occupied = new Set();
    const frontier = new Map();
    const layerSizes = new Map();
    let randomState = seed >>> 0;

    function add(cell) {
      Object.freeze(cell);
      const id = key(cell);
      occupied.add(id);
      frontier.delete(id);
      cells.push(cell);
      layerSizes.set(cell.layer, (layerSizes.get(cell.layer) ?? 0) + 1);
      for (const neighbor of adjacent(cell)) {
        const candidate = key(neighbor);
        if (occupied.has(candidate)) continue;
        const earlier = frontier.get(candidate);
        if (earlier) earlier.contacts++;
        else frontier.set(candidate, { cell: neighbor, contacts: 1 });
      }
      return cell;
    }

    function grow() {
      const choices = [];
      let total = 0;
      for (const { cell, contacts } of frontier.values()) {
        const distanceSquared = cell.q ** 2 + cell.r ** 2 + cell.q * cell.r + cell.layer ** 2;
        let weight = contacts ** 1.65 / (1 + .18 * distanceSquared);
        if (cells.length >= 19) {
          const tipLimit = Math.cbrt(cells.length) * 1.65;
          if (contacts === 1 && distanceSquared > tipLimit ** 2) continue;
          const vertical = Number(occupied.has(key({ ...cell, layer: cell.layer - 1 }))) +
            Number(occupied.has(key({ ...cell, layer: cell.layer + 1 })));
          const density = layerSizes.get(cell.layer) ?? 0;
          weight *= (1 + .34 * vertical) / ((1 + density * .064) * (1 + distanceSquared * .033));
        }
        total += weight;
        choices.push({ cell, total });
      }
      randomState = nextRandom(randomState);
      const draw = randomState / 4294967296 * total;
      // A legal but unusually sparse imported hive can have no weighted boundary near its core.
      return add(choices.length ? choices.find((choice) => choice.total > draw).cell : frontier.values().next().value.cell);
    }

    if (existing) {
      existing.forEach((cell, index) => {
        add({ ...cell });
        if (index > 0) randomState = nextRandom(randomState);
      });
    } else {
      add({ q: 0, r: 0, layer: 0 });
    }
    return { cells, grow };
  }

  function layoutForCount(count, seed = legacySeed) {
    const hive = create(seed);
    while (hive.cells.length < count) hive.grow();
    return { seed, cells: hive.cells };
  }

  function appendCell(layout) {
    // Replay the frontier and PRNG cursor from saved coordinates without choosing old positions again.
    const hive = create(layout.seed, layout.cells);
    layout.cells.push(hive.grow());
  }

  function validLayout(layout, count) {
    if (!layout || !Number.isInteger(layout.seed) || layout.seed < 0 || layout.seed > 0xffffffff ||
        !Array.isArray(layout.cells) || layout.cells.length !== count || count < 1) return false;
    const occupied = new Set();
    for (const cell of layout.cells) {
      if (!cell || ![cell.q, cell.r, cell.layer].every(Number.isSafeInteger)) return false;
      const id = key(cell);
      if (occupied.has(id)) return false;
      if (occupied.size ? !adjacent(cell).some((neighbor) => occupied.has(key(neighbor))) : id !== "0,0,0") {
        return false;
      }
      occupied.add(id);
    }
    return true;
  }

  const growth = Object.freeze({ create, key, center, adjacent, layoutForCount, appendCell, validLayout });
  if (typeof module === "object") module.exports = growth;
  else globalThis.HiveGrowth = growth;
})();
