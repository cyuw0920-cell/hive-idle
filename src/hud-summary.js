(() => {
  "use strict";

  // Read-only HUD summaries. Everything here is derived from the live colony state on demand;
  // nothing is stored in the state or the save.
  const node = typeof module === "object";
  const Colony = node ? require("./colony.js") : globalThis.Colony;
  const Nursery = node ? require("./nursery.js") : globalThis.Nursery;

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

  function broodText({ egg, larva, capped }) {
    return [["卵", egg], ["幼蟲", larva], ["封蓋", capped]]
      .filter(([, count]) => count > 0).map(([name, count]) => name + "(" + count + ")").join(" ");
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

  const summary = Object.freeze({ activitySlots, activity, floors, broodText, floorCenter });
  if (node) module.exports = summary;
  else globalThis.HudSummary = summary;
})();
