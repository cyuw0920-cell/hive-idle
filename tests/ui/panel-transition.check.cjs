// GAME-031 R2: side panels must not move the world while they open or close — checked on every frame of the
// transition, not only once it has settled. Catches the GAME-030 bug where reopening the log scrolled `.game`.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { sleep } = require("./cdp.cjs");

const layouts = [
  { name: "寬版 1440×900", width: 1440, height: 900, mobile: false },
  { name: "窄版 390×844", width: 390, height: 844, mobile: true },
];
const views = [
  { name: "2D", button: "#view-2d", canvas: "meadow" },
  { name: "3D", button: "#view-3d", canvas: "hive-view" },
];
const repeats = 3;
const settleMs = 650; // transition is .22s; leave room for the browser to finish and recompute overflow

// Line (0-based) of the first source line containing `needle`; the logpoints hang off it.
function lineOf(root, file, needle) {
  const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(needle));
  if (index < 0) throw new Error(file + " 找不到 `" + needle + "`，請更新 panel-transition.check.cjs 的相機取樣點");
  return index;
}

const sampler = (canvasId) => `(() => {
  globalThis.__uiLog = [];
  const frames = globalThis.__uiFrames = [];
  const scrolls = globalThis.__uiScrolls = [];
  globalThis.__uiOnScroll ??= (event) => globalThis.__uiScrolls?.push(event.target === document ? "document" : "#" + (event.target.id || event.target.className));
  addEventListener("scroll", globalThis.__uiOnScroll, true);
  const game = document.getElementById("game");
  const canvas = document.getElementById(${JSON.stringify(canvasId)});
  globalThis.__uiRunning = true;
  (function sample() {
    const box = canvas.getBoundingClientRect();
    const doc = document.scrollingElement;
    frames.push({ gameX: game.scrollLeft, gameY: game.scrollTop, docX: doc.scrollLeft, docY: doc.scrollTop,
      canvas: [box.x, box.y, box.width, box.height] });
    if (globalThis.__uiRunning) requestAnimationFrame(sample);
  })();
  return true;
})()`;

const collect = `(() => {
  globalThis.__uiRunning = false;
  removeEventListener("scroll", globalThis.__uiOnScroll, true);
  return { frames: globalThis.__uiFrames, scrolls: globalThis.__uiScrolls, cameras: globalThis.__uiLog };
})()`;

function verify({ frames, scrolls, cameras }, cameraTag) {
  const problems = [];
  if (frames.length < 10) problems.push("只取到 " + frames.length + " 幀，取樣不足");
  const [base] = frames;
  frames.forEach((frame, index) => {
    if (frame.gameX || frame.gameY) problems.push(`第 ${index} 幀 .game 捲動 (${frame.gameX}, ${frame.gameY})`);
    if (frame.docX || frame.docY) problems.push(`第 ${index} 幀 document 捲動 (${frame.docX}, ${frame.docY})`);
    const moved = frame.canvas.map((value, i) => Math.abs(value - base.canvas[i])).some((delta) => delta > 1);
    if (moved) problems.push(`第 ${index} 幀 canvas 位置或大小改變 ${JSON.stringify(base.canvas)} → ${JSON.stringify(frame.canvas)}`);
  });
  if (scrolls.length) problems.push("期間發生 scroll 事件：" + [...new Set(scrolls)].join("、"));
  const samples = cameras.filter((entry) => entry.tag === cameraTag).map(({ tag, ...camera }) => JSON.stringify(camera));
  if (samples.length < 5) problems.push("只取到 " + samples.length + " 筆 " + cameraTag + " 相機取樣，無法確認相機不變");
  const changed = samples.findIndex((camera) => camera !== samples[0]);
  if (changed >= 0) problems.push(`第 ${changed} 筆相機取樣改變 ${samples[0]} → ${samples[changed]}`);
  // Report the first few per kind; a broken run would otherwise flood the output.
  return problems.slice(0, 6).concat(problems.length > 6 ? ["……另有 " + (problems.length - 6) + " 項"] : []);
}

async function transition(page, view, trigger) {
  await page.eval(sampler(view.canvas));
  await sleep(150); // baseline frames before the click
  await page.click(trigger);
  await sleep(settleMs);
  const data = await page.eval(collect);
  return verify(data, view.name);
}

module.exports = async function panelTransition({ page, origin, root }) {
  const passed = [];
  const failed = [];
  const line2d = lineOf(root, "src/app.js", "camera.transform(now)") + 1;
  const line3d = lineOf(root, "src/hive-view.js", "renderer.draw(orbit.camera");
  await page.logpoint("/src/app\\.js$", line2d, `{ tag: "2D", zoom, x, y }`);
  await page.logpoint("/src/hive-view\\.js$", line3d, `{ tag: "3D", ...orbit.camera }`);

  for (const layout of layouts) {
    await page.viewport(layout.width, layout.height, layout.mobile);
    for (const view of views) {
      await page.goto(origin + "/index.html");
      await sleep(800);
      const picking = await page.eval(`!document.getElementById("records-modal").hidden`);
      if (picking) {
        await page.eval(`document.querySelector('#records-list [data-action="new"]').click()`);
        await sleep(300);
      }
      await page.click(view.button);
      await sleep(400);
      const active = await page.eval(`document.getElementById("game").dataset.layout + "/" + document.getElementById("game").dataset.view`);
      for (const side of ["left", "right"]) {
        for (let round = 1; round <= repeats; round++) {
          const label = `${layout.name} · ${view.name} · ${side === "left" ? "左欄" : "右欄"} · 第 ${round} 次`;
          // GAME-032 R1: on narrow screens the round floor button stays visible and closes the floor panel too.
          const persistent = side === "left" && layout.mobile;
          const closing = await transition(page, view, "#" + side + (persistent ? "-reopen" : "-toggle"));
          const closed = await page.eval(`document.getElementById("${side}-panel").classList.contains("collapsed") && !document.getElementById("${side}-reopen").hidden`);
          if (!closed) closing.push("收合後面板狀態不正確");
          (closing.length ? failed : passed).push(label + " 收合" + (closing.length ? "：" + closing.join("；") : ""));
          // Make the browser recompute the collapsed panel's overflow before reopening (the GAME-030 failure needs it).
          await page.eval(`document.getElementById("game").scrollWidth`);
          const opening = await transition(page, view, "#" + side + "-reopen");
          const open = await page.eval(`!document.getElementById("${side}-panel").classList.contains("collapsed") && document.getElementById("${side}-reopen").hidden === ${!persistent}`);
          if (!open) opening.push("展開後面板狀態不正確");
          (opening.length ? failed : passed).push(label + " 展開" + (opening.length ? "：" + opening.join("；") : ""));
        }
      }
      if (active !== (layout.mobile ? "compact" : "wide") + "/" + (view.name === "2D" ? "meadow" : "hive")) {
        failed.push(`${layout.name} · ${view.name}：版面或視圖不是預期狀態（${active}）`);
      }
    }
  }
  return { passed, failed };
};
