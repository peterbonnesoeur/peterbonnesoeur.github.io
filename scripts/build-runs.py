"""Turn Strava runs into the Map Room's "worn paths" layer and home trail.

Usage: python3 scripts/build-runs.py <runs.json>

runs.json: [{start_date, distance_m, elevation_gain_m, reaches_uetliberg,
             latlng: [[lat, lon], ...]}, ...]  (from scripts/fetch-strava.mjs
             or the Strava connector). It holds raw GPS and must NOT be committed.

Privacy: points near where runs usually start or end are dropped, like
Strava's privacy zones, as are the points near each run's own start and end.
Each run gets its own random radius (PRIVACY_M to 2x) around a randomly shifted
centre, so the cut ends don't trace a clean circle around the real place.
Nothing about the zone is written anywhere.

Writes:
  public/terrain/zurich-runs.bin  every run's public stretches as lines, in run order
  src/data/terrain.json           trail = latest Uetliberg ascent, runs = count only
No dates, names or ids are written.
"""
import json, math, os, random, sys
import numpy as np
from PIL import Image, ImageDraw

Z, X0, Y0, N = 13, 4288, 2867, 4
PRIVACY_M = 600
JUMP_M = 250          # GPS gap: don't draw a straight line across it
UTO = (47.3497, 8.4914)

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
runs = json.load(open(sys.argv[1]))


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def to_uv(lat, lon):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return (x - X0) / N, (y - Y0) / N


runs = [r for r in runs if len(r.get("latlng") or []) > 10]
ends = [tuple(r["latlng"][0]) for r in runs] + [tuple(r["latlng"][-1]) for r in runs]
zone = (float(np.median([e[0] for e in ends])), float(np.median([e[1] for e in ends])))


rng = random.SystemRandom()
for r in runs:
    # shift the centre up to ~300 m and pick a radius per run
    r["_zone"] = (zone[0] + rng.uniform(-0.0027, 0.0027), zone[1] + rng.uniform(-0.004, 0.004))
    r["_r"] = rng.uniform(PRIVACY_M, PRIVACY_M * 2)


def private(p, run):
    rad = run["_r"]
    return (hav(p, run["_zone"]) < rad
            or hav(p, tuple(run["latlng"][0])) < rad
            or hav(p, tuple(run["latlng"][-1])) < rad)


def public_segments(run):
    """Split a run into drawable pieces, dropping private points and GPS jumps."""
    segs, cur, prev = [], [], None
    for p in map(tuple, run["latlng"]):
        if private(p, run) or (prev and hav(prev, p) > JUMP_M):
            if len(cur) > 1: segs.append(cur)
            cur = []
        if not private(p, run):
            cur.append(p)
        prev = p
    if len(cur) > 1: segs.append(cur)
    return segs


# ---- Nerves: every run as a line, in order, no dates ---------------------
def simplify(pts, tol):
    """Ramer-Douglas-Peucker in metres (local equirectangular)."""
    if len(pts) < 3: return pts
    k = 111320 * math.cos(math.radians(pts[0][0]))
    xy = [(p[1] * k, p[0] * 110540) for p in pts]
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = xy[i], xy[j]
        L = math.hypot(x2 - x1, y2 - y1) or 1e-9
        best, bi = 0, -1
        for m in range(i + 1, j):
            d = abs((x2 - x1) * (y1 - xy[m][1]) - (x1 - xy[m][0]) * (y2 - y1)) / L
            if d > best: best, bi = d, m
        if best > tol:
            keep[bi] = True; stack += [(i, bi), (bi, j)]
    return [p for p, k_ in zip(pts, keep) if k_]


# Binary, little-endian uint16: nRuns, then per run: nSegs, then per segment
# nPts and its points as u, v scaled to 0..65535. Runs in the order they were run.
out = [0]
n_runs = 0
for r in sorted(runs, key=lambda r: r["start_date"]):
    segs = []
    for seg in public_segments(r):
        uv, cur = [], []
        for p in simplify(seg, 6):
            u, v = to_uv(*p)
            if 0 <= u <= 1 and 0 <= v <= 1: cur.append((u, v))
            elif len(cur) > 1: uv.append(cur); cur = []
            else: cur = []
        if len(cur) > 1: uv.append(cur)
        segs += uv
    if not segs: continue
    n_runs += 1
    out.append(len(segs))
    for seg in segs:
        out.append(len(seg))
        for u, v in seg: out += [round(u * 65535), round(v * 65535)]
out[0] = n_runs
np.array(out, dtype="<u2").tofile(os.path.join(root, "public/terrain/zurich-runs.bin"))
old = os.path.join(root, "public/terrain/zurich-runs.png")
if os.path.exists(old): os.remove(old)

# ---- Home trail: the latest run that reaches Uto Kulm, ascent only ---------
up = sorted((r for r in runs if r.get("reaches_uetliberg")), key=lambda r: r["start_date"], reverse=True)
meta_path = os.path.join(root, "src/data/terrain.json")
meta = json.load(open(meta_path))
if up:
    r = up[0]
    pts = list(map(tuple, r["latlng"]))
    top = min(range(len(pts)), key=lambda i: hav(pts[i], UTO))
    # longest public stretch that ends at the summit
    seg, i = [], top
    while i >= 0 and not private(pts[i], r) and (i == top or hav(pts[i], pts[i + 1]) <= JUMP_M):
        seg.append(pts[i]); i -= 1
    seg.reverse()
    cum = [0.0]
    for a, b in zip(seg, seg[1:]): cum.append(cum[-1] + hav(a, b))
    # resample to 24 points evenly by distance
    k = 24
    out = []
    for j in range(k):
        target = cum[-1] * j / (k - 1)
        m = min(range(len(cum)), key=lambda q: abs(cum[q] - target))
        u, v = to_uv(*seg[m])
        out.append([round(u, 5), round(v, 5), round(cum[m], 1)])
    meta["trail"] = {
        "points": out,
        "lengthMeters": round(cum[-1]),
        "source": "strava",
        "runDistanceMeters": round(r["distance_m"]),
        "runGainMeters": round(r["elevation_gain_m"]),
        "gainMeters": round(r["elevation_gain_m"]),
    }
# Only that the runs exist: no dates anywhere
meta["runs"] = {
    "count": n_runs,
    "uetliberg": sum(1 for r in runs if r.get("reaches_uetliberg")),
}
json.dump(meta, open(meta_path, "w"), indent=2)
print(json.dumps({k: v for k, v in meta.items() if k in ("runs",)}, indent=2),
      "trail:", meta["trail"]["lengthMeters"], "m drawn")
