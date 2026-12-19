"use strict";
// TECH-013: CombWalk.plan caches routes by cell/k/s/z/to and goal only. It used to hand every later bee the cached
// walk object itself, whose `from` carried the fromCell/fromK of the bee that planned it first, so the state depended
// on which bee filled the cache first and on a reload emptying it. Now plan() is a pure function of its arguments:
// every call gets its own walk, whose `from` is the caller's pose (or the goal pose for a walk that never leaves the
// goal, as before), and the route search runs exactly as often as before.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const comb = require("../src/comb-walk.js");
const { loadFixture } = require("../tools/sim/lib.js");

// mulberry32: a fixed sequence of poses and goals.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Poses of every shape plan() takes: on a vertex (s = 0), along an edge (s > 0) and inside an entrance between two
// floors (z, to), each with or without an arrival heading (fromCell, fromK).
function poses(cells, count, seed) {
  const next = random(seed);
  const pick = (n) => Math.floor(next() * n);
  const gates = comb.entrances(cells).list;
  assert.ok(gates.length >= 2, "the fixture has more than one floor entrance");
  const { ticksPerEdge, portalTicks, entranceK } = comb.motion;
  const list = [];
  for (let i = 0; i < count; i++) {
    let pose;
    const shape = i % 3;
    if (shape === 0) pose = { cell: pick(cells.length), k: pick(6), s: 0 };
    else if (shape === 1) pose = { cell: pick(cells.length), k: pick(6), s: 1 + pick(ticksPerEdge - 1) };
    else {
      const from = gates[pick(gates.length)];
      const to = gates.filter((gate) => gate !== from)[pick(gates.length - 1)];
      pose = { cell: from, k: entranceK, s: 0, z: 1 + pick(portalTicks - 1), to };
    }
    if (i % 4 !== 3) {
      pose.fromCell = pick(cells.length);
      pose.fromK = pick(6);
    }
    list.push({ pose, goal: pick(cells.length), goalK: i % 5 === 0 ? pick(6) : 0 });
  }
  return list;
}

// The same pose with someone else's arrival heading: the same cache key, a different `from`.
const otherBee = (pose) => ({ ...pose, fromCell: ((pose.fromCell ?? 0) + 1) % 7, fromK: ((pose.fromK ?? 0) + 3) % 6 });

for (const id of ["F1", "F2"]) {
  test("TECH-013: " + id + " plan() on an empty cache equals plan() on a cache filled by other bees", () => {
    const cells = loadFixture(id).hive3d.cells;
    const cases = poses(cells, 240, id === "F1" ? 13 : 31);
    const shared = [...cells]; // one array: one cache for every call below
    let hits = 0;
    for (const { pose, goal, goalK } of cases) {
      // another bee with the same cache key plans first, so the call below is a cache hit
      comb.plan(shared, otherBee(pose), goal, goalK);
      const polluted = comb.plan(shared, pose, goal, goalK);
      const fresh = comb.plan([...cells], pose, goal, goalK); // a new array: an empty cache
      assert.deepEqual(polluted, fresh, JSON.stringify({ pose, goal, goalK }));
      if (polluted.steps > 0) {
        hits++;
        assert.deepEqual(polluted.from, comb.clonePose(pose), "a walk starts at the caller's own pose");
      }
    }
    assert.ok(hits > 150, "most cases are real walks (" + hits + ")");
  });
}

test("TECH-013: two bees that differ only in fromCell/fromK each get their own start heading", () => {
  const cells = loadFixture("F1").hive3d.cells;
  const shared = [...cells];
  const a = { cell: 3, k: 2, s: 0, fromCell: 4, fromK: 1 };
  const b = { cell: 3, k: 2, s: 0, fromCell: 9, fromK: 5 };
  const c = { cell: 3, k: 2, s: 0 };
  const walkA = comb.plan(shared, a, 40);
  const walkB = comb.plan(shared, b, 40);
  const walkC = comb.plan(shared, c, 40);
  assert.deepEqual(walkA.from, a);
  assert.deepEqual(walkB.from, b);
  assert.deepEqual(walkC.from, c);
  assert.ok(!("fromCell" in walkC.from) && !("fromK" in walkC.from));
  assert.equal(walkA.legs, walkB.legs, "the route itself is still shared");
  assert.equal(walkA.steps, walkB.steps);
  assert.notEqual(walkA.from, walkB.from);
  // and the same for a bee inside an entrance and a bee along an edge
  const gates = comb.entrances(cells).list;
  const z = { cell: gates[0], k: comb.motion.entranceK, s: 0, z: 3, to: gates[1] };
  assert.deepEqual(comb.plan(shared, { ...z, fromCell: 1, fromK: 1 }, 20).from, { ...z, fromCell: 1, fromK: 1 });
  assert.deepEqual(comb.plan(shared, { ...z, fromCell: 2, fromK: 4 }, 20).from, { ...z, fromCell: 2, fromK: 4 });
  const s = { cell: 5, k: 1, s: 3 };
  assert.deepEqual(comb.plan(shared, { ...s, fromCell: 6, fromK: 0 }, 30).from, { ...s, fromCell: 6, fromK: 0 });
  assert.deepEqual(comb.plan(shared, { ...s, fromCell: 7, fromK: 2 }, 30).from, { ...s, fromCell: 7, fromK: 2 });
});

