/**
 * The stove in the reading hut: a small raymarched 3D scene in raw WebGL2.
 * A cast-iron hut stove with a glass door and a live fire, a copper kettle on the top plate,
 * a stack of logs, set in a corner of pine boards with a slate shield and a window onto a
 * moonlit ridge. Lit by the fire (direct, and bounced off the floor) and the moon. The edges fade
 * so the hut's own boards show through. Runs only while on screen, at about 30 fps; reduced motion → one frame.
 */
const vert = `#version 300 es
in vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const frag = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uLook; uniform float uFlick; uniform float uLite;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }

float sdRBox(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float sdCylY(vec3 p, float r, float h) { vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h); return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)); }
float sdCylX(vec3 p, float r, float h) { return sdCylY(p.yxz, r, h); }
float sdEll(vec3 p, vec3 r) { float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
float sdCap(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
vec2 opU(vec2 a, vec2 b) { return a.x < b.x ? a : b; }

// materials: 1 iron, 2 fire window, 3 floor, 4 logs, 5 copper kettle, 6 brass,
// 7 back wall (pine boards, with the window), 8 left wall, 9 slate heat shield, 10 window frame
const vec3 WIN = vec3(0.0, 0.74, 0.36);
const float BACK = -0.62, LEFTW = -1.42;
const vec3 WC = vec3(1.02, 1.86, -0.62); const vec2 WH = vec2(0.27, 0.35);   // the hut window
const vec3 MOON = vec3(-0.38, -0.62, 0.69);                                // moonlight, travelling in
vec2 map(vec3 p) {
  vec2 r = vec2(p.y, 3.0);
  float body = sdRBox(p - vec3(0.0, 0.76, 0.0), vec3(0.42, 0.5, 0.36), 0.05);
  body = max(body, -sdRBox(p - WIN, vec3(0.27, 0.21, 0.05), 0.02));
  float frame = sdRBox(p - WIN - vec3(0, 0, 0.012), vec3(0.32, 0.26, 0.022), 0.02);
  frame = max(frame, -sdRBox(p - WIN, vec3(0.265, 0.205, 0.08), 0.015));
  float top = sdRBox(p - vec3(0.0, 1.29, 0.0), vec3(0.48, 0.032, 0.41), 0.02);
  float ribs = sdRBox(vec3(abs(p.x) - 0.42, p.y - 0.76, p.z), vec3(0.012, 0.44, 0.3), 0.008);
  vec3 q = p; q.xz = abs(q.xz) - vec2(0.33, 0.27);
  float legs = sdRBox(q - vec3(0.0, 0.13, 0.0), vec3(0.045, 0.13, 0.045), 0.015);
  float pipe = sdCylY(p - vec3(0.0, 2.2, -0.14), 0.085, 0.9);
  float collar = min(sdCylY(p - vec3(0.0, 1.37, -0.14), 0.115, 0.05), sdCylY(p - vec3(0.0, 1.95, -0.14), 0.1, 0.02));
  float iron = min(min(min(body, frame), min(top, legs)), min(min(pipe, collar), ribs));
  r = opU(r, vec2(iron, 1.0));
  r = opU(r, vec2(sdRBox(p - WIN + vec3(0, 0, 0.025), vec3(0.27, 0.21, 0.004), 0.0), 2.0));
  float handle = sdCap(p, vec3(0.3, 0.66, 0.42), vec3(0.3, 0.83, 0.42), 0.016);
  r = opU(r, vec2(handle, 6.0));
  // the kettle
  vec3 k = p - vec3(0.2, 1.42, 0.05);
  float ket = max(sdEll(k, vec3(0.16, 0.12, 0.16)), -(k.y + 0.09));
  ket = min(ket, sdCap(k, vec3(0.12, 0.0, 0.0), vec3(0.27, 0.09, 0.0), 0.022));
  ket = min(ket, length(k - vec3(0.0, 0.125, 0.0)) - 0.03);
  r = opU(r, vec2(ket, 5.0));
  vec2 t = vec2(length(k.xy - vec2(0.0, 0.05)) - 0.15, k.z);
  float bail = max(length(t) - 0.011, -(k.y - 0.09));
  r = opU(r, vec2(bail, 6.0));
  // the logs, stacked to the left
  float logs = sdCylX(p - vec3(-0.95, 0.09, 0.14), 0.09, 0.3);
  logs = min(logs, sdCylX(p - vec3(-0.92, 0.09, -0.07), 0.085, 0.28));
  logs = min(logs, sdCylX(p - vec3(-0.96, 0.25, 0.04), 0.085, 0.29));
  r = opU(r, vec2(logs, 4.0));
  // the corner of the room
  r = opU(r, vec2(p.z - BACK, 7.0));
  r = opU(r, vec2(p.x - LEFTW, 8.0));
  r = opU(r, vec2(sdRBox(p - vec3(0.0, 0.95, BACK), vec3(0.66, 0.95, 0.018), 0.006), 9.0));
  vec3 w = p - WC;
  float fr = max(sdRBox(w, vec3(WH + 0.05, 0.035), 0.008), -sdRBox(w, vec3(WH, 0.2), 0.0));
  fr = min(fr, sdRBox(w, vec3(0.016, WH.y, 0.02), 0.004));
  fr = min(fr, sdRBox(w - vec3(0.0, 0.06, 0.0), vec3(WH.x, 0.016, 0.02), 0.004));
  fr = min(fr, sdRBox(w - vec3(0.0, -WH.y - 0.07, 0.05), vec3(WH.x + 0.09, 0.018, 0.08), 0.006));  // sill
  r = opU(r, vec2(fr, 10.0));
  return r;
}

vec3 normalAt(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.0008;
  return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x + e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x);
}
float soft(vec3 ro, vec3 rd, float maxt) {
  float res = 1.0, t = 0.03;
  for (int i = 0; i < 28; i++) { float h = map(ro + rd * t).x; res = min(res, 10.0 * h / t); t += clamp(h, 0.02, 0.2); if (res < 0.01 || t > maxt) break; }
  return clamp(res, 0.0, 1.0);
}
float ao(vec3 p, vec3 n) { float o = 0.0, s = 1.0; for (int i = 1; i <= 4; i++) { float h = 0.05 * float(i); o += (h - map(p + n * h).x) * s; s *= 0.6; } return clamp(1.0 - 2.2 * o, 0.0, 1.0); }

vec3 fire(vec2 uv, float t) {
  // uv.x in [-1,1], uv.y 0 (bottom) .. 1 (top). Blackbody ramp, tongues that lick upwards.
  float n = fbm(vec2(uv.x * 2.2, uv.y * 2.4 - t * 1.6));
  float n2 = fbm(vec2(uv.x * 5.0 + 3.0, uv.y * 4.0 - t * 2.6));
  float tongues = 0.5 + 0.5 * sin(uv.x * 7.0 + n * 6.0 + t * 1.3);
  float shape = 1.1 - uv.y * (1.55 - 0.45 * tongues) + (n - 0.5) * 1.3 + (n2 - 0.5) * 0.6 - uv.x * uv.x * 0.9;
  float f = smoothstep(0.0, 0.35, shape);
  float heat = clamp(shape, 0.0, 1.6);
  vec3 c = vec3(1.0, 0.18, 0.02) * smoothstep(0.0, 0.4, heat)
         + vec3(0.0, 0.38, 0.06) * smoothstep(0.25, 0.8, heat)
         + vec3(0.0, 0.3, 0.35) * smoothstep(0.7, 1.4, heat);
  c *= f * 1.9;
  // two logs crossed in the firebox, charred with glowing cracks; embers in the bed
  float l1 = abs(uv.y - (0.16 + 0.12 * uv.x)) ;
  float l2 = abs(uv.y - (0.2 - 0.14 * uv.x));
  float logM = max(smoothstep(0.07, 0.05, l1) * step(abs(uv.x), 0.9), smoothstep(0.065, 0.045, l2) * step(abs(uv.x + 0.05), 0.75));
  float cracks = smoothstep(0.55, 0.8, noise(vec2(uv.x * 26.0, uv.y * 8.0 + t * 0.2)));
  vec3 logC = vec3(0.03, 0.015, 0.01) + vec3(1.0, 0.32, 0.05) * cracks * (0.6 + 0.4 * sin(t * 2.0 + uv.x * 9.0));
  float logRim = max(smoothstep(0.1, 0.06, l1) * step(abs(uv.x), 0.9), smoothstep(0.09, 0.055, l2) * step(abs(uv.x + 0.05), 0.75)) - logM;
  c = mix(c, logC, logM * 0.92);
  c += vec3(1.0, 0.45, 0.1) * max(logRim, 0.0) * 0.7;
  float bed = smoothstep(0.1, 0.0, uv.y);
  float emb = noise(vec2(uv.x * 14.0, t * 0.7)) * noise(vec2(uv.x * 31.0 + 7.0, t * 1.3));
  c += vec3(1.0, 0.26, 0.03) * bed * (0.5 + 1.2 * emb);
  // sparks rising
  vec2 sg = vec2(uv.x * 9.0, uv.y * 5.0 - t * 1.4);
  vec2 si = floor(sg); float sr = hash(si);
  c += vec3(1.0, 0.6, 0.2) * step(0.93, sr) * smoothstep(0.18, 0.0, length(fract(sg) - 0.5)) * (1.0 - uv.y);
  // soot on the glass edges, a soft sheen of the room on it
  float soot = smoothstep(0.6, 1.05, length(vec2(uv.x * 0.95, (uv.y - 0.5) * 1.7)));
  c *= 1.0 - 0.8 * soot;
  c += vec3(0.05, 0.045, 0.04) * smoothstep(0.35, 0.0, abs(uv.x * 0.5 + uv.y - 1.05)) * 0.6;
  return c;
}

vec3 sky(vec3 rd, float t) {
  float ang = atan(rd.x, -rd.z), el = rd.y;
  vec3 c = mix(vec3(0.05, 0.07, 0.13), vec3(0.012, 0.018, 0.04), smoothstep(-0.05, 0.5, el));
  vec2 sg = vec2(ang, el) * 160.0; vec2 si = floor(sg);
  float st = step(0.985, hash(si)) * smoothstep(0.35, 0.0, length(fract(sg) - 0.5));
  c += vec3(0.9, 0.92, 1.0) * st * (0.6 + 0.4 * sin(t * 2.0 + hash(si + 3.0) * 30.0));
  c += vec3(0.25, 0.3, 0.42) * 0.25 * exp(-12.0 * length(vec2(ang + 0.55, el - 0.32)));   // moon glow, off to the left
  float ridge = -0.05 + 0.24 * fbm(vec2(ang * 2.2 + 4.0, 0.5)) + 0.12 * smoothstep(0.35, 0.0, abs(ang - 0.18));
  float far = -0.04 + 0.12 * fbm(vec2(ang * 4.0 + 9.0, 2.0));
  if (el < ridge) {
    float snow = smoothstep(0.4, 0.75, fbm(vec2(ang * 6.0, el * 9.0))) * smoothstep(ridge - 0.2, ridge - 0.02, el);
    c = mix(vec3(0.02, 0.025, 0.04), vec3(0.42, 0.48, 0.6), snow * 0.75);
  }
  if (el < far) c = vec3(0.012, 0.014, 0.02);
  return c;
}
vec3 pine(vec2 q, float n0) {
  // vertical boards, each a slightly different tone, with grain, the odd knot and a groove
  float b = floor(q.x / 0.15), h = hash(vec2(b, 7.0)), fx = fract(q.x / 0.15);
  vec3 c = mix(vec3(0.36, 0.21, 0.1), vec3(0.5, 0.31, 0.15), h);
  float g = fbm(vec2(q.x * 40.0 + h * 9.0, q.y * 1.6));
  c *= 0.82 + 0.3 * smoothstep(0.3, 0.7, 0.5 + 0.5 * sin(q.x * 260.0 + g * 9.0 + h * 6.0)) * g;
  vec2 kc = vec2((b + 0.3 + 0.4 * hash(vec2(b, 2.0))) * 0.15, fract(h * 13.0) * 2.6);
  float kd = length((q - kc) * vec2(1.0, 0.55));
  c *= 1.0 - 0.55 * smoothstep(0.03, 0.0, kd) * step(0.62, hash(vec2(b, 5.0)));
  c *= 0.35 + 0.65 * smoothstep(0.0, 0.05, fx) * smoothstep(1.0, 0.97, fx);
  return c;
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 uv = (2.0 * fc - uRes) / uRes.y;
  float a = 0.55 + uLook.x * 0.4, e = 0.3 + uLook.y * 0.1;
  float wide = clamp(uRes.x / uRes.y, 0.6, 2.4);
  float wk = smoothstep(0.7, 1.5, wide);
  vec3 ta = vec3(mix(0.22, -0.05, wk), mix(1.15, 0.95, wk), 0.0);
  float dist = mix(4.7, 3.4, wk);
  vec3 ro = ta + vec3(sin(a) * cos(e), sin(e), cos(a) * cos(e)) * dist;
  vec3 ww = normalize(ta - ro), uu = normalize(cross(ww, vec3(0, 1, 0))), vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 2.0 * ww);

  float t = 0.0; vec2 h = vec2(0.0); bool hit = false;
  for (int i = 0; i < 110; i++) {
    h = map(ro + rd * t);
    if (h.x < 0.0006 * t) { hit = true; break; }
    t += h.x * 0.9;
    if (t > 16.0) break;
  }
  if (!hit) { outColor = vec4(0.0); return; }
  vec2 sc = fc / uRes; float edge = min(min(sc.x, 1.0 - sc.x) * uRes.x / uRes.y, min(sc.y, 1.0 - sc.y));

  vec3 p = ro + rd * t, n = normalAt(p);
  float flick = uFlick;
  vec3 Lp = WIN + vec3(0.0, -0.02, 0.32);               // light: just in front of the glass
  vec3 Lc = vec3(1.0, 0.5, 0.16) * (2.6 * flick);
  vec3 toL = Lp - p; float dL = length(toL); vec3 l = toL / dL;
  float cone = smoothstep(-0.2, 0.6, dot(-l, vec3(0, 0, 1)));      // the fire shines out of the door
  float att = cone / (1.0 + 2.2 * dL * dL);
  vec3 moon = normalize(vec3(-0.6, 0.9, 0.35));
  vec3 amb = vec3(0.05, 0.05, 0.065) * (0.6 + 0.4 * n.y) * uLite;
  float occ = ao(p, n);
  vec3 col; float alpha = 1.0;

  if (h.y == 2.0) {
    vec2 fu = vec2((p.x - WIN.x) / 0.27, (p.y - (WIN.y - 0.21)) / 0.42);
    col = fire(fu, uTime) * (0.85 + 0.3 * flick);
  } else {
    vec3 alb; float spec = 0.0, rough = 0.5; bool glass = false;
    if (h.y == 1.0) { alb = vec3(0.045, 0.043, 0.042); spec = 0.35; rough = 0.35; alb *= 0.8 + 0.4 * noise(p.xy * 40.0); }
    else if (h.y == 3.0) {
      // floor boards running towards the stove
      float b = floor(p.x * 4.5);
      alb = mix(vec3(0.16, 0.1, 0.06), vec3(0.22, 0.14, 0.08), hash(vec2(b, 3.0)));
      alb *= 0.8 + 0.25 * noise(vec2(p.x * 30.0, p.z * 3.0));
      alb *= smoothstep(0.0, 0.03, abs(fract(p.x * 4.5) - 0.5) * 2.0 - 0.95) * 0.6 + 0.4 + 0.6 * step(0.04, fract(p.x * 4.5));
      float joint = fract(p.z * 0.7 + hash(vec2(b, 9.0)));
      alb *= 0.85 + 0.3 * fbm(vec2(p.x * 70.0, p.z * 2.0)) * 0.8;
      alb *= 0.4 + 0.6 * smoothstep(0.0, 0.01, joint);
      spec = 0.08; rough = 0.6;
    }
    else if (h.y == 4.0) {
      vec3 c = abs(n.x) > 0.8 ? vec3(0.55, 0.38, 0.22) : vec3(0.22, 0.14, 0.08);
      float rings = abs(n.x) > 0.8 ? 0.85 + 0.15 * sin(length(p.yz - vec2(0.12, 0.0)) * 120.0) : 0.7 + 0.5 * noise(vec2(p.x * 40.0, atan(p.y, p.z) * 8.0));
      alb = c * rings;
    }
    else if (h.y == 5.0) { alb = vec3(0.6, 0.3, 0.16); spec = 0.9; rough = 0.25; }
    else if (h.y == 6.0) { alb = vec3(0.55, 0.42, 0.2); spec = 0.8; rough = 0.3; }
    else if (h.y == 7.0) {
      vec2 w = (p.xy - WC.xy) / WH;
      if (max(abs(w.x), abs(w.y)) < 1.0) { glass = true; alb = vec3(0.0); }
      else { alb = pine(p.xy, 0.0); spec = 0.06; rough = 0.7; }
    }
    else if (h.y == 8.0) { alb = pine(vec2(p.z + 3.0, p.y), 0.0) * 0.9; spec = 0.06; rough = 0.7; }
    else if (h.y == 9.0) {
      // slate tiles, rows offset, dark joints
      vec2 q = vec2(p.x, p.y) / vec2(0.22, 0.15); q.x += 0.5 * mod(floor(q.y), 2.0);
      vec2 cell = floor(q), f = fract(q);
      float j = smoothstep(0.0, 0.05, min(min(f.x, 1.0 - f.x) * 0.22 / 0.15, min(f.y, 1.0 - f.y)));
      alb = vec3(0.09, 0.095, 0.1) * (0.75 + 0.5 * hash(cell)) * (0.85 + 0.3 * noise(p.xy * 50.0));
      alb *= 0.3 + 0.7 * j; spec = 0.25; rough = 0.45;
    }
    else { alb = vec3(0.3, 0.17, 0.08) * (0.8 + 0.3 * fbm(p.xy * vec2(8.0, 60.0))); spec = 0.15; rough = 0.5; }

    float dif = max(dot(n, l), 0.0);
    float sh = (h.y == 3.0 || h.y == 4.0) ? soft(p + n * 0.01, l, dL) : 1.0;
    // firelight bounced off the floor in front of the door: lights the walls, throws the stove's shadow
    vec3 Bp = vec3(0.1, 0.25, 1.15); vec3 tb = Bp - p; float db = length(tb); vec3 bl = tb / db;
    float bdif = max(dot(n, bl), 0.0);
    float bsh = (h.y >= 7.0 && bdif > 0.0) ? soft(p + n * 0.01, bl, db) : 1.0;
    vec3 bounce = vec3(1.0, 0.45, 0.16) * flick * 0.9 * bdif * bsh / (1.0 + 0.9 * db * db);
    // moonlight through the window onto the floor and logs
    float ms = (p.z - BACK) / MOON.z; vec2 mq = (p.xy - MOON.xy * ms - WC.xy) / WH;
    float mwin = step(max(abs(mq.x), abs(mq.y)), 0.97) * step(0.07, abs(mq.x)) * step(0.06, abs(mq.y - 0.17)) * step(0.05, ms);
    vec3 moonL = vec3(0.32, 0.4, 0.6) * 0.55 * uLite * mwin * max(dot(n, -MOON), 0.0);
    vec3 hv = normalize(l - rd);
    float sp = pow(max(dot(n, hv), 0.0), mix(80.0, 8.0, rough)) * spec;
    col = alb * (Lc * dif * att * sh + amb + bounce + moonL) * occ;
    col += Lc * sp * att * sh;
    // cool rim from the window of the hut, so the iron reads as a shape
    float rimL = pow(1.0 - max(dot(n, -rd), 0.0), 3.0) * max(dot(n, moon), 0.0);
    col += vec3(0.12, 0.13, 0.16) * rimL * (spec + 0.2) * uLite;
    // fire light filling the room
    col += alb * vec3(0.9, 0.35, 0.1) * 0.06 * flick * occ;
    if (glass) {
      col = sky(rd, uTime) * uLite;
      vec2 w = (p.xy - WC.xy) / WH;
      col += vec3(0.55, 0.6, 0.7) * 0.05 * smoothstep(0.6, 1.0, max(abs(w.x), abs(w.y))) * fbm(p.xy * 40.0);  // frost
      col += vec3(1.0, 0.45, 0.15) * 0.05 * flick * smoothstep(0.8, -0.6, w.x + w.y * 0.5);               // the fire, mirrored
    }
  }
  col = 1.0 - exp(-col * 1.35);
  col = pow(col, vec3(1.0 / 2.2));
  alpha *= smoothstep(0.0, 0.16, edge);     // melt into the hut's own boards at the edges
  outColor = vec4(col * alpha, alpha);
}`;

