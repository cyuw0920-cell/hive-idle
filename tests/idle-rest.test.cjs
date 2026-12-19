// GAME-034: idle bees (閒置待命, not sleep), selection details and the render-only crowd shift.
"use strict";

const test = require("node:test");
const { withoutV15 } = require("./helpers/v15.cjs"); // GAME-039-0: save v15 fields
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const colony = require("../src/colony.js");
const comb = require("../src/comb-walk.js");
const saves = require("../src/save.js");
const { withoutStamina } = require("./helpers/worker-life.cjs");
const storage = require("../src/hive-storage.js");
const nursery = require("../src/nursery.js");
const interior = require("../src/hive-interior.js");
const hud = require("../src/hud-summary.js");
const cameras = require("../src/world-camera.js");

const fixture = (name) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const clone = (value) => JSON.parse(JSON.stringify(value));
const populated = () => saves.read(fixture("game-012-stock-save-v5.json")).save.state;
const layers = (state) => [...new Set(state.hive3d.cells.map((cell) => cell.layer))];
const settled = (state, bee) => bee.phase === "rest" && bee.rest && bee.rest.woke === undefined
  && state.tick - bee.rest.at >= bee.rest.walk.steps;
// Everything the simulation decides, without the idle bookkeeping itself.
const formal = (state) => {
  const copy = clone(state);
  for (const bee of copy.bees) delete bee.rest;
  return copy;
};

test("an idle bee walks once to its own spot and then stays still", () => {
  const state = populated();
  colony.advance(state, 300);
  const resting = state.bees.filter((bee) => settled(state, bee));
  assert.ok(resting.length > 20, "idle bees in a mature colony: " + resting.length);
  const keys = resting.map((bee) => bee.rest.cell !== undefined ? "c" + bee.rest.cell
    : bee.rest.spot.s > 0 ? comb.edgeKey(state.hive3d.cells, bee.rest.spot.cell, bee.rest.spot.k) : null).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length, "two idle bees share a spot");
  const before = new Map(resting.map((bee) => [bee.id, JSON.stringify(bee.pose)]));
  colony.advance(state, 7);
  for (const bee of state.bees) {
    if (!before.has(bee.id) || bee.phase !== "rest" || bee.rest.woke !== undefined) continue;
    assert.equal(JSON.stringify(bee.pose), before.get(bee.id), "idle bee " + bee.id + " moved (no more ring walk)");
  }
  for (const bee of state.bees) {
    if (!settled(state, bee) || bee.rest.cell === undefined) continue;
    assert.equal(bee.rest.spot.cell, bee.rest.cell);
    assert.equal(state.stores[bee.rest.cell], null, "a borrowed cell is empty");
  }
});

// A mature colony with one storage slot free, and the empty cell the next deposit would open.
function oneSlotFree() {
  const state = populated();
  colony.advance(state, 300);
  const stored = state.stores.findIndex((room) => room && !storage.processable(room));
  state.stores[stored] = null;
  const trial = clone(state);
  storage.deposit(trial, 3, true);
  const next = trial.stores.findIndex((room, index) => room && !state.stores[index]);
  assert.ok(next >= 0, "a deposit opens a new room");
  return { state, next };
}

// Seat one settled idle bee inside a cell, the way settleRest leaves it.
function borrow(state, cell) {
  const bee = state.bees.find((item) => settled(state, item) && item.rest.cell === undefined);
  const pose = comb.workPose(cell);
  bee.pose = pose;
  bee.rest = { at: state.tick - 50, walk: { from: comb.clonePose(pose), steps: 0, legs: [] }, spot: comb.clonePose(pose), cell };
  assert.ok(colony.validRest(bee.rest, state.cells.length, state.tick));
  return bee;
}

