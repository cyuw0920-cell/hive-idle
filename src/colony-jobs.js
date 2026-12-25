(() => {
  "use strict";

  // GAME-039-A: demand backlog and job allocation controller (docs/game-039/jobs-design.md).
  //
  // NOT part of the game in 039-A: index.html does not load this file, the legacy rules never call it, nothing
  // here writes to a state or a save. It is used by tests and tools/sim only (the legacy shadow and the synthetic
  // load). B connects allocate() to advanceWorkers under rulesVersion 2.
  //
  // Everything is integer arithmetic (permille shares, milli-units), with every tie broken by bee id or source
  // name, so the result never depends on the order of the inputs and replays exactly.
  const params = typeof module === "object" ? require("./colony-params.js") : globalThis.ColonyParams;
  const hour = params.ticksPerHour;

  // The four job categories. A bee with no category is in the idle reserve (預備池); a sleeping or tired bee is
  // not available and holds no seat.
  const categories = Object.freeze(["forage", "indoor", "nurse", "build"]);
  const categoryIndex = Object.freeze(Object.fromEntries(categories.map((name, index) => [name, index])));

  // ---- Observation: legacy phase → category (A1 table) -------------------------------------------------------
  const phaseCategory = Object.freeze({
    leave: "forage", outbound: "forage", gather: "forage", inbound: "forage", shelter: "forage",
    store: "indoor", unload: "indoor", receive: "indoor", fan: "indoor", process: "indoor",
    rest: "reserve",
  });
  function observeBee(bee) {
    if (bee.phase === "sleep") return bee.sleep?.outside ? "forage" : "sleep";
    if (bee.phase === "haul") return bee.haul?.role === "queen" || bee.haul?.role === "larva" ? "nurse" : "other";
    return phaseCategory[bee.phase] ?? "other";
  }
  // Legacy headcount by category. build is always 0: the legacy rules have no building work.
  function observe(state) {
    const counts = { forage: 0, indoor: 0, nurse: 0, build: 0, reserve: 0, sleep: 0, other: 0 };
    for (const bee of state.bees) counts[observeBee(bee)]++;
    return counts;
  }

  // ---- Demand sources (A1 table): pure measure(state, ctx) → { count, oldestWaitTicks | null, urgency } --------
  // urgency is permille. ctx.firstSeen (Map key → tick) is the shadow's side record for the two sources whose
  // waiting time the legacy state does not keep (indoor.ripen, nurse.queen); without it their wait is null.
  let legacy = null;
  const deps = () => legacy ??= {
    colony: require("./colony.js"), nursery: require("./nursery.js"), storage: require("./hive-storage.js"),
  };
  const oldestSince = (ctx, keys, tick) => {
    let oldest = null;
    for (const key of keys) {
      const since = ctx?.firstSeen?.get(key);
      if (since !== undefined) oldest = Math.max(oldest ?? 0, tick - since);
    }
    return oldest;
  };
  const sources = Object.freeze([
    Object.freeze({
      name: "forage.nectar", category: "forage",
      // Legacy (the shadow): free store space in single trips (hive-storage summary: capacity − total; one trip =
      // settings.load).
      // Natural rules (GAME-039-B-2, 09 任務單 3.3 third version): the gap to a reserve target, in trips.
      //   capacity = storage.summary(state).capacity (usable store slots × cellCapacity: brood cells already out)
      //   stock    = summary.total (honey + unripe nectar) + the nectar on its way in (ctx.nectarReserved: what
      //              planTripsNatural reserves this tick: carried in store, inbound cargo, a yield per trip out)
      //   target   = ⌊capacity × forage.reserveTargetPermille ÷ 1000⌋
      //   count    = ⌈max(0, min(target − stock, capacity − stock)) ÷ yield⌉; 0 when forageYield ≤ 0
      // A TRANSITION definition, not the natural rules' final product rule: the honey safety reserve (colony size,
      // brood, season, winter) does not exist yet and replaces this before C/D. reserveTargetPermille is a working
      // value (calibrated: false), never a golden one; B-3 must redefine the usable slots once pollen and bread take
      // cells (docs/game-039/known-limitations.md L10). Not a daily or hourly limit on nectar.
      measure(state, ctx) {
        const { colony, storage } = deps();
        const stock = storage.summary(state);
        if (ctx?.rules !== "natural") {
          const gap = Math.ceil(Math.max(0, stock.capacity - stock.total) / colony.settings.load);
          return { count: gap, oldestWaitTicks: null, urgency: 300 };
        }
        const reserved = ctx.nectarReserved, load = ctx.nectarYield, permille = ctx.reserveTargetPermille;
        if (!Number.isSafeInteger(reserved) || !Number.isSafeInteger(load) || !Number.isSafeInteger(permille)) {
          throw new Error("colony-jobs: forage.nectar under the natural rules needs nectarReserved, nectarYield and reserveTargetPermille");
        }
        if (load <= 0) return { count: 0, oldestWaitTicks: null, urgency: 300 };
        const held = stock.total + reserved;
        const target = Math.floor(stock.capacity * permille / 1000);
        const gap = Math.max(0, Math.min(target - held, stock.capacity - held));
        return { count: Math.ceil(gap / load), oldestWaitTicks: null, urgency: 300 };
      },
    }),
    Object.freeze({
      name: "forage.water", category: "forage",
      // Water short of initialWater(workers), in water loads (as planTrips' desiredWater); urgent below a quarter.
      measure(state) {
        const { colony } = deps();
        const workers = state.bees.length;
        const stock = colony.waterStock(state);
        const gap = Math.max(0, colony.initialWater(workers) - stock);
        const urgency = stock <= Math.floor(colony.waterCapacity(workers) / 4) ? 900 : stock <= colony.lowWater(workers) ? 500 : 200;
        return { count: Math.ceil(gap / colony.waterLoad), oldestWaitTicks: null, urgency: gap > 0 ? urgency : 0 };
      },
    }),
    Object.freeze({
      name: "forage.pollen", category: "forage",
      // GAME-039-B-3: the gap to the pollen target (R2) in pollen trips, room-limited, after the trips under way.
      measure(state, ctx) {
        if (ctx?.rules !== "natural" || !ctx.pollen) return { count: 0, oldestWaitTicks: null, urgency: 0 };
        const { target, held, reserved, room, load } = ctx.pollen;
        if (load <= 0) return { count: 0, oldestWaitTicks: null, urgency: 0 };
        const gap = Math.max(0, Math.min(target - held - reserved, room - reserved));
        return { count: Math.ceil(gap / load), oldestWaitTicks: null, urgency: gap > 0 ? 300 : 0 };
      },
    }),
    Object.freeze({
      name: "indoor.bread", category: "indoor",
      // GAME-039-B-3: batches of raw pollen waiting to be processed (none while no honey is there to process with).
      measure(state, ctx) {
        if (ctx?.rules !== "natural" || !ctx.pollen) return { count: 0, oldestWaitTicks: null, urgency: 0 };
        return { count: ctx.pollen.places, oldestWaitTicks: null, urgency: ctx.pollen.places ? 300 : 0 };
      },
    }),
    Object.freeze({
      name: "indoor.ripen", category: "indoor",
      // Cells that fanning can work on now (storage.processable).
      measure(state, ctx) {
        const { storage } = deps();
        const keys = [];
        state.stores.forEach((room, index) => { if (storage.processable(room)) keys.push("ripen:" + index); });
        return { count: keys.length, oldestWaitTicks: oldestSince(ctx, keys, state.tick), urgency: 300 };
      },
    }),
    Object.freeze({
      name: "indoor.water", category: "indoor",
      // Water carriers waiting at the entrance with water (phase unload, cargo > 0); their elapsed is the wait.
      // 0 under the natural rules (B-1 R6): any idle bee with room receives, as in legacy; no seat is sent for it.
      measure(state, ctx) {
        const { colony } = deps();
        if (ctx?.rules === "natural") return { count: 0, oldestWaitTicks: null, urgency: 0 };
        let count = 0;
        let oldest = null;
        for (const bee of state.bees) {
          if (bee.phase !== "unload" || !(bee.cargo > 0)) continue;
          count++;
          oldest = Math.max(oldest ?? 0, bee.elapsed | 0);
        }
        const urgency = count ? (oldest >= Math.floor(colony.unloadTimeout * 3 / 4) ? 900 : 600) : 0;
        return { count, oldestWaitTicks: oldest, urgency };
      },
    }),
    Object.freeze({
      name: "nurse.larva", category: "nurse",
      // Larvae with a meal due (nursery.feedingDue); the wait is their age past the meal's gate.
      measure(state) {
        const { nursery } = deps();
        let count = 0;
        let oldest = null;
        for (const young of state.brood) {
          if (!nursery.feedingDue(young, state.tick)) continue;
          count++;
          const age = state.tick - young.bornAt - (young.paused || 0);
          oldest = Math.max(oldest ?? 0, age - (nursery.times.egg + (young.feeds || 0) * nursery.feedGap));
        }
        return { count, oldestWaitTicks: oldest, urgency: count ? (oldest >= nursery.feedGap ? 900 : 500) : 0 };
      },
    }),
    Object.freeze({
      name: "nurse.queen", category: "nurse",
      // The queen waiting for honey on a free cell (queen.wait and nursery.cellFree), in loads of settings.load.
      measure(state, ctx) {
        const { colony, nursery } = deps();
        const queen = state.queen;
        if (!queen?.wait || !nursery.cellFree(state, queen.cell)) return { count: 0, oldestWaitTicks: null, urgency: 0 };
        const count = Math.max(1, Math.ceil(Math.max(0, queen.wait.need - queen.wait.got) / colony.settings.load));
        return { count, oldestWaitTicks: oldestSince(ctx, ["queen"], state.tick), urgency: 500 };
      },
    }),
    Object.freeze({
      name: "build.expansion", category: "build",
      // cells.length < maxCells and tick ≥ buildAt. (Legacy expandHive also needs the honey; see the 039-A report.)
      // Off under the natural rules (B-1 ruling, 07 section 13.4): legacy expansion is a placeholder until D.
      measure(state, ctx) {
        const { colony } = deps();
        if (ctx?.rules === "natural") return { count: 0, oldestWaitTicks: null, urgency: 0 };
        const open = state.cells.length < colony.maxCells && state.tick >= state.buildAt;
        return { count: open ? 1 : 0, oldestWaitTicks: open ? state.tick - state.buildAt : null, urgency: open ? 100 : 0 };
      },
    }),
  ]);
  const sourceByName = Object.freeze(Object.fromEntries(sources.map((source) => [source.name, source])));

  function measureAll(state, ctx) {
    return sources.map((source) => ({ source: source.name, category: source.category, ...source.measure(state, ctx) }));
  }
  // The keys whose first sighting the shadow keeps in ctx.firstSeen (pending items with no time in the state).
  function waitKeys(state) {
    const { storage, nursery } = deps();
    const keys = [];
    state.stores.forEach((room, index) => { if (storage.processable(room)) keys.push("ripen:" + index); });
    if (state.queen?.wait && nursery.cellFree(state, state.queen.cell)) keys.push("queen");
    return keys;
  }
  // The next firstSeen map: keys still pending keep their first tick, new keys start now, others are dropped.
  function nextFirstSeen(previous, keys, tick) {
    const next = new Map();
    for (const key of keys) next.set(key, previous?.get(key) ?? tick);
    return next;
  }

  // Availability (A2 property 2): awake and not tired, with the legacy stamina rule (Colony.lowAt / staminaOf).
  function available(state, bee) {
    const { colony } = deps();
    return bee.phase !== "sleep" && colony.staminaOf(bee) >= colony.lowAt(state.tick);
  }

  // ---- The controller ----------------------------------------------------------------------------------------
  const ceilDiv = (a, b) => Math.floor((a + b - 1) / b);
  const intOf = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
  // A fixed 32-bit mix of (id, category): never salted with time, so a category's ranking does not reshuffle.
  function hash32(a, b) {
    let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h >>> 0;
  }
  const ticksPerDay = params.ticksPerDay;
  // Age preference (higher first): foragers older, indoor and nurse bees younger, builders around day 15.
  function score(bee, category) {
    const days = Math.min(40, Math.floor(Math.max(0, bee.age | 0) / ticksPerDay));
    const preference = category === "forage" ? days : category === "build" ? 40 - Math.abs(days - 15) : 40 - days;
    return preference * 10 + hash32(bee.id, categoryIndex[category]) % 200;
  }

  // input: { demands, bees, tick, prev?, params?, working? }
  //   demands: [{ source, category, count, oldestWaitTicks, urgency }] (measureAll, or a synthetic load)
  //   bees: [{ id, age (ticks), available, job (category | null), jobSince (tick | null), lastJob (category | null) }]
  //   prev: the previous result's `next` (null on the first call)
  //   working: { category: bees actually working it } for the inflow estimate; default: the previous granted.
  //            (Closed loop they are the same; the open-loop legacy shadow passes the legacy headcount.)
  // output: { desired, granted, order, assignment, next, reasons }
  function allocate(input) {
    const tick = input.tick;
    if (!Number.isSafeInteger(tick)) throw new Error("colony-jobs: tick must be an integer");
    const p = input.params ?? params.defaults.jobs;
    const prev = input.prev ?? null;
    const bees = [...(input.bees ?? [])].sort((a, b) => a.id - b.id);
    const free = bees.filter((bee) => bee.available);
    const availableCount = free.length;
    // Targets are planned on the whole colony (bees asleep or tired come back); only the assignment is limited to
    // the bees available now. So night lowers granted, not the target.
    const pool = bees.length;

    // 1. Work per category, in milli bee-hours; pressure; emergency.
    const cat = Object.fromEntries(categories.map((name) => [name, { work: 0, count: 0, pressure: 0, emergency: false }]));
    const demands = [...(input.demands ?? [])].sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
    for (const demand of demands) {
      const entry = cat[demand.category];
      if (!entry) throw new Error("colony-jobs: unknown category " + demand.category);
      const count = Math.min(intOf(demand.count), 1000000);
      if (!count) continue;
      const rate = p.workPerBee?.[demand.source];
      const work = rate > 0 ? ceilDiv(count * 1000000, rate) : count * 1000; // no rate: one bee-hour per item
      const steps = demand.oldestWaitTicks == null ? 0
        : Math.min(p.waitStepsMax, Math.floor(intOf(demand.oldestWaitTicks) / p.ageStepTicks));
      entry.work += work;
      entry.count += count;
      entry.pressure = Math.min(p.pressureCap, entry.pressure + Math.floor(work * (p.urgencyWeight?.[demand.source] ?? 1) * (1 + steps) / 1000));
      if (intOf(demand.urgency) >= p.urgencyEmergency) entry.emergency = true;
    }

    // 2. Need (bees): smoothed inflow estimate + the residual spread over clearHorizonHours.
    const elapsed = prev ? Math.max(1, tick - prev.tick) : hour;
    const hoursMilli = Math.max(1, Math.round(elapsed * 1000 / hour));
    const hours = Math.max(1, Math.floor(elapsed / hour));
    const need = {};
    for (const name of categories) {
      const entry = cat[name];
      const before = prev?.categories?.[name];
      let inflow;
      if (before) {
        const working = intOf(input.working?.[name] ?? before.granted);
        const residual = Math.max(0, before.work - working * hoursMilli);
        const raw = Math.floor(Math.max(0, entry.work - residual) * 1000 / hoursMilli);
        // B-1 R5: an optional per-category smoothing (inflowSmoothingByCategory, absent = the global value).
        const smoothing = p.inflowSmoothingByCategory?.[name] ?? p.inflowSmoothing;
        inflow = before.inflow + Math.trunc((raw - before.inflow) * smoothing / 1000);
      } else inflow = entry.work;
      entry.inflow = Math.max(0, inflow);
      const backlog = Math.max(0, entry.work - entry.inflow);
      const milli = entry.inflow + Math.floor(backlog / p.clearHorizonHours);
      // B-1 R7 (07 任務單 17.2): a category marked for standby (standbyByCategory, absent = none) keeps, while
      // nothing is queued, the bees its expected arrivals need: the smoothed inflow rounded to whole bees.
      const standby = !entry.count && p.standbyByCategory?.[name];
      need[name] = entry.count ? Math.min(pool, Math.max(1, ceilDiv(milli, 1000)))
        : standby ? Math.min(pool, Math.floor((entry.inflow + p.standbyRoundMilli) / 1000)) : 0;
    }

    // 3. Reserve and allocation within the budget.
    const reasons = Object.fromEntries(categories.map((name) => [name, []]));
    const active = categories.filter((name) => need[name] > 0);
    const emergencyAny = active.some((name) => cat[name].emergency);
    const reserveOf = (count) => (emergencyAny ? 0 : Math.min(ceilDiv(count * p.reserveShare, 1000), Math.max(0, count - active.length)));
    const budget = pool - reserveOf(pool); // for the targets
    const reserve = reserveOf(availableCount); // kept free among the bees available now
    const assignBudget = availableCount - reserve;
    const priority = [...active].sort((a, b) => Number(cat[b].emergency) - Number(cat[a].emergency) ||
      cat[b].pressure - cat[a].pressure || categoryIndex[a] - categoryIndex[b]);
    const alloc = Object.fromEntries(categories.map((name) => [name, 0]));
    const total = active.reduce((sum, name) => sum + need[name], 0);
    if (total <= budget) for (const name of active) alloc[name] = need[name];
    else {
      for (const name of active) reasons[name].push("overload");
      let left = budget;
      // first seats: emergencies first, then a ring that turns every hour (no category waits forever)
      const turn = Math.floor(tick / hour);
      const urgent = priority.filter((name) => cat[name].emergency);
      const calm = categories.filter((name) => need[name] > 0 && !cat[name].emergency);
      const shift = calm.length ? turn % calm.length : 0;
      const ring = urgent.concat(calm.slice(shift), calm.slice(0, shift));
      for (const name of ring) if (left > 0) { alloc[name] = 1; left--; }
      // then emergencies in full
      for (const name of urgent) {
        const give = Math.min(left, need[name] - alloc[name]);
        alloc[name] += give;
        left -= give;
      }
      // then the rest in proportion to need (largest remainder), never above need. Not in proportion to pressure:
      // pressure follows the backlog, so a pressure split feeds back on itself and the categories take turns
      // grabbing seats (039-A rework, ruling of 2026-12-20). Pressure still orders the categories and breaks ties.
      const open = priority.filter((name) => alloc[name] > 0 && alloc[name] < need[name]); // need ≥ 2 here
      const weight = open.reduce((sum, name) => sum + need[name], 0);
      const share = left;
      const remainders = [];
      for (const name of open) {
        const exact = share * need[name];
        const give = Math.min(need[name] - alloc[name], Math.floor(exact / weight));
        alloc[name] += give;
        left -= give;
        remainders.push({ name, rest: exact % weight });
      }
      remainders.sort((a, b) => b.rest - a.rest || categoryIndex[a.name] - categoryIndex[b.name]);
      for (const pass of [remainders.map((item) => item.name), priority]) {
        for (const name of pass) {
          if (left <= 0) break;
          if (alloc[name] > 0 && alloc[name] < need[name]) { alloc[name]++; left--; }
        }
      }
    }

    // 4. Hysteresis against the previous target: dead band, no reversal within reversalHoldHours of the last
    // change of direction, and the slew limit. Emergencies may rise at once.
    const step = Math.max(1, ceilDiv(availableCount * p.slewPerHour, 1000)) * hours; // A2 property 6: 5 % of the available bees
    const desired = {};
    for (const name of categories) {
      let target = alloc[name];
      const before = prev?.categories?.[name]?.desired;
      if (before !== undefined) {
        // The dead band stops chatter, but never keeps a category below what its inflow needs.
        const short = target > before && before * 1000 < cat[name].inflow;
        if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {
          if (target !== before) reasons[name].push("deadband");
          target = before;
        }
        const last = prev.categories[name];
        const direction = Math.sign(target - before);
        if (direction && last.direction && direction !== last.direction && !cat[name].emergency &&
            tick - last.turnedAt < p.reversalHoldHours * hour) {
          // B-1 R1 (A controller fix): the hold never keeps a category with need at 0 seats (property 4).
          target = Math.max(before, need[name] > 0 ? Math.min(1, alloc[name]) : 0);
          reasons[name].push("hold");
        }
        if (target > before + step && !cat[name].emergency) { target = before + step; reasons[name].push("slew"); }
        if (target < before - step) { target = before - step; reasons[name].push("slew"); }
      }
      desired[name] = target;
    }
    // Trim back to the planning budget (slowed decreases first, then the lowest pressure), keeping one seat for
    // every active category while the budget allows. The trim obeys the same hold and slew as above, measured on
    // the final target (039-A rework, plan b): it cuts no category below `legal` — the lowest value that is not a
    // reversal inside reversalHoldHours and not a fall faster than the slew. Only when the budget cannot be met that
    // way does it cut past `legal` ("forced"), with the old floors. The one seat of an active category (property 4)
    // ranks above the hold: every forced cut down to one seat comes before any cut to zero.
    const legal = {};
    for (const name of categories) {
      const last = prev?.categories?.[name];
      const before = last?.desired;
      if (before === undefined || cat[name].emergency) { legal[name] = 0; continue; }
      const holding = last.direction > 0 && tick - last.turnedAt < p.reversalHoldHours * hour;
      legal[name] = Math.min(desired[name], Math.max(0, before - step, holding ? before : 0));
    }
    let over = categories.reduce((sum, name) => sum + desired[name], 0) - budget;
    const trimOrder = [...categories].sort((a, b) => cat[a].pressure - cat[b].pressure || categoryIndex[b] - categoryIndex[a]);
    const allocFloor = (name) => alloc[name];
    const seatFloor = (name) => (need[name] > 0 ? 1 : 0);
    const zeroFloor = () => 0;
    const passes = [[allocFloor, false], [seatFloor, false], [allocFloor, true], [seatFloor, true], [zeroFloor, false], [zeroFloor, true]];
    for (const [floorOf, forced] of passes) {
      for (const name of trimOrder) {
        if (over <= 0) break;
        const floor = forced ? floorOf(name) : Math.max(floorOf(name), legal[name]);
        const cut = Math.min(over, desired[name] - Math.min(desired[name], floor));
        if (cut > 0) { desired[name] -= cut; over -= cut; reasons[name].push(forced ? "forced" : "budget"); }
      }
    }

    // 5. Assignment, at most assignBudget bees (the available bees minus the reserve), categories in priority order.
    // Pass 1: incumbents stay (best score first). Pass 2: free bees from each category's stable ranking, respecting
    // the minimum dwell. A category with a target but nobody gets one bee regardless of dwell, from the reserve if
    // need be (fairness).
    const jobOf = (bee) => (bee.job == null ? null : bee.job);
    const order = {};
    // Incumbents first, then the higher score, then the lower id. `free` is in id order, so one 32-bit key per
    // bee — (mine, 999 − score) above, the bee's index in `free` below — sorted as numbers gives exactly that order.
    // (score < 1000; more than 65,535 available bees falls back to a comparison sort.)
    const keys = new Int32Array(free.length);
    for (const name of categories) {
      let ids;
      if (free.length < 65536) {
        for (let i = 0; i < free.length; i++) {
          keys[i] = ((jobOf(free[i]) === name ? 0 : 1000) + 999 - score(free[i], name)) * 65536 + i;
        }
        keys.sort();
        ids = new Array(free.length);
        for (let i = 0; i < free.length; i++) ids[i] = free[keys[i] & 65535].id;
      } else {
        ids = free.map((bee) => ({ id: bee.id, key: (jobOf(bee) === name ? 0 : 1000) + 999 - score(bee, name) }))
          .sort((a, b) => a.key - b.key || a.id - b.id).map((item) => item.id);
      }
      order[name] = ids;
    }
    const assignment = new Map(bees.map((bee) => [bee.id, null]));
    const granted = Object.fromEntries(categories.map((name) => [name, 0]));
    const freeById = new Map(free.map((bee) => [bee.id, bee]));
    const fillOrder = [...categories].sort((a, b) => Number(cat[b].emergency) - Number(cat[a].emergency) ||
      cat[b].pressure - cat[a].pressure || categoryIndex[a] - categoryIndex[b]);
    let assigned = 0;
    for (const name of fillOrder) {
      for (const id of order[name]) {
        const bee = freeById.get(id);
        if (jobOf(bee) !== name) break; // incumbents come first in order[name]
        if (granted[name] >= desired[name] || assigned >= assignBudget) break;
        assignment.set(id, name);
        granted[name]++;
        assigned++;
      }
    }
    const eligible = (bee, name) => {
      const last = jobOf(bee) ?? bee.lastJob ?? null;
      return last === null || last === name || bee.jobSince == null || tick - bee.jobSince >= p.minDwellTicks;
    };
    for (const name of fillOrder) {
      let held = 0;
      for (const id of order[name]) {
        if (granted[name] >= desired[name] || assigned >= assignBudget) break;
        if (assignment.get(id) !== null) continue;
        const bee = freeById.get(id);
        if (!cat[name].emergency && !eligible(bee, name)) { held++; continue; }
        assignment.set(id, name);
        granted[name]++;
        assigned++;
      }
      if (held && granted[name] < desired[name]) reasons[name].push("dwell");
      if (granted[name] < desired[name] && assigned >= assignBudget) reasons[name].push("available");
      if (desired[name] > 0 && granted[name] === 0) {
        const id = order[name].find((candidate) => assignment.get(candidate) === null);
        if (id !== undefined) { assignment.set(id, name); granted[name]++; assigned++; reasons[name].push("fairness"); }
      }
    }

    // 6. The state for the next call (the shadow keeps it on the side; B maps jobs to bee.job / jobSince).
    const jobs = new Map();
    for (const bee of bees) {
      const was = jobOf(bee);
      const now = bee.available ? assignment.get(bee.id) : was;
      if (now !== null && now === was) jobs.set(bee.id, { job: now, jobSince: bee.jobSince ?? tick, lastJob: now });
      else if (now !== null) jobs.set(bee.id, { job: now, jobSince: tick, lastJob: now });
      else jobs.set(bee.id, { job: null, jobSince: bee.jobSince ?? null, lastJob: was ?? bee.lastJob ?? null });
    }
    const categoriesNext = Object.fromEntries(categories.map((name) => {
      const last = prev?.categories?.[name];
      const direction = Math.sign(desired[name] - (last?.desired ?? desired[name]));
      const turned = direction !== 0 && direction !== (last?.direction ?? 0);
      return [name, {
        work: cat[name].work, inflow: cat[name].inflow, desired: desired[name], granted: granted[name],
        direction: direction || (last?.direction ?? 0), turnedAt: turned ? tick : (last?.turnedAt ?? tick),
      }];
    }));
    for (const name of categories) {
      reasons[name] = { need: need[name], pressure: cat[name].pressure, emergency: cat[name].emergency,
        alloc: alloc[name], limits: reasons[name] };
    }
    return {
      desired, granted, order, assignment, reasons, reserve, budget: assignBudget, planBudget: budget, pool, available: availableCount,
      next: { tick, categories: categoriesNext, jobs },
    };
  }

  // Feed a previous `next.jobs` back into a bee list (closed loop: the plant and, in B, the game).
  function withJobs(bees, next) {
    return bees.map((bee) => {
      const held = next?.jobs?.get(bee.id);
      return { id: bee.id, age: bee.age, available: bee.available,
        job: held ? held.job : null, jobSince: held ? held.jobSince : null, lastJob: held ? held.lastJob : null };
    });
  }
  const shouldEvaluate = (tick) => tick % hour === 0;

  const jobs = Object.freeze({
    categories, phaseCategory, observeBee, observe, sources, sourceByName, measureAll, waitKeys, nextFirstSeen,
    available, allocate, withJobs, shouldEvaluate, score, hash32,
  });
  if (typeof module === "object") module.exports = jobs;
  else globalThis.ColonyJobs = jobs;
})();
