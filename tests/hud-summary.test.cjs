const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const hud = require("../src/hud-summary.js");
const camera = require("../src/world-camera.js");
const colony = require("../src/colony.js");
const nursery = require("../src/nursery.js");
const levels = require("../src/world-levels.js");
const saves = require("../src/save.js");

const loadFixture = () => saves.read(readFileSync(join(__dirname, "fixtures", "game-012-stock-save-v5.json"), "utf8")).save.state;

test("activity summary has eight fixed slots in order and counts every bee exactly once", () => {
  const state = loadFixture();
  const rows = hud.activity(state);
  assert.deepEqual(rows.map((row) => row.label), ["巢內", "搧蜜", "搬蜜", "外勤", "避雨", "採水", "卸水", "接水"]);
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), state.bees.length);
  // Travel phases are split by target: water trips count as 採水, flower trips as 外勤.
  const flowerTarget = [0, 1, 2, 3, 4, 5].find((target) => !colony.isWaterTarget(target));
  const waterTarget = [...Array(64).keys()].find((target) => colony.isWaterTarget(target));
  const bees = [
    { phase: "outbound", target: flowerTarget }, { phase: "gather", target: flowerTarget }, { phase: "inbound", target: waterTarget },
    { phase: "rest" }, { phase: "unload" }, { phase: "receive" }, { phase: "shelter" },
  ];
  const counts = Object.fromEntries(hud.activity({ bees }).map((row) => [row.key, row.count]));
  assert.deepEqual(counts, { rest: 1, fan: 0, haul: 0, field: 2, shelter: 1, water: 1, unload: 1, receive: 1 });
});

test("floor summary marks the queen's floor and counts brood per floor by live stage", () => {
  const state = loadFixture();
  const entries = levels.list(state.hive3d.cells);
  const rows = hud.floors(state, entries);
  assert.equal(rows.length, entries.length);
  const queenLayer = state.hive3d.cells[state.queen.cell].layer;
  assert.deepEqual(rows.filter((row) => row.queen).map((row) => row.entry.sourceLayer), [queenLayer]);
  const expected = {};
  for (const young of state.brood) {
    const layer = state.hive3d.cells[young.cell].layer;
    expected[layer] ??= { egg: 0, larva: 0, capped: 0 };
    expected[layer][nursery.stage(young, state.tick)]++;
  }
  for (const row of rows) {
    const want = expected[row.entry.sourceLayer] ?? { egg: 0, larva: 0, capped: 0 };
    assert.deepEqual({ egg: row.egg, larva: row.larva, capped: row.capped }, want, row.entry.id);
  }
  assert.equal(rows.find((row) => row.entry.kind === "surface").queen, false);
  // Read-only: the summary must not touch the state.
  const before = JSON.stringify(state);
  hud.floors(state, entries);
  hud.activity(state);
  assert.equal(JSON.stringify(state), before);
});

test("brood text omits empty stages and floor centres stay inside the 2D world", () => {
  assert.equal(hud.broodText({ egg: 0, larva: 0, capped: 0 }), "");
  assert.equal(hud.broodText({ egg: 2, larva: 0, capped: 1 }), "卵(2) 封蓋(1)");
  const state = loadFixture();
  for (const entry of levels.list(state.hive3d.cells)) {
    const point = hud.floorCenter(entry);
    assert.ok(point.x >= 0 && point.x <= 900 && point.y >= 0 && point.y <= 500, entry.id);
  }
  assert.deepEqual(hud.floorCenter(levels.surface), { ...colony.home });
});

test("2D camera glide keeps zoom, eases to the target, re-targets from its current point and can be cancelled", () => {
  const view = camera.create(900, 500);
  view.moveAnchor({ x: 450, y: 250 }, { x: 450, y: 250 }, 1.5);
  const zoom = view.transform(0).zoom;
  const centre = (t) => { const m = view.transform(t); return { x: (450 - m.x) / m.zoom, y: (250 - m.y) / m.zoom }; };
  view.glideTo(600, 300, 400, 1000);
  assert.equal(view.gliding(), true);
  const mid = centre(1200);
  assert.ok(mid.x > 450 && mid.x < 600, "half way");
  assert.equal(view.transform(1200).zoom, zoom);
  view.glideTo(300, 200, 400, 1200);
  const turned = centre(1200);
  assert.deepEqual(turned, mid);
  const end = centre(1600);
  assert.ok(Math.abs(end.x - 300) < 1e-9 && Math.abs(end.y - 200) < 1e-9);
  assert.equal(view.gliding(), false);
  view.glideTo(700, 400, 400, performance.now());
  view.cancel();
  assert.equal(view.gliding(), false);
  const held = centre(performance.now() + 1000);
  assert.ok(held.x < 700, "cancel stops the glide where it was");
  view.glideTo(100, 100, 0, 5000);
  assert.deepEqual(centre(5000), { x: 100, y: 100 });
});
