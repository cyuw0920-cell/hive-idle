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

// GAME-036: three states first (they add up to every worker), then the jobs inside 工作中 (they add up to it).
test("activity summary has fixed slots in order and counts every bee exactly once", () => {
  const state = loadFixture();
  const rows = hud.activity(state);
  assert.deepEqual(rows.map((row) => row.label), ["工作中", "待命", "睡眠", "搧蜜", "搬蜜", "外勤", "避雨", "採水", "卸水", "接水"]);
  const sum = (group) => rows.filter((row) => row.group === group).reduce((total, row) => total + row.count, 0);
  assert.equal(sum("state"), state.bees.length);
  assert.equal(sum("job"), rows.find((row) => row.key === "work").count);
  // Travel phases are split by target: water trips count as 採水, flower trips as 外勤.
  const flowerTarget = [0, 1, 2, 3, 4, 5].find((target) => !colony.isWaterTarget(target));
  const waterTarget = [...Array(64).keys()].find((target) => colony.isWaterTarget(target));
  const bees = [
    { phase: "outbound", target: flowerTarget }, { phase: "gather", target: flowerTarget }, { phase: "inbound", target: waterTarget },
    { phase: "rest" }, { phase: "unload" }, { phase: "receive" }, { phase: "shelter" },
    { phase: "sleep", target: null, sleep: { at: 0, outside: false } },
    { phase: "sleep", target: flowerTarget, sleep: { at: 0, outside: true, resume: { phase: "gather", elapsed: 3 } } },
  ];
  const counts = Object.fromEntries(hud.activity({ bees }).map((row) => [row.key, row.count]));
  assert.deepEqual(counts, { work: 6, rest: 1, sleep: 2, fan: 0, haul: 0, field: 2, shelter: 1, water: 1, unload: 1, receive: 1 });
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

test("floor marks show presence only, in fixed order, and floor centres stay inside the 2D world", () => {
  assert.deepEqual(hud.marks({ queen: false, egg: 0, larva: 0, capped: 0 }), []);
  assert.deepEqual(hud.marks({ queen: false, egg: 2, larva: 0, capped: 1 }), ["egg", "capped"]);
  assert.deepEqual(hud.marks({ queen: true, egg: 1, larva: 7, capped: 3 }), ["queen", "egg", "larva", "capped"]);
  assert.deepEqual(Object.values(hud.markLabels), ["女王", "卵", "幼蟲", "封蓋"]);
  const state = loadFixture();
  for (const entry of levels.list(state.hive3d.cells)) {
    const point = hud.floorCenter(entry);
    assert.ok(point.x >= 0 && point.x <= 900 && point.y >= 0 && point.y <= 500, entry.id);
  }
  assert.deepEqual(hud.floorCenter(levels.surface), { ...colony.home });
});

test("cell info uses container words (花蜜, 蜂蜜, 空格, 容量), hides zero contents, keeps 0/N progress and never shows cell index or worker IDs", () => {
  const base = { tick: 5000, speed: 1, queen: { cell: 9 }, brood: [], bees: [], stores: [] };
  const info = (state, index) => hud.cellInfo({ ...base, ...state }, index, colony.settings.stepMs);
  // GAME-032 R2: a full cell of honey shows no 花蜜 0; the capacity line always shows.
  assert.deepEqual(info({ stores: [{ honey: 36, fresh: [] }] }, 0), { title: "蜂蜜 36", details: "容量 36／36" });
  // Mixed contents list both, then the capacity (task sheet example).
  const mixed = info({ stores: [{ honey: 24, fresh: [{ amount: 12, at: 0 }] }] }, 0);
  assert.equal(mixed.title, "花蜜 12");
  assert.match(mixed.details, /^蜂蜜 24 · 容量 36／36/);
  // Nothing inside: 空格 with 容量 0／36, whether or not the cell has a store record.
  assert.deepEqual(info({ stores: [{ honey: 0, fresh: [] }] }, 0), { title: "空格", details: "容量 0／36" });
  assert.deepEqual(info({}, 3), { title: "空格", details: "容量 0／36" });
  const fanning = info({
    stores: [{ honey: 0, fresh: [{ amount: 36, at: 0 }] }],
    bees: [{ id: 12, phase: "fan", cell: 0 }, { id: 15, phase: "fan", cell: 0 }, { id: 31, phase: "haul", cell: 4, haul: { target: 0, source: 4 } }],
  }, 0);
  assert.equal(fanning.title, "花蜜 36");
  assert.match(fanning.details, /^容量 36／36 · 未滿格/);
  assert.match(fanning.details, /搧蜜工蜂 2 隻/);
  assert.match(fanning.details, /搬蜜工蜂 1 隻/);
  assert.doesNotMatch(fanning.title + fanning.details, /12|15|31|第 .* 格|蜂蜜 0|成熟|已用|空巢房/);
  // A larva that has not been fed yet still shows its 0/N feeding progress.
  const larvaAge = nursery.times.egg + 1;
  const larva = info({ brood: [{ cell: 2, bornAt: base.tick - larvaAge, feeds: 0 }] }, 2);
  assert.equal(larva.title, "幼蟲");
  assert.match(larva.details, new RegExp("餵食 0／" + nursery.feedCount));
  // The queen's wait is a progress too: 0 got still shows.
  const queen = info({ queen: { cell: 9, wait: { got: 0, need: 5 } } }, 9);
  assert.deepEqual(queen, { title: "空格", details: "容量 0／36 · 女王等待蜂蜜 0／5" });
  // Brood cells keep their own lines and get no capacity line.
  assert.doesNotMatch(larva.details, /容量/);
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

test("2D camera keeps a tall phone screen covered by the environment at its widest zoom and furthest pans", () => {
  // 390×844 portrait: the app scales the 900×500 frame so 500 world units span the width (scale .78).
  const cover = { left: -900, top: -500, right: 1800, bottom: 1000 };
  const screens = [
    { width: 390 / .78, height: 844 / .78 }, // phone portrait
    { width: 360 / .72, height: 800 / .72 }, // taller phone
    { width: 1440 / 1.6, height: 900 / 1.6 }, // desktop
  ];
  for (const screen of screens) {
    const view = camera.create(900, 500, { view: () => screen, cover });
    const covered = () => {
      const { zoom, x, y } = view.transform(0);
      // Visible world rectangle: the canvas centre is world (450 - x / zoom ...), derived from transform().
      const centre = { x: (450 - x) / zoom, y: (250 - y) / zoom };
      const half = { x: screen.width / (2 * zoom), y: screen.height / (2 * zoom) };
      return centre.x - half.x >= cover.left - 1e-9 && centre.x + half.x <= cover.right + 1e-9
        && centre.y - half.y >= cover.top - 1e-9 && centre.y + half.y <= cover.bottom + 1e-9;
    };
    view.moveAnchor({ x: 450, y: 250 }, { x: 450, y: 250 }, .01); // zoom out as far as allowed
    assert.ok(covered(), "widest zoom");
    for (const [dx, dy] of [[5000, 0], [-5000, 0], [0, 5000], [0, -5000], [5000, 5000], [-5000, -5000]]) {
      view.moveAnchor({ x: 450, y: 250 }, { x: 450 + dx, y: 250 + dy });
      assert.ok(covered(), "pan " + dx + "," + dy);
    }
    view.reset();
    assert.ok(covered(), "reset");
  }
  // Desktop keeps the existing range: zooming out still reaches .65.
  const desktop = camera.create(900, 500, { view: () => screens[2], cover });
  desktop.moveAnchor({ x: 450, y: 250 }, { x: 450, y: 250 }, .01);
  assert.equal(desktop.transform(0).zoom, .65);
  // Without a view the camera behaves as before.
  const plain = camera.create(900, 500);
  plain.moveAnchor({ x: 450, y: 250 }, { x: 450, y: 250 }, .01);
  assert.equal(plain.transform(0).zoom, .65);
});
