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

  const ease = (t) => 1 - (1 - t) ** 3;
  const clamp01 = (t) => Math.max(0, Math.min(1, t));

  // GAME-034 idle bee in 2D. Walking to its spot, settling into a borrowed cell, clearing out when woken, or a
  // small fidget that is a pure function of the tick and the ID (replayable, never a patrol).
  function restAt(state, bee, frame, radius, centerOf) {
    const cells = state.hive3d.cells;
    const rest = bee.rest;
    const now = state.tick + frame;
    if (!rest) {
      const at = ringFrame(cells, fallbackPose(state, bee), 0, radius, centerOf);
      return { at, inCell: false, moving: false };
    }
    if (rest.woke !== undefined && cells[rest.woke]) {
      const center = centerOf(cells[rest.woke]);
      const pose = comb.validPose(bee.pose, cells.length) ? bee.pose : comb.workPose(rest.woke);
      const out = comb.sample(cells, { from: pose, steps: 0, legs: [] }, 0, radius, centerOf);
      const progress = clamp01((now - rest.at) / comb.motion.wakeTicks);
      const mix = ease(clamp01(progress / .6));
      const angle = Math.atan2(out.y - center.y, out.x - center.x);
      const at = { ...out, x: center.x + (out.x - center.x) * mix, y: center.y + (out.y - center.y) * mix, angle };
      return { at, inCell: mix < .5, moving: progress < .6, startle: 1 - progress, cell: rest.woke };
    }
    const elapsed = now - rest.at;
    if (elapsed < rest.walk.steps) {
      return { at: comb.sample(cells, rest.walk, elapsed, radius, centerOf), inCell: false, moving: true };
    }
    const end = comb.sample(cells, rest.walk, rest.walk.steps, radius, centerOf);
    const phase = (now + bee.id * 53) % 240;
    const fidget = phase < 24 ? .16 * Math.sin(Math.PI * phase / 24) * Math.sin(phase * .8) : 0;
    if (rest.cell !== undefined && cells[rest.cell]) {
      const center = centerOf(cells[rest.cell]);
      const settle = ease(clamp01((elapsed - rest.walk.steps) / comb.motion.settleTicks));
      const angle = Math.atan2(center.y - end.y, center.x - end.x) + fidget;
      // Stop a little short of the centre so the head sits in the cell and the body shows.
      const depth = settle * .82;
      return { at: { ...end, x: end.x + (center.x - end.x) * depth, y: end.y + (center.y - end.y) * depth, angle,
        edge: undefined }, inCell: settle > .5, moving: settle < 1, cell: rest.cell };
    }
    return { at: { ...end, angle: end.angle + fidget }, inCell: false, moving: false };
  }

  function placed(bee, at, extra) {
    return {
      id: bee.id, layer: at.layer, x: at.x, y: at.y, angle: at.angle, alpha: at.alpha ?? 1,
      edge: at.edge, t: at.t, dir: at.dir, ...extra,
    };
  }

  // GAME-035: how long the "沒位子!?" line shows after a bee starts waiting with nectar (render only).
  const noRoomTicks = 30;
  const still = (cells, pose, radius, centerOf) => comb.sample(cells, { from: pose, steps: 0, legs: [] }, 0, radius, centerOf);

  // Where a GAME-035 trip bee is inside the hive this frame, or null while it is on the surface side of the
  // entrance. Going out: walk to the entrance, then fade out there (first half). Coming in: fade in at the
  // entrance (second half), walk to the cell, unload, or wait.
  function tripAt(state, bee, frame, radius, centerOf) {
    const cells = state.hive3d.cells;
    const portal = comb.motion.portalTicks;
    if (bee.phase === "leave") {
      const walk = bee.exit.walk;
      const time = bee.elapsed + frame;
      if (time <= walk.steps) return { at: comb.sample(cells, walk, time, radius, centerOf), moving: true };
      const through = (time - walk.steps) / portal;
      if (through >= .5) return null;
      const at = still(cells, comb.validPose(bee.pose, cells.length) ? bee.pose : walk.from, radius, centerOf);
      return { at: { ...at, alpha: 1 - through * 2 }, moving: true };
    }
    const store = bee.store;
    const pose = comb.validPose(bee.pose, cells.length) ? bee.pose : comb.workPose(store.cell ?? 0);
    if (store.stage === "enter") {
      const through = (bee.elapsed + frame) / portal;
      if (through < .5) return null;
      const at = still(cells, pose, radius, centerOf);
      return { at: { ...at, alpha: Math.min(1, (through - .5) * 2) }, moving: true };
    }
    if (store.stage === "walk") {
      return { at: comb.sample(cells, store.walk, bee.elapsed + frame, radius, centerOf, store.cell), moving: true };
    }
    const at = still(cells, pose, radius, centerOf);
    if (store.stage === "unload") return { at, moving: false, unloading: true };
    const since = state.tick + frame - store.since;
    return { at, moving: false, noRoom: since < noRoomTicks ? 1 - since / noRoomTicks : 0 };
  }

  // Rest, fan, and haul share one comb pose. Water handoff keeps its own entrance segment.
  function actors(state, layer, frame = 0, cap = renderCap, keep = new Set()) {
    const cells = state.hive3d.cells;
    if (!cells.length) return [];
    const radius = colony.settings.hexRadius;
    const centerOf = colony.cellCenter;
    const water = [];
    const fanning = [];
    let entrance;
    const hauling = [];
    const resting = [];
    const sleeping = [];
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
          still: bee.haul.stage === "pickup" || bee.haul.stage === "feed" || !bee.haul.walk,
        }));
      } else if (bee.phase === "leave" || bee.phase === "store") {
        const trip = tripAt(state, bee, frame, radius, centerOf);
        if (!trip || trip.at.layer !== layer) continue;
        const cell = bee.store?.cell ?? trip.at.pose?.cell ?? 0;
        hauling.push(placed(bee, trip.at, {
          cell, fanning: false, carrying: bee.cargo > 0, trip: bee.phase === "leave" ? "leave" : bee.store.stage,
          from: cell, to: cell, still: !trip.moving, noRoom: trip.noRoom || 0,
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
          cell: bee.cell, fanning: mix >= 1, from: fallbackPose(state, bee).cell, to: bee.cell, still: mix >= 1,
        }));
      } else if (bee.phase === "sleep") {
        // GAME-036: asleep indoors, still on its comb pose. It holds no idle spot and no cell. A bee asleep out
        // in the field is drawn on the surface (meadow.js) and in 3D (hive-world.js).
        if (bee.sleep.outside) continue;
        const at = still(cells, fallbackPose(state, bee), radius, centerOf);
        if (at.layer !== layer) continue;
        const cell = fallbackPose(state, bee).cell;
        sleeping.push(placed(bee, at, { cell, fanning: false, from: cell, to: cell, sleeping: true, still: true }));
      } else if (bee.phase === "rest") {
        const idle = restAt(state, bee, frame, radius, centerOf);
        if (idle.at.layer !== layer) continue;
        const cell = idle.cell ?? fallbackPose(state, bee).cell;
        resting.push(placed(bee, idle.at, {
          cell, fanning: false, from: cell, to: cell, idle: true, inCell: idle.inCell, moving: idle.moving, still: !idle.moving,
          startle: idle.startle || 0,
        }));
      }
    }
    const held = new Map(state.bees.filter((bee) => bee.heldWater).map((bee) => [bee.id, bee.heldWater]));
    for (const mark of [...fanning, ...hauling, ...resting, ...sleeping]) mark.heldWater = held.get(mark.id) || 0;
    sleeping.sort((a, b) => a.id - b.id);
    fanning.sort((a, b) => a.id - b.id);
    hauling.sort((a, b) => a.id - b.id);
    // Bees inside a borrowed cell are named by the cell info, so they come before bees lying on the rim.
    resting.sort((a, b) => Number(b.inCell || b.startle > 0) - Number(a.inCell || a.startle > 0) || a.id - b.id);
    const all = [...water, ...fanning, ...hauling, ...resting, ...sleeping];
    // GAME-034: the drawing cap never hides the selected or tracked bee.
    if (!keep.size) return all.slice(0, cap);
    const kept = all.filter((mark) => keep.has(mark.id));
    return [...kept, ...all.filter((mark) => !keep.has(mark.id)).slice(0, Math.max(0, cap - kept.length))];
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
      id: 0, queen: true, layer: at.layer, cell: queen.cell, x: at.x, y: at.y, angle: at.angle, alpha: at.alpha ?? 1,
      edge: at.edge, t: at.t, dir: at.dir, still: !queen.crawl,
    };
  }

  function present(state, layer, frame = 0, cap = renderCap, keep = new Set()) {
    const marks = actors(state, layer, frame, cap, keep).map((mark) => ({ ...mark }));
    const queen = queenMark(state, layer, frame);
    if (queen) marks.push(queen);
    return comb.separate(marks);
  }

  // Where a hive bee (by ID) or the queen ("queen") is in 2D this frame, with crowd shifts, or null.
  // Bees out on the surface are placed by meadow.js.
  function locate(state, target, frame = 0) {
    if (target === "queen") {
      const cells = state.hive3d.cells;
      const queen = state.queen;
      if (!cells.length || !queen || !cells[queen.cell]) return null;
      const layers = [cells[queen.cell].layer];
      if (queen.crawl && cells[queen.crawl.to]) layers.push(cells[queen.crawl.to].layer);
      for (const layer of layers) {
        const mark = present(state, layer, frame, renderCap, new Set([0])).find((item) => item.queen);
        if (mark) return mark;
      }
      return null;
    }
    const bee = state.bees.find((item) => item.id === target);
    if (!bee || !["rest", "fan", "haul", "unload", "receive", "leave", "store", "sleep"].includes(bee.phase)) return null;
    if (colony.sleepsOutside(bee)) return null;
    const keep = new Set([target]);
    for (const layer of new Set(state.hive3d.cells.map((cell) => cell.layer))) {
      const mark = present(state, layer, frame, renderCap, keep).find((item) => item.id === target && !item.queen);
      if (mark) return mark;
    }
    return null;
  }

  // GAME-035 entrance markers: a dark ring with a pale rim at each entrance corner on this layer. Drawn under the
  // bees and never part of picking, so they do not block taps on bees or cells.
  function entranceSpots(state, layer) {
    const cells = state.hive3d.cells;
    if (!cells.length) return [];
    const gates = comb.entrances(cells);
    return gates.list.filter((index) => cells[index].layer === layer).map((index) => ({
      cell: index, temporary: gates.temporary.includes(index),
      ...comb.vertexXY(cells[index], comb.motion.entranceK, colony.settings.hexRadius, colony.cellCenter),
    }));
  }

  function drawEntrance(ctx, x, y, temporary = false) {
    ctx.save();
    ctx.globalAlpha = temporary ? .75 : 1;
    ctx.fillStyle = "#3a2410";
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#f6d58e";
    ctx.stroke();
    ctx.fillStyle = "#140a04";
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function bubble(ctx, x, y, strength, text, width) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, strength * 2.5);
    ctx.translate(x + 11 + width / 2 - 10, y - 17);
    ctx.fillStyle = "#fffdf2";
    ctx.strokeStyle = "#7a4a1e";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-width / 2, -7, width, 13, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#7a4a1e";
    ctx.font = "bold 9px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function draw(ctx, state, layer, frame = 0, { keep = new Set(), selected = null } = {}) {
    for (const spot of entranceSpots(state, layer)) drawEntrance(ctx, spot.x, spot.y, spot.temporary);
    const marks = present(state, layer, frame, renderCap, keep);
    const sprite = globalThis.HiveContents && globalThis.HiveContents.bee;
    if (!sprite) return marks;
    // Bees inside cells first, so walking bees pass over them; then by ID, the queen on top.
    const ordered = [...marks].sort((a, b) => Number(!!b.inCell) - Number(!!a.inCell) || Number(!!a.queen) - Number(!!b.queen) || a.id - b.id);
    for (const mark of ordered) {
      const chosen = selected !== null && (selected === "queen" ? mark.queen : !mark.queen && mark.id === selected);
      if (chosen) {
        ctx.save();
        ctx.strokeStyle = "#fffdf2";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, mark.queen ? 21 : 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, mark.alpha ?? 1));
      ctx.translate(mark.x, mark.y);
      ctx.rotate(mark.angle || 0);
      if (mark.queen) {
        if (state.tick < state.queen.stayUntil) {
          ctx.fillStyle = "#ffe4989a";
          ctx.beginPath();
          ctx.ellipse(0, 0, 22, 15, 0, 0, Math.PI * 2);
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
      // A short "woken up" grumble while the bee clears the cell (GAME-034, no text pool).
      if (mark.startle > .25) bubble(ctx, mark.x, mark.y, mark.startle - .25, mark.id % 2 ? "#@!" : "!?", 20);
    }
    // GAME-035: once each time a bee starts waiting with nectar it cannot unload. Fixed text, no pool. Drawn after
    // every bee so a neighbour cannot cover it.
    for (const mark of marks) if (mark.noRoom > 0) bubble(ctx, mark.x, mark.y, mark.noRoom, "沒位子!?", 54);
    // GAME-036: a sleeping bee shows a small fixed "Zz" so sleep reads differently from idle.
    for (const mark of marks) if (mark.sleeping) bubble(ctx, mark.x, mark.y, .3, "Zz", 20);
    return marks;
  }

  const interior = Object.freeze({ actors, present, draw, queenMark, locate, renderCap, entranceSpots, drawEntrance, tripAt });
  if (typeof module === "object") module.exports = interior;
  else globalThis.HiveInterior = interior;
})();
