// GAME-034: selecting a bee, the queen or a cell, and tracking a bee, in a real browser.
// The probe records where each frame actually drew the bees (after interpolation and crowd shifts), so the taps
// land on what the player saw. Taps use real mouse events on wide screens and real touch events on phones.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { sleep } = require("./cdp.cjs");

const key = "hive-idle.save";
const layouts = [
  { name: "寬版 1440×900", width: 1440, height: 900, mobile: false },
  { name: "手機直向 390×844", width: 390, height: 844, mobile: true },
  { name: "短橫向 844×390", width: 844, height: 390, mobile: true },
];

const probe = `(() => {
  const wrap = (name, patch) => {
    let value;
    Object.defineProperty(globalThis, name, { configurable: true, get: () => value, set: (next) => { value = patch(next); } });
  };
  const keep = (marks, matrix, where) => {
    globalThis.__drawn = { where, at: performance.now(), matrix: [matrix.a, matrix.d, matrix.e, matrix.f],
      marks: marks.map((m) => ({ id: m.id, queen: !!m.queen, x: m.x, y: m.y, moving: !!m.moving, inCell: !!m.inCell, idle: !!m.idle })) };
  };
  wrap("HiveInterior", (real) => Object.freeze({ ...real, draw(ctx, ...rest) {
    const matrix = ctx.getTransform();
    const marks = real.draw(ctx, ...rest);
    keep(marks, matrix, "hive:" + rest[1]);
    return marks;
  } }));
  wrap("Meadow", (real) => Object.freeze({ ...real, create(canvas) {
    const render = real.create(canvas);
    const ctx = canvas.getContext("2d");
    return (...args) => {
      const matrix = ctx.getTransform();
      const marks = render(...args);
      if (args[3]) keep(marks, matrix, "surface");
      return marks;
    };
  } }));
})()`;

// Client position of a drawn bee, and whether that point really reaches the 2D canvas (not a HUD panel).
const screenOf = (id) => `(() => {
  const drawn = globalThis.__drawn;
  const mark = drawn.marks.find((m) => ${id === "queen" ? "m.queen" : "!m.queen && m.id === " + id});
  if (!mark) return null;
  const canvas = document.getElementById("meadow");
  const rect = canvas.getBoundingClientRect();
  const [a, d, e, f] = drawn.matrix;
  const x = rect.left + (a * mark.x + e) * rect.width / canvas.width;
  const y = rect.top + (d * mark.y + f) * rect.height / canvas.height;
  return { x, y, open: document.elementFromPoint(x, y) === canvas, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
})()`;

const info = `(() => ({ title: document.getElementById("cell-title").textContent,
  details: document.getElementById("cell-details").textContent,
  track: !document.getElementById("track-target").hidden,
  tracking: document.getElementById("track-target").getAttribute("aria-pressed") === "true",
  floor: document.querySelector("#floor-list li.current")?.dataset.level,
  tab: document.getElementById("tab-cell").textContent }))()`;

function colonyState(root) {
  const colony = require(path.join(root, "src/colony.js"));
  const saves = require(path.join(root, "src/save.js"));
  const raw = fs.readFileSync(path.join(root, "tests/fixtures/game-012-stock-save-v5.json"), "utf8");
  const state = saves.read(raw).save.state;
  for (let i = 0; i < 60; i++) state.bees.push(colony.newWorker(state));
  colony.advance(state, 400);
  return { colony, saves, state };
}

