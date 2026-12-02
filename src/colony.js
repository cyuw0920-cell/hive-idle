(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : globalThis.HiveGrowth;
  const nursery = typeof module === "object" ? require("./nursery.js") : Nursery;
  const maxCells = 96;
  const settings = Object.freeze({
    stepMs: 100, width: 900, height: 500, hexRadius: 32, hiveRadius: 6,
    flowerCapacity: 18, regenTicks: 50,
    load: 6, gatheringTicks: 10, restTicks: 8, flightSpeed: 105,
    expansionBaseCost: 18, expansionIncrement: 8,
  });
  const flowerSites = [
    [202, 258, "杏黃花"], [318, 91, "薰衣花"], [579, 94, "粉桃花"],
    [697, 222, "藍鈴花"], [598, 410, "杏黃花"], [280, 402, "粉桃花"],
  ].map(([x, y, name]) => Object.freeze({ x, y, name }));
  const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  const radius = ({ q, r }) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  const cellKey = ({ q, r }) => q + "," + r;
  const home = Object.freeze({ x: settings.width / 2, y: settings.height / 2 });
  // Pointy-top axial coordinates share complete edges at these spacings.
  const cellCenter = ({ q, r }) => ({
    x: home.x + settings.hexRadius * Math.sqrt(3) * (q + r / 2),
    y: home.y + settings.hexRadius * 1.5 * r,
  });
  const sites = [{ q: 0, r: 0 }];
  const visited = new Set(sites.map(cellKey));
  for (const cell of sites) {
    for (const [dq, dr] of directions) {
      const next = { q: cell.q + dq, r: cell.r + dr };
      const key = cellKey(next);
      if (radius(next) > settings.hiveRadius || visited.has(key)) continue;
      visited.add(key);
      sites.push(next);
    }
  }
  const flightTicks = flowerSites.map(({ x, y }) =>
    Math.ceil(Math.hypot(x - home.x, y - home.y) / (settings.flightSpeed * settings.stepMs / 1000)));
  const phaseTicks = (phase, target) => ({
    rest: settings.restTicks, outbound: flightTicks[target], gather: settings.gatheringTicks,
    inbound: flightTicks[target],
  })[phase];
  const worker = () => ({ phase: "rest", elapsed: 0, target: null, cargo: 0 });
  function expansionCost(state) {
    const count = state.cells.length;
    if (count < 19) return settings.expansionBaseCost + settings.expansionIncrement * (count - 1);
    const extra = count - 19;
    return 240 + extra * 14 + Math.floor(extra * extra / 4);
  }

  const buildDelay = (count) => count < 19 ? 120 : 750 + Math.floor((count - 19) / 8) * 100;

  function stageTwo(tick, count, credit = false) {
    return { ...nursery.initial(tick, credit), buildAt: tick + buildDelay(count) };
  }

  function initialState(seed) {
    return {
      tick: 0, nectar: 0, delivered: 0, cells: [{ ...sites[0] }],
      hive3d: space.layoutForCount(1, seed),
      bees: [worker()], flowers: flowerSites.map(() => ({ nectar: settings.flowerCapacity, regen: 0 })),
      ...stageTwo(0, 1), nextFlower: 0,
      events: [{ tick: 0, text: "第一隻工蜂在蜂巢安家。" }],
    };
  }

  function record(state, text) {
    state.events.unshift({ tick: state.tick, text });
    state.events.length = Math.min(state.events.length, 12);
  }

  function chooseFlower(state, claims) {
    let best = null;
    let bestScore = 0;
    for (let offset = 0; offset < flowerSites.length; offset++) {
      const index = (state.nextFlower + offset) % flowerSites.length;
      const available = state.flowers[index].nectar - claims[index] * settings.load;
      const score = Math.min(available, settings.load);
      if (score <= bestScore) continue;
      best = index;
      bestScore = score;
    }
    return best;
  }

  function step(state) {
    state.tick++;
    for (const flower of state.flowers) {
      if (flower.nectar === settings.flowerCapacity) continue;
      flower.regen++;
      if (flower.regen >= settings.regenTicks) {
        flower.nectar++;
        flower.regen = 0;
      }
    }

    const claims = flowerSites.map(() => 0);
    for (const bee of state.bees) {
      if (bee.phase === "outbound" || bee.phase === "gather") claims[bee.target]++;
    }
    for (const bee of state.bees) {
      bee.elapsed++;
      if (bee.elapsed < phaseTicks(bee.phase, bee.target)) continue;
      bee.elapsed = 0;
      switch (bee.phase) {
        case "rest": {
          const target = chooseFlower(state, claims);
          if (target === null) break;
          claims[target]++;
          state.nextFlower = (target + 1) % flowerSites.length;
          bee.target = target;
          bee.phase = "outbound";
          break;
        }
        case "outbound":
          bee.phase = "gather";
          break;
        case "gather": {
          const flower = state.flowers[bee.target];
          claims[bee.target]--;
          bee.cargo = Math.min(settings.load, flower.nectar);
          flower.nectar -= bee.cargo;
          bee.phase = "inbound";
          break;
        }
        case "inbound":
          state.nectar += bee.cargo;
          state.delivered += bee.cargo;
          if (bee.cargo > 0) record(state, "工蜂帶回 " + bee.cargo + " 滴花蜜。");
          Object.assign(bee, worker());
          break;
      }
    }

    const cost = expansionCost(state);
    if (state.cells.length < maxCells && state.tick >= state.buildAt && state.nectar >= cost) {
      const nextCell = sites[state.cells.length];
      space.appendCell(state.hive3d);
      state.nectar -= cost;
      state.cells.push({ ...nextCell });
      state.buildAt = state.tick + buildDelay(state.cells.length);
      record(state, "蜂群用 " + cost + " 滴花蜜擴建了第 " + state.cells.length + " 格蜂巢。");
    }
    nursery.step(state, worker, record);
  }

  function advance(state, ticks) {
    for (let i = 0; i < ticks; i++) step(state);
    return state;
  }

  function beePosition(bee, frame = 0) {
    if (bee.target === null) return { ...home, left: false };
    const { x, y } = flowerSites[bee.target];
    const ratio = Math.min(1, (bee.elapsed + frame) / phaseTicks(bee.phase, bee.target));
    const progress = bee.phase === "outbound" ? ratio : bee.phase === "inbound" ? 1 - ratio : 1;
    return {
      x: home.x + (x - home.x) * progress,
      y: home.y + (y - home.y) * progress - 25 * Math.sin(Math.PI * progress),
      left: bee.phase === "inbound" ? x > home.x : x < home.x,
    };
  }

  const colony = Object.freeze({
    settings, flowerSites, home, maxCells, hiveSite: (index) => sites[index], cellCenter, cellKey, radius, phaseTicks,
    capacity: nursery.capacity, expansionCost, buildDelay, stageTwo, initialState, advance, beePosition,
  });
  if (typeof module === "object") module.exports = colony;
  else globalThis.Colony = colony;
})();
