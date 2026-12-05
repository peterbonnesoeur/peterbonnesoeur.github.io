// Shaders for the Map Room relief. The terrain is drawn the way a Swiss
// relief map is made: contours, then hachures and relief shading, then the
// lake, then the sheet is lifted into a plaster model and the trail is inked.

export const vert = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aUv;     // 0..1 across the sheet
layout(location = 1) in float aSide;  // 0 = surface, 1 = top of wall, 2 = wall base

uniform sampler2D uHeight;            // R16F, normalised 0..1
uniform mat4 uViewProj;
uniform float uLift;                  // 0 flat sheet, 1 full relief
uniform float uRelief;                // world units for full height range

out vec2 vUv;
out float vSide;
out float vY;

void main() {
  vUv = aUv;
  vSide = aSide;
  float h = texture(uHeight, aUv).r;
  float y = h * uRelief * uLift;
  float base = -0.018 - 0.03 * uLift;
  if (aSide > 1.5) y = base;
  vY = y;
  vec3 p = vec3(aUv.x * 2.0 - 1.0, y, aUv.y * 2.0 - 1.0);
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const frag = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUv;
in float vSide;
in float vY;

uniform sampler2D uHeight;   // normalised height
uniform sampler2D uLake;     // R8: signed shore distance, 128 + 8 * texels
uniform vec2 uTexel;         // 1 / resolution
uniform float uMinH;         // metres
uniform float uRangeH;       // metres
uniform float uMetresPerTexel;

uniform float uContours;     // stage reveals, 0..1
uniform float uShade;
uniform float uHachure;
uniform float uLakeFill;
uniform float uDark;         // 0 paper, 1 night
uniform float uHeadlamp;     // Konami trail mode
uniform vec2 uPointer;       // screen 0..1
uniform vec2 uResolution;
uniform float uSunAz;        // radians


out vec4 outColor;

float H(vec2 uv) { return texture(uHeight, uv).r * uRangeH + uMinH; }

// Anti-aliased iso-line every 'step' metres, width in px
float isoLine(float h, float step, float width) {
  float f = h / step;
  float d = abs(fract(f - 0.5) - 0.5) / max(fwidth(f), 1e-4);
  return 1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, d);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  // Palette: paper sheet, or the same sheet by headlamp
  vec3 paper   = mix(vec3(0.953, 0.933, 0.894), vec3(0.090, 0.085, 0.072), uDark);
  vec3 ink     = mix(vec3(0.122, 0.114, 0.102), vec3(0.910, 0.890, 0.850), uDark);
  vec3 contour = mix(vec3(0.62, 0.42, 0.29),    vec3(0.80, 0.58, 0.42),    uDark);
  vec3 lakeCol = mix(vec3(0.725, 0.812, 0.847), vec3(0.16, 0.24, 0.29),    uDark);
  vec3 lakeInk = mix(vec3(0.247, 0.435, 0.525), vec3(0.50, 0.69, 0.78),    uDark);
  vec3 trail   = mix(vec3(0.784, 0.204, 0.169), vec3(0.93, 0.40, 0.31),    uDark);

  // Walls of the plaster model
  if (vSide > 0.5) {
    float strata = isoLine(vY * 400.0, 4.0, 0.8);
    vec3 plaster = mix(vec3(0.89, 0.86, 0.80), vec3(0.16, 0.15, 0.13), uDark);
    vec3 c = mix(plaster, contour, strata * 0.35);
    outColor = vec4(c * (0.86 + 0.06 * uDark), 1.0);
    return;
  }

  float h = H(vUv);
  float hN = (h - uMinH) / uRangeH;
  float hx = H(vUv + vec2(uTexel.x, 0.0)) - H(vUv - vec2(uTexel.x, 0.0));
  float hy = H(vUv + vec2(0.0, uTexel.y)) - H(vUv - vec2(0.0, uTexel.y));
  vec2 grad = vec2(hx, hy) / (2.0 * uMetresPerTexel);    // rise per metre
  float slope = length(grad);

  // Relief shading, light from the north-west, exaggerated x2
  vec3 n = normalize(vec3(-grad.x * 2.0, 1.0, -grad.y * 2.0));
  vec3 L = normalize(vec3(cos(uSunAz) * 0.75, 0.62, sin(uSunAz) * 0.75));
  float lit = clamp(dot(n, L), 0.0, 1.0);
  float flatLit = dot(vec3(0.0, 1.0, 0.0), L);
  float shade = lit - flatLit;                             // <0 in shadow
  vec3 sunny  = mix(vec3(0.985, 0.955, 0.885), vec3(0.20, 0.19, 0.16), uDark);
  vec3 shadow = mix(vec3(0.53, 0.58, 0.62),    vec3(0.03, 0.03, 0.035), uDark);
  vec3 col = paper;
  // aerial perspective: valleys a touch greyer, heights warmer
  vec3 relief = mix(paper * mix(0.97, 1.0, hN), shadow, clamp(-shade * 1.6, 0.0, 1.0));
  relief = mix(relief, sunny, clamp(shade * 1.4, 0.0, 1.0));
  col = mix(col, relief, uShade);

  // Hachures: short strokes down the fall line, heavier where steeper
  // Spacing is set in screen pixels so the strokes stay crisp at any zoom.
  vec2 px = vUv / max(fwidth(vUv), vec2(1e-6));
  vec2 g = slope > 1e-5 ? grad / slope : vec2(0.0, 1.0);
  vec2 t = vec2(-g.y, g.x);
  float across = dot(px, t) / 4.0;                 // a stroke every 4 px
  float along = dot(px, g) / 9.0;                  // broken every 9 px
  float steep = smoothstep(0.10, 0.45, slope);
  float halfW = mix(0.10, 0.28, steep);            // heavier on steeper ground
  float aaS = fwidth(across) + 1e-4;
  float strokeA = 1.0 - smoothstep(halfW - aaS, halfW + aaS, abs(fract(across) - 0.5));
  float dash = smoothstep(0.15, 0.25, fract(along + hash(vec2(floor(across), 3.1)) * 0.7));
  float hach = strokeA * dash * smoothstep(0.08, 0.2, slope);
  col = mix(col, mix(ink, contour, 0.45), hach * 0.5 * uHachure);

  // Contours, drawn from the lake up the mountain
  float reveal = smoothstep(uContours * 1.15 - 0.12, uContours * 1.15, hN);
  float c20 = isoLine(h, 20.0, 0.7);
  float c100 = isoLine(h, 100.0, 1.4);
  float cont = max(c20 * 0.55, c100 * 0.9) * (1.0 - reveal);

  // Lake: signed distance to the shore, in texels (+ inside)
  float sd = (texture(uLake, vUv).r * 255.0 - 128.0) / 8.0;
  float aa = max(fwidth(sd), 1e-3);
  float inLake = smoothstep(-0.5 * aa, 0.5 * aa, sd);
  float wLines = 0.0;
  for (int i = 1; i <= 4; i++) {
    float k = float(i) * 2.4;
    wLines += (1.0 - smoothstep(0.0, 1.2 * aa, abs(sd - k) - 0.15)) * (1.0 - float(i) * 0.2);
  }
  float lakeMix = inLake * uLakeFill;
  col = mix(col, lakeCol, lakeMix);
  col = mix(col, lakeInk, clamp(wLines, 0.0, 1.0) * lakeMix * 0.5);
  float shore = 1.0 - smoothstep(0.6 * aa, 1.6 * aa, abs(sd));
  cont *= 1.0 - inLake;
  col = mix(col, contour, cont);
  col = mix(col, lakeInk, shore * uContours);

  // Paper grain
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.018;

  // Headlamp (Konami trail mode): the night sheet, lit by a cone at the pointer
  if (uHeadlamp > 0.0) {
    vec2 sp = gl_FragCoord.xy / uResolution;
    vec2 d = (sp - vec2(uPointer.x, 1.0 - uPointer.y)) * vec2(uResolution.x / uResolution.y, 1.0);
    float lamp = 1.0 - smoothstep(0.08, 0.32, length(d));
    col = mix(col * 0.18, col * 1.05 + vec3(0.06, 0.05, 0.02), lamp * uHeadlamp + (1.0 - uHeadlamp));
  }

  outColor = vec4(col, 1.0);
}
`;

// Nerves: every run as a thin line on the relief, fired one after another.
// Each segment is a screen-space quad so the width holds at any distance.
export const nerveVert = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSeg;    // uv of A, uv of B
layout(location = 1) in vec4 aInfo;   // end (0 = A, 1 = B), side (-1/1), run index, t along run at this end

uniform sampler2D uHeight;
uniform mat4 uViewProj;
uniform float uLift;
uniform float uRelief;
uniform vec2 uResolution;
uniform float uWidth;                  // device px

out float vT;
out float vRun;
out float vSide;

vec4 project(vec2 uv) {
  float y = texture(uHeight, uv).r * uRelief * uLift + 0.006;
  return uViewProj * vec4(uv.x * 2.0 - 1.0, y, uv.y * 2.0 - 1.0, 1.0);
}

void main() {
  vec4 a = project(aSeg.xy);
  vec4 b = project(aSeg.zw);
  vec4 p = aInfo.x < 0.5 ? a : b;
  vec2 sa = a.xy / a.w * uResolution, sb = b.xy / b.w * uResolution;
  vec2 dir = normalize(sb - sa + vec2(1e-6));
  vec2 nrm = vec2(-dir.y, dir.x);
  p.xy += nrm * aInfo.y * uWidth / uResolution * p.w;
  gl_Position = p;
  vT = aInfo.w;
  vRun = aInfo.z;
  vSide = aInfo.y;
}
`;

