(() => {
  "use strict";

  const colony = typeof module === "object" ? require("./colony.js") : Colony;
  const comb = typeof module === "object" ? require("./comb-walk.js") : CombWalk;
  // Drawing cap only. The simulation still tracks every worker.
  const renderCap = 36;

  function anchorIndex(state, id) {
    const count = state.hive3d.cells.length;
    return Math.floor(colony.lifeDraw(state.hive3d.seed, id, 0x24c1ab) * count) % count;
  }

  function fallbackPose(state, bee) {
    if (comb.validPose(bee.pose, state.hive3d.cells.length)) return bee.pose;
    return { cell: anchorIndex(state, bee.id), k: bee.id % 6, s: (bee.id * 3) % comb.motion.ticksPerEdge };
  }

  function ringFrame(cells, pose, frame, radius, centerOf) {
    if (!frame) return comb.sample(cells, { from: pose, steps: 0, legs: [] }, 0, radius, centerOf);
    if (pose.z !== undefined) {
      const leg = { kind: "vert", from: pose.cell, to: pose.to, k: pose.k, z0: pose.z, ticks: 1 };
      return comb.sample(cells, { from: pose, steps: 1, legs: [leg] }, frame, radius, centerOf);
    }
    const room = comb.motion.ticksPerEdge - pose.s;
    const leg = { kind: "rim", cell: pose.cell, k: pose.k, s0: pose.s, s1: pose.s + 1, ticks: 1 };
    return comb.sample(cells, { from: pose, steps: 1, legs: [leg] }, Math.min(frame, room), radius, centerOf);
  }

  function placed(bee, at, extra) {
    return {
      id: bee.id, layer: at.layer, x: at.x, y: at.y, angle: at.angle,
      edge: at.edge, t: at.t, dir: at.dir, ...extra,
    };
  }

  // Rest, fan, and haul share one comb pose. Water handoff keeps its own entrance segment.
  function actors(state, layer, frame = 0, cap = renderCap) {
    const cells = state.hive3d.cells;
    if (!cells.length) return [];
    const radius = colony.settings.hexRadius;
    const centerOf = colony.cellCenter;
    const water = [];
    const fanning = [];
    let entrance;
    const hauling = [];
    const resting = [];
    for (const bee of state.bees) {
      if (bee.phase === "unload" || bee.phase === "receive") {
        if (entrance === undefined) {
          const shell = typeof module === "object" ? require("./hive-shell.js") : HiveShell;
          const portal = shell.entrance(cells).cell;
          entrance = cells.findIndex(({ q, r, layer: cellLayer }) => [q, r, cellLayer].join(",") === portal);
        }
        const goal = cells[Math.max(0, entrance)];
        if (goal.layer !== layer) continue;
        const to = colony.cellCenter(goal);
        const from = colony.cellCenter(cells[anchorIndex(state, bee.id)]);
        const progress = bee.phase === "receive" ? Math.min(1, (bee.elapsed + frame) / colony.receiveTicks) : 1;
        water.push({
          id: bee.id, layer, cell: entrance, waterPhase: bee.phase, angle: 0,
          heldWater: bee.heldWater || 0, waterCargo: bee.phase === "unload" ? bee.cargo : 0,
          x: from.x + (to.x - from.x) * progress + (bee.phase === "receive" ? 8 : -8),
          y: from.y + (to.y - from.y) * progress + (bee.id % 5 - 2) * 3,
        });
      } else if (bee.phase === "haul") {
        const goalCell = bee.haul.stage === "toSource" || bee.haul.stage === "pickup" ? bee.haul.source : bee.haul.target;
        let at;
        if ((bee.haul.stage === "toSource" || bee.haul.stage === "toTarget") && bee.haul.walk) {
          at = comb.sample(cells, bee.haul.walk, bee.elapsed + frame, radius, centerOf, goalCell);
        } else {
          const pose = comb.validPose(bee.pose, cells.length) ? bee.pose : comb.workPose(goalCell);
          at = comb.sample(cells, { from: pose, steps: 0, legs: [] }, 0, radius, centerOf);
        }
        if (at.layer !== layer) continue;
        hauling.push(placed(bee, at, {
          cell: bee.cell, fanning: false, carrying: bee.cargo > 0,
          haul: bee.haul.role, source: bee.haul.source, target: bee.haul.target, picked: bee.haul.picked,
          stage: bee.haul.stage, from: bee.haul.source, to: bee.haul.target,
        }));
      } else if (bee.phase === "fan") {
        const goal = cells[bee.cell];
        if (!goal) continue;
        const travel = colony.interiorTravel(state, bee.id, bee.cell);
        const mix = travel <= 0 ? 1 : Math.min(1, (bee.elapsed + frame) / travel);
        const at = comb.pointOnPath(cells, fallbackPose(state, bee), bee.cell, mix, radius, centerOf);
        if (at.layer !== layer && goal.layer !== layer) continue;
        if (at.layer !== layer) continue;
        fanning.push(placed(bee, at, {
          cell: bee.cell, fanning: mix >= 1, from: fallbackPose(state, bee).cell, to: bee.cell,
        }));
      } else if (bee.phase === "rest") {
        const pose = fallbackPose(state, bee);
        const at = ringFrame(cells, pose, frame, radius, centerOf);
        if (at.layer !== layer) continue;
        resting.push(placed(bee, at, { cell: pose.cell, fanning: false, from: pose.cell, to: pose.cell }));
      }
    }
    const held = new Map(state.bees.filter((bee) => bee.heldWater).map((bee) => [bee.id, bee.heldWater]));
    for (const mark of [...fanning, ...hauling, ...resting]) mark.heldWater = held.get(mark.id) || 0;
    fanning.sort((a, b) => a.id - b.id);
    hauling.sort((a, b) => a.id - b.id);
    resting.sort((a, b) => a.id - b.id);
    return [...water, ...fanning, ...hauling, ...resting].slice(0, cap);
  }

  function queenPose(queen) {
    const pose = comb.workPose(queen.cell);
    if (Number.isInteger(queen.fromCell) && Number.isInteger(queen.fromK)) {
      pose.fromCell = queen.fromCell;
      pose.fromK = queen.fromK;
    }
    return pose;
  }

  function queenMark(state, layer, frame = 0) {
    const cells = state.hive3d.cells;
    if (!cells.length || !state.queen) return null;
    const radius = colony.settings.hexRadius;
    const queen = state.queen;
    const at = queen.crawl
      ? comb.sample(cells, queen.crawl, queen.crawl.elapsed + frame, radius, colony.cellCenter, queen.crawl.to)
      : comb.sample(cells, { from: queenPose(queen), steps: 0, legs: [] }, 0, radius, colony.cellCenter);
    if (at.layer !== layer) return null;
    return {
      id: 0, queen: true, layer: at.layer, cell: queen.cell, x: at.x, y: at.y, angle: at.angle,
      edge: at.edge, t: at.t, dir: at.dir,
    };
  }

  function present(state, layer, frame = 0, cap = renderCap) {
    const marks = actors(state, layer, frame, cap).map((mark) => ({ ...mark }));
    const queen = queenMark(state, layer, frame);
    if (queen) marks.push(queen);
    return comb.separate(marks);
  }

  function draw(ctx, state, layer, frame = 0) {
    const marks = present(state, layer, frame);
    const sprite = globalThis.HiveContents && globalThis.HiveContents.bee;
    if (!sprite) return marks;
    const ordered = [...marks].sort((a, b) => a.id - b.id || Number(b.queen) - Number(a.queen));
    for (const mark of ordered) {
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.rotate(mark.angle || 0);
      if (mark.queen) {
        if (state.tick < state.queen.stayUntil) {
          ctx.fillStyle = "#ffe4989a";
          ctx.beginPath();
          ctx.ellipse(0, 0, 14, 10, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.scale(comb.motion.queenScaleX, comb.motion.queenScaleY);
        sprite(ctx, true);
      } else {
        ctx.scale(comb.motion.workerScale, comb.motion.workerScale);
        if (mark.fanning) {
          ctx.strokeStyle = "#fff6c2cc";
          ctx.lineWidth = 0.08;
          ctx.beginPath();
          ctx.arc(-0.15, -0.35, 0.42, Math.PI * 1.05, Math.PI * 1.75);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0.2, -0.35, 0.42, Math.PI * 1.25, Math.PI * 1.95);
          ctx.stroke();
        }
        sprite(ctx, false);
        if (mark.carrying) {
          ctx.fillStyle = "#f39c12";
          ctx.beginPath();
          ctx.arc(-0.28, 0.34, 0.18, 0, Math.PI * 2);
          ctx.fill();
        }
        if (mark.heldWater || mark.waterCargo || mark.waterPhase === "receive") {
          ctx.fillStyle = mark.waterCargo ? "#33c9ef" : mark.heldWater ? "#72deff" : "#d1f7ff";
          ctx.beginPath();
          ctx.arc(.43, .30, .17, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    return marks;
  }

  const interior = Object.freeze({ actors, present, draw, queenMark, renderCap });
  if (typeof module === "object") module.exports = interior;
  else globalThis.HiveInterior = interior;
})();
