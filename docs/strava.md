# Strava runs on the Map Room

At stage V the hero map fires your runs one after another, like nerve
impulses travelling across the relief, and inks an Uto Kulm ascent as the
home trail. Each run leaves a thin red line once it has fired.

## How it works

```
Strava ──► runs.json (raw GPS, never committed)
                │
                ▼
      scripts/build-runs.py
                │
     ┌──────────┴──────────────────────────┐
     ▼                                     ▼
public/terrain/zurich-runs.bin     src/data/terrain.json
(each run's public stretches,      (trail: the ascent, runs: count only)
 in run order, ~10 KB)
```

The site stays fully static: the browser never talks to Strava. Only the
fact that the runs exist is shown: no dates, names or ids are written.

## Privacy

`build-runs.py` drops every point near where your runs usually start or end,
plus the first and last stretch of each run. Each run gets its own random
radius (600–1200 m) around a randomly shifted centre, so the cut ends don't
draw a circle around the real place. Nothing about the zone is stored.

Check the result on the map before publishing, and raise `PRIVACY_M` in the
script if the gap points somewhere you'd rather keep private.

## Refreshing by hand

There is no automatic refresh. To redraw from new runs, export them to a
`runs.json` (format in the script's docstring; `scripts/fetch-strava.mjs` can
fetch it from the Strava API with `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`
and `STRAVA_REFRESH_TOKEN`, untested), then:

```bash
python3 scripts/build-runs.py /tmp/runs.json   # needs numpy + pillow
rm /tmp/runs.json
```
