"""Build the Zürich terrain assets for the Map Room hero.

Source: AWS Terrain Tiles (Mapzen "terrarium" encoding), open data
(https://registry.opendata.aws/terrain-tiles/). Swiss coverage derives from
SRTM and other public sources; see that page for attribution.

Usage: python3 scripts/build-terrain.py <tile_dir>
  tile_dir holds t_{x}_{y}.png for z13, x 4288..4291, y 2867..2870
  (fetch: https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/{x}/{y}.png)

Writes:
  public/terrain/zurich-dem.png   512x512 RGB: height in decimetres = R*256+G,
                                  B = signed distance to the lake shore, 128 + 8 * px (inside > 128)
  src/data/terrain.json           bounds, heights, trail and labels in map uv
"""
import json, math, sys, os
import numpy as np
from PIL import Image

Z, X0, Y0, N = 13, 4288, 2867, 4
tile_dir = sys.argv[1]
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

big = np.zeros((256 * N, 256 * N), dtype=np.float64)
for i in range(N):
    for j in range(N):
        a = np.asarray(Image.open(os.path.join(tile_dir, f"t_{X0+i}_{Y0+j}.png")).convert("RGB")).astype(np.float64)
        big[j*256:(j+1)*256, i*256:(i+1)*256] = a[..., 0]*256 + a[..., 1] + a[..., 2]/256 - 32768

size_m_pre = 40075016.686 * math.cos(math.radians(47.3686)) / 2**Z * N

# 2x2 box downsample -> 512
h = big.reshape(512, 2, 512, 2).mean(axis=(1, 3))
# light 3x3 blur so contours on the flat valley floor don't stair-step
hp = np.pad(h, 1, mode="edge")
h_smooth = sum(hp[1+dy:513+dy, 1+dx:513+dx] * w
               for dy, row in zip((-1, 0, 1), ((1, 2, 1), (2, 4, 2), (1, 2, 1)))
               for dx, w in zip((-1, 0, 1), row)) / 16
dm = np.clip(np.round(h_smooth * 10), 0, 65535).astype(np.uint16)

def to_uv(lat, lon):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return (x - X0) / N, (y - Y0) / N

def px(uv):
    return int(uv[1] * 512), int(uv[0] * 512)  # row, col

# Lake: flood fill from a point in the lake over flat, low ground.
seed = px(to_uv(47.335, 8.565))
lake_level = float(np.median(h[seed[0]-3:seed[0]+4, seed[1]-3:seed[1]+4]))
gy, gx = np.gradient(h)
flat = (h <= lake_level + 0.8) & (np.hypot(gx, gy) < 0.6)
lake = np.zeros_like(flat)
stack = [seed]
while stack:
    r, c = stack.pop()
    if r < 0 or c < 0 or r >= 512 or c >= 512 or lake[r, c] or not flat[r, c]:
        continue
    lake[r, c] = True
    stack += [(r+1, c), (r-1, c), (r, c+1), (r, c-1)]
# Distance to the other class in pixels (chamfer, two passes)
def chamfer(mask):
    """Distance from each True pixel to the nearest False pixel."""
    d = np.where(mask, 1e9, 0.0)
    for r in range(512):
        for c in range(512):
            if d[r, c] == 0: continue
            best = d[r, c]
            if r > 0: best = min(best, d[r-1, c] + 1)
            if c > 0: best = min(best, d[r, c-1] + 1)
            if r > 0 and c > 0: best = min(best, d[r-1, c-1] + 1.414)
            if r > 0 and c < 511: best = min(best, d[r-1, c+1] + 1.414)
            d[r, c] = best
    for r in range(511, -1, -1):
        for c in range(511, -1, -1):
            if d[r, c] == 0: continue
            best = d[r, c]
            if r < 511: best = min(best, d[r+1, c] + 1)
            if c < 511: best = min(best, d[r, c+1] + 1)
            if r < 511 and c < 511: best = min(best, d[r+1, c+1] + 1.414)
            if r < 511 and c > 0: best = min(best, d[r+1, c-1] + 1.414)
            d[r, c] = best
    return d

