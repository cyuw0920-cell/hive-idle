(() => {
  "use strict";

  const { settings, initialState, advanceElapsed } = Colony;
  const saves = HiveSaves;
  const byId = (id) => document.getElementById(id);
  const ui = {
    status: byId("save-status"), alert: byId("save-alert"), reload: byId("save-reload"), save: byId("save-now"), nectar: byId("nectar"), stock: byId("storage-summary"), bees: byId("bees"),
    cells: byId("cells"), activity: byId("activity"), weather: byId("weather-status"), log: byId("log"),
    exportSave: byId("export-save"), importFile: byId("import-file"),
    importStatus: byId("import-status"), applyImport: byId("apply-import"),
  };
  const game = byId("game");
  const gameTime = byId("game-time");
  const speedButtons = [...document.querySelectorAll(".speed[data-speed]")];
  const worldCanvas = byId("meadow");
  const worldContext = worldCanvas.getContext("2d");
  const worldSize = { width: settings.width, height: settings.height };
  let viewportMap = { scale: 1, x: 0, y: 0 };
  // The 2D environment covers one world size on every side of the frame (meadow.js drawBackground mirrors the
  // meadow 3×3). GAME-032 R5: the camera keeps the screen inside it, also on tall phone screens.
  const environmentCover = { left: -worldSize.width, top: -worldSize.height, right: 2 * worldSize.width, bottom: 2 * worldSize.height };
  const camera = WorldCamera.attach(worldCanvas, inspectPoint, () => viewportMap, worldSize, environmentCover, () => stopTracking());
  const renderMeadow = Meadow.create(worldCanvas);
  const renderSlice = HiveSlice.create(worldCanvas, HiveContents.draw);
  const levelSummary = byId("layer-summary");
  const floorList = byId("floor-list");
  const cellTitle = byId("cell-title");
  const cellDetails = byId("cell-details");
  const centerButton = byId("center-view");
  const trackButton = byId("track-target");
  // GAME-034: one selection for anything the player can pick: { kind: "cell", index } | { kind: "bee", id } |
  // { kind: "queen" }. Selecting never starts tracking; tracking (session only, never saved) follows a selected bee.
  let selection = null;
  let tracking = null;
  // What this frame drew, in world coordinates, so a tap hits the bee where the player actually saw it.
  let drawnBees = [];
  const selectedCell = () => selection?.kind === "cell" ? selection.index : -1;
  const targetId = (target) => target?.kind === "queen" ? "queen" : target?.kind === "bee" ? target.id : null;
  const keepIds = () => new Set([targetId(selection), targetId(tracking)].filter((id) => typeof id === "number"));
  const layerViews = {
    surface: { describe: () => "花田與外勤工蜂" },
    hive: { describe: (entry) => "蜂巢剖面 · " + entry.cells.length + " 格",
      draw: (entry) => {
        renderSlice(entry.cells, state, state.hive3d.cells[selectedCell()]);
        drawnBees = HiveInterior.draw(worldContext, state, entry.sourceLayer, state.pendingMs / settings.stepMs,
          { keep: keepIds(), selected: targetId(selection) });
      } },
  };
  let levels = [WorldLevels.surface];
  let selectedLevel = WorldLevels.surface;
  let levelCells;
  let levelCount = -1;
  const viewButtons = { meadow: byId("view-2d"), hive: byId("view-3d") };
  const viewFields = { meadow: byId("field-2d"), hive: byId("field-3d") };
  let view = null;
  let hiveView;
  let hiveAvailable = true;
  const clock = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const session = saves.createSlotSession();
  let state = initialState(crypto.getRandomValues(new Uint32Array(1))[0]);
  let offlineNote = "";
  let lastEvent;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const glideMs = reducedMotion ? 0 : 400;

  function lockSave(message) {
    session.lock(message);
    if (ui.save) ui.save.disabled = true;
    if (ui.importFile) ui.importFile.disabled = true;
    if (ui.applyImport) ui.applyImport.hidden = true;
    ui.alert.hidden = false;
    ui.alert.title = message;
    ui.reload.setAttribute("aria-label", "重新整理頁面（" + message + "）");
    ui.reload.title = "重新整理頁面：" + message;
  }

  function updateSlotNameDisplay() {
    const nameEl = byId("save-slot-name");
    if (!nameEl) return;
    if (session.activeSlot == null) {
      nameEl.textContent = "尚未選擇";
      return;
    }
    const names = saves.getSlotNames();
    nameEl.textContent = names[session.activeSlot] || ("遊戲紀錄 " + session.activeSlot);
  }

  function refreshSaveChrome() {
    if (ui.save) ui.save.disabled = !(session.writable && session.activeSlot != null);
    updateSlotNameDisplay();
  }

  let bootResult = null;
  try {
    bootResult = session.boot();
    if (bootResult.kind === "ready") {
      state = bootResult.save.state;
      const offline = saves.catchUp(bootResult.save, Date.now(), bootResult.sourceVersion);
      if (offline.ticks * settings.stepMs >= 10_000) {
        offlineNote = "離開期間帶回 " + offline.delivered + " 滴花蜜" +
          (offline.capped ? "（最多計算 20 分鐘）。" : "。");
      }
      if (bootResult.save.savedAt) ui.status.textContent = "已存檔 " + clock.format(bootResult.save.savedAt);
    } else if (!session.writable) {
      lockSave(session.lockReason || "存檔無法讀取，已保留原始資料");
    } else {
      ui.status.textContent = "尚未選擇紀錄";
    }
  } catch {
    bootResult = { kind: "unavailable" };
    lockSave("瀏覽器儲存不可用");
  }
  refreshSaveChrome();

  function persist(snapshot = state) {
    const now = Date.now();
    const ok = session.persist(snapshot, now);
    if (!session.writable && session.lockReason) lockSave(session.lockReason);
    else if (ok) ui.status.textContent = "已存檔 " + clock.format(now);
    refreshSaveChrome();
    return ok;
  }

  // ---- Game Records Modal Management ----
  const recordsModal = byId("records-modal");
  const recordsOpen = byId("records-open");
  const recordsClose = byId("records-close");
  const recordsList = byId("records-list");

  function setRecordsMessage(text) {
    const el = byId("records-status");
    if (el) el.textContent = text || "";
  }

  function renderRecordsModal() {
    if (!recordsList) return;
    const names = saves.getSlotNames();
    let html = "";
    for (let slot = 1; slot <= 3; slot++) {
      const load = saves.readSlot(slot);
      const controls = saves.slotControls(load.kind);
      const isActive = slot === session.activeSlot;
      const name = names[slot] || ("遊戲紀錄 " + slot);
      const allowWrite = session.writable;
      const stored = localStorage.getItem(saves.slotKey(slot));
      let statusDesc = "空白槽";
      let metaDesc = "";
      if (load.kind === "ready") {
        const timeStr = load.save.savedAt ? clock.format(load.save.savedAt) : "";
        statusDesc = isActive ? "目前使用中" : "已有存檔";
        metaDesc = `工蜂 ${load.save.state.bees.length} · 巢格 ${load.save.state.cells.length} · ${timeStr}`;
      } else if (load.kind === "ended") {
        const ended = load.save.state.ended;
        statusDesc = "已結束";
        metaDesc = `存活 ${ageText(ended.ageDays)} · 最高 ${ended.peakPopulation ?? "—"} 隻 · 巢格 ${ended.finalCells}`;
      } else if (load.kind === "invalid") {
        statusDesc = "存檔無法讀取";
      } else if (load.kind === "future") {
        statusDesc = "存檔版本較新";
      }
      const title = controls.rename
        ? `槽位 ${slot}：<input type="text" class="slot-name-input" data-rename-slot="${slot}" value="${escapeHtml(name)}"${allowWrite ? "" : " disabled"}>`
        : `槽位 ${slot}`;
      const button = (action, label, enabled) =>
        `<button type="button" data-action="${action}" data-slot="${slot}"${enabled ? "" : " disabled"}>${label}</button>`;
      const actions = [];
      if (controls.rename) actions.push(button("rename", "改名", allowWrite));
      if (controls.export) actions.push(button("export", "匯出", true));
      if (controls.switch && !isActive) actions.push(button("switch", "切換", allowWrite));
      if (controls.results) actions.push(button("results", "成績", true));
      if (controls.newGame) actions.push(button("new", "新遊戲", allowWrite));
      if (controls.import) {
        actions.push(`<label class="slot-import-label">匯入<input type="file" class="slot-file-input" data-import-slot="${slot}" accept=".json,application/json"${allowWrite ? "" : " disabled"}></label>`);
      }
      if (controls.delete && stored !== null) actions.push(button("delete", "刪除", allowWrite));
      html += `
        <div class="slot-card ${isActive ? "active" : ""}" data-slot="${slot}">
          <div class="slot-card-header">
            <div>
              <span class="slot-title">${title}</span>
              <div class="slot-meta">${statusDesc}${metaDesc ? "｜ " + metaDesc : ""}</div>
            </div>
            <div class="slot-actions">${actions.join("")}</div>
          </div>
        </div>
      `;
    }
    recordsList.innerHTML = html;
  }

  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function showRecordGate(openModal) {
    game.classList.add("no-record");
    const gate = byId("no-record");
    if (gate) gate.hidden = false;
    refreshSaveChrome();
    if (openModal && recordsModal) {
      renderRecordsModal();
      recordsModal.hidden = false;
    }
  }

  function hideRecordGate() {
    game.classList.remove("no-record");
    const gate = byId("no-record");
    if (gate) gate.hidden = true;
  }

  function beginPlaying(next) {
    state = next;
    offlineNote = "";
    selection = null;
    stopTracking();
    lastEvent = undefined;
    lastFrame = performance.now();
    hideRecordGate();
    refreshSaveChrome();
    refreshPanel();
  }

  function enterLoaded(save, sourceVersion) {
    state = save.state;
    const offline = saves.catchUp(save, Date.now(), sourceVersion);
    offlineNote = "";
    if (offline.ticks * settings.stepMs >= 10_000) {
      offlineNote = "離開期間帶回 " + offline.delivered + " 滴花蜜" +
        (offline.capped ? "（最多計算 20 分鐘）。" : "。");
    }
    selection = null;
    stopTracking();
    lastEvent = undefined;
    lastFrame = performance.now();
    hideRecordGate();
    persist(state);
    refreshPanel();
  }

  function switchSlot(slot) {
    if (slot === session.activeSlot) return;
    if (session.activeSlot != null && !persist(state)) {
      renderRecordsModal();
      return;
    }
    const result = session.switchTo(slot);
    if (!result.ok || result.same) {
      setRecordsMessage("無法切換到這個紀錄。");
      renderRecordsModal();
      return;
    }
    enterLoaded(result.save, result.sourceVersion);
    if (recordsModal) recordsModal.hidden = true;
  }

  function startSlot(slot) {
    const next = initialState(crypto.getRandomValues(new Uint32Array(1))[0]);
    const result = session.newGame(slot, state, next, Date.now());
    if (!result.ok) {
      if (!session.writable && session.lockReason) lockSave(session.lockReason);
      setRecordsMessage(result.reason === "occupied" ? "這個紀錄槽已經有進度，未建立新遊戲。" : "新遊戲沒有建立。");
      renderRecordsModal();
      return;
    }
    beginPlaying(next);
    ui.status.textContent = "已存檔 " + clock.format(result.savedAt);
    if (recordsModal) recordsModal.hidden = true;
  }

  if (recordsOpen) {
    recordsOpen.addEventListener("click", () => {
      if (session.activeSlot != null) persist();
      setRecordsMessage("");
      renderRecordsModal();
      if (recordsModal) recordsModal.hidden = false;
    });
  }

  if (recordsClose) {
    recordsClose.addEventListener("click", () => {
      if (recordsModal) recordsModal.hidden = true;
    });
  }

  if (recordsList) {
    recordsList.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const action = btn.getAttribute("data-action");
      const slot = parseInt(btn.getAttribute("data-slot"), 10);
      if (!slot || btn.disabled) return;

      if (action === "rename") {
        const input = recordsList.querySelector(`input[data-rename-slot="${slot}"]`);
        const renamed = input && session.rename(slot, input.value);
        if (!renamed || !renamed.ok) setRecordsMessage("這個紀錄不能改名。");
        updateSlotNameDisplay();
        renderRecordsModal();
      } else if (action === "switch") {
        switchSlot(slot);
      } else if (action === "new") {
        startSlot(slot);
      } else if (action === "results") {
        const load = saves.readSlot(slot);
        if (load.kind === "ended") showResults(load.save.state.ended, (saves.getSlotNames()[slot] || ("遊戲紀錄 " + slot)));
      } else if (action === "export") {
        const load = saves.readSlot(slot);
        if (load.kind === "ready") {
          const names = saves.getSlotNames();
          const slotName = names[slot] || ("hive-idle-slot-" + slot);
          const blob = new Blob([saves.write(load.save.state, load.save.savedAt)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = slotName + ".json";
          a.click();
          URL.revokeObjectURL(url);
        }
      } else if (action === "delete") {
        const names = saves.getSlotNames();
        const label = names[slot] || ("遊戲紀錄 " + slot);
        const expected = localStorage.getItem(saves.slotKey(slot));
        if (!confirm("確認刪除「" + label + "」？刪除後無法復原。")) return;
        const result = session.deleteRecord(slot, expected);
        if (!result.ok) {
          setRecordsMessage("這份紀錄剛剛改變了，未刪除。");
          renderRecordsModal();
          return;
        }
        if (result.clearedActive) {
          ui.status.textContent = "尚未選擇紀錄";
          showRecordGate(false);
        }
        refreshSaveChrome();
        setRecordsMessage("已刪除「" + label + "」。請選擇其他紀錄，或在空槽建立、匯入。");
        renderRecordsModal();
      }
    });

    recordsList.addEventListener("change", (e) => {
      const input = e.target.closest("input[type=file]");
      if (!input) return;
      const slot = parseInt(input.getAttribute("data-import-slot"), 10);
      if (!slot) return;
      const file = input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        const raw = evt.target.result;
        const load = saves.read(raw);
        if (load.kind === "ready") {
          const imported = session.importToEmpty(slot, load.save.state, load.save.savedAt || Date.now());
          if (imported.ok) {
            setRecordsMessage("已匯入這個空槽。目前遊玩的紀錄沒有切換。");
            renderRecordsModal();
          } else {
            alert("目標槽位已被占用，無法匯入");
            renderRecordsModal();
          }
        } else {
          alert("匯入失敗：存檔無效或格式不支援");
        }
        input.value = "";
      };
      reader.readAsText(file);
    });
  }

  if (byId("no-record-open")) {
    byId("no-record-open").addEventListener("click", () => {
      setRecordsMessage("");
      renderRecordsModal();
      if (recordsModal) recordsModal.hidden = false;
    });
  }

  if (bootResult && bootResult.kind === "none") showRecordGate(true);

  // ---- Selection details (GAME-034「選取詳情」; GAME-031 R8 cell text comes from HudSummary.cellInfo) ----

  function showSelection() {
    let info = HudSummary.selectionInfo(state, selection, settings.stepMs);
    if (selection?.kind === "cell" && !selectedLevel.cells?.includes(state.hive3d.cells[selection.index])) info = null;
    if (!info && selection && selection.kind !== "cell") {
      // The selected bee died or left: clear quietly, and stop tracking it (the camera stays where it is).
      selection = null;
      stopTracking();
    }
    const creature = selection && selection.kind !== "cell";
    if (trackButton.hidden === !!creature) trackButton.hidden = !creature;
    const pressed = String(!!tracking && targetId(tracking) === targetId(selection));
    if (trackButton.getAttribute("aria-pressed") !== pressed) trackButton.setAttribute("aria-pressed", pressed);
    if (!info) {
      const hint = selectedLevel.kind === "hive" ? "點選蜜蜂或巢房查看詳情" : "點選蜜蜂查看詳情；巢房請切換到蜂巢樓層";
      if (cellTitle.textContent !== hint) cellTitle.textContent = hint;
      if (cellDetails.textContent) cellDetails.textContent = "";
      return;
    }
    if (cellTitle.textContent !== info.title) cellTitle.textContent = info.title;
    if (cellDetails.textContent !== info.details) cellDetails.textContent = info.details;
  }

  function select(next) {
    selection = next;
    showSelection();
  }

  // Bees before cells. The tap area is a little bigger than the drawn bee and never under ~20 CSS px, for touch.
  function pickBee(point) {
    const { zoom } = camera.transform();
    const cssPerWorld = zoom * viewportMap.scale * worldCanvas.clientWidth / Math.max(1, worldCanvas.width);
    const reach = Math.max(16, 20 / Math.max(1e-6, cssPerWorld));
    let best = null;
    for (const mark of drawnBees) {
      const gap = Math.hypot(mark.x - point.x, mark.y - point.y);
      // The queen is drawn on top and larger: a tap on her body is hers even with workers crowding round.
      if (mark.queen && gap <= 15) return mark;
      if (gap <= reach && (!best || gap < best.gap)) best = { mark, gap };
    }
    return best?.mark ?? null;
  }

  // Any tap on the 2D view ends tracking (GAME-034, tracking plan §2.3), then picks as usual.
  function inspectPoint(point) {
    stopTracking();
    const bee = pickBee(point);
    if (bee) {
      select(bee.queen ? { kind: "queen" } : { kind: "bee", id: bee.id });
      return;
    }
    if (selectedLevel.kind !== "hive") return;
    const cell = WorldLevels.pick(selectedLevel.cells, point);
    if (cell) select({ kind: "cell", index: state.hive3d.cells.indexOf(cell) });
  }

  // ---- Tracking (GAME-034): 2D only, never changes where a bee goes, never saved ----

  function locateTarget(target, fraction, now) {
    if (target.kind === "queen") {
      const mark = HiveInterior.locate(state, "queen", fraction);
      return mark && { level: "hive:" + mark.layer, x: mark.x, y: mark.y };
    }
    const bee = state.bees.find((item) => item.id === target.id);
    if (!bee) return null;
    // GAME-036: a bee asleep indoors is found in the hive; one asleep out in the field on the surface.
    const indoorSleep = bee.phase === "sleep" && !Colony.sleepsOutside(bee);
    if (indoorSleep || ["rest", "fan", "haul", "unload", "receive", "leave", "store"].includes(bee.phase)) {
      const mark = HiveInterior.locate(state, target.id, fraction);
      if (mark) return { level: "hive:" + mark.layer, x: mark.x, y: mark.y };
      // GAME-035: halfway through an entrance the bee is on the surface side; look there before giving up.
      if (bee.phase !== "leave" && bee.phase !== "store") return null;
    }
    const flying = Meadow.workers(state, fraction, now).find((mark) => mark.id === target.id);
    return flying && { level: "surface", x: flying.x, y: flying.y };
  }

  function followTarget(now, fraction) {
    if (!tracking) return;
    const spot = locateTarget(tracking, fraction, now);
    // No usable position: stop quietly, keep the view (no toast, no log line).
    if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y) || !levels.some((entry) => entry.id === spot.level)) {
      stopTracking();
      return;
    }
    // Following the bee to another floor is not the player navigating, so it does not end tracking.
    if (spot.level !== selectedLevel.id) selectLevel(spot.level);
    camera.chase(spot.x, spot.y, now);
  }

  function startTracking() {
    if (!selection || selection.kind === "cell") return;
    if (tracking && targetId(tracking) === targetId(selection)) return;
    selectView("meadow");
    tracking = selection.kind === "queen" ? { kind: "queen" } : { kind: "bee", id: selection.id };
    showSelection();
  }

  function stopTracking() {
    if (!tracking) return;
    tracking = null;
    if (trackButton.getAttribute("aria-pressed") !== "false") trackButton.setAttribute("aria-pressed", "false");
  }

  // ---- Floors ----

  // Changing floor clears the selected cell: nothing is auto-picked (GAME-031 R8.3). Rebuilding the same
  // floor after an expansion keeps the selection while that cell is still on the floor.
  function selectLevel(id) {
    const sameFloor = selectedLevel.id === id;
    selectedLevel = levels.find((entry) => entry.id === id) ?? WorldLevels.surface;
    const layerView = layerViews[selectedLevel.kind];
    levelSummary.textContent = layerView?.describe(selectedLevel) ?? "此層目前無可用視圖";
    for (const row of floorList.children) row.classList.toggle("current", row.dataset.level === selectedLevel.id);
    // GAME-034: only a cell selection is cleared by changing floor; a selected bee or queen stays selected.
    if (selection?.kind === "cell") {
      const onFloor = selectedLevel.kind === "hive" && selectedLevel.cells.includes(state.hive3d.cells[selection.index]);
      if (!sameFloor || !onFloor) selection = null;
    }
    showSelection();
  }

  // Floor navigation: switch to 2D (keeping its zoom), show the floor and glide to its centre.
  function goToFloor(id) {
    stopTracking();
    selectView("meadow");
    selectLevel(id);
    const target = HudSummary.floorCenter(selectedLevel);
    camera.glideTo(target.x, target.y, glideMs);
  }

  // GAME-034: the crown quickly selects the queen and shows her once (the earlier one-time locate). It does not
  // start tracking. Pressed while already tracking her, it keeps tracking and leaves the camera alone.
  function findQueen() {
    if (tracking?.kind === "queen") {
      select({ kind: "queen" });
      return;
    }
    stopTracking();
    selectView("meadow");
    const mark = HiveInterior.locate(state, "queen", state.pendingMs / settings.stepMs);
    const cell = state.hive3d.cells[state.queen.cell];
    selectLevel(mark ? "hive:" + mark.layer : "hive:" + cell.layer);
    select({ kind: "queen" });
    const point = mark ?? Colony.cellCenter(cell);
    camera.focus(point.x, point.y);
  }

  function floorRow(entry) {
    const row = document.createElement("li");
    row.dataset.level = entry.id;
    const number = document.createElement("button");
    number.type = "button";
    number.className = "floor-go floor-number";
    number.textContent = entry.level;
    number.setAttribute("aria-label", "前往第 " + entry.level + " 層" + (entry.kind === "surface" ? "（地表）" : ""));
    if (entry.kind === "surface") {
      // GAME-031 R7: 0 plus a world icon; the word 地表 stays only in the accessible name.
      const icon = document.createElement("span");
      icon.className = "mark mark-surface";
      icon.setAttribute("aria-hidden", "true");
      number.append(icon);
      number.title = "地表";
    }
    // GAME-031 R6: presence icons only, no counts. The queen icon keeps the one-time queen locate.
    const queen = document.createElement("button");
    queen.type = "button";
    queen.className = "floor-queen mark mark-queen";
    queen.setAttribute("aria-label", "女王：選取女王");
    queen.title = "女王（點擊選取）";
    queen.hidden = true;
    const brood = document.createElement("button");
    brood.type = "button";
    brood.className = "floor-go floor-brood";
    brood.tabIndex = -1;
    brood.hidden = true;
    for (const key of ["egg", "larva", "capped"]) {
      const icon = document.createElement("span");
      icon.className = "mark mark-" + key;
      icon.dataset.mark = key;
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", HudSummary.markLabels[key]);
      icon.title = HudSummary.markLabels[key];
      icon.hidden = true;
      brood.append(icon);
    }
    row.append(number, queen, brood);
    return row;
  }

  function refreshFloors() {
    const rows = new Map([...floorList.children].map((row) => [row.dataset.level, row]));
    for (const summary of HudSummary.floors(state, levels)) {
      const row = rows.get(summary.entry.id);
      if (!row) continue;
      const [, queenButton, broodButton] = row.children;
      const present = new Set(HudSummary.marks(summary));
      if (queenButton.hidden === present.has("queen")) queenButton.hidden = !present.has("queen");
      let any = false;
      for (const icon of broodButton.children) {
        const shown = present.has(icon.dataset.mark);
        if (icon.hidden === shown) icon.hidden = !shown;
        any ||= shown;
      }
      if (broodButton.hidden === any) broodButton.hidden = !any;
    }
  }

  function refreshLevels() {
    const cells = state.hive3d.cells;
    if (cells === levelCells && cells.length === levelCount) return;
    levelCells = cells;
    levelCount = cells.length;
    levels = WorldLevels.list(cells);
    floorList.replaceChildren(...[...levels].reverse().map(floorRow));
    selectLevel(selectedLevel.id);
  }

  // ---- Activity (fixed slots: three states, then the jobs inside 工作中) ----

  const activityCells = new Map();
  ui.activity.replaceChildren(...HudSummary.activitySlots.map(([key, label]) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const count = document.createElement("strong");
    name.textContent = label;
    count.textContent = "0";
    item.append(name, count);
    if (HudSummary.stateSlots.some(([state]) => state === key)) item.className = "activity-state";
    activityCells.set(key, count);
    return item;
  }));

  function refreshPanel() {
    refreshLevels();
    // GAME-031 R3: the formal world calendar (year/month/day hidden at 0, hour always, no minutes).
    const label = WorldTime.label(state.tick);
    if (gameTime.textContent !== label) gameTime.textContent = label;
    for (const button of speedButtons) {
      const pressed = String(Number(button.dataset.speed) === state.speed);
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    }
    const stock = HiveStorage.summary(state);
    const layCost = Nursery.cost(state);
    const buildCost = state.cells.length < Colony.maxCells ? Colony.expansionCost(state) : 0;
    ui.nectar.textContent = stock.total + "／" + stock.capacity;
    ui.stock.textContent = "花蜜 " + stock.fresh + " · 可支用蜂蜜 " + stock.honey
      + (buildCost ? " · 擴建需 " + buildCost + (stock.honey >= buildCost ? "" : "（蜂蜜不足）") : "")
      + " · 產卵需 " + layCost + (stock.honey >= layCost ? "" : "（蜂蜜不足）")
      + (state.legacyReserve ? " · 舊檔待搬 " + state.legacyReserve.toLocaleString("zh-TW") : "");
    showSelection();
    ui.cells.textContent = state.cells.length;
    ui.bees.textContent = state.bees.length;
    const phase = HiveWeather.phase(HiveWeather.position(state.tick, state.weatherStart));
    if (ui.weather.dataset.weather !== phase) {
      // GAME-031 R3.5: an icon; the name stays as text for screen readers and as the tooltip.
      ui.weather.dataset.weather = phase;
      ui.weather.title = HiveWeather.labels[phase];
      byId("weather-text").textContent = "天氣：" + HiveWeather.labels[phase];
    }
    for (const { key, count } of HudSummary.activity(state)) {
      const cell = activityCells.get(key);
      if (cell.textContent !== String(count)) cell.textContent = count;
    }
    refreshFloors();

    if (state.events[0] === lastEvent) return;
    lastEvent = state.events[0];
    // GAME-032 R4: the newest 10 lines (the offline note counts as one of them).
    const rows = state.events.slice(0, offlineNote ? 9 : 10).map((event) => {
      const row = document.createElement("li");
      const stamp = document.createElement("time");
      const seconds = Math.floor(event.tick * settings.stepMs / 1000);
      stamp.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
      row.append(stamp, event.text);
      return row;
    });
    if (offlineNote) {
      const row = document.createElement("li");
      row.textContent = offlineNote;
      rows.unshift(row);
    }
    ui.log.replaceChildren(...rows);
  }

  let lastFrame = performance.now();

  function update(now) {
    const elapsed = Math.min(Math.max(0, now - lastFrame), saves.offlineLimitMs);
    lastFrame = Math.max(lastFrame, now);
    if (session.activeSlot == null) return;
    if (advanceElapsed(state, elapsed)) refreshPanel();
    if (state.ended) finishColony();
  }

  // ---- GAME-039-0: Game Over ----
  // The legacy rules never end a colony (the queen cannot die), so under rulesVersion 1 nothing here runs in play.
  const resultsModal = byId("results-modal");
  // A declaration, not a const: the records cards use it while the page boots, before this point runs.
  function ageText(days) {
    return days == null ? "—" : (days >= 360 ? Math.floor(days / 360) + " 年 " : "") + (days % 360) + " 日";
  }
  const causes = { queen: "女王死亡", preview: "預覽（開發用，未存檔）" };

  function showResults(ended, name, note = "") {
    if (!resultsModal || !ended) return;
    const rows = [
      ["紀錄", name || "—"], ["結束原因", causes[ended.cause] || ended.cause], ["結束時間", WorldTime.label(ended.tick)],
      ["存活", ageText(ended.ageDays)], ["總出生蜜蜂數", ended.totalBorn ?? "—"], ["最高蜂群人口", ended.peakPopulation ?? "—"],
      ["最後工蜂數", ended.finalPopulation ?? "—"], ["最終蜂巢格數", ended.finalCells], ["擴建次數", ended.expansions],
    ];
    byId("results-list").innerHTML = rows.map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(String(value))}</dd>`).join("");
    byId("results-note").textContent = note;
    resultsModal.hidden = false;
  }
  byId("results-close")?.addEventListener("click", () => { resultsModal.hidden = true; });

  function finishColony() {
    const slot = session.activeSlot;
    if (slot == null) return;
    const name = saves.getSlotNames()[slot] || ("遊戲紀錄 " + slot);
    persist(state);
    session.retire();
    ui.status.textContent = "這一局已結束";
    showRecordGate(false);
    showResults(state.ended, name, "這份紀錄保留為終局成績，可以在遊戲紀錄裡查看或刪除。");
  }

  function saveNow() {
    update(performance.now());
    persist();
  }

  function exportSave() {
    update(performance.now());
    const now = new Date();
    const url = URL.createObjectURL(new Blob([saves.write(state, now.getTime())], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "hive-save-" + now.toISOString().slice(0, 10) + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  let importSelection = 0;
  let stagedSave = null;
  const maxImportBytes = 256 * 1024;

  async function previewImport() {
    const selection = ++importSelection;
    const file = ui.importFile.files[0];
    stagedSave = null;
    ui.applyImport.hidden = true;
    ui.importStatus.textContent = "";
    if (!file || !session.writable) return;
    if (file.size > maxImportBytes) {
      ui.importStatus.textContent = "檔案超過 256 KB，請選擇蜂巢放置匯出的存檔。";
      return;
    }
    try {
      const raw = await file.text();
      if (selection !== importSelection || !session.writable) return;
      const result = saves.read(raw);
      if (result.kind !== "ready") {
        ui.importStatus.textContent = result.kind === "future" || result.kind === "unsupported"
          ? "此存檔版本與目前遊戲不相容。"
          : "找不到有效的蜂巢放置存檔資料。";
        return;
      }
      stagedSave = result.save;
      const { cells, bees, legacyReserve } = stagedSave.state;
      const stock = HiveStorage.summary(stagedSave.state);
      const version = result.sourceVersion === stagedSave.saveVersion
        ? "v" + stagedSave.saveVersion : "v" + result.sourceVersion + " 可升級至 v" + stagedSave.saveVersion;
      ui.importStatus.textContent = "存檔 " + version + " · 蜂巢 " + cells.length +
        " 格、工蜂 " + bees.length + " 隻、巢房存量 " + stock.total + " 滴、水 " + Colony.waterStock(stagedSave.state) + " 滴"
        + (legacyReserve ? "、舊檔待搬 " + legacyReserve + " 滴" : "") + "。確認後將替換目前進度。";
      ui.applyImport.hidden = false;
    } catch {
      if (selection === importSelection && session.writable) ui.importStatus.textContent = "無法讀取所選檔案。";
    }
  }

  function applyImport() {
    if (!stagedSave || !session.writable) return;
    // Commit the validated snapshot through the same storage guard before changing the live colony.
    if (!persist(stagedSave.state)) {
      ui.importStatus.textContent = "匯入未完成，原有進度已保留。";
      return;
    }
    state = stagedSave.state;
    offlineNote = "";
    lastEvent = undefined;
    lastFrame = performance.now();
    stagedSave = null;
    ui.importFile.value = "";
    ui.applyImport.hidden = true;
    ui.importStatus.textContent = "匯入完成，已從備份進度繼續。";
    refreshPanel();
  }

  // ---- Views and cameras (session memory only; nothing is saved) ----

  function refreshCenter() {
    centerButton.disabled = view === "hive" && !hiveAvailable;
  }

  function selectView(next) {
    if (view === next) return;
    if (next === "hive") stopTracking();
    view = next;
    for (const [name, panel] of Object.entries(viewFields)) {
      const active = name === view;
      panel.hidden = !active;
      viewButtons[name].setAttribute("aria-pressed", active);
    }
    game.dataset.view = view;
    if (view === "hive") {
      hiveView ??= HiveView.create(byId("hive-view"), byId("hive-growth"), (available) => {
        hiveAvailable = available;
        refreshCenter();
      });
      hiveView.draw(state, state.pendingMs / settings.stepMs, performance.now());
    } else {
      hiveView?.hide();
      sizeWorldCanvas();
    }
    refreshCenter();
  }

  // The 2D canvas covers the viewport. The 900×500 world frame is scaled to fit and centred.
  function sizeWorldCanvas() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(worldCanvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(worldCanvas.clientHeight * dpr));
    if (worldCanvas.width !== width || worldCanvas.height !== height) {
      worldCanvas.width = width;
      worldCanvas.height = height;
    }
    const portrait = height > width;
    const scale = portrait ? width / (worldSize.width * 5 / 9) : Math.min(width / worldSize.width, height / worldSize.height);
    viewportMap = { scale, x: (width - worldSize.width * scale) / 2, y: (height - worldSize.height * scale) / 2 };
  }

  function frame(now) {
    update(now);
    const fraction = state.pendingMs / settings.stepMs;
    if (view === "hive") hiveView.draw(state, fraction, now);
    else {
      sizeWorldCanvas();
      followTarget(now, fraction);
      const { zoom, x, y } = camera.transform(now);
      const { scale, x: offsetX, y: offsetY } = viewportMap;
      worldContext.setTransform(1, 0, 0, 1, 0, 0);
      worldContext.fillStyle = "#edf0d8";
      worldContext.fillRect(0, 0, worldCanvas.width, worldCanvas.height);
      const world = [zoom * scale, 0, 0, zoom * scale, offsetX + x * scale, offsetY + y * scale];
      drawEnvironment(world, fraction, now, selectedLevel.kind === "surface");
      layerViews[selectedLevel.kind]?.draw?.(selectedLevel);
    }
    requestAnimationFrame(frame);
  }

  // GAME-031 R9: one shared 2D environment for every floor (grass, flowers, water; foraging bees on the
  // surface only), then the weather over the whole screen (GAME-028 screen-space fix). The floor's own
  // foreground is drawn afterwards, so hive cells stay clear while the environment behind them darkens.
  // Future environment visuals belong here.
  function drawEnvironment(world, fraction, now, surface) {
    worldContext.setTransform(...world);
    const flying = renderMeadow(state, fraction, now, surface);
    if (surface) drawnBees = flying;
    const { cover, rainfall } = HiveWeather.sample(state.tick, state.weatherStart, fraction);
    worldContext.setTransform(1, 0, 0, 1, 0, 0);
    worldContext.fillStyle = "rgba(42, 65, 92, " + (cover * .19 + rainfall * .08) + ")";
    worldContext.fillRect(0, 0, worldCanvas.width, worldCanvas.height);
    worldContext.setTransform(...world);
    const chosen = surface && selection?.kind === "bee" && flying.find((mark) => mark.id === selection.id);
    if (chosen) {
      worldContext.save();
      worldContext.strokeStyle = "#fffdf2";
      worldContext.lineWidth = 2.4;
      worldContext.setLineDash([5, 3]);
      worldContext.beginPath();
      worldContext.arc(chosen.x, chosen.y, 18, 0, Math.PI * 2);
      worldContext.stroke();
      worldContext.restore();
    }
  }

  // ---- HUD layout: panels, tabs and component placement (UI state is never saved) ----

  const compactQuery = matchMedia("(max-width: 760px), (max-height: 560px)");
  const components = { hive: byId("hive-info"), cell: byId("cell-info"), activity: ui.activity, system: byId("system"), save: byId("save-block") };

  function placeComponents() {
    const compact = compactQuery.matches;
    game.dataset.layout = compact ? "compact" : "wide";
    if (compact) {
      byId("pane-hive").append(components.hive);
      byId("pane-cell").append(components.cell);
      byId("pane-activity").append(components.activity);
      byId("system-tabs-home").append(components.system);
    } else {
      byId("hive-info-home").append(components.hive);
      byId("cell-info-home").append(components.cell);
      byId("activity-home").append(components.activity);
      byId("system-home").append(components.system);
      setSystemOpen(false);
    }
    // The round floor button is persistent only on narrow screens (GAME-032 R1).
    setPanel("left", !byId("left-panel").classList.contains("collapsed"));
  }

  const panelNames = { left: "樓層導航", right: "觀察日誌" };
  // GAME-032 R1: on narrow screens the round floor button stays visible and both opens and closes the panel.
  const persistentButton = (name) => name === "left" && game.dataset.layout === "compact";

  function setPanel(name, open) {
    const panel = byId(name + "-panel");
    const toggle = byId(name + "-toggle");
    const reopen = byId(name + "-reopen");
    panel.classList.toggle("collapsed", !open);
    panel.inert = !open;
    toggle.setAttribute("aria-expanded", String(open));
    reopen.hidden = open && !persistentButton(name);
    reopen.setAttribute("aria-expanded", String(open));
    const label = (open ? "收合" : "展開") + panelNames[name];
    reopen.setAttribute("aria-label", label);
    reopen.title = label;
  }

  function setSystemOpen(open) {
    byId("system").classList.toggle("open", open);
    byId("system-toggle").setAttribute("aria-expanded", String(open));
    game.classList.toggle("system-open", open);
  }

  function setImportOpen(open) {
    byId("import-panel").hidden = !open;
    byId("import-open").setAttribute("aria-expanded", String(open));
    if (open) ui.importFile.focus({ preventScroll: true });
  }

  const tabs = ["hive", "cell", "activity"];
  function selectTab(name, focus = false) {
    for (const tab of tabs) {
      const active = tab === name;
      const button = byId("tab-" + tab);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      byId("pane-" + tab).hidden = !active;
      if (active && focus) button.focus({ preventScroll: true });
    }
  }

  // Keep the narrow-screen side panels clear of the information tabs.
  new ResizeObserver(([entry]) => {
    game.style.setProperty("--tabs-height", Math.ceil(entry.target.getBoundingClientRect().height) + "px");
  }).observe(byId("info-tabs"));
  new ResizeObserver(([entry]) => {
    game.style.setProperty("--topbar-height", Math.ceil(entry.target.getBoundingClientRect().height) + "px");
  }).observe(byId("topbar"));
  // The floor list must stay below the save status in the top-left corner.
  new ResizeObserver(() => {
    const dock = byId("save-dock").getBoundingClientRect();
    game.style.setProperty("--save-bottom", Math.ceil(dock.height ? dock.bottom : 0) + "px");
  }).observe(byId("save-dock"));

  // ---- Events ----

  for (const [name, button] of Object.entries(viewButtons)) {
    button.addEventListener("click", () => selectView(name));
  }
  trackButton.addEventListener("click", startTracking);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") stopTracking();
  });
  centerButton.addEventListener("click", () => {
    stopTracking();
    if (view === "hive") hiveView?.reset();
    else camera.reset();
  });
  floorList.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    const row = button?.closest("li");
    if (!row) return;
    if (button.classList.contains("floor-queen")) findQueen();
    else goToFloor(row.dataset.level);
  });
  for (const button of speedButtons) {
    button.addEventListener("click", () => {
      const speed = Number(button.dataset.speed);
      if (!Colony.speeds.includes(speed) || speed === state.speed) return;
      update(performance.now());
      state.speed = speed;
      refreshPanel();
      persist();
    });
  }
  for (const name of ["left", "right"]) {
    byId(name + "-toggle").addEventListener("click", () => setPanel(name, false));
    byId(name + "-reopen").addEventListener("click", () => {
      if (!byId(name + "-panel").classList.contains("collapsed")) {
        setPanel(name, false);
        return;
      }
      setPanel(name, true);
      if (!persistentButton(name)) byId(name + "-toggle").focus({ preventScroll: true });
    });
  }
  // GAME-031 R4.4: reload straight away. Progress after the last successful save is lost (accepted by the owner).
  ui.reload.addEventListener("click", () => location.reload());
  for (const tab of tabs) byId("tab-" + tab).addEventListener("click", () => selectTab(tab));
  byId("info-tabs").querySelector(".tab-list").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const current = tabs.findIndex((tab) => byId("tab-" + tab).getAttribute("aria-selected") === "true");
    selectTab(tabs[(current + step + tabs.length) % tabs.length], true);
    event.preventDefault();
  });
  compactQuery.addEventListener("change", placeComponents);
  if (ui.save) {
    ui.save.addEventListener("click", saveNow);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveNow();
  });
  window.addEventListener("pagehide", saveNow);
  // Another tab wrote this slot: lock. Compare what storage holds now, not the event's own value (GAME-032 R6).
  // A late pagehide from this same document is not a conflict. Another tab's slot pointer, name list or legacy
  // key is not this tab's save, so those events must not lock it.
  window.addEventListener("storage", (event) => {
    session.noteExternal(event.key);
    if (!session.writable && session.lockReason) lockSave(session.lockReason);
  });

  placeComponents();
  selectTab("activity");
  refreshPanel();
  // GAME-030 R7.1: every load starts in 3D with its default camera; 2D keeps its own camera for the session.
  selectView("hive");
  if (bootResult && bootResult.kind === "ready") persist();
  // GAME-039-0: a catch-up that ended the colony (never under the legacy rules) ends it before play.
  if (bootResult && bootResult.kind === "ready" && state.ended) finishColony();
  // GAME-039-0 dev switch, not saved and not in the UI: ?terminalPreview=1 shows the results window for the
  // current colony as if it had ended now. It works on a copy; the game and its save are not touched.
  if (new URLSearchParams(location.search).get("terminalPreview") === "1") {
    const copy = structuredClone(state);
    Colony.endGame(copy, "preview");
    showResults(copy.ended, session.activeSlot != null ? (saves.getSlotNames()[session.activeSlot] || "遊戲紀錄 " + session.activeSlot) : "（沒有紀錄）",
      "開發預覽：這一局沒有結束，也沒有存檔。");
  }
  setInterval(saveNow, 5000);
  requestAnimationFrame(frame);
})();
