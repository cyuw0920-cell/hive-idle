(() => {
  "use strict";

  // Read-only HUD summaries. Everything here is derived from the live colony state on demand;
  // nothing is stored in the state or the save.
  const node = typeof module === "object";
  const Colony = node ? require("./colony.js") : globalThis.Colony;
  const Nursery = node ? require("./nursery.js") : globalThis.Nursery;
  const HiveStorage = node ? require("./hive-storage.js") : globalThis.HiveStorage;

  // GAME-030 R6.4: fixed activity slots in a fixed order. GAME-036: the three states come first (工作中, 待命,
  // 睡眠; they add up to every worker), then the jobs that make up 工作中 (they add up to the 工作中 count).
  const stateSlots = Object.freeze([["work", "工作中"], ["rest", "待命"], ["sleep", "睡眠"]]);
  const jobSlots = Object.freeze([
    ["fan", "搧蜜"], ["haul", "搬蜜"], ["field", "外勤"],
    ["shelter", "避雨"], ["water", "採水"], ["unload", "卸水"], ["receive", "接水"],
  ]);
  const activitySlots = Object.freeze([...stateSlots, ...jobSlots]);
  const stateKeys = new Set(stateSlots.map(([key]) => key));
  // GAME-035: walking out to an entrance is part of the trip; a bee bringing nectar in still counts as field work.
  const travel = new Set(["outbound", "gather", "inbound", "leave"]);

  function activity(state) {
    const counts = Object.fromEntries(activitySlots.map(([key]) => [key, 0]));
    for (const bee of state.bees) {
      const mode = Colony.activityState(bee);
      if (mode !== "work") {
        counts[mode === "idle" ? "rest" : "sleep"]++;
        continue;
      }
      counts.work++;
      if (travel.has(bee.phase)) counts[Colony.isWaterTarget(bee.target) ? "water" : "field"]++;
      else if (bee.phase === "store") counts.field++;
      else if (bee.phase in counts) counts[bee.phase]++;
    }
    return activitySlots.map(([key, label]) => ({ key, label, count: counts[key], group: stateKeys.has(key) ? "state" : "job" }));
  }

  // Per-floor brood and queen markers for the floor navigator (GAME-030 R4.3/R4.4).
  function floors(state, levels) {
    const byLayer = new Map();
    for (const entry of levels) {
      if (entry.kind === "hive") byLayer.set(entry.sourceLayer, { queen: false, egg: 0, larva: 0, capped: 0 });
    }
    const cells = state.hive3d.cells;
    const queenCell = cells[state.queen.cell];
    if (queenCell && byLayer.has(queenCell.layer)) byLayer.get(queenCell.layer).queen = true;
    for (const young of state.brood) {
      const counts = byLayer.get(cells[young.cell]?.layer);
      if (counts) counts[Nursery.stage(young, state.tick)]++;
    }
    return levels.map((entry) => ({ entry, ...(byLayer.get(entry.sourceLayer) ?? { queen: false, egg: 0, larva: 0, capped: 0 }) }));
  }

  // GAME-031 R6: which presence marks a floor shows, in fixed order. Counts stay out of the navigator.
  const markLabels = Object.freeze({ queen: "女王", egg: "卵", larva: "幼蟲", capped: "封蓋" });
  function marks(row) {
    return Object.keys(markLabels).filter((key) => key === "queen" ? row.queen : row[key] > 0);
  }

  // GAME-031 R8: the player-facing text of one cell. No internal cell index or worker IDs, and
  // "show only what is there": quantities are hidden at 0, while a progress toward a live requirement
  // (feeds, the meal being delivered, the queen's wait) shows even at 0/N.
  // GAME-032 R2: plain container words. A cell that is not raising brood lists its contents (花蜜, 蜂蜜),
  // or 空格 when it holds nothing, and always its 容量 used／36, 0 included.
  function cellInfo(state, index, stepMs) {
    const parts = [];
    const quantity = (label, value, suffix = "") => { if (value > 0) parts.push(label + " " + value + suffix); };
    const room = state.stores[index];
    const young = state.brood.find(({ cell }) => cell === index);
    const fanners = state.bees.filter((bee) => bee.phase === "fan" && bee.cell === index).length;
    const porters = state.bees.filter((bee) => bee.phase === "haul"
      && (bee.cell === index || bee.haul.target === index || bee.haul.source === index)).length;
    if (room || !young) {
      const amount = room ? HiveStorage.amount(room) : 0;
      const honey = room ? room.honey : 0;
      quantity("花蜜", amount - honey);
      quantity("蜂蜜", honey);
      // GAME-034: an idle bee borrowing the cell. Read from the simulation state, never from the 2D drawing.
      const resting = Colony.restingIn(state, index);
      if (!parts.length) parts.push(resting.length ? resting.map((id) => beeTag(id) + " 休息中").join("、") : "空格");
      parts.push("容量 " + amount + "／" + HiveStorage.cellCapacity);
      if (room && HiveStorage.processable(room)) parts.push("可搧蜜");
      else if (honey < amount) parts.push("未滿格");
      quantity("搧蜜工蜂", fanners, " 隻");
    } else {
      const stage = Nursery.stage(young, state.tick);
      parts.push({ egg: "卵", larva: "幼蟲", capped: "育幼封蓋" }[stage]);
      if (stage === "larva") {
        parts.push("餵食 " + (young.feeds || 0) + "／" + Nursery.feedCount);
        if (Nursery.feedingDue(young, state.tick)) parts.push("等待餵食 " + (young.meal || 0) + "／" + Nursery.feedAmount + " 滴");
      }
      if (stage === "capped") {
        parts.push("羽化約 " + Math.ceil((Nursery.lifetime - Nursery.ageOf(young, state.tick)) * stepMs / (1000 * state.speed)) + " 秒");
      }
    }
    if (state.queen.cell === index && state.queen.wait) parts.push("女王等待蜂蜜 " + state.queen.wait.got + "／" + state.queen.wait.need);
    quantity("搬蜜工蜂", porters, " 隻");
    const [title, ...rest] = parts;
    return { title, details: rest.join(" · ") };
  }

  // ---- GAME-034 selection details: one entry point for every selectable thing ----
  // selection is { kind: "cell", index } | { kind: "bee", id } | { kind: "queen" }. Future kinds (flowers) add a
  // case here. Returns null when the selected thing no longer exists.
  const beeTag = (id) => "#" + String(id).padStart(3, "0");

  function floorOf(state, layer) {
    const layers = state.hive3d.cells.map((cell) => cell.layer);
    return Number.isInteger(layer) && layers.length ? "第 " + (layer - Math.min(...layers) + 1) + " 層" : "—";
  }

  function ageText(state, bee) {
    const ticks = Math.max(0, state.tick - bee.bornAt);
    const days = Math.floor(ticks / Colony.ticksPerDay);
    return days >= 1 ? days + " 天" : Math.floor(ticks / (Colony.ticksPerDay / 24)) + " 時";
  }

  function doing(state, bee) {
    const water = Colony.isWaterTarget(bee.target);
    const site = bee.target === null ? null : water ? "水源" : Colony.flowerSites[bee.target]?.name ?? "花朵";
    switch (bee.phase) {
      case "sleep":
        return bee.sleep.outside ? "睡著了（體力用盡，原地入睡）" : "睡眠中";
      case "rest": {
        const rest = bee.rest;
        if (!rest) return "閒置待命";
        if (rest.woke !== undefined) return "被吵醒，讓出巢房";
        if (state.tick - rest.at < rest.walk.steps) return "前往休息處";
        return rest.cell !== undefined ? "在巢房內休息" : "在巢框上閒置待命";
      }
      case "fan":
        return bee.elapsed >= Colony.interiorTravel(state, bee.id, bee.cell) ? "搧蜜" : "前往搧蜜";
      case "haul": {
        const who = bee.haul.role === "queen" ? "女王" : "幼蟲";
        return { toSource: "前往取蜜", pickup: "取蜜", toTarget: "送蜜給" + who, feed: "餵" + who }[bee.haul.stage] ?? "搬蜜";
      }
      case "leave":
        return bee.elapsed < bee.exit.walk.steps ? "前往入口（要去" + site + "）" : "通過入口";
      case "store": {
        const store = bee.store;
        const cell = store.cell === null ? "" : "第 " + (store.cell + 1) + " 格";
        if (store.stage === "enter") return "通過入口";
        if (store.stage === "walk") return "前往儲蜜格" + (cell ? "（" + cell + "）" : "");
        if (store.stage === "unload") return "在" + cell + "卸花蜜";
        return "等待卸貨（巢房已滿）";
      }
      case "outbound": return "飛往" + site;
      case "gather": return water ? "採水" : "在" + site + "採蜜";
      case "inbound": return "返巢";
      case "shelter": return "避雨";
      case "unload": return "卸水";
      case "receive": return "接水";
      default: return "—";
    }
  }

  function carrying(bee) {
    const items = [];
    if (bee.cargo > 0) {
      if (bee.phase === "haul") items.push("蜂蜜 " + bee.cargo + " 滴");
      else items.push((Colony.isWaterTarget(bee.target) ? "水 " : "花蜜 ") + bee.cargo + " 滴");
    }
    if (bee.heldWater > 0) items.push("備用水 " + bee.heldWater + " 滴");
    return items.length ? items.join("、") : "無";
  }

  function whereIs(state, bee) {
    const cells = state.hive3d.cells;
    // GAME-035: going through an entrance, the bee belongs to the side it is drawn on.
    if (bee.phase === "leave" && bee.elapsed >= bee.exit.walk.steps + Colony.combMotion.portalTicks / 2) return "地表巢口";
    if (bee.phase === "store" && bee.store.stage === "enter" && bee.elapsed < Colony.combMotion.portalTicks / 2) return "地表巢口";
    // GAME-036: a sleeper is wherever it fell asleep, indoors on its comb pose or out in the field.
    if (Colony.sleepsOutside(bee)) return "地表（巢外）";
    if (["rest", "fan", "haul", "leave", "store", "sleep"].includes(bee.phase)) {
      const pose = bee.pose;
      const through = pose && pose.z !== undefined && pose.z >= Colony.combMotion.portalTicks / 2;
      const cell = cells[pose ? (through ? pose.to : pose.cell) : bee.cell];
      return floorOf(state, cell?.layer);
    }
    if (bee.phase === "unload" || bee.phase === "receive") return "巢口";
    return "地表（外勤）";
  }

  function beeInfo(state, id) {
    const bee = state.bees.find((item) => item.id === id);
    if (!bee) return null;
    return {
      title: beeTag(bee.id) + " 工蜂",
      details: ["年齡 " + ageText(state, bee), "狀態 " + doing(state, bee), "體力 " + Colony.staminaOf(bee) + "／" + Colony.stamina.max,
        "攜帶 " + carrying(bee), "位置 " + whereIs(state, bee)].join(" · "),
    };
  }

  // The queen has no worker ID or lifespan; only what her state actually holds.
  function queenInfo(state) {
    const queen = state.queen;
    const cells = state.hive3d.cells;
    if (!queen || !cells[queen.cell]) return null;
    const parts = ["位置 " + floorOf(state, cells[queen.crawl ? queen.crawl.to : queen.cell].layer)];
    if (queen.crawl) parts.push(queen.crawl.legs.some((leg) => leg.kind === "portal") ? "經入口換樓層" : "正在換巢房");
    else if (queen.wait) parts.push("等待工蜂送蜜 " + queen.wait.got + "／" + queen.wait.need + " 滴");
    else if (state.tick < queen.stayUntil) parts.push("剛產卵，稍作停留");
    else parts.push("巡視巢房");
    return { title: "女王", details: parts.join(" · ") };
  }

  function selectionInfo(state, selection, stepMs) {
    if (!selection) return null;
    if (selection.kind === "cell") return state.hive3d.cells[selection.index] ? cellInfo(state, selection.index, stepMs) : null;
    if (selection.kind === "bee") return beeInfo(state, selection.id);
    if (selection.kind === "queen") return queenInfo(state);
    return null;
  }

  // Centre of a floor in 2D world coordinates. The surface uses the meadow centre.
  function floorCenter(entry) {
    if (entry.kind !== "hive" || !entry.cells.length) return { ...Colony.home };
    let x = 0;
    let y = 0;
    for (const cell of entry.cells) {
      const point = Colony.cellCenter(cell);
      x += point.x;
      y += point.y;
    }
    return { x: x / entry.cells.length, y: y / entry.cells.length };
  }

  const summary = Object.freeze({ activitySlots, stateSlots, jobSlots, activity, floors, markLabels, marks, cellInfo, floorCenter, selectionInfo, beeTag });
  if (node) module.exports = summary;
  else globalThis.HudSummary = summary;
})();
