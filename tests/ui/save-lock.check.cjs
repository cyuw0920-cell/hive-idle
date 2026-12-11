// GAME-032 R6: saving must stay unlocked when one tab reloads or reopens the game (the GAME-031 false lock),
// and a real second tab that writes a newer save must still lock the older tab without being overwritten.
// See engineering-meetings/GAME-031-重新載入誤判跨分頁存檔衝突.md.
"use strict";
const { sleep } = require("./cdp.cjs");

const key = "hive-idle.save.1";
const reloads = 5;
const reopens = 3;
const settleMs = 1500;
const layouts = [
  { name: "寬版 1440×900", width: 1440, height: 900, mobile: false },
  { name: "窄版 390×844", width: 390, height: 844, mobile: true },
];

// Records every write of the save in this document, before the game's own scripts run.
const spy = `(() => {
  const original = Storage.prototype.setItem;
  const writes = globalThis.__saveWrites = [];
  Storage.prototype.setItem = function (name, value) {
    if (name === ${JSON.stringify(key)}) writes.push({ at: Date.now(), value });
    return original.call(this, name, value);
  };
})()`;

const status = `(() => {
  const alert = document.getElementById("save-alert");
  return { locked: !alert.hidden, reason: alert.title, line: document.getElementById("save-status").textContent,
    writes: globalThis.__saveWrites.length };
})()`;

// Saves through the game's own 立即存檔 action and reports whether that write reached storage.
const saveNow = `(() => {
  const before = globalThis.__saveWrites.length;
  document.getElementById("save-now").click();
  const last = globalThis.__saveWrites.at(-1);
  return { wrote: globalThis.__saveWrites.length > before, stored: !!last && localStorage.getItem(${JSON.stringify(key)}) === last.value };
})()`;

async function ensurePlaying(page) {
  const picking = await page.eval(`!document.getElementById("records-modal").hidden`);
  if (!picking) return;
  await page.eval(`document.querySelector('#records-list [data-action="new"]').click()`);
  await sleep(300);
}

function overlap(a, b) {
  const w = Math.min(a.r, b.r) - Math.max(a.x, b.x);
  const h = Math.min(a.b, b.b) - Math.max(a.y, b.y);
  return w > 0.5 && h > 0.5;
}

module.exports = async function saveLock({ page, origin }) {
  const passed = [];
  const failed = [];
  const url = origin + "/cached/index.html";
  await page.beforeLoad(spy);

  // 1. One tab, cached resources: reload and reopen many times. Every load must stay writable.
  for (const layout of layouts) {
    await page.viewport(layout.width, layout.height, layout.mobile);
    await page.goto(url);
    await sleep(settleMs);
    await ensurePlaying(page);
    const steps = [...Array(reloads)].map((_, i) => ["重新整理", i + 1]).concat([...Array(reopens)].map((_, i) => ["重新開啟", i + 1]));
    for (const [kind, round] of steps) {
      if (kind === "重新整理") await page.reload();
      else await page.goto(url);
      await sleep(settleMs);
      const label = `單分頁（快取）· ${layout.name} · ${kind}第 ${round} 次`;
      const problems = [];
      const state = await page.eval(status);
      if (state.locked) problems.push("顯示「無法存檔」（" + state.reason + "）");
      const save = await page.eval(saveNow);
      if (!save.wrote || !save.stored) problems.push("立即存檔沒有寫入儲存區");
      if (!/^已存檔 \d\d:\d\d:\d\d$/.test(await page.eval(`document.getElementById("save-status").textContent`))) problems.push("存檔狀態不是「已存檔 HH:MM:SS」");
      if (round === 1 && kind === "重新整理") {
        const boxes = await page.eval(`(() => {
          const r = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom }; };
          return { view: r(".view-dock"), save: r("#save-dock"), top: r("#topbar"), left: r("#left-panel"),
            label: document.getElementById("save-now").textContent, gear: document.getElementById("records-open").getAttribute("aria-label") };
        })()`);
        if (overlap(boxes.view, boxes.save)) problems.push("存檔區與視角按鈕重疊");
        if (overlap(boxes.top, boxes.save)) problems.push("存檔區與頂欄重疊");
        if (overlap(boxes.left, boxes.save)) problems.push("存檔區與樓層面板重疊");
        if (boxes.label !== "儲存") problems.push("手動儲存按鈕不是「儲存」");
        if (boxes.gear !== "遊戲紀錄") problems.push("齒輪不是遊戲紀錄入口");
      }
      (problems.length ? failed : passed).push(label + (problems.length ? "：" + problems.join("；") : ""));
    }
  }

  // 2. Two real tabs of the same origin share the save. The newer tab's writes lock the older tab,
  //    and the older tab must never overwrite them afterwards.
  await page.viewport(1440, 900, false);
  await page.goto(url);
  await sleep(settleMs);
  const tab = await page.newTab();
  try {
    await tab.beforeLoad(spy);
    await tab.viewport(1440, 900, false);
    await tab.goto(url);
    await sleep(settleMs);
    const label = "雙分頁 · 新分頁寫入較新存檔";
    const problems = [];
    const newer = await tab.eval(`globalThis.__saveWrites[0]?.at ?? null`);
    if (newer === null) problems.push("新分頁沒有寫入存檔，無法建立情境");
    const older = await page.eval(status);
    if (!older.locked) problems.push("舊分頁沒有顯示「無法存檔」");
    else if (!/另一分頁/.test(older.reason)) problems.push("舊分頁的鎖定原因不是另一分頁：" + older.reason);
    const fresh = await tab.eval(status);
    if (fresh.locked) problems.push("新分頁也被鎖定（" + fresh.reason + "）");
    // The older tab tries every way it saves: 立即存檔, page hide, and its 5-second autosave.
    await page.eval(`document.getElementById("save-now").click(); dispatchEvent(new Event("pagehide")); true`);
    if (!(await tab.eval(saveNow)).stored) problems.push("新分頁的立即存檔沒有寫入");
    await sleep(5600);
    await page.eval(`document.getElementById("save-now").click(); dispatchEvent(new Event("pagehide")); true`);
    const late = await page.eval(`globalThis.__saveWrites.filter((write) => write.at >= ${newer ?? 0}).length`);
    if (late) problems.push("舊分頁在新分頁寫入後又寫了 " + late + " 次存檔");
    const final = await tab.eval(`localStorage.getItem(${JSON.stringify(key)}) === globalThis.__saveWrites.at(-1).value`);
    if (!final) problems.push("儲存區最後的存檔不是新分頁寫入的版本");
    if ((await page.eval(status)).locked !== true) problems.push("舊分頁之後解除了鎖定");
    if (tab.errors.length) problems.push("新分頁頁面例外：" + tab.errors.join("；"));
    (problems.length ? failed : passed).push(label + (problems.length ? "：" + problems.join("；") : "：舊分頁鎖定並顯示「無法存檔」，沒有覆寫新存檔"));
  } finally {
    await tab.close();
  }
  return { passed, failed };
};
