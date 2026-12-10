// GAME-035: fixed entrances, walking out through them, and carrying nectar in to a cell.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony");
const comb = require("../src/comb-walk");
const interior = require("../src/hive-interior");
const saves = require("../src/save");
const shell = require("../src/hive-shell");
const space = require("../src/hive-space");
const storage = require("../src/hive-storage");
const summary = require("../src/hud-summary");

const day = colony.ticksPerDay;
const motion = colony.combMotion;
const v12Raw = readFileSync(join(__dirname, "fixtures", "game-034-seam-save-v12.json"), "utf8");

function colonyOf(seed, count, cells = 8) {
  const state = colony.initialState(seed);
  state.bees = Array.from({ length: count }, () => {
    const bee = colony.newWorker(state);
    bee.bornAt = state.tick - 20 * day;
    return bee;
  });
  while (state.cells.length < cells) {
    state.cells.push({ ...colony.hiveSite(state.cells.length) });
    space.appendCell(state.hive3d);
    state.stores.push(null);
  }
  colony.seedHeldWater(state, colony.waterCapacity(state.bees.length));
  state.buildAt = state.tick + 100000;
  state.queen.layAt = state.tick + 100000;
  state.queen.cell = 0;
  return state;
}

// Fill every room the hive may use for stock with mature honey (brood rooms stay reserved), then leave
// rooms[i] drops free in the i-th occupied cell. Returns the occupied cells in index order.
function fullHive(state, rooms = []) {
  state.stores = state.cells.map(() => null);
  state.delivered = storage.deposit(state, storage.cellCapacity * state.cells.length, true);
  const occupied = state.stores.flatMap((room, index) => room ? [index] : []);
  rooms.forEach((room, i) => {
    state.stores[occupied[i]].honey -= room;
    state.delivered -= room;
  });
  assert.equal(storage.nextStore(state), rooms.length ? occupied[0] : null);
  return occupied;
}

// A bee about to finish its unload dwell at `cell`.
function unloading(bee, cell, cargo) {
  Object.assign(bee, { phase: "store", target: null, cargo, elapsed: motion.unloadTicks - 1 });
  bee.pose = comb.workPose(cell);
  bee.store = { stage: "unload", cell };
}

const info = (state, bee) => summary.selectionInfo(state, { kind: "bee", id: bee.id }, colony.settings.stepMs).details;
const stored = (state) => state.events.filter((event) => event.text.includes("存入"));
const amountIn = (state, index) => state.stores[index] ? storage.amount(state.stores[index]) : 0;

test("8 drops into a 3-drop room: 3 here, the other 5 in the next cell, delivered rises by 8 in all", () => {
  const state = colonyOf(5, 1);
  const [small, next] = fullHive(state, [3, 10]);
  const bee = state.bees[0];
  unloading(bee, small, 8);
  const delivered = state.delivered;
  colony.advance(state, 1);
  assert.equal(amountIn(state, small), storage.cellCapacity);
  assert.equal(bee.cargo, 5);
  assert.equal(state.delivered, delivered + 3);
  assert.equal(bee.store.cell, next);
  assert.ok(["walk", "unload"].includes(bee.store.stage));
  while (bee.phase === "store" && state.tick < 400) colony.advance(state, 1);
  assert.equal(bee.cargo, 0);
  assert.equal(amountIn(state, next), storage.cellCapacity - 5);
  assert.equal(state.delivered, delivered + 8);
  assert.deepEqual(stored(state).map((event) => event.text.match(/存入 (\d+)/)[1]), ["5", "3"], "newest first");
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});