export const nerveFrag = /* glsl */ `#version 300 es
precision highp float;

in float vT;
in float vRun;
in float vSide;

uniform float uClock;       // seconds since the nerves started
uniform float uStagger;     // seconds between two runs
uniform float uDur;         // seconds for one run to fire
uniform float uShow;        // stage fade
uniform float uDark;
out vec4 outColor;

void main() {
  float head = (uClock - vRun * uStagger) / uDur;   // 0..1 along this run
  if (vT > head) discard;
  float behind = head - vT;
  float spark = exp(-behind * 14.0) * step(head, 1.15);   // the impulse
  float rest = mix(0.55, 0.6, uDark);                    // what stays once fired
  float a = (rest + spark * (1.0 - rest)) * uShow;
  a *= 1.0 - smoothstep(0.55, 1.0, abs(vSide));          // soft edges
  vec3 ink = mix(vec3(0.70, 0.17, 0.13), vec3(0.98, 0.52, 0.30), uDark);
  vec3 hot = mix(vec3(0.91, 0.36, 0.22), vec3(1.0, 0.86, 0.55), uDark);
  outColor = vec4(mix(ink, hot, spark), a);
}
`;

// The home route as gold leaf: flakes ~6 m long, each tilted its own way, so
// the line glints as the light (pointer) and the camera move. Drawn twice:
// a dark halo underneath, then the leaf.
export const goldFrag = /* glsl */ `#version 300 es
precision highp float;

in float vT;
in float vRun;
in float vSide;

uniform float uDraw;        // 0..1 of the route drawn
uniform float uLen;         // metres
uniform float uGlint;       // light phase
uniform float uHalo;        // 1 = halo pass
uniform float uDark;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  if (vT > uDraw) discard;
  float edge = abs(vSide);
  if (uHalo > 0.5) {
    vec3 c = mix(vec3(0.97, 0.94, 0.87), vec3(0.03, 0.03, 0.02), uDark);
    outColor = vec4(c, (1.0 - smoothstep(0.55, 1.0, edge)) * 0.8);
    return;
  }
  float m = vT * uLen;
  float flake = floor(m / 6.0);
  float tilt = hash(vec2(flake, step(0.0, vSide))) * 6.2832;
  float spec = pow(max(0.0, cos(tilt + uGlint)), 24.0);
  float sheen = pow(max(0.0, cos(tilt * 0.5 + uGlint * 0.7 + 1.3)), 6.0);
  vec3 deep = vec3(0.47, 0.30, 0.07), mid = vec3(0.80, 0.58, 0.20), hi = vec3(1.0, 0.93, 0.66);
  vec3 col = mix(deep, mid, 0.45 + 0.4 * (1.0 - edge) + 0.15 * sheen);
  col = mix(col, hi, spec);
  outColor = vec4(col, 1.0 - smoothstep(0.62, 1.0, edge));
}
`;

