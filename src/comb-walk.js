(() => {
  "use strict";

  // Initial feel at the 100 ms tick. Owner tunes these; simulation and 2D read the same values.
  const motion = {
    ticksPerEdge: 8,
    verticalTicks: 8,
    pickupTicks: 10,
    feedTicks: 10,
    passGap: 0.62,
    passOffset: 9,
    stackOffset: 2.4,
    workerScale: 12,
    queenScaleX: 22,
    queenScaleY: 16,
  };

  function vertexQuant(q, r, layer, k) {
    const angle = -Math.PI / 2 + k * Math.PI / 3;
    const x = Math.sqrt(3) * (q + r / 2) + Math.cos(angle);
    const y = 1.5 * r + Math.sin(angle);
    return layer + ":" + Math.round(x * 1e6) + ":" + Math.round(y * 1e6);
  }

  function vertexXY(cell, k, radius, centerOf) {
    const center = centerOf(cell);
    const angle = -Math.PI / 2 + k * Math.PI / 3;
    return {
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    };
  }

  function workPose(cell) {
    return { cell, k: 0, s: 0 };
  }

  function validPose(pose, cellCount) {
    if (!pose || !Number.isSafeInteger(pose.cell) || pose.cell < 0 || pose.cell >= cellCount) return false;
    if (!Number.isSafeInteger(pose.k) || pose.k < 0 || pose.k > 5) return false;
    if (!Number.isSafeInteger(pose.s) || pose.s < 0 || pose.s >= motion.ticksPerEdge) return false;
    const vertical = pose.z !== undefined || pose.to !== undefined;
    if (!vertical) return validApproach(pose, cellCount);
    return pose.s === 0 && Number.isSafeInteger(pose.z) && pose.z >= 1 && pose.z < motion.verticalTicks
      && Number.isSafeInteger(pose.to) && pose.to >= 0 && pose.to < cellCount && pose.to !== pose.cell
      && validApproach(pose, cellCount);
  }

  function clonePose(pose) {
    const next = { cell: pose.cell, k: pose.k, s: pose.s };
    if (pose.z !== undefined) {
      next.z = pose.z;
      next.to = pose.to;
    }
    if (pose.fromCell !== undefined) next.fromCell = pose.fromCell;
    if (pose.fromK !== undefined) next.fromK = pose.fromK;
    return next;
  }

  function validApproach(pose, cellCount) {
    if (pose.fromCell === undefined && pose.fromK === undefined) return true;
    return Number.isSafeInteger(pose.fromCell) && pose.fromCell >= 0 && pose.fromCell < cellCount
      && Number.isInteger(pose.fromK) && pose.fromK >= 0 && pose.fromK <= 5
      && (pose.fromCell !== pose.cell || pose.fromK !== pose.k);
  }

  function advanceRing(pose) {
    if (pose.z !== undefined) {
      const z = pose.z + 1;
      if (z >= motion.verticalTicks) return { cell: pose.to, k: pose.k, s: 0 };
      return { cell: pose.cell, k: pose.k, s: 0, z, to: pose.to };
    }
    let s = pose.s + 1;
    let k = pose.k;
    if (s >= motion.ticksPerEdge) {
      s = 0;
      k = (k + 1) % 6;
    }
    return { cell: pose.cell, k, s };
  }

  function buildGraph(cells) {
    const indexOf = new Map(cells.map((cell, index) => [cell.q + "," + cell.r + "," + cell.layer, index]));
    const canon = new Map();
    const links = new Map();
    function node(cellIndex, k) {
      const cell = cells[cellIndex];
      const id = vertexQuant(cell.q, cell.r, cell.layer, k);
      if (!canon.has(id)) canon.set(id, { id, cell: cellIndex, k });
      return canon.get(id);
    }
    function link(from, dest, edge) {
      if (from.id === dest.id) return;
      const list = links.get(from.id) || [];
      if (!list.some((item) => item.dest === dest.id)) list.push({ ...edge, dest: dest.id });
      links.set(from.id, list);
    }
    cells.forEach((cell, cellIndex) => {
      for (let k = 0; k < 6; k++) {
        const start = node(cellIndex, k);
        const end = node(cellIndex, (k + 1) % 6);
        link(start, end, { kind: "rim", cell: cellIndex, k, s0: 0, s1: motion.ticksPerEdge, ticks: motion.ticksPerEdge });
        link(end, start, { kind: "rim", cell: cellIndex, k, s0: motion.ticksPerEdge, s1: 0, ticks: motion.ticksPerEdge });
      }
      for (const delta of [1, -1]) {
        const other = indexOf.get(cell.q + "," + cell.r + "," + (cell.layer + delta));
        if (other === undefined || other < cellIndex) continue;
        for (let k = 0; k < 6; k++) {
          const start = node(cellIndex, k);
          const end = node(other, k);
          link(start, end, { kind: "vert", from: cellIndex, to: other, k, z0: 0, ticks: motion.verticalTicks });
          link(end, start, { kind: "vert", from: other, to: cellIndex, k, z0: 0, ticks: motion.verticalTicks });
        }
      }
    });
    return { node, links };
  }

  function dijkstra(graph, startId, goalId) {
    const dist = new Map([[startId, 0]]);
    const prev = new Map([[startId, null]]);
    const used = new Set();
    while (used.size < dist.size) {
      let best = null;
      let bestDist = Infinity;
      for (const [id, cost] of dist) {
        if (used.has(id) || cost > bestDist) continue;
        best = id;
        bestDist = cost;
      }
      if (best === null || best === goalId) break;
      used.add(best);
      for (const edge of graph.links.get(best) || []) {
        const next = bestDist + edge.ticks;
        if (dist.has(edge.dest) && dist.get(edge.dest) <= next) continue;
        dist.set(edge.dest, next);
        prev.set(edge.dest, { id: best, edge });
      }
    }
    return { dist, prev };
  }

  function cleanLeg(edge) {
    if (edge.kind === "rim") {
      return { kind: "rim", cell: edge.cell, k: edge.k, s0: edge.s0, s1: edge.s1, ticks: edge.ticks };
    }
    return { kind: "vert", from: edge.from, to: edge.to, k: edge.k, z0: edge.z0, ticks: edge.ticks };
  }

  function hops(prev, goalId) {
    const legs = [];
    let cursor = goalId;
    while (prev.get(cursor)) {
      legs.push(cleanLeg(prev.get(cursor).edge));
      cursor = prev.get(cursor).id;
    }
    legs.reverse();
    return legs;
  }

  function emptyWalk(pose) {
    return { from: clonePose(pose), steps: 0, legs: [] };
  }

  function walkFrom(from, legs) {
    const steps = legs.reduce((sum, leg) => sum + leg.ticks, 0);
    return { from: clonePose(from), steps, legs };
  }

  const graphs = new WeakMap();

  function plan(cells, pose, goalCell) {
    const goal = workPose(goalCell);
    if (!cells[goalCell]) return emptyWalk(goal);
    const key = pose.cell + ":" + pose.k + ":" + pose.s + ":" + (pose.z ?? "-") + ":" + (pose.to ?? "-") + ">" + goalCell;
    let memory = graphs.get(cells);
    if (!memory || memory.length !== cells.length) {
      memory = { length: cells.length, graph: buildGraph(cells), plans: new Map() };
      graphs.set(cells, memory);
    }
    const cached = memory.plans.get(key);
    if (cached) return cached;
    const graph = memory.graph;
    const goalId = graph.node(goalCell, 0).id;
    const choose = (candidates) => {
      let best = null;
      for (const candidate of candidates) {
        const search = dijkstra(graph, candidate.id, goalId);
        const rest = search.dist.get(goalId);
        if (rest === undefined) continue;
        const total = candidate.cost + rest;
        if (!best || total < best.total) {
          best = { total, prefix: candidate.leg, legs: candidate.id === goalId ? [] : hops(search.prev, goalId) };
        }
      }
      return best;
    };
    if (pose.z !== undefined) {
      const chosen = choose([
        { id: graph.node(pose.to, pose.k).id, cost: motion.verticalTicks - pose.z,
          leg: { kind: "vert", from: pose.cell, to: pose.to, k: pose.k, z0: pose.z, ticks: motion.verticalTicks - pose.z } },
        { id: graph.node(pose.cell, pose.k).id, cost: pose.z,
          leg: { kind: "vert", from: pose.to, to: pose.cell, k: pose.k, z0: motion.verticalTicks - pose.z, ticks: pose.z } },
      ]);
      if (!chosen) return store(emptyWalk(goal));
      return store(walkFrom(pose, chosen.prefix.ticks ? [chosen.prefix, ...chosen.legs] : chosen.legs));
    }
    if (pose.s === 0) {
      const start = graph.node(pose.cell, pose.k);
      if (start.id === goalId) return store(emptyWalk(goal));
      const search = dijkstra(graph, start.id, goalId);
      if (!search.dist.has(goalId)) return store(emptyWalk(goal));
      return store(walkFrom(pose, hops(search.prev, goalId)));
    }
    const chosen = choose([
      { id: graph.node(pose.cell, (pose.k + 1) % 6).id, cost: motion.ticksPerEdge - pose.s,
        leg: { kind: "rim", cell: pose.cell, k: pose.k, s0: pose.s, s1: motion.ticksPerEdge, ticks: motion.ticksPerEdge - pose.s } },
      { id: graph.node(pose.cell, pose.k).id, cost: pose.s,
        leg: { kind: "rim", cell: pose.cell, k: pose.k, s0: pose.s, s1: 0, ticks: pose.s } },
    ]);
    if (!chosen) return store(emptyWalk(goal));
    const legs = chosen.prefix.ticks ? [chosen.prefix, ...chosen.legs] : chosen.legs;
    return store(walkFrom(pose, legs));
    function store(walk) {
      memory.plans.set(key, walk);
      return walk;
    }
  }

  function endPose(cells, leg, goalCell) {
    if (leg.kind === "vert") return { cell: leg.to, k: leg.k, s: 0 };
    const dir = leg.s1 >= leg.s0 ? 1 : -1;
    const arrived = dir > 0 ? leg.s1 >= motion.ticksPerEdge : leg.s1 <= 0;
    const pose = arrived
      ? { cell: leg.cell, k: dir > 0 ? (leg.k + 1) % 6 : leg.k, s: 0 }
      : { cell: leg.cell, k: leg.k, s: leg.s1 };
    if (goalCell === undefined || pose.s !== 0) return pose;
    const here = vertexQuant(cells[pose.cell].q, cells[pose.cell].r, cells[pose.cell].layer, pose.k);
    const goal = vertexQuant(cells[goalCell].q, cells[goalCell].r, cells[goalCell].layer, 0);
    return here === goal ? workPose(goalCell) : pose;
  }

  function heading(cells, cellIndex, k, towardK, radius, centerOf) {
    const from = vertexXY(cells[cellIndex], k, radius, centerOf);
    const to = vertexXY(cells[cellIndex], towardK, radius, centerOf);
    return Math.atan2(to.y - from.y, to.x - from.x);
  }

  function rimEdge(cell, k, s, movingForward) {
    const next = (k + 1) % 6;
    const idA = vertexQuant(cell.q, cell.r, cell.layer, k);
    const idB = vertexQuant(cell.q, cell.r, cell.layer, next);
    const lowFirst = idA < idB;
    const along = s / motion.ticksPerEdge;
    return {
      edge: idA < idB ? idA + ">" + idB : idB + ">" + idA,
      t: lowFirst ? along : 1 - along,
      dir: movingForward === lowFirst ? 1 : -1,
    };
  }

  function locate(cells, pose, angle, radius, centerOf, edge) {
    const cell = cells[pose.cell];
    const point = pose.z === undefined
      ? (() => {
        const next = (pose.k + 1) % 6;
        const from = vertexXY(cell, pose.k, radius, centerOf);
        const to = vertexXY(cell, next, radius, centerOf);
        const mix = pose.s / motion.ticksPerEdge;
        return { x: from.x + (to.x - from.x) * mix, y: from.y + (to.y - from.y) * mix };
      })()
      : vertexXY(cell, pose.k, radius, centerOf);
    const layer = pose.z === undefined ? cell.layer
      : (pose.z < motion.verticalTicks / 2 ? cell.layer : cells[pose.to].layer);
    return { x: point.x, y: point.y, layer, angle, pose: clonePose(pose), ...edge };
  }

  // Remember the vertex the bee walked in from. It can belong to the other cell
  // that shares this corner, so the dwell heading is not a fixed ring direction.
  function arrivalPose(cells, goalCell, walk) {
    const pose = workPose(goalCell);
    const leg = walk && walk.legs && walk.legs[walk.legs.length - 1];
    if (!leg || leg.kind !== "rim") return pose;
    const dir = leg.s1 >= leg.s0 ? 1 : -1;
    pose.fromCell = leg.cell;
    pose.fromK = dir > 0 ? leg.k : (leg.k + 1) % 6;
    return pose;
  }

  function idleHeading(cells, pose, radius, centerOf) {
    if (Number.isInteger(pose.fromCell) && cells[pose.fromCell] && Number.isInteger(pose.fromK)) {
      const from = vertexXY(cells[pose.fromCell], pose.fromK, radius, centerOf);
      const to = vertexXY(cells[pose.cell], pose.k, radius, centerOf);
      return Math.atan2(to.y - from.y, to.x - from.x);
    }
    return heading(cells, pose.cell, (pose.k + 5) % 6, pose.k, radius, centerOf);
  }

  function sample(cells, walk, elapsed, radius, centerOf, goalCell) {
    const pose = clonePose(walk.from);
    const idle = idleHeading(cells, pose, radius, centerOf);
    let cursor = locate(cells, pose, idle, radius, centerOf, {});
    let left = Math.max(0, Math.min(walk.steps, elapsed));
    if (!walk.legs.length) return cursor;
    const standing = left === 0;
    for (let index = 0; index < walk.legs.length; index++) {
      const leg = walk.legs[index];
      const use = standing ? 0 : Math.min(left, leg.ticks);
      const last = index === walk.legs.length - 1;
      if (leg.kind === "rim") {
        const dir = leg.s1 >= leg.s0 ? 1 : -1;
        const s = leg.s0 + dir * use;
        const done = use >= leg.ticks;
        const at = done ? endPose(cells, leg, last ? goalCell : undefined) : { cell: leg.cell, k: leg.k, s };
        const angle = heading(cells, leg.cell, dir > 0 ? leg.k : (leg.k + 1) % 6, dir > 0 ? (leg.k + 1) % 6 : leg.k, radius, centerOf);
        const meta = at.s ? rimEdge(cells[leg.cell], leg.k, at.s, dir > 0) : {};
        cursor = locate(cells, at, angle, radius, centerOf, meta);
      } else {
        const z = leg.z0 + use;
        const done = use >= leg.ticks;
        const at = done ? endPose(cells, leg, last ? goalCell : undefined) : { cell: leg.from, k: leg.k, s: 0, z, to: leg.to };
        const fromLayer = cells[leg.from].layer;
        const toLayer = cells[leg.to].layer;
        const goingUp = toLayer > fromLayer;
        const progress = goingUp ? z / motion.verticalTicks : 1 - z / motion.verticalTicks;
        const low = Math.min(leg.from, leg.to);
        const high = Math.max(leg.from, leg.to);
        cursor = locate(cells, at, cursor.angle, radius, centerOf, done ? {} : {
          edge: "vert:" + low + ":" + high + ":" + leg.k,
          t: progress,
          dir: goingUp ? 1 : -1,
        });
      }
      left -= use;
      if (standing || left <= 0) break;
    }
    return cursor;
  }

  function poseAt(cells, walk, elapsed, goalCell) {
    return sample(cells, walk, elapsed, 1, (cell) => ({ x: cell.q, y: cell.r }), goalCell).pose;
  }

  function poseOnPath(cells, from, goalCell, mix) {
    const walk = plan(cells, from, goalCell);
    if (walk.steps <= 0 || mix >= 1) return workPose(goalCell);
    return poseAt(cells, walk, Math.floor(mix * walk.steps), goalCell);
  }

  function pointOnPath(cells, from, goalCell, fraction, radius, centerOf) {
    const walk = plan(cells, from, goalCell);
    if (walk.steps <= 0 || fraction >= 1) {
      const pose = workPose(goalCell);
      const angle = heading(cells, goalCell, 5, 0, radius, centerOf);
      return locate(cells, pose, angle, radius, centerOf, {});
    }
    return sample(cells, walk, fraction * walk.steps, radius, centerOf, goalCell);
  }

  function validLeg(leg, cellCount) {
    if (!leg || !Number.isSafeInteger(leg.ticks) || leg.ticks < 1) return false;
    if (leg.kind === "rim") {
      return Number.isSafeInteger(leg.cell) && leg.cell >= 0 && leg.cell < cellCount
        && Number.isSafeInteger(leg.k) && leg.k >= 0 && leg.k <= 5
        && Number.isSafeInteger(leg.s0) && Number.isSafeInteger(leg.s1)
        && leg.s0 >= 0 && leg.s0 <= motion.ticksPerEdge && leg.s1 >= 0 && leg.s1 <= motion.ticksPerEdge
        && leg.ticks === Math.abs(leg.s1 - leg.s0);
    }
    if (leg.kind !== "vert") return false;
    return Number.isSafeInteger(leg.from) && Number.isSafeInteger(leg.to) && Number.isSafeInteger(leg.k)
      && leg.from >= 0 && leg.to >= 0 && leg.from < cellCount && leg.to < cellCount && leg.from !== leg.to
      && leg.k >= 0 && leg.k <= 5 && Number.isSafeInteger(leg.z0) && leg.z0 >= 0 && leg.z0 < motion.verticalTicks
      && leg.ticks === motion.verticalTicks - leg.z0;
  }

  function validWalk(walk, cellCount) {
    if (!walk || !validPose(walk.from, cellCount) || !Number.isSafeInteger(walk.steps) || walk.steps < 0) return false;
    if (!Array.isArray(walk.legs) || walk.legs.length > 256) return false;
    if (walk.steps === 0) return walk.legs.length === 0;
    return walk.legs.every((leg) => validLeg(leg, cellCount))
      && walk.legs.reduce((sum, leg) => sum + leg.ticks, 0) === walk.steps;
  }

  function separate(marks) {
    const groups = new Map();
    for (const mark of marks) {
      const angle = Number.isFinite(mark.angle) ? mark.angle : 0;
      const normal = angle - Math.PI / 2;
      const slot = ((mark.id % 5) - 2) * motion.stackOffset;
      if (!mark.edge) {
        const around = (mark.id % 6) * Math.PI / 3;
        mark.x += Math.cos(around) * motion.stackOffset * 2;
        mark.y += Math.sin(around) * motion.stackOffset * 2;
        continue;
      }
      mark.x += Math.cos(normal) * slot;
      mark.y += Math.sin(normal) * slot;
      const list = groups.get(mark.edge) || [];
      list.push(mark);
      groups.set(mark.edge, list);
    }
    for (const group of groups.values()) {
      let pair = null;
      for (let left = 0; left < group.length; left++) {
        for (let right = left + 1; right < group.length; right++) {
          const a = group[left];
          const b = group[right];
          if (a.dir === b.dir || a.dir === undefined || b.dir === undefined) continue;
          const lead = a.t < b.t ? a : b;
          const follow = lead === a ? b : a;
          if (lead.dir !== 1 || follow.dir !== -1) continue;
          const gap = follow.t - lead.t;
          if (gap > motion.passGap) continue;
          const rank = a.id + b.id;
          if (!pair || rank < pair.rank || rank === pair.rank && Math.min(a.id, b.id) < pair.min) {
            pair = { a, b, gap, rank, min: Math.min(a.id, b.id) };
          }
        }
      }
      if (!pair) continue;
      const strength = Math.cos((pair.gap / motion.passGap) * Math.PI / 2) * motion.passOffset;
      for (const mark of [pair.a, pair.b]) {
        const normal = mark.angle - Math.PI / 2;
        mark.x += Math.cos(normal) * strength;
        mark.y += Math.sin(normal) * strength;
      }
    }
    return marks;
  }

  const comb = Object.freeze({
    motion, vertexQuant, vertexXY, workPose, arrivalPose, validPose, clonePose, advanceRing,
    plan, sample, poseAt, poseOnPath, pointOnPath, validWalk, separate,
  });
  if (typeof module === "object") module.exports = comb;
  else globalThis.CombWalk = comb;
})();