test("two bees on the last room in one tick settle in array order; the full hive waits once and resumes", () => {
  const state = colonyOf(6, 2);
  const occupied = fullHive(state, [4]);
  const [first, second] = state.bees;
  unloading(first, occupied[0], 6);
  unloading(second, occupied[0], 6);
  const delivered = state.delivered;
  colony.advance(state, 1);
  assert.equal(first.cargo, 2);
  assert.equal(second.cargo, 6);
  assert.equal(state.delivered, delivered + 4);
  assert.equal(stored(state).length, 1, "a zero unload records nothing");
  assert.ok(state.bees.every((bee) => bee.phase === "store" && bee.store.stage === "wait"));
  assert.equal(state.events.filter((event) => event.text.includes("巢房已滿")).length, 1);
  const since = state.bees.map((bee) => bee.store.since);

  // The bubble shows once at the start of the wait and is gone long before the retries end.
  const drawn = (frame) => interior.present(state, state.hive3d.cells[first.pose.cell].layer, frame)
    .find((mark) => mark.id === first.id);
  assert.ok(drawn(0).noRoom > 0);
  for (let i = 0; i < 3 * motion.storeRetryTicks; i++) colony.advance(state, 1);
  assert.equal(drawn(0).noRoom, 0);
  assert.deepEqual(state.bees.map((bee) => bee.store.since), since, "retries keep the same wait");
  assert.equal(state.events.filter((event) => event.text.includes("巢房已滿")).length, 1);
  assert.equal(state.delivered, delivered + 4, "nothing is thrown away while waiting");
  assert.equal(saves.read(saves.write(state)).kind, "ready");
  // Waiting bees take no committed seat and are not redrawn as foragers.
  assert.ok(state.bees.every((bee) => bee.target === null));

  state.stores[occupied.at(-1)] = null;
  while (state.bees.some((bee) => bee.phase === "store") && state.tick < 1000) colony.advance(state, 1);
  assert.ok(state.bees.every((bee) => bee.phase !== "store" && bee.cargo === 0));
  assert.equal(state.delivered, delivered + 12);
  assert.equal(state.events.filter((event) => event.text.includes("巢房已滿")).length, 1);
});

test("a bee that dies before its unload ends loses the cargo; nothing reaches the cell", () => {
  const state = colonyOf(7, 2);
  const [cell] = fullHive(state, [20]);
  const [doomed] = state.bees;
  unloading(doomed, cell, 6);
  doomed.bornAt = state.tick + 1 - doomed.lifespanTicks;
  const delivered = state.delivered;
  colony.advance(state, 1);
  assert.ok(!state.bees.includes(doomed));
  assert.equal(state.delivered, delivered);
  assert.equal(amountIn(state, cell), storage.cellCapacity - 20);
  assert.equal(stored(state).length, 0);
});

test("a carrying bee is followed through the entrance, the walk, the unload and the wait", () => {
  const state = colonyOf(8, 4);
  state.stores = state.cells.map(() => null);
  state.delivered = 0;
  const bee = state.bees[0];
  Object.assign(bee, { phase: "inbound", target: 2, cargo: 6, elapsed: colony.phaseTicks("inbound", 2) - 1 });
  const seen = new Set();
  for (let i = 0; i < 200 && (bee.phase !== "rest" || !seen.size); i++) {
    colony.advance(state, 1);
    if (bee.phase !== "store") continue;
    for (const frame of [0, .5]) {
      const mark = interior.locate(state, bee.id, frame);
      const through = bee.store.stage === "enter" && (bee.elapsed + frame) / motion.portalTicks < .5;
      if (through) {
        assert.equal(mark, null, "first half of the entrance is on the surface side");
        assert.equal(info(state, bee).includes("地表巢口"), true);
      } else {
        assert.ok(mark && Number.isFinite(mark.x) && Number.isFinite(mark.y));
        assert.ok(state.hive3d.cells.some((cell) => cell.layer === mark.layer));
      }
    }
    seen.add(info(state, bee).match(/狀態 ([^·]+)/)[1].trim());
  }
  assert.equal(bee.phase, "rest");
  assert.ok([...seen].includes("通過入口"));
  assert.ok([...seen].some((text) => text.startsWith("前往儲蜜格")));
  assert.ok([...seen].some((text) => text.includes("卸花蜜")));
});

