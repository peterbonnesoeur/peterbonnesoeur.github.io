// The Map Room: a relief map of Zürich, made in front of you as you scroll.
// Raw WebGL2, no dependencies. Renders only when something changes
// (scroll, resize, pointer, theme): 0 frames per second at rest.

import { vert, frag, nerveVert, nerveFrag, goldFrag, beadVert, beadFrag } from './shaders';

interface TerrainMeta {
  sizeMeters: number;
  minHeight: number;
  maxHeight: number;
  resolution: number;
  route: { points: [number, number, number][]; lengthMeters: number; gainMeters: number; stations: Record<string, number> };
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
  if (!gl) { root.classList.add('no-webgl'); document.documentElement.classList.add('no-journey'); return; }

  const link = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    return p;
  };
  let prog: WebGLProgram, nprog: WebGLProgram, gprog: WebGLProgram, bprog: WebGLProgram;
  try {
    prog = link(vert, frag);
    nprog = link(nerveVert, nerveFrag);
    gprog = link(nerveVert, goldFrag);
    bprog = link(beadVert, beadFrag);
  } catch (e) {
    console.warn('[map-room]', e);
    root.classList.add('no-webgl');
    document.documentElement.classList.add('no-journey');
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
    lakeFill: U('uLakeFill'), dark: U('uDark'), headlamp: U('uHeadlamp'),
    pointer: U('uPointer'), res: U('uResolution'), sunAz: U('uSunAz'),
  };
  gl.uniform1i(u.height, 0);
  gl.uniform1i(u.lake, 1);
  gl.uniform2f(u.texel, 1 / dem.w, 1 / dem.h);
  gl.uniform1f(u.minH, meta.minHeight);
  gl.uniform1f(u.rangeH, range);
  gl.uniform1f(u.mpt, meta.sizeMeters / dem.w);
  // Vertical exaggeration x3 of the true relief, in sheet units (sheet = 2 wide)
  const RELIEF = (range / meta.sizeMeters) * 2 * 3;
  gl.uniform1f(u.relief, RELIEF);
  gl.enable(gl.DEPTH_TEST);

  // ---- Terrain helpers -----------------------------------------------------
  const heightAt = (uu: number, vv: number) => {
    const x = Math.min(dem.w - 1.001, Math.max(0, uu * (dem.w - 1))), y = Math.min(dem.h - 1.001, Math.max(0, vv * (dem.h - 1)));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * dem.w + x0;
    return mix(mix(norm[i], norm[i + 1], fx), mix(norm[i + dem.w], norm[i + dem.w + 1], fx), fy);
  };
  const lakeAt = (uu: number, vv: number) =>
    dem.lake[Math.round(Math.min(1, Math.max(0, vv)) * (dem.h - 1)) * dem.w + Math.round(Math.min(1, Math.max(0, uu)) * (dem.w - 1))];
  const world = (uu: number, vv: number, lift = 1): [number, number, number] => [uu * 2 - 1, heightAt(uu, vv) * RELIEF * lift, vv * 2 - 1];

  // The route, densified (Catmull-Rom) so it hugs the relief
  const R = meta.route;
  const route: [number, number, number][] = [];
  for (let i = 0; i < R.points.length - 1; i++) {
    const p0 = R.points[Math.max(0, i - 1)], p1 = R.points[i], p2 = R.points[i + 1], p3 = R.points[Math.min(R.points.length - 1, i + 2)];
    for (let k = 0; k < 6; k++) {
      const t = k / 6, t2 = t * t, t3 = t2 * t;
      const cr = (c: number) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3);
      route.push([cr(0), cr(1), mix(p1[2], p2[2], t)]);
    }
  }
  route.push(R.points[R.points.length - 1]);
  const routeAt = (m: number): [number, number] => {
    m = Math.min(R.lengthMeters, Math.max(0, m));
    let i = 0;
    while (i < route.length - 2 && route[i + 1][2] < m) i++;
    const a = route[i], b = route[i + 1], f = (m - a[2]) / Math.max(1e-6, b[2] - a[2]);
    return [mix(a[0], b[0], f), mix(a[1], b[1], f)];
  };

  // ---- Line passes: nerves (Strava) and the gold route share a vertex shader
  const lineUniforms = (pr: WebGLProgram) => {
    const L = (n: string) => gl.getUniformLocation(pr, n);
    gl.useProgram(pr);
    gl.uniform1i(L('uHeight'), 0);
    gl.uniform1f(L('uRelief'), RELIEF);
    return L;
  };
  const N = lineUniforms(nprog);
  const nu = {
    viewProj: N('uViewProj'), lift: N('uLift'), res: N('uResolution'), width: N('uWidth'),
    clock: N('uClock'), show: N('uShow'), dark: N('uDark'),
  };
  const STAGGER = 0.32, DUR = 1.4;
  gl.uniform1f(N('uStagger'), STAGGER);
  gl.uniform1f(N('uDur'), DUR);
  const G = lineUniforms(gprog);
  const gu = {
    viewProj: G('uViewProj'), lift: G('uLift'), res: G('uResolution'), width: G('uWidth'),
    draw: G('uDraw'), glint: G('uGlint'), halo: G('uHalo'), dark: G('uDark'),
  };
  gl.uniform1f(G('uLen'), R.lengthMeters);
  const B = (n: string) => gl.getUniformLocation(bprog, n);
  gl.useProgram(bprog);
  gl.uniform1i(B('uHeight'), 0);
  gl.uniform1f(B('uRelief'), RELIEF);
  const bu = { viewProj: B('uViewProj'), lift: B('uLift'), size: B('uSize'), glint: B('uGlint') };
  gl.useProgram(prog);

  const lineVao = (v: number[]) => {
    const va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(vao);
    return va;
  };
  const pushQuads = (v: number[], pts: number[], run: number, tOf: (i: number) => number) => {
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1];
      const t0 = tOf(i / 2 - 1), t1 = tOf(i / 2);
      for (const [end, side, t] of [[0, -1, t0], [0, 1, t0], [1, -1, t1], [0, 1, t0], [1, 1, t1], [1, -1, t1]])
        v.push(ax, ay, bx, by, end, side, run, t);
    }
  };
  const goldV: number[] = [];
  pushQuads(goldV, route.flatMap(p => [p[0], p[1]]), 0, i => route[i][2] / R.lengthMeters);
  const gold = { vao: lineVao(goldV), count: goldV.length / 8 };

  const nerves = { vao: null as WebGLVertexArrayObject | null, count: 0, clock: 0, last: 0, total: 0 };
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
        for (const p of segs) {
          const ts = [acc / len];
          for (let i = 2; i < p.length; i += 2) { acc += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); ts.push(acc / len); }
          pushQuads(v, p, run, i => ts[i]);
        }
      }
      nerves.vao = lineVao(v);
      nerves.count = v.length / 8;
      nerves.total = (nRuns - 1) * STAGGER + DUR * 1.2;
      if (reduced) nerves.clock = nerves.total;
      request();
    }).catch(() => {});
  }

  // ---- Gold beads: tap the map and they roll downhill into the lake ---------
  const MAX_BEADS = 360;
  const beads: { u: number; v: number; vu: number; vv: number; seed: number; age: number; rest: boolean }[] = [];
  const beadBuf = gl.createBuffer();
  const beadVao = gl.createVertexArray();
  gl.bindVertexArray(beadVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, beadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, MAX_BEADS * 12, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(vao);
  const beadData = new Float32Array(MAX_BEADS * 3);
  function stepBeads(dt: number) {
    let moving = false;
    const e = 1.5 / dem.w;
    for (const b of beads) {
      if (b.rest) continue;
      b.age += dt;
      // gradient of the real terrain (normalised height), steepened by the relief
      const gx = (heightAt(b.u + e, b.v) - heightAt(b.u - e, b.v)) / (2 * e);
      const gy = (heightAt(b.u, b.v + e) - heightAt(b.u, b.v - e)) / (2 * e);
      const g = 0.0009;
      b.vu = (b.vu - gx * g * dt * 60) * Math.pow(0.94, dt * 60);
      b.vv = (b.vv - gy * g * dt * 60) * Math.pow(0.94, dt * 60);
      b.u = Math.min(0.999, Math.max(0.001, b.u + b.vu * dt * 60));
      b.v = Math.min(0.999, Math.max(0.001, b.v + b.vv * dt * 60));
      const speed = Math.hypot(b.vu, b.vv);
      if (lakeAt(b.u, b.v) > 140) { b.vu *= 0.6; b.vv *= 0.6; }          // slows in the water
      if ((speed < 2e-5 && b.age > 1.5) || b.age > 14) b.rest = true;
      else moving = true;
    }
    return moving;
  }

  // ---- The journey: the camera follows the page down the route --------------
  type Cam = { t: [number, number, number]; az: number; el: number; dist: number; shift: number; lift: number; sun: number };
  const stations = R.stations;
  const lookAz = (a: [number, number], b: [number, number]) => Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
  const anchors = [...document.querySelectorAll<HTMLElement>('[data-cam]')];
  const wpAnchors = anchors.filter(a => a.dataset.cam!.startsWith('wp:'));
  const nWp = wpAnchors.length;
  const wpMetres = (i: number) => mix(stations.triemli * 0.35, stations.uto, nWp > 1 ? i / (nWp - 1) : 1);
  const pins = [...document.querySelectorAll<HTMLElement>('[data-pin]')];
  const pinMetres = (i: number) => mix(stations.uto + 250, stations.felsenegg - 150, pins.length > 1 ? i / (pins.length - 1) : 0.5);

  function camAtRoute(m: number, opts: { el?: number; dist?: number; side?: number; turn?: number; sun?: number }, wide: boolean): Cam {
    const a = routeAt(m - 120), b = routeAt(m + 120), c = routeAt(m);
    const t = world(c[0], c[1]);
    return {
      t: [t[0], t[1] + 0.02, t[2]],
      az: lookAz(a, b) + (opts.turn ?? 0.85),
      el: opts.el ?? 0.55,
      dist: (opts.dist ?? 0.8) * (wide ? 1 : 1.45),
      shift: wide ? (opts.side ?? 0) * 0.32 : 0,
      lift: 1,
      sun: opts.sun ?? -2.356,
    };
  }
  function camFor(key: string, side: number, wide: boolean, fitDist: number): Cam {
    if (key === 'hb') return camAtRoute(0, { el: 0.72, dist: 1.25, turn: 0.4, side }, wide);
    if (key.startsWith('wp:')) return camAtRoute(wpMetres(Number(key.slice(3))), { side, turn: 0.95 }, wide);
    if (key === 'ridge') {
      const m = (stations.uto + stations.felsenegg) / 2;
      return camAtRoute(m, { el: 0.6, dist: 1.55, turn: 1.45, side }, wide);
    }
    if (key === 'felsenegg') return camAtRoute(stations.felsenegg, { el: 0.38, dist: 0.95, turn: 2.4, side, sun: -0.9 }, wide);
    // the whole sheet, from above
    return { t: [0, RELIEF * 0.25, 0.02], az: 0.25, el: 1.05, dist: fitDist * 1.02, shift: 0, lift: 1, sun: -2.356 };
  }
  const lerpCam = (a: Cam, b: Cam, t: number): Cam => {
    let d = b.az - a.az;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return {
      t: [mix(a.t[0], b.t[0], t), mix(a.t[1], b.t[1], t), mix(a.t[2], b.t[2], t)],
      az: a.az + d * t, el: mix(a.el, b.el, t), dist: mix(a.dist, b.dist, t),
      shift: mix(a.shift, b.shift, t), lift: mix(a.lift, b.lift, t), sun: mix(a.sun, b.sun, t),
    };
  };

  // ---- DOM overlays: labels, career flags, project pins, climber, leader line
  const labels = [...root.querySelectorAll<HTMLElement>('[data-label]')].map(el => {
    const l = meta.labels.find(x => x.id === el.dataset.label)!;
    return { el, uv: l.uv };
  });
  const marks = root.querySelector<HTMLElement>('[data-marks]')!;
  const mk = (cls: string, html: string) => {
    const e = document.createElement('span');
    e.className = cls; e.innerHTML = html; marks.appendChild(e);
    return e;
  };
  const flags = wpAnchors.map((a, i) => {
    const uv = routeAt(wpMetres(i));
    return { el: mk('map-flag', `<b>${a.dataset.flag ?? ''}</b>`), uv, anchor: a };
  });
  const pinEls = pins.map((tile, i) => {
    const uv = routeAt(pinMetres(i));
    const el = mk('map-pin', `<span>${i + 1}</span>`);
    tile.addEventListener('pointerenter', () => { el.toggleAttribute('data-hot', true); });
    tile.addEventListener('pointerleave', () => { el.toggleAttribute('data-hot', false); });
    return { el, uv, tile };
  });
  const climber = mk('map-climber', '');
  const leader = root.querySelector<SVGLineElement>('[data-leader] line')!;

  // Trail index: every stop on the page, current one marked
  const index = document.querySelector<HTMLElement>('[data-trail-index]');
  const stops = anchors.filter(a => a.dataset.stop && a.id);
  if (index) {
    index.innerHTML = stops.map(a => `<li><a href="#${a.id}"><span class="ti-dot"></span><span class="ti-label">${a.dataset.stop}</span></a></li>`).join('');
  }
  const stopLinks = index ? [...index.querySelectorAll<HTMLElement>('a')] : [];

  // ---- State ------------------------------------------------------------
  const stages = [...root.querySelectorAll<HTMLElement>('[data-stage]')];
  const state = {
    p: reduced ? 1 : 0, intro: reduced ? 1 : 0, dark: document.documentElement.classList.contains('dark') ? 1 : 0,
    darkTarget: 0, headlamp: 0, pointer: [0.5, 0.5], sunOff: 0,
  };
  state.darkTarget = state.dark;
  let queued = false;
  let w = 0, h = 0, lastNow = 0;
  let vpLast: Mat4 | null = null;

  const request = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    w = innerWidth; h = innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.useProgram(prog);
    gl!.uniform2f(u.res, canvas.width, canvas.height);
    request();
  }

  function progress() {
    if (reduced) return 1;
    const r = root.getBoundingClientRect();
    const span = r.height - innerHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 1;
  }

  const project = (vp: Mat4, x: number, y: number, z: number) => {
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    return { x: (cx / cw * 0.5 + 0.5) * w, y: (1 - (cy / cw * 0.5 + 0.5)) * h, ok: cw > 0 };
  };
  const place = (el: HTMLElement, q: { x: number; y: number; ok: boolean }, alpha: number) => {
    el.style.transform = `translate3d(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px, 0)`;
    el.style.opacity = String(q.ok ? alpha : 0);
  };

  function draw(now: number) {
    queued = false;
    let animating = false;
    const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0.016;
    lastNow = now;
    if (Math.abs(state.dark - state.darkTarget) > 0.002) {
      state.dark += (state.darkTarget - state.dark) * 0.12; animating = true;
    } else state.dark = state.darkTarget;
    if (state.intro < 1) {
      if (!introStart) introStart = now;
      state.intro = Math.min(1, (now - introStart) / 1800);
      animating = true;
    }

    const p = state.p;
    const lift0 = smooth(0.34, 0.78, p);
    const aspect = w / Math.max(h, 1);
    const wide = aspect > 1.15;
    const fov = (30 * Math.PI) / 180;
    const coverDist = Math.min(1 / Math.tan(fov / 2), 1 / (Math.tan(fov / 2) * aspect)) * 0.98;
    const fitDist = Math.max(1 / Math.tan(fov / 2), 1 / (Math.tan(fov / 2) * aspect)) * 1.05;

    // Hero: the sheet is drawn, then lifted
    let cam: Cam = {
      t: [mix(0, -0.12, lift0), RELIEF * 0.3 * lift0, mix(0, 0.1, lift0)],
      az: mix(0, 0.55, lift0), el: mix(Math.PI / 2 - 0.0001, 0.6, lift0),
      dist: mix(coverDist, Math.max(fitDist * 0.95, 2.6), lift0),
      shift: wide ? 0.32 * lift0 : 0, lift: lift0, sun: -2.356,
    };

    // Beyond the hero: fly between the anchors on the page
    let climbAt = -1, climbAlpha = 0, ridgeAlpha = 0, activeWp = -1, activeStop = -1;
    if (!reduced && p >= 1 && anchors.length) {
      const yc = scrollY + innerHeight / 2;
      const heroEnd = root.offsetTop + root.offsetHeight - innerHeight / 2;
      const keys: { y: number; cam: Cam; key: string; i: number }[] = [{ y: heroEnd, cam, key: 'hero', i: -1 }];
      anchors.forEach((a, i) => {
        const r = a.getBoundingClientRect();
        const side = a.dataset.side === 'left' ? 1 : a.dataset.side === 'right' ? -1 : 0;
        keys.push({ y: r.top + scrollY + r.height / 2, cam: camFor(a.dataset.cam!, side, wide, fitDist), key: a.dataset.cam!, i });
      });
      let k = 0;
      while (k < keys.length - 1 && keys[k + 1].y <= yc) k++;
      const A = keys[k], Bk = keys[Math.min(k + 1, keys.length - 1)];
      const raw = Bk === A ? 1 : Math.min(1, Math.max(0, (yc - A.y) / (Bk.y - A.y)));
      const t = smooth(0.18, 0.82, raw);
      cam = lerpCam(A.cam, Bk.cam, t);
      // where the climber is: between two career waypoints, or at one
      const wpOf = (key: string) => (key.startsWith('wp:') ? Number(key.slice(3)) : NaN);
      const a = wpOf(A.key), b = wpOf(Bk.key);
      if (!isNaN(a) && !isNaN(b)) { climbAt = mix(wpMetres(a), wpMetres(b), t); climbAlpha = 1; activeWp = t < 0.5 ? a : b; }
      else if (!isNaN(a)) { climbAt = wpMetres(a); climbAlpha = 1 - t; activeWp = t < 0.5 ? a : -1; }
      else if (!isNaN(b)) { climbAt = wpMetres(b); climbAlpha = t; activeWp = t >= 0.5 ? b : -1; }
      ridgeAlpha = (A.key === 'ridge' ? 1 - t : 0) + (Bk.key === 'ridge' ? t : 0);
      const near = raw < 0.5 ? A : Bk;
      activeStop = near.i >= 0 ? stops.indexOf(anchors[near.i]) : -1;
    }

    const lift = cam.lift;
    const vp = mul(perspective(fov, aspect, 0.02, 20), view(cam.t, cam.az, cam.el, cam.dist));
    for (let c = 0; c < 4; c++) vp[c * 4] += cam.shift * vp[c * 4 + 3];
    vpLast = vp;
    const glint = state.pointer[0] * 5 + cam.az * 3 + scrollY * 0.004;

    gl!.useProgram(prog);
    gl!.uniformMatrix4fv(u.viewProj, false, vp);
    gl!.uniform1f(u.lift, lift);
    gl!.uniform1f(u.contours, state.intro);
    // close up on the journey the relief needs a lighter hand
    const close = p >= 1 ? Math.min(1, Math.max(0, (2.2 - cam.dist) / 1.4)) : 0;
    gl!.uniform1f(u.shade, smooth(0.06, 0.28, p) * (1 - 0.45 * close));
    gl!.uniform1f(u.hachure, smooth(0.14, 0.36, p) * (1 - lift * 0.5) * (1 - 0.75 * close));
    gl!.uniform1f(u.lakeFill, smooth(0.22, 0.4, p));
    gl!.uniform1f(u.dark, state.dark);
    gl!.uniform1f(u.headlamp, state.headlamp);
    gl!.uniform2f(u.pointer, state.pointer[0], state.pointer[1]);
    gl!.uniform1f(u.sunAz, cam.sun + state.sunOff);

    const bg = state.dark;
    gl!.clearColor(mix(0.953, 0.078, bg), mix(0.933, 0.075, bg), mix(0.894, 0.06, bg), 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    gl!.bindVertexArray(vao);
    gl!.drawElements(gl!.TRIANGLES, mesh.idx.length, gl!.UNSIGNED_INT, 0);

    const dpr = canvas.width / Math.max(w, 1);
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);
    gl!.depthMask(false);

    // Nerves fire once the model has lifted; scrolling back up resets them
    const show = smooth(0.6, 0.72, p) * (p >= 1 && !reduced ? 0.7 : 1);
    if (show <= 0 && !reduced) { nerves.clock = 0; nerves.last = 0; }
    if (nerves.vao && show > 0) {
      if (nerves.clock < nerves.total) {
        if (nerves.last) nerves.clock = Math.min(nerves.total, nerves.clock + Math.min(0.1, (now - nerves.last) / 1000));
        nerves.last = now;
        animating = true;
      }
      gl!.useProgram(nprog);
      gl!.uniformMatrix4fv(nu.viewProj, false, vp);
      gl!.uniform1f(nu.lift, lift);
      gl!.uniform2f(nu.res, canvas.width, canvas.height);
      gl!.uniform1f(nu.width, 1.2 * dpr);
      gl!.uniform1f(nu.clock, nerves.clock);
      gl!.uniform1f(nu.show, show);
      gl!.uniform1f(nu.dark, state.dark);
      gl!.bindVertexArray(nerves.vao);
      gl!.drawArrays(gl!.TRIANGLES, 0, nerves.count);
    }

    // The gold route: inked during stage V, then always there
    const routeDraw = p >= 1 ? 1 : smooth(0.66, 0.94, p);
    if (routeDraw > 0) {
      gl!.useProgram(gprog);
      gl!.uniformMatrix4fv(gu.viewProj, false, vp);
      gl!.uniform1f(gu.lift, lift);
      gl!.uniform2f(gu.res, canvas.width, canvas.height);
      gl!.uniform1f(gu.draw, routeDraw);
      gl!.uniform1f(gu.glint, glint);
      gl!.uniform1f(gu.dark, state.dark);
      gl!.bindVertexArray(gold.vao);
      gl!.uniform1f(gu.halo, 1); gl!.uniform1f(gu.width, 5.6 * dpr);
      gl!.drawArrays(gl!.TRIANGLES, 0, gold.count);
      gl!.uniform1f(gu.halo, 0); gl!.uniform1f(gu.width, 3.4 * dpr);
      gl!.drawArrays(gl!.TRIANGLES, 0, gold.count);
    }

    // Beads
    if (beads.length) {
      if (stepBeads(dt)) animating = true;
      beads.forEach((b, i) => { beadData[i * 3] = b.u; beadData[i * 3 + 1] = b.v; beadData[i * 3 + 2] = b.seed; });
      gl!.useProgram(bprog);
      gl!.uniformMatrix4fv(bu.viewProj, false, vp);
      gl!.uniform1f(bu.lift, lift);
      gl!.uniform1f(bu.size, 26 * dpr);
      gl!.uniform1f(bu.glint, glint);
      gl!.bindVertexArray(beadVao);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, beadBuf);
      gl!.bufferSubData(gl!.ARRAY_BUFFER, 0, beadData.subarray(0, beads.length * 3));
      gl!.depthMask(true);
      gl!.drawArrays(gl!.POINTS, 0, beads.length);
    }
    gl!.depthMask(true);
    gl!.disable(gl!.BLEND);
    gl!.bindVertexArray(vao);
    gl!.useProgram(prog);

    // ---- Overlays
    const labelAlpha = smooth(0.4, 0.52, p) * (climbAlpha > 0.5 ? 0.5 : 1);
    for (const l of labels) {
      const [x, y, z] = world(l.uv[0], l.uv[1], lift);
      place(l.el, project(vp, x, y + 0.004, z), labelAlpha);
    }
    const flagAlpha = Math.max(climbAlpha, 0);
    flags.forEach((f, i) => {
      const [x, y, z] = world(f.uv[0], f.uv[1], lift);
      place(f.el, project(vp, x, y + 0.004, z), flagAlpha * (i === activeWp ? 1 : 0.55));
      f.el.toggleAttribute('data-active', i === activeWp);
    });
    pinEls.forEach(pn => {
      const [x, y, z] = world(pn.uv[0], pn.uv[1], lift);
      place(pn.el, project(vp, x, y + 0.004, z), ridgeAlpha);
    });
    if (climbAt >= 0) {
      const c = routeAt(climbAt);
      const [x, y, z] = world(c[0], c[1], lift);
      place(climber, project(vp, x, y + 0.006, z), climbAlpha);
    } else climber.style.opacity = '0';

    // Leader line from the active career card to its flag on the slope
    if (activeWp >= 0 && flagAlpha > 0.4) {
      const card = flags[activeWp].anchor.querySelector<HTMLElement>('[data-card]') ?? flags[activeWp].anchor;
      const r = card.getBoundingClientRect();
      const [x, y, z] = world(flags[activeWp].uv[0], flags[activeWp].uv[1], lift);
      const q = project(vp, x, y + 0.004, z);
      const fromX = q.x > r.right ? r.right : q.x < r.left ? r.left : (r.left + r.right) / 2;
      const fromY = Math.min(r.bottom - 12, Math.max(r.top + 12, q.y));
      leader.setAttribute('x1', fromX.toFixed(1)); leader.setAttribute('y1', fromY.toFixed(1));
      leader.setAttribute('x2', q.x.toFixed(1)); leader.setAttribute('y2', q.y.toFixed(1));
      leader.style.opacity = String(r.bottom > 0 && r.top < h ? flagAlpha : 0);
    } else leader.style.opacity = '0';

    stopLinks.forEach((a, i) => a.toggleAttribute('data-here', i === activeStop));
    index?.parentElement?.toggleAttribute('data-show', p >= 0.98);

    const stage = p < 0.06 ? 0 : p < 0.22 ? 1 : p < 0.34 ? 2 : p < 0.64 ? 3 : 4;
    stages.forEach(s => s.toggleAttribute('data-active', Number(s.dataset.stage) === stage));
    root.style.setProperty('--map-p', p.toFixed(3));

    if (!root.classList.contains('ready')) root.classList.add('ready');
    if (animating) request();
  }
  let introStart = 0;

  // ---- Wiring -----------------------------------------------------------
  addEventListener('resize', resize);
  addEventListener('scroll', () => { state.p = progress(); request(); }, { passive: true });
  addEventListener('pointermove', e => {
    state.pointer = [e.clientX / innerWidth, e.clientY / innerHeight];
    // the sun follows the pointer a little: raking light across the relief
    state.sunOff = (state.pointer[0] - 0.5) * 0.9;
    request();
  }, { passive: true });
  // Tap the map: a handful of gold beads drop where you tapped and roll downhill
  canvas.addEventListener('click', e => {
    if (!vpLast || state.p < 0.4) return;
    let best = { d: 1e9, u: 0, v: 0 };
    const search = (u0: number, v0: number, span: number, n: number) => {
      for (let j = 0; j <= n; j++)
        for (let i = 0; i <= n; i++) {
          const uu = u0 - span / 2 + (span * i) / n, vv = v0 - span / 2 + (span * j) / n;
          if (uu < 0 || uu > 1 || vv < 0 || vv > 1) continue;
          const [x, y, z] = world(uu, vv, state.p >= 1 ? 1 : smooth(0.34, 0.78, state.p));
          const q = project(vpLast!, x, y, z);
          const d = Math.hypot(q.x - e.clientX, q.y - e.clientY);
          if (q.ok && d < best.d) best = { d, u: uu, v: vv };
        }
    };
    search(0.5, 0.5, 1, 48);
    search(best.u, best.v, 0.06, 16);
    if (best.d > 40) return;
    for (let k = 0; k < 14; k++) {
      if (beads.length >= MAX_BEADS) beads.shift();
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.004;
      beads.push({ u: best.u + Math.cos(a) * r, v: best.v + Math.sin(a) * r, vu: Math.cos(a) * 2e-4, vv: Math.sin(a) * 2e-4, seed: Math.random(), age: 0, rest: false });
    }
    request();
  });
  new MutationObserver(() => {
    state.darkTarget = document.documentElement.classList.contains('dark') || state.headlamp ? 1 : 0;
    request();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  addEventListener('trailmode', () => { state.headlamp = 1; state.darkTarget = 1; request(); });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); document.documentElement.classList.add('no-journey'); root.classList.add('no-webgl'); });
  if (reduced) document.documentElement.classList.add('journey-still');

  state.p = progress();
  resize();
}
