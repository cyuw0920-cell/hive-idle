(() => {
  "use strict";

  function create(width, height) {
    const center = { x: width / 2, y: height / 2 };
    let zoom = 1;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

    function move(x, y) {
      center.x = clamp(x, 0, width);
      center.y = clamp(y, 0, height);
    }

    function transform() {
      return { zoom, x: width / 2 - center.x * zoom, y: height / 2 - center.y * zoom };
    }

    function moveAnchor(before, after, ratio = 1) {
      const change = transform();
      const world = { x: (before.x - change.x) / zoom, y: (before.y - change.y) / zoom };
      zoom = clamp(zoom * ratio, .65, 4);
      move(world.x - (after.x - width / 2) / zoom, world.y - (after.y - height / 2) / zoom);
    }

    function reset() {
      zoom = 1;
      move(width / 2, height / 2);
    }

    function focus(x, y, magnification = 2.6) {
      zoom = clamp(magnification, .65, 4);
      move(x, y);
    }

    return { transform, moveAnchor, reset, focus };
  }

  function attach(canvas, resetButton, onTap) {
    const camera = create(canvas.width, canvas.height);
    const pointers = new Map();
    let tap = null;
    const nearStart = (event) => tap?.id === event.pointerId &&
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 7;
    const center = { x: canvas.width / 2, y: canvas.height / 2 };
    const position = (event) => {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * canvas.width / rect.width,
        y: (event.clientY - rect.top) * canvas.height / rect.height };
    };
    function gesture() {
      const [a, b] = pointers.values();
      return b ? { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : { center: a, span: 1 };
    }

    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || pointers.size >= 2) return;
      tap = pointers.size ? null : { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, position(event));
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      if (!nearStart(event)) tap = null;
      const previous = gesture();
      pointers.set(event.pointerId, position(event));
      const next = gesture();
      camera.moveAnchor(previous.center, next.center, next.span / previous.span);
    });
    canvas.addEventListener("pointerup", (event) => {
      if (nearStart(event)) {
        const point = position(event);
        const { zoom, x, y } = camera.transform();
        onTap?.({ x: (point.x - x) / zoom, y: (point.y - y) / zoom });
      }
      pointers.delete(event.pointerId);
      tap = null;
    });
    for (const name of ["pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(name, ({ pointerId }) => {
        pointers.delete(pointerId);
        if (tap?.id === pointerId) tap = null;
      });
    }

    canvas.addEventListener("wheel", (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      const anchor = position(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      camera.moveAnchor(anchor, anchor, Math.exp(-event.deltaY * unit * .0018));
    }, { passive: false });

    canvas.addEventListener("keydown", (event) => {
      const offsets = { ArrowLeft: [36, 0], ArrowRight: [-36, 0], ArrowUp: [0, 36], ArrowDown: [0, -36] };
      const offset = offsets[event.key];
      if (Array.isArray(offset)) {
        camera.moveAnchor(center, { x: center.x + offset[0], y: center.y + offset[1] });
      } else if (event.key === "+" || event.key === "=" || event.key === "-") {
        camera.moveAnchor(center, center, event.key === "-" ? 1 / 1.2 : 1.2);
      } else if (event.key === "Home") {
        camera.reset();
      } else {
        return;
      }
      event.preventDefault();
    });
    resetButton.addEventListener("click", camera.reset);
    return camera;
  }

  const camera = Object.freeze({ create, attach });
  if (typeof module === "object") module.exports = camera;
  else globalThis.WorldCamera = camera;
})();
