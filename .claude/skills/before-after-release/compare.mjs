#!/usr/bin/env node
// Before/after release report for any website.
//
//   node compare.mjs --before https://example.com --after http://localhost:4321 \
//        [--paths /,/blog] [--crawl 15] [--viewports desktop,mobile] \
//        [--themes light,dark] [--out ./before-after] [--label "v2 revamp"] \
//        [--wait 800] [--max-height 12000]
//
// For every path × viewport × theme it opens both sites in Chromium, scrolls
// through the page (so lazy images and scroll reveals load), takes a full-page
// screenshot and records: console errors, failed requests, transfer weight,
// LCP, title/description/canonical/noindex, h1 count, images without alt.
// Then it diffs the two screenshots and writes:
//   <out>/report.html   side-by-side + drag slider, metric deltas
//   <out>/summary.md    the same in Markdown, ready for release notes / a PR
//   <out>/results.json  raw data
// Requires Playwright (`npm i -D playwright && npx playwright install chromium`).

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

// ---------- args --------------------------------------------------------------
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? 'true' : all[i + 1]]);
    return acc;
  }, []),
);
if (!args.before || !args.after) {
  console.error('usage: node compare.mjs --before <url> --after <url> [--paths /,/a] [--crawl N] [--out dir]');
  process.exit(2);
}
const OUT = resolve(args.out || './before-after');
const VIEWPORTS = (args.viewports || 'desktop,mobile').split(',');
const THEMES = (args.themes || 'light').split(',');
const WAIT = Number(args.wait || 800);
const MAX_H = Number(args['max-height'] || 12000);
const LABEL = args.label || 'Release';
const strip = u => u.replace(/\/$/, '');
const BEFORE = strip(args.before), AFTER = strip(args.after);

let chromium, devices;
try {
  ({ chromium, devices } = await import('playwright'));
} catch {
  try {
    const require = createRequire(join(process.cwd(), 'noop.js'));
    ({ chromium, devices } = require('playwright'));
  } catch {
    console.error('Playwright not found. Run: npm i -D playwright && npx playwright install chromium');
    process.exit(2);
  }
}

const VP = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  tablet: { viewport: { width: 834, height: 1112 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  mobile: { ...devices['iPhone 13'], deviceScaleFactor: 1 },
};

mkdirSync(join(OUT, 'shots'), { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

// ---------- discover paths ------------------------------------------------------
async function discover(base, limit) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const seen = new Set(['/']);
  const queue = ['/'];
  while (queue.length && seen.size < limit) {
    const p = queue.shift();
    try {
      await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 20000 });
      const links = await page.$$eval('a[href]', as => as.map(a => a.href));
      for (const l of links) {
        let u;
        try { u = new URL(l); } catch { continue; }
        if (u.origin !== new URL(base).origin || /\.(pdf|png|jpe?g|webp|zip|xml)$/i.test(u.pathname)) continue;
        const path = u.pathname.replace(/\/$/, '') || '/';
        if (!seen.has(path) && seen.size < limit) { seen.add(path); queue.push(path); }
      }
    } catch { /* unreachable page: ignore */ }
  }
  await ctx.close();
  return [...seen];
}

let paths = args.paths ? args.paths.split(',') : null;
if (!paths) {
  const limit = Number(args.crawl || 12);
  const [a, b] = await Promise.all([discover(BEFORE, limit), discover(AFTER, limit)]);
  paths = [...new Set([...a, ...b])].sort();
}
console.log(`compare: ${paths.length} paths × ${VIEWPORTS.length} viewports × ${THEMES.length} themes`);

