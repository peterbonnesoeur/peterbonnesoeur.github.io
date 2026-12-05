# Strava runs on the Map Room

The hero map draws your recent runs from Strava as faint red "worn paths", and
inks your latest Uto Kulm ascent as the home trail.

## How it works

```
Strava ──► scripts/fetch-strava.mjs ──► runs.json (raw GPS, never committed)
                                          │
                                          ▼
                              scripts/build-runs.py
                                          │
              ┌───────────────────────────┴────────────────────────┐
              ▼                                                    ▼
public/terrain/zurich-runs.png                         src/data/terrain.json
(1024² density raster, privacy-trimmed)       (trail: latest ascent, runs: summary)
```

The site stays fully static: the browser never talks to Strava, and no token
ships to visitors.

## Privacy

`build-runs.py` drops every point near where your runs usually start or end,
plus the first and last stretch of each run. Each run gets its own random
radius (600–1200 m) around a randomly shifted centre, so the cut ends don't
draw a circle around the real place. Nothing about the zone is stored. Only
the raster, the trimmed trail and a summary (count, date range, distance,
gain) are committed. No activity names or ids.

Check the result before publishing: open `public/terrain/zurich-runs.png` and
make sure the gap doesn't point at a place you'd rather keep private. Raise
`PRIVACY_M` in the script if needed.

## Refreshing by hand

The committed layer was built on 2026-12-05 from your 40 most recent runs
(27 Aug – 3 Dec 2026) via the Strava connector. To refresh with the API:

```bash
export STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… STRAVA_REFRESH_TOKEN=…
node scripts/fetch-strava.mjs /tmp/runs.json 40
python3 scripts/build-runs.py /tmp/runs.json   # needs numpy + pillow
rm /tmp/runs.json
```

## Daily refresh on GitHub Actions ("live")

1. Create a Strava API app at <https://www.strava.com/settings/api>.
2. Get a refresh token with the `activity:read_all` scope (one-time OAuth: open
   `https://www.strava.com/oauth/authorize?client_id=ID&response_type=code&redirect_uri=http://localhost&scope=activity:read_all`,
   copy the `code` from the redirect, then
   `curl -X POST https://www.strava.com/oauth/token -d client_id=ID -d client_secret=SECRET -d code=CODE -d grant_type=authorization_code`).
3. Add three repository secrets: `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_REFRESH_TOKEN`.
4. Add this to `.github/workflows/deploy.yml` (not applied automatically):

```yaml
on:
  # …existing push / workflow_dispatch…
  schedule:
    - cron: '17 5 * * *'   # every morning, 05:17 UTC

# in jobs.build.steps, after "Install dependencies":
      - name: Setup Python
        if: env.STRAVA_REFRESH_TOKEN != ''
        uses: actions/setup-python@v5
        with:
          python-version: '3.12'
        env:
          STRAVA_REFRESH_TOKEN: ${{ secrets.STRAVA_REFRESH_TOKEN }}

      - name: Refresh Strava runs
        if: env.STRAVA_REFRESH_TOKEN != ''
        env:
          STRAVA_CLIENT_ID: ${{ secrets.STRAVA_CLIENT_ID }}
          STRAVA_CLIENT_SECRET: ${{ secrets.STRAVA_CLIENT_SECRET }}
          STRAVA_REFRESH_TOKEN: ${{ secrets.STRAVA_REFRESH_TOKEN }}
        run: |
          pip install --quiet numpy pillow
          node scripts/fetch-strava.mjs "$RUNNER_TEMP/runs.json" 40
          python3 scripts/build-runs.py "$RUNNER_TEMP/runs.json"
          rm -f "$RUNNER_TEMP/runs.json"
```

Until the secrets exist, the steps are skipped and the committed layer is used.

`fetch-strava.mjs` has not been run against the live API yet (this session's
network could not reach strava.com); expect to debug it once with real secrets.
