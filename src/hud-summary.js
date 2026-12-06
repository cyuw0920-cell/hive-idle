(() => {
  "use strict";

  // Read-only HUD summaries. Everything here is derived from the live colony state on demand;
  // nothing is stored in the state or the save.
  const node = typeof module === "object";
  const Colony = node ? require("./colony.js") : globalThis.Colony;
  const Nursery = node ? require("./nursery.js") : globalThis.Nursery;
  const HiveStorage = node ? require("./hive-storage.js") : globalThis.HiveStorage;

  // GAME-030 R6.4: eight fixed activity slots in a fixed order.
  const activitySlots = Object.freeze([
    ["rest", "巢內"], ["fan", "搧蜜"], ["haul", "搬蜜"], ["field", "外勤"],
    ["shelter", "避雨"], ["water", "採水"], ["unload", "卸水"], ["receive", "接水"],
  ]);
  const travel = new Set(["outbound", "gather", "inbound"]);

  function activity(state) {
    const counts = Object.fromEntries(activitySlots.map(([key]) => [key, 0]));
    for (const bee of state.bees) {
      if (travel.has(bee.phase)) counts[Colony.isWaterTarget(bee.target) ? "water" : "field"]++;
      else if (bee.phase in counts) counts[bee.phase]++;
    }
    return activitySlots.map(([key, label]) => ({ key, label, count: counts[key] }));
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
      if (!parts.length) parts.push("空格");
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

  const summary = Object.freeze({ activitySlots, activity, floors, markLabels, marks, cellInfo, floorCenter });
  if (node) module.exports = summary;
  else globalThis.HudSummary = summary;
})();
