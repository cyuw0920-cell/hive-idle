(() => {
  "use strict";

  const colony = typeof module === "object" ? require("./colony.js") : Colony;
  const space = typeof module === "object" ? require("./hive-space.js") : HiveGrowth;
  const flight = typeof module === "object" ? require("./hive-flight.js") : HiveFlight;
  const shell = typeof module === "object" ? require("./hive-shell.js") : HiveShell;
  // GAME-038-C habitat tiers (absent on pages that only load the cell look, e.g. the 3D prototype).
  const habitats = typeof module === "object" ? require("./hive-habitat.js") : globalThis.HiveHabitat;
  const routes = new WeakMap();
  const indoors = new Set(["rest", "fan", "haul", "leave", "store"]);

  function treeAt([tx, tz], y, forkHeight, foot) {
    const base = [tx, y - .02, tz];
    const fork = [tx + .10, forkHeight, tz];
    const trunkTop = [tx - .34, 1.36, tz - .21];
    const crown = [tx - .64, 1.93, tz - .42];
    const mid = [tx * .58, forkHeight + .11, tz * .54];
    const end = [-.52, forkHeight + .23, -.23];
    const branch = (from, to, start, end, sides = 8, tone = 1) => ({ from, to, start, end, sides, tone });
    const branches = [
      branch(base, fork, .72, .51, 9),
      branch(fork, trunkTop, .51, .32, 9),
      branch(trunkTop, crown, .32, .16),
      branch(fork, mid, .49, .42),
      branch(mid, end, .42, .30),
      branch(end, [0, foot + .018, 0], .30, .225, 8, 1.07),
      branch([tx - .20, .68, tz - .08], [tx - 1.34, 1.53, tz - .72], .31, .13, 7),
      branch([tx - .33, 1.20, tz - .28], [tx - .19, 1.78, tz - 1.48], .23, .11, 7),
    ];
    const crowns = [
      { center: [tx - .60, 1.89, tz - .51], radii: [1.29, 1.06, 1.06], tint: [.52, .69, .36], sides: 9, turn: .3 },
      { center: [tx - 1.54, 1.55, tz - .76], radii: [1.08, .80, .97], tint: [.42, .61, .34], sides: 8, turn: -.4 },
      { center: [tx - .32, 1.93, tz - 1.67], radii: [.99, .82, .90], tint: [.57, .72, .40], sides: 8, turn: .4 },
    ];
    return { branches, crowns };
  }

  function riverSection(x) {
    return {
      center: -11.8 + 1.42 * Math.sin(x * .21) + .81 * Math.sin(x * .41 + 1.25),
      halfWidth: 2.09 + .39 * Math.cos(x * .19 - .3) + .22 * Math.sin(x * .39),
    };
  }

  // Ground-plane (x, z) of the flower and water targets. They never depend on the hive, so the cached landscape base
  // layer (GAME-038-A) can place its clearings without a world.
  function sites() {
    return {
      flowers: colony.flowerSites.map((site) => [(site.x - colony.home.x) * .033, (site.y - colony.home.y) * .036]),
      water: colony.waterSites.map((site) => {
        const x = (site.x - colony.home.x) * .033;
        const { center, halfWidth } = riverSection(x);
        return [x, center + halfWidth + .18];
      }),
    };
  }

  function create(cells) {
    const centers = cells.map(space.center);
    const lowest = Math.min(...centers.map((point) => point[1]));
    const highest = Math.max(...centers.map((point) => point[1]));
    const ground = Math.min(-5.05, lowest - 2.25);
    const trunk = [Math.min(-3.9, Math.min(...centers.map((point) => point[0])) - 2.1), -2.8];
    const column = cells.filter(({ q, r }) => q === 0 && r === 0);
    const foot = Math.min(...column.map((cell) => space.center(cell)[1])) - .49;
    const forkHeight = Math.max(ground + .9, Math.min(lowest - .92, foot - 1));
    const portal = shell.entrance(cells);
    const entrance = portal.point;

    const { flowers, waterSites } = targets(ground);
    const sky = Math.max(3.2, highest + 1.02);
    const worldCenter = [Math.min(0, (trunk[0] + 5.3) * .38), (ground + Math.max(1.8, highest + .42)) * .5 - .45, .38];
    const hiveExtent = Math.max(...centers.map((point) =>
      Math.hypot(...point.map((value, axis) => value - worldCenter[axis])))) + 1;
    const camera = { center: worldCenter, ground,
      radius: Math.max(10.1, hiveExtent, Math.abs(trunk[0] - worldCenter[0]) + 2.8) };
    const tree = treeAt(trunk, ground, forkHeight, foot);
    const right = Math.max(...centers.map((point) => point[0])) + 2.6;
    const left = trunk[0] - 3.4;
    const [gx, , gz] = entrance;
    const bends = [[gx - 2.5, gz], [gx - 2.1, gz + 3], [gx - 2.1, gz - 3],
      [left, gz + 2], [left, gz - 4], [right, gz + 3], [right, gz - 3]];
    return { ground, trunk, foot, entrance, portal, flowers, waterSites, sky, camera, tree, bends,
      obstacles: flight.obstacles(centers, tree, cells.findIndex((cell) => space.key(cell) === portal.cell), portal) };
  }

  // The array index is the same target ID used by Colony. Y is presentation-only.
  function targets(ground) {
    const plane = sites();
    return {
      flowers: colony.flowerSites.map((site, id) => ({
        id, name: site.name, bloom: [plane.flowers[id][0], ground + .87 + id % 3 * .1, plane.flowers[id][1]],
      })),
      waterSites: plane.water.map(([x, z]) => [x, ground + .34, z]),
    };
  }

  // GAME-038-C: the world of one habitat tier (HiveHabitat). Fixed per tier: no cell is read, so the ground, the targets,
  // the river and every landscape layer stay where they are when the tier changes. The fields are those of create();
  // nest (the blobs) and cover (what hides the river from the fish) are added.
  function habitat(tier) {
    const ground = habitats.ground;
    const tree = habitats.tree(tier);
    const portal = habitats.portal(tier);
    const entrance = portal.point;
    const nestBoxes = habitats.nestBoxes(tier);
    const { flowers, waterSites } = targets(ground);
    const reach = [...nestBoxes, ...tree.crowns.map(({ center, radii }) => [[center[0] - radii[0], 0, 0], [center[0] + radii[0], 0, 0]])];
    const left = Math.min(...reach.map(([min]) => min[0])) - 3.0;
    const right = Math.max(...reach.map(([, max]) => max[0])) + 2.6;
    const [gx, , gz] = entrance;
    const bends = [[gx - 2.5, gz], [gx - 2.1, gz + 3], [gx - 2.1, gz - 3],
      [left, gz + 2], [left, gz - 4], [right, gz + 3], [right, gz - 3]];
    return { habitat: tier.name, ground, trunk: [0, 0], entrance, portal, flowers, waterSites, sky: habitats.sky,
      camera: { center: [...tier.camera.center], ground, radius: tier.camera.radius }, tree, bends,
      nest: habitats.blobs(tier), cover: habitats.cover(tier), obstacles: flight.solids(nestBoxes, tree) };
  }

  function travel(world, bloom, target, index, returning, t) {
    let cache = routes.get(world);
    if (!cache) {
      cache = new Map();
      routes.set(world, cache);
    }
    const lane = index % 7;
    const id = target * 14 + lane * 2 + Number(returning);
    if (!cache.has(id)) cache.set(id, flight.plan(world, bloom, lane, returning));
    const route = cache.get(id);
    return route ? flight.at(route, returning ? 1 - t : t) : null;
  }

  function flightPoint(world, bee, index, frame = 0) {
    if (bee.phase === "unload" || bee.phase === "receive") return null;
    // Indoor phases, including GAME-035's walk to an entrance (leave) and nectar unloading (store).
    if (indoors.has(bee.phase)) return null;
    // GAME-036: asleep indoors is inside; asleep out in the field is drawn, still, where its trip froze.
    if (bee.phase === "sleep" && !bee.sleep.outside) return null;
    const water = colony.isWaterTarget(bee.target);
    const destination = water ? world.waterSites[bee.target - world.flowers.length] : world.flowers[bee.target]?.bloom;
    if (!destination) return null;
    const { phase, progress: t } = colony.flightProgress(bee, frame);
    const [x, y, z] = destination;
    const landing = [x, water ? y : y + .25, z];
    const lane = (index % 7 - 3) * .12;
    if (phase === "gather") {
      const taper = Math.sin(Math.PI * t);
      const sway = (index % 5 - 2) * .09;
      return { x: x + (sway + Math.sin(t * 6.28) * .19) * taper,
        y: landing[1] + (water ? .045 : .14) * taper, z: z + (lane + Math.cos(t * 6.28) * .12) * taper,
        carrying: false };
    }

    const p = travel(world, landing, bee.target, index, phase === "inbound", t);
    return p && { x: p[0], y: p[1], z: p[2], carrying: bee.cargo > 0, water };
  }

  function workers(world, bees, frame, limit) {
    const active = [];
    bees.forEach((bee, index) => {
      if (!indoors.has(bee.phase) && !(bee.phase === "sleep" && !bee.sleep.outside)) active.push({ bee, index });
    });
    const visible = Math.min(limit, active.length);
    return Array.from({ length: visible }, (_, rank) => {
      const { bee, index } = active[Math.floor(rank * active.length / visible)];
      return flightPoint(world, bee, index, frame);
    }).filter(Boolean);
  }

  const world = Object.freeze({ create, habitat, flightPoint, workers, riverSection, sites });
  if (typeof module === "object") module.exports = world;
  else globalThis.HiveWorld = world;
})();
