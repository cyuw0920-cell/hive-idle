// GAME-039-0: save v15 in the real page. An Owner v14 save loads and plays, its original bytes are kept once, the
// ?terminalPreview=1 dev switch shows the results window without ending or saving anything, and a colony that
// ended is shown as a record: results only, delete allowed, never loaded as a game, also after a reload.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { sleep } = require("./cdp.cjs");

const view = `(() => {
  const card = (slot) => document.querySelector('.slot-card[data-slot="' + slot + '"]');
  const actions = (slot) => card(slot) ? [...card(slot).querySelectorAll("[data-action], .slot-import-label")].map((n) => n.getAttribute("data-action") || "import") : [];
  const results = document.getElementById("results-modal");
  return {
    locked: !document.getElementById("save-alert").hidden,
    status: document.getElementById("save-status").textContent,
    gate: !document.getElementById("no-record").hidden,
    records: !document.getElementById("records-modal").hidden,
    meta1: card(1)?.querySelector(".slot-meta").textContent ?? "",
    actions1: actions(1),
    results: !results.hidden,
    resultsText: document.getElementById("results-list").textContent,
    note: document.getElementById("results-note").textContent,
    slot1: localStorage.getItem("hive-idle.save.1"),
    backup1: localStorage.getItem("hive-idle.save.1.v14"),
    active: localStorage.getItem("hive-idle.activeSlot"),
  };
})()`;

module.exports = async function terminalCheck({ page, origin, root }) {
  const passed = [];
  const failed = [];
  const check = (ok, line) => (ok ? passed : failed).push(line);
  const saves = require(path.join(root, "src/save.js"));
  const colony = require(path.join(root, "src/colony.js"));
  const raw14 = fs.readFileSync(path.join(root, "tests/fixtures/game-039/f2-y11m7d4-36cells-v14.json"), "utf8");
  const put = async (entries) => {
    await page.goto(origin + "/style.css");
    await page.eval(`localStorage.clear(); ${Object.entries(entries).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(" ")} true`);
  };

  await page.viewport(1440, 900, false);

  // 1. the Owner's v14 save
  await put({ "hive-idle.save.1": raw14, "hive-idle.activeSlot": "1" });
  await page.goto(origin + "/index.html");
  await sleep(1200);
  let v = await page.eval(view);
  check(!v.locked && !v.gate && /^已存檔 /.test(v.status), "v14 存檔載入可玩、未鎖（" + v.status + "）");
  check(v.backup1 === raw14, "原始 v14 字串保留在 hive-idle.save.1.v14（逐字相同）");
  check(JSON.parse(v.slot1).saveVersion === 15 && JSON.parse(v.slot1).state.rulesVersion === 1, "遊戲寫回的是 v15、rulesVersion 1");
  check(!v.results, "一般遊玩不顯示成績視窗");

  // 2. dev preview: shows, saves nothing as ended
  await page.goto(origin + "/index.html?terminalPreview=1");
  await sleep(1200);
  v = await page.eval(view);
  check(v.results && v.resultsText.includes("預覽") && v.resultsText.includes("最高蜂群人口") && v.resultsText.includes("擴建次數"),
    "?terminalPreview=1 顯示成績視窗（" + v.resultsText.slice(0, 60) + "…）");
  check(JSON.parse(v.slot1).state.ended === null && !v.locked, "預覽不結束、不存成終局");
  check(v.backup1 === raw14, "備份沒有被覆蓋");
  await page.click("#results-close");
  await sleep(150);
  check(!(await page.eval(view)).results, "成績視窗可關閉");

  // 3. a colony that ended
  const state = saves.read(raw14).save.state;
  state.queen.deadAt = state.tick;
  colony.advance(state, 1);
  const ended = saves.write(state, 1_797_700_000_000);
  await put({ "hive-idle.save.1": ended, "hive-idle.save.1.v14": raw14, "hive-idle.activeSlot": "1" });
  for (let round = 0; round < 2; round++) {
    await page.goto(origin + "/index.html");
    await sleep(1000);
    v = await page.eval(view);
    check(v.gate && v.records && !v.locked, (round ? "重新整理後" : "載入時") + "終局槽不復活：進入新遊戲流程，紀錄視窗打開");
    check(v.meta1.startsWith("已結束") && v.actions1.join(",") === "results,delete", "終局槽顯示「已結束」，只有成績／刪除（" + v.actions1.join(",") + "）");
    check(v.slot1 === ended && v.active !== "1", "終局存檔沒被改寫，活動槽已清除");
  }
  await page.eval(`document.querySelector('.slot-card[data-slot="1"] [data-action="results"]').click(); true`);
  await sleep(200);
  v = await page.eval(view);
  check(v.results && v.resultsText.includes("女王死亡") && v.resultsText.includes("36"), "點成績顯示終局成績（" + v.resultsText.slice(0, 50) + "…）");
  await page.click("#results-close");
  await page.eval(`window.confirm = () => true; document.querySelector('.slot-card[data-slot="1"] [data-action="delete"]').click(); true`);
  await sleep(300);
  v = await page.eval(view);
  check(v.slot1 === null && v.actions1.join(",") === "new,import", "刪除後槽 1 為空槽");
  check(v.backup1 === raw14, "刪除終局不會刪掉 v14 備份");
  return { passed, failed };
};
