(() => {
  "use strict";

  // GAME-038-B B2: the fish clock, in seconds. It adds the real time between frames (never the game speed, so 1/2/4x
  // do not hurry the fish), adds nothing while paused (the fish and their tails freeze and carry on from there), and
  // adds at most fishMaxStep per frame, so a tab or a view that comes back after a long gap does not jump the fish
  // ahead. Reduced motion: no clock, no fish. The fish schedule and the swim are stateless functions of this clock.
  const fishMaxStep = .1;
  function fishClockStep(clock, { dt, paused = false, reducedMotion = false } = {}) {
    if (reducedMotion) return undefined;
    return (clock ?? 0) + (paused || !(dt > 0) ? 0 : Math.min(dt, fishMaxStep));
  }
  if (typeof module === "object") {
    module.exports = { fishClockStep, fishMaxStep };
    return;
  }

  const { flowerCapacity } = Colony.settings;

  // GAME-030: the close-up framing was removed from the UI; the scene always uses the overview.
  // onAvailability(false) lets the HUD disable its centre control while WebGL is unavailable.
  function create(canvas, message, onAvailability = () => {}) {
    let renderer;
    let layout;
    let scene;
    let nectarSignature;
    let shownCount = 0;
    let startedAt = -Infinity;
    // GAME-038-A: one cached landscape base for the current save (input: landscape seed only), and which renderer and
    // seed it was last uploaded to. Expansion keeps both; a new GL context or another save uploads it again.
    let landscapeBase;
    let baseShown;
    // GAME-038-B B2: the water surface (no seed) and the fish styles of this landscape seed, cached like the base.
    let waterSurface;
    let fishLook;
    // The fish clock and the frame time it last advanced at. The game has no pause yet (the pause button is "尚未開放"):
    // fishPaused stays false until a pause exists to drive it.
    let fishClock = 0;
    let fishFrameAt;
    let fishPaused = false;
    const overview = true;
    // GAME-038-C: the outside look is the habitat tier of cells.length (HiveHabitat.tierFor). Development and acceptance
    // switch, never in the game UI and never saved: ?habitat=small|medium|large forces a tier, ?habitat=cells shows the
    // previous per-cell look (kept as the fallback until the Owner accepts the habitats). No parameter: the normal game.
    const habitatParam = new URLSearchParams(location.search).get("habitat");
    const cellLook = habitatParam === "cells";
    const forcedTier = HiveHabitat.named(habitatParam);
    let shownTier;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? 0 : 850;
    const butterflies = HiveScenery.butterflies();
    const orbit = HiveOrbit.attach(canvas, () => {}, {
      minPitch: -.48, initial: { yaw: -.71, pitch: .61, zoom: 1 },
    });


    function connect() {
      try {
        renderer = HiveRenderer.create(canvas);
        layout = undefined;
        message.textContent = "";
        onAvailability(true);
      } catch {
        renderer = null;
        message.textContent = "無法啟動 WebGL，請切回 2D 繼續觀察。";
        onAvailability(false);
      }
    }

    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      renderer = null;
      message.textContent = "3D 畫面暫時中斷，可切回 2D 繼續觀察。";
      onAvailability(false);
    });
    canvas.addEventListener("webglcontextrestored", connect);
    connect();

    // Builds the outside world: the habitat of `tier`, or the per-cell look (fallback) when tier is undefined.
    function rebuild(state, tier, animate) {
      const cells = state.hive3d.cells;
      if (tier) {
        scene = HiveWorld.habitat(tier);
        renderer.setHabitat(HiveHabitat.mesh(tier), scene.cover);
      } else {
        scene = HiveWorld.create(cells);
        renderer.setCells(cells, animate && duration ? shownCount : cells.length, scene.portal);
      }
      const landscapeSeed = HiveLandscape.landscapeSeed(state.hive3d.seed);
      if (landscapeBase?.seed !== landscapeSeed) landscapeBase = { seed: landscapeSeed, ...HiveLandscape.baseParts(landscapeSeed) };
      if (baseShown?.renderer !== renderer || baseShown.seed !== landscapeSeed) {
        renderer.setBase(landscapeBase.data, landscapeBase.solidFrom);
        waterSurface ??= HiveLandscape.water();
        if (fishLook?.seed !== landscapeSeed) fishLook = { seed: landscapeSeed, styles: HiveLandscape.fishStyles(landscapeSeed) };
        renderer.setWater(waterSurface);
        renderer.setFish(fishLook.styles, landscapeSeed);
        baseShown = { renderer, seed: landscapeSeed };
      }
      const nearLayer = HiveLandscape.nearParts(scene, landscapeSeed);
      renderer.setTerrain(nearLayer.data, scene.camera, nearLayer.solidFrom);
      renderer.setFishCover(HiveLandscape.fishCover(scene, landscapeSeed));
      renderer.setAtmosphere([HiveLandscape.clouds(scene, false), HiveLandscape.clouds(scene, true)], HiveLandscape.rain(scene));
      nectarSignature = undefined;
    }

    function draw(state, fraction, time) {
      if (!renderer) return;
      const cells = state.hive3d.cells;
      if (layout !== state.hive3d || cells.length !== shownCount) {
        const animate = layout === state.hive3d && cells.length > shownCount;
        const tier = cellLook ? undefined : forcedTier ?? HiveHabitat.tierFor(cells.length);
        // A habitat only changes when the tier does (or on a new save or GL context): growth inside a tier rebuilds
        // nothing, and a new tier replaces only the hive tree, the nest and what depends on them (near layer, clouds and
        // rain shelter); the cached landscape base is never rebuilt. A new world object also starts new flight routes.
        if (cellLook || layout !== state.hive3d || tier !== shownTier) rebuild(state, tier, animate);
        shownTier = tier;
        layout = state.hive3d;
        shownCount = cells.length;
        startedAt = animate ? time : -Infinity;
        message.textContent = animate ? "蜂群剛擴建到第 " + shownCount + " 格。" : "";
      }

      const nectar = state.flowers.map((flower) => flower.nectar).join(",");
      if (nectarSignature !== nectar) {
        renderer.setFlowers(HiveLandscape.flowers(scene, state.flowers, flowerCapacity));
        nectarSignature = nectar;
      }
      const elapsed = time - startedAt;
      const progress = duration ? Math.min(1, Math.max(0, elapsed / duration)) : 1;
      const growth = .20 + .80 * (1 - (1 - progress) ** 3);
      const workers = HiveWorld.workers(scene, state.bees, fraction, overview ? 16 : 24);
      const age = state.emergence ? state.tick - state.emergence.tick : Infinity;
      const emergence = age < 45 ? {
        x: scene.portal.x - .24 - age * .022, y: scene.portal.y + .08 + age * .011,
        z: scene.portal.z, size: 17 + age * .32,
      } : undefined;
      const weather = HiveWeather.sample(state.tick, state.weatherStart, fraction);
      weather.motion = reducedMotion ? 0 : (state.tick + fraction) * Colony.settings.stepMs / 1000;
      const wildlife = butterflies(scene.ground, weather.motion, weather.cover);
      // Fish swim on their own clock (fishClockStep): real time, not game speed; reduced motion shows no fish.
      fishClock = fishClockStep(fishClock, { dt: fishFrameAt === undefined ? 0 : (time - fishFrameAt) / 1000, paused: fishPaused, reducedMotion });
      fishFrameAt = time;
      renderer.draw(orbit.camera, { growth, workers, overview, emergence, weather, wildlife, fishClock });
      const note = emergence ? "新工蜂羽化。" : elapsed < 5000 ? "蜂群剛擴建到第 " + shownCount + " 格。" : "";
      if (message.textContent !== note) message.textContent = note;
    }

    return { draw, hide() { layout = undefined; }, reset: orbit.reset, available: () => Boolean(renderer) };
  }

  globalThis.HiveView = Object.freeze({ create });
})();
