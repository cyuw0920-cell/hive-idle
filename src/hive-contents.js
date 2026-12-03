(() => {
  "use strict";

  function oval(ctx, x, y, rx, ry, fill, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function bee(ctx, queen) {
    const body = queen ? "#f4b448" : "#ffd466";
    oval(ctx, -.12, -.19, .19, .27, "#fafff2b8", -.38);
    oval(ctx, .11, -.19, .16, .25, "#fafff2d7", .45);
    oval(ctx, 0, .01, queen ? .49 : .34, .23, "#65462c");
    oval(ctx, -.025, .01, queen ? .42 : .28, .175, body);
    oval(ctx, -.15, .02, .055, .164, queen ? "#805274" : "#65462c", .14);
    oval(ctx, .015, .01, .055, .167, queen ? "#805274" : "#65462c", .10);
    oval(ctx, queen ? .23 : .16, -.025, .029, .031, "#3d2e24");
    if (queen) {
      ctx.fillStyle = "#fff3a4";
      ctx.beginPath();
      ctx.moveTo(.12, -.19);
      ctx.lineTo(.12, -.35);
      ctx.lineTo(.21, -.28);
      ctx.lineTo(.29, -.39);
      ctx.lineTo(.35, -.28);
      ctx.lineTo(.42, -.34);
      ctx.lineTo(.39, -.19);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawStock(ctx, room) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3 - Math.PI / 2;
      ctx.lineTo(.91 * Math.cos(angle), .91 * Math.sin(angle));
    }
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = "#7a471c";
    ctx.fillRect(-1, -1, 2, 2);
    const total = HiveStorage.amount(room);
    const liquid = .91 - 1.82 * total / HiveStorage.cellCapacity;
    const mature = .91 - 1.82 * room.honey / HiveStorage.cellCapacity;
    ctx.fillStyle = "#ffe699";
    ctx.fillRect(-1, liquid, 2, mature - liquid);
    ctx.fillStyle = "#f39c12";
    ctx.fillRect(-1, mature, 2, .91 - mature);
    ctx.fillStyle = "#fffce6";
    ctx.fillRect(-1, liquid, 2, .052);
    ctx.fillStyle = "#ffffff30";
    ctx.fillRect(-1, mature, 2, 0.08);
    ctx.restore();
  }

  function draw(ctx, cell, geometry, state) {
    const index = state.hive3d.cells.indexOf(cell);
    const young = state.brood.find((brood) => brood.cell === index);
    const queen = index === state.queen.cell;
    const birth = state.emergence?.cell === index && state.tick - state.emergence.tick < 45;
    const room = state.stores[index];
    if (!young && !queen && !birth && !room) return;
    ctx.save();
    ctx.translate(geometry.x, geometry.y);
    ctx.scale(geometry.radius, geometry.radius);
    if (room) drawStock(ctx, room);
    if (young) {
      const stage = Nursery.stage(young, state.tick);
      if (stage === "egg") {
        oval(ctx, .01, -.04, .125, .26, "#fff9de", -.38);
        oval(ctx, -.04, -.11, .054, .126, "#fffef5", -.38);
      } else if (stage === "larva") {
        ctx.beginPath();
        ctx.arc(.01, .015, .36, -.38, Math.PI * 1.45);
        ctx.strokeStyle = "#9d642f45";
        ctx.lineWidth = .37;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.strokeStyle = "#fff5cf";
        ctx.lineWidth = .28;
        ctx.stroke();
        oval(ctx, -.058, -.34, .12, .11, "#fffbe2");
      } else {
        oval(ctx, 0, .03, .70, .64, "#ab6834");
        oval(ctx, 0, -.015, .64, .57, "#dfad78");
        oval(ctx, -.10, -.15, .39, .28, "#edc193", -.25);
      }
    }
    if (birth) {
      const progress = (state.tick - state.emergence.tick) / 45;
      oval(ctx, 0, 0, .77, .77, "#fff6ad77");
      ctx.save();
      ctx.translate(.25 * progress, -.53 * progress);
      bee(ctx, false);
      ctx.restore();
    }
    if (queen) {
      if (young || birth || room) {
        ctx.translate(.46, .43);
        ctx.scale(.78, .78);
      }
      if (state.tick < state.queen.stayUntil) oval(ctx, 0, 0, .63, .47, "#ffe4989a");
      bee(ctx, true);
    }
    ctx.restore();
  }

  globalThis.HiveContents = Object.freeze({ draw, bee });
})();
