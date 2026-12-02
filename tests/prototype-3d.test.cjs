const { test } = require("node:test");
const assert = require("node:assert/strict");
const { create, key, center, adjacent } = require("../src/hive-space.js");

function growTo(size, seed) {
  const hive = create(seed);
  while (hive.cells.length < size) hive.grow();
  return hive.cells;
}

test("3D growth keeps unique cells and connects each addition by a face", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const cells = growTo(50, seed);
    const seen = new Set();
    for (const cell of cells) {
      if (seen.size > 0) assert.ok(adjacent(cell).some((neighbor) => seen.has(key(neighbor))));
      assert.ok(!seen.has(key(cell)));
      seen.add(key(cell));
    }
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(new Set(cells.map((cell) => center(cell)[axis])).size > 1);
    }
  }
});

test("growth varies by seed, is reproducible, and has no 19- or 50-cell data limit", () => {
  const first = growTo(128, 1).map(key);
  assert.equal(first.length, 128);
  assert.deepEqual(first, growTo(128, 1).map(key));
  assert.notDeepEqual(first, growTo(128, 92010).map(key));
});
