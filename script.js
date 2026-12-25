(() => {
  const $ = id => document.getElementById(id);
  const startEl = $("start");
  const yesBtn = $("yes");
  const noBtn = $("no");
  const giftCard = $("giftCard");
  const boxEl = document.querySelector(".box");
  const view = $("view");
  const party = $("party");

  const rnd = (a = 1) => (Math.random() - 0.5) * a;
  const shade = (c, l) => c.map(v => v * l);
  const lerpCol = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const unit = a => {
    const l = Math.hypot(...a) || 1;
    return a.map(v => v / l);
  };
  const LIGHT = unit([-0.45, 0.85, 0.42]);
  const ss = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const makeLayer = () => {
    const c = document.createElement("canvas");
    c.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1";
    return [c, c.getContext("2d")];
  };
  const [back, bg] = makeLayer();
  const [front, fg] = makeLayer();
  if (view) {
    view.style.zIndex = "1";
    view.before(back);
    view.after(front);
  }

  const gl = view ? view.getContext("webgl", { antialias: true, powerPreference: "high-performance" }) : null;
  let P = [], glReady = false, count = 0;
  const U = {};

  let T = 0, last = performance.now(), yaw = 0, pitch = -0.85, zoom = 1;
  let running = false, opening = false, openTimer = null, refused = 0, drag = null, burst = false;
  const sparks = [];

  function resize() {
    if (!view) return;
    const s = Math.min((devicePixelRatio || 1) * 1.5, 2);
    const W = Math.round(innerWidth * s);
    const H = Math.round(innerHeight * s);
    view.width = back.width = front.width = W;
    view.height = back.height = front.height = H;
    if (glReady && gl) gl.viewport(0, 0, W, H);
  }
  addEventListener("resize", resize);
  resize();

  function surface(nu, nv, delay, shape, kind = 0) {
    const g = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const u = i / nu, v = (j / nv) * 2 - 1;
      g.push({ u, v, ...shape(u, v) });
    }
    const at = (i, j) => g[Math.max(0, Math.min(nu, i)) * (nv + 1) + Math.max(0, Math.min(nv, j))];
    const rawN = g.map((_, idx) => {
      const i = (idx / (nv + 1)) | 0, j = idx % (nv + 1);
      const du = at(i + 1, j).p.map((x, k) => x - at(i - 1, j).p[k]);
      const dv = at(i, j + 1).p.map((x, k) => x - at(i, j - 1).p[k]);
      return unit(cross(du, dv));
    });
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const idx = i * (nv + 1) + j, n0 = rawN[idx];
      const nAvg = unit([0, 1, 2].map(k =>
        n0[k] * 0.58 +
        (rawN[Math.max(0, i - 1) * (nv + 1) + j][k] +
         rawN[Math.min(nu, i + 1) * (nv + 1) + j][k] +
         rawN[i * (nv + 1) + Math.max(0, j - 1)][k] +
         rawN[i * (nv + 1) + Math.min(nv, j + 1)][k]) * 0.105
      ));
      const ndl = nAvg[0] * LIGHT[0] + nAvg[1] * LIGHT[1] + nAvg[2] * LIGHT[2];
      const diff = 0.66 + 0.34 * Math.max(0, ndl);
      const sss = 0.16 * Math.pow(Math.max(0, -ndl * 0.55 + 0.45), 2.0);
      const [r, gg, b] = shade(at(i, j).c, diff + sss).map(x => Math.max(0, Math.min(255, x | 0)));
      at(i, j).rgb = ((255 << 24) | (b << 16) | (gg << 8) | r) >>> 0;
    }
    const push = v => P.push(
      v.p[0], v.p[1], v.p[2], v.rgb, delay,
      v.from[0] - v.p[0], v.from[1] - v.p[1], v.from[2] - v.p[2],
      v.u, v.v, kind
    );
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      [at(i, j), at(i + 1, j), at(i, j + 1), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)].forEach(push);
    }
  }

  // Gorsellerdeki lilyum paletleri: 0=beyaz, 1=pembe stargazer, 2=fusya/koyu pembe, 3=buz mavisi
  const LILY_PALETTES = [
    { edge: [255, 253, 250], stripe: [228, 236, 178], throat: [188, 208, 128], spot: [148, 86, 62] },
    { edge: [255, 248, 251], stripe: [244, 128, 172], throat: [204, 214, 146], spot: [152, 34, 72] },
    { edge: [254, 224, 236], stripe: [224, 62, 122],  throat: [212, 198, 148], spot: [126, 22, 56] },
    { edge: [244, 250, 255], stripe: [104, 168, 232], throat: [156, 196, 176], spot: [58, 92, 138] }
  ];

  function buildStamens(c, N, Uv, Vv, size, palette, delay) {
    const world = (a, rad, h) => [0, 1, 2].map(i => c[i] + Uv[i] * Math.cos(a) * rad + Vv[i] * Math.sin(a) * rad + N[i] * h);
    for (let s = 0; s < 6; s++) {
      const a0 = (s / 6) * Math.PI * 2 + 0.25 + rnd(0.08);
      const flare = size * (0.52 + rnd(0.08));
      const len = size * (0.98 + rnd(0.12));
      surface(7, 3, delay + 0.28, (u, v) => {
        const rad = flare * Math.pow(u, 1.35);
        const h = len * u - size * 0.08;
        const w = v * 0.012 * (1 - u * 0.35);
        return { p: world(a0 + w, rad, h), c: [194, 212, 148], from: world(a0, 0, -0.2) };
      }, 3);
      surface(3, 3, delay + 0.42, (u, v) => {
        const rad = flare + (u - 0.5) * 0.06;
        const h = len + (v * 0.045);
        return { p: world(a0 + (u - 0.5) * 0.14, rad, h), c: palette.spot, from: world(a0, flare * 0.5, len * 0.5) };
      }, 2);
    }
    surface(6, 3, delay + 0.32, (u, v) => ({
      p: world(v * 0.12, size * 0.06 * u, size * (1.06 * u - 0.08)),
      c: [176, 198, 126], from: world(0, 0, -0.2)
    }), 3);
  }

  function buildLily(c, size, paletteIdx, delay, recurve = 1.0) {
    const N = unit([c[0] * 0.45, 1.25, c[2] * 0.45]);
    const Uv = unit([N[1], -N[0], 0]), Vv = cross(N, Uv);
    const world = (a, rad, h) => [0, 1, 2].map(i => c[i] + Uv[i] * Math.cos(a) * rad + Vv[i] * Math.sin(a) * rad + N[i] * h);
    const pal = LILY_PALETTES[paletteIdx % LILY_PALETTES.length];

    // Ic ve dis 3'lu lilyum tac yapragi halkalari (toplam 6 yaprak)
    for (let ring = 0; ring < 2; ring++) {
      for (let p = 0; p < 3; p++) {
        const a0 = (p / 3) * Math.PI * 2 + ring * (Math.PI / 3) + rnd(0.08);
        const pLen = size * (ring === 0 ? 1.52 : 1.66) * (0.96 + rnd(0.08));
        const pWidth = size * (ring === 0 ? 0.54 : 0.50);
        const curlAmt = recurve * (ring === 0 ? 0.46 : 0.62);

        surface(14, 10, delay + ring * 0.12 + p * 0.03, (u, v) => {
          const env = Math.sin(Math.PI * Math.pow(u, 0.72));
          const tipPinch = 1 - 0.52 * Math.pow(u, 3.2);
          const lat = v * pWidth * env * tipPinch;
          const keel = (1 - Math.abs(v) * 0.7) * 0.08 * size * Math.sin(Math.PI * u);
          const lift = Math.sin(u * Math.PI * 0.78) * pLen * 0.86 - Math.pow(Math.max(0, u - 0.68), 2.1) * curlAmt * size * 1.4;
          const rad = u * pLen * 0.92 + Math.pow(Math.max(0, u - 0.62), 1.9) * curlAmt * size * 0.65;
          const wave = Math.sin(v * 3.1416) * 0.04 * size * u;

          const stripeMask = Math.exp(-v * v * 9.5) * ss(0.05, 0.45, u) * (1 - ss(0.68, 0.98, u));
          const throatMask = (1 - ss(0.0, 0.42, u)) * (0.65 + 0.35 * Math.cos(v * 2.2));
          let col = lerpCol(pal.edge, pal.stripe, stripeMask * 0.86);
          col = lerpCol(col, pal.throat, throatMask * 0.52);

          const spotField = Math.abs(Math.sin(u * 26 + p * 3.1) * Math.cos(v * 14 + ring));
          const spotMask = (spotField > 0.86 ? 1 : 0) * ss(0.18, 0.38, u) * (1 - ss(0.56, 0.76, u)) * (1 - Math.abs(v) * 0.65);
          col = lerpCol(col, pal.spot, spotMask * 0.72);

          const pos = world(a0 + lat / Math.max(0.35, rad + size * 0.35), rad, lift + keel + wave);
          const from = world(a0, size * 0.06, -size * 0.25);
          return { p: pos, c: col, from };
        }, 1);
      }
    }
    buildStamens(c, N, Uv, Vv, size, pal, delay);
  }

  function buildBud(c, size, paletteIdx, delay) {
    const pal = LILY_PALETTES[paletteIdx % LILY_PALETTES.length];
    const budCol = lerpCol([92, 134, 66], pal.stripe, 0.28);
    surface(10, 12, delay, (u, v) => {
      const a = v * Math.PI;
      const prof = Math.sin(Math.PI * Math.pow(u, 0.78)) * size * 0.24;
      const ridge = 1 + 0.14 * Math.cos(a * 6);
      return {
        p: [c[0] + Math.cos(a) * prof * ridge, c[1] + u * size * 1.05, c[2] + Math.sin(a) * prof * ridge],
        c: shade(budCol, 0.75 + 0.35 * u),
        from: [c[0], c[1] - 0.35, c[2]]
      };
    }, 3);
  }

  function buildGreens() {
    for (let b = 0; b < 12; b++) {
      const a = (b / 12) * Math.PI * 2 + 0.35;
      for (let n = 1; n < 8; n++) {
        const r = 1.6 + n * 0.17, side = n % 2 ? 0.17 : -0.17;
        const x = Math.cos(a) * r - Math.sin(a) * side, z = Math.sin(a) * r + Math.cos(a) * side, y = 0.3 + n * 0.1 - n * n * 0.008;
        surface(3, 9, 1.3 + n * 0.05, (u, v) => ({
          p: [x + Math.cos(v * 3.1416) * u * 0.15, y + u * u * 0.05, z + Math.sin(v * 3.1416) * u * 0.15],
          c: [124, 162, 144], from: [0, 0, 0]
        }), 3);
      }
      const d = a + 0.26;
      surface(12, 3, 1.1, (u, v) => {
        const r = 1 + u * 2.3, w = v * 0.075 * (1 - u);
        return { p: [Math.cos(d) * r - Math.sin(d) * w, 0.1 + u * 1.2 - u * u * 0.7, Math.sin(d) * r + Math.cos(d) * w], c: [58, 118, 66], from: [0, 0, 0] };
      }, 3);
    }
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + 0.15;
      const r = 1.55 + (k % 3) * 0.26;
      buildBud(
        [Math.cos(a) * r, 0.65 + (k % 2) * 0.28, Math.sin(a) * r],
        0.58 + (k % 3) * 0.09,
        [1, 0, 3, 2][k % 4],
        1.5 + k * 0.09
      );
    }
  }

  function buildLeaf(a, y, delay) {
    surface(12, 8, delay, (u, v) => {
      const w = 0.28 * Math.sin(Math.PI * u) * v, r = 1.15 + 1.35 * u;
      return {
        p: [Math.cos(a) * r - Math.sin(a) * w, y + 0.65 * u - 0.22 * u * u + Math.abs(w) * 0.35, Math.sin(a) * r + Math.cos(a) * w],
        c: shade([78, 134, 78], Math.abs(v) < 0.1 ? 1.25 : 0.84 + 0.22 * u),
        from: [0, -0.5, 0]
      };
    }, 3);
  }

  function buildFan() {
    for (let s = 0; s < 14; s++) {
      const a = (s / 14) * Math.PI * 2, lift = (s % 2) * 0.14, col = s % 2 ? [252, 244, 246] : [244, 206, 218];
      surface(14, 10, s * 0.07, (u, v) => {
        const r = 0.4 + u * (2.55 + lift) * (1 - 0.34 * Math.abs(v)), b = a + v * 0.36;
        return {
          p: [Math.cos(b) * r, -0.5 + u * u * 1.05 + lift * 0.5 + Math.abs(v) * 0.08 * u, Math.sin(b) * r],
          c: shade(col, 0.84 + 0.15 * u + 0.04 * v),
          from: [Math.cos(b) * r * 0.12, r * 0.7 - 0.6, Math.sin(b) * r * 0.12]
        };
      }, 0);
    }
  }

  function buildHandle() {
    surface(24, 96, 0.3, (u, v) => {
      const a = v * Math.PI, r = (0.32 + 1.3 * u) * (1 + 0.05 * Math.sin(a * 12) * u);
      return { p: [Math.cos(a) * r, -2.7 + u * 2.25, Math.sin(a) * r], c: [232, 194, 204], from: [0, -3, 0] };
    }, 0);
    for (const side of [-1, 1]) {
      surface(32, 5, 1.2, (u, v) => {
        const t = u * Math.PI * 2;
        return { p: [side * (0.45 - 0.43 * Math.cos(t)), -2.1 + 0.24 * Math.sin(t) + v * 0.08, 0.66], c: shade([168, 66, 104], 0.92 + 0.25 * Math.sin(t)), from: [0, -2.1, 0.6] };
      }, 0);
      surface(14, 4, 1.3, (u, v) => ({
        p: [side * (0.06 + u * 0.5) + v * 0.1, -2.15 - u * 1.1, 0.68 + u * 0.2],
        c: shade([168, 66, 104], 1 - 0.2 * u), from: [0, -2.1, 0.6]
      }), 0);
    }
  }

  function buildBouquet() {
    P = [];
    buildFan();
    buildHandle();
    surface(18, 54, 1, (u, v) => {
      const r = u * 1.8, a = v * Math.PI;
      return { p: [Math.cos(a) * r, (1 - (r / 2) ** 2) * 0.75, Math.sin(a) * r], c: [78, 118, 76], from: [0, 0, 0] };
    }, 3);
    for (let i = 0; i < 16; i++) buildLeaf((i / 16) * Math.PI * 2 + 0.2, 0.15, 1.1 + i * 0.03);
    buildGreens();
    const paletteMix = [1, 0, 1, 3, 2, 0, 1];
    for (let i = 0; i < 23; i++) {
      const q = Math.sqrt((i + 0.35) / 23), a = i * 2.39996;
      buildLily(
        [Math.cos(a) * q * 1.85, (1 - q * q) * 1.12 + 0.58, Math.sin(a) * q * 1.85],
        0.54 + rnd(0.06),
        paletteMix[i % paletteMix.length],
        1.6 + i * 0.15,
        0.85 + (i % 4) * 0.14
      );
    }
  }

  function initGL() {
    if (glReady || !gl) return;
    try {
      buildBouquet();
      const program = gl.createProgram();
      const sources = [
        [gl.VERTEX_SHADER, `
          attribute vec3 pos, from;
          attribute vec4 color;
          attribute float delay;
          attribute vec3 uvKind;
          uniform float T, fov, yaw, pitch;
          uniform vec2 size, center;
          varying vec3 tint, vUvKind;
          void main() {
            float grow = smoothstep(delay, delay + 1.7, T);
            float open = smoothstep(delay + 1.1, delay + 3.0, T);
            float e = 1.0 - grow;
            vec3 p = pos + from * (1.0 - open);
            float a = e * e * 6.0;
            p.xz = vec2(p.x * cos(a) - p.z * sin(a), p.x * sin(a) + p.z * cos(a)) * (1.0 + e * 1.4);
            p.y += -e * 3.5 + sin(e * 3.14159) * 1.3;
            float x = p.x * cos(yaw) - p.z * sin(yaw), z = p.x * sin(yaw) + p.z * cos(yaw);
            float y = p.y * cos(pitch) - z * sin(pitch), depth = p.y * sin(pitch) + z * cos(pitch) + 10.0;
            float s = fov / depth;
            vec2 screen = center + vec2(x, -y) * s;
            gl_Position = vec4(screen.x / size.x * 2.0 - 1.0, 1.0 - screen.y / size.y * 2.0, (depth - 10.0) / 10.0, 1.0);
            if (T < delay) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            tint = mix(vec3(1.0, 0.84, 0.5), color.rgb, smoothstep(0.35, 1.0, grow));
            tint += vec3(0.28, 0.19, 0.08) * sin(open * 3.14159);
            vUvKind = uvKind;
          }`],
        [gl.FRAGMENT_SHADER, `
          precision mediump float;
          varying vec3 tint, vUvKind;
          void main() {
            float u = vUvKind.x, v = vUvKind.y, kind = vUvKind.z;
            vec3 col = tint;
            if (kind > 0.5 && kind < 1.5) {
              float midrib = exp(-abs(v) * 14.0) * smoothstep(0.05, 0.85, u) * 0.14;
              float rim = pow(abs(v), 3.2) * smoothstep(0.3, 1.0, u) * 0.18;
              col += vec3(1.0, 0.94, 0.97) * (midrib + rim);
            } else if (kind > 1.5 && kind < 2.5) {
              col += vec3(0.30, 0.22, 0.08);
            }
            gl_FragColor = vec4(col, 1.0);
          }`]
      ];
      for (const [type, src] of sources) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        gl.attachShader(program, sh);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);

      const STRIDE = 44;
      count = Math.floor(P.length / 11);
      const data = new Float32Array(count * 11);
      for (let i = 0; i < count * 11; i++) data[i] = P[i];
      const colors = new Uint32Array(data.buffer);
      for (let i = 0; i < count; i++) colors[i * 11 + 3] = P[i * 11 + 3] >>> 0;

      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (const [name, n, offset, byte] of [
        ["pos", 3, 0], ["color", 4, 12, true], ["delay", 1, 16], ["from", 3, 20], ["uvKind", 3, 32]
      ]) {
        const at = gl.getAttribLocation(program, name);
        if (at >= 0) {
          gl.enableVertexAttribArray(at);
          gl.vertexAttribPointer(at, n, byte ? gl.UNSIGNED_BYTE : gl.FLOAT, !!byte, STRIDE, offset);
        }
      }
      for (const n of ["T", "fov", "yaw", "pitch", "size", "center"]) U[n] = gl.getUniformLocation(program, n);
      gl.enable(gl.DEPTH_TEST);
      glReady = true;
      resize();
    } catch (err) {
      console.warn("WebGL devre disi:", err);
    }
  }

  const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), s: Math.random() }));
  const bokeh = Array.from({ length: 24 }, () => ({
    x: Math.random(), y: Math.random(), r: 18 + Math.random() * 48,
    phase: Math.random() * 6.28, hue: Math.random() > 0.5 ? 42 : 342
  }));

  function drawSky(t, W, H, cx, cy) {
    if (!bg) return;
    bg.clearRect(0, 0, W, H);
    const sky = bg.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H));
    sky.addColorStop(0, "#463066");
    sky.addColorStop(0.38, "#182b48");
    sky.addColorStop(1, "#050812");
    bg.fillStyle = sky;
    bg.fillRect(0, 0, W, H);
    bg.globalCompositeOperation = "lighter";
    for (const b of bokeh) {
      const a = 0.045 + 0.055 * Math.sin(t * 0.7 + b.phase);
      const g = bg.createRadialGradient(b.x * W, b.y * H, 0, b.x * W, b.y * H, b.r);
      g.addColorStop(0, `hsla(${b.hue},85%,75%,${a})`);
      g.addColorStop(1, `hsla(${b.hue},85%,75%,0)`);
      bg.fillStyle = g;
      bg.beginPath();
      bg.arc(b.x * W, b.y * H, b.r, 0, 7);
      bg.fill();
    }
    [[165, 0.16], [285, 0.3], [338, 0.44]].forEach(([hue, y], i) => {
      const g = bg.createLinearGradient(0, H * (y - 0.2), 0, H * (y + 0.2));
      g.addColorStop(0, `hsla(${hue},82%,62%,0)`);
      g.addColorStop(0.5, `hsla(${hue},82%,62%,0.16)`);
      g.addColorStop(1, `hsla(${hue},82%,62%,0)`);
      bg.strokeStyle = g;
      bg.lineWidth = H * 0.22;
      bg.beginPath();
      for (let x = -40; x <= W + 40; x += 40) bg.lineTo(x, H * y + Math.sin(x / W * 5 + t * 0.38 + i * 2) * H * 0.09);
      bg.stroke();
    });
    for (const p of stars) {
      bg.fillStyle = `rgba(255,242,218,${0.25 + 0.75 * Math.abs(Math.sin(t * (0.6 + p.s * 1.4) + p.s * 9))})`;
      bg.fillRect(p.x * W, p.y * H, 1 + p.s * 2.2, 1 + p.s * 2.2);
    }
    const R = Math.min(W, H) * (0.43 + 0.02 * Math.sin(t * 1.6)) * ss(0.5, 6, T);
    bg.save(); bg.translate(cx, cy); bg.lineWidth = 1.6;
    [[1, 12, 0.06], [0.86, 16, -0.09], [1.12, 24, 0.04]].forEach(([k, n, speed]) => {
      bg.strokeStyle = "rgba(238,200,136,0.34)";
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + t * speed;
        bg.beginPath();
        bg.ellipse(Math.cos(a) * R * k * 0.72, Math.sin(a) * R * k * 0.72, R * k * 0.3, R * k * 0.1, a, 0, 7);
        bg.stroke();
      }
    });
    bg.restore();
    bg.globalCompositeOperation = "source-over";
  }

  function drawFront(dt, t, W, H, cx, cy) {
    if (!fg) return;
    fg.clearRect(0, 0, W, H);
    const M = Math.min(W, H);
    if (T < 7.5) for (let i = 0; i < 14; i++) {
      const u = (T * 0.46 + i / 14) % 1, a = u * 12 + i * 0.65, r = M * (0.5 - 0.32 * u);
      sparks.push({ x: cx + Math.cos(a) * r, y: cy + M * 0.42 - u * M * 0.62 + Math.sin(a) * r * 0.25, vx: rnd(14), vy: 10, life: 1.15, size: 2.8, hue: i % 3 ? 42 : 345 });
    }
    if (T > 6.6 && !burst) {
      burst = true;
      for (let i = 0; i < 360; i++) {
        const a = Math.random() * 6.283, v = (0.2 + Math.random() * 0.85) * M * 0.76;
        sparks.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 2.1, size: 3.2 + Math.random() * 4.5, hue: i % 3 ? 345 : 42 });
      }
    }
    if (T > 8 && Math.random() < dt * 13) {
      sparks.push({ x: Math.random() * W, y: -12, vx: rnd(38), vy: H * 0.08, life: 8.5, size: 3.2 + Math.random() * 4.5, hue: Math.random() > 0.22 ? 345 : 42 });
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life -= dt * 0.85;
      if (p.life <= 0 || p.y > H + 24) { sparks.splice(i, 1); continue; }
      p.x += (p.vx + Math.sin(t * 1.4 + p.size) * 16) * dt;
      p.y += p.vy * dt;
      if (Math.abs(p.vx) > 40) { p.vx *= 0.96; p.vy *= 0.96; }
      fg.fillStyle = `hsla(${p.hue},88%,78%,${Math.min(1, p.life)})`;
      fg.beginPath();
      fg.ellipse(p.x, p.y, p.size, p.size * 0.55, t + p.size, 0, 7);
      fg.fill();
    }
  }

  const source = [buildLily, buildStamens, buildBud, buildGreens, surface, buildFan, buildHandle, buildBouquet].join("\n\n").split("\n");
  const message = "Bu lilyumlar senin için, sana özel";

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (running && view) {
      T += dt;
      if (!drag) yaw += dt * 0.18;
      const W = view.width, H = view.height, wide = innerWidth > 900;
      const cam = ss(0, 9, T), cx = W * (wide ? 0.34 : 0.5), cy = H * 0.55;
      if (glReady && count > 0) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const values = {
          T, yaw,
          pitch: pitch + (1 - cam) * 0.6,
          fov: (0.82 + 0.18 * cam) * Math.min(W * (wide ? 1.1 : 1.55), H * 1.25) * zoom
        };
        for (const k in values) if (U[k]) gl.uniform1f(U[k], values[k]);
        if (U.size) gl.uniform2f(U.size, W, H);
        if (U.center) gl.uniform2f(U.center, cx, cy);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
      drawSky(now / 1000, W, H, cx, H * 0.53);
      drawFront(dt, now / 1000, W, H, cx, H * 0.53);
      const n = Math.floor(T * 5) % source.length;
      if ($("code")) $("code").textContent = source.slice(Math.max(0, n - 24), n + 1).join("\n");
      if ($("msg")) $("msg").textContent = T > 2 ? message.slice(0, Math.floor((T - 2) * 14)) : "";
      if ($("sign")) $("sign").classList.toggle("show", T > 5);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  const pg = party ? party.getContext("2d") : null;
  const flakes = Array.from({ length: 110 }, (_, i) => ({ x: Math.random(), y: Math.random(), s: Math.random(), kind: i % 4 }));
  function decorate(now) {
    if (running || !pg || !party) return;
    const t = now / 1000, W = party.width = innerWidth, H = party.height = innerHeight;
    pg.clearRect(0, 0, W, H);
    for (const f of flakes) {
      const fall = f.kind === 0;
      const x = (f.x + Math.sin(t * 0.5 + f.s * 9) * 0.02) * W;
      const y = ((f.y + t * (fall ? 0.025 + f.s * 0.03 : -0.006) + 1000) % 1) * H;
      pg.beginPath();
      if (fall) {
        pg.fillStyle = `rgba(240,170,190,${0.35 + f.s * 0.45})`;
        pg.ellipse(x, y, 5 + f.s * 7, 3 + f.s * 3, t * 0.8 + f.s * 7, 0, 7);
      } else {
        pg.fillStyle = `rgba(255,222,170,${0.25 + 0.55 * Math.abs(Math.sin(t * (0.4 + f.s) + f.s * 20))})`;
        pg.arc(x, y, 1.1 + f.s * 2.2, 0, 7);
      }
      pg.fill();
    }
    requestAnimationFrame(decorate);
  }
  requestAnimationFrame(decorate);

  function finishOpening() {
    if (openTimer) { clearTimeout(openTimer); openTimer = null; }
    if (startEl) startEl.classList.add("gone");
    initGL();
    T = 0;
    burst = false;
    last = performance.now();
    running = true;
  }

  const pleas = ["Emin misiniz?", "Bir daha düşünün", "Çok güzel ama", "Kalbim kırılıyor", "Lütfen evet deyin"];
  if (noBtn && yesBtn) {
    noBtn.addEventListener("click", () => {
      if (opening) return;
      noBtn.textContent = pleas[refused % pleas.length];
      yesBtn.style.fontSize = `${19 + ++refused * 9}px`;
      if (refused >= 6) yesBtn.classList.add("full");
    });
  }
  if (yesBtn && startEl) {
    yesBtn.addEventListener("click", () => {
      if (opening) return;
      opening = true;
      yesBtn.classList.remove("full");
      startEl.classList.add("opening");
      openTimer = setTimeout(finishOpening, 2200);
    });
  }
  if (giftCard) giftCard.addEventListener("click", finishOpening);

  if (startEl && boxEl) {
    startEl.addEventListener("pointermove", e => {
      boxEl.style.setProperty("--ry", -35 + (e.clientX / (innerWidth || 1) - 0.5) * 70 + "deg");
    });
  }
  if (view) {
    view.onpointerdown = e => (drag = e);
    view.onpointerup = view.onpointercancel = view.onpointerleave = () => (drag = null);
    view.onpointermove = e => {
      if (!drag) return;
      yaw += (e.clientX - drag.clientX) * 0.008;
      pitch = Math.max(-1.35, Math.min(0, pitch - (e.clientY - drag.clientY) * 0.005));
      drag = e;
    };
  }
  addEventListener("wheel", e => {
    zoom = Math.max(0.6, Math.min(2.4, zoom - e.deltaY * 0.001));
  }, { passive: true });
})();