// ---------- capture ---------------------------------------------------------------
async function capture(base, path, vp, theme, file) {
  const ctx = await browser.newContext({ ...VP[vp], colorScheme: theme === 'dark' ? 'dark' : 'light', reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  const consoleErrors = [];
  const failed = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => consoleErrors.push(String(e.message).slice(0, 300)));
  page.on('requestfailed', r => failed.push(`${r.failure()?.errorText || 'failed'} ${r.url()}`));
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  await page.addInitScript(() => {
    window.__lcp = 0;
    try {
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
  });
  let status = 0;
  try {
    const res = await page.goto(base + path, { waitUntil: 'networkidle', timeout: 45000 });
    status = res?.status() ?? 0;
  } catch (e) {
    consoleErrors.push(`navigation: ${e.message.split('\n')[0]}`);
  }
  // Walk down the page so lazy content and scroll-driven reveals run, then back up
  await page.evaluate(async () => {
    const step = innerHeight * 0.8;
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      scrollTo(0, y);
      await new Promise(r => setTimeout(r, 120));
    }
    scrollTo(0, 0);
    document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
  }).catch(() => {});
  await page.waitForTimeout(WAIT);
  const m = await page.evaluate(() => {
    const res = performance.getEntriesByType('resource');
    const nav = performance.getEntriesByType('navigation')[0];
    const bytes = res.reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0) + (nav?.transferSize || 0);
    const q = s => document.querySelector(s);
    return {
      title: document.title,
      description: q('meta[name="description"]')?.content || '',
      canonical: q('link[rel="canonical"]')?.href || '',
      noindex: /noindex/i.test(q('meta[name="robots"]')?.content || ''),
      h1: document.querySelectorAll('h1').length,
      imgNoAlt: [...document.images].filter(i => !i.hasAttribute('alt')).length,
      requests: res.length + 1,
      kb: Math.round(bytes / 1024),
      lcpMs: Math.round(window.__lcp || 0),
      height: document.documentElement.scrollHeight,
    };
  }).catch(() => ({}));
  const height = Math.min(m.height || 0, MAX_H);
  await page.screenshot({ path: file, fullPage: height <= MAX_H, clip: m.height > MAX_H ? { x: 0, y: 0, width: page.viewportSize().width, height: MAX_H } : undefined }).catch(() => {});
  await ctx.close();
  return { status, consoleErrors, failed: [...new Set(failed)], ...m };
}

// ---------- pixel diff (done in the browser: no extra dependency) --------------------
async function diff(fileA, fileB, fileOut) {
  const page = await browser.newPage();
  const toData = f => 'data:image/png;base64,' + readFileSync(f).toString('base64');
  const result = await page.evaluate(async ([a, b]) => {
    const load = src => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.max(ia.width, ib.width), h = Math.max(ia.height, ib.height);
    const ctx = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
    const da = ctx(ia), db = ctx(ib);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const ox = out.getContext('2d'); const od = ox.createImageData(w, h);
    let changed = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
      const g = (db[i] + db[i + 1] + db[i + 2]) / 3;
      if (d > 48) { changed++; od.data.set([232, 60, 50, 255], i); }
      else od.data.set([g, g, g, 70], i);
    }
    ox.putImageData(od, 0, 0);
    return { pct: +(100 * changed / (w * h)).toFixed(2), png: out.toDataURL('image/png'), sizeA: [ia.width, ia.height], sizeB: [ib.width, ib.height] };
  }, [toData(fileA), toData(fileB)]).catch(e => ({ pct: null, error: e.message }));
  if (result.png) writeFileSync(fileOut, Buffer.from(result.png.split(',')[1], 'base64'));
  await page.close();
  return result;
}

// ---------- run -------------------------------------------------------------------------
const rows = [];
for (const path of paths) {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      const key = `${(path === '/' ? 'home' : path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, ''))}__${vp}__${theme}`;
      const fa = join(OUT, 'shots', `${key}__before.png`);
      const fb = join(OUT, 'shots', `${key}__after.png`);
      const fd = join(OUT, 'shots', `${key}__diff.png`);
      const [before, after] = [await capture(BEFORE, path, vp, theme, fa), await capture(AFTER, path, vp, theme, fb)];
      const d = await diff(fa, fb, fd);
      rows.push({ path, vp, theme, key, before, after, diffPct: d.pct });
      console.log(`  ${path} ${vp}/${theme}: ${d.pct ?? '?'}% changed, ${before.kb ?? '?'}→${after.kb ?? '?'} KB, errors ${before.consoleErrors.length}→${after.consoleErrors.length}`);
    }
  }
}
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ label: LABEL, before: BEFORE, after: AFTER, date: new Date().toISOString(), rows }, null, 2));