test("a borrowed cell changes no formal rule: free cells, deposits, capacity and laying stay the same", () => {
  const { state, next } = oneSlotFree();
  const guest = borrow(state, next);
  // Same colony, same pose for the guest; only the borrowed-cell record is missing.
  const without = clone(state);
  delete without.bees.find((bee) => bee.id === guest.id).rest;
  assert.deepEqual(colony.restingIn(state, next), [guest.id]);
  for (let index = 0; index < state.cells.length; index++) {
    assert.equal(nursery.cellFree(state, index), nursery.cellFree(without, index), "cellFree " + index);
  }
  assert.deepEqual(storage.summary(state), storage.summary(without));
  assert.equal(storage.usableSlots(state), storage.usableSlots(without));
  assert.equal(nursery.capacity(state), nursery.capacity(without));
  // A deposit opens the borrowed room exactly as it would an unborrowed one.
  const a = clone(state);
  const b = clone(without);
  assert.equal(storage.deposit(a, 5, true), storage.deposit(b, 5, true));
  assert.deepEqual(a.stores, b.stores);
  assert.ok(a.stores[next], "the deposit used the borrowed cell");
  // The queen lays in a borrowed cell on the same tick as in an unborrowed one.
  const layA = clone(state);
  const layB = clone(without);
  for (const target of [layA, layB]) {
    Object.assign(target.queen, { cell: next, layAt: 0, stayUntil: 0, moveAt: target.tick + 1000, wait: null, credit: true });
    delete target.queen.crawl;
    nursery.step(target, colony.newWorker, () => {}, storage);
  }
  assert.deepEqual(layA.brood, layB.brood);
  assert.deepEqual(layA.queen, layB.queen);
  assert.ok(layA.brood.some((young) => young.cell === next), "laid in the borrowed cell");
  // A whole tick of the colony reaches the same formal state with or without the guest.
  const stepA = clone(state);
  const stepB = clone(without);
  stepB.bees.find((bee) => bee.id === guest.id).rest = clone(guest.rest);
  delete stepB.bees.find((bee) => bee.id === guest.id).rest.cell;
  colony.advance(stepA, 1);
  colony.advance(stepB, 1);
  assert.deepEqual(formal(stepA), formal(stepB));
});

test("a formal use takes the cell on its own tick and the idle bee is woken to clear out", () => {
  const { state, next } = oneSlotFree();
  const guest = borrow(state, next);
  storage.deposit(state, 3, true);
  assert.ok(state.stores[next], "the store landed in the borrowed cell at once");
  assert.equal(hud.cellInfo(state, next, 100).title.includes("休息中"), false);
  const tick = state.tick + 1;
  colony.advance(state, 1);
  const woken = state.bees.find((bee) => bee.id === guest.id);
  assert.ok(woken, "the guest is still alive");
  if (woken.phase !== "rest") return;
  assert.deepEqual(woken.rest, { woke: next, at: tick });
  assert.deepEqual(woken.pose, comb.workPose(next), "waking moves nothing in the simulation");
  colony.advance(state, comb.motion.wakeTicks - 1);
  assert.deepEqual(state.bees.find((bee) => bee.id === guest.id).rest?.woke, next, "the bee clears out for wakeTicks");
  colony.advance(state, 1);
  const moved = state.bees.find((bee) => bee.id === guest.id);
  if (moved.phase === "rest") {
    assert.equal(moved.rest.woke, undefined);
    assert.notEqual(moved.rest.cell, next);
  }
});

test("every idle pose stays valid and every tick saves, also on the tick a walk starts", () => {
  const state = populated();
  let walks = 0;
  for (let tick = 0; tick < 1500; tick++) {
    colony.advance(state, 1);
    let started = false;
    for (const bee of state.bees) {
      if (bee.phase !== "rest") continue;
      assert.ok(comb.validPose(bee.pose, state.cells.length), "bee " + bee.id + " at tick " + state.tick);
      assert.ok(colony.validRest(bee.rest, state.cells.length, state.tick));
      if (bee.rest.at === state.tick && bee.rest.walk?.steps) started = true;
    }
    if (started) walks++;
    if (started || tick % 50 === 0) assert.equal(saves.read(saves.write(state, 0)).kind, "ready", "tick " + state.tick);
  }
  assert.ok(walks > 50, "ticks where an idle walk started: " + walks);
});

