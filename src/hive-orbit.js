(() => {
  "use strict";

  function attach(canvas, changed, { minPitch = -1.5, initial = { yaw: .56, pitch: .57, zoom: 1 } } = {}) {
    const camera = { ...initial };
    const pointers = new Map();

    function rotate(dx, dy) {
      camera.yaw += dx;
      camera.pitch = Math.max(minPitch, Math.min(1.5, camera.pitch + dy));
      changed();
    }

    function magnify(ratio) {
      camera.zoom = Math.max(.60, Math.min(3, camera.zoom * ratio));
      changed();
    }

    function reset() {
      Object.assign(camera, initial);
      changed();
    }

    function fingerDistance() {
      if (pointers.size !== 2) return 0;
      const [a, b] = pointers.values();
      return Math.hypot(a.x - b.x, a.y - b.y);
    }

    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || pointers.size >= 2) return;
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });

    canvas.addEventListener("pointermove", (event) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const before = fingerDistance();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (before > 0) magnify(fingerDistance() / before);
      else if (pointers.size === 1) rotate((previous.x - event.clientX) * .009, (event.clientY - previous.y) * .009);
    });

    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(event, ({ pointerId }) => pointers.delete(pointerId));
    }

    canvas.addEventListener("wheel", (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      magnify(Math.exp(-event.deltaY * unit * .0018));
    }, { passive: false });

    canvas.addEventListener("keydown", (event) => {
      switch (event.key) {
        case "ArrowLeft": rotate(-.13, 0); break;
        case "ArrowRight": rotate(.13, 0); break;
        case "ArrowUp": rotate(0, .13); break;
        case "ArrowDown": rotate(0, -.13); break;
        case "+": case "=": magnify(1.13); break;
        case "-": magnify(1 / 1.13); break;
        case "Home": reset(); break;
        default: return;
      }
      event.preventDefault();
    });

    return { camera, reset };
  }

  globalThis.HiveOrbit = Object.freeze({ attach });
})();
