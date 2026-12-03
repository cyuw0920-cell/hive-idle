(() => {
  "use strict";

  function hex(ctx, x, y, radius, fill, stroke, lineWidth) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 3 * i - Math.PI / 2;
      ctx.lineTo(x + radius * Math.cos(a), y + radius * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  // A future observer can supply a cell-content painter without changing projection or simulation.
  function create(canvas, drawContents = () => {}) {
    const ctx = canvas.getContext("2d");
    let previousCells;
    let projection;

    return (cells, state, selected) => {
      if (cells !== previousCells) {
        projection = WorldLevels.project(cells);
        previousCells = cells;
      }
      const { radius, positions } = projection;
      for (const { cell, x, y } of positions) {
        hex(ctx, x + radius * .02, y + radius * .075, radius * .975, "#7e582526");
        hex(ctx, x, y, radius * .986, "#ffcf69", "#98602b", radius * .025);
        hex(ctx, x, y, radius * .785, "#efb050", "#ffe8a2", radius * .033);
        // Same dark wax cavity as the unfilled interior in hive-contents drawStock.
        hex(ctx, x, y + radius * .028, radius * .65, "#7a471c");
        drawContents(ctx, cell, { x, y, radius: radius * .65 }, state);
        if (cell === selected) hex(ctx, x, y, radius * .955, "#0000", "#294754", radius * .062);
      }
    };
  }

  globalThis.HiveSlice = Object.freeze({ create });
})();
