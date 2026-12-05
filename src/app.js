(() => {
  "use strict";

  const { settings, initialState, advanceElapsed, ticksPerDay } = Colony;
  const saves = HiveSaves;
  const byId = (id) => document.getElementById(id);
  const ui = {
    status: byId("save-status"), save: byId("save-now"), nectar: byId("nectar"), stock: byId("storage-summary"), bees: byId("bees"),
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
  const camera = WorldCamera.attach(worldCanvas, inspectPoint, () => viewportMap, worldSize);
  const renderMeadow = Meadow.create(worldCanvas);
  const renderSlice = HiveSlice.create(worldCanvas, HiveContents.draw);
  const levelSummary = byId("layer-summary");
  const floorList = byId("floor-list");
  const cellSelect = byId("cell-select");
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
    ui.status.textContent = message;
    // Warnings stay visible in every HUD state (GAME-030 R2.5).
    ui.status.dataset.warn = "true";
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

  // ---- Cell details (all existing fields; capped cells also show their own emergence) ----

  function showCell() {
    if (selectedCell < 0) {
      const hint = selectedLevel.kind === "hive" ? "點選巢房查看資訊" : "切換到蜂巢樓層並點選巢房即可查看";
      if (cellTitle.textContent !== hint) cellTitle.textContent = hint;
      if (cellDetails.textContent) cellDetails.textContent = "";
      return;
    }
    const room = state.stores[selectedCell];
    const young = state.brood.find(({ cell }) => cell === selectedCell);
    const stages = { egg: "卵", larva: "幼蟲", capped: "育幼封蓋" };
    const fanners = state.bees.filter((bee) => bee.phase === "fan" && bee.cell === selectedCell);
    const porters = state.bees.filter((bee) => bee.phase === "haul" && (bee.cell === selectedCell || bee.haul.target === selectedCell || bee.haul.source === selectedCell));
    const stage = young && Nursery.stage(young, state.tick);
    const youngText = young
      ? stages[stage]
        + (stage === "larva"
          ? " · 餵食 " + (young.feeds || 0) + "／" + Nursery.feedCount + (Nursery.feedingDue(young, state.tick) ? " · 等待餵食 " + (young.meal || 0) + "／" + Nursery.feedAmount + " 滴" : "")
          : "")
        + (stage === "capped"
          ? " · 羽化約 " + Math.ceil((Nursery.lifetime - Nursery.ageOf(young, state.tick)) * settings.stepMs / (1000 * state.speed)) + " 秒"
          : "")
      : "";
    const queenText = state.queen.cell === selectedCell && state.queen.wait
      ? " · 女王等待蜂蜜 " + state.queen.wait.got + "／" + state.queen.wait.need : "";
    const details = (room
      ? "未成熟花蜜 " + (HiveStorage.amount(room) - room.honey) + " · 成熟蜂蜜 " + room.honey
        + " · 已用 " + HiveStorage.amount(room) + "／" + HiveStorage.cellCapacity
        + (HiveStorage.processable(room) ? " · 可搧蜜" : room.honey < HiveStorage.amount(room) ? " · 未滿格" : "")
        + (fanners.length ? " · 搧蜜工蜂 " + fanners.map((bee) => bee.id).join("、") : "")
      : youngText || "空格") + queenText
      + (porters.length ? " · 搬蜜工蜂 " + porters.map((bee) => bee.id).join("、") : "");
    const [head, ...rest] = details.split(" · ");
    const title = "第 " + (selectedCell + 1) + " 格 · " + head;
    const body = rest.join(" · ");
    if (cellTitle.textContent !== title) cellTitle.textContent = title;
    if (cellDetails.textContent !== body) cellDetails.textContent = body;
  }

  function setCell(index) {
    selectedCell = index;
    cellSelect.value = index;
    showCell();
  }

  function inspectPoint(point) {
    if (selectedLevel.kind !== "hive") return;
    const cell = WorldLevels.pick(selectedLevel.cells, point);
    if (cell) setCell(state.hive3d.cells.indexOf(cell));
  }

  // ---- Floors ----

  function selectLevel(id) {
    selectedLevel = levels.find((entry) => entry.id === id) ?? WorldLevels.surface;
    const layerView = layerViews[selectedLevel.kind];
    levelSummary.textContent = layerView?.describe(selectedLevel) ?? "此層目前無可用視圖";
    for (const row of floorList.children) row.classList.toggle("current", row.dataset.level === selectedLevel.id);
    const inHive = selectedLevel.kind === "hive";
    cellSelect.disabled = !inHive;
    if (!inHive) {
      selectedCell = -1;
      cellSelect.replaceChildren();
      showCell();
      return;
    }
    const indices = selectedLevel.cells.map((cell) => state.hive3d.cells.indexOf(cell));
    cellSelect.replaceChildren(...indices.map((index) => new Option("第 " + (index + 1) + " 格", index)));
    setCell(indices.includes(selectedCell) ? selectedCell : indices[0]);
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
    number.textContent = entry.level + (entry.kind === "surface" ? " " + entry.name : "");
    number.setAttribute("aria-label", "前往第 " + entry.level + " 層" + (entry.kind === "surface" ? "（地表）" : ""));
    const queen = document.createElement("button");
    queen.type = "button";
    queen.className = "floor-queen";
    queen.textContent = "女王";
    queen.setAttribute("aria-label", "定位女王");
    queen.hidden = true;
    const brood = document.createElement("button");
    brood.type = "button";
    brood.className = "floor-go floor-brood";
    brood.tabIndex = -1;
    brood.hidden = true;
    row.append(number, queen, brood);
    return row;
  }

  function refreshFloors() {
    const rows = new Map([...floorList.children].map((row) => [row.dataset.level, row]));
    for (const { entry, queen, ...brood } of HudSummary.floors(state, levels)) {
      const row = rows.get(entry.id);
      if (!row) continue;
      const [, queenButton, broodButton] = row.children;
      if (queenButton.hidden === queen) queenButton.hidden = !queen;
      const text = HudSummary.broodText(brood);
      if (broodButton.textContent !== text) broodButton.textContent = text;
      if (broodButton.hidden === Boolean(text)) broodButton.hidden = !text;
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
    const minute = Math.floor(state.tick % ticksPerDay * 1440 / ticksPerDay);
    const time = [Math.floor(minute / 60), minute % 60].map((n) => String(n).padStart(2, "0")).join(":");
    const label = "第 " + (Math.floor(state.tick / ticksPerDay) + 1) + " 日 " + time;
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
    const weatherText = "天氣：" + HiveWeather.labels[phase];
    if (ui.weather.textContent !== weatherText) ui.weather.textContent = weatherText;
    for (const { key, count } of HudSummary.activity(state)) {
      const cell = activityCells.get(key);
      if (cell.textContent !== String(count)) cell.textContent = count;
    }
    refreshFloors();

    if (state.events[0] === lastEvent) return;
    lastEvent = state.events[0];
    const rows = state.events.slice(0, offlineNote ? 4 : 5).map((event) => {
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
      worldContext.setTransform(zoom * scale, 0, 0, zoom * scale, offsetX + x * scale, offsetY + y * scale);
      const surface = selectedLevel.kind === "surface";
      renderMeadow(state, fraction, now, surface);
      layerViews[selectedLevel.kind]?.draw?.(selectedLevel);
      if (surface) {
        const { cover, rainfall } = HiveWeather.sample(state.tick, state.weatherStart, fraction);
        worldContext.setTransform(1, 0, 0, 1, 0, 0);
        worldContext.fillStyle = "rgba(42, 65, 92, " + (cover * .19 + rainfall * .08) + ")";
        worldContext.fillRect(0, 0, worldCanvas.width, worldCanvas.height);
      }
    }
    requestAnimationFrame(frame);
  }

  // ---- HUD layout: panels, tabs and component placement (UI state is never saved) ----

  const compactQuery = matchMedia("(max-width: 760px), (max-height: 560px)");
  const components = { hive: byId("hive-info"), cell: byId("cell-info"), activity: ui.activity, system: byId("system") };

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
  }

  function setPanel(name, open) {
    const panel = byId(name + "-panel");
    const toggle = byId(name + "-toggle");
    panel.classList.toggle("collapsed", !open);
    panel.inert = !open;
    toggle.setAttribute("aria-expanded", String(open));
    byId(name + "-reopen").hidden = open;
  }

  function setTopbar(open) {
    const toggle = byId("topbar-toggle");
    byId("topbar").classList.toggle("collapsed", !open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "收合頂欄" : "展開頂欄");
    toggle.title = toggle.getAttribute("aria-label");
    toggle.classList.toggle("icon-chevron-up", open);
    toggle.classList.toggle("icon-chevron-down", !open);
  }

  function setSystemOpen(open) {
    byId("system").classList.toggle("open", open);
    byId("system-toggle").setAttribute("aria-expanded", String(open));
    game.classList.toggle("system-open", open);
  }

  function setImportOpen(open) {
    byId("import-panel").hidden = !open;
    byId("import-open").setAttribute("aria-expanded", String(open));
    if (open) ui.importFile.focus();
  }

  const tabs = ["hive", "cell", "activity"];
  function selectTab(name, focus = false) {
    for (const tab of tabs) {
      const active = tab === name;
      const button = byId("tab-" + tab);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      byId("pane-" + tab).hidden = !active;
      if (active && focus) button.focus();
    }
  }

  // Keep the narrow-screen side panels clear of the information tabs.
  new ResizeObserver(([entry]) => {
    game.style.setProperty("--tabs-height", Math.ceil(entry.target.getBoundingClientRect().height) + "px");
  }).observe(byId("info-tabs"));
  new ResizeObserver(([entry]) => {
    game.style.setProperty("--topbar-height", Math.ceil(entry.target.getBoundingClientRect().height) + "px");
  }).observe(byId("topbar"));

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
  cellSelect.addEventListener("change", () => setCell(Number(cellSelect.value)));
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
      setPanel(name, true);
      byId(name + "-toggle").focus();
    });
  }
  byId("topbar-toggle").addEventListener("click", () => setTopbar(byId("topbar").classList.contains("collapsed")));
  byId("system-toggle").addEventListener("click", () => setSystemOpen(!byId("system").classList.contains("open")));
  byId("import-open").addEventListener("click", () => setImportOpen(byId("import-panel").hidden));
  byId("import-close").addEventListener("click", () => {
    setImportOpen(false);
    byId("import-open").focus();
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
  window.addEventListener("storage", (event) => {
    if (writable && (event.key === saves.key || event.key === null) && event.newValue !== savedRaw) {
      lockSave("另一分頁更新了存檔，請重新整理");
    }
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