// Gold beads that roll down the real slopes (gravity on the heightmap)
export const beadVert = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aBead;   // u, v, seed
uniform sampler2D uHeight;
uniform mat4 uViewProj;
uniform float uLift;
uniform float uRelief;
uniform float uSize;
out float vSeed;
void main() {
  float y = texture(uHeight, aBead.xy).r * uRelief * uLift + 0.008;
  gl_Position = uViewProj * vec4(aBead.x * 2.0 - 1.0, y, aBead.y * 2.0 - 1.0, 1.0);
  gl_PointSize = uSize * (0.8 + 0.4 * aBead.z) / gl_Position.w;
  vSeed = aBead.z;
}
`;

export const beadFrag = /* glsl */ `#version 300 es
precision highp float;
in float vSeed;
uniform float uGlint;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  vec3 n = vec3(d.x, -d.y, sqrt(1.0 - r2));
  vec3 l = normalize(vec3(cos(uGlint) * 0.6, 0.7, 0.6));
  float diff = max(0.0, dot(n, l));
  float spec = pow(max(0.0, dot(reflect(-l, n), vec3(0.0, 0.0, 1.0))), 28.0);
  vec3 col = mix(vec3(0.42, 0.27, 0.06), vec3(0.86, 0.64, 0.24), diff) + spec * vec3(1.0, 0.95, 0.75);
  outColor = vec4(col, smoothstep(1.0, 0.8, r2));
}
`;
