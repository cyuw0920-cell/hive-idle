(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const canvas = byId("hive-view");
  const count = byId("cell-count");
  const layers = byId("layer-count");
  const target = byId("target-count");
  const toggle = byId("toggle-growth");
  const newColony = byId("new-colony");
  const fit = byId("fit-view");
  const status = byId("growth-status");
  const error = byId("view-error");

  const orbit = HiveOrbit.attach(canvas, invalidate);
  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const growthInterval = 560;
  let seed = newSeed();
  let hive = HiveGrowth.create(seed);
  let renderer;
  let scheduled = false;
  let paused = false;
  let timer;

  function invalidate() {
    if (scheduled || !renderer) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      renderer?.draw(orbit.camera);
    });
  }

  function updateHive() {
    renderer?.setCells(hive.cells);
    count.textContent = hive.cells.length;
    layers.textContent = new Set(hive.cells.map((cell) => cell.layer)).size;
    const finished = hive.cells.length >= Number(target.value);
    toggle.disabled = finished || !renderer;
    toggle.textContent = paused ? "繼續生長" : "暫停生長";
    toggle.setAttribute("aria-pressed", paused);
    status.textContent = finished ? "已長到選定規模。" : paused ? "生長已暫停。" : "蜂群正沿著相鄰的蜂巢格自行擴建。";
    invalidate();
  }

  function connectRenderer() {
    try {
      renderer = HiveRenderer.create(canvas);
      error.hidden = true;
      for (const control of [target, newColony, fit]) control.disabled = false;
      updateHive();
      clearInterval(timer);
      timer = setInterval(() => {
        if (!renderer || paused || document.hidden || hive.cells.length >= Number(target.value)) return;
        hive.grow();
        updateHive();
      }, growthInterval);
    } catch (failure) {
      renderer = null;
      error.textContent = "無法啟動 3D 畫面。請檢查瀏覽器的 WebGL 或回到 2D 遊戲。";
      error.hidden = false;
      status.textContent = "目前無法觀察 3D 生長。";
      for (const control of [target, toggle, newColony, fit]) control.disabled = true;
      console.warn(failure);
    }
  }

  fit.addEventListener("click", orbit.reset);
  toggle.addEventListener("click", () => {
    paused = !paused;
    updateHive();
  });
  target.addEventListener("change", () => {
    const desired = Number(target.value);
    if (hive.cells.length > desired) {
      hive = HiveGrowth.create(seed);
      while (hive.cells.length < desired) hive.grow();
    }
    updateHive();
  });
  newColony.addEventListener("click", () => {
    seed = newSeed();
    hive = HiveGrowth.create(seed);
    paused = false;
    orbit.reset();
    updateHive();
  });
  new ResizeObserver(invalidate).observe(canvas);
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    renderer = null;
    error.textContent = "3D 畫面暫時中斷，正在等待瀏覽器恢復。";
    error.hidden = false;
    for (const control of [target, toggle, newColony, fit]) control.disabled = true;
  });
  canvas.addEventListener("webglcontextrestored", connectRenderer);
  connectRenderer();
})();
