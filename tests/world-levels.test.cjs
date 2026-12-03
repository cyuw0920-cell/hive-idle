const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const levels = require("../src/world-levels.js");
const space = require("../src/hive-space.js");
const saves = require("../src/save.js");
const colony = require("../src/colony.js");

test("world height maps signed hive layers from the lowest floor and can also describe a future negative level", () => {
  const cells = Object.freeze([
    Object.freeze({ q: 2, r: 1, layer: -4 }),
    Object.freeze({ q: 3, r: 1, layer: -3 }),
    Object.freeze({ q: 4, r: 1, layer: -4 }),
    Object.freeze({ q: 0, r: 0, layer: 8 }),
  ]);
  const future = { id: "future", level: -1, kind: "future", name: "未來的地下層" };
  const entries = levels.list(cells, [future]);
  assert.deepEqual(entries.map(({ level, kind, sourceLayer }) => [level, kind, sourceLayer]), [
    [-1, "future", undefined], [0, "surface", undefined], [1, "hive", -4], [2, "hive", -3], [13, "hive", 8],
  ]);
  assert.deepEqual(entries[2].cells, [cells[0], cells[2]]);
  assert.equal(entries[4].cells[0], cells[3]);
  assert.deepEqual(levels.list([]), [levels.surface]);
  assert.equal(levels.move(entries, entries[0].id, -1).id, entries[0].id);
  assert.equal(levels.move(entries, "surface", 1).id, entries[entries.findIndex((entry) => entry.id === "surface") + 1].id);
  assert.equal(levels.move(entries, "surface", -1).id, entries[0].id);
  const top = entries.at(-1);
  assert.equal(levels.move(entries, top.id, 1).id, top.id);
  assert.equal(levels.move(entries, top.id, -1).id, entries.at(-2).id);
  assert.equal(levels.move(entries, "missing", 1).id, entries[1].id);
  assert.deepEqual(levels.project([], 900, 500), { radius: colony.settings.hexRadius, positions: [] });
});

test("a valid thirteen-layer migrated hive retains the exact cells and stable selection keys", () => {
  const raw = readFileSync(join(__dirname, "fixtures", "game-007-mature-v2.json"), "utf8");
  const snapshot = saves.read(raw).save;
  const state = snapshot.state;
  const origin = { q: 0, r: 0, layer: 0 };
  const cells = [origin];
  for (const sign of [-1, 1]) {
    for (let n = 1; n <= 6; n++) cells.push({ ...origin, layer: sign * n });
  }
  cells.push(...space.adjacent(origin).filter((cell) => cell.layer === 0));
  state.hive3d.cells = cells;
  const rawTall = saves.write(state, snapshot.savedAt);
  const restored = saves.read(rawTall);
  assert.equal(restored.kind, "ready");
  const entries = levels.list(restored.save.state.hive3d.cells);
  assert.deepEqual(entries.map((entry) => entry.level), Array.from({ length: 14 }, (_, n) => n));
  assert.equal(entries[7].cells.length, 7);
  const before = entries[7].id;
  const deeper = levels.list([...cells, { ...origin, layer: -7 }]);
  assert.equal(deeper.find((entry) => entry.id === before).level, 8);
  assert.equal(saves.write(restored.save.state, snapshot.savedAt), rawTall);
});

test("layers with different extents use the same world coordinates and cell size", () => {
  const ground = { q: 0, r: 0, layer: -1 };
  const upper = { ...ground, layer: 1 };
  const neighbor = { q: 0, r: 1, layer: 1 };
  const lower = levels.project([ground]);
  const higher = levels.project([upper, neighbor, { q: 8, r: -5, layer: 1 }]);
  const same = ({ x, y }) => ({ x, y });
  assert.equal(lower.radius, colony.settings.hexRadius);
  assert.equal(lower.radius, higher.radius);
  assert.deepEqual(same(lower.positions[0]), colony.home);
  assert.deepEqual(same(lower.positions[0]), same(higher.positions[0]));
  assert.equal(higher.positions[1].y - higher.positions[0].y, 1.5 * higher.radius);
  assert.ok(Math.abs(Math.hypot(higher.positions[1].x - higher.positions[0].x,
    higher.positions[1].y - higher.positions[0].y) - Math.sqrt(3) * higher.radius) < 1e-8);
});

test("camera preserves the world point under wheel and pinch anchors and resets to full view", () => {
  const camera = require("../src/world-camera.js").create(900, 500);
  const cursor = { x: 320, y: 180 };
  const screen = ({ x, y }) => {
    const t = camera.transform();
    return [t.zoom * x + t.x, t.zoom * y + t.y];
  };
  const equalPoint = (actual, expected) => actual.forEach((value, axis) =>
    assert.ok(Math.abs(value - expected[axis]) < 1e-9));
  assert.deepEqual(camera.transform(), { zoom: 1, x: 0, y: 0 });
  camera.moveAnchor(cursor, cursor, 1.75);
  equalPoint(screen(cursor), [320, 180]);
  camera.moveAnchor(cursor, { x: 350, y: 195 }, 1.3);
  equalPoint(screen(cursor), [350, 195]);
  camera.moveAnchor({ x: 350, y: 195 }, { x: 390, y: 205 });
  equalPoint(screen(cursor), [390, 205]);
  camera.moveAnchor(cursor, cursor, 9999);
  assert.equal(camera.transform().zoom, 4);
  camera.moveAnchor(cursor, cursor, .00001);
  assert.equal(camera.transform().zoom, .65);
  assert.ok(Object.values(camera.transform()).every(Number.isFinite));
  camera.reset();
  assert.deepEqual(camera.transform(), { zoom: 1, x: 0, y: 0 });
});
