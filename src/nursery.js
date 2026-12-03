(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : HiveGrowth;
  const times = Object.freeze({ egg: 350, larva: 650, capped: 800, lay: 620, move: 60, pause: 30 });
  const lifetime = times.egg + times.larva + times.capped;
  const legacyCells = 96;
  const legacyWorkers = 120;
  const limit = (count) => Math.min(6, 1 + Math.floor(count / 7));
  const scaled = (count) => count < 19
    ? Math.max(2, Math.floor(count * 1.8 + 2))
    : 40 + Math.floor((count - 19) * 1.25);
  // Keep the old 120 ceiling through 96 cells, then continue the same post-19 slope.
  const maxWorkers = legacyWorkers + scaled(192) - scaled(legacyCells);
  const capacity = (state) => {
    const count = state.cells.length;
    const grown = scaled(count);
    if (count <= legacyCells) return Math.min(legacyWorkers, grown);
    return Math.min(maxWorkers, legacyWorkers + grown - scaled(legacyCells));
  };
  const cost = (state) => 12 + Math.floor(state.bees.length * 1.5);
  const stage = (brood, tick) => {
    const age = tick - brood.bornAt;
    return age < times.egg ? "egg" : age < times.egg + times.larva ? "larva" : "capped";
  };

  function initial(tick, credit = false) {
    return {
      queen: { cell: 0, moveAt: tick + times.move, layAt: tick + 150, stayUntil: tick, credit },
      brood: [], emergence: null,
    };
  }

  function step(state, makeWorker, record, stock) {
    const { tick, queen, brood } = state;
    // Preserve the newest emergence briefly so both presenters can show the same event.
    while (brood.length && tick - brood[0].bornAt >= lifetime) {
      const newborn = brood.shift();
      state.bees.push(makeWorker(state));
      state.emergence = { cell: newborn.cell, tick };
      record(state, "封蓋打開，新工蜂羽化。蜂群現有 " + state.bees.length + " 隻工蜂。");
    }
    if (tick < queen.stayUntil) return;

    const available = (index) => !state.stores[index] && !brood.some((young) => young.cell === index);
    const price = cost(state);
    const canLay = tick >= queen.layAt && state.cells.length > 1 && brood.length < limit(state.cells.length)
      && state.bees.length + brood.length < capacity(state) && (queen.credit || stock.summary(state).honey >= price);
    if (canLay && available(queen.cell)) {
      if (queen.credit) queen.credit = false;
      else if (!stock.spend(state, price)) return;
      brood.push({ cell: queen.cell, bornAt: tick });
      queen.layAt = tick + times.lay;
      queen.stayUntil = tick + times.pause;
      queen.moveAt = queen.stayUntil + times.move;
      record(state, "女王在蜂巢第 " + (queen.cell + 1) + " 格產下一顆卵。");
      return;
    }

    if (tick < queen.moveAt) return;
    queen.moveAt = tick + times.move;
    const cells = state.hive3d.cells;
    const neighborKeys = new Set(space.adjacent(cells[queen.cell]).map(space.key));
    const neighbors = [];
    cells.forEach((cell, index) => {
      if (neighborKeys.has(space.key(cell))) neighbors.push(index);
    });
    const vacant = canLay ? neighbors.filter(available) : [];
    const choices = vacant.length ? vacant : neighbors;
    if (choices.length) {
      const offset = Math.floor(tick / times.move) + (state.hive3d.seed % 97) + queen.cell;
      const ordered = [...choices.slice(offset % choices.length), ...choices.slice(0, offset % choices.length)];
      queen.cell = canLay && !vacant.length ? nextVacant(cells, queen.cell, ordered, available) ?? ordered[0] : ordered[0];
    }
  }

  function nextVacant(cells, current, neighbors, available) {
    const indexes = new Map(cells.map((cell, i) => [space.key(cell), i]));
    const visited = new Set([current, ...neighbors]);
    const queue = neighbors.map((index) => ({ index, first: index }));
    for (const { index, first } of queue) {
      if (available(index)) return first;
      for (const key of space.adjacent(cells[index]).map(space.key)) {
        const adjacent = indexes.get(key);
        if (adjacent === undefined || visited.has(adjacent)) continue;
        visited.add(adjacent);
        queue.push({ index: adjacent, first });
      }
    }
    return null;
  }

  const nursery = Object.freeze({ initial, step, stage, times, lifetime, capacity, cost, limit, maxWorkers });
  if (typeof module === "object") module.exports = nursery;
  else globalThis.Nursery = nursery;
})();
