(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : globalThis.HiveGrowth;
  const nursery = typeof module === "object" ? require("./nursery.js") : Nursery;
  const weather = typeof module === "object" ? require("./weather.js") : HiveWeather;
  const storage = typeof module === "object" ? require("./hive-storage.js") : HiveStorage;
  const maxCells = 192;
  const settings = Object.freeze({
    stepMs: 100, width: 900, height: 500, hexRadius: 32, hiveRadius: 8,
    flowerCapacity: 18, regenTicks: 50,
    load: 6, gatheringTicks: 10, restTicks: 8, flightSpeed: 105,
    expansionBaseCost: 18, expansionIncrement: 8,
  });
  const flowerSites = [
    [202, 258, "杏黃花"], [318, 91, "薰衣花"], [579, 94, "粉桃花"],
    [697, 222, "藍鈴花"], [598, 410, "杏黃花"], [280, 402, "粉桃花"],
  ].map(([x, y, name]) => Object.freeze({ x, y, name }));
  // Keep flower target IDs stable. The appended IDs identify water trips in saved workers.
  const waterSites = Object.freeze([205, 410, 644].map((x, i) =>
    Object.freeze({ x, y: 42 + i * 9 })));
  const tripSites = [...flowerSites, ...waterSites];
  const isWaterTarget = (target) => target >= flowerSites.length;
  const waterLoad = 4;
  const waterUseTicks = 120;
  const waterCapacity = (workers) => Math.max(12, 2 * workers);
  const lowWater = (workers) => Math.floor(waterCapacity(workers) / 2);
  const initialWater = (workers) => Math.ceil(waterCapacity(workers) * 2 / 3);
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
  const flightTicks = tripSites.map(({ x, y }) =>
    Math.ceil(Math.hypot(x - home.x, y - home.y) / (settings.flightSpeed * settings.stepMs / 1000)));
  const phaseTicks = (phase, target) => ({
    rest: settings.restTicks, outbound: flightTicks[target], gather: isWaterTarget(target) ? 16 : settings.gatheringTicks,
    inbound: flightTicks[target],
  })[phase];
  // Beside the cell counts as arrived, so a neighbor starts fanning with no extra wait.
  function interiorTravel(state, id, cellIndex) {
    const cells = state.hive3d.cells;
    if (!cells.length || !Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= cells.length) return 0;
    const anchor = Math.floor(lifeDraw(state.hive3d.seed, id, 0x24c1ab) * cells.length) % cells.length;
    const homeCell = cells[anchor];
    const goal = cells[cellIndex];
    const hex = Math.max(
      Math.abs(homeCell.q - goal.q),
      Math.abs(homeCell.r - goal.r),
      Math.abs(homeCell.q + homeCell.r - goal.q - goal.r),
    );
    return Math.max(0, hex + Math.abs(homeCell.layer - goal.layer) * 2 - 1);
  }
  const worker = () => ({ phase: "rest", elapsed: 0, target: null, cargo: 0 });
  const ticksPerDay = 120_000 / settings.stepMs;
  const minLifeTicks = 30 * ticksPerDay;
  const maxLifeTicks = 60 * ticksPerDay;
  const speeds = Object.freeze([1, 2, 4]);

  function lifeDraw(seed, id, salt) {
    let value = seed ^ (id >>> 0) ^ Math.imul(Math.floor(id / 0x100000000), 0x9e3779b9) ^ salt;
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
  }

  function newWorker(state) {
    const id = state.nextWorkerId++;
    const seed = state.hive3d.seed;
    const draw = (lifeDraw(seed, id, 0x61c88647) + lifeDraw(seed, id, 0xb5297a4d)) / 2;
    const lifespanTicks = minLifeTicks + Math.round(draw * (maxLifeTicks - minLifeTicks));
    return { ...worker(), id, bornAt: state.tick, lifespanTicks };
  }

  function seedWorkerHistory(state) {
    state.nextWorkerId = 1;
    state.speed = 1;
    state.pendingMs = 0;
    const count = state.bees.length;
    state.bees = state.bees.map((bee, index) => {
      const { id, lifespanTicks } = newWorker(state);
      // Stagger remaining lives across 15–30 days while preserving each trip.
      const offset = lifeDraw(state.hive3d.seed, id, 0x68e31da4);
      const remaining = Math.floor((15 + 15 * (index + offset) / count) * ticksPerDay);
      return { ...bee, id, bornAt: state.tick - (lifespanTicks - remaining), lifespanTicks };
    });
  }

  function expireWorkers(state) {
    const { bees, tick } = state;
    let survivors = 0;
    while (survivors < bees.length &&
        tick - bees[survivors].bornAt < bees[survivors].lifespanTicks) survivors++;
    if (survivors === bees.length) return;
    for (let index = survivors + 1; index < bees.length; index++) {
      const bee = bees[index];
      if (tick - bee.bornAt < bee.lifespanTicks) bees[survivors++] = bee;
    }
    bees.length = survivors;
    state.water = Math.min(state.water, waterCapacity(survivors));
  }

  function advanceElapsed(state, elapsedMs) {
    const total = state.pendingMs + elapsedMs * state.speed;
    const ticks = Math.floor(total / settings.stepMs);
    state.pendingMs = total - ticks * settings.stepMs;
    advance(state, ticks);
    return ticks;
  }

  function expansionCost(state) {
    const count = state.cells.length;
    if (count < 19) return settings.expansionBaseCost + settings.expansionIncrement * (count - 1);
    const extra = count - 19;
    const curved = 240 + extra * 14 + Math.floor(extra * extra / 4);
    // Costs before 96 cells are unchanged. Beyond that, the quadratic outgrows a full
    // hive, so cap it at the honey those rooms can hold and keep new cells payable.
    if (count < 96) return curved;
    const payable = (count - nursery.limit(count)) * storage.cellCapacity;
    return Math.min(curved, payable);
  }

  const buildDelay = (count) => count < 19 ? 120 : 750 + Math.floor((count - 19) / 8) * 100;

  function stageTwo(tick, count, credit = false) {
    return { ...nursery.initial(tick, credit), buildAt: tick + buildDelay(count) };
  }

  function initialState(seed) {
    const state = {
      tick: 0, delivered: 0, stores: [null], legacyReserve: 0, water: initialWater(1), cells: [{ ...sites[0] }],
      hive3d: space.layoutForCount(1, seed),
      nextWorkerId: 1, speed: 1, pendingMs: 0, bees: [], flowers: flowerSites.map(() => ({ nectar: settings.flowerCapacity, regen: 0 })),
      ...stageTwo(0, 1), nextFlower: 0, weatherStart: 0,
      events: [{ tick: 0, text: "第一隻工蜂在蜂巢安家。" }],
    };
    state.bees.push(newWorker(state));
    return state;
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

  function consumeWater(state, workers) {
    if (state.tick % waterUseTicks === 0) state.water = Math.max(0, state.water - Math.ceil(workers / 8));
  }

  function regrowFlowers(state) {
    for (const flower of state.flowers) {
      if (flower.nectar === settings.flowerCapacity) continue;
      flower.regen++;
      if (flower.regen >= settings.regenTicks) {
        flower.nectar++;
        flower.regen = 0;
      }
    }
  }

  function updateWeather(state) {
    const age = weather.position(state.tick, state.weatherStart);
    const raining = weather.phase(age) === "rainy";
    if (age === weather.rainAt) record(state, "開始下雨，外勤工蜂返回巢口避雨。");
    if (age === weather.clearAt) record(state, "雨停了，工蜂恢復外勤。");
    return raining;
  }

  // Age shifts preference only. Day 12 is the midpoint; the curve is smooth in both directions.
  const preferenceByDay = Array.from({ length: 61 }, (_, day) => {
    const x = (day - 12) / 4.5;
    return x > 16 ? 1 : x < -16 ? 0 : 1 / (1 + Math.exp(-x));
  });

  function foragePreference(ageTicks) {
    const day = ageTicks / ticksPerDay;
    if (day <= 0) return preferenceByDay[0];
    if (day >= 60) return preferenceByDay[60];
    const lo = day | 0;
    const mix = day - lo;
    return preferenceByDay[lo] * (1 - mix) + preferenceByDay[lo + 1] * mix;
  }

  // Flower regrowth, not the worker count, limits nectar. Water keeps its existing crew cap.
  // Empty stores call more foragers; a full hive calls fewer. Age never vetoes a short crew.
  function fieldBudget(state, trips, workers, capacity) {
    if (workers <= 0) return 0;
    const waterOpen = (state.water <= lowWater(workers) || trips.waterCrew > 0) &&
        state.water + trips.waterReserved < trips.desiredWater
      ? trips.maxWaterCrew : 0;
    const free = capacity > 0 ? Math.min(1, Math.max(0, trips.room) / capacity) : 1;
    const nectarCrew = Math.max(1, Math.round((3 + workers / 24) * (0.55 + 0.9 * free)));
    return Math.min(workers, waterOpen + nectarCrew);
  }

  // Rank is derived from age, so it can be reused for a short, replayable window.
  const rankCache = new WeakMap();
  const byKey = (a, b) => b.key - a.key || a.id - b.id;

  function roleRanks(state) {
    const salt = (state.tick / 48) | 0;
    const cached = rankCache.get(state);
    if (cached && cached.salt === salt && cached.count === state.bees.length && cached.nextId === state.nextWorkerId) {
      return cached;
    }
    const field = [];
    const fan = [];
    for (const bee of state.bees) {
      const preference = foragePreference(state.tick - bee.bornAt);
      const fieldRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt));
      const fanRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt ^ 0x6d2b79f5));
      // Larger keys are chosen first. A roll can still seat the less preferred age.
      field.push({ id: bee.id, key: Math.pow(fieldRoll, 1 / (0.12 + preference)) });
      fan.push({ id: bee.id, key: Math.pow(fanRoll, 1 / (0.12 + (1 - preference))) });
    }
    field.sort(byKey);
    fan.sort(byKey);
    const ranks = {
      salt, count: state.bees.length, nextId: state.nextWorkerId,
      field: field.map((bee) => bee.id), fan: fan.map((bee) => bee.id),
    };
    rankCache.set(state, ranks);
    return ranks;
  }

  // Seats are split by how many of each job are open. One free bee and a full nectar cell
  // keeps that bee on fanning, so a new hive can still mature honey. Larger crews give both
  // jobs a share, then age order fills each share.
  function dutyQuotas(freeCount, fanNeed, fieldNeed) {
    if (freeCount <= 0 || (fanNeed <= 0 && fieldNeed <= 0)) return { fan: 0, field: 0 };
    if (fanNeed <= 0) return { fan: 0, field: Math.min(fieldNeed, freeCount) };
    if (fieldNeed <= 0) return { fan: Math.min(fanNeed, freeCount), field: 0 };
    if (fanNeed + fieldNeed <= freeCount) return { fan: fanNeed, field: fieldNeed };
    let fan = Math.round(freeCount * fanNeed / (fanNeed + fieldNeed));
    if (freeCount === 1) fan = 1;
    else fan = Math.min(freeCount - 1, Math.max(1, fan));
    fan = Math.min(fan, fanNeed);
    return { fan, field: Math.min(fieldNeed, freeCount - fan) };
  }

  function takeIds(order, pool, count, taken) {
    const chosen = [];
    if (count <= 0) return chosen;
    for (const id of order) {
      if (!pool.has(id) || taken.has(id)) continue;
      taken.add(id);
      chosen.push(id);
      if (chosen.length === count) break;
    }
    return chosen;
  }

  function releaseFan(bee, rush) {
    delete bee.cell;
    Object.assign(bee, worker());
    if (rush) bee.elapsed = settings.restTicks - 1;
  }

  function startFan(bee, cell) {
    bee.phase = "fan";
    bee.target = null;
    bee.cargo = 0;
    bee.cell = cell;
    bee.elapsed = 0;
  }

  function planTrips(state, workers, room, raining) {
    const trips = {
      room, claims: flowerSites.map(() => 0), waterCrew: 0, waterReserved: 0,
      nectarReserved: 0, nextWater: state.tick % waterSites.length,
    };
    if (!raining) {
      for (const bee of state.bees) {
        if (bee.phase === "rest" || bee.phase === "shelter" || bee.phase === "fan") continue;
        if (isWaterTarget(bee.target)) {
          trips.waterCrew++;
          trips.waterReserved += bee.phase === "inbound" ? bee.cargo : waterLoad;
        } else if (bee.phase === "inbound") trips.nectarReserved += bee.cargo;
        else {
          trips.claims[bee.target]++;
          trips.nectarReserved += settings.load;
        }
      }
    }
    trips.desiredWater = initialWater(workers);
    const urgent = state.water <= Math.floor(waterCapacity(workers) / 4);
    trips.maxWaterCrew = Math.ceil(workers / (urgent ? 7 : 12));
    return trips;
  }

  function dispatchWorker(state, bee, trips, workers) {
    if ((state.water <= lowWater(workers) || trips.waterCrew > 0) &&
        state.water + trips.waterReserved < trips.desiredWater && trips.waterCrew < trips.maxWaterCrew) {
      bee.target = flowerSites.length + trips.nextWater;
      trips.nextWater = (trips.nextWater + 1) % waterSites.length;
      trips.waterCrew++;
      trips.waterReserved += waterLoad;
    } else {
      if (trips.room <= trips.nectarReserved) return;
      const target = chooseFlower(state, trips.claims);
      if (target === null) return;
      trips.claims[target]++;
      trips.nectarReserved += settings.load;
      state.nextFlower = (target + 1) % flowerSites.length;
      bee.target = target;
    }
    bee.phase = "outbound";
  }

  function gatherCargo(state, bee, trips) {
    if (isWaterTarget(bee.target)) bee.cargo = waterLoad;
    else {
      const flower = state.flowers[bee.target];
      trips.claims[bee.target]--;
      bee.cargo = Math.min(settings.load, flower.nectar);
      flower.nectar -= bee.cargo;
      trips.nectarReserved -= settings.load - bee.cargo;
    }
    bee.phase = "inbound";
  }

  function deliverCargo(state, bee, trips, workers, raining) {
    if (isWaterTarget(bee.target)) {
      if (!raining) {
        trips.waterCrew--;
        trips.waterReserved -= bee.cargo;
      }
      const stored = Math.min(bee.cargo, waterCapacity(workers) - state.water);
      state.water += stored;
      if (stored > 0) record(state, "工蜂帶回 " + stored + " 滴水。");
    } else {
      const stored = storage.deposit(state, bee.cargo);
      trips.nectarReserved -= bee.cargo;
      trips.room -= stored;
      state.delivered = Math.min(Number.MAX_SAFE_INTEGER, state.delivered + stored);
      if (stored) record(state, "工蜂存入 " + stored + " 滴花蜜。");
      if (stored < bee.cargo) record(state, "巢房已滿，" + (bee.cargo - stored) + " 滴花蜜未能入庫。");
    }
    delete bee.cell;
    Object.assign(bee, worker());
  }

  function advanceWorkers(state, workers, room, raining, capacity) {
    const trips = planTrips(state, workers, room, raining);
    const ranks = roleRanks(state);
    // Every 48 ticks, fanners rejoin the same draw as foragers. Between draws they keep their cell.
    const rebalance = state.tick % 48 === 0;
    const openCells = [];
    for (let index = 0; index < state.stores.length; index++) {
      if (storage.processable(state.stores[index])) openCells.push(index);
    }
    const openSet = new Set(openCells);
    let committed = 0;
    const resting = new Set();
    const fanning = new Map();
    for (const bee of state.bees) {
      if (bee.phase === "rest") resting.add(bee.id);
      else if (bee.phase === "fan") fanning.set(bee.id, bee.cell);
      else if (bee.phase !== "shelter") committed++;
    }
    const pool = new Set(resting);
    const fieldNeed = raining ? 0 : Math.max(0, fieldBudget(state, trips, workers, capacity) - committed);
    const taken = new Set();
    const fanAssign = new Map();
    let fieldIds;
    if (rebalance) {
      for (const id of fanning.keys()) pool.add(id);
      // Field demand can pull a fanner, but a bee who stays on fan keeps the same cell.
      // Reassigning every window reset travel and far cells never matured.
      const quotas = dutyQuotas(pool.size, openCells.length, fieldNeed);
      fieldIds = new Set(takeIds(ranks.field, pool, quotas.field, taken));
      const byId = new Map(state.bees.map((bee) => [bee.id, bee]));
      const fanRank = new Map(ranks.fan.map((id, index) => [id, index]));
      const keepers = [...fanning.entries()].filter(([id, cell]) => !fieldIds.has(id) && openSet.has(cell));
      keepers.sort((a, b) => {
        const aArrived = byId.get(a[0]).elapsed >= interiorTravel(state, a[0], a[1]) ? 0 : 1;
        const bArrived = byId.get(b[0]).elapsed >= interiorTravel(state, b[0], b[1]) ? 0 : 1;
        return aArrived - bArrived || fanRank.get(a[0]) - fanRank.get(b[0]);
      });
      const held = new Set();
      for (const [id, cell] of keepers) {
        if (fanAssign.size >= quotas.fan || taken.has(id) || held.has(cell)) continue;
        fanAssign.set(id, cell);
        taken.add(id);
        held.add(cell);
      }
      const fanCells = openCells.filter((cell) => !held.has(cell));
      const fanIds = takeIds(ranks.fan, pool, Math.min(fanCells.length, quotas.fan - fanAssign.size), taken);
      for (let index = 0; index < fanIds.length; index++) fanAssign.set(fanIds[index], fanCells[index]);
    } else {
      for (const [id, cell] of fanning) {
        if (openSet.has(cell)) fanAssign.set(id, cell);
      }
      const fanCells = openCells.filter((cell) => !new Set(fanAssign.values()).has(cell));
      const quotas = dutyQuotas(pool.size, fanCells.length, fieldNeed);
      const fanIds = takeIds(ranks.fan, pool, Math.min(quotas.fan, fanCells.length), taken);
      fieldIds = new Set(takeIds(ranks.field, pool, quotas.field, taken));
      for (let index = 0; index < fanIds.length; index++) fanAssign.set(fanIds[index], fanCells[index]);
    }
    const fanned = new Set();
    // Later workers in this tick see the reservations and deliveries of earlier workers.
    for (const bee of state.bees) {
      if (raining && (bee.phase === "outbound" || bee.phase === "gather")) {
        bee.recall = { phase: bee.phase, elapsed: bee.elapsed + 1 };
        bee.phase = "shelter";
        bee.elapsed = 0;
        continue;
      }
      if (bee.phase === "fan") {
        const cell = fanAssign.get(bee.id);
        if (cell === undefined) {
          releaseFan(bee, fieldIds.has(bee.id));
        } else if (cell !== bee.cell) {
          startFan(bee, cell);
          continue;
        } else {
          const travel = interiorTravel(state, bee.id, bee.cell);
          if (bee.elapsed >= travel && !fanned.has(bee.cell)) {
            fanned.add(bee.cell);
            storage.fan(state, bee.cell);
          }
          bee.elapsed++;
          if (!storage.processable(state.stores[bee.cell])) releaseFan(bee, false);
          continue;
        }
      }
      bee.elapsed++;
      const duration = bee.phase === "shelter" ? shelterTicks(bee) : phaseTicks(bee.phase, bee.target);
      if (bee.elapsed < duration) continue;
      bee.elapsed = 0;
      switch (bee.phase) {
        case "rest":
          if (fanAssign.has(bee.id)) startFan(bee, fanAssign.get(bee.id));
          else if (fieldIds.has(bee.id)) dispatchWorker(state, bee, trips, workers);
          break;
        case "outbound":
          bee.phase = "gather";
          break;
        case "gather":
          gatherCargo(state, bee, trips);
          break;
        case "shelter":
          delete bee.recall;
          Object.assign(bee, worker());
          break;
        case "inbound":
          deliverCargo(state, bee, trips, workers, raining);
          break;
      }
    }
  }

  function expandHive(state) {
    const cost = expansionCost(state);
    if (state.cells.length < maxCells && state.tick >= state.buildAt && storage.spend(state, cost)) {
      const nextCell = sites[state.cells.length];
      space.appendCell(state.hive3d);
      state.stores.push(null);
      state.cells.push({ ...nextCell });
      state.buildAt = state.tick + buildDelay(state.cells.length);
      record(state, "蜂群用 " + cost + " 滴蜂蜜擴建了第 " + state.cells.length + " 格蜂巢。");
    }
  }

  function step(state) {
    state.tick++;
    expireWorkers(state);
    storage.restore(state);
    const stock = storage.summary(state);
    const room = stock.capacity - stock.total;
    const workers = state.bees.length;
    consumeWater(state, workers);
    regrowFlowers(state);
    const raining = updateWeather(state);
    advanceWorkers(state, workers, room, raining, stock.capacity);
    expandHive(state);
    nursery.step(state, newWorker, record, storage);
  }

  function advance(state, ticks) {
    for (let i = 0; i < ticks; i++) step(state);
    return state;
  }

  function shelterTicks(bee) {
    const { phase, elapsed } = bee.recall;
    return elapsed + (phase === "gather" ? flightTicks[bee.target] : 0);
  }

  function flightProgress(bee, frame = 0) {
    const time = bee.elapsed + frame;
    if (bee.phase === "shelter") {
      const { phase, elapsed } = bee.recall;
      // Retrace the exact positions already flown. A gathering bee first returns to its bloom.
      if (time < elapsed) return { phase, progress: (elapsed - time) / phaseTicks(phase, bee.target) };
      if (phase === "outbound") return { phase, progress: 0 };
      return { phase: "inbound", progress: Math.min(1, (time - elapsed) / flightTicks[bee.target]) };
    }
    return { phase: bee.phase, progress: Math.min(1, time / phaseTicks(bee.phase, bee.target)) };
  }

  function beePosition(bee, frame = 0) {
    if (bee.target === null) return { ...home, left: false, progress: 0 };
    const { x, y } = tripSites[bee.target];
    const { phase, progress: ratio } = flightProgress(bee, frame);
    const progress = phase === "outbound" ? ratio : phase === "inbound" ? 1 - ratio : 1;
    return {
      progress,
      x: home.x + (x - home.x) * progress,
      y: home.y + (y - home.y) * progress - 25 * Math.sin(Math.PI * progress),
      left: bee.phase === "shelter" || phase === "inbound" ? x > home.x : x < home.x,
    };
  }

  const colony = Object.freeze({
    ticksPerDay, minLifeTicks, maxLifeTicks, speeds, newWorker, seedWorkerHistory, advanceElapsed,
    settings, flowerSites, home, maxCells, hiveSite: (index) => sites[index], cellCenter, cellKey, radius, phaseTicks,
    capacity: nursery.capacity, expansionCost, buildDelay, stageTwo, initialState, advance, beePosition,
    shelterTicks, flightProgress, waterSites, isWaterTarget, waterLoad, waterCapacity, lowWater, initialWater,
    lifeDraw, foragePreference, fieldBudget, interiorTravel,
  });
  if (typeof module === "object") module.exports = colony;
  else globalThis.Colony = colony;
})();
