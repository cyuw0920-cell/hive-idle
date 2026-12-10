// GAME-036: sleeping bees from the player's entry. The activity bar's three states, a bee asleep indoors drawn on
// its floor and selectable and trackable by ID, a bee asleep out in the field drawn on the surface and selectable,
// both details reading 狀態／體力／位置 from the same state, and the 3D view running with sleepers in it.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { sleep } = require("./cdp.cjs");

const key = "hive-idle.save";
const layout = { name: "寬版 1440×900", width: 1440, height: 900, mobile: false };

const probe = `(() => {
  const wrap = (name, patch) => {
    let value;
    Object.defineProperty(globalThis, name, { configurable: true, get: () => value, set: (next) => { value = patch(next); } });
  };
  const keep = (marks, matrix, where) => {
    globalThis.__drawn = { where, matrix: [matrix.a, matrix.d, matrix.e, matrix.f],
      marks: marks.map((m) => ({ id: m.id, queen: !!m.queen, x: m.x, y: m.y, sleeping: !!m.sleeping, asleep: !!m.asleep, wings: m.wings })) };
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

const screenOf = (id) => `(() => {
  const drawn = globalThis.__drawn;
  const mark = drawn.marks.find((m) => !m.queen && m.id === ${id});
  if (!mark) return null;
  const canvas = document.getElementById("meadow");
  const rect = canvas.getBoundingClientRect();
  const [a, d, e, f] = drawn.matrix;
  const x = rect.left + (a * mark.x + e) * rect.width / canvas.width;
  const y = rect.top + (d * mark.y + f) * rect.height / canvas.height;
  return { x, y, open: document.elementFromPoint(x, y) === canvas, mark, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
})()`;

const info = `(() => ({ title: document.getElementById("cell-title").textContent,
  details: document.getElementById("cell-details").textContent,
  tracking: document.getElementById("track-target").getAttribute("aria-pressed") === "true",
  activity: [...document.querySelectorAll("#activity li")].map((li) => ({ label: li.children[0]?.textContent,
    count: Number(li.children[1]?.textContent), state: li.classList.contains("activity-state") })) }))()`;

// A v13 save from GAME-035 loaded as v14, moved to 21:00, with six idle bees tired out and one forager at 0.
function sleepyState(root) {
  const colony = require(path.join(root, "src/colony.js"));
  const saves = require(path.join(root, "src/save.js"));
  const state = saves.read(fs.readFileSync(path.join(root, "tests/fixtures/game-035-save-v13.json"), "utf8")).save.state;
  colony.advance(state, 21 * 50);
  state.bees.filter((bee) => bee.phase === "rest").slice(0, 6).forEach((bee) => { bee.stamina = 60; });
  const forager = state.bees.find((bee) => bee.phase === "outbound" || bee.phase === "gather");
  forager.stamina = 1;
  colony.advance(state, 2);
  return { colony, saves, state };
}

module.exports = async function sleepCheck({ page, origin, root }) {
  const passed = [];
  const failed = [];
  const check = (ok, line) => (ok ? passed : failed).push(layout.name + " · " + line);
  await page.beforeLoad(probe);

  async function tap(point) {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    }
    await sleep(150);
  }
  async function pick(id) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const at = await page.eval(screenOf(id));
      if (at && at.open) {
        await tap(at);
        if ((await page.eval(info)).title === "#" + String(id).padStart(3, "0") + " 工蜂") return at;
      }
      await sleep(200);
    }
    return null;
  }

  const { colony, saves, state } = sleepyState(root);
  const indoor = state.bees.find((bee) => bee.phase === "sleep" && !bee.sleep.outside);
  const outdoor = state.bees.find((bee) => colony.sleepsOutside(bee));
  check(!!indoor && !!outdoor, "測試存檔含巢內與巢外睡眠蜂");
  if (!indoor || !outdoor) return { passed, failed };
  const floor = state.hive3d.cells[indoor.pose.cell].layer;

  await page.viewport(layout.width, layout.height, layout.mobile);
  await page.goto(origin + "/");
  await page.eval(`localStorage.clear(); localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(saves.write(state, Date.now()))}); true`);
  await page.goto(origin + "/");
  await sleep(800);

  // 1. Activity bar: 工作中／待命／睡眠 add up to every worker; the jobs add up to 工作中.
  const bar = (await page.eval(info)).activity;
  const states = bar.filter((row) => row.state);
  const jobs = bar.filter((row) => !row.state);
  const workers = await page.eval(`Number(document.getElementById("bee-count")?.textContent ?? NaN)`);
  check(states.map((row) => row.label).join("") === "工作中待命睡眠", "動態列前三格為工作中、待命、睡眠");
  check(states.reduce((sum, row) => sum + row.count, 0) === state.bees.length,
    "三態合計等於工蜂數（" + states.map((row) => row.label + row.count).join("、") + "；工蜂 " + state.bees.length + (Number.isFinite(workers) ? "／畫面 " + workers : "") + "）");
  check(jobs.reduce((sum, row) => sum + row.count, 0) === states[0].count, "分工細項合計等於工作中");
  check(states[2].count >= 2, "睡眠格有數字（" + states[2].count + "）");

  // 2. 3D with sleepers in it: runs, no exceptions (checked by the runner).
  await sleep(600);

  // 3. Indoor sleeper: drawn on its floor with Zz, selectable, details, trackable.
  await page.click("#view-2d");
  await sleep(200);
  await page.click(`#floor-list li[data-level="hive:${floor}"] .floor-number`);
  await sleep(600);
  const drawnIn = await page.eval(screenOf(indoor.id));
  check(!!drawnIn && drawnIn.mark.sleeping, "巢內睡眠蜂畫在所在樓層並標成睡眠");
  const hitIn = await pick(indoor.id);
  let now = await page.eval(info);
  check(!!hitIn, "點選巢內睡眠蜂選到同一個工蜂 ID（" + now.title + "）");
  check(/狀態 睡眠中/.test(now.details) && /體力 \d+／1000/.test(now.details) && /位置 第 \d+ 層/.test(now.details),
    "巢內睡眠蜂詳情：狀態、體力、位置（" + now.details + "）");
  if (hitIn) {
    await page.click("#track-target");
    await sleep(1500);
    now = await page.eval(info);
    const followed = await page.eval(screenOf(indoor.id));
    check(now.tracking && !!followed && Math.hypot(followed.x - followed.cx, followed.y - followed.cy) < 200,
      "追蹤巢內睡眠蜂，鏡頭跟到（" + (followed ? Math.round(Math.hypot(followed.x - followed.cx, followed.y - followed.cy)) : "—") + " px）");
    const still = await page.eval(screenOf(indoor.id));
    await sleep(800);
    const later = await page.eval(screenOf(indoor.id));
    check(!!still && !!later && Math.hypot(later.mark.x - still.mark.x, later.mark.y - still.mark.y) < .5, "睡眠中原地不動");
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }

  // 4. Outdoor sleeper: on the surface, still and wingless, selectable, location 地表（巢外）.
  await page.click(`#floor-list li[data-level="surface"] .floor-number`);
  await sleep(600);
  const drawnOut = await page.eval(screenOf(outdoor.id));
  check(!!drawnOut && drawnOut.mark.asleep && drawnOut.mark.wings === 0, "巢外睡眠蜂畫在地表、翅膀靜止");
  const hitOut = await pick(outdoor.id);
  now = await page.eval(info);
  check(!!hitOut && /狀態 睡著了/.test(now.details) && /位置 地表（巢外）/.test(now.details),
    "點選巢外睡眠蜂，詳情區分巢外（" + now.details + "）");
  // The indoor sleeper is not on the surface.
  check(!(await page.eval(screenOf(indoor.id))), "巢內睡眠蜂不出現在地表");

  await page.click("#view-3d");
  await sleep(800);
  await page.click("#view-2d");
  await sleep(200);
  return { passed, failed };
};
