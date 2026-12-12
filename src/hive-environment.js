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
  // GAME-038-B B1 rain atmosphere (L0): rain makes the sky greyer, the scene darker and both cooler, which also lowers the
  // far contrast through the fog colour. rainMood is the one art factor (0 none .. 1 full rain look) at full rainfall;
  // the fog range does not change.
  const rainMood = .6;
  const rainSky = [.46, .51, .59];
  const rainLight = [.60, .65, .78];

  const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);

  // cover: 0 clear .. 1 overcast, rainfall: 0 .. 1 (HiveWeather.sample). distance: camera distance from projection().
  // mood: the rain art factor; rainMood unless a comparison asks for another.
  function environment({ cover = 0, distance, rainfall = 0, mood = rainMood }) {
    let sky = mix(sunnySky, overcastSky, cover);
    let light = mix([1, 1, 1], overcastLight, cover);
    if (rainfall > 0) {
      sky = mix(sky, rainSky, mood * rainfall);
      light = mix(light, rainLight, mood * rainfall);
    }
    return {
      clear: sky,
      fog: sky,
      fogStart: distance + fogStart,
      fogEnd: distance + fogEnd,
      light,
    };
  }

  // eye: the camera's height above the meadow.
  const nearPlane = (distance, eye) => Math.max(.07, Math.min(.4, .004 * distance, .3 * eye));

  // Same rules the renderer has always used: overview framing, near / far planes, and the pitch floor that keeps the
  // camera above the meadow.
  function projection(framing, { pitch, zoom }, aspect, { overview = true, world = true } = {}) {
    const halfAngle = fieldOfView / 2;
    const narrowAngle = Math.min(halfAngle, Math.atan(Math.tan(halfAngle) * aspect));
    const distance = framing.radius * Math.max(1.28, (overview ? 1.07 : 1.15) / Math.sin(narrowAngle) / zoom);
    const far = distance + (world ? farMargin : framing.radius * 1.15);
    const floor = world ? Math.asin(Math.max(-1, Math.min(1, (framing.ground + .36 - framing.center[1]) / distance))) : -Infinity;
    const shown = Math.max(pitch, floor);
    // GAME-038-B B0: in the world the near plane grows with the camera distance (0.07 .. 0.4) so a 24-bit depth buffer
    // keeps the river and the ground disks apart at the phone's farthest zoom; it never passes 0.3 x the eye height
    // above the meadow. The hive interior (world false) keeps its own near plane.
    const near = world ? nearPlane(distance, framing.center[1] + Math.sin(shown) * distance - framing.ground)
      : Math.max(.02, distance - framing.radius * 1.15);
    return { distance, near, far, pitch: shown, halfAngle };
  }

  // Fog amount the fragment shader applies at a given view depth (smoothstep, as GLSL).
  function fogAt(env, depth) {
    const t = Math.max(0, Math.min(1, (depth - env.fogStart) / (env.fogEnd - env.fogStart)));
    return t * t * (3 - 2 * t);
  }

  const api = Object.freeze({ environment, projection, nearPlane, fogAt, fieldOfView, farMargin, rainMood });
  if (typeof module === "object") module.exports = api;
  else globalThis.HiveEnvironment = api;
})();
