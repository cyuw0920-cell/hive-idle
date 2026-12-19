(() => {
  "use strict";

  // Initial feel at the 100 ms tick. Owner tunes these; simulation and 2D read the same values.
  const motion = {
    ticksPerEdge: 8,
    // Legacy (GAME-033/034) vertical seam length. Only old saves still name it; migration lands those bees.
    verticalTicks: 8,
    // GAME-035: going through an entrance takes portalTicks. The first half is at the entrance it leaves
    // (fading out), the second half at the entrance it comes out of (fading in).
    portalTicks: 8,
    entranceK: 4,
    pickupTicks: 10,
    feedTicks: 10,
    // GAME-035 nectar unloading: dwell at the cell, and how often a bee with nowhere to unload looks again.
    unloadTicks: 10,
    storeRetryTicks: 24,
    // GAME-034: Owner picked candidate C (worker 36). The queen is only a little longer than a worker.
    workerScale: 36,
    queenScaleX: 30.6,
    queenScaleY: 37.8,
    // Render-only crowding (GAME-034). Bees within crowdRadius of each other keep to their right and may
    // step onto the cell face, never more than maxDetour from the rim. None of this reaches the simulation.
    crowdRadius: 26,
    crowdShift: 20,
    maxDetour: 24,
    dwellSpread: 5,
    // Idle (GAME-034): a path spot sits at this tick of its edge; a woken bee clears the cell for wakeTicks.
    restSlot: 4,
    wakeTicks: 20,
    settleTicks: 8,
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
    return pose.s === 0 && Number.isSafeInteger(pose.z) && pose.z >= 1 && pose.z < Math.max(motion.verticalTicks, motion.portalTicks)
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

  // GAME-035 entrances. Each layer's earliest cell carries its fixed entrance at corner entranceK; growth never
  // moves it. A group of cells on a layer that is not yet joined to that cell along the rims (an island that grew
  // from another layer) gets a temporary entrance at its own earliest cell, so every cell stays reachable on foot.
  // Owner decision (GAME-035): the temporary one goes away as soon as the island joins the main part.
  // `of[i]` is the entrance a bee uses for cell i. Everything here derives from the cell list alone.
  const entranceMemory = new WeakMap();
  function entrances(cells) {
    const known = entranceMemory.get(cells);
    if (known && known.length === cells.length) return known;
    const parent = cells.map((_, index) => index);
    const find = (i) => parent[i] === i ? i : (parent[i] = find(parent[i]));
    const indexOf = new Map(cells.map((cell, index) => [cell.q + "," + cell.r + "," + cell.layer, index]));
    const sides = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
    cells.forEach((cell, index) => {
      for (const [dq, dr] of sides) {
        const other = indexOf.get((cell.q + dq) + "," + (cell.r + dr) + "," + cell.layer);
        if (other !== undefined) parent[find(other)] = find(index);
      }
    });
    const earliest = new Map();
    cells.forEach((_, index) => {
      const root = find(index);
      if (!earliest.has(root)) earliest.set(root, index);
    });
    const main = new Map();
    cells.forEach((cell, index) => { if (!main.has(cell.layer)) main.set(cell.layer, index); });
    const of = cells.map((_, index) => earliest.get(find(index)));
    const list = [...new Set(of)].sort((a, b) => a - b);
    const mains = new Set(main.values());
    const result = { length: cells.length, list, of, set: new Set(list), temporary: list.filter((index) => !mains.has(index)) };
    entranceMemory.set(cells, result);
    return result;
  }

  const entrancePose = (cells, cellIndex) => ({ cell: entrances(cells).of[cellIndex], k: motion.entranceK, s: 0 });

  // A pose or leg crossing between two entrances (GAME-035). The old vertical seam is not one.
  function portalOk(cells, from, to, k) {
    const gates = entrances(cells).set;
    return k === motion.entranceK && gates.has(from) && gates.has(to) && from !== to;
  }

  function buildGraph(cells) {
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
    });
    // GAME-035: the vertical seams are gone. Every entrance links straight to every other one.
    const gates = entrances(cells).list;
    const k = motion.entranceK;
    for (const from of gates) {
      for (const to of gates) {
        if (from !== to) link(node(from, k), node(to, k), { kind: "portal", from, to, k, z0: 0, ticks: motion.portalTicks });
      }
    }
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
    return { kind: edge.kind, from: edge.from, to: edge.to, k: edge.k, z0: edge.z0, ticks: edge.ticks };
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

  // goalK picks the vertex of the goal cell. Work trips use vertex 0; idle bees walk to other corners (GAME-034).
  function plan(cells, pose, goalCell, goalK = 0) {
    const goal = { cell: goalCell, k: goalK, s: 0 };
    if (!cells[goalCell]) return emptyWalk(goal);
    const key = pose.cell + ":" + pose.k + ":" + pose.s + ":" + (pose.z ?? "-") + ":" + (pose.to ?? "-") + ">" + goalCell
      + (goalK ? "/" + goalK : "");
    let memory = graphs.get(cells);
    if (!memory || memory.length !== cells.length) {
      memory = { length: cells.length, graph: buildGraph(cells), plans: new Map() };
      graphs.set(cells, memory);
    }
    // TECH-013: the key leaves out fromCell/fromK, so an entry keeps only what the key decides (steps, legs) and
    // whether its start is the caller's pose. Every call gets its own walk and its own `from`: the caller's pose
    // (with the caller's fromCell/fromK) or, for a walk that never leaves the goal (emptyWalk), the goal pose as
    // before. plan() no longer depends on which bee filled the cache first, nor on a reload emptying it.
    const cached = memory.plans.get(key);
    if (cached) return handOut(cached);
    const graph = memory.graph;
    const goalId = graph.node(goalCell, goalK).id;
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
      const ticks = motion.portalTicks;
      const chosen = choose([
        { id: graph.node(pose.to, pose.k).id, cost: ticks - pose.z,
          leg: { kind: "portal", from: pose.cell, to: pose.to, k: pose.k, z0: pose.z, ticks: ticks - pose.z } },
        { id: graph.node(pose.cell, pose.k).id, cost: pose.z,
          leg: { kind: "portal", from: pose.to, to: pose.cell, k: pose.k, z0: ticks - pose.z, ticks: pose.z } },
      ]);
      if (!chosen) return store(emptyWalk(goal), false);
      return store(walkFrom(pose, chosen.prefix.ticks ? [chosen.prefix, ...chosen.legs] : chosen.legs), true);
    }
    if (pose.s === 0) {
      const start = graph.node(pose.cell, pose.k);
      if (start.id === goalId) return store(emptyWalk(goal), false);
      const search = dijkstra(graph, start.id, goalId);
      if (!search.dist.has(goalId)) return store(emptyWalk(goal), false);
      return store(walkFrom(pose, hops(search.prev, goalId)), true);
    }
    const chosen = choose([
      { id: graph.node(pose.cell, (pose.k + 1) % 6).id, cost: motion.ticksPerEdge - pose.s,
        leg: { kind: "rim", cell: pose.cell, k: pose.k, s0: pose.s, s1: motion.ticksPerEdge, ticks: motion.ticksPerEdge - pose.s } },
      { id: graph.node(pose.cell, pose.k).id, cost: pose.s,
        leg: { kind: "rim", cell: pose.cell, k: pose.k, s0: pose.s, s1: 0, ticks: pose.s } },
    ]);
    if (!chosen) return store(emptyWalk(goal), false);
    const legs = chosen.prefix.ticks ? [chosen.prefix, ...chosen.legs] : chosen.legs;
    return store(walkFrom(pose, legs), true);
    function store(walk, fromCaller) {
      const entry = { walk, fromCaller };
      memory.plans.set(key, entry);
      return handOut(entry);
    }
    function handOut({ walk, fromCaller }) {
      return { from: clonePose(fromCaller ? pose : walk.from), steps: walk.steps, legs: walk.legs };
    }
  }

  function endPose(cells, leg, goalCell) {
    if (leg.kind !== "rim") return { cell: leg.to, k: leg.k, s: 0 };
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

  // A bee going through an entrance fades out at the one it leaves and fades in at the one it comes out of.
  function portalFade(z, ticks) {
    const half = ticks / 2;
    return z < half ? 1 - z / half : (z - half) / half;
  }

  function locate(cells, pose, angle, radius, centerOf, edge) {
    const crossing = pose.z !== undefined && pose.z >= motion.portalTicks / 2;
    const cell = cells[crossing ? pose.to : pose.cell];
    const point = pose.z === undefined
      ? (() => {
        const next = (pose.k + 1) % 6;
        const from = vertexXY(cell, pose.k, radius, centerOf);
        const to = vertexXY(cell, next, radius, centerOf);
        const mix = pose.s / motion.ticksPerEdge;
        return { x: from.x + (to.x - from.x) * mix, y: from.y + (to.y - from.y) * mix };
      })()
      : vertexXY(cell, pose.k, radius, centerOf);
    const layer = cell.layer;
    const alpha = pose.z === undefined ? 1 : Math.max(0, Math.min(1, portalFade(pose.z, motion.portalTicks)));
    return { x: point.x, y: point.y, layer, angle, alpha, pose: clonePose(pose), ...edge };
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
        // Inside an entrance the bee is not on a rim edge, so the crowd shift leaves it alone.
        cursor = locate(cells, at, cursor.angle, radius, centerOf, {});
      }
      left -= use;
      if (standing || left <= 0) break;
    }
    return cursor;
  }

  function poseAt(cells, walk, elapsed, goalCell) {
    return sample(cells, walk, elapsed, 1, (cell) => ({ x: cell.q, y: cell.r }), goalCell).pose;
  }

  // The pose after `elapsed` ticks of a walk, with no drawing geometry (GAME-034: idle walks update it every
  // tick). At 0 ticks it is the walk's own start, never the raw start of a leg walked backwards.
  function poseAlong(cells, walk, elapsed) {
    let left = Math.max(0, Math.min(walk.steps, elapsed));
    let at = clonePose(walk.from);
    if (!walk.legs.length || left === 0) return at;
    for (const leg of walk.legs) {
      const use = Math.min(left, leg.ticks);
      if (leg.kind === "rim") {
        const dir = leg.s1 >= leg.s0 ? 1 : -1;
        at = use >= leg.ticks ? endPose(cells, leg) : { cell: leg.cell, k: leg.k, s: leg.s0 + dir * use };
      } else {
        at = use >= leg.ticks ? endPose(cells, leg) : { cell: leg.from, k: leg.k, s: 0, z: leg.z0 + use, to: leg.to };
        if (at.z !== undefined && !Number.isInteger(at.z)) at.z = Math.floor(at.z);
      }
      left -= use;
      if (left <= 0) break;
    }
    return at;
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
    if (leg.kind !== "vert" && leg.kind !== "portal") return false;
    const ticks = leg.kind === "portal" ? motion.portalTicks : motion.verticalTicks;
    return Number.isSafeInteger(leg.from) && Number.isSafeInteger(leg.to) && Number.isSafeInteger(leg.k)
      && leg.from >= 0 && leg.to >= 0 && leg.from < cellCount && leg.to < cellCount && leg.from !== leg.to
      && leg.k >= 0 && leg.k <= 5 && Number.isSafeInteger(leg.z0) && leg.z0 >= 0 && leg.z0 < ticks
      && leg.ticks === ticks - leg.z0;
  }

  // GAME-035 (save v13): a walk or pose may only cross between entrances. A legacy vertical seam is not allowed.
  function routeOk(cells, walk) {
    return !!walk && walk.legs.every((leg) => leg.kind === "rim" || leg.kind === "portal" && portalOk(cells, leg.from, leg.to, leg.k))
      && (walk.from === undefined || poseOk(cells, walk.from));
  }

  function poseOk(cells, pose) {
    return !pose || pose.z === undefined || portalOk(cells, pose.cell, pose.to, pose.k);
  }

  // Old saves: a bee on a removed vertical seam lands on whichever end it is nearer (replayable, no new edge).
  function landPose(pose) {
    if (!pose || pose.z === undefined) return pose;
    return { cell: pose.z < motion.verticalTicks / 2 ? pose.cell : pose.to, k: pose.k, s: 0 };
  }

  const hasSeam = (walk) => !!walk && Array.isArray(walk.legs) && walk.legs.some((leg) => leg.kind === "vert");

  function validWalk(walk, cellCount) {
    if (!walk || !validPose(walk.from, cellCount) || !Number.isSafeInteger(walk.steps) || walk.steps < 0) return false;
    if (!Array.isArray(walk.legs) || walk.legs.length > 256) return false;
    if (walk.steps === 0) return walk.legs.length === 0;
    return walk.legs.every((leg) => validLeg(leg, cellCount))
      && walk.legs.reduce((sum, leg) => sum + leg.ticks, 0) === walk.steps;
  }

  // Canonical id of one rim edge: the two shared corner vertices, so neighbouring cells name it alike.
  // Cached per cell list: idle spots look these up often, and cells only ever get appended.
  const edgeKeys = new WeakMap();
  function edgeKey(cells, cellIndex, k) {
    let keys = edgeKeys.get(cells);
    if (!keys) edgeKeys.set(cells, keys = []);
    const slot = cellIndex * 6 + k;
    if (keys[slot] !== undefined) return keys[slot];
    const cell = cells[cellIndex];
    const a = vertexQuant(cell.q, cell.r, cell.layer, k);
    const b = vertexQuant(cell.q, cell.r, cell.layer, (k + 1) % 6);
    return keys[slot] = a < b ? a + ">" + b : b + ">" + a;
  }

  // GAME-034 crowding, 2D only. Every bee near another keeps to its own right, so two bees meeting head-on pass
  // on opposite sides and a bee reaching a resting one walks around it over the cell face. Bees going the same way
  // also part by ID. The shift is a smooth function of the drawn positions this frame: it does not depend on the
  // array order, has no memory between frames, and never feeds back into the simulation.
  function separate(marks) {
    const reach = motion.crowdRadius;
    // The shift follows the heading, which turns at once at a corner. Fading it out toward both ends of an edge
    // keeps the drawn path continuous through every turn (0 at a corner, full in the middle of an edge).
    const along = (mark) => mark.edge && Number.isFinite(mark.t) ? Math.sin(Math.PI * Math.max(0, Math.min(1, mark.t))) : 0;
    const grid = new Map();
    const slot = (x, y) => Math.floor(x / reach) + ":" + Math.floor(y / reach);
    for (const mark of marks) {
      if (!Number.isFinite(mark.angle)) mark.angle = 0;
      if (!Number.isFinite(mark.x) || !Number.isFinite(mark.y)) continue;
      const key = slot(mark.x, mark.y);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(mark);
    }
    const shifts = marks.map((mark) => {
      if (!Number.isFinite(mark.x) || !Number.isFinite(mark.y)) return null;
      const cx = Math.floor(mark.x / reach);
      const cy = Math.floor(mark.y / reach);
      const hx = Math.cos(mark.angle);
      const hy = Math.sin(mark.angle);
      const fade = along(mark);
      let side = 0;
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (const other of grid.get(gx + ":" + gy) || []) {
            if (other === mark) continue;
            const distance = Math.hypot(other.x - mark.x, other.y - mark.y);
            if (distance >= reach) continue;
            const weight = (1 - distance / reach) ** 2;
            side += weight;
            const same = Math.max(0, hx * Math.cos(other.angle) + hy * Math.sin(other.angle)) * along(other);
            if (same > 0 && other.id !== mark.id) side += weight * same * (mark.id < other.id ? .5 : -.5);
          }
        }
      }
      const shift = Math.max(-motion.maxDetour, Math.min(motion.maxDetour, side * motion.crowdShift)) * fade;
      const out = { x: -hy * shift, y: hx * shift };
      // Bees standing still on the same corner (work vertex, fallback rest) fan out by ID. A bee walking through
      // a corner does not, so it never blips sideways for one frame there.
      if (mark.still && !mark.edge && !mark.inCell) {
        const around = (mark.id % 6) * Math.PI / 3;
        out.x += Math.cos(around) * motion.dwellSpread;
        out.y += Math.sin(around) * motion.dwellSpread;
      }
      return out;
    });
    marks.forEach((mark, index) => {
      if (!shifts[index]) return;
      mark.x += shifts[index].x;
      mark.y += shifts[index].y;
    });
    return marks;
  }

  const comb = Object.freeze({
    motion, vertexQuant, vertexXY, workPose, arrivalPose, validPose, clonePose, advanceRing,
    plan, sample, poseAt, poseAlong, poseOnPath, pointOnPath, validWalk, separate, edgeKey,
    entrances, entrancePose, portalOk, portalFade, routeOk, poseOk, landPose, hasSeam,
  });
  if (typeof module === "object") module.exports = comb;
  else globalThis.CombWalk = comb;
})();
