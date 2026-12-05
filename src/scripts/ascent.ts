// The Ascent: the career as a mountain panorama you climb by scrolling.
// Canvas 2D with a real perspective projection: ranges sit at different
// depths, so they slide at different speeds and fade into the haze, and the
// far Alps sink as you gain height. Renders only on change.

interface Waypoint { e: number; edu: boolean; year: number }

const SP = 10;          // world units between two waypoints
const VX = 2.4;         // vertical exaggeration

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const noise = (x: number, s: number) =>
  Math.sin(x * 0.9 + s) * 0.5 + Math.sin(x * 2.3 + s * 1.7) * 0.25 + Math.sin(x * 5.1 + s * 2.9) * 0.12;
const ridged = (x: number, s: number) => {
  let v = 0, a = 1, f = 1;
  for (let k = 0; k < 4; k++) { v += a * (1 - Math.abs(Math.sin(x * f + s * (k + 1)))) ** 2; a *= 0.5; f *= 2.1; }
  return v / 1.875;
};

type Theme = {
  skyTop: string; skyBottom: string; layers: string[]; ridgeFill: string; ridgeEdge: string;
  hachure: string; route: string; future: string; fore: string; sun: string; edu: string; work: string; snow: string;
};
const LIGHT: Theme = {
  skyTop: '#E9E1D1', skyBottom: '#F3EEE4',
  layers: ['#CBD3D3', '#BCC5C2', '#AEB2A6', '#A09A89'],
  ridgeFill: '#F3EEE4', ridgeEdge: '#2B2620', hachure: 'rgba(160,103,63,0.38)',
  route: '#C8342B', future: 'rgba(43,38,32,0.45)', fore: '#4A3F33', sun: 'rgba(242,194,48,0.55)',
  edu: '#2F6B4F', work: '#2B2620', snow: 'rgba(255,255,255,0.75)',
};
const DARK: Theme = {
  skyTop: '#0B0B0A', skyBottom: '#16140F',
  layers: ['#1D2326', '#232827', '#2A2A25', '#312D27'],
  ridgeFill: '#14130F', ridgeEdge: 'rgba(233,227,214,0.85)', hachure: 'rgba(232,118,75,0.24)',
  route: '#F0703E', future: 'rgba(233,227,214,0.4)', fore: '#080807', sun: 'rgba(233,227,214,0.5)',
  edu: '#5FB98A', work: '#E9E3D6', snow: 'rgba(233,227,214,0.35)',
};

// far → near: depth, base height, amplitude, frequency, seed, alpine
const RANGES = [
  { z: 9, base: 13.5, amp: 7, f: 0.11, s: 1.3, alpine: true },
  { z: 5.5, base: 9.5, amp: 4.2, f: 0.16, s: 4.1, alpine: true },
  { z: 3, base: 6, amp: 2.4, f: 0.22, s: 7.7, alpine: false },
  { z: 1.8, base: 3.2, amp: 1.5, f: 0.3, s: 2.2, alpine: false },
];

