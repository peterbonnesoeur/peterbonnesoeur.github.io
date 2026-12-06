#!/usr/bin/env node
// Pull the public post list of my Substack into src/data/substack.json.
// Run by .github/workflows/substack.yml once a week, or by hand: node scripts/fetch-substack.mjs
//
// Early stopping: the first request asks for the newest few posts only. If the newest
// post and its last edit are what the file already holds, the script stops there:
// no further requests, no write, and `changed=false` for the workflow, which then skips
// the commit and the deploy. A failed or empty answer never overwrites the file.
//
// Only what Substack already shows publicly is kept: title, subtitle, link, date,
// reading time and the opening lines (the free preview Substack shows anyway). Paid or draft posts and stubs are left out.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const USER_ID = 261431835; // substack.com/@maximebonnesoeur
const OUT = new URL('../src/data/substack.json', import.meta.url);
const API = 'https://substack.com/api/v1/profile/posts';
const PAGE = 50;
const MIN_WORDS = 150; // "Coming soon" and other stubs

const output = (k, v) => {
  console.log(`${k}=${v}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
};

async function page(limit, cursor) {
  const url = `${API}?profile_user_id=${USER_ID}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'personal-site-build' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Substack answered ${res.status}`);
  return res.json();
}

// Only https links ever reach an href on the site
const safeUrl = u => typeof u === 'string' && /^https:\/\//.test(u);
const keep = p => safeUrl(p.canonical_url) && p.audience === 'everyone' && p.type === 'newsletter' && !p.is_draft && (p.wordcount ?? 0) >= MIN_WORDS;
// The first sentences of the essay, cut at a sentence end: the opening of the letter on the desk
const opening = (text = '', max = 300) => {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 80 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
};
const shape = p => ({
  id: p.id,
  title: p.title,
  subtitle: p.subtitle || '',
  url: p.canonical_url,
  date: String(p.post_date).slice(0, 10),
  minutes: Math.max(1, Math.round((p.wordcount ?? 0) / 230)),
  opening: opening(p.truncated_body_text),
  updated: p.updated_at || p.post_date,
});

let current = { posts: [] };
try { current = JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* first run */ }
const stamp = ps => ps.map(p => `${p.id}@${p.updated}`).join('|');

try {
  // 1. the newest few: enough to tell whether anything moved
  const head = await page(5);
  const newest = (head.posts ?? []).filter(keep).map(shape);
  if (!newest.length) { console.warn('No public posts in the answer, keeping the file as it is'); output('changed', 'false'); process.exit(0); }
  if (stamp(newest) === stamp(current.posts.slice(0, newest.length)) && !process.argv.includes('--force')) {
    console.log(`Up to date: newest is "${newest[0].title}" (${newest[0].date})`);
    output('changed', 'false');
    process.exit(0);
  }

  // 2. something is new or edited: read the whole list
  const all = [];
  let cursor;
  for (let i = 0; i < 20; i++) {
    const d = await page(PAGE, cursor);
    all.push(...(d.posts ?? []));
    cursor = d.nextCursor;
    if (!cursor || !(d.posts ?? []).length) break;
  }
  const posts = all.filter(keep).map(shape).sort((a, b) => b.date.localeCompare(a.date));
  if (posts.length < current.posts.length / 2) throw new Error(`Only ${posts.length} posts, had ${current.posts.length}: not overwriting`);

  writeFileSync(OUT, JSON.stringify({ profile: 'https://substack.com/@maximebonnesoeur', publication: 'https://maximebonnesoeur.substack.com', posts }, null, 2) + '\n');
  console.log(`Wrote ${posts.length} posts, newest "${posts[0].title}"`);
  output('changed', 'true');
  output('newest', posts[0].title.replace(/[\r\n"'`$]/g, ' ').slice(0, 80));
} catch (err) {
  // never break the site over a feed: keep what we have
  console.warn(`Substack fetch failed (${err.message}), keeping the file as it is`);
  output('changed', 'false');
}
