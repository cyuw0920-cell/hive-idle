(() => {
  "use strict";

  const { flowerCapacity } = Colony.settings;

  function create(canvas, message, fitButton, closeButton) {
    let renderer;
    let layout;
    let scene;
    let nectarSignature;
    let shownCount = 0;
    let startedAt = -Infinity;
    let overview = true;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? 0 : 850;
    const butterflies = HiveScenery.butterflies();
    const orbit = HiveOrbit.attach(canvas, () => {}, {
      minPitch: -.48, initial: { yaw: -.71, pitch: .61, zoom: 1 },
    });

    function frameScene(wide) {
      overview = wide;
      fitButton.setAttribute("aria-pressed", wide);
      closeButton.setAttribute("aria-pressed", !wide);
      orbit.reset();
    }
    fitButton.addEventListener("click", () => frameScene(true));
    closeButton.addEventListener("click", () => frameScene(false));

    function connect() {
      try {
        renderer = HiveRenderer.create(canvas);
        layout = undefined;
        message.textContent = "";
        fitButton.disabled = closeButton.disabled = false;
      } catch {
        renderer = null;
        message.textContent = "無法啟動 WebGL，請切回 2D 繼續觀察。";
        fitButton.disabled = closeButton.disabled = true;
      }
    }

    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      renderer = null;
      message.textContent = "3D 畫面暫時中斷，可切回 2D 繼續觀察。";
      fitButton.disabled = closeButton.disabled = true;
    });
    canvas.addEventListener("webglcontextrestored", connect);
    connect();

    function draw(state, fraction, time) {
      if (!renderer) return;
      const cells = state.hive3d.cells;
      if (layout !== state.hive3d || cells.length !== shownCount) {
        const animate = layout === state.hive3d && cells.length > shownCount;
        scene = HiveWorld.create(cells);
        renderer.setCells(cells, animate && duration ? shownCount : cells.length, scene.portal);
        renderer.setTerrain(HiveLandscape.terrain(scene), scene.camera);
        renderer.setAtmosphere([HiveLandscape.clouds(scene, false), HiveLandscape.clouds(scene, true)], HiveLandscape.rain(scene));
        nectarSignature = undefined;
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
      renderer.draw(orbit.camera, { growth, workers, overview, emergence, weather, wildlife });
      const note = emergence ? "新工蜂羽化。" : elapsed < 5000 ? "蜂群剛擴建到第 " + shownCount + " 格。" : "";
      if (message.textContent !== note) message.textContent = note;
    }

    return { draw, hide() { layout = undefined; } };
  }

  globalThis.HiveView = Object.freeze({ create });
})();