# Signed distance to the shore in px (+ inside the lake), stored as 128 + 8*d
sd = np.where(lake, chamfer(lake) - 0.5, -(chamfer(~lake) - 0.5))
for _ in range(3):  # round off the pixel staircase along the shore
    sp = np.pad(sd, 1, mode="edge")
    sd = sum(sp[1+dy:513+dy, 1+dx:513+dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9
lake_b = np.clip(np.round(128 + sd * 8), 0, 255).astype(np.uint8)

rgb = np.zeros((512, 512, 3), dtype=np.uint8)
rgb[..., 0] = dm >> 8
rgb[..., 1] = dm & 255
rgb[..., 2] = lake_b
os.makedirs(os.path.join(root, "public/terrain"), exist_ok=True)
Image.fromarray(rgb).save(os.path.join(root, "public/terrain/zurich-dem.png"), optimize=True)

def lonlat(x, y):
    n = 2 ** Z
    lon = x / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lon, lat

west, north = lonlat(X0, Y0)
east, south = lonlat(X0 + N, Y0 + N)
lat_c = (north + south) / 2
size_m = 40075016.686 * math.cos(math.radians(lat_c)) / 2**Z * N
# The home trail: Zürich HB along the Sihl, up via Albisgütli to Uto Kulm.
trail_ll = [
    (47.3779, 8.5403), (47.3756, 8.5362), (47.3721, 8.5320), (47.3684, 8.5287),
    (47.3640, 8.5262), (47.3598, 8.5236), (47.3572, 8.5170), (47.3556, 8.5098),
    (47.3546, 8.5052), (47.3533, 8.5013), (47.3520, 8.4978), (47.3508, 8.4945),
    (47.3497, 8.4914),
]
def height_at(uv):
    r, c = px(uv)
    return float(h[min(max(r, 0), 511), min(max(c, 0), 511)])
trail = []
dist = 0.0
gain = 0.0
prev = None
for lat, lon in trail_ll:
    uv = to_uv(lat, lon)
    if prev:
        du = (uv[0] - prev[0]) * size_m_pre
        dv = (uv[1] - prev[1]) * size_m_pre
        dist += math.hypot(du, dv)
        gain += max(0.0, height_at(uv) - height_at(prev))
    trail.append([round(uv[0], 5), round(uv[1], 5), round(dist, 1)])
    prev = uv

labels = [
    {"id": "hb", "text": "Zürich HB", "kind": "place", "ll": (47.3779, 8.5403)},
    {"id": "uto", "text": "Uetliberg 869", "kind": "summit", "ll": (47.3497, 8.4914)},
    {"id": "see", "text": "Zürichsee", "kind": "water", "ll": (47.3300, 8.5640)},
    {"id": "limmat", "text": "Limmat", "kind": "water", "ll": (47.3935, 8.5130)},
    {"id": "zberg", "text": "Zürichberg", "kind": "place", "ll": (47.3860, 8.5800)},
    {"id": "sihl", "text": "Sihl", "kind": "water", "ll": (47.3450, 8.5225)},
]
for l in labels:
    u, v = to_uv(*l.pop("ll"))
    l["uv"] = [round(u, 4), round(v, 4)]

meta = {
    "source": "AWS Terrain Tiles (terrarium), z13",
    "bounds": {"west": west, "east": east, "north": north, "south": south},
    "sizeMeters": round(size_m, 1),
    "minHeight": round(float(h.min()), 1),
    "maxHeight": round(float(h.max()), 1),
    "resolution": 512,
    "lakeLevel": round(lake_level, 1),
    "trail": {"points": trail, "lengthMeters": round(dist), "gainMeters": round(gain)},
    "labels": labels,
}
with open(os.path.join(root, "src/data/terrain.json"), "w") as f:
    json.dump(meta, f, indent=2)
print(json.dumps(meta, indent=2))
