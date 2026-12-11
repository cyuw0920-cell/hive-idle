// GAME-037 owner acceptance: empty slots, new-game across slots, and deleting the slot in play.
"use strict";
const path = require("node:path");
const { sleep } = require("./cdp.cjs");

const actionsOf = (slot) => `(() => {
  const card = document.querySelector('.slot-card[data-slot="${slot}"]');
  const alert = document.getElementById("save-alert");
  return {
    open: !document.getElementById("records-modal").hidden,
    actions: card ? [...card.querySelectorAll("[data-action], .slot-import-label")].map((node) => node.getAttribute("data-action") || "import") : [],
    meta: card ? card.querySelector(".slot-meta").textContent : "",
    locked: !alert.hidden,
    reason: alert.title,
    status: document.getElementById("save-status").textContent,
    name: document.getElementById("save-slot-name").textContent,
    slot1: localStorage.getItem("hive-idle.save.1"),
    slot2: localStorage.getItem("hive-idle.save.2"),
    legacy: localStorage.getItem("hive-idle.save"),
  };
})()`;

module.exports = async function recordsCheck({ page, origin, root }) {
  const passed = [];
  const failed = [];
  const check = (ok, line) => (ok ? passed : failed).push(line);
  const saves = require(path.join(root, "src/save.js"));
  const colony = require(path.join(root, "src/colony.js"));
  const legacyRaw = saves.write(colony.initialState(42), 1_700_000_000_000);

  async function openRecords() {
    await page.click("#records-open");
    await sleep(200);
  }

  await page.viewport(1440, 900, false);
  await page.goto(origin + "/index.html");
  await sleep(600);
  let view = await page.eval(actionsOf(1));
  check(view.open, "新瀏覽器直接打開遊戲紀錄");
  for (const slot of [1, 2, 3]) {
    const slotView = await page.eval(actionsOf(slot));
    check(slotView.actions.join(",") === "new,import", "空槽 " + slot + " 只有新遊戲／匯入（" + slotView.actions.join(",") + "）");
    check(!slotView.meta.includes("目前使用中"), "空槽 " + slot + " 不是目前使用中");
  }

  await page.eval(`document.querySelector('.slot-card[data-slot="1"] [data-action="new"]').click()`);
  await sleep(300);
  view = await page.eval(actionsOf(1));
  check(!view.open && !view.locked && /^已存檔 \d\d:\d\d:\d\d$/.test(view.status), "槽 1 新遊戲後可存、未誤鎖（" + view.status + " / " + view.reason + "）");
  check(view.name === "遊戲紀錄 1" && view.slot1 && !view.slot2, "槽 1 新遊戲寫入槽 1，沒有寫入槽 2");

  await openRecords();
  await page.eval(`document.querySelector('.slot-card[data-slot="2"] [data-action="new"]').click()`);
  await sleep(300);
  view = await page.eval(actionsOf(2));
  check(!view.locked && /^已存檔 /.test(view.status), "從槽 1 在空槽 2 開新遊戲沒有誤判跨分頁（" + view.reason + "）");
  check(view.slot1 && view.slot2 && view.name === "遊戲紀錄 2", "新遊戲後正在使用槽 2，槽 1 仍在");

  await openRecords();
  await page.click(".slot-card[data-slot='1'] .slot-meta");
  await sleep(250);
  view = await page.eval(actionsOf(2));
  check(view.open && view.name === "遊戲紀錄 2" && view.meta.startsWith("目前使用中"), "點紀錄卡片其他位置不會切換");
  await page.click(".slot-card[data-slot='1'] [data-action='switch']");
  await sleep(300);
  view = await page.eval(actionsOf(1));
  check(!view.open && view.name === "遊戲紀錄 1", "按下切換才換到槽 1");
  await openRecords();
  await page.click(".slot-card[data-slot='2'] [data-action='switch']");
  await sleep(300);
  await openRecords();
  const using = await page.eval(actionsOf(2));
  check(using.meta.startsWith("目前使用中"), "管理視窗把槽 2 標成目前使用中");
  check((await page.eval(actionsOf(1))).actions.includes("export"), "有存檔的槽仍可匯出");
  await page.eval(`window.confirm = () => true; document.querySelector('.slot-card[data-slot="2"] [data-action="delete"]').click(); true`);
  await sleep(200);
  view = await page.eval(actionsOf(2));
  check(view.open && view.actions.join(",") === "new,import" && view.slot2 === null, "刪除使用中的槽 2 後視窗仍開著且槽 2 已空");
  check(await page.eval(`document.getElementById("game").classList.contains("no-record") && getComputedStyle(document.querySelector(".world")).visibility === "hidden"`), "刪除使用中的槽後背景不再是可遊玩的蜂群");
  check(view.status === "尚未選擇紀錄" && view.slot1, "刪除使用中的槽後停止寫入，槽 1 還在");
  await page.eval(`document.getElementById("save-now").click(); true`);
  await sleep(5600);
  view = await page.eval(actionsOf(2));
  check(view.slot2 === null, "關閉自動存檔週期後，已刪除的使用中槽沒有被寫回去");

  await page.click("#records-close");
  await sleep(150);
  check(await page.eval(`!document.getElementById("no-record").hidden && document.querySelector(".no-record-title").textContent === "尚未選擇紀錄"`), "關掉管理視窗後仍顯示尚未選擇紀錄");
  check(await page.eval(`getComputedStyle(document.querySelector(".world")).visibility === "hidden"`), "關掉管理視窗後蜂群仍然不可見");
  await openRecords();
  view = await page.eval(actionsOf(2));
  check(view.actions.join(",") === "new,import", "關掉再開，槽 2 仍然是空槽");

  await page.eval(`localStorage.clear(); localStorage.setItem("hive-idle.save", ${JSON.stringify(legacyRaw)}); true`);
  await page.reload();
  await sleep(600);
  view = await page.eval(actionsOf(1));
  check(!view.open && view.slot1 && view.legacy === null && !view.locked, "舊單檔遷入槽 1 並封存，開局沒有誤鎖");
  await openRecords();
  check((await page.eval(actionsOf(2))).actions.join(",") === "new,import", "遷移後槽 2 仍是空槽");
  await page.eval(`window.confirm = () => true; document.querySelector('.slot-card[data-slot="1"] [data-action="delete"]').click(); true`);
  await sleep(200);
  await page.reload();
  await sleep(600);
  view = await page.eval(actionsOf(1));
  check(view.open && view.actions.join(",") === "new,import" && view.slot1 === null && view.legacy === null, "刪除遷移後的槽 1，重新整理不會把舊蜂群救回");
  check(await page.eval(`document.getElementById("game").classList.contains("no-record") && getComputedStyle(document.querySelector(".world")).visibility === "hidden"`), "重新整理後仍是尚未選擇，背景沒有蜂群");

  await page.viewport(390, 844, true);
  await page.goto(origin + "/index.html");
  await sleep(500);
  check((await page.eval(actionsOf(3))).actions.join(",") === "new,import", "手機寬度的空槽也只有新遊戲／匯入");
  return { passed, failed };
};
