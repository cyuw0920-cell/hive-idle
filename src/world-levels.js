(() => {
  "use strict";

  const { settings, cellCenter } = typeof module === "object" ? require("./colony.js") : Colony;
  const surface = Object.freeze({ id: "surface", level: 0, name: "地表", kind: "surface" });

  function list(cells, otherLevels = []) {
    const layers = new Map();
    for (const cell of cells) {
      if (!layers.has(cell.layer)) layers.set(cell.layer, []);
      layers.get(cell.layer).push(cell);
    }

    const heights = [...layers.keys()].sort((a, b) => a - b);
    const lowest = heights[0];
    const hive = heights.map((height) => ({
      id: "hive:" + height, level: height - lowest + 1, name: "蜂巢", kind: "hive",
      sourceLayer: height, cells: layers.get(height),
    }));

    return [surface, ...hive, ...otherLevels].sort((a, b) => a.level - b.level);
  }

  function project(cells) {
    return { radius: settings.hexRadius, positions: cells.map((cell) => ({ cell, ...cellCenter(cell) })) };
  }

  const levels = Object.freeze({ surface, list, project });
  if (typeof module === "object") module.exports = levels;
  else globalThis.WorldLevels = levels;
})();