export function initStove(canvas: HTMLCanvasElement, glowHost?: HTMLElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return false;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  try {
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vert));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
  } catch (e) { console.warn('[stove]', e); return false; }
  gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = (n: string) => gl.getUniformLocation(prog, n);
  const u = { res: U('uRes'), time: U('uTime'), look: U('uLook'), flick: U('uFlick'), lite: U('uLite') };

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const phone = matchMedia('(max-width: 767px)').matches;
  let look = [0, 0], lookT = [0, 0], visible = false, raf = 0, last = 0, t0 = performance.now();
  let quality = 1, slow = 0; // drops the pixel density on a GPU that can't keep up

  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, phone ? 1.25 : 1.5) * quality;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (reduced || !visible) draw(performance.now());
  };
  function draw(now: number) {
    const t = reduced ? 3.0 : (now - t0) / 1000;
    if (phone && !reduced) lookT = [Math.sin(t * 0.17) * 0.35, Math.sin(t * 0.11) * 0.3];
    look = [look[0] + (lookT[0] - look[0]) * 0.08, look[1] + (lookT[1] - look[1]) * 0.08];
    const flick = reduced ? 1 : 0.82 + 0.12 * Math.sin(t * 7.1) * Math.sin(t * 2.3 + 1) + 0.08 * Math.sin(t * 13.7);
    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform1f(u.time, t);
    gl.uniform2f(u.look, look[0], look[1]);
    gl.uniform1f(u.flick, flick);
    gl.uniform1f(u.lite, document.documentElement.classList.contains('dark') ? 0.8 : 1.0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    glowHost?.style.setProperty('--fire', flick.toFixed(3));
  }
  const loop = (now: number) => {
    if (!visible) { raf = 0; return; }
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return; // ~30 fps is plenty for a fire
    if (last && quality > 0.5) {
      slow = now - last > 60 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 20) { quality -= 0.25; slow = 0; resize(); }
    }
    last = now; draw(now);
  };
  const start = () => { if (!raf && !reduced) raf = requestAnimationFrame(loop); };

  new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden; if (visible) start(); }, { rootMargin: '100px' }).observe(canvas);
  document.addEventListener('visibilitychange', () => { visible = !document.hidden && canvas.getBoundingClientRect().bottom > 0 && canvas.getBoundingClientRect().top < innerHeight; if (visible) start(); });
  new ResizeObserver(resize).observe(canvas);
  if (!phone) (glowHost ?? canvas).addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    lookT = [((e.clientX - r.left) / r.width - 0.5) * 1.2, -((e.clientY - r.top) / r.height - 0.5) * 0.8];
    if (reduced) draw(performance.now());
  }, { passive: true });
  resize();
  return true;
}
