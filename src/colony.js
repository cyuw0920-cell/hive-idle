(() => {
  "use strict";

  const space = typeof module === "object" ? require("./hive-space.js") : globalThis.HiveGrowth;
  const nursery = typeof module === "object" ? require("./nursery.js") : Nursery;
  const weather = typeof module === "object" ? require("./weather.js") : HiveWeather;
  const storage = typeof module === "object" ? require("./hive-storage.js") : HiveStorage;
  const comb = typeof module === "object" ? require("./comb-walk.js") : CombWalk;
  const maxCells = 192;
  // GAME-036 stamina and night (C5, frozen in rounds/GAME-036). Integers only, so replays stay exact.
  //   work phases −drain a tick (floor 0); idle and sheltering keep their stamina; sleep +recover a tick.
  //   One threshold `low` gates both taking work and falling asleep. By night it rises to `nightLow` over `ramp`
  //   ticks after dusk and falls back over `ramp` ticks after dawn. A sleeper wakes at `wake`.
  const stamina = Object.freeze({
    max: 1000, drain: 1, recover: 3, low: 300, wake: 900, nightLow: 450, ramp: 200,
    nectarNight: 0.25, fanNight: 0.5, stuckTicks: 16,
  });
  // Night may never make a full or just-woken bee tired.
  if (stamina.nightLow > Math.min(stamina.wake - 300, stamina.max - 1)) throw new Error("GAME-036 night threshold too high");
  const workPhases = new Set(["leave", "outbound", "gather", "inbound", "store", "unload", "receive", "fan", "haul", "process"]);
  const fieldPhases = new Set(["outbound", "gather", "inbound"]);
  // world-time.js reads Colony.ticksPerDay when it loads, so it is looked up on first use.
  let worldTime = null;
  const clock = () => worldTime ??= typeof module === "object" ? require("./world-time.js") : globalThis.WorldTime;
  const isNight = (tick) => clock().isNight(tick);
  // The one low-stamina threshold at this tick, shared by taking work and falling asleep.
  const lowAt = (tick) => Math.round(stamina.low + (stamina.nightLow - stamina.low) * clock().nightBlend(tick, stamina.ramp));
  const staminaOf = (bee) => bee.stamina ?? stamina.max;
  // The three player-facing states. Sheltering from rain is part of a job (工作中).
  const activityState = (bee) => bee.phase === "sleep" ? "sleep" : bee.phase === "rest" ? "idle" : "work";
  const sleepsOutside = (bee) => bee.phase === "sleep" && !!bee.sleep?.outside;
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
  const heldWaterCapacity = 12;
  const receiveTicks = 8;
  const unloadTimeout = 96;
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
    return Math.max(0, routeDistance(cells, anchor, cellIndex) - 1);
  }

  const hexDistance = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
  // GAME-035: the old timing in cells crossed a layer in 2 per layer through the vertical seam. Now a bee
  // walks to its entrance, goes through (2, any distance between layers) and walks on from the other entrance.
  const portalCost = 2;
  function routeDistance(cells, from, to) {
    const gates = comb.entrances(cells).of;
    const a = cells[from];
    const b = cells[to];
    if (gates[from] === gates[to]) return hexDistance(a, b);
    return hexDistance(a, cells[gates[from]]) + portalCost + hexDistance(cells[gates[to]], b);
  }

  // GAME-033/034 timing through the vertical seams. Kept only for migrating v10 saves.
  function interiorDistance(homeCell, goal) {
    const hex = Math.max(
      Math.abs(homeCell.q - goal.q),
      Math.abs(homeCell.r - goal.r),
      Math.abs(homeCell.q + homeCell.r - goal.q - goal.r),
    );
    return hex + Math.abs(homeCell.layer - goal.layer) * 2;
  }

  function haulTravel(state, bee) {
    const haul = bee.haul;
    if (!haul) return 0;
    if (haul.stage === "pickup") return comb.motion.pickupTicks;
    if (haul.stage === "feed") return comb.motion.feedTicks;
    if (haul.walk) return haul.walk.steps;
    if (!haul.picked) return interiorTravel(state, bee.id, haul.source);
    return Math.max(1, routeDistance(state.hive3d.cells, haul.source, haul.target));
  }

  function entranceIndex(state) {
    const cells = state.hive3d.cells;
    let chosen = cells[0];
    let index = 0;
    cells.forEach((cell, cellIndex) => {
      if (cell.r === 0 && cell.layer === 0 && cell.q < chosen.q) {
        chosen = cell;
        index = cellIndex;
      }
    });
    return index;
  }

  function ensurePose(state, bee) {
    if (comb.validPose(bee.pose, state.hive3d.cells.length)) return bee.pose;
    const count = state.hive3d.cells.length;
    const anchor = Math.floor(lifeDraw(state.hive3d.seed, bee.id, 0x24c1ab) * count) % count;
    bee.pose = { cell: anchor, k: bee.id % 6, s: (bee.id * 3) % comb.motion.ticksPerEdge };
    return bee.pose;
  }
  const worker = () => ({ phase: "rest", elapsed: 0, target: null, cargo: 0 });
  // GAME-039-B-3: every way back to rest goes through here, so a finished, dry, timed-out or cancelled trip never keeps
  // its kind (bee.cargoKind, absent = nectar).
  const toRest = (bee) => { Object.assign(bee, worker()); delete bee.cargoKind; };
  // GAME-035: the most nectar one bee may hold in a save (contract tests unload 8 → 3 → 5).
  const maxCargo = 12;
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
    return { ...worker(), id, bornAt: state.tick, lifespanTicks, stamina: stamina.max };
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
    // GAME-039-B-4 (3.5): old age first, then starvation, taken out the same way (the log says which, once).
    const lives = (bee) => {
      if (tick - bee.bornAt >= bee.lifespanTicks) return false;
      if (bee.zeroSince !== undefined && starving(state, bee)) { record(state, "一隻工蜂餓死了。"); return false; }
      return true;
    };
    let survivors = 0;
    while (survivors < bees.length && lives(bees[survivors])) survivors++;
    if (survivors === bees.length) return;
    for (let index = survivors + 1; index < bees.length; index++) {
      const bee = bees[index];
      if (lives(bee)) bees[survivors++] = bee;
    }
    bees.length = survivors;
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
      tick: 0, delivered: 0, stores: [null], legacyReserve: 0, cells: [{ ...sites[0] }],
      hive3d: space.layoutForCount(1, seed),
      nextWorkerId: 1, speed: 1, pendingMs: 0, bees: [], flowers: flowerSites.map(() => ({ nectar: settings.flowerCapacity, regen: 0 })),
      ...stageTwo(0, 1), nextFlower: 0, weatherStart: 0,
      events: [{ tick: 0, text: "第一隻工蜂在蜂巢安家。" }],
    };
    state.bees.push(newWorker(state));
    state.bees[0].heldWater = initialWater(1);
    return Object.assign(state, naturalDefaults(state));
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

  const waterStock = (state) => state.bees.reduce((sum, bee) => sum + (bee.heldWater || 0), 0);

  function seedHeldWater(state, water) {
    const count = state.bees.length;
    if (!count) return;
    const amount = Math.min(water, count * heldWaterCapacity);
    const share = Math.floor(amount / count);
    const extra = amount % count;
    state.bees.forEach((bee, index) => {
      delete bee.heldWater;
      const held = share + Number(index < extra);
      if (held) bee.heldWater = held;
    });
  }

  function consumeWater(state, workers) {
    if (state.tick % waterUseTicks !== 0) return;
    let remaining = Math.ceil(workers / 8);
    for (const bee of state.bees) {
      if (!remaining) break;
      if (!bee.heldWater) continue;
      const used = Math.min(remaining, bee.heldWater);
      remaining -= used;
      bee.heldWater -= used;
      if (!bee.heldWater) delete bee.heldWater;
    }
  }

  function advanceWater(state, workers) {
    let stock = 0;
    let byId;
    let receivers;
    for (const bee of state.bees) {
      stock += bee.heldWater || 0;
      if (bee.phase === "receive") (receivers ??= []).push(bee);
      if (bee.phase !== "unload") continue;
      if (++bee.elapsed < unloadTimeout) (byId ??= new Map()).set(bee.id, bee);
      else {
        toRest(bee);
        bee.pose = comb.workPose(entranceIndex(state));
        bee.waterRestUntil = state.tick + 240;
        record(state, "採水蜂久候無蜂接水，結束這趟採水。");
      }
    }
    if (!byId && !receivers) return { stock, ready: [] };
    const paired = new Set();
    for (const receiver of receivers ?? []) {
      const donor = byId?.get(receiver.waterFrom);
      if (donor && ++receiver.elapsed < receiveTicks) {
        paired.add(donor.id);
        continue;
      }
      if (donor) {
        const amount = Math.min(donor.cargo, heldWaterCapacity - (receiver.heldWater || 0), initialWater(workers) - stock);
        if (amount > 0) {
          receiver.heldWater = (receiver.heldWater || 0) + amount;
          donor.cargo -= amount;
          stock += amount;
          record(state, "採水蜂 #" + donor.id + " 交給接水蜂 #" + receiver.id + " " + amount + " 滴水。");
          if (!donor.cargo) {
            if (donor.elapsed > 16) donor.waterRestUntil = state.tick + 12;
            Object.assign(donor, worker());
            donor.pose = comb.workPose(entranceIndex(state));
            byId.delete(donor.id);
          }
        }
      }
      delete receiver.waterFrom;
      Object.assign(receiver, worker());
      receiver.pose = comb.workPose(entranceIndex(state));
      receiver.elapsed = -1; // The receiver spends this tick completing the handoff.
    }
    const delay = stock <= Math.floor(waterCapacity(workers) / 4) ? 6 : 18;
    const ready = !byId || stock >= initialWater(workers) ? [] : [...byId.values()]
      .filter((bee) => bee.elapsed >= delay && !paired.has(bee.id))
      .sort((a, b) => b.elapsed - a.elapsed || a.id - b.id);
    return { stock, ready };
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
    const { waterOpen, nectarCrew } = fieldCrews(trips, workers, capacity);
    return Math.min(workers, waterOpen + nectarCrew);
  }

  // The two parts of fieldBudget, unchanged. GAME-036 scales only the nectar part by night.
  function fieldCrews(trips, workers, capacity) {
    if (workers <= 0) return { waterOpen: 0, nectarCrew: 0 };
    const waterOpen = (trips.waterStock <= lowWater(workers) || trips.waterCrew > 0) &&
        trips.waterStock + trips.waterReserved < trips.desiredWater
      ? trips.maxWaterCrew : 0;
    const free = capacity > 0 ? Math.min(1, Math.max(0, trips.room) / capacity) : 1;
    const nectarCrew = Math.max(1, Math.round((3 + workers / 24) * (0.55 + 0.9 * free)));
    return { waterOpen, nectarCrew };
  }

  // GAME-036: night demand. A base demand of at least one keeps at least one seat by night.
  const nightNectar = (crew) => crew >= 1 ? Math.max(1, Math.round(crew * stamina.nectarNight)) : 0;
  const nightFan = (seats) => Math.round(seats * stamina.fanNight);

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
    const queen = [];
    const larva = [];
    for (const bee of state.bees) {
      const preference = foragePreference(state.tick - bee.bornAt);
      const fieldRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt));
      const fanRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt ^ 0x6d2b79f5));
      const queenRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt ^ 0x9e3779b9));
      const larvaRoll = Math.max(1e-9, lifeDraw(state.hive3d.seed, bee.id, salt ^ 0x85ebca6b));
      const indoors = 0.12 + (1 - preference);
      // Larger keys are chosen first. A roll can still seat the less preferred age.
      field.push({ id: bee.id, key: Math.pow(fieldRoll, 1 / (0.12 + preference)) });
      fan.push({ id: bee.id, key: Math.pow(fanRoll, 1 / indoors) });
      queen.push({ id: bee.id, key: Math.pow(queenRoll, 1 / indoors) });
      larva.push({ id: bee.id, key: Math.pow(larvaRoll, 1 / indoors) });
    }
    field.sort(byKey);
    fan.sort(byKey);
    queen.sort(byKey);
    larva.sort(byKey);
    const ranks = {
      salt, count: state.bees.length, nextId: state.nextWorkerId,
      field: field.map((bee) => bee.id), fan: fan.map((bee) => bee.id),
      queen: queen.map((bee) => bee.id), larva: larva.map((bee) => bee.id),
    };
    rankCache.set(state, ranks);
    return ranks;
  }

  // Each open job gets one seat in rotating order before anyone gets a second. That keeps
  // fanning, queen meals, larva meals and field work from permanently starving each other.
  // A lone bee with only one kind of work still takes that work.
  function seatQuotas(freeCount, needs, turn) {
    const quota = Object.fromEntries(needs.map((need) => [need.name, 0]));
    if (freeCount <= 0) return quota;
    const active = needs.filter((need) => need.count > 0);
    if (!active.length) return quota;
    const demand = active.reduce((sum, need) => sum + need.count, 0);
    if (demand <= freeCount) {
      for (const need of active) quota[need.name] = need.count;
      return quota;
    }
    let left = freeCount;
    const shift = turn % active.length;
    const ring = active.slice(shift).concat(active.slice(0, shift));
    for (const need of ring) {
      if (!left) break;
      quota[need.name] = 1;
      left--;
    }
    let weight = ring.reduce((sum, need) => sum + need.count - quota[need.name], 0);
    for (const need of ring) {
      const open = need.count - quota[need.name];
      if (!left || open <= 0 || weight <= 0) continue;
      const give = Math.min(open, left, Math.max(1, Math.round(left * open / weight)));
      quota[need.name] += give;
      left -= give;
      weight -= open;
    }
    for (const need of ring) {
      const open = need.count - quota[need.name];
      if (!left || open <= 0) continue;
      const give = Math.min(open, left);
      quota[need.name] += give;
      left -= give;
    }
    return quota;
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

  function releaseFan(state, bee, rush) {
    const travel = Number.isInteger(bee.cell) ? interiorTravel(state, bee.id, bee.cell) : 0;
    const mix = travel <= 0 ? 1 : Math.min(1, bee.elapsed / travel);
    const pose = bee.pose && Number.isInteger(bee.cell)
      ? comb.poseOnPath(state.hive3d.cells, bee.pose, bee.cell, mix)
      : bee.pose;
    delete bee.cell;
    delete bee.haul;
    toRest(bee);
    if (pose) bee.pose = pose;
    if (rush) bee.elapsed = settings.restTicks - 1;
  }

  function startFan(state, bee, cell) {
    ensurePose(state, bee);
    const pose = comb.clonePose(bee.pose);
    bee.phase = "fan";
    bee.target = null;
    bee.cargo = 0;
    bee.cell = cell;
    bee.elapsed = 0;
    delete bee.haul;
    bee.pose = pose;
  }

  function releaseHaul(state, bee, rush) {
    if (bee.cargo > 0) storage.deposit(state, bee.cargo, true);
    const pose = bee.pose ? comb.clonePose(bee.pose) : null;
    bee.cargo = 0;
    delete bee.cell;
    delete bee.haul;
    toRest(bee);
    if (pose) bee.pose = pose;
    else ensurePose(state, bee);
    if (rush) bee.elapsed = settings.restTicks - 1;
  }

  function arriveTravel(state, bee) {
    const goal = bee.haul.stage === "toSource" ? bee.haul.source : bee.haul.target;
    bee.pose = bee.haul.walk ? comb.arrivalPose(state.hive3d.cells, goal, bee.haul.walk) : comb.workPose(goal);
    delete bee.haul.walk;
    bee.haul.stage = bee.haul.stage === "toSource" ? "pickup" : "feed";
    bee.elapsed = 0;
  }

  function beginLeg(state, bee, stage, goalCell) {
    const walk = comb.plan(state.hive3d.cells, bee.pose, goalCell);
    bee.haul.stage = stage;
    bee.elapsed = 0;
    if (walk.steps <= 0) {
      arriveTravel(state, bee);
      return;
    }
    bee.haul.walk = walk;
  }

  function finishDwell(state, bee) {
    if (bee.haul.stage === "pickup") {
      const got = storage.takeHoney(state, bee.haul.source, bee.haul.take);
      if (!got) {
        releaseHaul(state, bee, false);
        return;
      }
      bee.cargo = got;
      bee.haul.picked = true;
      bee.haul.take = got;
      bee.cell = bee.haul.target;
      beginLeg(state, bee, "toTarget", bee.haul.target);
      return;
    }
    giveHaul(state, bee);
    releaseHaul(state, bee, false);
  }

  function stepHaul(state, bee) {
    const haul = bee.haul;
    if (haul.stage !== "toSource" && haul.stage !== "pickup" && haul.stage !== "toTarget" && haul.stage !== "feed") {
      beginLeg(state, bee, haul.picked ? "toTarget" : "toSource", haul.picked ? haul.target : haul.source);
      return;
    }
    if (haul.stage === "toSource" || haul.stage === "toTarget") {
      const steps = haul.walk ? haul.walk.steps : 0;
      const goal = haul.stage === "toSource" ? haul.source : haul.target;
      if (bee.elapsed >= steps) {
        arriveTravel(state, bee);
        return;
      }
      bee.elapsed++;
      bee.pose = comb.poseAt(state.hive3d.cells, haul.walk, bee.elapsed, goal);
      if (bee.elapsed >= steps) arriveTravel(state, bee);
      return;
    }
    const dwell = haul.stage === "pickup" ? comb.motion.pickupTicks : comb.motion.feedTicks;
    if (bee.elapsed >= dwell) {
      finishDwell(state, bee);
      return;
    }
    bee.elapsed++;
    if (bee.elapsed >= dwell) finishDwell(state, bee);
  }

  function startHaul(state, bee, job) {
    ensurePose(state, bee);
    bee.phase = "haul";
    bee.target = null;
    bee.cargo = 0;
    bee.cell = job.source;
    bee.haul = { role: job.role, target: job.target, source: job.source, take: job.take, picked: false, stage: "toSource" };
    beginLeg(state, bee, "toSource", job.source);
  }

  function migrateCombWalk(state) {
    for (const bee of state.bees) {
      if (bee.phase !== "haul" || !bee.haul || bee.haul.stage) continue;
      const haul = bee.haul;
      const cells = state.hive3d.cells;
      const old = haul.picked
        ? Math.max(1, interiorDistance(cells[haul.source], cells[haul.target]))
        : interiorTravel(state, bee.id, haul.source);
      const arrived = bee.elapsed >= old;
      ensurePose(state, bee);
      if (!haul.picked) {
        if (arrived || old <= 0) {
          haul.stage = "pickup";
          bee.elapsed = 0;
          bee.pose = comb.workPose(haul.source);
          delete haul.walk;
          continue;
        }
        const walk = comb.plan(cells, bee.pose, haul.source);
        bee.elapsed = Math.min(walk.steps, Math.floor(bee.elapsed / old * walk.steps));
        if (bee.elapsed >= walk.steps) {
          haul.stage = "pickup";
          bee.elapsed = 0;
          bee.pose = comb.workPose(haul.source);
          delete haul.walk;
        } else {
          haul.stage = "toSource";
          haul.walk = walk;
          bee.pose = comb.poseAt(cells, walk, bee.elapsed, haul.source);
        }
        continue;
      }
      if (arrived) {
        haul.stage = "feed";
        bee.elapsed = 0;
        bee.pose = comb.workPose(haul.target);
        delete haul.walk;
        continue;
      }
      const from = comb.workPose(haul.source);
      const walk = comb.plan(cells, from, haul.target);
      bee.pose = from;
      bee.elapsed = Math.min(walk.steps, Math.floor(bee.elapsed / old * walk.steps));
      if (!walk.steps || bee.elapsed >= walk.steps) {
        haul.stage = "feed";
        bee.elapsed = 0;
        bee.pose = comb.workPose(haul.target);
        delete haul.walk;
      } else {
        haul.stage = "toTarget";
        haul.walk = walk;
        bee.pose = comb.poseAt(cells, walk, bee.elapsed, haul.target);
      }
    }
  }

  function claimSource(left, amount) {
    for (let index = 0; index < left.length; index++) {
      if (left[index] <= 0) continue;
      const take = Math.min(amount, left[index], settings.load);
      if (take <= 0) continue;
      left[index] -= take;
      return { source: index, take };
    }
    return null;
  }

  function openHaulJobs(state, assignments, role) {
    const queen = state.queen;
    if (role === "queen" ? !queen.wait || !nursery.cellFree(state, queen.cell)
      : !state.brood.some((young) => nursery.feedingDue(young, state.tick))) return [];
    const left = state.stores.map((room) => room ? room.honey : 0);
    for (const job of assignments.values()) {
      if (!job.picked) left[job.source] -= job.take;
    }
    const jobs = [];
    if (role === "queen") {
      let pending = queen.wait.got;
      for (const job of assignments.values()) {
        if (job.role === "queen" && job.target === queen.cell) pending += job.take;
      }
      let remaining = queen.wait.need - pending;
      while (remaining > 0) {
        const claim = claimSource(left, remaining);
        if (!claim) break;
        jobs.push({ role: "queen", target: queen.cell, ...claim });
        remaining -= claim.take;
      }
      return jobs;
    }
    const larvae = state.brood.filter((young) => nursery.feedingDue(young, state.tick))
      .sort((a, b) => a.bornAt - b.bornAt || a.cell - b.cell);
    for (const young of larvae) {
      const covered = [...assignments.values()].some((job) => job.role === "larva" && job.target === young.cell);
      if (covered) continue;
      const claim = claimSource(left, nursery.feedAmount - (young.meal || 0));
      if (!claim) break;
      jobs.push({ role: "larva", target: young.cell, ...claim });
    }
    return jobs;
  }

  function haulStillOpen(state, bee) {
    const haul = bee.haul;
    if (!haul) return false;
    if (haul.role === "queen") {
      return !!state.queen.wait && state.queen.cell === haul.target && nursery.cellFree(state, haul.target)
        && (bee.haul.picked || state.queen.wait.got < state.queen.wait.need);
    }
    return state.brood.some((young) => young.cell === haul.target && nursery.feedingDue(young, state.tick));
  }

  function giveHaul(state, bee) {
    const haul = bee.haul;
    const cargo = bee.cargo;
    bee.cargo = 0;
    if (haul.role === "queen" && state.queen.wait && state.queen.cell === haul.target && nursery.cellFree(state, haul.target)) {
      const room = Math.max(0, state.queen.wait.need - state.queen.wait.got);
      const used = Math.min(cargo, room);
      state.queen.wait.got += used;
      if (cargo > used) storage.deposit(state, cargo - used, true);
      if (state.queen.wait.got >= state.queen.wait.need) nursery.lay(state, record);
      return;
    }
    const young = state.brood.find((item) => item.cell === haul.target);
    if (haul.role === "larva" && nursery.feedingDue(young, state.tick)) {
      if (nursery.deliverFeed(young, state.tick, cargo)) {
        record(state, "內勤蜂餵了第 " + (haul.target + 1) + " 格的幼蟲。");
      }
      return;
    }
    storage.deposit(state, cargo, true);
    if (haul.role === "queen" && state.queen.wait && !nursery.cellFree(state, state.queen.cell)) state.queen.wait = null;
  }

  function planTrips(state, workers, room, raining, waterStock) {
    const trips = {
      room, waterStock, claims: flowerSites.map(() => 0), waterCrew: 0, waterReserved: 0,
      nectarReserved: 0, nextWater: state.tick % waterSites.length,
    };
    if (!raining) {
      for (const bee of state.bees) {
        if (bee.phase === "unload") {
          trips.waterCrew++;
          trips.waterReserved += bee.cargo;
          continue;
        }
        // GAME-035: a bee bringing nectar indoors (entering, walking to a cell, unloading, looking again or
        // waiting) counts only what it still holds. Its target is null: no flower claim, no fresh full load.
        if (bee.phase === "store") {
          trips.nectarReserved += bee.cargo;
          continue;
        }
        if (bee.phase === "rest" || bee.phase === "shelter" || bee.phase === "fan" || bee.phase === "haul" || bee.phase === "receive") continue;
        // GAME-036: a bee asleep indoors holds nothing. One asleep out in the field counts as the trip it froze
        // (bee.sleep.resume.phase), with its own target and cargo: no second reservation ledger.
        if (bee.phase === "sleep" && !bee.sleep.outside) continue;
        const phase = bee.phase === "sleep" ? bee.sleep.resume.phase : bee.phase;
        if (isWaterTarget(bee.target)) {
          trips.waterCrew++;
          trips.waterReserved += phase === "inbound" ? bee.cargo : waterLoad;
        } else if (phase === "inbound") trips.nectarReserved += bee.cargo;
        else {
          trips.claims[bee.target]++;
          trips.nectarReserved += settings.load;
        }
      }
    }
    trips.desiredWater = initialWater(workers);
    const urgent = waterStock <= Math.floor(waterCapacity(workers) / 4);
    trips.maxWaterCrew = Math.ceil(workers / (urgent ? 7 : 12));
    return trips;
  }

  function dispatchWorker(state, bee, trips, workers) {
    if ((bee.waterRestUntil ?? 0) <= state.tick && (trips.waterStock <= lowWater(workers) || trips.waterCrew > 0) &&
        trips.waterStock + trips.waterReserved < trips.desiredWater && trips.waterCrew < trips.maxWaterCrew) {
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
    startLeave(state, bee);
  }

  // ---- GAME-035 entrances: leaving for the field ----
  // A dispatched bee walks to its island's entrance, goes through it (portalTicks) and only then flies.
  function startLeave(state, bee) {
    const cells = state.hive3d.cells;
    ensurePose(state, bee);
    const goal = comb.entrancePose(cells, currentCell(cells, bee.pose));
    bee.phase = "leave";
    bee.elapsed = 0;
    bee.exit = { walk: comb.plan(cells, bee.pose, goal.cell, goal.k) };
  }

  // The cell a pose is drawn on: a bee halfway through an entrance already belongs to the far side.
  function currentCell(cells, pose) {
    return pose.z !== undefined && pose.z >= comb.motion.portalTicks / 2 ? pose.to : pose.cell;
  }

  function stepLeave(state, bee, raining) {
    const cells = state.hive3d.cells;
    const walk = bee.exit.walk;
    // Rain: still walking indoors means the trip is off; already in the entrance means it finishes first.
    if (raining && bee.elapsed < walk.steps) {
      const pose = comb.clonePose(bee.pose);
      delete bee.exit;
      toRest(bee);
      bee.pose = pose;
      return;
    }
    bee.elapsed++;
    if (bee.elapsed <= walk.steps) bee.pose = comb.poseAlong(cells, walk, bee.elapsed);
    if (bee.elapsed < walk.steps + comb.motion.portalTicks) return;
    const back = comb.entrancePose(cells, currentCell(cells, bee.pose));
    delete bee.exit;
    if (raining) {
      toRest(bee);
      bee.pose = back;
      return;
    }
    delete bee.pose;
    bee.phase = "outbound";
    bee.elapsed = 0;
  }

  // ---- GAME-035 nectar: home → entrance → cell → unload ----
  // The bee picks a cell only once it is home, then walks there. A cell is only where it is heading: no
  // reservation, many bees may pick the same one. The amount is settled when the unload dwell ends.
  // GAME-039-B-3: a pollen bee goes through the same phase into the counted store, which has no cell (−1).
  const pollenBee = (bee) => bee.cargoKind === "pollen";
  const nextPlace = (state, bee) => !pollenBee(bee) ? storage.nextStore(state) : pollenRoom(state) > 0 ? -1 : null;
  const roomFor = (state, bee, cell) => !pollenBee(bee) ? storage.roomAt(state, cell) : cell === -1 ? pollenRoom(state) : 0;
  function startStore(state, bee) {
    const cells = state.hive3d.cells;
    const cell = nextPlace(state, bee);
    bee.phase = "store";
    bee.target = null;
    bee.elapsed = 0;
    // With nowhere to unload, the bee still comes in, through the founding cell's entrance, and waits there.
    bee.pose = comb.entrancePose(cells, cell === null || cell < 0 ? 0 : cell);
    bee.store = { stage: "enter", cell };
  }

  function storeTo(state, bee, cell, trips) {
    const cells = state.hive3d.cells;
    if (cell < 0) { bee.store = { stage: "unload", cell }; bee.elapsed = 0; return; } // the pollen store: no walk
    const walk = comb.plan(cells, bee.pose, cell);
    bee.store = { stage: "walk", cell, walk };
    bee.elapsed = 0;
    if (walk.steps <= 0) arriveStore(state, bee, trips);
  }

  function storeAgain(state, bee, trips) {
    const cell = nextPlace(state, bee);
    if (cell === null) waitStore(state, bee);
    else storeTo(state, bee, cell, trips);
  }

  function waitStore(state, bee) {
    // One full-hive line per round: only when the first bee starts waiting.
    const already = state.bees.some((other) => other !== bee && other.phase === "store" && other.store.stage === "wait");
    bee.store = { stage: "wait", cell: null, since: state.tick };
    bee.elapsed = 0;
    if (!already) record(state, "巢房已滿，帶蜜工蜂在巢內等位子。");
  }

  function arriveStore(state, bee, trips) {
    const cells = state.hive3d.cells;
    const { cell, walk } = bee.store;
    bee.pose = walk && walk.steps ? comb.arrivalPose(cells, cell, walk) : comb.workPose(cell);
    // Full or no longer usable (the queen moved in, brood): look again at once, no unload dwell.
    if (roomFor(state, bee, cell) <= 0) {
      storeAgain(state, bee, trips);
      return;
    }
    bee.store = { stage: "unload", cell };
    bee.elapsed = 0;
  }

  // The one place nectar enters a cell: the cell, the bee's cargo, delivered and the trip estimate move together.
  function unloadNectar(state, bee, trips) {
    if (pollenBee(bee)) {
      const stored = Math.min(bee.cargo, pollenRoom(state));
      state.pollenStore.pollen += stored;
      bee.cargo -= stored;
      if (trips) { trips.pollenReserved -= stored; trips.pollenView = null; } // the view is read again (pollenTurn)
      return stored;
    }
    const stored = storage.depositAt(state, bee.store.cell, bee.cargo);
    if (stored > 0) {
      bee.cargo -= stored;
      state.delivered = Math.min(Number.MAX_SAFE_INTEGER, state.delivered + stored);
      if (trips) {
        trips.nectarReserved -= stored;
        trips.room -= stored;
      }
      record(state, "工蜂 #" + bee.id + " 在第 " + (bee.store.cell + 1) + " 格存入 " + stored + " 滴花蜜。");
    }
    return stored;
  }

  function stepStore(state, bee, trips) {
    const cells = state.hive3d.cells;
    const store = bee.store;
    bee.elapsed++;
    if (store.stage === "enter") {
      if (bee.elapsed < comb.motion.portalTicks) return;
      if (store.cell === null || roomFor(state, bee, store.cell) <= 0) storeAgain(state, bee, trips);
      else storeTo(state, bee, store.cell, trips);
      return;
    }
    if (store.stage === "walk") {
      bee.pose = comb.poseAlong(cells, store.walk, bee.elapsed);
      if (bee.elapsed >= store.walk.steps) arriveStore(state, bee, trips);
      return;
    }
    if (store.stage === "unload") {
      if (bee.elapsed < comb.motion.unloadTicks) return;
      unloadNectar(state, bee, trips);
      if (bee.cargo > 0) {
        storeAgain(state, bee, trips);
        return;
      }
      const pose = comb.clonePose(bee.pose);
      delete bee.store;
      toRest(bee);
      bee.pose = pose;
      return;
    }
    // Waiting with the nectar still on the bee. Each bee looks again on its own beat, not every tick.
    if ((state.tick + bee.id) % comb.motion.storeRetryTicks !== 0) return;
    const cell = nextPlace(state, bee);
    if (cell !== null) storeTo(state, bee, cell, trips);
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

  // ---- GAME-039-B-2: abstract nectar foraging under the natural rules (09 任務單第三節) ----
  // The source is unlimited and has no stock: no flower, pool or daily total limits it. One trip brings what
  // forageYield says; how much a day brings is the result of how many bees forage, how long a trip takes, the
  // weather, the demand and the store room. state.flowers and nextFlower stay as the flight's geometry and the
  // scenery only: no natural rule reads flower.nectar, and the natural step never regrows flowers.
  // forageYield (below, with the natural parameters) is the one interface for "how much one trip takes".

  // planTrips under the natural rules (B0 report section 2): a nectar trip on its way out reserves
  // forageYield(state, "nectar"), not settings.load, and no flower is claimed. Everything else is planTrips'.
  function planTripsNatural(state, workers, room, raining, waterStock) {
    const trips = {
      room, waterStock, waterCrew: 0, waterReserved: 0,
      nectarReserved: 0, nextWater: state.tick % waterSites.length,
      pollenReserved: 0, pollenOut: 0, nectarOut: 0,
    };
    if (!raining) {
      const pollenLoad = forageYield(state, "pollen");
      const load = forageYield(state, "nectar");
      const water = forageYield(state, "water");
      for (const bee of state.bees) {
        if (bee.phase === "unload") {
          trips.waterCrew++;
          trips.waterReserved += bee.cargo;
          continue;
        }
        if (bee.phase === "store") {
          if (pollenBee(bee)) trips.pollenReserved += bee.cargo;
          else trips.nectarReserved += bee.cargo;
          continue;
        }
        if (bee.phase === "rest" || bee.phase === "eat" || bee.phase === "shelter" || bee.phase === "fan" || bee.phase === "haul" || bee.phase === "receive" ||
            bee.phase === "process") continue;
        if (bee.phase === "sleep" && !bee.sleep.outside) continue;
        const phase = bee.phase === "sleep" ? bee.sleep.resume.phase : bee.phase;
        if (isWaterTarget(bee.target)) {
          trips.waterCrew++;
          trips.waterReserved += phase === "inbound" ? bee.cargo : water;
        } else if (pollenBee(bee)) {
          if (phase === "inbound") trips.pollenReserved += bee.cargo;
          else { trips.pollenReserved += pollenLoad; trips.pollenOut++; }
        } else if (phase === "inbound") trips.nectarReserved += bee.cargo;
        else { trips.nectarReserved += load; trips.nectarOut++; }
      }
    }
    trips.desiredWater = initialWater(workers);
    const urgent = waterStock <= Math.floor(waterCapacity(workers) / 4);
    trips.maxWaterCrew = Math.ceil(workers / (urgent ? 7 : 12));
    return trips;
  }

  // dispatchWorker under the natural rules: the nectar trip goes to state.nextFlower in turn (geometry only, no
  // chooseFlower) and reserves forageYield. A yield of 0 sends nobody (and leaves target and nextFlower as they are).
  function dispatchNatural(state, bee, trips, workers) {
    if ((bee.waterRestUntil ?? 0) <= state.tick && (trips.waterStock <= lowWater(workers) || trips.waterCrew > 0) &&
        trips.waterStock + trips.waterReserved < trips.desiredWater && trips.waterCrew < trips.maxWaterCrew) {
      bee.target = flowerSites.length + trips.nextWater;
      trips.nextWater = (trips.nextWater + 1) % waterSites.length;
      trips.waterCrew++;
      trips.waterReserved += forageYield(state, "water");
    } else if (pollenTurn(state, trips)) {
      const target = state.nextFlower;
      trips.pollenReserved += forageYield(state, "pollen");
      trips.pollenOut++;
      state.nextFlower = (target + 1) % flowerSites.length;
      bee.target = target;
      bee.cargoKind = "pollen";
    } else {
      if (trips.room <= trips.nectarReserved) return;
      const load = forageYield(state, "nectar");
      if (load <= 0) return;
      const target = state.nextFlower;
      trips.nectarOut++;
      trips.nectarReserved += load;
      state.nextFlower = (target + 1) % flowerSites.length;
      bee.target = target;
    }
    startLeave(state, bee);
  }

  // gatherCargo under the natural rules: the cargo is forageYield, the flower is neither read nor changed. The
  // reservation needs no correction: planTripsNatural counted this bee with the same forageYield this tick.
  // A cargo of 0 comes home empty-handed (deliverCargo's dry-flower path): nothing is unloaded or lost.
  function gatherNatural(state, bee) {
    bee.cargo = forageYield(state, isWaterTarget(bee.target) ? "water" : pollenBee(bee) ? "pollen" : "nectar");
    bee.phase = "inbound";
  }

  // Water keeps its existing handoff at the old entrance (GAME-035 leaves it for a later round). Nectar now
  // comes in through an entrance and is unloaded into a cell by the bee itself, never thrown away.
  function deliverCargo(state, bee) {
    if (isWaterTarget(bee.target)) {
      bee.phase = "unload";
      bee.elapsed = 0;
      return;
    }
    if (bee.cargo > 0) {
      startStore(state, bee);
      return;
    }
    // A flower that had run dry: nothing to unload, the bee just comes in.
    delete bee.cargoKind;
    toRest(bee);
    bee.pose = comb.entrancePose(state.hive3d.cells, 0);
  }

  // ---- GAME-036 stamina and sleep ----
  // Runs first in advanceWorkers, so this tick's work offers and falling asleep use the same threshold.
  // Work costs stamina; idle (rest) and waiting out rain (shelter) keep it; sleeping restores it, at the same rate
  // indoors and out. An idle bee below the threshold falls asleep where it is (keeping its comb pose, giving up its
  // idle spot). A bee out in the field that runs out falls asleep on the spot, freezing its trip. Waking restores
  // the idle state indoors, or the frozen trip outside, which then carries on under the usual rules (rain included).
  function updateStamina(state) {
    const low = lowAt(state.tick);
    for (const bee of state.bees) {
      // Every bee carries an explicit stamina from its first tick on (save v14 requires one).
      if (bee.stamina === undefined) bee.stamina = stamina.max;
      if (bee.phase === "sleep") {
        bee.stamina = Math.min(stamina.max, staminaOf(bee) + stamina.recover);
        if (bee.stamina >= stamina.wake) wake(state, bee);
        continue;
      }
      if (workPhases.has(bee.phase)) {
        bee.stamina = Math.max(0, staminaOf(bee) - stamina.drain);
        if (bee.stamina === 0 && fieldPhases.has(bee.phase)) {
          bee.sleep = { at: state.tick, outside: true, resume: { phase: bee.phase, elapsed: bee.elapsed } };
          bee.phase = "sleep";
          bee.elapsed = 0;
        }
      } else if (bee.phase === "rest" && bee.elapsed >= 0 && staminaOf(bee) < low) {
        // A receiver finishing its handoff (elapsed −1) is still busy this tick.
        ensurePose(state, bee);
        delete bee.rest;
        bee.sleep = { at: state.tick, outside: false };
        bee.phase = "sleep";
        bee.elapsed = 0;
      }
    }
  }

  function wake(state, bee) {
    const sleep = bee.sleep;
    delete bee.sleep;
    bee.elapsed = 0;
    if (sleep.outside) {
      bee.phase = sleep.resume.phase;
      bee.elapsed = sleep.resume.elapsed;
      return;
    }
    bee.phase = "rest";
    ensurePose(state, bee);
  }

  const tired = (state, bee) => staminaOf(bee) < lowAt(state.tick);

  function advanceWorkers(state, workers, room, raining, capacity, water) {
    updateStamina(state);
    const trips = planTrips(state, workers, room, raining, water.stock);
    const night = isNight(state.tick);
    const ranks = roleRanks(state);
    // Every 48 ticks, indoor workers rejoin the same draw as foragers. Between draws they keep their trip.
    const rebalance = state.tick % 48 === 0;
    const turn = Math.floor(state.tick / 48);
    const openCells = [];
    for (let index = 0; index < state.stores.length; index++) {
      if (storage.processable(state.stores[index])) openCells.push(index);
    }
    const openSet = new Set(openCells);
    let committed = 0;
    const resting = new Set();
    const fanning = new Map();
    const hauling = new Map();
    for (const bee of state.bees) {
      // GAME-036: only an awake bee at or above the threshold may take work. Indoor sleepers hold no seat;
      // a sleeper out in the field still holds its field seat.
      if (bee.phase === "sleep") {
        if (bee.sleep.outside) committed++;
        continue;
      }
      if (bee.phase === "rest") {
        if (!tired(state, bee)) resting.add(bee.id);
      } else if (bee.phase === "fan") fanning.set(bee.id, bee.cell);
      else if (bee.phase === "haul") hauling.set(bee.id, bee);
      // GAME-035: a bee bringing nectar indoors holds no field seat.
      else if (bee.phase !== "shelter" && bee.phase !== "unload" && bee.phase !== "receive" && bee.phase !== "store") committed++;
    }
    const pool = new Set(resting);
    const byId = new Map(state.bees.map((bee) => [bee.id, bee]));
    const crews = fieldCrews(trips, workers, capacity);
    const budget = Math.min(workers, crews.waterOpen + (night ? nightNectar(crews.nectarCrew) : crews.nectarCrew));
    const fieldNeed = raining ? 0 : Math.max(0, budget - committed);
    const taken = new Set();
    const fanAssign = new Map();
    const haulAssign = new Map();
    for (const [id, bee] of hauling) {
      if (!bee.haul.picked && !haulStillOpen(state, bee)) continue;
      // GAME-036: a tired porter that has not picked up yet is released; one carrying honey delivers first.
      if (!bee.haul.picked && tired(state, bee)) continue;
      haulAssign.set(id, bee.haul);
    }
    // GAME-036: a tired fanner leaves at once; the ripening count stays on the cell's batches.
    if (rebalance) {
      for (const id of fanning.keys()) if (!tired(state, byId.get(id))) pool.add(id);
    } else {
      for (const [id, cell] of fanning) if (openSet.has(cell) && !tired(state, byId.get(id))) fanAssign.set(id, cell);
    }
    const fanRank = new Map(ranks.fan.map((id, index) => [id, index]));
    const assignable = (role) => openHaulJobs(state, haulAssign, role);
    const fanSeats = rebalance ? openCells.length : openCells.filter((cell) => ![...fanAssign.values()].includes(cell)).length;
    const receivers = water.ready.length ? [...pool].filter((id) => {
      const bee = byId.get(id);
      return bee.elapsed >= 0 &&
        (bee.heldWater || 0) < heldWaterCapacity;
    }).sort((a, b) => {
      const ageDistance = (id) => Math.abs((state.tick - byId.get(id).bornAt) / ticksPerDay - 15);
      return ageDistance(a) - ageDistance(b) || fanRank.get(a) - fanRank.get(b);
    }) : [];
    const quotas = seatQuotas(pool.size, [
      { name: "fan", count: night ? nightFan(fanSeats) : fanSeats },
      { name: "queen", count: assignable("queen").length },
      { name: "larva", count: assignable("larva").length },
      { name: "field", count: fieldNeed },
      { name: "receive", count: Math.min(receivers.length, water.ready.length) },
    ], turn);
    const receiverIds = takeIds(receivers, pool, quotas.receive, taken);
    const receiveAssign = new Map(receiverIds.map((id, index) => [id, water.ready[index].id]));
    const fieldIds = new Set(takeIds(ranks.field, pool, quotas.field, taken));
    if (rebalance) {
      // Field demand can pull an unpicked hauler or a fanner. A bee who stays keeps the same trip.
      const keepers = [...fanning.entries()].filter(([id, cell]) => !fieldIds.has(id) && openSet.has(cell) && pool.has(id));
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
    }
    const fanCells = openCells.filter((cell) => ![...fanAssign.values()].includes(cell));
    const fanRoom = rebalance ? Math.max(0, quotas.fan - [...fanAssign.keys()].filter((id) => pool.has(id)).length) : quotas.fan;
    const fanIds = takeIds(ranks.fan, pool, Math.min(fanCells.length, fanRoom), taken);
    for (let index = 0; index < fanIds.length; index++) fanAssign.set(fanIds[index], fanCells[index]);
    const mealOrder = turn % 2 === 0 ? ["queen", "larva"] : ["larva", "queen"];
    for (const role of mealOrder) {
      if (!quotas[role]) continue;
      const jobs = assignable(role).slice(0, quotas[role]);
      const ids = takeIds(ranks[role], pool, jobs.length, taken);
      for (let index = 0; index < ids.length; index++) haulAssign.set(ids[index], jobs[index]);
    }
    const fanned = new Set();
    // Later workers in this tick see the reservations and deliveries of earlier workers.
    for (const bee of state.bees) {
      if (bee.phase === "unload" || bee.phase === "receive" || bee.phase === "sleep") continue;
      if (bee.phase === "store") {
        stepStore(state, bee, trips);
        continue;
      }
      if (bee.phase === "leave") {
        stepLeave(state, bee, raining);
        continue;
      }
      if (bee.phase === "rest" || bee.phase === "fan" || bee.phase === "haul") ensurePose(state, bee);
      if (receiveAssign.has(bee.id)) {
        if (bee.phase === "fan") releaseFan(state, bee, false);
        delete bee.pose;
        delete bee.cell;
        delete bee.haul;
        bee.phase = "receive";
        bee.elapsed = 0;
        bee.waterFrom = receiveAssign.get(bee.id);
        continue;
      }
      if (raining && (bee.phase === "outbound" || bee.phase === "gather")) {
        bee.recall = { phase: bee.phase, elapsed: bee.elapsed + 1 };
        bee.phase = "shelter";
        bee.elapsed = 0;
        delete bee.pose;
        continue;
      }
      if (bee.phase === "fan" && haulAssign.has(bee.id)) {
        const travel = interiorTravel(state, bee.id, bee.cell);
        const mix = travel <= 0 ? 1 : Math.min(1, bee.elapsed / travel);
        bee.pose = comb.poseOnPath(state.hive3d.cells, bee.pose, bee.cell, mix);
        startHaul(state, bee, haulAssign.get(bee.id));
        continue;
      }
      if (bee.phase === "haul") {
        const job = haulAssign.get(bee.id);
        if (!bee.haul.picked && !job) {
          releaseHaul(state, bee, fieldIds.has(bee.id));
          continue;
        }
        if (!bee.haul.picked && (job.source !== bee.haul.source || job.target !== bee.haul.target || job.role !== bee.haul.role)) {
          startHaul(state, bee, job);
          continue;
        }
        stepHaul(state, bee);
        continue;
      }
      if (bee.phase === "fan") {
        const cell = fanAssign.get(bee.id);
        if (cell === undefined) {
          releaseFan(state, bee, fieldIds.has(bee.id));
        } else if (cell !== bee.cell) {
          startFan(state, bee, cell);
          continue;
        } else {
          const travel = interiorTravel(state, bee.id, bee.cell);
          if (bee.elapsed >= travel && !fanned.has(bee.cell)) {
            fanned.add(bee.cell);
            storage.fan(state, bee.cell);
          }
          bee.elapsed++;
          if (!storage.processable(state.stores[bee.cell])) releaseFan(state, bee, false);
          continue;
        }
      }
      bee.elapsed++;
      const duration = bee.phase === "shelter" ? shelterTicks(bee) : phaseTicks(bee.phase, bee.target);
      // GAME-034: an idle bee stays on its spot; settleRest moves it there and keeps it (replaces the GAME-033 ring walk).
      if (bee.elapsed < duration) continue;
      bee.elapsed = 0;
      switch (bee.phase) {
        case "rest":
          if (haulAssign.has(bee.id)) startHaul(state, bee, haulAssign.get(bee.id));
          else if (fanAssign.has(bee.id)) startFan(state, bee, fanAssign.get(bee.id));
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
          toRest(bee);
          bee.pose = comb.entrancePose(state.hive3d.cells, 0);
          break;
        case "inbound":
          deliverCargo(state, bee);
          break;
      }
    }
  }

  // GAME-039-B-1: advanceWorkers under the natural rules. A copy of advanceWorkers (b1-design.md section 2):
  // the controller (colony-jobs.js) decides each bee's category every game hour; each tick the legacy item counts
  // take workers only from the idle bees of that category. The per-bee loop is unchanged.
  function advanceWorkersNatural(state, workers, room, raining, capacity, water) {
    updateStamina(state);
    decaySatiety(state);
    const trips = planTripsNatural(state, workers, room, raining, water.stock);
    trips.capacity = capacity;
    const night = isNight(state.tick);
    // B-1: every game hour the controller sets each bee's category (bee.job); fanners rejoin their category's draw.
    const rebalance = jobsOf().shouldEvaluate(state.tick);
    if (rebalance) evaluateJobs(state, trips);
    const ranks = state.jobs.order;
    const turn = Math.floor(state.tick / 48);
    const openCells = [];
    for (let index = 0; index < state.stores.length; index++) {
      if (storage.processable(state.stores[index])) openCells.push(index);
    }
    const openSet = new Set(openCells);
    let committed = 0;
    const resting = new Set();
    const fanning = new Map();
    const hauling = new Map();
    const eaters = new Set();
    const sat = satP(state);
    for (const bee of state.bees) {
      // GAME-036: only an awake bee at or above the threshold may take work. Indoor sleepers hold no seat;
      // a sleeper out in the field still holds its field seat.
      if (bee.phase === "sleep") {
        if (bee.sleep.outside) committed++;
        continue;
      }
      if (bee.phase === "rest") {
        // GAME-039-B-4 (3.3): a hungry idle bee eats if the honey can be spent now, at the start; else it stays idle.
        // Nothing else is invalidated: the plan's room only gets more conservative, as with a process's honey.
        if (bee.elapsed >= 0 && satOf(state, bee) < sat.seekBelow && storage.spend(state, sat.honeyPerMeal)) {
          eaters.add(bee.id);
          continue;
        }
        if (!tired(state, bee)) resting.add(bee.id);
      } else if (bee.phase === "fan") fanning.set(bee.id, bee.cell);
      else if (bee.phase === "haul") hauling.set(bee.id, bee);
      // GAME-035: a bee bringing nectar indoors holds no field seat (nor does an eating one, GAME-039-B-4).
      else if (bee.phase !== "shelter" && bee.phase !== "unload" && bee.phase !== "receive" && bee.phase !== "store" && bee.phase !== "process" &&
        bee.phase !== "eat") committed++;
    }
    const pool = new Set(resting);
    const pools = { forage: new Set(), indoor: new Set(), nurse: new Set() };
    const byId = new Map(state.bees.map((bee) => [bee.id, bee]));
    const crews = fieldCrews(trips, workers, capacity);
    const budget = Math.min(workers, crews.waterOpen + (night ? nightNectar(crews.nectarCrew) : crews.nectarCrew));
    const fieldNeed = raining ? 0 : Math.max(0, budget - committed);
    const taken = new Set();
    const fanAssign = new Map();
    const haulAssign = new Map();
    for (const [id, bee] of hauling) {
      if (!bee.haul.picked && !haulStillOpen(state, bee)) continue;
      // GAME-036: a tired porter that has not picked up yet is released; one carrying honey delivers first.
      if (!bee.haul.picked && (tired(state, bee) || bee.job !== "nurse")) continue;
      haulAssign.set(id, bee.haul);
    }
    // GAME-036: a tired fanner leaves at once; the ripening count stays on the cell's batches.
    if (rebalance) {
      for (const id of fanning.keys()) if (!tired(state, byId.get(id))) pool.add(id);
    } else {
      for (const [id, cell] of fanning) if (openSet.has(cell) && !tired(state, byId.get(id))) fanAssign.set(id, cell);
    }
    for (const id of pool) pools[byId.get(id).job]?.add(id);
    const fanRank = new Map(ranks.indoor.map((id, index) => [id, index]));
    const assignable = (role) => openHaulJobs(state, haulAssign, role);
    const fanSeats = rebalance ? openCells.length : openCells.filter((cell) => ![...fanAssign.values()].includes(cell)).length;
    // B-1 R6 (07 任務單 16.3): receiving water is a short handover, not a category's work, as in legacy: any idle
    // bee with room may receive, whatever its job, in the legacy order (age near 15 days, then the legacy fan
    // draw). It changes no job and counts in no seat.
    let legacyFanRank;
    const receivers = water.ready.length ? [...pool].filter((id) => {
      const bee = byId.get(id);
      return bee.elapsed >= 0 &&
        (bee.heldWater || 0) < heldWaterCapacity;
    }).sort((a, b) => {
      legacyFanRank ??= new Map(roleRanks(state).fan.map((id, index) => [id, index]));
      const ageDistance = (id) => Math.abs((state.tick - byId.get(id).bornAt) / ticksPerDay - 15);
      return ageDistance(a) - ageDistance(b) || legacyFanRank.get(a) - legacyFanRank.get(b);
    }) : [];
    const quotas = {
      ...seatQuotas(pools.indoor.size, [
        { name: "fan", count: night ? nightFan(fanSeats) : fanSeats },
      ], turn),
      receive: Math.min(receivers.length, water.ready.length),
      ...seatQuotas(pools.nurse.size, [
        { name: "queen", count: assignable("queen").length },
        { name: "larva", count: assignable("larva").length },
      ], turn),
      field: Math.min(fieldNeed, pools.forage.size),
    };
    const receiverIds = takeIds(receivers, pool, quotas.receive, taken);
    const receiveAssign = new Map(receiverIds.map((id, index) => [id, water.ready[index].id]));
    const fieldIds = new Set(takeIds(ranks.forage, pools.forage, quotas.field, taken));
    if (rebalance) {
      // Field demand can pull an unpicked hauler or a fanner. A bee who stays keeps the same trip.
      const keepers = [...fanning.entries()].filter(([id, cell]) => !fieldIds.has(id) && openSet.has(cell) && pools.indoor.has(id));
      keepers.sort((a, b) => {
        const aArrived = byId.get(a[0]).elapsed >= interiorTravel(state, a[0], a[1]) ? 0 : 1;
        const bArrived = byId.get(b[0]).elapsed >= interiorTravel(state, b[0], b[1]) ? 0 : 1;
        return aArrived - bArrived || (fanRank.get(a[0]) ?? Infinity) - (fanRank.get(b[0]) ?? Infinity) || a[0] - b[0];
      });
      const held = new Set();
      for (const [id, cell] of keepers) {
        if (fanAssign.size >= quotas.fan || taken.has(id) || held.has(cell)) continue;
        fanAssign.set(id, cell);
        taken.add(id);
        held.add(cell);
      }
    }
    const fanCells = openCells.filter((cell) => ![...fanAssign.values()].includes(cell));
    const fanRoom = rebalance ? Math.max(0, quotas.fan - [...fanAssign.keys()].filter((id) => pools.indoor.has(id)).length) : quotas.fan;
    const fanIds = takeIds(ranks.indoor, pools.indoor, Math.min(fanCells.length, fanRoom), taken);
    for (let index = 0; index < fanIds.length; index++) fanAssign.set(fanIds[index], fanCells[index]);
    const mealOrder = turn % 2 === 0 ? ["queen", "larva"] : ["larva", "queen"];
    for (const role of mealOrder) {
      if (!quotas[role]) continue;
      const jobs = assignable(role).slice(0, quotas[role]);
      const ids = takeIds(ranks.nurse, pools.nurse, jobs.length, taken);
      for (let index = 0; index < ids.length; index++) haulAssign.set(ids[index], jobs[index]);
    }
    // GAME-039-B-3: processing raw pollen into bee bread, from the indoor bees left after fanning.
    const processing = new Set(takeIds(ranks.indoor, pools.indoor, openProcessPlaces(state), taken));
    const fanned = new Set();
    // Later workers in this tick see the reservations and deliveries of earlier workers.
    for (const bee of state.bees) {
      if (bee.phase === "unload" || bee.phase === "receive" || bee.phase === "sleep") continue;
      if (bee.phase === "eat") {
        stepEat(state, bee);
        continue;
      }
      if (bee.phase === "store") {
        stepStore(state, bee, trips);
        continue;
      }
      if (bee.phase === "leave") {
        stepLeave(state, bee, raining);
        continue;
      }
      if (bee.phase === "rest" || bee.phase === "fan" || bee.phase === "haul") ensurePose(state, bee);
      if (eaters.has(bee.id)) {
        startEat(state, bee);
        continue;
      }
      if (receiveAssign.has(bee.id)) {
        if (bee.phase === "fan") releaseFan(state, bee, false);
        delete bee.pose;
        delete bee.cell;
        delete bee.haul;
        bee.phase = "receive";
        bee.elapsed = 0;
        bee.waterFrom = receiveAssign.get(bee.id);
        continue;
      }
      if (raining && (bee.phase === "outbound" || bee.phase === "gather")) {
        bee.recall = { phase: bee.phase, elapsed: bee.elapsed + 1 };
        bee.phase = "shelter";
        bee.elapsed = 0;
        delete bee.pose;
        continue;
      }
      if (bee.phase === "process") {
        stepProcess(state, bee);
        continue;
      }
      if (bee.phase === "fan" && haulAssign.has(bee.id)) {
        const travel = interiorTravel(state, bee.id, bee.cell);
        const mix = travel <= 0 ? 1 : Math.min(1, bee.elapsed / travel);
        bee.pose = comb.poseOnPath(state.hive3d.cells, bee.pose, bee.cell, mix);
        startHaul(state, bee, haulAssign.get(bee.id));
        continue;
      }
      if (bee.phase === "haul") {
        const job = haulAssign.get(bee.id);
        if (!bee.haul.picked && !job) {
          releaseHaul(state, bee, fieldIds.has(bee.id));
          continue;
        }
        if (!bee.haul.picked && (job.source !== bee.haul.source || job.target !== bee.haul.target || job.role !== bee.haul.role)) {
          startHaul(state, bee, job);
          continue;
        }
        stepHaul(state, bee);
        continue;
      }
      if (bee.phase === "fan") {
        const cell = fanAssign.get(bee.id);
        if (cell === undefined) {
          releaseFan(state, bee, fieldIds.has(bee.id));
        } else if (cell !== bee.cell) {
          startFan(state, bee, cell);
          continue;
        } else {
          const travel = interiorTravel(state, bee.id, bee.cell);
          if (bee.elapsed >= travel && !fanned.has(bee.cell)) {
            fanned.add(bee.cell);
            storage.fan(state, bee.cell);
          }
          bee.elapsed++;
          if (!storage.processable(state.stores[bee.cell])) releaseFan(state, bee, false);
          continue;
        }
      }
      bee.elapsed++;
      const duration = bee.phase === "shelter" ? shelterTicks(bee) : phaseTicks(bee.phase, bee.target);
      // GAME-034: an idle bee stays on its spot; settleRest moves it there and keeps it (replaces the GAME-033 ring walk).
      if (bee.elapsed < duration) continue;
      bee.elapsed = 0;
      switch (bee.phase) {
        case "rest":
          if (haulAssign.has(bee.id)) startHaul(state, bee, haulAssign.get(bee.id));
          else if (fanAssign.has(bee.id)) startFan(state, bee, fanAssign.get(bee.id));
          else if (processing.has(bee.id)) startProcess(state, bee);
          else if (fieldIds.has(bee.id)) dispatchNatural(state, bee, trips, workers);
          break;
        case "outbound":
          bee.phase = "gather";
          break;
        case "gather":
          gatherNatural(state, bee);
          break;
        case "shelter":
          delete bee.recall;
          toRest(bee);
          bee.pose = comb.entrancePose(state.hive3d.cells, 0);
          break;
        case "inbound":
          deliverCargo(state, bee);
          break;
      }
    }
  }

  // ---- GAME-034 idle (閒置待命) ----
  // This is idle, not sleep: GAME-036 owns stamina and sleeping. An idle bee walks once to a spot and stays there.
  // It borrows an empty cell when one is close, otherwise a free rim edge. The spot is drawn and reported only:
  // cellFree, deposit, usable slots and every laying, storing or capacity rule ignore it. When a formal use
  // takes the cell, that use happens on its own tick as before and the bee is woken to clear out.
  // Spots are chosen only when a bee becomes idle or loses its spot, never by scanning every bee each tick.
  const restReach = 4;
  const restOrders = new WeakMap();
  const unitCenter = (cell) => ({ x: Math.sqrt(3) * (cell.q + cell.r / 2), y: 1.5 * cell.r });

  function restOrder(cells, from) {
    let memory = restOrders.get(cells);
    if (!memory || memory.length !== cells.length) {
      memory = { length: cells.length, orders: new Map() };
      restOrders.set(cells, memory);
    }
    if (!memory.orders.has(from)) {
      const distance = cells.map((_, index) => routeDistance(cells, from, index));
      const order = cells.map((_, index) => index).sort((a, b) => distance[a] - distance[b] || a - b);
      memory.orders.set(from, { order, distance });
    }
    return memory.orders.get(from);
  }

  // A cell an idle bee may not borrow: it holds stores or brood, the queen is on or heading to it, or a bee
  // has just emerged from it.
  function restBlocked(state, broodCells, index) {
    const { queen, emergence } = state;
    return !!state.stores[index] || broodCells.has(index) || queen.cell === index || queen.crawl?.to === index
      || (emergence?.cell === index && state.tick - emergence.tick < 45);
  }

  function restKey(cells, rest) {
    if (rest.cell !== undefined) return "c" + rest.cell;
    return rest.spot.s > 0 && rest.spot.z === undefined ? comb.edgeKey(cells, rest.spot.cell, rest.spot.k) : null;
  }

  function placeRest(state, bee, taken, broodCells) {
    const cells = state.hive3d.cells;
    const pose = bee.pose;
    const { order, distance } = restOrder(cells, pose.cell);
    const here = comb.vertexXY(cells[pose.cell], pose.k, 1, unitCenter);
    for (const index of order) {
      if (distance[index] > restReach) break;
      if (restBlocked(state, broodCells, index) || taken.has("c" + index)) continue;
      let k = 0;
      let best = Infinity;
      for (let corner = 0; corner < 6; corner++) {
        const point = comb.vertexXY(cells[index], corner, 1, unitCenter);
        const gap = Math.hypot(point.x - here.x, point.y - here.y);
        if (gap < best - 1e-9) {
          best = gap;
          k = corner;
        }
      }
      const walk = comb.plan(cells, pose, index, k);
      return { at: state.tick, walk, spot: { cell: index, k, s: 0 }, cell: index };
    }
    for (const index of order) {
      for (let turn = 0; turn < 6; turn++) {
        const k = (turn + bee.id) % 6;
        if (taken.has(comb.edgeKey(cells, index, k))) continue;
        const to = comb.plan(cells, pose, index, k);
        const last = { kind: "rim", cell: index, k, s0: 0, s1: comb.motion.restSlot, ticks: comb.motion.restSlot };
        const walk = { from: comb.clonePose(to.from), steps: to.steps + last.ticks, legs: [...to.legs, last] };
        return { at: state.tick, walk, spot: { cell: index, k, s: comb.motion.restSlot } };
      }
    }
    return { at: state.tick, walk: { from: comb.clonePose(pose), steps: 0, legs: [] }, spot: comb.clonePose(pose) };
  }

  // Runs once per tick after every formal rule, so laying, storing and the rest of the tick never see an idle spot.
  function settleRest(state) {
    const cells = state.hive3d.cells;
    if (!cells.length) return;
    let broodCells = null;
    const brood = () => broodCells ??= new Set(state.brood.map((young) => young.cell));
    let needers = null;
    for (const bee of state.bees) {
      if (bee.phase !== "rest") {
        if (bee.rest) delete bee.rest;
        continue;
      }
      // advanceWorkers already checked every older idle bee's pose this tick; only a newborn has none yet.
      if (!bee.pose) {
        if (state.emergence?.tick === state.tick && cells[state.emergence.cell]) bee.pose = comb.workPose(state.emergence.cell);
        else ensurePose(state, bee);
      }
      const rest = bee.rest;
      if (!rest) {
        (needers ??= []).push(bee);
        continue;
      }
      if (rest.woke !== undefined) {
        if (state.tick - rest.at >= comb.motion.wakeTicks) (needers ??= []).push(bee);
        continue;
      }
      const elapsed = state.tick - rest.at;
      if (elapsed > 0 && elapsed <= rest.walk.steps) bee.pose = comb.poseAlong(cells, rest.walk, elapsed);
      if (rest.cell !== undefined && restBlocked(state, brood(), rest.cell)) {
        // Woken: the formal use already happened this tick; the bee only clears out (about 2 s at 1×).
        if (elapsed >= rest.walk.steps) bee.rest = { woke: rest.cell, at: state.tick };
        else (needers ??= []).push(bee);
      }
    }
    if (!needers) return;
    const waiting = new Set(needers);
    const taken = new Set();
    for (const bee of state.bees) {
      if (bee.phase !== "rest" || !bee.rest || waiting.has(bee) || bee.rest.woke !== undefined) continue;
      const key = restKey(cells, bee.rest);
      if (key) taken.add(key);
    }
    needers.sort((a, b) => a.id - b.id);
    for (const bee of needers) {
      bee.rest = placeRest(state, bee, taken, brood());
      const key = restKey(cells, bee.rest);
      if (key) taken.add(key);
    }
  }

  // Whether an idle bee is settled inside a borrowed cell (for the cell info). Read from the state, not the 2D.
  function restingIn(state, index) {
    return state.bees.filter((bee) => bee.phase === "rest" && bee.rest && bee.rest.cell === index
      && state.tick - bee.rest.at >= bee.rest.walk.steps).map((bee) => bee.id);
  }

  function validRest(rest, cellCount, tick) {
    if (!rest || typeof rest !== "object" || Array.isArray(rest)) return false;
    const index = (value) => Number.isSafeInteger(value) && value >= 0 && value < cellCount;
    if (!Number.isSafeInteger(rest.at) || rest.at < 0 || rest.at > tick) return false;
    if (rest.woke !== undefined) return Object.keys(rest).length === 2 && index(rest.woke);
    return comb.validWalk(rest.walk, cellCount) && comb.validPose(rest.spot, cellCount)
      && (rest.cell === undefined || index(rest.cell) && rest.spot.cell === rest.cell && rest.spot.s === 0)
      && Object.keys(rest).every((key) => ["at", "walk", "spot", "cell"].includes(key));
  }

  // ---- GAME-035 save v12 → v13: the vertical seams are gone ----
  // A bee or the queen on a seam lands on the nearer end; any walk that used a seam is planned again from
  // where the bee now is, to the same goal. Cells, IDs, cargo, stock and jobs are untouched; nothing settles.
  function migrateEntrances(state) {
    const cells = state.hive3d.cells;
    for (const bee of state.bees) {
      const seamPose = bee.pose && bee.pose.z !== undefined;
      if (seamPose) bee.pose = comb.landPose(bee.pose);
      if (bee.phase === "haul" && bee.haul && bee.haul.walk && (seamPose || comb.hasSeam(bee.haul.walk))) {
        const goal = bee.haul.stage === "toSource" ? bee.haul.source : bee.haul.target;
        const walk = comb.plan(cells, bee.pose, goal);
        bee.elapsed = 0;
        if (walk.steps > 0) bee.haul.walk = walk;
        else arriveTravel(state, bee);
      }
      if (bee.rest && (seamPose || comb.hasSeam(bee.rest.walk) || bee.rest.spot?.z !== undefined)) delete bee.rest;
    }
    const crawl = state.queen.crawl;
    if (crawl && comb.hasSeam(crawl)) {
      const at = comb.landPose(comb.poseAlong(cells, crawl, crawl.elapsed));
      const walk = comb.plan(cells, at, crawl.to);
      state.queen.crawl = { to: crawl.to, elapsed: 0, from: walk.from, steps: walk.steps, legs: walk.legs };
    }
  }

  // After growth removed a temporary entrance: every route that used it is planned again from the bee's current,
  // legal position to the same goal. A bee standing inside that entrance lands on the nearer end first.
  function rerouteAfterGrowth(state) {
    const cells = state.hive3d.cells;
    const land = (pose) => pose && pose.z !== undefined && !comb.poseOk(cells, pose)
      ? { cell: pose.z < comb.motion.portalTicks / 2 ? pose.cell : pose.to, k: pose.k, s: 0 } : pose;
    for (const bee of state.bees) {
      if (bee.pose) bee.pose = land(bee.pose);
      if (bee.phase === "haul" && bee.haul.walk && !comb.routeOk(cells, bee.haul.walk)) {
        const goal = bee.haul.stage === "toSource" ? bee.haul.source : bee.haul.target;
        const walk = comb.plan(cells, bee.pose, goal);
        bee.elapsed = 0;
        if (walk.steps > 0) bee.haul.walk = walk;
        else arriveTravel(state, bee);
      } else if (bee.phase === "store" && bee.store.walk && !comb.routeOk(cells, bee.store.walk)) {
        storeTo(state, bee, bee.store.cell, null);
      } else if (bee.phase === "leave" && !comb.routeOk(cells, bee.exit.walk)) {
        const walked = bee.exit.walk.steps;
        if (bee.elapsed < walked) {
          const goal = comb.entrancePose(cells, currentCell(cells, bee.pose));
          bee.exit = { walk: comb.plan(cells, bee.pose, goal.cell, goal.k) };
          bee.elapsed = 0;
        } else {
          // Already inside the entrance: it finishes going through from where it stands.
          bee.exit = { walk: { from: comb.clonePose(bee.pose), steps: 0, legs: [] } };
          bee.elapsed -= walked;
        }
      }
      if (bee.rest && (!comb.routeOk(cells, bee.rest.walk) || !comb.poseOk(cells, bee.rest.spot))) delete bee.rest;
    }
    const crawl = state.queen.crawl;
    if (crawl && !comb.routeOk(cells, crawl)) {
      const at = land(comb.poseAlong(cells, crawl, crawl.elapsed));
      const walk = comb.plan(cells, at, crawl.to);
      state.queen.crawl = { to: crawl.to, elapsed: 0, from: walk.from, steps: walk.steps, legs: walk.legs };
    }
  }

  // GAME-035 phases for the save check. Cell bounds are checked again against the real cell list by save.js.
  function validTrip(bee, cellCount, tick) {
    const index = (value) => Number.isSafeInteger(value) && value >= 0 && value < cellCount;
    const count = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
    if (bee.phase === "leave") {
      const walk = bee.exit && bee.exit.walk;
      return bee.cargo === 0 && Number.isSafeInteger(bee.target) && bee.target >= 0 && bee.target < tripSites.length
        && !Object.hasOwn(bee, "store") && Object.keys(bee.exit).length === 1 && comb.validWalk(walk, cellCount)
        && count(bee.elapsed, 0, walk.steps + comb.motion.portalTicks - 1) && comb.validPose(bee.pose, cellCount);
    }
    if (bee.phase !== "store") return false;
    const store = bee.store;
    if (!store || typeof store !== "object" || bee.target !== null || !count(bee.cargo, 1, maxCargo)
        || Object.hasOwn(bee, "exit") || !comb.validPose(bee.pose, cellCount)) return false;
    const keys = Object.keys(store);
    if (store.stage === "enter") {
      return (store.cell === null || index(store.cell)) && keys.length === 2 && count(bee.elapsed, 0, comb.motion.portalTicks - 1);
    }
    if (store.stage === "walk") {
      return index(store.cell) && keys.length === 3 && comb.validWalk(store.walk, cellCount) && store.walk.steps > 0
        && count(bee.elapsed, 0, store.walk.steps - 1);
    }
    if (store.stage === "unload") return index(store.cell) && keys.length === 2 && count(bee.elapsed, 0, comb.motion.unloadTicks - 1);
    if (store.stage === "wait") {
      return store.cell === null && keys.length === 3 && count(store.since, 0, tick) && count(bee.elapsed, 0, Number.MAX_SAFE_INTEGER);
    }
    return false;
  }

  function expandHive(state) {
    const cost = expansionCost(state);
    if (state.cells.length < maxCells && state.tick >= state.buildAt && storage.spend(state, cost)) {
      const nextCell = sites[state.cells.length];
      const before = comb.entrances(state.hive3d.cells).temporary;
      space.appendCell(state.hive3d);
      // A new cell can join an island to its layer. Its temporary entrance then goes away, and anyone whose
      // route used it plans again from where it is now (GAME-035).
      state.stores.push(null);
      state.cells.push({ ...nextCell });
      const after = comb.entrances(state.hive3d.cells).set;
      if (before.some((index) => !after.has(index))) rerouteAfterGrowth(state);
      state.buildAt = state.tick + buildDelay(state.cells.length);
      record(state, "蜂群用 " + cost + " 滴蜂蜜擴建了第 " + state.cells.length + " 格蜂巢。");
    }
  }

  // GAME-039-0: the legacy rules, rulesVersion 1. This is the body of the old step(), moved here unchanged.
  function stepLegacy(state) {
    state.tick++;
    expireWorkers(state);
    storage.restore(state);
    const stock = storage.summary(state);
    const room = stock.capacity - stock.total;
    const workers = state.bees.length;
    consumeWater(state, workers);
    const water = advanceWater(state, workers);
    regrowFlowers(state);
    const raining = updateWeather(state);
    advanceWorkers(state, workers, room, raining, stock.capacity, water);
    expandHive(state);
    nursery.step(state, newWorker, record, storage);
    settleRest(state);
  }

  // ---- GAME-039-0: rules version, Game Over, calendar and the save v15 defaults ----
  // Every rule entry (advance, advanceElapsed, offline catch-up through advanceElapsed) goes through step(), and
  // step() is the only caller of stepLegacy / stepNatural, so the two rule sets can never run on the same state.
  const rulesVersions = Object.freeze({ legacy: 1, natural: 2 });
  let naturalSteps = 0;
  let colonyParams;
  const paramsOf = () => colonyParams ??= typeof module === "object" ? require("./colony-params.js") : globalThis.ColonyParams;

  function step(state) {
    if (state.ended) return;
    const rules = state.rulesVersion ?? rulesVersions.legacy;
    if (rules === rulesVersions.legacy) stepLegacy(state);
    else if (rules === rulesVersions.natural) stepNatural(state);
    else throw new Error("GAME-039: unknown rulesVersion " + rules);
    afterStep(state);
  }

  // The natural rules (GAME-039-B-1, docs/game-039/b1-design.md): the legacy step with advanceWorkersNatural in
  // place of advanceWorkers. No save of a real player can reach rulesVersion 2 (save.js keeps such a save as
  // unsupportedRules), and the page does not load colony-jobs.js, so in the browser this throws.
  let colonyJobs;
  const jobsOf = () => colonyJobs ??= typeof module === "object" ? require("./colony-jobs.js")
    : (() => { throw new Error("GAME-039-B-1: the natural rules run in tools/sim and tests only"); })();
  // Parameter overrides for one natural colony (tools/sim --params and the B-1 gate's injections). Not saved:
  // a colony read back from a save runs on the defaults.
  const naturalParams = new WeakMap();
  const jobsParams = (state) => (naturalParams.get(state) ?? paramsOf().defaults).jobs;
  function setNaturalParams(state, overrides) {
    const s = paramsOf().values(overrides).satiety; // GAME-039-B-4: the satiety clock needs positive integers
    if (![s.decayTicks, s.eatTicks, s.restorePerMeal, s.starveDeathDays].every((v) => Number.isInteger(v) && v >= 1)) throw new Error("satiety params");
    if (overrides) naturalParams.set(state, paramsOf().values(overrides));
    else naturalParams.delete(state);
    return state;
  }
  // ---- GAME-039-B-4: worker satiety, meals and starvation (11 任務單第四版 3.1～3.7) ----
  // A transition model (19 號裁決, known-limitations L22): every adult worker eats hive honey whatever its job; no field
  // meals, no bee bread, no production costs. satiety 0 does not weaken a bee (weakness belongs to a future HP system,
  // TECH-036); 3 game days at 0 without a meal kill it, through the old-age removal (expireWorkers).
  const satP = (state) => (naturalParams.get(state) ?? paramsOf().defaults).satiety;
  const starveTicks = (s) => s.starveDeathDays * ticksPerDay;
  // The transition's spread of starting satiety (3.6): a fixed integer hash of the bee id, no randomness.
  function idHash(id, salt) {
    let v = (id >>> 0) ^ Math.imul(Math.floor(id / 0x100000000), 0x9e3779b9) ^ salt;
    v = Math.imul(v ^ (v >>> 16), 0x7feb352d);
    v = Math.imul(v ^ (v >>> 15), 0x846ca68b);
    return (v ^ (v >>> 16)) >>> 0;
  }
  const satOf = (state, bee) => bee.satiety ?? satP(state).max;
  // Each tick after updateStamina (3.1): a bee loses 1 on its decay events ((tick + id) % decayTicks === 0); asleep
  // (indoors or out in the field) only on every third event (D-4-8). From the grace's end on (D-4-12) a bee at 0
  // gets zeroSince, the start of its starving spell: a bee still at 0 when the grace ends counts from that tick.
  function decaySatiety(state) {
    const s = satP(state), d = s.decayTicks, tick = state.tick;
    const timing = tick >= (state.transitionGraceUntil ?? 0);
    for (const bee of state.bees) {
      if ((tick + bee.id) % d === 0 && (bee.phase !== "sleep" || Math.floor((tick + bee.id) / d) % 3 === 0)) {
        const v = satOf(state, bee);
        if (v > 0) bee.satiety = v - 1;
      }
      if (timing && bee.satiety === 0 && bee.zeroSince === undefined) bee.zeroSince = tick;
    }
  }
  // Starved (3.5): starveDeathDays of game time at 0 since zeroSince, sleep included, never during a meal (D-4-9).
  function starving(state, bee) {
    if (bee.zeroSince === undefined || bee.phase === "eat" || state.rulesVersion !== rulesVersions.natural) return false;
    return state.tick - bee.zeroSince >= starveTicks(satP(state)) && state.tick >= (state.transitionGraceUntil ?? 0);
  }
  // A meal (3.3, D-4-9): the honey was spent when the pool was built; eatTicks in place, satiety restored at the end.
  function startEat(state, bee) {
    ensurePose(state, bee);
    bee.phase = "eat";
    bee.elapsed = 0;
    bee.eat = { ticks: satP(state).eatTicks, started: state.tick };
  }
  function stepEat(state, bee) {
    if (bee.eat.started === state.tick) return;
    bee.elapsed++;
    if (bee.elapsed < bee.eat.ticks) return;
    const s = satP(state);
    bee.satiety = Math.min(s.max, satOf(state, bee) + s.restorePerMeal);
    if (bee.satiety > 0) delete bee.zeroSince;
    delete bee.eat;
    const pose = bee.pose;
    toRest(bee);
    if (pose) bee.pose = pose;
  }

  // ---- GAME-039-B-3 (10 任務單 16.3): pollen and bee bread, the counted store (Q) ----
  // state.pollenStore = { pollen, curing: [{ amount, until }], bread }, made by upgradeToNatural. It holds no cell:
  // storage.usableSlots takes its ⌈total ÷ 36⌉ virtual rooms off the nectar slots. It is not state.resources.bread,
  // the inert bread counter the switch gives (known-limitations L15), which this code never reads.
  const pollenParams = (state) => (naturalParams.get(state) ?? paramsOf().defaults).pollen;
  function pollenHeld(state) {
    const p = state.pollenStore;
    return p ? p.pollen + p.curing.reduce((sum, c) => sum + c.amount, 0) + p.bread : 0;
  }
  // Room for pollen: the slots no nectar cell holds (the store's own rooms included), less what the store holds.
  function pollenRoom(state) {
    if (!state.pollenStore) return 0;
    const held = pollenHeld(state);
    let nectarRooms = 0;
    for (const room of state.stores) if (room) nectarRooms++;
    const slots = storage.usableSlots(state) + Math.ceil(held / storage.cellCapacity) - nectarRooms;
    return Math.max(0, slots * storage.cellCapacity - held);
  }
  // R2 (16.1-5): pollen.perBrood per nursery slot of the hive.
  const pollenTarget = (state) => nursery.limit(state.cells.length) * pollenParams(state).perBrood;
  // Batches of raw pollen a bee can process now: none without the honey one process takes.
  function processPlaces(state) {
    const p = pollenParams(state);
    if (!state.pollenStore || storage.summary(state).honey < p.honeyPerProcess) return 0;
    return Math.ceil(state.pollenStore.pollen / p.perProcess);
  }
  function openProcessPlaces(state) {
    let open = processPlaces(state);
    for (const bee of state.bees) if (bee.phase === "process") open--;
    return Math.max(0, open);
  }
  function startProcess(state, bee) {
    ensurePose(state, bee);
    bee.phase = "process";
    bee.elapsed = 0;
    bee.target = null;
    bee.cargo = 0;
    bee.process = { ticks: pollenParams(state).processTicks };
  }
  // The end of the action: 1 honey through storage.spend (none to spend: nothing is processed), then up to perProcess
  // raw pollen starts curing.
  function stepProcess(state, bee) {
    bee.elapsed++;
    if (bee.elapsed < bee.process.ticks) return;
    const p = pollenParams(state), store = state.pollenStore;
    if (store.pollen > 0 && storage.spend(state, p.honeyPerProcess)) {
      const moved = Math.min(p.perProcess, store.pollen);
      store.pollen -= moved;
      store.curing.push({ amount: moved, until: state.tick + p.cureTicks });
    }
    const pose = bee.pose;
    delete bee.process;
    toRest(bee);
    if (pose) bee.pose = pose;
  }
  // Whether a free forager's trip is a pollen trip: pollen still falls short of the target after the reservation, and
  // pollen's share of the trips under way is not ahead of its share of the two demands (nectar as forage.nectar).
  function pollenTurn(state, trips) {
    const load = forageYield(state, "pollen");
    if (load <= 0) return false;
    trips.pollenView ??= { target: pollenTarget(state), held: pollenHeld(state), room: pollenRoom(state) };
    const v = trips.pollenView;
    const gap = Math.min(v.target - v.held - trips.pollenReserved, v.room - trips.pollenReserved);
    if (gap <= 0) return false;
    const pollenNeed = Math.ceil(gap / load);
    if (trips.room <= trips.nectarReserved) return true;
    const nLoad = forageYield(state, "nectar");
    const capacity = trips.capacity ?? 0;
    const nHeld = capacity - trips.room + trips.nectarReserved;
    const nTarget = Math.floor(capacity * (naturalParams.get(state) ?? paramsOf().defaults).forage.reserveTargetPermille / 1000);
    const nectarNeed = nLoad > 0 ? Math.ceil(Math.max(0, Math.min(nTarget - nHeld, capacity - nHeld)) / nLoad) : 0;
    return nectarNeed === 0 || trips.pollenOut * nectarNeed <= trips.nectarOut * pollenNeed;
  }

  // Curing pollen becomes bee bread at its time (wall-clock, no work).
  function curePollen(state) {
    const store = state.pollenStore;
    if (!store || !store.curing.length || store.curing[0].until > state.tick) return;
    const per = paramsOf().defaults.resources.breadPerPollen;
    while (store.curing.length && store.curing[0].until <= state.tick) store.bread += store.curing.shift().amount * per;
  }

  // GAME-039-B-2 (09 任務單 3.2): forageYield is the one interface for "how much one trip takes", an integer
  // 0 … forage.nectarLoad. B-2 returns forage.nectarLoad: no calendar, season or weather is read here. Water returns
  // colony.waterLoad (4), in the unit of the water rules, not the parameter table's forage.waterLoad (TECH-030).
  function forageYield(state, resource) {
    if (resource === "water") return waterLoad;
    if (resource === "pollen") return (naturalParams.get(state) ?? paramsOf().defaults).forage.pollenLoad;
    return (naturalParams.get(state) ?? paramsOf().defaults).forage.nectarLoad;
  }
  // tools/sim's view of each evaluation (the controller's result and the demands it saw). Not saved, never read
  // by a rule: the B-1 gate measures need, reserve and overload from it.
  const naturalObservers = new WeakMap();
  function observeNatural(state, observer) {
    if (observer) naturalObservers.set(state, observer);
    else naturalObservers.delete(state);
    return state;
  }

  function stepNatural(state) {
    naturalSteps++;
    state.tick++;
    const before = state.bees.length;
    expireWorkers(state);
    if (state.bees.length !== before) forgetJobs(state);
    storage.restore(state);
    const stock = storage.summary(state);
    const room = stock.capacity - stock.total;
    const workers = state.bees.length;
    consumeWater(state, workers);
    const water = advanceWater(state, workers);
    // B-2: no regrowFlowers here. The flowers are scenery under the natural rules (09 任務單 3.1).
    const raining = updateWeather(state);
    advanceWorkersNatural(state, workers, room, raining, stock.capacity, water);
    curePollen(state);
    expandHive(state); // a placeholder under the natural rules too: building is GAME-039-D's
    nursery.step(state, newWorker, record, storage);
    settleRest(state);
  }

  // Bees that died leave the controller's lists (order, lastJob), so a saved list only names living bees.
  function forgetJobs(state) {
    const alive = new Set(state.bees.map((bee) => bee.id));
    const jobs = state.jobs;
    for (const name of Object.keys(jobs.order)) jobs.order[name] = jobs.order[name].filter((id) => alive.has(id));
    jobs.lastJob = jobs.lastJob.filter(([id]) => alive.has(id));
  }

  // The bees working a category right now (the controller's `working`): a job and a work phase, or asleep out in
  // the field on a trip.
  // GAME-039-B-4 (3.4): a meal keeps the bee's seat in its category.
  const busy = (bee) => workPhases.has(bee.phase) || bee.phase === "eat" || sleepsOutside(bee);
  const categoryOrder = ["forage", "indoor", "nurse"];

  // Once a game hour: measure the demands, run the controller, write bee.job / jobSince / jobDebt and state.jobs.
  // B-2: forage.nectar counts the nectar already on its way in as planTripsNatural reserves it this tick (trips,
  // passed by advanceWorkersNatural). A call from outside the step (tools/sim, tests) plans the same trips itself.
  function evaluateJobs(state, trips) {
    const J = jobsOf();
    const p = jobsParams(state);
    const tick = state.tick;
    const ledger = state.jobs;
    const seen = new Map(ledger.ripenSince.map(([cell, since]) => ["ripen:" + cell, since]));
    if (ledger.queenSince !== null) seen.set("queen", ledger.queenSince);
    const firstSeen = J.nextFirstSeen(seen, J.waitKeys(state), tick);
    const plan = trips ?? planTripsNatural(state, state.bees.length, 0,
      weather.phase(weather.position(tick, state.weatherStart)) === "rainy", waterStock(state));
    const forage = (naturalParams.get(state) ?? paramsOf().defaults).forage;
    const pollen = { target: pollenTarget(state), held: pollenHeld(state), reserved: plan.pollenReserved ?? 0,
      room: pollenRoom(state), load: forageYield(state, "pollen"), places: processPlaces(state) };
    const demands = J.measureAll(state, { firstSeen, rules: "natural", nectarReserved: plan.nectarReserved,
      nectarYield: forageYield(state, "nectar"), reserveTargetPermille: forage.reserveTargetPermille, pollen });
    const lastJob = new Map(ledger.lastJob);
    const working = { forage: 0, indoor: 0, nurse: 0, build: 0 };
    const bees = state.bees.map((bee) => {
      const job = bee.job ?? null;
      if (job !== null && busy(bee)) working[job]++;
      return { id: bee.id, age: tick - bee.bornAt, available: J.available(state, bee), job,
        jobSince: bee.jobSince ?? 0, lastJob: job ?? lastJob.get(bee.id) ?? null };
    });
    // B-1 R5: the natural rules smooth the arrival estimate per category (jobs.naturalInflowSmoothing).
    // B-1 R7: and keep standby seats for the categories in jobs.naturalStandby.
    const params = { ...p, inflowSmoothingByCategory: p.naturalInflowSmoothing, standbyByCategory: p.naturalStandby };
    const result = J.allocate({ demands, bees, tick, prev: { tick: ledger.at, categories: ledger.categories }, params, working });
    const next = result.next.jobs;
    const held = [];
    for (const bee of state.bees) {
      const entry = next.get(bee.id);
      bee.job = entry.job;
      bee.jobSince = entry.jobSince ?? 0;
      bee.jobDebt = Math.max(0, bee.jobSince + p.minDwellTicks - tick);
      // A bee back in the reserve before its dwell is over keeps the category it may return to freely.
      if (bee.job === null && entry.lastJob !== null && bee.jobDebt > 0) held.push([bee.id, entry.lastJob]);
      else if (bee.job === null) bee.jobDebt = 0;
    }
    ledger.at = tick;
    ledger.categories = result.next.categories;
    ledger.order = rankJobs(state, J);
    // B-2 (found in passing): by bee id, so the saved list does not depend on the order of state.bees (it held in
    // ba5a107 only while the list had at most one entry; the B-1 order test happened to evaluate at such a tick).
    ledger.lastJob = held.sort((a, b) => a[0] - b[0]);
    ledger.ripenSince = [...firstSeen].filter(([key]) => key.startsWith("ripen:"))
      .map(([key, since]) => [Number(key.slice(6)), since]).sort((a, b) => a[0] - b[0]);
    ledger.queenSince = firstSeen.get("queen") ?? null;
    naturalObservers.get(state)?.(result, demands);
    return result;
  }

  // Each category's bees in the controller's stable order (score, then id): the order the per-tick work takes them.
  function rankJobs(state, J = jobsOf()) {
    const order = {};
    for (const name of categoryOrder) {
      order[name] = state.bees.filter((bee) => bee.job === name)
        .map((bee) => ({ id: bee.id, key: J.score({ id: bee.id, age: state.tick - bee.bornAt }, name) }))
        .sort((a, b) => b.key - a.key || a.id - b.id).map((item) => item.id);
    }
    return order;
  }

  // Bookkeeping after either rule set. It only writes the new v15 fields (stats, ended); no rule reads them.
  function afterStep(state) {
    const stats = state.stats;
    if (stats && state.bees.length > stats.peakPopulation) stats.peakPopulation = state.bees.length;
    if (detectQueenDeath(state)) endGame(state, "queen");
  }

  // The one queen-death check. The legacy rules never remove the queen or mark her dead (039-0 report), so under
  // rulesVersion 1 this is always false. The natural rules (039-C) mark a death with queen.deadAt = tick.
  function detectQueenDeath(state) {
    return state.queen === null || Number.isSafeInteger(state.queen?.deadAt);
  }

  // The terminal snapshot. Game date, not wall-clock time: the save's savedAt says when it was written, and a
  // catch-up that ends the colony must give the same snapshot however it is split.
  function endGame(state, cause) {
    state.ended = {
      cause, tick: state.tick, at: clock().date(state.tick),
      ageDays: Math.floor(state.tick / ticksPerDay),
      totalBorn: state.nextWorkerId - 1,
      peakPopulation: state.stats?.peakPopulation ?? null,
      finalPopulation: state.bees.length,
      finalCells: state.cells.length,
      expansions: state.cells.length - 1,
    };
    record(state, "女王死亡，這一局在此結束。");
  }

  function advance(state, ticks) {
    for (let i = 0; i < ticks && !state.ended; i++) step(state);
    return state;
  }

  // Save v15 top-level fields and their safe defaults. Per-bee (satiety, job, jobSince, jobDebt, weakUntil),
  // per-brood (food, devProgress, deathCause) and queen (emergency, layCycle, deadAt) fields are sparse: absent
  // means the default, because the legacy rules create and rebuild those objects (newWorker, nursery.js) and must
  // not be taught about them. upgradeToNatural writes them.
  const beeDefaults = Object.freeze({ satiety: 100, job: null, jobSince: 0, jobDebt: 0, weakUntil: 0 });
  const broodDefaults = Object.freeze({ food: 0, devProgress: 0, deathCause: null });
  const queenDefaults = Object.freeze({ emergency: false, layCycle: null });
  function naturalDefaults(state) {
    return {
      rulesVersion: rulesVersions.legacy, paramsVersion: paramsOf().paramsVersion,
      naturalSince: null, transitionGraceUntil: 0, ended: null,
      resources: { nectar: 0, pollen: 0, bread: 0, wax: 0 },
      cellStates: null, zones: null, temperature: null,
      stats: { peakPopulation: state.bees.length },
    };
  }

  // One state per cell, from the legacy stores and brood (single source of truth: derived at the switch, not kept
  // in step with the legacy rules, which never read it).
  function deriveCellStates(state) {
    const states = state.cells.map((_, index) => {
      const room = state.stores[index];
      if (!room) return "EMPTY";
      return room.fresh.some((batch) => batch.amount > 0) ? "NECTAR" : room.honey > 0 ? "HONEY" : "EMPTY";
    });
    for (const young of state.brood) states[young.cell] = nursery.stage(young, state.tick) === "capped" ? "CAPPED" : "BROOD";
    return states;
  }

  // The switch to the natural rules (GAME-039-0 skeleton, completed in B-1). Called by tools/sim and tests only,
  // never by the game. Dates and seasons stay as they are. B-1 ruling D2: nobody is interrupted. The natural rules
  // share every per-bee phase with the legacy rules, so each bee carries on where it is, cargo and all (nothing is
  // moved, so nectar, honey and water are conserved), and the queen keeps her laying state. Each bee gets the
  // category of what it is doing now; idle and indoor sleepers start in the reserve.
  const phaseJob = Object.freeze({
    leave: "forage", outbound: "forage", gather: "forage", inbound: "forage", shelter: "forage",
    store: "indoor", unload: "indoor", receive: "indoor", fan: "indoor", process: "indoor",
  });
  const jobOfPhase = (bee) => bee.phase === "sleep" ? (bee.sleep?.outside ? "forage" : null)
    : bee.phase === "haul" ? (bee.haul?.role === "queen" || bee.haul?.role === "larva" ? "nurse" : null)
    : phaseJob[bee.phase] ?? null;
  function upgradeToNatural(state, overrides) {
    if ((state.rulesVersion ?? rulesVersions.legacy) !== rulesVersions.legacy || state.ended) throw new Error("upgradeToNatural: not a living legacy colony");
    const p = paramsOf().values(overrides);
    setNaturalParams(state, overrides);
    const counts = { forage: 0, indoor: 0, nurse: 0, build: 0 };
    for (const bee of state.bees) {
      const job = jobOfPhase(bee);
      // GAME-039-B-4 (3.6): satiety starts at max − hash(id) % initSpread, so the colony does not get hungry at once.
      Object.assign(bee, beeDefaults, { satiety: p.satiety.max - (p.satiety.initSpread > 0 ? idHash(bee.id, 0x1a17) % p.satiety.initSpread : 0), job, jobSince: job === null ? 0 : state.tick,
        jobDebt: job === null ? 0 : p.jobs.minDwellTicks });
      if (job !== null) counts[job]++;
    }
    // The controller starts from today's headcount: its first hour is slew-limited from there, not from zero.
    state.jobs = {
      at: state.tick,
      categories: Object.fromEntries(Object.entries(counts).map(([name, count]) => [name,
        { work: 0, inflow: 0, desired: count, granted: count, direction: 0, turnedAt: state.tick }])),
      order: null, lastJob: [], ripenSince: [], queenSince: null,
    };
    state.jobs.order = rankJobs(state);
    for (const key of jobsOf().waitKeys(state)) {
      if (key === "queen") state.jobs.queenSince = state.tick;
      else state.jobs.ripenSince.push([Number(key.slice(6)), state.tick]);
    }
    for (const young of state.brood) Object.assign(young, broodDefaults);
    Object.assign(state.queen, queenDefaults);
    state.resources = { nectar: 0, pollen: 0, bread: state.brood.length * p.transition.breadPerBrood, wax: 0 };
    state.pollenStore = { pollen: 0, curing: [], bread: 0 }; // GAME-039-B-3: always made, empty
    state.cellStates = deriveCellStates(state);
    state.naturalSince = state.tick;
    state.transitionGraceUntil = state.tick + p.transition.graceTicks;
    state.paramsVersion = paramsOf().paramsVersion;
    state.rulesVersion = rulesVersions.natural;
    return state;
  }

  function shelterTicks(bee) {
    const { phase, elapsed } = bee.recall;
    return elapsed + (phase === "gather" ? flightTicks[bee.target] : 0);
  }

  // GAME-036: a bee asleep out in the field is drawn where its trip froze, without moving.
  function awakeView(bee, frame) {
    if (bee.phase !== "sleep" || !bee.sleep?.outside) return { bee, frame };
    return { bee: { ...bee, phase: bee.sleep.resume.phase, elapsed: bee.sleep.resume.elapsed }, frame: 0 };
  }

  function flightProgress(sleeper, at = 0) {
    const { bee, frame } = awakeView(sleeper, at);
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

  function beePosition(sleeper, at = 0) {
    const { bee, frame } = awakeView(sleeper, at);
    if (bee.target === null || bee.phase === "unload" || bee.phase === "sleep") return { ...home, left: false, progress: 0 };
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
    waterStock, seedHeldWater, heldWaterCapacity, receiveTicks, unloadTimeout,
    lifeDraw, foragePreference, fieldBudget, interiorTravel, restingIn, validRest, haulTravel, migrateCombWalk, combMotion: comb.motion, seatQuotas,
    routeDistance, migrateEntrances, validTrip, maxCargo, unloadNectar, tripSites,
    stamina, isNight, lowAt, staminaOf, fieldCrews, nightNectar, nightFan, workPhases, activityState, sleepsOutside, planTrips,
    rulesVersions, step, naturalDefaults, forageYield, planTripsNatural, beeDefaults, broodDefaults, queenDefaults, detectQueenDeath, endGame,
    upgradeToNatural, deriveCellStates, naturalStepCount: () => naturalSteps, pollenTarget, pollenHeld, pollenRoom,
    setNaturalParams, observeNatural, jobOfPhase, evaluateJobs,
  });
  if (typeof module === "object") module.exports = colony;
  else globalThis.Colony = colony;
})();