export function initAscent(root: HTMLElement) {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas')!;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const wps: Waypoint[] = JSON.parse(root.dataset.wps!);
  const n = wps.length;
  const END = (n - 1) * SP;
  const stage = root.querySelector<HTMLElement>('[data-stage]')!;
  const cards = [...root.querySelectorAll<HTMLElement>('[data-card]')];
  const flags = [...root.querySelectorAll<HTMLElement>('[data-flag]')];
  const ticks = [...root.querySelectorAll<HTMLElement>('[data-tick]')];
  const altEl = root.querySelector<HTMLElement>('[data-alt]')!;
  const yearEl = root.querySelector<HTMLElement>('[data-year]')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // The route ridge: passes exactly through each waypoint's altitude
  const h = (x: number) => {
    if (x <= 0) return wps[0].e / 100 + x * 0.06 + (noise(x, 0.4) - noise(0, 0.4)) * 0.35 * Math.min(1, -x / 4);
    if (x >= END) return wps[n - 1].e / 100 + (x - END) * 0.16 + (noise(x, 0.4) - noise(END, 0.4)) * 0.35 * Math.min(1, (x - END) / 4);
    const t = x / SP, i = Math.floor(t), f = t - i;
    const base = mix(wps[i].e, wps[i + 1].e, f * f * (3 - 2 * f)) / 100;
    return base + noise(x, 0.4) * 0.6 * Math.sin(Math.PI * f) - 0.25 * Math.sin(Math.PI * f) ** 2;
  };
  const rangeH = (r: typeof RANGES[number], x: number) =>
    r.base + r.amp * (r.alpine ? ridged(x * r.f, r.s) : 0.5 + 0.5 * noise(x * r.f * 3, r.s));

  let W = 0, H = 0, dpr = 1, p = reduced ? 1 : 0, queued = false;
  let theme = document.documentElement.classList.contains('dark') ? DARK : LIGHT;
  let hatch: CanvasPattern | null = null;
  const stars = Array.from({ length: 90 }, (_, i) => [((i * 7919) % 1000) / 1000, ((i * 104729) % 997) / 997 * 0.55, ((i * 31) % 7) / 7]);

  function makeHatch() {
    const c = document.createElement('canvas');
    c.width = c.height = 9 * dpr;
    const g = c.getContext('2d')!;
    g.strokeStyle = theme.hachure;
    g.lineWidth = 1 * dpr;
    g.beginPath(); g.moveTo(0, c.height); g.lineTo(c.width, 0); g.stroke();
    hatch = ctx!.createPattern(c, 'repeat');
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = stage.clientWidth; H = stage.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    makeHatch();
    request();
  }

  function progress() {
    if (reduced) return 1;
    const r = root.getBoundingClientRect();
    const span = r.height - innerHeight;
    return span > 0 ? clamp(-r.top / span) : 1;
  }

  function request() { if (!queued) { queued = true; requestAnimationFrame(draw); } }

  function draw() {
    queued = false;
    const c = ctx!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const wide = W >= 768;

    // Climber: walks between waypoints, lingers at each one so the card can be read
    const s = clamp(p * 1.06 - 0.02) * (n - 1);
    const seg = Math.min(n - 2, Math.floor(s));
    const along = seg + smooth(0.3, 0.85, s - seg);
    const cx = along * SP, cy = h(cx);
    const reached = Math.min(n - 1, Math.floor(s + 0.18));

    // Camera: the climber sits right of centre on wide screens, clear of the cards
    const F = (wide ? 0.042 : 0.075) * W;
    const Fy = Math.min(F * VX, H * 0.2);
    const horizon = H * 0.36;
    const camX = cx - (wide ? 3.6 : 0);
    const camY = cy + 1.2;
    const sxw = (x: number, z: number) => W / 2 + ((x - camX) * F) / z;
    const syw = (y: number, z: number) => horizon - ((y - camY) * Fy) / z;
    const xspan = (z: number) => [camX - (W / 2 / F) * z - 1, camX + (W / 2 / F) * z + 1];

    // Sky, sun (or moon) rising as you climb, stars at night
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, theme.skyTop); sky.addColorStop(0.7, theme.skyBottom);
    c.fillStyle = sky; c.fillRect(0, 0, W, H);
    if (theme === DARK) {
      for (const [x, y, b] of stars) { c.fillStyle = `rgba(233,227,214,${0.15 + b * 0.5})`; c.fillRect(x * W, y * H, 1.2, 1.2); }
    }
    const sunX = W * (wide ? 0.6 : 0.3), sunY = mix(H * 0.42, H * 0.14, p);
    const glow = c.createRadialGradient(sunX, sunY, 0, sunX, sunY, H * 0.35);
    glow.addColorStop(0, theme.sun); glow.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = glow; c.fillRect(0, 0, W, H);
    c.fillStyle = theme.sun; c.beginPath(); c.arc(sunX, sunY, Math.max(14, H * 0.035), 0, Math.PI * 2); c.fill();

    // Distant ranges, far to near, each fading into the haze below it
    RANGES.forEach((r, k) => {
      const [x0, x1] = xspan(r.z);
      const step = (3 / F) * r.z;
      c.beginPath();
      c.moveTo(sxw(x0, r.z), H);
      for (let x = x0; x <= x1; x += step) c.lineTo(sxw(x, r.z), syw(rangeH(r, x), r.z));
      c.lineTo(sxw(x1, r.z), H);
      c.closePath();
      const top = syw(r.base + r.amp, r.z);
      const g = c.createLinearGradient(0, top, 0, Math.max(top + 1, syw(r.base, r.z) + 60));
      g.addColorStop(0, theme.layers[k]); g.addColorStop(1, theme.skyBottom);
      c.fillStyle = g; c.fill();
      if (r.alpine) {
        c.save(); c.clip();
        c.strokeStyle = theme.snow; c.lineWidth = 1.2;
        c.beginPath();
        for (let x = x0; x <= x1; x += step) {
          const y = rangeH(r, x);
          if (y > r.base + r.amp * 0.62) { c.moveTo(sxw(x, r.z), syw(y, r.z)); c.lineTo(sxw(x, r.z), syw(y, r.z) + 2 + (y - r.base) * 1.4); }
        }
        c.stroke(); c.restore();
      }
    });

    // The route ridge: paper, hachured, inked edge
    const [rx0, rx1] = xspan(1);
    const rstep = 2 / F;
    c.beginPath();
    c.moveTo(sxw(rx0, 1), H);
    for (let x = rx0; x <= rx1; x += rstep) c.lineTo(sxw(x, 1), syw(h(x), 1));
    c.lineTo(sxw(rx1, 1), H);
    c.closePath();
    c.fillStyle = theme.ridgeFill; c.fill();
    if (hatch) {
      // anchor the hachures to the ground so they travel with it
      hatch.setTransform(new DOMMatrix().translate(sxw(0, 1) % 9, syw(0, 1) % 9).scale(1 / dpr));
      c.fillStyle = hatch; c.fill();
    }
    c.beginPath();
    for (let x = rx0; x <= rx1; x += rstep) c.lineTo(sxw(x, 1), syw(h(x), 1));
    c.strokeStyle = theme.ridgeEdge; c.lineWidth = 1.2; c.stroke();

    // The way ahead (dotted) and the way climbed (red, glowing)
    const line = (a: number, b: number) => {
      c.beginPath();
      for (let x = a; x <= b; x += rstep) c.lineTo(sxw(x, 1), syw(h(x), 1) - 1);
      c.lineTo(sxw(b, 1), syw(h(b), 1) - 1);
    };
    c.setLineDash([2, 5]); c.strokeStyle = theme.future; c.lineWidth = 1.5;
    line(Math.max(cx, rx0), Math.min(END + SP * 0.8, rx1)); c.stroke();
    c.setLineDash([]);
    if (cx > rx0) {
      c.save();
      c.shadowColor = theme.route; c.shadowBlur = 12;
      c.strokeStyle = theme.route; c.lineWidth = 3; c.lineJoin = 'round';
      line(Math.max(0, rx0), cx); c.stroke();
      c.restore();
    }

    // Waypoints: diamonds on the ridge, flags above them
    wps.forEach((w, i) => {
      const x = i * SP, X = sxw(x, 1), Y = syw(h(x), 1);
      const on = i <= reached;
      c.globalAlpha = on ? 1 : 0.4;
      c.strokeStyle = theme.ridgeEdge; c.lineWidth = 1;
      c.beginPath(); c.moveTo(X, Y); c.lineTo(X, Y - 38); c.stroke();
      c.fillStyle = on ? (w.edu ? theme.edu : theme.route) : theme.future;
      c.beginPath(); c.moveTo(X, Y - 38); c.lineTo(X + 14, Y - 33); c.lineTo(X, Y - 28); c.closePath(); c.fill();
      c.fillStyle = w.edu ? theme.edu : theme.work;
      c.save(); c.translate(X, Y); c.rotate(Math.PI / 4); c.fillRect(-5, -5, 10, 10);
      c.strokeStyle = theme.ridgeFill; c.lineWidth = 2; c.strokeRect(-5, -5, 10, 10); c.restore();
      c.globalAlpha = 1;
      const fl = flags[i];
      if (fl) {
        fl.style.transform = `translate3d(${(X + 18).toFixed(1)}px, ${(Y - 44).toFixed(1)}px, 0)`;
        fl.toggleAttribute('data-reached', on);
        fl.style.visibility = X > -200 && X < W + 50 ? 'visible' : 'hidden';
      }
    });

    // The climber
    const CX = sxw(cx, 1), CY = syw(cy, 1);
    const halo = c.createRadialGradient(CX, CY, 0, CX, CY, 26);
    halo.addColorStop(0, theme.route); halo.addColorStop(1, 'rgba(0,0,0,0)');
    c.globalAlpha = 0.45; c.fillStyle = halo; c.beginPath(); c.arc(CX, CY, 26, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1; c.fillStyle = theme.route; c.beginPath(); c.arc(CX, CY, 5.5, 0, Math.PI * 2); c.fill();
    c.strokeStyle = theme.ridgeFill; c.lineWidth = 2; c.stroke();

    // Foreground: a dark shoulder of hillside, the fastest layer
    const zf = 0.5;
    const [fx0, fx1] = xspan(zf);
    c.beginPath(); c.moveTo(0, H);
    for (let x = fx0; x <= fx1; x += (3 / F) * zf) c.lineTo(sxw(x, zf), syw(camY - 1.95 + noise(x * 0.5, 9.1) * 0.18 - Math.max(0, Math.sin(x * 0.21)) * 0.12, zf));
    c.lineTo(W, H); c.closePath();
    c.fillStyle = theme.fore; c.globalAlpha = theme === DARK ? 1 : 0.92; c.fill(); c.globalAlpha = 1;

    // HUD and cards
    const fr = along - seg;
    const alt = mix(wps[seg].e, wps[seg + 1].e, fr * fr * (3 - 2 * fr));
    altEl.textContent = `${Math.round(alt / 5) * 5} m`;
    yearEl.textContent = String(Math.round(mix(wps[seg].year, wps[seg + 1].year, along - seg)));
    cards.forEach((el, i) => {
      el.dataset.state = i === reached ? 'active' : i === reached - 1 ? 'prev' : i < reached ? 'past' : 'future';
    });
    ticks.forEach((el, i) => el.toggleAttribute('data-on', i <= reached));
    root.style.setProperty('--ascent-p', p.toFixed(3));
  }

  new ResizeObserver(resize).observe(stage);
  let visible = false;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { p = progress(); request(); } }).observe(root);
  addEventListener('scroll', () => {
    if (!visible) return;
    const q = progress();
    if (q !== p) { p = q; request(); }
  }, { passive: true });
  new MutationObserver(() => {
    const t = document.documentElement.classList.contains('dark') ? DARK : LIGHT;
    if (t !== theme) { theme = t; makeHatch(); request(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  root.classList.add('ready');
  p = progress();
  resize();
}