test("every tick every live bee and the queen stand on an existing layer with finite x/y, and saves stay ready", () => {
  for (const seed of [3, 11]) {
    const state = colony.initialState(seed);
    for (let tick = 0; tick < 24000; tick++) {
      colony.advance(state, 1);
      if (tick % 7) continue;
      const layers = new Set(state.hive3d.cells.map((cell) => cell.layer));
      for (const bee of state.bees) {
        if (!["rest", "fan", "haul", "unload", "receive", "leave", "store"].includes(bee.phase)) continue;
        const mark = interior.locate(state, bee.id, .5);
        if (!mark) {
          // Only the surface half of an entrance is allowed to have no hive mark.
          assert.ok(["leave", "store"].includes(bee.phase), seed + "@" + state.tick + " #" + bee.id + " " + bee.phase);
          continue;
        }
        assert.ok(layers.has(mark.layer) && Number.isFinite(mark.x) && Number.isFinite(mark.y));
      }
      const queens = [...layers].map((layer) => interior.queenMark(state, layer, .5)).filter(Boolean);
      assert.equal(queens.length, 1, seed + "@" + state.tick + " queen drawn on exactly one floor");
      assert.ok(Number.isFinite(queens[0].x) && Number.isFinite(queens[0].y));
      if (tick % 70 === 0) assert.equal(saves.read(saves.write(state)).kind, "ready", seed + "@" + state.tick);
    }
  }
});

test("live play, save/load in the middle and offline replay give the same colony", () => {
  const live = colony.initialState(20261209);
  colony.advance(live, 30000);
  const saved = saves.read(saves.write(live, 1000)).save;
  const reloaded = saves.read(saves.write(live, 1000)).save.state;
  for (let i = 0; i < 6000; i++) colony.advance(live, 1);
  colony.advance(reloaded, 6000);
  saves.catchUp(saved, 1000 + 6000 * colony.settings.stepMs);
  assert.deepEqual(reloaded, live);
  assert.deepEqual(saved.state, live);
  const phases = new Set(live.bees.map((bee) => bee.phase));
  assert.ok(phases.size > 2);
});

test("mid-trip states round-trip, and broken trip records are rejected", () => {
  const state = colony.initialState(7);
  const wanted = new Set(["leave", "store:enter", "store:walk", "store:unload"]);
  const got = new Set();
  while (got.size < wanted.size && state.tick < 60000) {
    colony.advance(state, 1);
    for (const bee of state.bees) {
      const key = bee.phase + (bee.store ? ":" + bee.store.stage : "");
      if (!wanted.has(key) || got.has(key)) continue;
      got.add(key);
      const read = saves.read(saves.write(state));
      assert.equal(read.kind, "ready", key);
      assert.deepEqual(read.save.state, state, key);
    }
  }
  assert.deepEqual(got, wanted);
  const breakers = [
    (bee) => { bee.phase = "store"; bee.store = { stage: "unload", cell: 999 }; bee.target = null; bee.cargo = 3; },
    (bee) => { bee.phase = "store"; bee.store = { stage: "wait", cell: null, since: 0 }; bee.target = null; bee.cargo = 0; },
    (bee) => { bee.phase = "leave"; bee.exit = { walk: { from: comb.workPose(0), steps: 1, legs: [] } }; bee.target = 0; },
    (bee) => { bee.store = { stage: "enter", cell: 0 }; },
  ];
  // The early colony has a single bee, so each breaker gets an extra resting worker to damage.
  const withSpare = () => {
    const copy = structuredClone(state);
    copy.bees.push(colony.newWorker(copy));
    return copy;
  };
  assert.equal(saves.read(saves.write(withSpare())).kind, "ready");
  for (const breaker of breakers) {
    const copy = withSpare();
    breaker(copy.bees.at(-1));
    assert.equal(saves.read(saves.write(copy)).kind, "invalid");
  }
});

