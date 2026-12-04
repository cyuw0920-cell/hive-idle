(() => {
  "use strict";

  const { settings, initialState, advanceElapsed, ticksPerDay } = Colony;
  const saves = HiveSaves;
  const byId = (id) => document.getElementById(id);
  const ui = {
    status: byId("save-status"), save: byId("save-now"), nectar: byId("nectar"), stock: byId("storage-summary"), bees: byId("bees"),
    cells: byId("cells"), activity: byId("activity"), brood: byId("brood"),
    queen: byId("queen-status"), weather: byId("weather-status"), water: byId("water-status"), emergence: byId("next-emergence"), log: byId("log"),
    exportSave: byId("export-save"), importFile: byId("import-file"),
    importStatus: byId("import-status"), applyImport: byId("apply-import"),
  };
  const gameTime = byId("game-time");
  const timeSpeed = byId("time-speed");
  const worldCanvas = byId("meadow");
  const worldContext = worldCanvas.getContext("2d");
  const camera = WorldCamera.attach(worldCanvas, byId("reset-2d"), inspectPoint);
  const renderMeadow = Meadow.create(worldCanvas);
  const renderSlice = HiveSlice.create(worldCanvas, HiveContents.draw);
  const levelSelect = byId("world-level");
  const layerDown = byId("layer-down");
  const layerUp = byId("layer-up");
  const levelSummary = byId("layer-summary");
  const cellTools = byId("cell-tools");
  const cellSelect = byId("cell-select");
  const cellDetails = byId("cell-details");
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
  let view = "meadow";
  let hiveView;
  const clock = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  let savedRaw = null;
  let writable = true;
  let state = initialState(crypto.getRandomValues(new Uint32Array(1))[0]);
  let offlineNote = "";
  let lastEvent;

  function lockSave(message) {
    writable = false;
    ui.save.disabled = true;
    ui.importFile.disabled = true;
    ui.applyImport.hidden = true;
    ui.status.textContent = message;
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

  function showCell() {
    if (selectedCell < 0) return;
    const room = state.stores[selectedCell];
    const young = state.brood.find(({ cell }) => cell === selectedCell);
    const stages = { egg: "卵", larva: "幼蟲", capped: "育幼封蓋" };
    const fanners = state.bees.filter((bee) => bee.phase === "fan" && bee.cell === selectedCell);
    const porters = state.bees.filter((bee) => bee.phase === "haul" && (bee.cell === selectedCell || bee.haul.target === selectedCell || bee.haul.source === selectedCell));
    const youngText = young
      ? stages[Nursery.stage(young, state.tick)]
        + (Nursery.stage(young, state.tick) === "larva"
          ? " · 餵食 " + (young.feeds || 0) + "／" + Nursery.feedCount + (Nursery.feedingDue(young, state.tick) ? " · 等待餵食 " + (young.meal || 0) + "／" + Nursery.feedAmount + " 滴" : "")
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
    if (cellDetails.textContent !== details) cellDetails.textContent = details;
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

  function selectLevel(id) {
    selectedLevel = levels.find((entry) => entry.id === id) ?? WorldLevels.surface;
    levelSelect.value = selectedLevel.id;
    const levelIndex = levels.findIndex((entry) => entry.id === selectedLevel.id);
    layerDown.disabled = levelIndex <= 0;
    layerUp.disabled = levelIndex < 0 || levelIndex >= levels.length - 1;
    const layerView = layerViews[selectedLevel.kind];
    levelSummary.textContent = layerView?.describe(selectedLevel) ?? "此層目前無可用視圖";
    const inHive = selectedLevel.kind === "hive";
    cellTools.hidden = !inHive;
    if (!inHive) {
      selectedCell = -1;
      return;
    }
    const indices = selectedLevel.cells.map((cell) => state.hive3d.cells.indexOf(cell));
    cellSelect.replaceChildren(...indices.map((index) => new Option("第 " + (index + 1) + " 格", index)));
    setCell(indices.includes(selectedCell) ? selectedCell : indices[0]);
  }

  function refreshLevels() {
    const cells = state.hive3d.cells;
    if (cells === levelCells && cells.length === levelCount) return;
    levelCells = cells;
    levelCount = cells.length;
    levels = WorldLevels.list(cells);
    levelSelect.replaceChildren(...levels.map((entry) => new Option(entry.level + " " + entry.name, entry.id)));
    selectLevel(selectedLevel.id);
  }

  function refreshPanel() {
    refreshLevels();
    const minute = Math.floor(state.tick % ticksPerDay * 1440 / ticksPerDay);
    const time = [Math.floor(minute / 60), minute % 60].map((n) => String(n).padStart(2, "0")).join(":");
    const label = "第 " + (Math.floor(state.tick / ticksPerDay) + 1) + " 日 " + time;
    if (gameTime.textContent !== label) gameTime.textContent = label;
    if (Number(timeSpeed.value) !== state.speed) timeSpeed.value = state.speed;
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
    const workers = state.bees.length;
    const water = Colony.waterStock(state);
    const holders = state.bees.filter((bee) => bee.heldWater).length;
    const waterText = "活體存水 " + water + " 滴 · " + holders + " 隻持水"
      + (water <= Colony.lowWater(workers) ? " · 偏低" : " · 充足");
    if (ui.water.textContent !== waterText) ui.water.textContent = waterText;
    const counts = { rest: 0, fan: 0, haul: 0, outbound: 0, gather: 0, inbound: 0, shelter: 0,
      waterOutbound: 0, waterGather: 0, waterInbound: 0, unload: 0, receive: 0 };
    const waterPhase = { outbound: "waterOutbound", gather: "waterGather", inbound: "waterInbound" };
    for (const bee of state.bees) counts[(Colony.isWaterTarget(bee.target) && waterPhase[bee.phase]) || bee.phase]++;
    const descriptions = { rest: "在巢內", fan: "搧蜜", haul: "搬蜜", outbound: "飛往花叢", gather: "採蜜中", inbound: "返回蜂巢",
      shelter: "返巢避雨", waterOutbound: "飛往河岸", waterGather: "在河岸取水", waterInbound: "帶水返巢", unload: "在巢口等卸水", receive: "前往巢口接水" };
    ui.activity.textContent = workers === 0 ? "目前沒有工蜂。" : Object.entries(counts).filter(([, count]) => count > 0)
      .map(([phase, count]) => count + " 隻" + descriptions[phase]).join("，") + "。";

    const queenLayer = state.hive3d.cells[state.queen.cell].layer;
    const height = levels.find((entry) => entry.sourceLayer === queenLayer)?.level ?? 1;
    const queenWait = state.queen.wait;
    const queenAction = state.tick < state.queen.stayUntil ? "剛產卵"
      : queenWait ? "等待蜂蜜 " + queenWait.got + "／" + queenWait.need : "在巢內巡移";
    ui.queen.textContent = "女王" + queenAction + " · 第 " + height + " 層";
    const brood = { egg: 0, larva: 0, capped: 0 };
    let hungry = 0;
    let soonest = Infinity;
    for (const young of state.brood) {
      brood[Nursery.stage(young, state.tick)]++;
      if (Nursery.feedingDue(young, state.tick)) hungry++;
      soonest = Math.min(soonest, Nursery.lifetime - Nursery.ageOf(young, state.tick));
    }
    ui.brood.textContent = "卵 " + brood.egg + " · 幼蟲 " + brood.larva + " · 封蓋 " + brood.capped
      + (hungry ? " · " + hungry + " 等待餵食" : "");
    ui.emergence.textContent = state.brood.length
      ? "下次羽化約 " + Math.ceil(soonest * settings.stepMs / (1000 * state.speed)) + " 秒"
      : "";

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

  function selectView(next) {
    if (view === next) return;
    view = next;
    for (const [name, panel] of Object.entries(viewFields)) {
      const active = name === view;
      panel.hidden = !active;
      viewButtons[name].setAttribute("aria-pressed", active);
    }
    if (view === "hive") {
      hiveView ??= HiveView.create(byId("hive-view"), byId("hive-growth"), byId("fit-view"), byId("close-view"));
      hiveView.draw(state, state.pendingMs / settings.stepMs, performance.now());
    } else {
      hiveView?.hide();
    }
  }

  function frame(now) {
    update(now);
    const fraction = state.pendingMs / settings.stepMs;
    if (view === "hive") hiveView.draw(state, fraction, now);
    else {
      const { zoom, x, y } = camera.transform();
      worldContext.setTransform(1, 0, 0, 1, 0, 0);
      worldContext.fillStyle = "#edf0d8";
      worldContext.fillRect(0, 0, worldCanvas.width, worldCanvas.height);
      worldContext.setTransform(zoom, 0, 0, zoom, x, y);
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

  for (const [name, button] of Object.entries(viewButtons)) {
    button.addEventListener("click", () => selectView(name));
  }
  cellSelect.addEventListener("change", () => setCell(Number(cellSelect.value)));
  levelSelect.addEventListener("change", () => selectLevel(levelSelect.value));
  layerDown.addEventListener("click", () => selectLevel(WorldLevels.move(levels, selectedLevel.id, -1).id));
  layerUp.addEventListener("click", () => selectLevel(WorldLevels.move(levels, selectedLevel.id, 1).id));
  byId("find-queen").addEventListener("click", () => {
    selectView("meadow");
    const cell = state.hive3d.cells[state.queen.cell];
    selectLevel("hive:" + cell.layer);
    setCell(state.queen.cell);
    const point = Colony.cellCenter(cell);
    camera.focus(point.x, point.y);
  });
  timeSpeed.addEventListener("change", () => {
    const speed = Number(timeSpeed.value);
    if (!Colony.speeds.includes(speed)) return;
    update(performance.now());
    state.speed = speed;
    refreshPanel();
    persist();
  });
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
  refreshPanel();
  persist();
  setInterval(saveNow, 5000);
  requestAnimationFrame(frame);
})();