module.exports = async function selection({ page, origin, root }) {
  const passed = [];
  const failed = [];
  const check = (ok, line) => (ok ? passed : failed).push(line);
  await page.beforeLoad(probe);

  async function tap(point, mobile) {
    if (mobile) {
      const touch = [{ x: point.x, y: point.y, id: 1, radiusX: 6, radiusY: 6 }];
      await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touch });
      await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await page.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
      }
    }
    await sleep(150);
  }

  async function load(layout, raw) {
    await page.viewport(layout.width, layout.height, layout.mobile);
    await page.goto(origin + "/");
    await page.eval(`localStorage.clear(); localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(raw)}); true`);
    await page.goto(origin + "/");
    await sleep(600);
    await page.click("#view-2d");
    await sleep(200);
  }

  async function openFloors(layout) {
    if (layout.mobile && await page.eval(`document.getElementById("left-panel").classList.contains("collapsed")`)) {
      await page.click("#left-reopen");
      await sleep(350);
    }
  }
  async function closeFloors(layout) {
    if (layout.mobile && !await page.eval(`document.getElementById("left-panel").classList.contains("collapsed")`)) {
      await page.click("#left-reopen");
      await sleep(350);
    }
  }
  async function showDetails(layout) {
    if (await page.eval(`document.getElementById("game").dataset.layout === "compact"`)) {
      await page.click("#tab-cell");
      await sleep(120);
    }
  }

  // A settled idle bee whose drawn spot is open to a tap (not under a HUD panel), with no other bee close by,
  // so a walker passing at the moment of the tap cannot be the nearer one.
  async function openBee(filter = "m.idle && !m.moving") {
    const ids = await page.eval(`(() => {
      const marks = globalThis.__drawn.marks;
      const [a] = globalThis.__drawn.matrix;
      const canvas = document.getElementById("meadow");
      const px = a * canvas.getBoundingClientRect().width / canvas.width;
      return marks.filter((m) => !m.queen && ${filter})
        .map((m) => ({ id: m.id, room: Math.min(...marks.filter((o) => o !== m).map((o) => Math.hypot(o.x - m.x, o.y - m.y) * px)) }))
        .sort((p, q) => q.room - p.room).map((m) => m.id);
    })()`);
    for (const id of ids) {
      const at = await page.eval(screenOf(id));
      if (at && at.open) return { id, at };
    }
    return null;
  }

  const { colony, saves, state } = colonyState(root);
  const busiest = [...new Set(state.hive3d.cells.map((cell) => cell.layer))]
    .map((layer) => ({ layer, count: state.bees.filter((bee) => bee.phase === "rest" && bee.pose && state.hive3d.cells[bee.pose.cell].layer === layer).length }))
    .sort((a, b) => b.count - a.count)[0].layer;
  const raw = saves.write(state, Date.now());

  for (const layout of layouts) {
    const tag = layout.name + " · ";
    await load(layout, raw);
    await openFloors(layout);
    await page.click(`#floor-list li[data-level="hive:${busiest}"] .floor-number`);
    await sleep(500);
    await closeFloors(layout);
    // Zoom in on phones so a crowded floor is not all under one finger.
    if (layout.mobile) {
      const c = await page.eval(`(() => { const r = document.getElementById("meadow").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      for (let i = 0; i < 2; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c[0], y: c[1], deltaX: 0, deltaY: -200 });
      await sleep(400);
    }
    check(await page.eval(`document.getElementById("tab-cell").textContent`) === "選取詳情", tag + "手機分頁名稱為「選取詳情」");

    // 1. Tap a worker: the bee wins over the cell under it, and selecting does not start tracking.
    const bee = await openBee();
    check(!!bee, tag + "畫面上有可點的休息工蜂");
    if (!bee) continue;
    await tap(bee.at, layout.mobile);
    let now = await page.eval(info);
    const tagId = "#" + String(bee.id).padStart(3, "0");
    check(now.title === tagId + " 工蜂", tag + "點蜂選到個體（" + now.title + "）");
    check(/年齡 .+ · 狀態 .+ · 攜帶 .+ · 位置 .+/.test(now.details) && !/壽命/.test(now.details), tag + "個體欄位：年齡、狀態、攜帶、位置，不顯示壽命（" + now.details + "）");
    check(now.track && !now.tracking, tag + "選取不自動追蹤，追蹤按鈕在選取詳情內");

    // 2. Track it: the camera follows and the bee stays drawn.
    await showDetails(layout);
    await page.click("#track-target");
    await sleep(1800);
    now = await page.eval(info);
    const followed = await page.eval(screenOf(bee.id));
    check(now.tracking, tag + "按「追蹤」開始追蹤");
    check(!!followed && Math.hypot(followed.x - followed.cx, followed.y - followed.cy) < Math.min(layout.width, layout.height) * .2,
      tag + "鏡頭跟到被追蹤的蜂（距畫面中心 " + (followed ? Math.round(Math.hypot(followed.x - followed.cx, followed.y - followed.cy)) : "—") + " px）");

    // 3. The player changes floor: tracking ends, the bee stays selected.
    await openFloors(layout);
    const other = await page.eval(`[...document.querySelectorAll("#floor-list li")].map((li) => li.dataset.level).find((id) => id !== "hive:${busiest}" && id !== "surface")`);
    await page.click(`#floor-list li[data-level="${other}"] .floor-number`);
    await sleep(400);
    now = await page.eval(info);
    check(!now.tracking, tag + "玩家切樓層解除追蹤");
    check(now.title === tagId + " 工蜂", tag + "切樓層後蜂的選取保留");

    // 4. The crown selects the queen without tracking; both entries reach the same target.
    await page.click(`#floor-list li:not([hidden]) .floor-queen:not([hidden])`);
    await sleep(500);
    await closeFloors(layout);
    now = await page.eval(info);
    check(now.title === "女王" && /位置 第 \d+ 層/.test(now.details) && !/#|年齡/.test(now.details), tag + "皇冠選取女王（" + now.details + "）");
    check(now.track && !now.tracking, tag + "皇冠只選取、不追蹤");
    // She may be crawling: tap where she is drawn now; if she moved away before the tap landed, try again.
    let queenTap = null;
    for (let attempt = 1; attempt <= 3 && !queenTap?.ok; attempt++) {
      const queenAt = await page.eval(screenOf("queen"));
      if (!queenAt || !queenAt.open) break;
      await tap(queenAt, layout.mobile);
      const got = await page.eval(info);
      const seen = await page.eval(screenOf("queen"));
      const moved = seen ? Math.round(Math.hypot(seen.x - queenAt.x, seen.y - queenAt.y)) : null;
      queenTap = { ok: got.title === "女王", title: got.title, attempt, moved };
    }
    check(!!queenTap?.ok, tag + "2D 直接點女王本人也選到女王（" + (queenTap
      ? queenTap.title + "；第 " + queenTap.attempt + " 次，點擊期間女王移動 " + queenTap.moved + " px" : "女王被面板遮住") + "）");
    if (!queenTap?.ok) await page.click(`#floor-list li:not([hidden]) .floor-queen:not([hidden])`).catch(() => {});

    // 5. Tracking the queen, then manual camera moves and Esc end it.
    await showDetails(layout);
    await page.click("#track-target");
    await sleep(300);
    check((await page.eval(info)).tracking, tag + "可追蹤女王");
    const c = await page.eval(`(() => { const r = document.getElementById("meadow").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c[0], y: c[1], deltaX: 0, deltaY: -60 });
    await sleep(200);
    check(!(await page.eval(info)).tracking, tag + "滾輪縮放解除追蹤");
    await page.click("#track-target");
    await sleep(200);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(200);
    check(!(await page.eval(info)).tracking, tag + "Esc 解除追蹤");
    await page.click("#track-target");
    await sleep(200);
    await page.click("#view-3d");
    await sleep(300);
    check(!(await page.eval(info)).tracking, tag + "切 3D 解除追蹤");
    await page.click("#view-2d");
    await sleep(300);
    check(!(await page.eval(info)).tracking, tag + "回 2D 不自動恢復追蹤");

    // 6. A tap with no bee nearby: on grass nothing changes, on a cell the cell is selected.
    const spots = await page.eval(`(() => {
      const found = [];
      const canvas = document.getElementById("meadow");
      const rect = canvas.getBoundingClientRect();
      const [a, d, e, f] = globalThis.__drawn.matrix;
      const toScreen = (x, y) => ({ x: rect.left + (a * x + e) * rect.width / canvas.width, y: rect.top + (d * y + f) * rect.height / canvas.height });
      for (let gx = .2; gx < .8; gx += .04) for (let gy = .2; gy < .8; gy += .04) {
        const x = rect.left + rect.width * gx, y = rect.top + rect.height * gy;
        if (document.elementFromPoint(x, y) !== canvas) continue;
        const near = globalThis.__drawn.marks.some((m) => { const p = toScreen(m.x, m.y); return Math.hypot(p.x - x, p.y - y) < 46; });
        if (!near) found.push({ x, y });
      }
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      return found.sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy));
    })()`);
    let cellHit = null;
    for (const spot of spots.slice(0, 40)) {
      await tap(spot, layout.mobile);
      now = await page.eval(info);
      // A walking bee may reach the spot between the snapshot and the tap; then the bee is rightly picked.
      if (now.title !== "女王" && !/^#\d{3} 工蜂$/.test(now.title)) {
        cellHit = now;
        break;
      }
    }
    check(!!cellHit && !cellHit.track && !/工蜂$/.test(cellHit.title) && cellHit.title !== "女王",
      tag + "點沒有蜂的巢房選到巢房，追蹤按鈕隱藏（" + (cellHit?.title ?? "—") + "）");
    if (cellHit) {
      await openFloors(layout);
      await page.click(`#floor-list li[data-level="${other}"] .floor-number`);
      await sleep(400);
      await closeFloors(layout);
      check((await page.eval(info)).title.startsWith("點選"), tag + "巢房選取在換樓層時清除（沿用既有規則）");
    }
  }

  // 7. Death: a selected, tracked bee that dies is cleared quietly; the camera stays put.
  {
    const dying = state.bees.find((bee) => bee.phase === "rest" && bee.rest && bee.rest.spot
      && state.tick - bee.rest.at > bee.rest.walk.steps + 10 && state.hive3d.cells[bee.pose.cell].layer === busiest);
    const layout = layouts[0];
    const tag = layout.name + " · ";
    if (!dying) {
      failed.push(tag + "沒有可用來測死亡的休息蜂");
    } else {
      const copy = JSON.parse(JSON.stringify(state));
      const target = copy.bees.find((bee) => bee.id === dying.id);
      target.bornAt = copy.tick - target.lifespanTicks + 45;
      await load(layout, saves.write(copy, Date.now()));
      await page.click(`#floor-list li[data-level="hive:${busiest}"] .floor-number`);
      await sleep(500);
      const at = await page.eval(screenOf(dying.id));
      if (!at || !at.open) {
        failed.push(tag + "要老死的蜂不在可點位置");
      } else {
        await tap(at, false);
        await page.click("#track-target");
        await sleep(400);
        const before = await page.eval(info);
        check(before.tracking && before.title.startsWith("#"), tag + "選取並追蹤即將老死的蜂");
        await sleep(5200);
        const after = await page.eval(info);
        const camera = await page.eval(`globalThis.__drawn.matrix.every(Number.isFinite)`);
        check(!after.tracking && !after.track && after.title.startsWith("點選"), tag + "目標老死後安靜清除選取並解除追蹤（" + after.title + "）");
        check(camera, tag + "鏡頭數值有效（無 NaN／Infinity）");
      }
    }
  }

  // 8. Tracking a forager on the surface follows it across floors (surface ↔ hive).
  {
    const layout = layouts[0];
    const tag = layout.name + " · ";
    await load(layout, raw);
    await page.click("#floor-list li[data-level=\"surface\"] .floor-number");
    await sleep(600);
    await page.click(".speed[data-speed=\"4\"]");
    let hit = null;
    for (let attempt = 0; attempt < 20 && !hit; attempt++) {
      const ids = await page.eval(`globalThis.__drawn.where === "surface" ? globalThis.__drawn.marks.map((m) => m.id) : []`);
      for (const id of ids) {
        const at = await page.eval(screenOf(id));
        if (!at || !at.open) continue;
        await tap(at, false);
        if ((await page.eval(info)).title === "#" + String(id).padStart(3, "0") + " 工蜂") {
          hit = id;
          break;
        }
      }
      if (!hit) await sleep(200);
    }
    check(!!hit, tag + "可點選地表外勤蜂（同一個工蜂 ID）");
    if (hit) {
      await page.click("#track-target");
      const floors = new Set([(await page.eval(info)).floor]);
      let lost = false;
      for (let i = 0; i < 150; i++) {
        await sleep(100);
        const now = await page.eval(info);
        if (!now.tracking) {
          lost = !now.title.startsWith("#");
          break;
        }
        floors.add(now.floor);
      }
      const now = await page.eval(info);
      check(now.tracking || lost, tag + "外勤蜂追蹤持續（或目標消失時安靜解除）");
      check(floors.size >= 2 && floors.has("surface") && [...floors].some((id) => id.startsWith("hive:")),
        tag + "追蹤隨個體在地表與蜂巢樓層間切換（" + [...floors].join("、") + "）");
    }
  }

  // 9. F5 never keeps tracking.
  {
    const layout = layouts[0];
    await page.reload();
    await sleep(600);
    check(!(await page.eval(info)).tracking, layout.name + " · F5 後不保留追蹤");
  }
  return { passed, failed };
};
