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
  const camera = WorldCamera.attach(worldCanvas, inspectPoint, () => viewportMap, worldSize, environmentCover);
  const renderMeadow = Meadow.create(worldCanvas);
  const renderSlice = HiveSlice.create(worldCanvas, HiveContents.draw);
  const levelSummary = byId("layer-summary");
  const floorList = byId("floor-list");
  const cellTitle = byId("cell-title");
  const cellDetails = byId("cell-details");
  const centerButton = byId("center-view");
  let selectedCell = -1;
  const layerViews = {
    surface: { describe: () => "花田與外勤工蜂" },
    hive: { describe: (entry) => "蜂巢剖面 · " + entry.cells.length + " 格",
      draw: (entry) => {
        renderSlice(entry.cells, state, state.hive3d.cells[selectedCell]);
        HiveInterior.draw(worldContext, state, entry.sourceLayer, state.pendingMs / settings.stepMs);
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
  let savedRaw = null;
  let writable = true;
  let state = initialState(crypto.getRandomValues(new Uint32Array(1))[0]);
  let offlineNote = "";
  let lastEvent;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const glideMs = reducedMotion ? 0 : 400;

  function lockSave(message) {
    writable = false;
    ui.save.disabled = true;
    ui.importFile.disabled = true;
    ui.applyImport.hidden = true;
    // GAME-031 R4: the 已存檔 line keeps the last successful save; a second line says 無法存檔 with a
    // reload button. The specific reason stays available to assistive technology and as a tooltip.
    ui.alert.hidden = false;
    ui.alert.title = message;
    ui.reload.setAttribute("aria-label", "重新整理頁面（" + message + "）");
    ui.reload.title = "重新整理頁面：" + message;
  }

  try {
    savedRaw = localStorage.getItem(saves.key);
    const load = saves.read(savedRaw);
    if (load.kind === "ready") {
      state = load.save.state;
      const offline = saves.catchUp(load.save, Date.now(), load.sourceVersion);
      if (offline.ticks * settings.stepMs >= 10_000) {
        offlineNote = "離開期間帶回 " + offline.delivered + " 滴花蜜" +
          (offline.capped ? "（最多計算 20 分鐘）。" : "。");
      }
    } else if (load.kind !== "empty") {
      lockSave(load.kind === "future" ? "存檔來自較新版本，已保留舊資料" : "存檔無法讀取，已保留原始資料");
    }
  } catch {
    lockSave("瀏覽器儲存不可用");
  }

  function persist(snapshot = state) {
    if (!writable) return false;
    try {
      if (localStorage.getItem(saves.key) !== savedRaw) {
        lockSave("另一分頁更新了存檔，請重新整理");
        return false;
      }
      const now = Date.now();
      const raw = saves.write(snapshot, now);
      localStorage.setItem(saves.key, raw);
      savedRaw = raw;
      ui.status.textContent = "已存檔 " + clock.format(now);
      return true;
    } catch {
      lockSave("存檔失敗，請檢查瀏覽器儲存設定");
      return false;
    }
  }

  // ---- Cell details: only by tapping a cell (GAME-031 R8); the text comes from HudSummary.cellInfo ----

  function showCell() {
    if (selectedCell < 0 || !selectedLevel.cells?.includes(state.hive3d.cells[selectedCell])) {
      const hint = selectedLevel.kind === "hive" ? "點選巢房查看資訊" : "切換到蜂巢樓層並點選巢房即可查看";
      if (cellTitle.textContent !== hint) cellTitle.textContent = hint;
      if (cellDetails.textContent) cellDetails.textContent = "";
      return;
    }
    const { title, details: body } = HudSummary.cellInfo(state, selectedCell, settings.stepMs);
    if (cellTitle.textContent !== title) cellTitle.textContent = title;
    if (cellDetails.textContent !== body) cellDetails.textContent = body;
  }

  function setCell(index) {
    selectedCell = index;
    showCell();
  }

  function inspectPoint(point) {
    if (selectedLevel.kind !== "hive") return;
    const cell = WorldLevels.pick(selectedLevel.cells, point);
    if (cell) setCell(state.hive3d.cells.indexOf(cell));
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
    const onFloor = selectedLevel.kind === "hive" && selectedLevel.cells.includes(state.hive3d.cells[selectedCell]);
    if (!sameFloor || !onFloor) selectedCell = -1;
    showCell();
  }

  // Floor navigation: switch to 2D (keeping its zoom), show the floor and glide to its centre.
  function goToFloor(id) {
    selectView("meadow");
    selectLevel(id);
    const target = HudSummary.floorCenter(selectedLevel);
    camera.glideTo(target.x, target.y, glideMs);
  }

  // The existing one-time queen locate (previously the「尋找女王」button).
  function findQueen() {
    selectView("meadow");
    const cell = state.hive3d.cells[state.queen.cell];
    selectLevel("hive:" + cell.layer);
    setCell(state.queen.cell);
    const point = Colony.cellCenter(cell);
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
    queen.setAttribute("aria-label", "女王：定位女王");
    queen.title = "女王（點擊定位）";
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

  // ---- Activity (8 fixed slots) ----

  const activityCells = new Map();
  ui.activity.replaceChildren(...HudSummary.activitySlots.map(([key, label]) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const count = document.createElement("strong");
    name.textContent = label;
    count.textContent = "0";
    item.append(name, count);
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
    showCell();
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
    if (advanceElapsed(state, elapsed)) refreshPanel();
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
    if (!file || !writable) return;
    if (file.size > maxImportBytes) {
      ui.importStatus.textContent = "檔案超過 256 KB，請選擇蜂巢放置匯出的存檔。";
      return;
    }
    try {
      const raw = await file.text();
      if (selection !== importSelection || !writable) return;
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
      if (selection === importSelection && writable) ui.importStatus.textContent = "無法讀取所選檔案。";
    }
  }

  function applyImport() {
    if (!stagedSave || !writable) return;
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
    renderMeadow(state, fraction, now, surface);
    const { cover, rainfall } = HiveWeather.sample(state.tick, state.weatherStart, fraction);
    worldContext.setTransform(1, 0, 0, 1, 0, 0);
    worldContext.fillStyle = "rgba(42, 65, 92, " + (cover * .19 + rainfall * .08) + ")";
    worldContext.fillRect(0, 0, worldCanvas.width, worldCanvas.height);
    worldContext.setTransform(...world);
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
  centerButton.addEventListener("click", () => {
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
  byId("system-toggle").addEventListener("click", () => setSystemOpen(!byId("system").classList.contains("open")));
  byId("import-open").addEventListener("click", () => setImportOpen(byId("import-panel").hidden));
  byId("import-close").addEventListener("click", () => {
    setImportOpen(false);
    byId("import-open").focus({ preventScroll: true });
  });
  for (const tab of tabs) byId("tab-" + tab).addEventListener("click", () => selectTab(tab));
  byId("info-tabs").querySelector(".tab-list").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const current = tabs.findIndex((tab) => byId("tab-" + tab).getAttribute("aria-selected") === "true");
    selectTab(tabs[(current + step + tabs.length) % tabs.length], true);
    event.preventDefault();
  });
  compactQuery.addEventListener("change", placeComponents);
  ui.save.addEventListener("click", saveNow);
  ui.exportSave.addEventListener("click", exportSave);
  ui.importFile.addEventListener("change", previewImport);
  ui.applyImport.addEventListener("click", applyImport);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveNow();
  });
  window.addEventListener("pagehide", saveNow);
  // Another tab wrote the save: lock. Compare what storage holds now, not the event's own value (GAME-032 R6):
  // after a reload, the previous page's last writes can reach the new page late, when storage already holds the
  // new page's own save. Those stale events are not a conflict; a real other tab leaves a different value.
  window.addEventListener("storage", (event) => {
    if (!writable || (event.key !== saves.key && event.key !== null)) return;
    let current;
    try {
      current = localStorage.getItem(saves.key);
    } catch {
      lockSave("瀏覽器儲存不可用");
      return;
    }
    if (current !== savedRaw) lockSave("另一分頁更新了存檔，請重新整理");
  });

  placeComponents();
  selectTab("activity");
  refreshPanel();
  // GAME-030 R7.1: every load starts in 3D with its default camera; 2D keeps its own camera for the session.
  selectView("hive");
  persist();
  setInterval(saveNow, 5000);
  requestAnimationFrame(frame);
})();
