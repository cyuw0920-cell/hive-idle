(() => {
  "use strict";

  const floatsPerVertex = 10;

  function create(canvas) {
    const gl = canvas.getContext("webgl", { alpha: true, antialias: true });
    if (!gl) throw new Error("WebGL 無法啟動");
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const vertexShader = compile(gl.VERTEX_SHADER, `
      attribute vec3 position;
      attribute vec3 color;
      attribute float growing, dropTip, waterSurface, fade;
      uniform vec3 center, right, up, towardEye;
      uniform vec4 projection;
      uniform float distance, growth, pointSize, riverTime, rimMode, lift;
      uniform mediump float weatherMode;
      uniform vec3 cloudOffset;
      varying vec3 tint;
      varying float eyeDepth, rim;
      void main() {
        vec3 point = position;
        // GAME-038-A: the cached landscape base is built at ground 0 and lifted to the current ground here.
        point.y += lift;
        // GAME-038-A 2B rescue: landscape flowers (marked -2) right next to a camera down at the grass sink under the
        // meadow, so no flower head fills the screen.
        if (waterSurface < -1.5) {
          vec3 eye = center + towardEye * distance;
          point.y -= 3. * (1. - smoothstep(1.5, 5., eye.y - lift)) * (1. - smoothstep(3., 7., length(position.xz - eye.xz)));
        }
        rim = max(fade, 0.) * rimMode;
        // GAME-038-A: a far mountain sinks under the meadow once the camera has backed out to it (narrow screens at the
        // farthest zoom), so the camera never sits inside or right behind a peak. Its direction is in dropTip, the camera
        // reach that triggers it is -fade.
        if (rimMode > .5 && fade < -.5) {
          vec3 eye = center + towardEye * distance;
          float reach = dot(eye.xz, vec2(cos(dropTip), sin(dropTip)));
          point.y -= 90. * smoothstep(-fade - 8., -fade, reach);
        }
        if (weatherMode > .5) point += cloudOffset;
        point -= center;
        float depth = distance - dot(point, towardEye);
        eyeDepth = depth;
        gl_Position = vec4(dot(point, right) * projection.x, dot(point, up) * projection.y,
                           depth * projection.z - projection.w, depth);
        gl_PointSize = pointSize;
        tint = mix(color, vec3(1., .84, .48), growing * (1. - growth) * .74);
        if (waterSurface > .5) tint *= 1. + .075 * sin(position.x * 1.6 - riverTime + position.z * .68);
        // GAME-038-A 2B rescue: ground vertices marked -1 carry a flower-patch tint. A camera down at the grass turns the
        // ground around itself back to grass (the meadow's own grass colour and distance haze), so a patch under a low
        // camera is never a flat coloured floor; a camera higher up never sees that ground.
        if (waterSurface < -.5 && waterSurface > -1.5) {
          vec3 eye = center + towardEye * distance;
          float low = 1. - smoothstep(1.5, 5., eye.y - lift);
          float close = 1. - smoothstep(6., 16., length(position.xz - eye.xz));
          vec3 grass = mix(vec3(.61, .74, .43), vec3(.79, .86, .64), min(.63, length(position.xz) / 75.));
          tint = mix(tint, grass, low * close);
        }
      }
    `);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 tint;
      varying float eyeDepth, rim;
      uniform float beeMode, haze, cloudCover, opacity;
      uniform vec3 fogColor, light;
      uniform vec2 fogRange;
      uniform mediump float weatherMode;
      void main() {
        if (weatherMode > .5) {
          vec3 color = mix(tint, tint * vec3(.77, .80, .86), cloudCover);
          gl_FragColor = vec4(color, opacity);
          return;
        }
        if (beeMode < .5) {
          // GAME-038-A: fog colour, fog range and light come from HiveEnvironment; the ground rim fades fully into it.
          float fog = haze * max(smoothstep(fogRange.x, fogRange.y, eyeDepth), rim);
          gl_FragColor = vec4(mix(tint * light, fogColor, fog), 1.0);
          return;
        }
        vec2 p = (gl_PointCoord - .5) * 2.0;
        if (beeMode > 2.5) {
          float ring = length(p);
          if (ring > .87 || (ring < .60 && ring > .13)) discard;
          gl_FragColor = vec4(1., .92, .55, 1.);
          return;
        }
        vec2 body = (p - vec2(0., .16)) / vec2(.78, .48);
        vec2 wingA = (p - vec2(-.32, -.37)) / vec2(.31, .31);
        vec2 wingB = (p - vec2(.28, -.37)) / vec2(.34, .35);
        bool carriesWater = tint.b > .85;
        vec2 cargo = (p - vec2(.39, .48)) / vec2(.29, .34);
        if (carriesWater && dot(cargo, cargo) < 1.) {
          gl_FragColor = vec4(mix(tint, vec3(.87, .97, 1.), smoothstep(-.40, .45, -cargo.y)), 1.);
        } else if (dot(body, body) < 1.) {
          float stripes = step(.52, cos(13. * p.x - 1.3 * p.y));
          vec3 beeColor = carriesWater ? vec3(1., .88, .43) : tint;
          gl_FragColor = vec4(mix(beeColor, vec3(.24, .14, .08), stripes), 1.);
        } else if (min(dot(wingA, wingA), dot(wingB, wingB)) < 1.) {
          gl_FragColor = vec4(.90, .97, .83, 1.);
        } else {
          discard;
        }
      }
    `);
    const program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    gl.useProgram(program);
    // GAME-038-B B1: rain has its own small program (nothing of it in the shared one). Each drop is wrapped around the
    // orbit centre inside a zone of side zone.x, falls from the column top (ground + zone.y) to the highest shelter box
    // over it, and is a streak of zone.z. HiveLandscape.rainPoint is this shader line for line. Per frame it takes three
    // uniforms (view, zone, wrap); the shelter boxes are set once per rebuild.
    const rainVertex = compile(gl.VERTEX_SHADER, `
      attribute vec4 drop;
      uniform mat4 view;
      uniform vec4 zone, wrap;
      uniform vec4 shelter[${HiveLandscape.shelterSlots}];
      uniform float shelterCount;
      varying float alpha;
      void main() {
        alpha = wrap.w;
        float x = wrap.x + (fract(drop.x - wrap.x / zone.x) - .5) * zone.x;
        float z = wrap.y + (fract(drop.y - wrap.y / zone.x) - .5) * zone.x;
        float floorY = zone.w + .08;
        for (int i = 0; i < ${HiveLandscape.shelterSlots}; i++) {
          if (float(i) >= shelterCount) break;
          vec4 box = shelter[i];
          float hx = floor(box.w / 2048.) / 100., hz = mod(box.w, 2048.) / 100.;
          if (abs(x - box.x) <= hx && abs(z - box.y) <= hz) floorY = max(floorY, box.z);
        }
        float y = floorY + fract(drop.w - wrap.z) * max(zone.w + zone.y - floorY, .25 * zone.y);
        gl_Position = view * vec4(x + drop.z * zone.z * .12, y + drop.z * zone.z, z - drop.z * zone.z * .06, 1.);
      }
    `);
    const rainFragment = compile(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying float alpha;
      void main() {
        gl_FragColor = vec4(.72, .82, .96, alpha);
      }
    `);
    const rainProgram = gl.createProgram();
    gl.attachShader(rainProgram, rainVertex);
    gl.attachShader(rainProgram, rainFragment);
    gl.linkProgram(rainProgram);
    if (!gl.getProgramParameter(rainProgram, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(rainProgram));
    gl.deleteShader(rainVertex);
    gl.deleteShader(rainFragment);
    const rainUniforms = Object.fromEntries(["view", "zone", "wrap", "shelter", "shelterCount"]
      .map((name) => [name, gl.getUniformLocation(rainProgram, name)]));
    const dropAt = gl.getAttribLocation(rainProgram, "drop");
    gl.useProgram(program);
    const uniforms = Object.fromEntries(["center", "right", "up", "towardEye", "projection", "distance", "growth", "pointSize", "beeMode", "haze",
      "weatherMode", "cloudOffset", "opacity", "cloudCover", "riverTime", "rimMode", "fogColor", "fogRange", "light", "lift"]
      .map((name) => [name, gl.getUniformLocation(program, name)]));
    const buffer = gl.createBuffer();
    const beeBuffer = gl.createBuffer();
    const terrainBuffer = gl.createBuffer();
    const baseBuffer = gl.createBuffer();
    const wildlifeBuffer = gl.createBuffer();
    const flowerBuffer = gl.createBuffer();
    const cloudBuffers = [gl.createBuffer(), gl.createBuffer()];
    const rainBuffer = gl.createBuffer();
    const attributes = [["position", 3, 0], ["color", 3, 12], ["dropTip", 1, 24], ["waterSurface", 1, 28], ["growing", 1, 36], ["fade", 1, 32]]
      .map(([name, size, offset]) => ({ location: gl.getAttribLocation(program, name), size, offset }));
    for (const { location } of attributes) gl.enableVertexAttribArray(location);

    function bind(bufferToDraw) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufferToDraw);
      for (const { location, size, offset } of attributes) {
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, floatsPerVertex * 4, offset);
      }
    }
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    // GAME-038-A: with this projection, the outside faces of the landscape's closed solids (wound like oval) reach the
    // screen clockwise; only those solids are drawn with CULL_FACE on (verified pixel for pixel against no culling).
    gl.frontFace(gl.CW);
    let bounds;
    let worldBounds;
    let terrainVertices = 0, terrainSolidFrom = 0;
    let baseVertices = 0, baseSolidFrom = 0;
    let flowerVertices = 0;
    let atmosphere;
    let wildlifeBytes = 0;

    function upload(target, data, usage) {
      gl.bindBuffer(gl.ARRAY_BUFFER, target);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      return data.length / floatsPerVertex;
    }

    // solidFrom: first vertex of the near layer's closed solids (crowns, stones), drawn with back-face culling.
    function setTerrain(data, framing, solidFrom = data.length / floatsPerVertex) {
      terrainVertices = upload(terrainBuffer, data, gl.STATIC_DRAW);
      terrainSolidFrom = Math.min(solidFrom, terrainVertices);
      worldBounds = framing;
    }

    // The landscape base layers (seed only, ground 0). Uploaded once per save and per GL context, not on expansion.
    // solidFrom: first vertex of the closed solids (far mountains), drawn with back-face culling.
    function setBase(data, solidFrom = data.length / floatsPerVertex) {
      baseVertices = upload(baseBuffer, data, gl.STATIC_DRAW);
      baseSolidFrom = Math.min(solidFrom, baseVertices);
    }

    function setFlowers(data) {
      flowerVertices = upload(flowerBuffer, data, gl.DYNAMIC_DRAW);
    }

    // rain: HiveLandscape.rain(world), its drops and the shelter boxes of this world.
    function setAtmosphere(clouds, rain) {
      const cloudVertices = clouds.map((data, index) => upload(cloudBuffers[index], data, gl.STATIC_DRAW));
      gl.bindBuffer(gl.ARRAY_BUFFER, rainBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, rain.drops, gl.STATIC_DRAW);
      gl.useProgram(rainProgram);
      gl.uniform4fv(rainUniforms.shelter, rain.shelter.data);
      gl.uniform1f(rainUniforms.shelterCount, rain.shelter.count);
      gl.useProgram(program);
      atmosphere = { cloudVertices };
    }

    function setCells(cells, growFrom = cells.length, portal) {
      const { data, center, radius } = HiveShell.create(cells, growFrom, portal);
      bounds = { center, radius, count: upload(buffer, data, gl.STATIC_DRAW) };
    }

    function drawWorkers(workers, mode = 1) {
      const data = new Float32Array(workers.length * floatsPerVertex);
      workers.forEach(({ x, y, z, carrying, water }, index) => {
        const tint = carrying ? (water ? [.54, .81, .98] : [1, .67, .22]) : [1, .88, .43];
        data.set([x, y, z, ...tint], index * floatsPerVertex);
      });
      bind(beeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.uniform1f(uniforms.beeMode, mode);
      gl.drawArrays(gl.POINTS, 0, workers.length);
    }

    function drawWildlife(data) {
      bind(wildlifeBuffer);
      if (wildlifeBytes !== data.byteLength) {
        wildlifeBytes = data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, wildlifeBytes, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / floatsPerVertex);
    }

    function drawAtmosphere(weather, eye) {
      const { cover, rainfall, motion } = weather;
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniform1f(uniforms.weatherMode, 1);
      gl.uniform3f(uniforms.cloudOffset, 1.18 * Math.sin(motion * .033), 0, .66 * Math.sin(motion * .021));
      bind(cloudBuffers[0]);
      gl.uniform1f(uniforms.opacity, .37 + .12 * cover);
      gl.drawArrays(gl.TRIANGLES, 0, atmosphere.cloudVertices[0]);
      if (cover > 0) {
        bind(cloudBuffers[1]);
        gl.uniform1f(uniforms.opacity, .49 * cover);
        gl.drawArrays(gl.TRIANGLES, 0, atmosphere.cloudVertices[1]);
      }
      if (rainfall > 0) drawRain(rainfall, motion, eye);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // The shared program's camera (centre, right, up, towardEye, distance, projection) as one matrix for the rain program.
    function viewMatrix({ center, right, up, toward, distance, projection: [px, py, pz, pw] }) {
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const rows = [
        [px * right[0], px * right[1], px * right[2], -px * dot(right, center)],
        [py * up[0], py * up[1], py * up[2], -py * dot(up, center)],
        [0, 0, 0, 0],
        [-toward[0], -toward[1], -toward[2], distance + dot(toward, center)],
      ];
      rows[2] = rows[3].map((value, i) => pz * value - (i === 3 ? pw : 0));
      return new Float32Array([0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column])));
    }

    function drawRain(rainfall, motion, eye) {
      const [size, height, streak] = HiveLandscape.rainZone(eye.distance);
      const { drops, opacity } = HiveLandscape.rainAmount(rainfall);
      gl.useProgram(rainProgram);
      gl.uniformMatrix4fv(rainUniforms.view, false, viewMatrix(eye));
      gl.uniform4f(rainUniforms.zone, size, height, streak, worldBounds ? worldBounds.ground : 0);
      gl.uniform4f(rainUniforms.wrap, eye.center[0], eye.center[2], (motion * .79) % 1, opacity);
      for (const { location } of attributes) gl.disableVertexAttribArray(location);
      gl.bindBuffer(gl.ARRAY_BUFFER, rainBuffer);
      gl.enableVertexAttribArray(dropAt);
      gl.vertexAttribPointer(dropAt, 4, gl.FLOAT, false, 16, 0);
      gl.drawArrays(gl.LINES, 0, 2 * drops);
      gl.disableVertexAttribArray(dropAt);
      for (const { location } of attributes) gl.enableVertexAttribArray(location);
      gl.useProgram(program);
    }

    function draw({ yaw, pitch, zoom }, { growth = 1, workers = [], overview = false, emergence, weather, wildlife } = {}) {
      const dpr = Math.min(devicePixelRatio, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      const aspect = width / height;
      const framing = overview && worldBounds ? worldBounds : bounds;
      // Allow an upward-looking view at the shell while keeping the camera above the meadow (HiveEnvironment).
      const view = HiveEnvironment.projection(framing, { pitch, zoom }, aspect, { overview, world: Boolean(worldBounds) });
      const { distance, near, far, halfAngle } = view;
      pitch = view.pitch;
      const cover = weather?.cover ?? 0;
      const env = HiveEnvironment.environment({ cover, distance, rainfall: weather?.rainfall ?? 0 });
      gl.uniform3fv(uniforms.fogColor, env.fog);
      gl.uniform2f(uniforms.fogRange, env.fogStart, env.fogEnd);
      gl.uniform3fv(uniforms.light, env.light);
      gl.uniform1f(uniforms.rimMode, 0);
      gl.uniform1f(uniforms.haze, worldBounds ? 1 : 0);
      gl.uniform1f(uniforms.cloudCover, cover);
      gl.uniform1f(uniforms.riverTime, ((weather?.motion ?? 0) * 2.2) % (2 * Math.PI));
      gl.uniform1f(uniforms.weatherMode, 0);
      if (weather) gl.clearColor(...env.clear, 1);
      const f = 1 / Math.tan(halfAngle);
      const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
      gl.uniform3fv(uniforms.center, framing.center);
      gl.uniform3f(uniforms.right, cy, 0, -sy);
      gl.uniform3f(uniforms.up, -sy * sp, cp, -cy * sp);
      gl.uniform3f(uniforms.towardEye, sy * cp, sp, cy * cp);
      gl.uniform1f(uniforms.distance, distance);
      gl.uniform4f(uniforms.projection, f / aspect, f, (far + near) / (far - near), 2 * far * near / (far - near));
      gl.uniform1f(uniforms.growth, growth);
      gl.uniform1f(uniforms.pointSize, Math.min(26, Math.max(12, 17 * Math.sqrt(zoom))) * dpr);
      gl.uniform1f(uniforms.beeMode, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (baseVertices && worldBounds) {
        bind(baseBuffer);
        gl.uniform1f(uniforms.rimMode, 1);
        gl.uniform1f(uniforms.lift, worldBounds.ground);
        gl.drawArrays(gl.TRIANGLES, 0, baseSolidFrom);
        if (baseVertices > baseSolidFrom) {
          gl.enable(gl.CULL_FACE);
          gl.drawArrays(gl.TRIANGLES, baseSolidFrom, baseVertices - baseSolidFrom);
          gl.disable(gl.CULL_FACE);
        }
        gl.uniform1f(uniforms.lift, 0);
        gl.uniform1f(uniforms.rimMode, 0);
      }
      if (terrainVertices) {
        bind(terrainBuffer);
        gl.uniform1f(uniforms.rimMode, 1);
        gl.drawArrays(gl.TRIANGLES, 0, terrainSolidFrom);
        if (terrainVertices > terrainSolidFrom) {
          gl.enable(gl.CULL_FACE);
          gl.drawArrays(gl.TRIANGLES, terrainSolidFrom, terrainVertices - terrainSolidFrom);
          gl.disable(gl.CULL_FACE);
        }
        gl.uniform1f(uniforms.rimMode, 0);
      }
      if (flowerVertices) {
        bind(flowerBuffer);
        gl.drawArrays(gl.TRIANGLES, 0, flowerVertices);
      }
      bind(buffer);
      gl.drawArrays(gl.TRIANGLES, 0, bounds.count);
      if (wildlife) drawWildlife(wildlife);
      if (workers.length) drawWorkers(workers);
      if (emergence) {
        gl.uniform1f(uniforms.pointSize, emergence.size * dpr);
        drawWorkers([emergence], 3);
      }
      if (atmosphere && weather) {
        drawAtmosphere(weather, {
          center: framing.center, right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp], toward: [sy * cp, sp, cy * cp], distance,
          projection: [f / aspect, f, (far + near) / (far - near), 2 * far * near / (far - near)],
        });
      }
    }

    return { setCells, setTerrain, setBase, setFlowers, setAtmosphere, draw };
  }

  globalThis.HiveRenderer = Object.freeze({ create });
})();