test("the cell info names an idle bee inside the cell, from the simulation state", () => {
  const state = populated();
  colony.advance(state, 300);
  const guest = state.bees.find((bee) => settled(state, bee) && bee.rest.cell !== undefined);
  const info = hud.cellInfo(state, guest.rest.cell, colony.settings.stepMs);
  assert.equal(info.title, "#" + String(guest.id).padStart(3, "0") + " 休息中");
  assert.match(info.details, /^容量 0／36/);
  assert.notEqual(info.title, "空格");
});

test("idle choices replay the same in the foreground, across save and load, and offline", () => {
  const start = populated();
  const straight = clone(start);
  colony.advance(straight, 900);
  let hopped = clone(start);
  for (let done = 0; done < 900; done += 37) {
    colony.advance(hopped, Math.min(37, 900 - done));
    const read = saves.read(saves.write(hopped, 0));
    assert.equal(read.kind, "ready");
    hopped = read.save.state;
  }
  assert.deepEqual(hopped, straight);
  const save = saves.read(saves.write(start, 1_000_000)).save;
  saves.catchUp(save, 1_000_000 + 900 * colony.settings.stepMs);
  assert.deepEqual(save.state, straight);
});

test("drawing never changes the simulation, and the crowd shift does not depend on the bee order", () => {
  const plain = populated();
  const drawn = clone(plain);
  for (let tick = 0; tick < 240; tick++) {
    colony.advance(plain, 1);
    colony.advance(drawn, 1);
    for (const layer of layers(drawn)) {
      interior.present(drawn, layer, (tick % 10) / 10);
      interior.present(drawn, layer, .5, 4, new Set([drawn.bees[tick % drawn.bees.length].id]));
    }
    interior.locate(drawn, "queen", .3);
  }
  assert.deepEqual(drawn, plain);
  const shuffled = clone(plain);
  shuffled.bees.reverse();
  for (const layer of layers(plain)) {
    const key = (marks) => marks.map((m) => [m.queen ? "q" : m.id, m.x.toFixed(6), m.y.toFixed(6)].join()).sort();
    assert.deepEqual(key(interior.present(shuffled, layer, .4, 999)), key(interior.present(plain, layer, .4, 999)));
  }
});

test("the drawing cap never hides the selected or tracked bee", () => {
  const state = populated();
  for (let i = 0; i < 120; i++) state.bees.push(colony.newWorker(state));
  colony.advance(state, 300);
  for (const layer of layers(state)) {
    const all = interior.actors(state, layer, 0, 999);
    if (all.length <= interior.renderCap) continue;
    const hidden = all.slice(interior.renderCap).at(-1);
    assert.equal(interior.actors(state, layer).some((mark) => mark.id === hidden.id), false);
    const kept = interior.actors(state, layer, 0, interior.renderCap, new Set([hidden.id]));
    assert.equal(kept.length, interior.renderCap);
    assert.ok(kept.some((mark) => mark.id === hidden.id));
    const located = interior.locate(state, hidden.id, .5);
    assert.ok(located && Number.isFinite(located.x) && Number.isFinite(located.y));
    return;
  }
  assert.fail("no floor over the drawing cap");
});

test("a v11 save loads unchanged and the first step gives each idle bee a spot", () => {
  const raw = fixture("game-033-save-v11.json");
  const old = JSON.parse(raw);
  const read = saves.read(raw);
  assert.equal(read.kind, "ready");
  assert.equal(read.sourceVersion, 11);
  assert.equal(read.save.saveVersion, 15);
  // GAME-036: v14 adds only a full stamina to every bee.
  assert.ok(read.save.state.bees.every((bee) => bee.stamina === colony.stamina.max));
  assert.deepEqual(withoutV15(withoutStamina(read.save.state)), old.state, "loading changes nothing");
  const state = read.save.state;
  assert.ok(state.bees.some((bee) => bee.phase === "haul" && bee.haul.stage === "toTarget" && bee.cargo > 0));
  colony.advance(state, 1);
  for (const bee of state.bees) {
    if (bee.phase === "rest") assert.ok(colony.validRest(bee.rest, state.cells.length, state.tick), "bee " + bee.id);
    else assert.equal(bee.rest, undefined);
  }
  const back = saves.read(saves.write(state, 0));
  assert.equal(back.kind, "ready");
  assert.deepEqual(back.save.state, state);
  // A v11 file never had idle spots; one that claims one is not trusted.
  const forged = clone(old);
  const idle = forged.state.bees.find((bee) => bee.phase === "rest");
  idle.rest = { at: forged.state.tick, woke: 0 };
  assert.equal(saves.read(JSON.stringify(forged)).kind, "invalid");
});

