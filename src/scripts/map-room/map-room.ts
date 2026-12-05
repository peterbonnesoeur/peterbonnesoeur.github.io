// The Map Room: a relief map of Zürich, made in front of you as you scroll.
// Raw WebGL2, no dependencies. Renders only when something changes
// (scroll, resize, pointer, theme): 0 frames per second at rest.

import { vert, frag, nerveVert, nerveFrag } from './shaders';

interface TerrainMeta {
  sizeMeters: number;
  minHeight: number;
  maxHeight: number;
  resolution: number;
  trail: { points: [number, number, number][]; lengthMeters: number };
  labels: { id: string; uv: [number, number] }[];
}

type Mat4 = Float32Array;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f;
  m[10] = (far + near) / (near - far); m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

/** Camera from spherical angles around a target; stable when looking straight down. */
function view(target: number[], az: number, el: number, dist: number): Mat4 {
  const ce = Math.cos(el);
  const eye = [
    target[0] + Math.sin(az) * ce * dist,
    target[1] + Math.sin(el) * dist,
    target[2] + Math.cos(az) * ce * dist,
  ];
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0], f[1], f[2]);
  f[0] /= fl; f[1] /= fl; f[2] /= fl;
  const r = [Math.cos(az), 0, -Math.sin(az)];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const m = new Float32Array(16);
  m[0] = r[0]; m[4] = r[1]; m[8] = r[2];
  m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
  m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
  m[12] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]);
  m[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
  m[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
  m[15] = 1;
  return m;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
  return s;
}

async function loadDem(url: string) {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, img.width, img.height).data;
  const n = img.width * img.height;
  const height = new Float32Array(n);   // metres
  const lake = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    height[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / 10;
    lake[i] = px[i * 4 + 2];
  }
  return { w: img.width, h: img.height, height, lake };
}

/** Build a grid over the sheet plus a skirt so the lifted relief reads as a plaster model. */
function buildMesh(seg: number) {
  const uv: number[] = [];
  const side: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= seg; j++)
    for (let i = 0; i <= seg; i++) { uv.push(i / seg, j / seg); side.push(0); }
  for (let j = 0; j < seg; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  // Skirt: walk the border, emit top/bottom pairs
  const border: [number, number][] = [];
  for (let i = 0; i <= seg; i++) border.push([i / seg, 0]);
  for (let j = 1; j <= seg; j++) border.push([1, j / seg]);
  for (let i = seg - 1; i >= 0; i--) border.push([i / seg, 1]);
  for (let j = seg - 1; j >= 0; j--) border.push([0, j / seg]);
  const start = uv.length / 2;
  border.forEach(([u, v]) => { uv.push(u, v, u, v); side.push(1, 2); });
  for (let k = 0; k < border.length - 1; k++) {
    const t0 = start + k * 2, b0 = t0 + 1, t1 = t0 + 2, b1 = t0 + 3;
    idx.push(t0, b0, t1, t1, b0, b1);
  }
  return { uv: new Float32Array(uv), side: new Float32Array(side), idx: new Uint32Array(idx) };
}