test("TECH-013: a walk that never leaves the goal starts at the goal pose, as before, also from the cache", () => {
  const cells = loadFixture("F1").hive3d.cells;
  const shared = [...cells];
  // already at the goal vertex
  for (const pose of [{ cell: 3, k: 2, s: 0, fromCell: 4, fromK: 1 }, { cell: 3, k: 2, s: 0, fromCell: 8, fromK: 3 }]) {
    assert.deepEqual(comb.plan(shared, pose, 3, 2), { from: { cell: 3, k: 2, s: 0 }, steps: 0, legs: [] });
  }
  // the goal cell does not exist
  for (const pose of [{ cell: 3, k: 2, s: 0, fromCell: 4, fromK: 1 }, { cell: 5, k: 0, s: 4 }]) {
    assert.deepEqual(comb.plan(shared, pose, cells.length + 5), { from: { cell: cells.length + 5, k: 0, s: 0 }, steps: 0, legs: [] });
  }
  // "unreachable" cannot be built from a real comb (every floor's entrance links to every other one); the branch
  // stores emptyWalk(goal) with fromCaller = false like the two cases above (see the TECH-013 report).
});

test("TECH-013: changing a walk you were given never changes what other callers get", () => {
  const cells = loadFixture("F2").hive3d.cells;
  const shared = [...cells];
  const pose = { cell: 2, k: 4, s: 0, fromCell: 1, fromK: 2 };
  const first = comb.plan(shared, pose, 25);
  const expected = structuredClone(first);
  first.from.cell = -1;
  first.from.fromCell = 999;
  first.steps = -5;
  first.from = { cell: -2, k: 0, s: 0 };
  assert.deepEqual(comb.plan(shared, pose, 25), expected);
  assert.deepEqual(comb.plan(shared, { ...pose, fromCell: 3, fromK: 0 }, 25).from, { ...pose, fromCell: 3, fromK: 0 });
  const empty = comb.plan(shared, { cell: 25, k: 0, s: 0, fromCell: 1, fromK: 1 }, 25);
  empty.from.cell = -1;
  empty.from.fromCell = 7;
  assert.deepEqual(comb.plan(shared, { cell: 25, k: 0, s: 0 }, 25), { from: { cell: 25, k: 0, s: 0 }, steps: 0, legs: [] });
});

// Counted in a child process on an in-memory copy of comb-walk.js with counters, so every other test uses the file
// as it is. The expected numbers were measured on c016998 (before the change) the same way.
test("TECH-013: the route search runs exactly as often as before (F1, F2 × 48,000 ticks)", () => {
  const root = path.join(__dirname, "..");
  const script = `
    const fs = require("fs"), Module = require("module"), path = require("path");
    const file = path.join(${JSON.stringify(root)}, "src", "comb-walk.js");
    let source = fs.readFileSync(file, "utf8");
    const counts = globalThis.__tech013 = { plan: 0, dijkstra: 0, stored: 0 };
    const patch = (from, to) => { if (source.split(from).length !== 2) throw new Error("patch: " + from); source = source.replace(from, to); };
    patch("function dijkstra(graph, startId, goalId) {", "function dijkstra(graph, startId, goalId) { globalThis.__tech013.dijkstra++;");
    patch("const cached = memory.plans.get(key);", "globalThis.__tech013.plan++; const cached = memory.plans.get(key);");
    patch("memory.plans.set(key,", "globalThis.__tech013.stored++; memory.plans.set(key,");
    const copy = new Module(file, module);
    copy.filename = file;
    copy.paths = Module._nodeModulePaths(path.dirname(file));
    copy._compile(source, file);
    copy.loaded = true;
    require.cache[file] = copy;
    const colony = require(path.join(${JSON.stringify(root)}, "src", "colony.js"));
    const { start } = require(path.join(${JSON.stringify(root)}, "tools", "sim", "lib.js"));
    const out = {};
    for (const id of ["F1", "F2"]) {
      const state = start(id);
      Object.assign(counts, { plan: 0, dijkstra: 0, stored: 0 });
      colony.advance(state, 48000);
      out[id] = { ...counts };
    }
    process.stdout.write(JSON.stringify(out));`;
  const counts = JSON.parse(execFileSync(process.execPath, ["-e", script], { encoding: "utf8" }));
  assert.deepEqual(counts, {
    F1: { plan: 14357, dijkstra: 3044, stored: 2723 },
    F2: { plan: 14610, dijkstra: 3290, stored: 2505 },
  });
  assert.ok(fs.existsSync(path.join(root, "src", "comb-walk.js")));
});