test("a v12 save with a bee and the queen on the old vertical seam loads as v13 without settling anything", () => {
  const original = JSON.parse(v12Raw);
  assert.equal(original.saveVersion, 12);
  assert.ok(original.state.bees.some((bee) => bee.pose && bee.pose.z !== undefined));
  assert.ok(original.state.queen.crawl.legs.some((leg) => leg.kind === "vert"));
  const read = saves.read(v12Raw);
  assert.equal(read.kind, "ready");
  const state = read.save.state;
  assert.equal(state.delivered, original.state.delivered);
  assert.deepEqual(state.stores, original.state.stores);
  assert.deepEqual(state.bees.map((bee) => [bee.id, bee.phase, bee.cargo]),
    original.state.bees.map((bee) => [bee.id, bee.phase, bee.cargo]));
  assert.ok(state.bees.some((bee) => bee.phase === "inbound"), "v12 inbound stays legal");
  assert.ok(state.bees.every((bee) => !bee.pose || bee.pose.z === undefined));
  assert.ok(state.queen.crawl.legs.every((leg) => leg.kind !== "vert"));
  assert.equal(state.queen.cell, original.state.queen.cell, "the queen's cell changes only on arrival");
  assert.equal(JSON.parse(saves.write(state)).saveVersion, 14);
  const again = saves.read(saves.write(state)).save.state;
  for (let i = 0; i < 3000; i++) colony.advance(state, 1);
  colony.advance(again, 3000);
  assert.deepEqual(again, state);
});

test("main entrances never move as the hive grows; island entrances come and go; the 3D opening keeps its side", () => {
  for (const seed of [425, 7, 99]) {
    const hive = space.layoutForCount(1, seed);
    const mains = new Map();
    let removed = 0;
    let previousX = shell.entrance(hive.cells).x;
    for (let count = 1; count < colony.maxCells; count++) {
      const before = comb.entrances(hive.cells);
      space.appendCell(hive);
      const after = comb.entrances(hive.cells);
      hive.cells.forEach((cell, index) => {
        if (!mains.has(cell.layer)) mains.set(cell.layer, index);
      });
      for (const [layer, index] of mains) {
        assert.ok(after.set.has(index), "main entrance of layer " + layer);
        assert.ok(!after.temporary.includes(index));
      }
      removed += before.temporary.filter((index) => !after.set.has(index)).length;
      for (const index of after.list) assert.equal(after.of[index], index);
      const opening = shell.entrance(hive.cells);
      assert.ok(opening.x <= previousX && opening.outward[0] === -1);
      previousX = opening.x;
    }
    assert.ok(removed > 0, "some island entrance merged away on seed " + seed);
  }
});

test("routes come from the cells alone: same cells, same entrances and walks in any bee order", () => {
  const cells = space.layoutForCount(60, 7).cells;
  const copy = structuredClone(cells);
  assert.deepEqual(comb.entrances(copy), comb.entrances(cells));
  const layers = [...new Set(cells.map((cell) => cell.layer))];
  const low = cells.findIndex((cell) => cell.layer === layers[0]);
  const high = cells.findLastIndex((cell) => cell.layer === layers.at(-1));
  const walk = comb.plan(cells, comb.workPose(low), high);
  assert.deepEqual(comb.plan(copy, comb.workPose(low), high), walk);
  assert.ok(comb.routeOk(cells, walk));
  // Floors that are not next to each other connect directly: one portal from the lowest to the highest floor.
  const lowest = Math.min(...layers);
  const highest = Math.max(...layers);
  assert.ok(highest - lowest >= 2);
  const bottom = cells.findIndex((cell) => cell.layer === lowest);
  const top = cells.findIndex((cell) => cell.layer === highest);
  const direct = comb.plan(cells, comb.workPose(bottom), top).legs.filter((leg) => leg.kind === "portal");
  assert.equal(direct.length, 1);
  assert.equal(cells[direct[0].from].layer, lowest);
  assert.equal(cells[direct[0].to].layer, highest);

  const state = colonyOf(4, 6);
  state.bees.forEach((bee) => { bee.elapsed = colony.settings.restTicks - 1; });
  const flipped = structuredClone(state);
  flipped.bees.reverse();
  colony.advance(state, 1);
  colony.advance(flipped, 1);
  for (const bee of state.bees) {
    const twin = flipped.bees.find((other) => other.id === bee.id);
    if (bee.phase === "leave" && twin.phase === "leave") assert.deepEqual(twin.exit, bee.exit);
  }
});