export async function initMapRoom(root: HTMLElement) {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-map]')!;
  const meta: TerrainMeta = JSON.parse(root.dataset.terrain!);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' });
  if (!gl) { root.classList.add('no-webgl'); return; }

  const link = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    return p;
  };
  let prog: WebGLProgram, nprog: WebGLProgram;
  try {
    prog = link(vert, frag);
    nprog = link(nerveVert, nerveFrag);
  } catch (e) {
    console.warn('[map-room]', e);
    root.classList.add('no-webgl');
    return;
  }

  const dem = await loadDem(root.dataset.dem!);
  const range = meta.maxHeight - meta.minHeight;
  const norm = new Float32Array(dem.height.length);
  for (let i = 0; i < norm.length; i++) norm[i] = (dem.height[i] - meta.minHeight) / range;

  const texH = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texH);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, dem.w, dem.h, 0, gl.RED, gl.FLOAT, norm);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
    gl.texParameteri(gl.TEXTURE_2D, k, v);

  const texL = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texL);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, dem.w, dem.h, 0, gl.RED, gl.UNSIGNED_BYTE, dem.lake);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
    gl.texParameteri(gl.TEXTURE_2D, k, v);

  const mesh = buildMesh(matchMedia('(max-width: 640px)').matches ? 160 : 255);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const bufUv = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, bufUv);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.uv, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const bufSide = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, bufSide);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.side, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
  const bufIdx = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);

  gl.useProgram(prog);
  const U = (n: string) => gl.getUniformLocation(prog, n);
  const u = {
    viewProj: U('uViewProj'), lift: U('uLift'), relief: U('uRelief'),
    height: U('uHeight'), lake: U('uLake'), texel: U('uTexel'), minH: U('uMinH'), rangeH: U('uRangeH'),
    mpt: U('uMetresPerTexel'), contours: U('uContours'), shade: U('uShade'), hachure: U('uHachure'),
    lakeFill: U('uLakeFill'), trailDraw: U('uTrailDraw'), dark: U('uDark'), headlamp: U('uHeadlamp'),
    pointer: U('uPointer'), res: U('uResolution'), sunAz: U('uSunAz'),
    trail: U('uTrail'), trailN: U('uTrailN'), trailLen: U('uTrailLen'),
  };
  gl.uniform1i(u.height, 0);
  gl.uniform1i(u.lake, 1);
  gl.uniform2f(u.texel, 1 / dem.w, 1 / dem.h);
  gl.uniform1f(u.minH, meta.minHeight);
  gl.uniform1f(u.rangeH, range);
  gl.uniform1f(u.mpt, meta.sizeMeters / dem.w);
  const pts = meta.trail.points.slice(0, 24);
  gl.uniform3fv(u.trail, new Float32Array(pts.flat()));
  gl.uniform1i(u.trailN, pts.length);
  gl.uniform1f(u.trailLen, meta.trail.lengthMeters);
  // Vertical exaggeration x3 of the true relief, in sheet units (sheet = 2 wide)
  const RELIEF = (range / meta.sizeMeters) * 2 * 3;
  gl.uniform1f(u.relief, RELIEF);
  gl.enable(gl.DEPTH_TEST);

  // ---- Nerves: Strava runs, fired one after another -----------------------
  const N = (n: string) => gl.getUniformLocation(nprog, n);
  const nu = {
    viewProj: N('uViewProj'), lift: N('uLift'), relief: N('uRelief'), res: N('uResolution'), width: N('uWidth'),
    clock: N('uClock'), stagger: N('uStagger'), dur: N('uDur'), show: N('uShow'), dark: N('uDark'),
  };
  const nerves = { vao: gl.createVertexArray(), count: 0, runs: 0, clock: 0, last: 0, total: 0 };
  const STAGGER = 0.32, DUR = 1.4;
  gl.useProgram(nprog);
  gl.uniform1i(N('uHeight'), 0);
  gl.uniform1f(nu.relief, RELIEF);
  gl.uniform1f(nu.stagger, STAGGER);
  gl.uniform1f(nu.dur, DUR);
  gl.useProgram(prog);
  if (root.dataset.runs) {
    fetch(root.dataset.runs).then(r => r.arrayBuffer()).then(buf => {
      const q = new Uint16Array(buf);
      const S = 1 / 65535;
      let k = 0;
      const nRuns = q[k++];
      const v: number[] = [];
      for (let run = 0; run < nRuns; run++) {
        const segs: number[][] = [];
        for (let s = q[k++]; s > 0; s--) {
          const n = q[k++];
          const pts: number[] = [];
          for (let i = 0; i < n; i++) { pts.push(q[k] * S, q[k + 1] * S); k += 2; }
          segs.push(pts);
        }
        // t along the run: by length across all its public stretches
        let len = 0;
        for (const p of segs) for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
        let acc = 0;
        for (const p of segs)
          for (let i = 2; i < p.length; i += 2) {
            const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1];
            const t0 = acc / len; acc += Math.hypot(bx - ax, by - ay); const t1 = acc / len;
            const quad = [[0, -1, t0], [0, 1, t0], [1, -1, t1], [0, 1, t0], [1, 1, t1], [1, -1, t1]];
            for (const [end, side, t] of quad) v.push(ax, ay, bx, by, end, side, run, t);
          }
      }
      gl.bindVertexArray(nerves.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      gl.bindVertexArray(vao);
      nerves.count = v.length / 8;
      nerves.runs = nRuns;
      nerves.total = (nRuns - 1) * STAGGER + DUR * 1.2;
      if (reduced) nerves.clock = nerves.total;
      request();
    }).catch(() => {});
  }

  // ---- State ------------------------------------------------------------
  const labels = [...root.querySelectorAll<HTMLElement>('[data-label]')].map(el => {
    const l = meta.labels.find(x => x.id === el.dataset.label)!;
    const i = Math.min(dem.h - 1, Math.round(l.uv[1] * (dem.h - 1))) * dem.w + Math.min(dem.w - 1, Math.round(l.uv[0] * (dem.w - 1)));
    return { el, uv: l.uv, hN: norm[i] };
  });
  const stages = [...root.querySelectorAll<HTMLElement>('[data-stage]')];
  const scene = root.querySelector<HTMLElement>('[data-scene]')!;
  const state = {
    p: reduced ? 1 : 0, intro: reduced ? 1 : 0, dark: document.documentElement.classList.contains('dark') ? 1 : 0,
    darkTarget: 0, headlamp: 0, pointer: [0.5, 0.5], sunAz: -2.356,
  };
  state.darkTarget = state.dark;
  let queued = false;
  let w = 0, h = 0;

  const request = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    w = scene.clientWidth; h = scene.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u.res, canvas.width, canvas.height);
    request();
  }

  function progress() {
    if (reduced) return 1;
    const r = root.getBoundingClientRect();
    const span = r.height - innerHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 1;
  }

  function draw(now: number) {
    queued = false;
    let animating = false;
    // ease toward theme
    if (Math.abs(state.dark - state.darkTarget) > 0.002) {
      state.dark += (state.darkTarget - state.dark) * 0.12; animating = true;
    } else state.dark = state.darkTarget;
    // intro: contours draw up from the lake
    if (state.intro < 1) {
      if (!introStart) introStart = now;
      state.intro = Math.min(1, (now - introStart) / 1800);
      animating = true;
    }

    const p = state.p;
    const lift = smooth(0.34, 0.78, p);
    const aspect = w / Math.max(h, 1);
    const fov = (30 * Math.PI) / 180;
    // Top-down: fit the sheet to cover the viewport. Oblique: frame the model.
    const coverDist = Math.min(1 / Math.tan(fov / 2), 1 / (Math.tan(fov / 2) * aspect)) * 0.98;
    const fitDist = Math.max(1 / Math.tan(fov / 2), 1 / (Math.tan(fov / 2) * aspect)) * 1.05;
    const el = mix(Math.PI / 2 - 0.0001, 0.6, lift);
    const az = mix(0, 0.55, lift);
    const dist = mix(coverDist, Math.max(fitDist * 0.95, 2.6), lift);
    const target = [mix(0, -0.12, lift), RELIEF * 0.3 * lift, mix(0, 0.1, lift)];
    const vp = mul(perspective(fov, aspect, 0.05, 20), view(target, az, el, dist));
    // Lens shift: on wide screens slide the model right, clear of the title card
    const shift = aspect > 1.15 ? 0.32 * lift : 0;
    for (let c = 0; c < 4; c++) vp[c * 4] += shift * vp[c * 4 + 3];

    gl!.uniformMatrix4fv(u.viewProj, false, vp);
    gl!.uniform1f(u.lift, lift);
    gl!.uniform1f(u.contours, state.intro);
    gl!.uniform1f(u.shade, smooth(0.06, 0.28, p));
    gl!.uniform1f(u.hachure, smooth(0.14, 0.36, p) * (1 - lift * 0.5));
    gl!.uniform1f(u.lakeFill, smooth(0.22, 0.4, p));
    gl!.uniform1f(u.trailDraw, smooth(0.66, 0.94, p));
    gl!.uniform1f(u.dark, state.dark);
    gl!.uniform1f(u.headlamp, state.headlamp);
    gl!.uniform2f(u.pointer, state.pointer[0], state.pointer[1]);
    gl!.uniform1f(u.sunAz, state.sunAz);

    const bg = state.dark;
    gl!.clearColor(mix(0.953, 0.078, bg), mix(0.933, 0.075, bg), mix(0.894, 0.06, bg), 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    gl!.drawElements(gl!.TRIANGLES, mesh.idx.length, gl!.UNSIGNED_INT, 0);

    // Nerves fire once the model has lifted; scrolling back up resets them
    const show = smooth(0.6, 0.72, p);
    if (show <= 0 && !reduced) { nerves.clock = 0; nerves.last = 0; }
    if (nerves.count && show > 0) {
      if (nerves.clock < nerves.total) {
        if (nerves.last) nerves.clock = Math.min(nerves.total, nerves.clock + Math.min(0.1, (now - nerves.last) / 1000));
        nerves.last = now;
        animating = true;
      }
      const dpr = canvas.width / Math.max(w, 1);
      gl!.useProgram(nprog);
      gl!.uniformMatrix4fv(nu.viewProj, false, vp);
      gl!.uniform1f(nu.lift, lift);
      gl!.uniform2f(nu.res, canvas.width, canvas.height);
      gl!.uniform1f(nu.width, 1.4 * dpr);
      gl!.uniform1f(nu.clock, nerves.clock);
      gl!.uniform1f(nu.show, show);
      gl!.uniform1f(nu.dark, state.dark);
      gl!.bindVertexArray(nerves.vao);
      gl!.enable(gl!.BLEND);
      gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);
      gl!.depthMask(false);
      gl!.drawArrays(gl!.TRIANGLES, 0, nerves.count);
      gl!.depthMask(true);
      gl!.disable(gl!.BLEND);
      gl!.bindVertexArray(vao);
      gl!.useProgram(prog);
    }

    // Labels: project, fade in once the lake is in
    const labelAlpha = smooth(0.4, 0.52, p);
    for (const l of labels) {
      const x = l.uv[0] * 2 - 1, z = l.uv[1] * 2 - 1, y = l.hN * RELIEF * lift + 0.004;
      const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
      const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
      const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
      const sx = (cx / cw * 0.5 + 0.5) * w, sy = (1 - (cy / cw * 0.5 + 0.5)) * h;
      l.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
      l.el.style.opacity = String(cw > 0 ? labelAlpha : 0);
    }

    const stage = p < 0.06 ? 0 : p < 0.22 ? 1 : p < 0.34 ? 2 : p < 0.64 ? 3 : 4;
    stages.forEach(s => s.toggleAttribute('data-active', Number(s.dataset.stage) === stage));
    root.style.setProperty('--map-p', p.toFixed(3));

    if (!root.classList.contains('ready')) root.classList.add('ready');
    if (animating) request();
  }
  let introStart = 0;

  // ---- Wiring -----------------------------------------------------------
  new ResizeObserver(resize).observe(scene);
  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) request(); }).observe(root);
  addEventListener('scroll', () => {
    if (!visible) return;
    const p = progress();
    if (p !== state.p) { state.p = p; request(); }
  }, { passive: true });
  scene.addEventListener('pointermove', e => {
    const r = scene.getBoundingClientRect();
    state.pointer = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    // the sun follows the pointer a little: raking light across the relief
    state.sunAz = -2.356 + (state.pointer[0] - 0.5) * 0.9;
    request();
  });
  new MutationObserver(() => {
    state.darkTarget = document.documentElement.classList.contains('dark') || state.headlamp ? 1 : 0;
    request();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  addEventListener('trailmode', () => { state.headlamp = 1; state.darkTarget = 1; request(); });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); root.classList.add('no-webgl'); });

  state.p = progress();
  resize();
}
