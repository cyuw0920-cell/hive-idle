(() => {
  "use strict";

  // GAME-038-A: one place for the 3D camera framing and the sky / fog / light that depend on weather and distance.
  // Pure functions so the renderer and the tests use exactly the same numbers. A future day/night look adds an input
  // here instead of new constants in the shader.
  const fieldOfView = 43 * Math.PI / 180;
  const farMargin = 120;
  // Fog is measured along the view axis (the shader's eyeDepth) relative to the camera distance, so the hive at the
  // orbit centre stays clear at every zoom and screen shape, and far mountains keep their outline.
  const fogStart = 4;
  const fogEnd = 145;
  const sunnySky = [.86, .93, .91];
  const overcastSky = [.55, .63, .69];
  const overcastLight = [.70, .75, .85];

  const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);

  // cover: 0 clear .. 1 overcast (HiveWeather.sample). distance: camera distance from projection().
  function environment({ cover = 0, distance }) {
    const sky = mix(sunnySky, overcastSky, cover);
    return {
      clear: sky,
      fog: sky,
      fogStart: distance + fogStart,
      fogEnd: distance + fogEnd,
      light: mix([1, 1, 1], overcastLight, cover),
    };
  }

  // Same rules the renderer has always used: overview framing, near / far planes, and the pitch floor that keeps the
  // camera above the meadow.
  function projection(framing, { pitch, zoom }, aspect, { overview = true, world = true } = {}) {
    const halfAngle = fieldOfView / 2;
    const narrowAngle = Math.min(halfAngle, Math.atan(Math.tan(halfAngle) * aspect));
    const distance = framing.radius * Math.max(1.28, (overview ? 1.07 : 1.15) / Math.sin(narrowAngle) / zoom);
    const near = world ? .07 : Math.max(.02, distance - framing.radius * 1.15);
    const far = distance + (world ? farMargin : framing.radius * 1.15);
    const floor = world ? Math.asin(Math.max(-1, Math.min(1, (framing.ground + .36 - framing.center[1]) / distance))) : -Infinity;
    return { distance, near, far, pitch: Math.max(pitch, floor), halfAngle };
  }

  // Fog amount the fragment shader applies at a given view depth (smoothstep, as GLSL).
  function fogAt(env, depth) {
    const t = Math.max(0, Math.min(1, (depth - env.fogStart) / (env.fogEnd - env.fogStart)));
    return t * t * (3 - 2 * t);
  }

  // GAME-038-A 2B: which landscape star set a camera distance shows, given the set shown last. A set is left outward only
  // past its own threshold and inward only below that threshold times hold, so a camera resting near a threshold never
  // flickers between sets.
  function starSet(distance, current, { at, hold }) {
    let set = Math.max(0, Math.min(at.length, current));
    while (set < at.length && distance > at[set]) set++;
    while (set > 0 && distance < at[set - 1] * hold) set--;
    return set;
  }

  const api = Object.freeze({ environment, projection, fogAt, starSet, fieldOfView, farMargin });
  if (typeof module === "object") module.exports = api;
  else globalThis.HiveEnvironment = api;
})();