test("rain: a bee still walking to the entrance rests where it is; one already inside finishes and rests there", () => {
  const weather = require("../src/weather");
  const state = colonyOf(9, 2);
  state.tick = weather.rainAt - 1;
  const cells = state.hive3d.cells;
  const [walking, through] = state.bees;
  for (const bee of state.bees) {
    bee.target = 0;
    bee.phase = "leave";
    bee.pose = comb.workPose(5);
    const goal = comb.entrancePose(cells, 5);
    bee.exit = { walk: comb.plan(cells, bee.pose, goal.cell, goal.k) };
  }
  walking.elapsed = 0;
  through.elapsed = through.exit.walk.steps + 2;
  through.pose = comb.poseAlong(cells, through.exit.walk, through.exit.walk.steps);
  const where = comb.clonePose(walking.pose);
  colony.advance(state, 1);
  assert.equal(walking.phase, "rest");
  assert.deepEqual(walking.pose, where);
  assert.equal(through.phase, "leave");
  colony.advance(state, motion.portalTicks);
  assert.equal(through.phase, "rest");
  assert.deepEqual(through.pose, comb.entrancePose(cells, 5));
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});

test("a bee waiting with nectar takes no seat: water trips still go out and the 48-tick draw skips it", () => {
  const state = colonyOf(12, 6);
  fullHive(state);
  colony.seedHeldWater(state, 0);
  const [waiter, ...crew] = state.bees;
  Object.assign(waiter, { phase: "store", target: null, cargo: 6, elapsed: 0, pose: comb.workPose(0) });
  waiter.store = { stage: "wait", cell: null, since: state.tick };
  crew.forEach((bee) => { bee.elapsed = colony.settings.restTicks - 1; });
  let water = 0;
  for (let i = 0; i < 100; i++) {
    colony.advance(state, 1);
    assert.equal(waiter.phase, "store");
    assert.equal(waiter.target, null);
    assert.equal(waiter.cargo, 6);
    water = Math.max(water, state.bees.filter((bee) => colony.isWaterTarget(bee.target)).length);
  }
  assert.ok(water > 0);
  assert.equal(saves.read(saves.write(state)).kind, "ready");
});

// Save at this moment, keep going live and from the reloaded copy: both must end identical.
function replays(state, ticks = 300) {
  const read = saves.read(saves.write(state));
  assert.equal(read.kind, "ready");
  const live = structuredClone(state);
  colony.advance(live, ticks);
  colony.advance(read.save.state, ticks);
  assert.deepEqual(read.save.state, live);
}

test("save/load and keep going from each stage: leaving, in the entrance, walking, unloading, after a partial unload, waiting", () => {
  const state = colony.initialState(7);
  const wanted = new Set(["leave:walk", "leave:portal", "store:enter", "store:walk", "store:unload"]);
  const got = new Set();
  while (got.size < wanted.size && state.tick < 60000) {
    colony.advance(state, 1);
    for (const bee of state.bees) {
      const key = bee.phase === "leave" ? "leave:" + (bee.elapsed < bee.exit.walk.steps ? "walk" : "portal")
        : bee.phase + (bee.store ? ":" + bee.store.stage : "");
      if (!wanted.has(key) || got.has(key)) continue;
      got.add(key);
      replays(state);
    }
  }
  assert.deepEqual(got, wanted);

  const partial = colonyOf(5, 1);
  const [small] = fullHive(partial, [3, 10]);
  unloading(partial.bees[0], small, 8);
  colony.advance(partial, 1);
  assert.equal(partial.bees[0].cargo, 5);
  replays(partial);

  const waiting = colonyOf(6, 2);
  fullHive(waiting);
  unloading(waiting.bees[0], 0, 6);
  waiting.bees[0].store.stage = "wait";
  waiting.bees[0].store = { stage: "wait", cell: null, since: waiting.tick };
  waiting.bees[0].elapsed = 0;
  colony.advance(waiting, 1);
  const before = structuredClone(waiting);
  interior.present(waiting, 0, .5);
  interior.locate(waiting, waiting.bees[0].id, .5);
  assert.deepEqual(waiting, before, "drawing never changes the colony");
  replays(waiting);
});

