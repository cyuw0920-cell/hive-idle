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

  function anchorIndex(state, id) {
    const count = state.hive3d.cells.length;
    return Math.floor(colony.lifeDraw(state.hive3d.seed, id, 0x24c1ab) * count) % count;
  }

  // Resting workers stroll. Fanners move from that same anchor to the cell they are actually fanning.
  function actors(state, layer, frame = 0, cap = renderCap) {
    const cells = state.hive3d.cells;
    if (!cells.length) return [];
    const keys = new Map(cells.map((cell, index) => [cell.q + "," + cell.r + "," + cell.layer, index]));
    const water = [];
    const fanning = [];
    let entrance;
    const hauling = [];
    const resting = [];
    for (const bee of state.bees) {
      if (bee.phase === "unload" || bee.phase === "receive") {
        if (entrance === undefined) {
          const shell = typeof module === "object" ? require("./hive-shell.js") : HiveShell;
          const portal = shell.entrance(cells).cell;
          entrance = cells.findIndex(({ q, r, layer }) => [q, r, layer].join(",") === portal);
        }
        const goal = cells[Math.max(0, entrance)];
        if (goal.layer !== layer) continue;
        const to = colony.cellCenter(goal);
        const from = colony.cellCenter(cells[anchorIndex(state, bee.id)]);
        const progress = bee.phase === "receive" ? Math.min(1, (bee.elapsed + frame) / colony.receiveTicks) : 1;
        water.push({ id: bee.id, layer, cell: entrance, waterPhase: bee.phase,
          heldWater: bee.heldWater || 0, waterCargo: bee.phase === "unload" ? bee.cargo : 0,
          x: from.x + (to.x - from.x) * progress + (bee.phase === "receive" ? 8 : -8),
          y: from.y + (to.y - from.y) * progress + (bee.id % 5 - 2) * 3 });
      } else if (bee.phase === "haul") {
        const goal = cells[bee.cell];
        if (!goal) continue;
        const origin = bee.haul.picked ? bee.haul.source : anchorIndex(state, bee.id);
        const home = cells[origin];
        const travel = colony.haulTravel(state, bee);
        const mix = travel <= 0 ? 1 : Math.min(1, (bee.elapsed + frame) / travel);
        const from = colony.cellCenter(home || goal);
        const to = colony.cellCenter(goal);
        if ((mix < 0.5 ? home.layer : goal.layer) !== layer) continue;
        hauling.push({
          id: bee.id, layer, cell: bee.cell, fanning: false, carrying: bee.cargo > 0,
          haul: bee.haul.role, source: bee.haul.source, target: bee.haul.target, picked: bee.haul.picked,
          from: origin, to: bee.cell,
          x: from.x + (to.x - from.x) * mix,
          y: from.y + (to.y - from.y) * mix,
        });
      } else if (bee.phase === "fan") {
        const goal = cells[bee.cell];
        if (!goal || goal.layer !== layer) continue;
        const origin = anchorIndex(state, bee.id);
        const home = cells[origin];
        const travel = colony.interiorTravel(state, bee.id, bee.cell);
        const mix = travel <= 0 ? 1 : Math.min(1, (bee.elapsed + frame) / travel);
        const from = colony.cellCenter(home);
        const to = colony.cellCenter(goal);
        fanning.push({
          id: bee.id, layer, cell: bee.cell, fanning: mix >= 1, from: origin, to: bee.cell,
          x: from.x + (to.x - from.x) * mix,
          y: from.y + (to.y - from.y) * mix,
        });
      } else if (bee.phase === "rest") {
        const anchor = anchorIndex(state, bee.id);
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
        resting.push({
          id: bee.id, layer: home.layer, cell: anchor, fanning: false, from: anchor, to: destIndex,
          x: from.x + (to.x - from.x) * mix + shift,
          y: from.y + (to.y - from.y) * mix,
        });
      }
    }
    const held = new Map(state.bees.filter((bee) => bee.heldWater).map((bee) => [bee.id, bee.heldWater]));
    for (const mark of [...fanning, ...hauling, ...resting]) mark.heldWater = held.get(mark.id) || 0;
    fanning.sort((a, b) => a.id - b.id);
    hauling.sort((a, b) => a.id - b.id);
    resting.sort((a, b) => a.id - b.id);
    return [...water, ...fanning, ...hauling, ...resting].slice(0, cap);
  }

  function draw(ctx, state, layer, frame = 0) {
    const marks = actors(state, layer, frame);
    const sprite = globalThis.HiveContents && globalThis.HiveContents.bee;
    if (!sprite) return marks;
    for (const mark of marks) {
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.scale(12, 12);
      if (mark.carrying) {
        ctx.fillStyle = "#f39c12";
        ctx.beginPath();
        ctx.arc(0.34, 0.28, 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
      if (mark.fanning) {
        ctx.strokeStyle = "#fff6c2cc";
        ctx.lineWidth = 0.08;
        ctx.beginPath();
        ctx.arc(-0.15, -0.35, 0.42, Math.PI * 1.05, Math.PI * 1.75);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0.2, -0.35, 0.42, Math.PI * 1.25, Math.PI * 1.95);
        ctx.stroke();
      }
      sprite(ctx, false);
      if (mark.heldWater || mark.waterCargo || mark.waterPhase === "receive") {
        ctx.fillStyle = mark.waterCargo ? "#33c9ef" : mark.heldWater ? "#72deff" : "#d1f7ff";
        ctx.beginPath();
        ctx.arc(.43, .30, .17, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.restore();
    }
    return marks;
  }

  const interior = Object.freeze({ actors, draw, renderCap, hopTicks });
  if (typeof module === "object") module.exports = interior;
  else globalThis.HiveInterior = interior;
})();
