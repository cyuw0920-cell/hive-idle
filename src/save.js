(() => {
  "use strict";

  const colony = typeof module === "object" ? require("./colony.js") : globalThis.Colony;
  const comb = typeof module === "object" ? require("./comb-walk.js") : CombWalk;
  const space = typeof module === "object" ? require("./hive-space.js") : globalThis.HiveGrowth;
  const nursery = typeof module === "object" ? require("./nursery.js") : Nursery;
  const storage = typeof module === "object" ? require("./hive-storage.js") : HiveStorage;
  const { settings } = colony;
  const key = "hive-idle.save";
  const saveVersion = 15;
  const offlineLimitMs = 20 * 60 * 1000;
  const migrations = Object.freeze({
    1(save) {
      if (!validLegacy(save.state)) return null;
      return {
        ...save,
        saveVersion: 2,
        state: { ...save.state, hive3d: space.layoutForCount(save.state.cells.length) },
      };
    },
    2(save) {
      const state = save.state;
      if (!validLegacy(state) || !space.validLayout(state.hive3d, state.cells.length)) return null;
      return { ...save, saveVersion: 3,
        state: { ...state, ...colony.stageTwo(state.tick, state.cells.length, state.brood !== null) } };
    },
    3(save) {
      const state = save.state;
      if (!validCoreState(state, false) || !validOldStock(state)) return null;
      return { ...save, saveVersion: 4, state: { ...state, weatherStart: state.tick } };
    },
    4(save) {
      const state = save.state;
      if (!validCoreState(state, true, false) || !validOldStock(state)) return null;
      return { ...save, saveVersion: 5, state: { ...state, water: colony.initialWater(state.bees.length) } };
    },
    5(save) {
      const source = save.state;
      if (!validCoreState(source, true, true) || !validOldStock(source) || !validNursery(source)) return null;
      const { nectar, ...state } = source;
      state.stores = state.cells.map(() => null);
      state.legacyReserve = nectar;
      storage.restore(state);
      return { ...save, saveVersion: 6, state };
    },
    6(save) {
      if (!validSnapshot(save, 1, validReadyAtStores)) return null;
      colony.seedWorkerHistory(save.state);
      return { ...save, saveVersion: 7 };
    },
    7(save) {
      // readyAt is the old clock. It is not converted into fan progress: no bee has fanned yet.
      if (!validSnapshot(save, 0, validReadyAtStores) || !validLife(save.state)) return null;
      for (const room of save.state.stores) {
        if (!room) continue;
        for (const batch of room.fresh) {
          delete batch.readyAt;
          batch.fan = 0;
        }
      }
      return { ...save, saveVersion: 8 };
    },
    8(save) {
      // v8 already paid for an egg in one lump. Credit larva gates the brood has already passed,
      // and do not invent honey, eggs, or feedings that have not happened.
      if (!validSnapshot(save, 0) || !validLife(save.state) || save.state.bees.some((bee) => bee.phase === "haul")) return null;
      const state = save.state;
      if (!Object.hasOwn(state.queen, "wait")) state.queen.wait = null;
      for (const young of state.brood) {
        const age = state.tick - young.bornAt;
        const larvaStart = nursery.times.egg;
        const larvaEnd = larvaStart + nursery.times.larva;
        if (age >= larvaEnd) young.feeds = nursery.feedCount;
        else if (age >= larvaStart) young.feeds = Math.min(nursery.feedCount, Math.floor((age - larvaStart) / nursery.feedGap));
        else young.feeds = 0;
        young.paused = 0;
      }
      return { ...save, saveVersion: 9 };
    },
    9(save) {
      if (!validSnapshot(save, 0, validFanStores, true) || !validLife(save.state) ||
          !validFeedingTrips(save.state)) return null;
      const { water, ...state } = save.state;
      if (state.bees.some((bee) => bee.phase === "receive" || bee.phase === "unload" ||
          Object.hasOwn(bee, "heldWater") || Object.hasOwn(bee, "waterFrom") || Object.hasOwn(bee, "waterRestUntil"))) return null;
      colony.seedHeldWater(state, water);
      return { ...save, saveVersion: 10, state };
    },
    10(save) {
      if (!validSnapshot(save, 0, validFanStores, true, true) || !validLife(save.state) ||
          !validFeedingTrips(save.state)) return null;
      colony.migrateCombWalk(save.state);
      return { ...save, saveVersion: 11, state: save.state };
    },
    // GAME-034: idle bees get a spot (`rest`). v11 had none; the first step after loading picks one from the
    // saved pose, so loading itself changes nothing. A v11 file that already carries the field is not trusted.
    11(save) {
      if (!validSnapshot(save, 0, validFanStores, true, true) || !validLife(save.state) ||
          !validFeedingTrips(save.state) || save.state.bees.some((bee) => Object.hasOwn(bee, "rest"))) return null;
      return { ...save, saveVersion: 12, state: save.state };
    },
    // GAME-035: the vertical seams are replaced by entrances. Bees and the queen on a seam land on its nearer
    // end and plan again to the same goal. v12 had no leave or store phase; an inbound bee stays inbound with
    // the same progress and cargo. Loading deducts, stores and records nothing.
    12(save) {
      if (!validSnapshot(save, 0, validFanStores, true, true) || !validLife(save.state) || !validFeedingTrips(save.state) ||
          save.state.bees.some((bee) => bee.phase === "leave" || bee.phase === "store" ||
            Object.hasOwn(bee, "exit") || Object.hasOwn(bee, "store"))) return null;
      colony.migrateEntrances(save.state);
      return { ...save, saveVersion: 13, state: save.state };
    },
    // GAME-036: every bee starts rested (stamina = max). No one is asleep after loading; each phase, ID, cargo,
    // trip progress and job stays as it was, and an idle (rest) bee is still awake and idle.
    13(save) {
      if (!validSnapshot(save, 0, validFanStores, true, true) || !validLife(save.state) || !validFeedingTrips(save.state) ||
          !validRoutes(save.state) || save.state.bees.some((bee) => bee.phase === "sleep" ||
            Object.hasOwn(bee, "sleep") || Object.hasOwn(bee, "stamina"))) return null;
      for (const bee of save.state.bees) bee.stamina = colony.stamina.max;
      return { ...save, saveVersion: 14, state: save.state };
    },
    // GAME-039-0: the one schema step for all of GAME-039. A v14 save must be a valid v14 save; it gains the new
    // top-level fields at their defaults (Colony.naturalDefaults) and nothing else changes: no bee, brood, queen,
    // store or in-progress trip is touched, so the legacy rules carry on exactly where they were.
    14(save) {
      // A real v14 save has none of these fields; whatever a hand-made one carries is replaced by the defaults.
      if (!validCurrentV14(save)) return null;
      return { ...save, saveVersion: 15, state: Object.assign(save.state, colony.naturalDefaults(save.state)) };
    },
  });
  const NATURAL_KEYS = Object.freeze(["rulesVersion", "paramsVersion", "naturalSince", "transitionGraceUntil", "ended",
    "resources", "cellStates", "zones", "temperature", "stats"]);
  const integer = (value, min, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(value) && value >= min && value <= max;
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

  function validCells(cells) {
    if (!Array.isArray(cells) || cells.length < 1 || cells.length > colony.maxCells) return false;
    // Version 1 writes ring-order coordinates. Check them before letting expansion append to the list.
    return cells.every((cell, index) => object(cell) && cell.q === colony.hiveSite(index).q
      && cell.r === colony.hiveSite(index).r);
  }

  // GAME-036 sleep. Indoors: a legal comb pose and nothing else of a job. Out in the field: no pose, and the frozen
  // trip (resume) must be a valid outbound, gather or inbound bee in its own right.
  function validSleeper(bee, allowShelter, allowWater) {
    const sleep = bee.sleep;
    if (!object(sleep) || !integer(sleep.at, 0) || typeof sleep.outside !== "boolean" || bee.elapsed !== 0 ||
        Object.hasOwn(bee, "rest") || Object.hasOwn(bee, "haul") || Object.hasOwn(bee, "cell") ||
        Object.hasOwn(bee, "recall") || Object.hasOwn(bee, "exit") || Object.hasOwn(bee, "store") ||
        Object.hasOwn(bee, "waterFrom")) return false;
    if (!sleep.outside) {
      return Object.keys(sleep).length === 2 && comb.validPose(bee.pose, colony.maxCells) &&
        bee.target === null && bee.cargo === 0;
    }
    const resume = sleep.resume;
    if (Object.keys(sleep).length !== 3 || bee.pose !== undefined || !object(resume) ||
        Object.keys(resume).length !== 2 || !["outbound", "gather", "inbound"].includes(resume.phase)) return false;
    const { sleep: _, ...awake } = bee;
    return validWorker({ ...awake, phase: resume.phase, elapsed: resume.elapsed }, allowShelter, allowWater);
  }

  function validWorker(bee, allowShelter, allowWater) {
    if (!object(bee)) return false;
    if (bee.phase === "sleep") return validSleeper(bee, allowShelter, allowWater);
    if (Object.hasOwn(bee, "sleep")) return false;
    if (bee.pose !== undefined && (!["rest", "fan", "haul", "leave", "store", "sleep"].includes(bee.phase)
        || !comb.validPose(bee.pose, colony.maxCells))) return false;
    if (bee.phase === "leave" || bee.phase === "store") {
      if (Object.hasOwn(bee, "recall") || Object.hasOwn(bee, "haul") || Object.hasOwn(bee, "cell")) return false;
      return colony.validTrip(bee, colony.maxCells, Number.MAX_SAFE_INTEGER);
    }
    if (Object.hasOwn(bee, "exit") || Object.hasOwn(bee, "store")) return false;
    if (bee.rest !== undefined && (bee.phase !== "rest" || !colony.validRest(bee.rest, colony.maxCells, Number.MAX_SAFE_INTEGER))) return false;
    const targetCount = colony.flowerSites.length + (allowWater ? colony.waterSites.length : 0);
    const validTarget = integer(bee.target, 0, targetCount - 1);
    if (bee.phase === "unload" || bee.phase === "receive") {
      if (Object.hasOwn(bee, "recall") || Object.hasOwn(bee, "haul") || Object.hasOwn(bee, "cell")) return false;
      return bee.phase === "unload"
        ? allowWater && validTarget && colony.isWaterTarget(bee.target) &&
          integer(bee.cargo, 1, colony.waterLoad) && integer(bee.elapsed, 0, colony.unloadTimeout - 1)
        : bee.target === null && bee.cargo === 0 && integer(bee.elapsed, 0, colony.receiveTicks - 1);
    }
    if (bee.phase === "shelter") {
      if (!allowShelter || !validTarget ||
          !object(bee.recall) || !["outbound", "gather"].includes(bee.recall.phase)) return false;
      return integer(bee.recall.elapsed, 1, colony.phaseTicks(bee.recall.phase, bee.target)) &&
        integer(bee.elapsed, 0, colony.shelterTicks(bee) - 1) && bee.cargo === 0;
    }
    if (bee.phase === "fan") {
      if (Object.hasOwn(bee, "recall") || Object.hasOwn(bee, "haul") || bee.target !== null || bee.cargo !== 0 || Object.hasOwn(bee, "travel")) return false;
      return integer(bee.cell, 0) && integer(bee.elapsed, 0);
    }
    if (bee.phase === "haul") {
      const haul = bee.haul;
      if (!object(haul) || !["queen", "larva"].includes(haul.role) || bee.target !== null || Object.hasOwn(bee, "recall")) return false;
      if (typeof haul.picked !== "boolean" || !integer(haul.take, 1, settings.load)) return false;
      if (!integer(haul.source, 0) || !integer(haul.target, 0) || !integer(bee.cell, 0) || !integer(bee.elapsed, 0)) return false;
      if (haul.stage !== undefined && !["toSource", "pickup", "toTarget", "feed"].includes(haul.stage)) return false;
      if (haul.stage === "toSource" || haul.stage === "toTarget") {
        if (!comb.validWalk(haul.walk, colony.maxCells) || !integer(bee.elapsed, 0, haul.walk.steps)) return false;
      } else if (haul.stage === "pickup" || haul.stage === "feed") {
        if (haul.walk !== undefined || !integer(bee.elapsed, 0, haul.stage === "pickup" ? comb.motion.pickupTicks : comb.motion.feedTicks)) return false;
      } else if (haul.walk !== undefined || haul.stage !== undefined) return false;
      const carrying = haul.stage === "toTarget" || haul.stage === "feed" || haul.stage === undefined && haul.picked;
      const approaching = haul.stage === "toSource" || haul.stage === "pickup" || haul.stage === undefined && !haul.picked;
      if (!carrying && !approaching) return false;
      if (carrying) return haul.picked && bee.cell === haul.target && bee.cargo === haul.take;
      return !haul.picked && bee.cell === haul.source && bee.cargo === 0;
    }
    if (Object.hasOwn(bee, "cell") || Object.hasOwn(bee, "haul") || Object.hasOwn(bee, "recall") ||
        !["rest", "outbound", "gather", "inbound"].includes(bee.phase)) return false;
    if (bee.phase === "rest" ? bee.target !== null : !validTarget) return false;
    if (!integer(bee.elapsed, 0, colony.phaseTicks(bee.phase, bee.target) - 1)) return false;
    if (bee.phase !== "inbound") return bee.cargo === 0;
    return colony.isWaterTarget(bee.target) ? bee.cargo === colony.waterLoad : integer(bee.cargo, 0, settings.load);
  }

  function validCoreState(state, allowShelter = true, allowWater = false, minWorkers = 1) {
    return object(state) && integer(state.tick, 0, Number.MAX_SAFE_INTEGER - 100_000) && integer(state.delivered, 0) && validCells(state.cells) &&
      Array.isArray(state.bees) && state.bees.length >= minWorkers && state.bees.length <= nursery.maxWorkers &&
      state.bees.every((bee) => validWorker(bee, allowShelter, allowWater) &&
        (bee.phase !== "fan" && bee.phase !== "haul" || bee.cell < state.cells.length) &&
        (bee.pose === undefined || bee.pose.cell < state.cells.length && (bee.pose.to === undefined || bee.pose.to < state.cells.length) &&
          (bee.pose.fromCell === undefined || bee.pose.fromCell < state.cells.length)) &&
        (bee.rest === undefined || colony.validRest(bee.rest, state.cells.length, state.tick)) &&
        (bee.sleep === undefined || bee.sleep.at <= state.tick) &&
        (bee.phase !== "leave" && bee.phase !== "store" || colony.validTrip(bee, state.cells.length, state.tick)) &&
        (bee.phase !== "haul" || bee.haul.source < state.cells.length && bee.haul.target < state.cells.length &&
          (bee.haul.walk === undefined || comb.validWalk(bee.haul.walk, state.cells.length)))) &&
      integer(state.nextFlower, 0, colony.flowerSites.length - 1) &&
      Array.isArray(state.flowers) && state.flowers.length === colony.flowerSites.length &&
      state.flowers.every((flower) => object(flower) && integer(flower.nectar, 0, settings.flowerCapacity) &&
        integer(flower.regen, 0, flower.nectar === settings.flowerCapacity ? 0 : settings.regenTicks - 1)) &&
      Array.isArray(state.events) && state.events.length <= 12 &&
      state.events.every((event) => object(event) && integer(event.tick, 0, state.tick) &&
        typeof event.text === "string" && event.text.length <= 160);
  }

  const validOldStock = (state) => integer(state.nectar, 0, state.delivered);

  function validLegacy(state) {
    if (!validCoreState(state, false) || !validOldStock(state) || state.cells.length > 19 || state.bees.length > 2 * state.cells.length) return false;
    return state.brood === null || (state.cells.length > 1 && state.bees.length < 2 * state.cells.length &&
      integer(state.brood, 1, 120));
  }

  function validNursery(state, withFeeding = false) {
    const { queen, brood, emergence, tick } = state;
    const validIndex = (index) => integer(index, 0, state.cells.length - 1);
    if (!object(queen) || !validIndex(queen.cell) || !integer(queen.moveAt, 0) ||
        !integer(queen.layAt, 0) || !integer(queen.stayUntil, 0) || typeof queen.credit !== "boolean" ||
        ((queen.fromCell !== undefined || queen.fromK !== undefined) &&
          (!validIndex(queen.fromCell) || !integer(queen.fromK, 0, 5))) ||
        !integer(state.buildAt, 0) || !Array.isArray(brood) || brood.length > nursery.limit(state.cells.length) ||
        brood.length + state.bees.length > nursery.maxWorkers) return false;
    if (withFeeding) {
      if (!Object.hasOwn(queen, "wait")) return false;
      if (queen.wait !== null && (!object(queen.wait) || !integer(queen.wait.need, 1) ||
          !integer(queen.wait.got, 0, queen.wait.need - 1))) return false;
      if (queen.crawl !== undefined && (!comb.validWalk(queen.crawl, state.cells.length) ||
          !integer(queen.crawl.to, 0, state.cells.length - 1) || queen.crawl.to === queen.cell ||
          !integer(queen.crawl.elapsed, 0, queen.crawl.steps))) return false;
    } else if (queen.wait || queen.crawl) return false;
    const used = new Set();
    let last = -1;
    for (const young of brood) {
      const bornAt = withFeeding ? integer(young.bornAt, 0, tick) : integer(young.bornAt, Math.max(0, tick - nursery.lifetime + 1), tick);
      if (!object(young) || !validIndex(young.cell) || used.has(young.cell) || !bornAt || young.bornAt <= last) return false;
      if (withFeeding) {
        if (!integer(young.feeds, 0, nursery.feedCount) || !integer(young.paused, 0)) return false;
        const age = nursery.ageOf(young, tick);
        if (age < 0 || age >= nursery.lifetime) return false;
        if (Object.hasOwn(young, "meal") && (!integer(young.meal, 1, nursery.feedAmount - 1) ||
            !nursery.feedingDue(young, tick))) return false;
      } else if (Object.hasOwn(young, "feeds") || Object.hasOwn(young, "paused")) return false;
      used.add(young.cell);
      last = young.bornAt;
    }
    return emergence === null || (object(emergence) && validIndex(emergence.cell) && integer(emergence.tick, 0, tick));
  }

  function validStoreEnvelope(state, batchOk) {
    if (Object.hasOwn(state, "nectar") || !Array.isArray(state.stores) || state.stores.length !== state.cells.length ||
        !integer(state.legacyReserve, 0, state.delivered)) return false;
    const brood = new Set(state.brood.map(({ cell }) => cell));
    let occupied = 0, stored = 0;
    for (const [index, room] of state.stores.entries()) {
      if (room === null) continue;
      if (!object(room) || brood.has(index) || !integer(room.honey, 0, storage.cellCapacity) ||
          !Array.isArray(room.fresh) || room.fresh.length > storage.cellCapacity) return false;
      let total = room.honey;
      for (const batch of room.fresh) {
        if (!batchOk(batch, index)) return false;
        total += batch.amount;
      }
      if (!integer(total, 1, storage.cellCapacity)) return false;
      stored += total;
      occupied++;
    }
    return occupied <= storage.usableSlots(state) && stored <= state.delivered - state.legacyReserve;
  }

  function validReadyAtStores(state) {
    const previous = new Map();
    return validStoreEnvelope(state, (batch, index) => {
      const prior = previous.has(index) ? previous.get(index) : state.tick;
      const ok = object(batch) && !Object.hasOwn(batch, "fan") &&
        integer(batch.amount, 1, storage.cellCapacity) &&
        integer(batch.readyAt, prior + 1, state.tick + storage.ripenTicks);
      if (ok) previous.set(index, batch.readyAt);
      return ok;
    });
  }

  function validFanStores(state) {
    return validStoreEnvelope(state, (batch) => object(batch) && !Object.hasOwn(batch, "readyAt") &&
      integer(batch.amount, 1, storage.cellCapacity) && integer(batch.fan, 0, storage.ripenTicks - 1));
  }

  function validSnapshot(save, minWorkers, stores = validFanStores, withFeeding = false, withLivingWater = false) {
    return integer(save.savedAt, 0) && validCoreState(save.state, true, true, minWorkers) &&
      integer(save.state.weatherStart, 0, save.state.tick) &&
      (withLivingWater ? validLivingWater(save.state)
        : integer(save.state.water, 0, colony.waterCapacity(save.state.bees.length))) &&
      space.validLayout(save.state.hive3d, save.state.cells.length) && validNursery(save.state, withFeeding) &&
      stores(save.state);
  }

  function validLivingWater(state) {
    if (Object.hasOwn(state, "water")) return false;
    const donors = new Set(state.bees.filter((bee) => bee.phase === "unload").map((bee) => bee.id));
    for (const bee of state.bees) {
      if (Object.hasOwn(bee, "heldWater") && !integer(bee.heldWater, 1, colony.heldWaterCapacity) ||
          Object.hasOwn(bee, "waterRestUntil") && !integer(bee.waterRestUntil, 0, state.tick + 240)) return false;
      if (bee.phase === "receive") {
        if (!donors.delete(bee.waterFrom) || (bee.heldWater || 0) >= colony.heldWaterCapacity) return false;
      } else if (Object.hasOwn(bee, "waterFrom")) return false;
    }
    return true;
  }

  function validFeedingTrips(state) {
    const larvaTargets = new Set();
    let queenTotal = state.queen.wait?.got ?? 0;
    for (const bee of state.bees) {
      if (bee.phase !== "haul") continue;
      const { role, target, take } = bee.haul;
      if (role === "queen") {
        if (!state.queen.wait || state.queen.cell !== target) return false;
        queenTotal += take;
        if (queenTotal > state.queen.wait.need) return false;
      } else {
        const young = state.brood.find((item) => item.cell === target);
        if (larvaTargets.has(target) || !nursery.feedingDue(young, state.tick) ||
            take > nursery.feedAmount - (young.meal || 0)) return false;
        larvaTargets.add(target);
      }
    }
    return true;
  }

  // GAME-036 (v14): every bee carries an integer stamina; a sleeper is below the waking threshold.
  function validStamina(state) {
    return state.bees.every((bee) => integer(bee.stamina, 0, colony.stamina.max) &&
      (bee.phase !== "sleep" || bee.stamina < colony.stamina.wake));
  }

  function validLife(state) {
    if (!colony.speeds.includes(state.speed) ||
        !Number.isFinite(state.pendingMs) || state.pendingMs < 0 || state.pendingMs >= colony.settings.stepMs ||
        !integer(state.nextWorkerId, 1, Number.MAX_SAFE_INTEGER - 100_000)) return false;
    const ids = new Set();
    for (const bee of state.bees) {
      if (!integer(bee.id, 1, state.nextWorkerId - 1) || ids.has(bee.id) ||
          !integer(bee.bornAt, -colony.maxLifeTicks, state.tick) ||
          !integer(bee.lifespanTicks, colony.minLifeTicks, colony.maxLifeTicks) ||
          state.tick - bee.bornAt >= bee.lifespanTicks) return false;
      ids.add(bee.id);
    }
    return true;
  }

  // GAME-035 (v13): every saved pose and walk crosses layers only between entrances, never on an old seam.
  function validRoutes(state) {
    const cells = state.hive3d.cells;
    const walkOk = (walk) => walk === undefined || comb.routeOk(cells, walk);
    return state.bees.every((bee) => comb.poseOk(cells, bee.pose) && walkOk(bee.haul?.walk) && walkOk(bee.rest?.walk)
        && (bee.rest?.spot === undefined || comb.poseOk(cells, bee.rest.spot)) && walkOk(bee.exit?.walk) && walkOk(bee.store?.walk))
      && (state.queen.crawl === undefined || comb.routeOk(cells, state.queen.crawl));
  }

  // The checks a save of the current legacy schema must pass (the v14 load checks, unchanged).
  function validCurrentV14(save) {
    return validSnapshot(save, 0, validFanStores, true, true) && validLife(save.state) && validFeedingTrips(save.state) &&
      !save.state.bees.some((bee) => bee.phase === "haul" && bee.haul.stage === undefined) && validRoutes(save.state) &&
      validStamina(save.state);
  }

  // GAME-039-0 (v15). Under the legacy rules every new field holds its default: the legacy rules never use them.
  // stats.peakPopulation is the one counter kept up to date (by Colony.step, after the rules).
  const nonNegative = (value) => integer(value, 0);
  function validNaturalFields(state, rulesVersion) {
    const { resources, stats } = state;
    if (state.rulesVersion !== rulesVersion || !integer(state.paramsVersion, 1) ||
        !object(resources) || Object.keys(resources).length !== 4 || !["nectar", "pollen", "bread", "wax"].every((name) => nonNegative(resources[name])) ||
        !object(stats) || !nonNegative(stats.peakPopulation) ||
        state.zones !== null || state.temperature !== null) return false;
    if (rulesVersion !== colony.rulesVersions.legacy) return true;
    const sparse = (item, defaults) => !item || Object.keys(defaults).every((name) => !Object.hasOwn(item, name));
    return state.naturalSince === null && state.transitionGraceUntil === 0 && state.cellStates === null &&
      Object.values(resources).every((value) => value === 0) &&
      state.bees.every((bee) => sparse(bee, colony.beeDefaults)) && state.brood.every((young) => sparse(young, colony.broodDefaults)) &&
      sparse(state.queen, { ...colony.queenDefaults, deadAt: 0 });
  }

  // GAME-039-B-1 (07 任務單 D4): the natural-rules fields of a colony (state.jobs and the per-bee job fields). read()
  // still keeps a rulesVersion 2 save as unsupportedRules; this check is for tools/sim and the tests. Absent per-bee
  // fields mean the defaults (a bee born since the last evaluation). jobDebt is what the evaluation at jobs.at wrote:
  // max(0, jobSince + minDwellTicks − jobs.at); a bee without a job owes one only while lastJob names it.
  const jobNames = Object.freeze(["forage", "indoor", "nurse"]);
  const controllerNames = Object.freeze([...jobNames, "build"]);
  function validNaturalState(state) {
    if (!object(state) || !validNaturalFields(state, colony.rulesVersions.natural)) return false;
    const jobs = state.jobs;
    const tick = state.tick;
    if (!object(jobs) || Object.keys(jobs).sort().join() !== "at,categories,lastJob,order,queenSince,ripenSince" ||
        !integer(jobs.at, 0, tick) || !object(jobs.categories) || Object.keys(jobs.categories).sort().join() !== [...controllerNames].sort().join()) return false;
    for (const name of controllerNames) {
      const entry = jobs.categories[name];
      if (!object(entry) || !["work", "inflow", "desired", "granted"].every((key) => nonNegative(entry[key])) ||
          ![-1, 0, 1].includes(entry.direction) || !integer(entry.turnedAt, 0, tick) || entry.granted > entry.desired + state.bees.length) return false;
    }
    const minDwell = (typeof module === "object" ? require("./colony-params.js") : globalThis.ColonyParams).defaults.jobs.minDwellTicks;
    const byId = new Map(state.bees.map((bee) => [bee.id, bee]));
    if (byId.size !== state.bees.length) return false;
    const lastJob = jobs.lastJob;
    if (!Array.isArray(lastJob) || !lastJob.every((item, index) => Array.isArray(item) && item.length === 2 &&
        byId.has(item[0]) && jobNames.includes(item[1]) && (index === 0 || lastJob[index - 1][0] < item[0]))) return false;
    const held = new Map(lastJob);
    for (const bee of state.bees) {
      const job = bee.job ?? null, since = bee.jobSince ?? 0, debt = bee.jobDebt ?? 0;
      if (job !== null && !jobNames.includes(job)) return false;
      if (!integer(since, 0, tick) || !integer(debt, 0, minDwell)) return false;
      const owed = Math.max(0, since + minDwell - jobs.at);
      if (job !== null && Object.hasOwn(bee, "jobDebt") && debt !== owed) return false;
      if (job === null && (held.has(bee.id) ? debt !== owed || debt === 0 : debt !== 0)) return false;
      if (job !== null && held.has(bee.id)) return false;
    }
    if (!object(jobs.order) || Object.keys(jobs.order).sort().join() !== [...jobNames].sort().join()) return false;
    const listed = new Set();
    for (const name of jobNames) {
      const ids = jobs.order[name];
      if (!Array.isArray(ids)) return false;
      for (const id of ids) {
        if (listed.has(id) || !byId.has(id) || (byId.get(id).job ?? null) !== name) return false;
        listed.add(id);
      }
    }
    if (state.bees.some((bee) => bee.job != null && !listed.has(bee.id))) return false;
    const ripen = jobs.ripenSince;
    if (!Array.isArray(ripen) || !ripen.every((item, index) => Array.isArray(item) && item.length === 2 &&
        integer(item[0], 0, state.stores.length - 1) && integer(item[1], 0, tick) && (index === 0 || ripen[index - 1][0] < item[0]))) return false;
    // GAME-039-B-3 (10 任務單 16.3): the counted pollen store the switch to the natural rules makes, whole units, curing in time
    // order; a trip's kind is absent (nectar) or "pollen"; a processing bee, and only one, carries its action length.
    const store = state.pollenStore;
    if (!object(store) || Object.keys(store).sort().join() !== "bread,curing,pollen" || !integer(store.pollen, 0) ||
        !integer(store.bread, 0) || !Array.isArray(store.curing) || !store.curing.every((c, index) => object(c) &&
        Object.keys(c).sort().join() === "amount,until" && integer(c.amount, 1) && integer(c.until, 0) &&
        (index === 0 || store.curing[index - 1].until <= c.until)) ||
        !integer(store.pollen + store.bread + store.curing.reduce((sum, c) => sum + c.amount, 0), 0)) return false;
    if (state.bees.some((bee) => (Object.hasOwn(bee, "cargoKind") && bee.cargoKind !== "pollen") ||
        (bee.phase === "process") !== object(bee.process) || (object(bee.process) && !integer(bee.process.ticks, 1)))) return false;
    // GAME-039-B-4 (3.7): satiety in range; zeroSince only at 0 and not in the future; a meal (phase eat) with its
    // { ticks, started } and no cargo. saveVersion unchanged: no player save has rules 2 yet.
    const satMax = (typeof module === "object" ? require("./colony-params.js") : globalThis.ColonyParams).defaults.satiety.max;
    if (state.bees.some((bee) => (Object.hasOwn(bee, "satiety") && !integer(bee.satiety, 0, satMax)) ||
        (Object.hasOwn(bee, "zeroSince") && (bee.satiety !== 0 || !integer(bee.zeroSince, 0, tick))) ||
        (bee.phase === "eat") !== object(bee.eat) ||
        (object(bee.eat) && (Object.keys(bee.eat).sort().join() !== "started,ticks" || !integer(bee.eat.ticks, 1) ||
          !integer(bee.eat.started, 0, tick) || !integer(bee.elapsed, 0, bee.eat.ticks - 1) || bee.cargo !== 0)))) return false;
    return jobs.queenSince === null || integer(jobs.queenSince, 0, tick);
  }

  // A finished colony (Game Over): its snapshot and the state it ended in. It is never simulated again.
  function validEnded(state) {
    const ended = state.ended;
    const count = (value) => value === null || nonNegative(value);
    return object(ended) && typeof ended.cause === "string" && integer(ended.tick, 0, state.tick) && object(ended.at) &&
      nonNegative(ended.ageDays) && count(ended.totalBorn) && count(ended.peakPopulation) && nonNegative(ended.finalPopulation) &&
      integer(ended.finalCells, 1, colony.maxCells) && nonNegative(ended.expansions);
  }

  function read(raw) {
    if (raw === null) return { kind: "empty" };
    try {
      let save = JSON.parse(raw);
      if (!object(save) || !integer(save.saveVersion, 1)) return { kind: "invalid" };
      const sourceVersion = save.saveVersion;
      if (sourceVersion > saveVersion) return { kind: "future" };
      while (save.saveVersion < saveVersion) {
        const version = save.saveVersion;
        if (!Object.hasOwn(migrations, version)) return { kind: "unsupported" };
        save = migrations[version](save);
        if (!object(save) || save.saveVersion !== version + 1) return { kind: "invalid" };
      }
      if (!object(save.state)) return { kind: "invalid" };
      // A colony that ended is a record, not a game: it never loads as ready, so it can never be played again.
      if (save.state.ended !== null && save.state.ended !== undefined) {
        return integer(save.savedAt, 0) && object(save.state) && validEnded(save.state) ? { kind: "ended", save, sourceVersion } : { kind: "invalid" };
      }
      // Natural rules (rulesVersion 2) are not built yet: such a save is kept, never simulated by this version.
      if (save.state.rulesVersion !== colony.rulesVersions.legacy) {
        return integer(save.state.rulesVersion, 2) ? { kind: "unsupportedRules", save, sourceVersion } : { kind: "invalid" };
      }
      if (!validCurrentV14(save) || !validNaturalFields(save.state, colony.rulesVersions.legacy)) return { kind: "invalid" };
      return { kind: "ready", save, sourceVersion };
    } catch {
      return { kind: "invalid" };
    }
  }

  function write(state, now = Date.now()) {
    return JSON.stringify({ saveVersion, savedAt: now, state });
  }

  function catchUp(save, now = Date.now(), sourceVersion = saveVersion) {
    // Time spent under the old rules cannot create a retrospective v3 nursery or building queue.
    if (sourceVersion < 3) return { ticks: 0, delivered: 0, capped: false };
    const elapsed = Math.max(0, now - save.savedAt);
    const previous = save.state.delivered;
    const ticks = colony.advanceElapsed(save.state, Math.min(elapsed, offlineLimitMs));
    return { ticks, delivered: save.state.delivered - previous, capped: elapsed > offlineLimitMs };
  }

  const activeSlotKey = "hive-idle.activeSlot";
  const slotNamesKey = "hive-idle.slotNames";
  const legacyBackupKey = "hive-idle.save.legacy";
  const legacyDoneKey = "hive-idle.legacyMigrated";
  const slotKey = (slot) => "hive-idle.save." + slot;
  const slotIds = Object.freeze([1, 2, 3]);

  function isSlot(slot) {
    return slot === 1 || slot === 2 || slot === 3;
  }

  function getActiveSlot() {
    try {
      const v = localStorage.getItem(activeSlotKey);
      if (v === "1" || v === "2" || v === "3") return parseInt(v, 10);
    } catch {}
    return null;
  }

  function setActiveSlot(slot) {
    try {
      localStorage.setItem(activeSlotKey, isSlot(slot) ? String(slot) : "none");
    } catch {}
  }

  function getSlotNames() {
    try {
      const raw = localStorage.getItem(slotNamesKey);
      if (raw) {
        const obj = JSON.parse(raw);
        if (object(obj)) {
          return {
            1: typeof obj[1] === "string" ? obj[1] : "遊戲紀錄 1",
            2: typeof obj[2] === "string" ? obj[2] : "遊戲紀錄 2",
            3: typeof obj[3] === "string" ? obj[3] : "遊戲紀錄 3",
          };
        }
      }
    } catch {}
    return { 1: "遊戲紀錄 1", 2: "遊戲紀錄 2", 3: "遊戲紀錄 3" };
  }

  function setSlotName(slot, name) {
    const nextName = String(name || "").trim() || ("遊戲紀錄 " + slot);
    try {
      const names = getSlotNames();
      names[slot] = nextName;
      const raw = JSON.stringify(names);
      localStorage.setItem(slotNamesKey, raw);
      if (localStorage.getItem(slotNamesKey) !== raw) {
        const merged = getSlotNames();
        merged[slot] = nextName;
        localStorage.setItem(slotNamesKey, JSON.stringify(merged));
      }
    } catch {}
    return getSlotNames()[slot];
  }

  // A slot system that has already been used must not treat a leftover hive-idle.save as a new slot 1.
  function slotsTouched() {
    if (localStorage.getItem(activeSlotKey) !== null) return true;
    if (localStorage.getItem(slotNamesKey) !== null) return true;
    if (localStorage.getItem(legacyBackupKey) !== null) return true;
    for (const slot of slotIds) if (slot !== 1 && localStorage.getItem(slotKey(slot)) !== null) return true;
    return false;
  }

  function archiveLegacy(legacy) {
    localStorage.setItem(legacyBackupKey, legacy);
    if (localStorage.getItem(legacyBackupKey) !== legacy) return false;
    localStorage.removeItem(key);
    localStorage.setItem(legacyDoneKey, "1");
    return localStorage.getItem(legacyDoneKey) === "1" && localStorage.getItem(key) === null;
  }

  // Copies a valid single-file save into slot 1 once, then keeps the original bytes under the backup key.
  // Repeating this, or deleting slot 1 afterwards, must not put that colony back.
  function migrateLegacyIfNeeded() {
    try {
      if (localStorage.getItem(legacyDoneKey) === "1") return;
      const legacy = localStorage.getItem(key);
      if (legacy === null) return;
      const res = read(legacy);
      const slot1 = localStorage.getItem(slotKey(1));
      if (slot1 !== null || slotsTouched()) {
        archiveLegacy(legacy);
        return;
      }
      if (res.kind !== "ready") return;
      const raw = write(res.save.state, res.save.savedAt);
      if (localStorage.getItem(slotKey(1)) !== null) {
        archiveLegacy(legacy);
        return;
      }
      localStorage.setItem(slotKey(1), raw);
      if (localStorage.getItem(slotKey(1)) !== raw) return;
      archiveLegacy(legacy);
    } catch {}
  }

  // GAME-039-0: the original string of a slot's save from before v15 (v14 or older), written the first time the
  // slot is read by this version and never overwritten. If it cannot be written and read back, the slot does not load.
  const preV15Key = (slot) => slotKey(slot) + ".v14";
  function keepPreV15(slot, raw, result) {
    if (result.kind !== "ready" || result.sourceVersion >= saveVersion) return true;
    const backup = preV15Key(slot);
    if (localStorage.getItem(backup) !== null) return true;
    localStorage.setItem(backup, raw);
    return localStorage.getItem(backup) === raw;
  }

  function readSlot(slot) {
    migrateLegacyIfNeeded();
    try {
      const raw = localStorage.getItem(slotKey(slot));
      // A damaged single-file save is not an empty slot, and it is not copied over a slot either.
      if (raw === null && slot === 1 && localStorage.getItem(legacyDoneKey) !== "1") {
        const legacy = localStorage.getItem(key);
        if (legacy !== null) {
          const held = read(legacy);
          if (held.kind !== "ready" && held.kind !== "empty") return held;
        }
      }
      const result = read(raw);
      if (raw !== null && isSlot(slot) && !keepPreV15(slot, raw, result)) return { kind: "backupFailed" };
      return result;
    } catch {
      return { kind: "invalid" };
    }
  }

  function writeSlot(slot, state, now = Date.now()) {
    const raw = write(state, now);
    try {
      localStorage.setItem(slotKey(slot), raw);
    } catch {}
    return raw;
  }

  // Writes only when the slot still holds expectedRaw. A new slot passes null; a previous slot's raw must not.
  function commitSlot(slot, state, now, expectedRaw) {
    if (!isSlot(slot)) return null;
    const storageKey = slotKey(slot);
    try {
      if (localStorage.getItem(storageKey) !== expectedRaw) return null;
      const raw = write(state, now);
      localStorage.setItem(storageKey, raw);
      if (localStorage.getItem(storageKey) !== raw) return null;
      return raw;
    } catch {
      return null;
    }
  }

  function slotControls(kind) {
    if (kind === "empty") return { rename: false, export: false, delete: false, newGame: true, import: true, switch: false };
    if (kind === "ready") return { rename: true, export: true, delete: true, newGame: false, import: false, switch: true };
    if (kind === "invalid" || kind === "future") return { rename: false, export: false, delete: true, newGame: false, import: false, switch: false };
    // GAME-039-0: a finished colony shows its results and can be deleted; it can never be switched to.
    if (kind === "ended") return { rename: false, export: false, delete: true, newGame: false, import: false, switch: false, results: true };
    if (kind === "unsupportedRules") return { rename: false, export: false, delete: true, newGame: false, import: false, switch: false };
    return { rename: false, export: false, delete: false, newGame: false, import: false, switch: false };
  }

  function resolveStartupSlot() {
    migrateLegacyIfNeeded();
    const mark = localStorage.getItem(activeSlotKey);
    if (mark === "none") return null;
    if (mark === "1" || mark === "2" || mark === "3") {
      const slot = parseInt(mark, 10);
      if (readSlot(slot).kind === "empty") {
        setActiveSlot(null);
        return null;
      }
      return slot;
    }
    if (readSlot(1).kind === "ready") return 1;
    return null;
  }

  function createSlotSession() {
    let activeSlot = null;
    let savedRaw = null;
    let writable = true;
    let lockReason = null;

    function lock(message) {
      writable = false;
      lockReason = message;
    }

    function rawOf(slot) {
      return localStorage.getItem(slotKey(slot));
    }

    function persist(state, now = Date.now()) {
      if (!writable || !isSlot(activeSlot)) return false;
      try {
        const raw = commitSlot(activeSlot, state, now, savedRaw);
        if (raw == null) {
          let current = null;
          try { current = rawOf(activeSlot); } catch { lock("瀏覽器儲存不可用"); return false; }
          lock(current !== savedRaw ? "另一分頁更新了存檔，請重新整理" : "存檔失敗，請檢查瀏覽器儲存設定");
          return false;
        }
        savedRaw = raw;
        return true;
      } catch {
        lock("存檔失敗，請檢查瀏覽器儲存設定");
        return false;
      }
    }

    function boot() {
      try {
        const slot = resolveStartupSlot();
        if (slot == null) {
          activeSlot = null;
          savedRaw = null;
          return { kind: "none" };
        }
        const load = readSlot(slot);
        activeSlot = slot;
        savedRaw = rawOf(slot);
        if (load.kind === "ready") return { kind: "ready", slot, save: load.save, sourceVersion: load.sourceVersion };
        if (load.kind === "empty" || load.kind === "ended") {
          activeSlot = null;
          savedRaw = null;
          setActiveSlot(null);
          return { kind: "none", ended: load.kind === "ended" ? slot : null };
        }
        lock(load.kind === "future" || load.kind === "unsupportedRules" ? "存檔來自較新版本，已保留舊資料"
          : load.kind === "backupFailed" ? "無法建立舊版存檔備份，已保留原始資料" : "存檔無法讀取，已保留原始資料");
        return { kind: load.kind, slot };
      } catch {
        lock("瀏覽器儲存不可用");
        return { kind: "unavailable" };
      }
    }

    function newGame(slot, sourceState, nextState, now = Date.now()) {
      if (!writable) return { ok: false, reason: "locked" };
      if (!isSlot(slot)) return { ok: false, reason: "slot" };
      if (isSlot(activeSlot) && activeSlot !== slot) {
        if (!persist(sourceState, now)) return { ok: false, reason: "source" };
      }
      // Compare the destination's own bytes. The source slot's savedRaw is a different record.
      if (rawOf(slot) !== null || readSlot(slot).kind !== "empty") return { ok: false, reason: "occupied" };
      const raw = commitSlot(slot, nextState, now, null);
      if (raw == null) return { ok: false, reason: rawOf(slot) !== null ? "occupied" : "failed" };
      setActiveSlot(slot);
      activeSlot = slot;
      savedRaw = raw;
      return { ok: true, savedAt: now };
    }

    function switchTo(slot) {
      if (!writable) return { ok: false, reason: "locked" };
      if (!isSlot(slot)) return { ok: false, reason: "slot" };
      if (slot === activeSlot) return { ok: true, same: true };
      const load = readSlot(slot);
      if (load.kind !== "ready") return { ok: false, reason: load.kind };
      const raw = rawOf(slot);
      setActiveSlot(slot);
      activeSlot = slot;
      savedRaw = raw;
      return { ok: true, save: load.save, sourceVersion: load.sourceVersion };
    }

    function deleteRecord(slot, expectedRaw) {
      if (!isSlot(slot)) return { ok: false, reason: "slot" };
      try {
        if (rawOf(slot) !== expectedRaw) return { ok: false, reason: "changed" };
      } catch {
        return { ok: false, reason: "failed" };
      }
      const clearedActive = activeSlot === slot;
      if (clearedActive) {
        activeSlot = null;
        savedRaw = null;
        setActiveSlot(null);
      }
      deleteSlot(slot);
      try {
        if (rawOf(slot) !== null) return { ok: false, reason: "failed" };
      } catch {
        return { ok: false, reason: "failed" };
      }
      return { ok: true, clearedActive };
    }

    function importToEmpty(slot, state, savedAt = Date.now()) {
      if (!writable) return { ok: false, reason: "locked" };
      if (!isSlot(slot)) return { ok: false, reason: "slot" };
      if (readSlot(slot).kind !== "empty" || rawOf(slot) !== null) return { ok: false, reason: "occupied" };
      const raw = commitSlot(slot, state, savedAt, null);
      if (raw == null) return { ok: false, reason: "occupied" };
      if (activeSlot === slot) savedRaw = raw;
      return { ok: true };
    }

    function rename(slot, name) {
      if (!isSlot(slot)) return { ok: false, reason: "slot" };
      const kind = readSlot(slot).kind;
      if (!slotControls(kind).rename) return { ok: false, reason: kind };
      return { ok: true, name: setSlotName(slot, name) };
    }

    // GAME-039-0: after the final save of a colony that ended, nothing is active (the next start is a new game).
    function retire() {
      if (!isSlot(activeSlot)) return false;
      activeSlot = null;
      savedRaw = null;
      setActiveSlot(null);
      return true;
    }

    function noteExternal(changedKey) {
      if (!writable || !isSlot(activeSlot)) return;
      if (changedKey !== slotKey(activeSlot) && changedKey !== null) return;
      try {
        if (rawOf(activeSlot) !== savedRaw) lock("另一分頁更新了存檔，請重新整理");
      } catch {
        lock("瀏覽器儲存不可用");
      }
    }

    return {
      boot, persist, newGame, switchTo, deleteRecord, importToEmpty, rename, noteExternal, lock, retire,
      get activeSlot() { return activeSlot; },
      get savedRaw() { return savedRaw; },
      get writable() { return writable; },
      get lockReason() { return lockReason; },
    };
  }

  function deleteSlot(slot) {
    try {
      localStorage.removeItem(slotKey(slot));
      const names = getSlotNames();
      names[slot] = "遊戲紀錄 " + slot;
      localStorage.setItem(slotNamesKey, JSON.stringify(names));
    } catch {}
  }

  const saves = Object.freeze({
    key, saveVersion, offlineLimitMs, read, write, catchUp,
    getActiveSlot, setActiveSlot, getSlotNames, setSlotName,
    readSlot, writeSlot, commitSlot, deleteSlot, slotKey, activeSlotKey, slotNamesKey,
    legacyBackupKey, legacyDoneKey, slotControls, resolveStartupSlot, createSlotSession, preV15Key, NATURAL_KEYS, validNaturalState
  });
  if (typeof module === "object") module.exports = saves;
  else globalThis.HiveSaves = saves;
})();
