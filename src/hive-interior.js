(() => {
  "use strict";

  const colony = typeof module === "object" ? require("./colony.js") : Colony;
  // Drawing cap only. The simulation still tracks every worker.
  const renderCap = 36;
  const hopTicks = 32;
  const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

  function neighborIndexes(cell, cells, keys) {
    const found = [];
    for (const [dq, dr] of directions) {
      const index = keys.get((cell.q + dq) + "," + (cell.r + dr) + "," + cell.layer);
      if (index !== undefined) found.push(index);
    }
    return found;
  }

  // Resting workers are the house pool. Their stroll is derived from id, seed and tick.
  function actors(state, layer, frame = 0, cap = renderCap) {
    const cells = state.hive3d.cells;
    if (!cells.length) return [];
    const keys = new Map(cells.map((cell, index) => [cell.q + "," + cell.r + "," + cell.layer, index]));
    const visible = [];
    for (const bee of state.bees) {
      if (bee.phase !== "rest") continue;
      const anchor = Math.floor(colony.lifeDraw(state.hive3d.seed, bee.id, 0x24c1ab) * cells.length) % cells.length;
      const home = cells[anchor];
      if (home.layer !== layer) continue;
      const neighbors = neighborIndexes(home, cells, keys);
      const clock = state.tick + frame;
      const trip = Math.floor(clock / (hopTicks * 2));
      const destIndex = neighbors.length
        ? neighbors[Math.floor(colony.lifeDraw(state.hive3d.seed, bee.id, trip + 1) * neighbors.length) % neighbors.length]
        : anchor;
      const local = (clock % (hopTicks * 2)) / hopTicks;
      const mix = local <= 1 ? local : 2 - local;
      const there = cells[destIndex];
      const from = colony.cellCenter(home);
      const to = colony.cellCenter(there);
      const shift = ((bee.id % 5) - 2) * 3.5;
      visible.push({
        id: bee.id,
        layer: home.layer,
        from: anchor,
        to: destIndex,
        x: from.x + (to.x - from.x) * mix + shift,
        y: from.y + (to.y - from.y) * mix,
      });
    }
    visible.sort((a, b) => a.id - b.id);
    return visible.slice(0, cap);
  }

  function draw(ctx, state, layer, frame = 0) {
    const marks = actors(state, layer, frame);
    const sprite = globalThis.HiveContents && globalThis.HiveContents.bee;
    if (!sprite) return marks;
    for (const mark of marks) {
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.scale(12, 12);
      sprite(ctx, false);
      ctx.restore();
    }
    return marks;
  }

  const interior = Object.freeze({ actors, draw, renderCap, hopTicks });
  if (typeof module === "object") module.exports = interior;
  else globalThis.HiveInterior = interior;
})();
