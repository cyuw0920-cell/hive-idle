(() => {
  "use strict";

  const now = () => (typeof performance === "object" ? performance.now() : Date.now());
  const ease = (t) => 1 - (1 - t) ** 3;

  function create(width, height) {
    const center = { x: width / 2, y: height / 2 };
    let zoom = 1;
    let glide = null;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

    function move(x, y) {
      center.x = clamp(x, 0, width);
      center.y = clamp(y, 0, height);
    }

    // Advance an active glide to the given time. Glides only move the centre; zoom is kept.
    function settle(time = now()) {
      if (!glide) return;
      const t = glide.duration > 0 ? Math.min(1, Math.max(0, (time - glide.start) / glide.duration)) : 1;
      const k = ease(t);
      move(glide.from.x + (glide.to.x - glide.from.x) * k, glide.from.y + (glide.to.y - glide.from.y) * k);
      if (t >= 1) glide = null;
    }

    function transform(time) {
      settle(time);
      return { zoom, x: width / 2 - center.x * zoom, y: height / 2 - center.y * zoom };
    }

    function cancel() {
      settle();
      glide = null;
    }

    function moveAnchor(before, after, ratio = 1) {
      cancel();
      const change = transform();
      const world = { x: (before.x - change.x) / zoom, y: (before.y - change.y) / zoom };
      zoom = clamp(zoom * ratio, .65, 4);
      move(world.x - (after.x - width / 2) / zoom, world.y - (after.y - height / 2) / zoom);
    }

    function reset() {
      glide = null;
      zoom = 1;
      move(width / 2, height / 2);
    }

    function focus(x, y, magnification = 2.6) {
      glide = null;
      zoom = clamp(magnification, .65, 4);
      move(x, y);
    }

    // Smoothly re-centre on a world point at the current zoom. A new glide starts from wherever
    // the previous one had reached, so repeated requests turn toward the latest target.
    function glideTo(x, y, duration = 400, time = now()) {
      settle(time);
      glide = { from: { ...center }, to: { x: clamp(x, 0, width), y: clamp(y, 0, height) }, start: time, duration };
      if (duration <= 0) settle(time);
    }

    const gliding = () => glide !== null;

    return { transform, moveAnchor, reset, focus, glideTo, cancel, gliding };
  }

  // viewport() maps the camera's virtual world frame (size) into canvas pixels:
  // pixel = virtual × scale + offset. The canvas may be any size; the camera space does not change.
  function attach(canvas, onTap, viewport, size = { width: 900, height: 500 }) {
    const camera = create(size.width, size.height);
    const pointers = new Map();
    let tap = null;
    const nearStart = (event) => tap?.id === event.pointerId &&
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 7;
    const center = { x: size.width / 2, y: size.height / 2 };
    const position = (event) => {
      const rect = canvas.getBoundingClientRect();
      const { scale, x, y } = viewport();
      return { x: ((event.clientX - rect.left) * canvas.width / rect.width - x) / scale,
        y: ((event.clientY - rect.top) * canvas.height / rect.height - y) / scale };
    };
    function gesture() {
      const [a, b] = pointers.values();
      return b ? { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : { center: a, span: 1 };
    }

    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || pointers.size >= 2) return;
      camera.cancel();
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
    return camera;
  }

  const camera = Object.freeze({ create, attach });
  if (typeof module === "object") module.exports = camera;
  else globalThis.WorldCamera = camera;
})();