test("growth that joins an island: bees on the way and inside its temporary entrance, and the queen, still arrive", () => {
  const state = colonyOf(7, 3, 1);
  // Grow until the next cell would merge an island into its layer, keeping that island's temporary entrance.
  let gone = null;
  while (gone === null && state.cells.length < colony.maxCells - 1) {
    const probe = structuredClone(state.hive3d);
    space.appendCell(probe);
    const before = comb.entrances(state.hive3d.cells);
    const after = comb.entrances(probe.cells);
    gone = before.temporary.find((index) => !after.set.has(index)) ?? null;
    if (gone !== null) break;
    state.cells.push({ ...colony.hiveSite(state.cells.length) });
    space.appendCell(state.hive3d);
    state.stores.push(null);
  }
  assert.notEqual(gone, null, "found an island that the next cell joins");
  const cells = state.hive3d.cells;
  const main = comb.entrances(cells).of[cells.findIndex((cell) => cell.layer === cells[gone].layer)];
  state.stores = state.cells.map(() => null);
  state.delivered = storage.deposit(state, colony.expansionCost(state) + 40, true);
  assert.ok(state.delivered >= colony.expansionCost(state));
  if (state.stores[gone]) state.stores[gone] = null;
  state.queen.cell = main;
  const [walker, crossing, carrier] = state.bees;
  // Walking out of the island to its temporary entrance.
  Object.assign(walker, { phase: "leave", target: 0, cargo: 0, elapsed: 0, pose: comb.workPose(gone) });
  delete walker.rest;
  const exit = comb.entrancePose(cells, gone);
  walker.exit = { walk: comb.plan(cells, walker.pose, exit.cell, exit.k) };
  // Already inside the temporary entrance.
  Object.assign(crossing, { phase: "leave", target: 1, cargo: 0, pose: comb.clonePose(exit) });
  delete crossing.rest;
  crossing.exit = { walk: { from: comb.clonePose(exit), steps: 0, legs: [] } };
  crossing.elapsed = 3;
  // Carrying nectar from the main part to a cell in the island: the route uses the temporary entrance.
  Object.assign(carrier, { phase: "store", target: null, cargo: 4, elapsed: 0, pose: comb.workPose(main) });
  delete carrier.rest;
  carrier.store = { stage: "walk", cell: gone, walk: comb.plan(cells, carrier.pose, gone) };
  assert.ok(carrier.store.walk.legs.some((leg) => leg.kind === "portal"));
  // The queen heads into the island too.
  const crawl = comb.plan(cells, comb.workPose(main), gone);
  state.queen.crawl = { to: gone, elapsed: 0, from: crawl.from, steps: crawl.steps, legs: crawl.legs };
  state.queen.layAt = state.tick + 100000;
  state.buildAt = state.tick + 1;
  assert.equal(saves.read(saves.write(state)).kind, "ready");

  const cellsBefore = state.cells.length;
  colony.advance(state, 1);
  assert.equal(state.cells.length, cellsBefore + 1);
  assert.ok(!comb.entrances(state.hive3d.cells).set.has(gone), "the temporary entrance is gone");
  for (const bee of state.bees) {
    const walk = bee.exit?.walk ?? bee.store?.walk;
    if (walk) assert.ok(comb.routeOk(state.hive3d.cells, walk), "#" + bee.id + " route replanned");
  }
  if (state.queen.crawl) assert.ok(comb.routeOk(state.hive3d.cells, state.queen.crawl));
  assert.equal(saves.read(saves.write(state)).kind, "ready");
  const flown = new Set();
  let unloaded = false;
  let queenArrived = false;
  for (let i = 0; i < 400; i++) {
    colony.advance(state, 1);
    for (const bee of [walker, crossing]) if (bee.phase === "outbound") flown.add(bee.id);
    if (carrier.cargo === 0) unloaded = true;
    if (state.queen.cell === gone) queenArrived = true;
    assert.equal(saves.read(saves.write(state)).kind, "ready");
  }
  assert.deepEqual(flown, new Set([walker.id, crossing.id]), "both leaving bees got out and flew");
  assert.ok(unloaded, "the carrier unloaded");
  assert.ok(queenArrived, "the queen reached the cell in the old island");
});
