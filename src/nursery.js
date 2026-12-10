(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : HiveGrowth;
  const comb = typeof module === "object" ? require("./comb-walk.js") : CombWalk;
  const times = Object.freeze({ egg: 350, larva: 650, capped: 800, lay: 620, move: 60, pause: 30 });
  const lifetime = times.egg + times.larva + times.capped;
  // Four meals, one field-load each, spread across the larva stage. Not a biological model.
  const feedCount = 4;
  const feedGap = 120;
  const feedAmount = 6;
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
  const ageOf = (brood, tick) => tick - brood.bornAt - (brood.paused || 0);
  const stage = (brood, tick) => {
    const age = ageOf(brood, tick);
    return age < times.egg ? "egg" : age < times.egg + times.larva ? "larva" : "capped";
  };
  const cellFree = (state, index) => !state.stores[index] && !state.brood.some((young) => young.cell === index);
  const feedingDue = (young, tick) => {
    if (!young || (young.feeds || 0) >= feedCount) return false;
    const age = ageOf(young, tick);
    const gate = times.egg + (young.feeds || 0) * feedGap;
    return age >= gate && age < times.egg + times.larva;
  };

  function initial(tick, credit = false) {
    return {
      queen: { cell: 0, moveAt: tick + times.move, layAt: tick + 150, stayUntil: tick, credit, wait: null },
      brood: [], emergence: null,
    };
  }

  function blankYoung(cell, tick) {
    return { cell, bornAt: tick, feeds: 0, paused: 0 };
  }

  // Growth sits on the current meal until a real delivery increments feeds. Finished meals stay finished.
  function holdHungry(young, tick) {
    if (!Number.isInteger(young.feeds)) young.feeds = 0;
    if (!Number.isInteger(young.paused)) young.paused = 0;
    if (young.feeds >= feedCount) return;
    const gate = times.egg + young.feeds * feedGap;
    const age = ageOf(young, tick);
    if (age > gate && age < times.egg + times.larva) young.paused += age - gate;
  }

  function deliverFeed(young, tick, cargo) {
    if (!feedingDue(young, tick)) return false;
    const meal = (young.meal || 0) + cargo;
    if (meal < feedAmount) {
      young.meal = meal;
      return false;
    }
    delete young.meal;
    young.feeds = (young.feeds || 0) + 1;
    if (!Number.isInteger(young.paused)) young.paused = 0;
    return true;
  }

  function lay(state, record) {
    const { tick, queen, brood } = state;
    brood.push(blankYoung(queen.cell, tick));
    queen.layAt = tick + times.lay;
    queen.stayUntil = tick + times.pause;
    queen.moveAt = queen.stayUntil + times.move;
    queen.wait = null;
    record(state, "女王在蜂巢第 " + (queen.cell + 1) + " 格產下一顆卵。");
  }

  function step(state, makeWorker, record) {
    const { tick, queen, brood } = state;
    for (const young of brood) {
      if (!Number.isInteger(young.feeds)) young.feeds = 0;
      if (!Number.isInteger(young.paused)) young.paused = 0;
    }
    // A hungry larva no longer ages in lockstep, so a younger capped bee can emerge first.
    const ready = brood.filter((young) => ageOf(young, tick) >= lifetime);
    if (ready.length) {
      ready.sort((a, b) => a.bornAt - b.bornAt || a.cell - b.cell);
      const hatching = new Set(ready);
      state.brood = state.brood.filter((young) => !hatching.has(young));
      for (const newborn of ready) {
        state.bees.push(makeWorker(state));
        state.emergence = { cell: newborn.cell, tick };
        record(state, "封蓋打開，新工蜂羽化。蜂群現有 " + state.bees.length + " 隻工蜂。");
      }
    }
    const settle = () => { for (const young of state.brood) holdHungry(young, tick); };
    const finishCrawl = () => {
      const arrived = comb.arrivalPose(state.hive3d.cells, queen.crawl.to, queen.crawl);
      queen.cell = queen.crawl.to;
      if (arrived.fromCell === undefined) {
        delete queen.fromCell;
        delete queen.fromK;
      } else {
        queen.fromCell = arrived.fromCell;
        queen.fromK = arrived.fromK;
      }
      delete queen.crawl;
      queen.moveAt = tick + times.move;
    };
    if (queen.crawl) {
      const crawl = queen.crawl;
      if (crawl.elapsed >= crawl.steps) finishCrawl();
      else {
        crawl.elapsed++;
        if (crawl.elapsed >= crawl.steps) finishCrawl();
      }
      return settle();
    }
    if (tick < queen.stayUntil) return settle();

    if (queen.wait) {
      const carrying = state.bees.some((bee) => bee.phase === "haul" && bee.haul?.role === "queen" && bee.haul.picked);
      // A store or brood landing on the chosen cell cancels the wait. Honey already picked up is resolved by that hauler.
      if (!cellFree(state, queen.cell) && !carrying) {
        queen.wait = null;
        queen.moveAt = Math.min(queen.moveAt, tick);
      } else if (queen.wait) return settle();
    }

    const eligible = tick >= queen.layAt && state.cells.length > 1 && state.brood.length < limit(state.cells.length)
      && state.bees.length + state.brood.length < capacity(state);
    if (eligible && cellFree(state, queen.cell)) {
      if (queen.credit) {
        queen.credit = false;
        lay(state, record);
      } else {
        // Lock this cell. Do not spend honey and do not roll a new cell while the meal is outstanding.
        queen.wait = { need: cost(state), got: 0 };
      }
      return settle();
    }

    if (tick < queen.moveAt) return settle();
    const cells = state.hive3d.cells;
    const neighborKeys = new Set(space.adjacent(cells[queen.cell]).map(space.key));
    const neighbors = [];
    cells.forEach((cell, index) => {
      if (neighborKeys.has(space.key(cell))) neighbors.push(index);
    });
    const vacant = eligible ? neighbors.filter((index) => cellFree(state, index)) : [];
    const choices = vacant.length ? vacant : neighbors;
    if (!choices.length) {
      queen.moveAt = tick + times.move;
      return settle();
    }
    const offset = Math.floor(tick / times.move) + (state.hive3d.seed % 97) + queen.cell;
    const ordered = [...choices.slice(offset % choices.length), ...choices.slice(0, offset % choices.length)];
    const dest = eligible && !vacant.length ? nextVacant(cells, queen.cell, ordered, (index) => cellFree(state, index)) ?? ordered[0] : ordered[0];
    const from = comb.workPose(queen.cell);
    const walk = comb.plan(cells, from, dest);
    if (walk.steps <= 0) {
      queen.cell = dest;
      queen.moveAt = tick + times.move;
    } else {
      queen.crawl = { to: dest, elapsed: 0, from: walk.from, steps: walk.steps, legs: walk.legs };
    }
    settle();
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

  const nursery = Object.freeze({
    initial, step, lay, stage, ageOf, cellFree, feedingDue, deliverFeed, holdHungry,
    times, lifetime, capacity, cost, limit, maxWorkers, feedCount, feedGap, feedAmount,
  });
  if (typeof module === "object") module.exports = nursery;
  else globalThis.Nursery = nursery;
})();
