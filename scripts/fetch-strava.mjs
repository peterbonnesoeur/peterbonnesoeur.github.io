// Fetch recent runs from the Strava API into a runs.json for build-runs.py.
// Used by the scheduled GitHub Action; needs three repo secrets:
//   STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REFRESH_TOKEN
//   (a refresh token with the activity:read_all scope; see docs/strava.md)
// Usage: node scripts/fetch-strava.mjs <out.json> [maxRuns=40]
// Output holds raw GPS: write it outside the repo (e.g. $RUNNER_TEMP), never commit it.
import { writeFileSync } from 'node:fs';

const [out, maxArg] = process.argv.slice(2);
const MAX = Number(maxArg || 40);
const BOUNDS = { west: 8.4375, east: 8.61328125, north: 47.42808726, south: 47.30903425 };
const UTO = [47.3497, 8.4914];
const { STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REFRESH_TOKEN } = process.env;
if (!out || !STRAVA_CLIENT_ID || !STRAVA_CLIENT_SECRET || !STRAVA_REFRESH_TOKEN) {
  console.error('fetch-strava: missing output path or STRAVA_* environment variables');
  process.exit(2);
}

const hav = ([a, b], [c, d]) => {
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
};
const inside = ([lat, lon]) => lat >= BOUNDS.south && lat <= BOUNDS.north && lon >= BOUNDS.west && lon <= BOUNDS.east;

async function api(path, init) {
  const res = await fetch(`https://www.strava.com${path}`, init);
  if (!res.ok) throw new Error(`Strava ${path.split('?')[0]}: HTTP ${res.status}`);
  return res.json();
}

const token = await api('/oauth/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    client_id: STRAVA_CLIENT_ID, client_secret: STRAVA_CLIENT_SECRET,
    grant_type: 'refresh_token', refresh_token: STRAVA_REFRESH_TOKEN,
  }),
});
const auth = { headers: { Authorization: `Bearer ${token.access_token}` } };

const runs = [];
for (let page = 1; runs.length < MAX && page <= 10; page++) {
  const acts = await api(`/api/v3/athlete/activities?per_page=100&page=${page}`, auth);
  if (!acts.length) break;
  for (const a of acts) {
    if (runs.length >= MAX) break;
    if (!['Run', 'TrailRun'].includes(a.sport_type) || !a.start_latlng?.length || !inside(a.start_latlng)) continue;
    const s = await api(`/api/v3/activities/${a.id}/streams?keys=latlng&key_by_type=true&series_type=distance&resolution=medium`, auth);
    const ll = s.latlng?.data;
    if (!ll?.length) continue;
    const step = Math.max(1, Math.ceil(ll.length / 300));
    const latlng = ll.filter((_, i) => i % step === 0).map(([la, lo]) => [+la.toFixed(5), +lo.toFixed(5)]);
    runs.push({
      start_date: a.start_date_local.slice(0, 10),
      sport_type: a.sport_type,
      distance_m: a.distance,
      elevation_gain_m: a.total_elevation_gain,
      moving_time_s: a.moving_time,
      reaches_uetliberg: latlng.some(p => hav(p, UTO) < 250),
      latlng,
    });
  }
}
writeFileSync(out, JSON.stringify(runs));
console.log(`fetch-strava: ${runs.length} runs written`);