// ---------- findings --------------------------------------------------------------------
const findings = [];
for (const r of rows) {
  const where = `\`${r.path}\` (${r.vp}/${r.theme})`;
  if (r.after.status >= 400 || r.after.status === 0) findings.push(`🔴 ${where}: HTTP ${r.after.status} on the new site`);
  if (r.after.consoleErrors.length > r.before.consoleErrors.length) findings.push(`🔴 ${where}: ${r.after.consoleErrors.length} console errors (was ${r.before.consoleErrors.length}): ${r.after.consoleErrors[0]}`);
  const newFails = r.after.failed.filter(f => !r.before.failed.some(b => b.split(' ').pop().replace(BEFORE, '') === f.split(' ').pop().replace(AFTER, '')));
  if (newFails.length) findings.push(`🔴 ${where}: ${newFails.length} failed requests, e.g. ${newFails[0]}`);
  if (r.after.h1 !== 1) findings.push(`🟠 ${where}: ${r.after.h1} <h1> elements`);
  if (r.after.imgNoAlt > 0) findings.push(`🟠 ${where}: ${r.after.imgNoAlt} images without alt`);
  if (!r.after.description) findings.push(`🟠 ${where}: no meta description`);
  if (r.after.noindex && !r.before.noindex) findings.push(`🟡 ${where}: now noindex (intended?)`);
  if (r.before.noindex && !r.after.noindex) findings.push(`🟡 ${where}: noindex removed (intended?)`);
  if (r.after.kb > r.before.kb * 1.25 && r.after.kb - r.before.kb > 100) findings.push(`🟡 ${where}: page weight ${r.before.kb} → ${r.after.kb} KB`);
  if (r.after.lcpMs > 2500) findings.push(`🟡 ${where}: LCP ${r.after.lcpMs} ms`);
}
// Group the same finding across views: "`/a` (desktop/light, mobile/dark): …"
const grouped = new Map();
for (const f of findings) {
  const m = f.match(/^(\S+) `([^`]+)` \(([^)]+)\): (.*)$/);
  if (!m) { grouped.set(f, null); continue; }
  const k = `${m[1]}|${m[2]}|${m[4]}`;
  if (!grouped.has(k)) grouped.set(k, []);
  grouped.get(k).push(m[3]);
}
const uniq = [...grouped].map(([k, views]) => {
  if (!views) return k;
  const [icon, path, msg] = k.split('|');
  const all = VIEWPORTS.length * THEMES.length;
  return `${icon} \`${path}\` (${views.length === all ? 'all views' : views.join(', ')}): ${msg}`;
});