test("an impossible idle record keeps a save out of the simulation", () => {
  const state = populated();
  colony.advance(state, 120);
  const idle = state.bees.find((bee) => bee.phase === "rest" && bee.rest);
  const busy = state.bees.find((bee) => bee.phase !== "rest");
  const broken = (change) => {
    const copy = clone(state);
    change(copy);
    return saves.read(saves.write(copy, 0)).kind;
  };
  assert.equal(broken(() => {}), "ready");
  assert.equal(broken((copy) => { copy.bees.find((bee) => bee.id === idle.id).rest.at = copy.tick + 1; }), "invalid");
  assert.equal(broken((copy) => { copy.bees.find((bee) => bee.id === idle.id).rest = { woke: copy.cells.length, at: copy.tick }; }), "invalid");
  assert.equal(broken((copy) => { copy.bees.find((bee) => bee.id === idle.id).rest.extra = 1; }), "invalid");
  if (busy) assert.equal(broken((copy) => { copy.bees.find((bee) => bee.id === busy.id).rest = { woke: 0, at: copy.tick }; }), "invalid");
});

test("selection details describe a worker, the queen, and report a bee that is gone", () => {
  const state = populated();
  colony.advance(state, 300);
  const bee = state.bees.find((item) => settled(state, item));
  const info = hud.selectionInfo(state, { kind: "bee", id: bee.id }, 100);
  assert.equal(info.title, "#" + String(bee.id).padStart(3, "0") + " 工蜂");
  assert.match(info.details, /^年齡 \d+ (天|時) · 狀態 .+ · 攜帶 .+ · 位置 第 \d+ 層$/);
  assert.doesNotMatch(info.details, /壽命|剩餘/);
  const queen = hud.selectionInfo(state, { kind: "queen" }, 100);
  assert.equal(queen.title, "女王");
  assert.doesNotMatch(queen.details, /#|年齡|壽命/);
  assert.equal(hud.selectionInfo(state, { kind: "bee", id: state.nextWorkerId }, 100), null);
  const cell = hud.selectionInfo(state, { kind: "cell", index: 0 }, 100);
  assert.deepEqual(cell, hud.cellInfo(state, 0, 100));
  // Out on the surface the same worker ID is still the same bee.
  const flier = state.bees.find((item) => ["outbound", "gather", "inbound"].includes(item.phase));
  if (flier) assert.match(hud.selectionInfo(state, { kind: "bee", id: flier.id }, 100).details, /位置 地表（外勤）$/);
});

test("worker IDs only grow and are never reused", () => {
  const state = populated();
  const seen = new Set(state.bees.map((bee) => bee.id));
  const start = state.nextWorkerId;
  for (let i = 0; i < 30; i++) {
    const bee = colony.newWorker(state);
    assert.ok(!seen.has(bee.id));
    seen.add(bee.id);
  }
  assert.equal(state.nextWorkerId, start + 30);
});

test("the tracking camera eases toward a moving point, snaps near after a big jump, and ignores invalid points", () => {
  const camera = cameras.create(900, 500);
  camera.reset();
  let time = 0;
  for (let i = 0; i < 150; i++) camera.chase(600, 300, (time += 16));
  const center = () => {
    const now = camera.transform(time);
    return { x: (450 - now.x) / now.zoom, y: (250 - now.y) / now.zoom };
  };
  assert.ok(Math.hypot(center().x - 600, center().y - 300) < 2, "converged");
  camera.chase(0, 0, (time += 16));
  assert.ok(Math.hypot(center().x, center().y) < 200, "a far jump lands near the target at once");
  const before = center();
  assert.equal(camera.chase(Number.NaN, 10, (time += 16)), false);
  assert.equal(camera.chase(10, Infinity, (time += 16)), false);
  assert.deepEqual(center(), before);
  assert.ok(Object.values(camera.transform(time)).every(Number.isFinite));
});
