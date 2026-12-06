"""The home route of the Map Room: a long walk from Zürich HB to the Uetliberg
and along its ridge to Felsenegg (the line of the Planetenweg). Hand-placed
waypoints, smoothed; the ridge stretch is snapped to the crest of the DEM.
Not a recorded run: no GPS from anyone.

Usage: python3 scripts/build-route.py
Writes terrain.json "route": points [u, v, metres], length, and stations
(metres along the route) for the places the homepage stops at.
"""
import json, math, os
import numpy as np
from PIL import Image

Z, X0, Y0, N = 13, 4288, 2867, 4
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (lat, lon, station name or None, snap to crest)
WAYPOINTS = [
    (47.3779, 8.5402, "hb", False),       # Zürich HB
    (47.3752, 8.5352, None, False),       # Sihlpost
    (47.3712, 8.5292, None, False),       # along the Sihl
    (47.3662, 8.5262, None, False),       # Sihlhölzli
    (47.3618, 8.5205, None, False),       # Giesshübel
    (47.3612, 8.5110, None, False),       # Binz
    (47.3640, 8.5020, None, False),       # Friesenberg
    (47.3668, 8.4955, "triemli", False),  # Triemli: the climb starts
    (47.3618, 8.4918, None, False),
    (47.3565, 8.4888, None, False),
    (47.3497, 8.4914, "uto", True),       # Uto Kulm, 869 m
    (47.3440, 8.4935, None, True),
    (47.3385, 8.4968, None, True),
    (47.3330, 8.4990, None, True),
    (47.3268, 8.5008, None, True),
    (47.3200, 8.5030, "felsenegg", True), # Felsenegg
]


def to_uv(lat, lon):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return (x - X0) / N, (y - Y0) / N


meta_path = os.path.join(root, "src/data/terrain.json")
meta = json.load(open(meta_path))
size_m = meta["sizeMeters"]
dem = np.asarray(Image.open(os.path.join(root, "public/terrain/zurich-dem.png")).convert("RGB")).astype(np.float64)
H = (dem[..., 0] * 256 + dem[..., 1]) / 10
R = H.shape[0]


def height(u, v):
    x, y = min(R - 1, max(0, u * (R - 1))), min(R - 1, max(0, v * (R - 1)))
    x0, y0 = int(x), int(y)
    x1, y1 = min(R - 1, x0 + 1), min(R - 1, y0 + 1)
    fx, fy = x - x0, y - y0
    return (H[y0, x0] * (1 - fx) * (1 - fy) + H[y0, x1] * fx * (1 - fy)
            + H[y1, x0] * (1 - fx) * fy + H[y1, x1] * fx * fy)


pts = [to_uv(la, lo) for la, lo, _, _ in WAYPOINTS]

# Catmull-Rom through the waypoints, ~25 m steps
dense, owner = [], []
for i in range(len(pts) - 1):
    p0, p1, p2, p3 = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(len(pts) - 1, i + 2)]
    seg_m = math.dist(p1, p2) * size_m
    k = max(2, int(seg_m / 25))
    for s in range(k):
        t = s / k
        t2, t3 = t * t, t * t * t
        dense.append(tuple(0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2
                                  + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3) for c in range(2)))
        owner.append(i)
dense.append(pts[-1]); owner.append(len(pts) - 2)

# Snap the ridge stretch to the crest: search across the route for the high ground
snapped = list(dense)
for j, (u, v) in enumerate(dense):
    if not (WAYPOINTS[owner[j]][3] and WAYPOINTS[min(len(WAYPOINTS) - 1, owner[j] + 1)][3]):
        continue
    a, b = dense[max(0, j - 1)], dense[min(len(dense) - 1, j + 1)]
    tx, ty = b[0] - a[0], b[1] - a[1]
    L = math.hypot(tx, ty) or 1
    nx, ny = -ty / L, tx / L
    best = max((height(u + nx * o, v + ny * o), o) for o in np.linspace(-160 / size_m, 160 / size_m, 33))
    snapped[j] = (u + nx * best[1], v + ny * best[1])
# smooth the snapped line a little
for _ in range(3):
    snapped = [snapped[0]] + [tuple((snapped[i - 1][c] + 2 * snapped[i][c] + snapped[i + 1][c]) / 4 for c in range(2))
                              for i in range(1, len(snapped) - 1)] + [snapped[-1]]

cum = [0.0]
for a, b in zip(snapped, snapped[1:]):
    cum.append(cum[-1] + math.dist(a, b) * size_m)

# Stations: metres along the route at each named waypoint
stations = {}
for (la, lo, name, _) in WAYPOINTS:
    if name:
        uv = to_uv(la, lo)
        j = min(range(len(snapped)), key=lambda q: math.dist(snapped[q], uv))
        stations[name] = round(cum[j])

# Resample to 64 points evenly by distance for the shader
K = 64
out = []
for q in range(K):
    target = cum[-1] * q / (K - 1)
    j = max(0, min(len(cum) - 2, next((i for i in range(len(cum) - 1) if cum[i + 1] >= target), len(cum) - 2)))
    f = (target - cum[j]) / max(cum[j + 1] - cum[j], 1e-9)
    u = snapped[j][0] + (snapped[j + 1][0] - snapped[j][0]) * f
    v = snapped[j][1] + (snapped[j + 1][1] - snapped[j][1]) * f
    out.append([round(u, 5), round(v, 5), round(target, 1)])

gain = 0.0
for a, b in zip(out, out[1:]):
    gain += max(0.0, height(b[0], b[1]) - height(a[0], a[1]))

meta["route"] = {
    "points": out,
    "lengthMeters": round(cum[-1]),
    "gainMeters": round(gain),
    "stations": stations,
    "name": "Zürich HB → Uto Kulm → Felsenegg",
}
json.dump(meta, open(meta_path, "w"), indent=2, ensure_ascii=False)
print(meta["route"]["name"], meta["route"]["lengthMeters"], "m, +", meta["route"]["gainMeters"], "m", stations)