// ---------- report ----------------------------------------------------------------------
const fmtDelta = (a, b, unit = '', lowerIsBetter = true) => {
  if (a == null || b == null) return '–';
  const d = b - a;
  const good = lowerIsBetter ? d < 0 : d > 0;
  const sign = d > 0 ? '+' : '';
  return `${a}${unit} → ${b}${unit}` + (d ? ` <span class="${good ? 'good' : 'bad'}">(${sign}${d}${unit})</span>` : '');
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const totals = side => rows.filter(r => r.theme === THEMES[0]).reduce((s, r) => s + (r[side].kb || 0), 0);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(LABEL)}: before / after</title>
<style>
:root{--paper:#f4f0e8;--ink:#1d1b18;--ink2:#5c574f;--rule:#d8d0c2;--accent:#c4532f;--good:#2d6b4f;--bad:#b3261e}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header{padding:40px 5vw 24px;border-bottom:1px solid var(--rule)}h1{font:400 44px/1.05 Georgia,serif;margin:0 0 8px}
.meta{color:var(--ink2);font-size:13px}main{padding:24px 5vw 80px}
.findings{background:#fff;border:1px solid var(--rule);padding:16px 20px;margin:0 0 32px}.findings li{margin:4px 0}
nav.toc{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 32px}nav.toc a{font-size:12px;padding:4px 8px;border:1px solid var(--rule);text-decoration:none;color:var(--ink)}
section{margin:0 0 56px;border-top:1px solid var(--ink);padding-top:16px}h2{font:400 26px Georgia,serif;margin:0 0 4px}
table{border-collapse:collapse;font-size:13px;margin:12px 0}td,th{padding:4px 12px 4px 0;text-align:left;border-bottom:1px solid var(--rule)}
.good{color:var(--good)}.bad{color:var(--bad)}
.cmp{position:relative;max-height:80vh;overflow:auto;border:1px solid var(--rule);background:#fff}
.cmp .wrap{position:relative;display:inline-block}.cmp img{display:block;max-width:none}
.cmp .after{position:absolute;inset:0;overflow:hidden;width:50%;border-right:2px solid var(--accent)}
.controls{display:flex;gap:16px;align-items:center;margin:8px 0;font-size:13px}.controls input[type=range]{width:240px}
.tabs button{font:inherit;font-size:12px;padding:4px 10px;border:1px solid var(--rule);background:transparent;cursor:pointer}.tabs button[aria-pressed=true]{background:var(--ink);color:var(--paper)}
details{margin-top:8px;font-size:13px}code{font-size:12px}
</style></head><body>
<header><p class="meta">Before / after report</p><h1>${esc(LABEL)}</h1>
<p class="meta">Before: <code>${esc(BEFORE)}</code> · After: <code>${esc(AFTER)}</code> · ${new Date().toLocaleString()}<br>
${rows.length} captures · total weight (${THEMES[0]}): ${totals('before')} KB → ${totals('after')} KB</p></header>
<main>
<div class="findings"><strong>Findings</strong>${uniq.length ? `<ul>${uniq.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p>No regressions detected by the automatic checks.</p>'}</div>
<nav class="toc">${rows.map(r => `<a href="#${r.key}">${esc(r.path)} · ${r.vp} · ${r.theme} · ${r.diffPct ?? '?'}%</a>`).join('')}</nav>
${rows.map(r => `<section id="${r.key}">
<h2>${esc(r.path)} <span class="meta">${r.vp} · ${r.theme} · ${r.diffPct ?? '?'}% of pixels changed</span></h2>
<table><tr><th></th><th>before → after</th></tr>
<tr><td>Title</td><td>${esc(r.before.title)} → ${esc(r.after.title)}</td></tr>
<tr><td>Weight</td><td>${fmtDelta(r.before.kb, r.after.kb, ' KB')}</td></tr>
<tr><td>Requests</td><td>${fmtDelta(r.before.requests, r.after.requests)}</td></tr>
<tr><td>LCP</td><td>${fmtDelta(r.before.lcpMs, r.after.lcpMs, ' ms')}</td></tr>
<tr><td>Console errors</td><td>${fmtDelta(r.before.consoleErrors?.length, r.after.consoleErrors?.length)}</td></tr>
<tr><td>Failed requests</td><td>${fmtDelta(r.before.failed?.length, r.after.failed?.length)}</td></tr>
<tr><td>Images without alt</td><td>${fmtDelta(r.before.imgNoAlt, r.after.imgNoAlt)}</td></tr>
<tr><td>Page height</td><td>${fmtDelta(r.before.height, r.after.height, ' px', false)}</td></tr></table>
<div class="controls tabs" data-for="${r.key}"><button aria-pressed="true" data-mode="slider">Slider</button><button aria-pressed="false" data-mode="before">Before</button><button aria-pressed="false" data-mode="after">After</button><button aria-pressed="false" data-mode="diff">Diff</button>
<label>Split <input type="range" min="0" max="100" value="50" data-split="${r.key}"></label></div>
<div class="cmp" id="cmp-${r.key}"><div class="wrap">
<img class="base" src="shots/${r.key}__before.png" alt="before" loading="lazy">
<div class="after"><img src="shots/${r.key}__after.png" alt="after" loading="lazy"></div></div></div>
${(r.after.consoleErrors?.length || r.after.failed?.length) ? `<details><summary>Errors on the new site</summary><pre>${esc([...r.after.consoleErrors, ...r.after.failed].join('\n'))}</pre></details>` : ''}
</section>`).join('')}
</main>
<script>
document.querySelectorAll('[data-split]').forEach(inp => inp.addEventListener('input', () => {
  document.querySelector('#cmp-' + inp.dataset.split + ' .after').style.width = inp.value + '%';
}));
document.querySelectorAll('.tabs').forEach(t => t.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  t.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  const box = document.getElementById('cmp-' + t.dataset.for);
  const base = box.querySelector('.base'), after = box.querySelector('.after'), key = t.dataset.for;
  const m = b.dataset.mode;
  base.src = 'shots/' + key + (m === 'diff' ? '__diff.png' : m === 'after' ? '__after.png' : '__before.png');
  after.style.display = m === 'slider' ? '' : 'none';
}));
</script></body></html>`;
writeFileSync(join(OUT, 'report.html'), html);

const md = [
  `# ${LABEL}: before / after`,
  '',
  `Before: ${BEFORE} · After: ${AFTER}`,
  '',
  `| Page | View | Pixels changed | Weight (KB) | LCP (ms) | Console errors |`,
  `|---|---|---|---|---|---|`,
  ...rows.map(r => `| \`${r.path}\` | ${r.vp}/${r.theme} | ${r.diffPct ?? '?'}% | ${r.before.kb ?? '–'} → ${r.after.kb ?? '–'} | ${r.before.lcpMs ?? '–'} → ${r.after.lcpMs ?? '–'} | ${r.before.consoleErrors?.length ?? '–'} → ${r.after.consoleErrors?.length ?? '–'} |`),
  '',
  '## Findings',
  '',
  ...(uniq.length ? uniq.map(f => `- ${f}`) : ['- No regressions detected by the automatic checks.']),
  '',
].join('\n');
writeFileSync(join(OUT, 'summary.md'), md);
console.log(`compare: wrote ${join(OUT, 'report.html')} and summary.md (${uniq.length} findings)`);
