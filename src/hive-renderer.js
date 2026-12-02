(() => {
  "use strict";

  const fieldOfView = 43 * Math.PI / 180;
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
      attribute float growing;
      uniform vec3 center, right, up, towardEye;
      uniform vec4 projection;
      uniform float distance, growth, pointSize;
      varying vec3 tint;
      varying float eyeDepth;
      void main() {
        vec3 point = position - center;
        float depth = distance - dot(point, towardEye);
        eyeDepth = depth;
        gl_Position = vec4(dot(point, right) * projection.x, dot(point, up) * projection.y,
                           depth * projection.z - projection.w, depth);
        gl_PointSize = pointSize;
        tint = mix(color, vec3(1., .84, .48), growing * (1. - growth) * .74);
      }
    `);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 tint;
      varying float eyeDepth;
      uniform float beeMode, haze;
      void main() {
        if (beeMode < .5) {
          gl_FragColor = vec4(mix(tint, vec3(.847, .910, .741), haze * smoothstep(42., 87., eyeDepth)), 1.0);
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
        if (dot(body, body) < 1.) {
          float stripes = step(.52, cos(13. * p.x - 1.3 * p.y));
          gl_FragColor = vec4(mix(tint, vec3(.24, .14, .08), stripes), 1.);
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
    const uniforms = Object.fromEntries(["center", "right", "up", "towardEye", "projection", "distance", "growth", "pointSize", "beeMode", "haze"]
      .map((name) => [name, gl.getUniformLocation(program, name)]));
    const buffer = gl.createBuffer();
    const beeBuffer = gl.createBuffer();
    const terrainBuffer = gl.createBuffer();
    const flowerBuffer = gl.createBuffer();
    const attributes = [["position", 3, 0], ["color", 3, 12], ["growing", 1, 36]]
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
    let bounds;
    let worldBounds;
    let terrainVertices = 0;
    let flowerVertices = 0;

    function upload(target, data, usage) {
      gl.bindBuffer(gl.ARRAY_BUFFER, target);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      return data.length / floatsPerVertex;
    }

    function setTerrain(data, framing) {
      terrainVertices = upload(terrainBuffer, data, gl.STATIC_DRAW);
      worldBounds = framing;
    }

    function setFlowers(data) {
      flowerVertices = upload(flowerBuffer, data, gl.DYNAMIC_DRAW);
    }

    function setCells(cells, growFrom = cells.length, portal) {
      const { data, center, radius } = HiveShell.create(cells, growFrom, portal);
      bounds = { center, radius, count: upload(buffer, data, gl.STATIC_DRAW) };
    }

    function drawWorkers(workers, mode = 1) {
      const data = new Float32Array(workers.length * floatsPerVertex);
      workers.forEach(({ x, y, z, carrying }, index) => {
        const tint = carrying ? [1, .67, .22] : [1, .88, .43];
        data.set([x, y, z, ...tint], index * floatsPerVertex);
      });
      bind(beeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.uniform1f(uniforms.beeMode, mode);
      gl.drawArrays(gl.POINTS, 0, workers.length);
    }

    function draw({ yaw, pitch, zoom }, { growth = 1, workers = [], overview = false, emergence } = {}) {
      const dpr = Math.min(devicePixelRatio, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      const aspect = width / height;
      const halfAngle = fieldOfView / 2;
      const narrowAngle = Math.min(halfAngle, Math.atan(Math.tan(halfAngle) * aspect));
      const framing = overview && worldBounds ? worldBounds : bounds;
      const distance = framing.radius * Math.max(1.28, (overview ? 1.07 : 1.15) / Math.sin(narrowAngle) / zoom);
      const near = worldBounds ? .07 : Math.max(.02, distance - framing.radius * 1.15);
      const far = distance + (worldBounds ? 120 : framing.radius * 1.15);
      // Allow an upward-looking view at the shell while keeping the camera above the meadow.
      if (worldBounds) pitch = Math.max(pitch, Math.asin(Math.max(-1,
        Math.min(1, (worldBounds.ground + .36 - framing.center[1]) / distance))));
      gl.uniform1f(uniforms.haze, worldBounds ? 1 : 0);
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
      if (terrainVertices) {
        bind(terrainBuffer);
        gl.drawArrays(gl.TRIANGLES, 0, terrainVertices);
      }
      if (flowerVertices) {
        bind(flowerBuffer);
        gl.drawArrays(gl.TRIANGLES, 0, flowerVertices);
      }
      bind(buffer);
      gl.drawArrays(gl.TRIANGLES, 0, bounds.count);
      if (workers.length) drawWorkers(workers);
      if (emergence) {
        gl.uniform1f(uniforms.pointSize, emergence.size * dpr);
        drawWorkers([emergence], 3);
      }
    }

    return { setCells, setTerrain, setFlowers, draw };
  }

  globalThis.HiveRenderer = Object.freeze({ create });
})();
