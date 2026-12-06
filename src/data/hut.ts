/**
 * The reading hut's shelf, read from hut.json and checked at build time.
 *
 * Adding a book: append an object to "books" in hut.json. Only "title" and "author" are
 * required; everything else has a default (grade "?", status "read", a spine colour picked
 * so neighbours differ, empty hook/take/stuck/essays). A typo in a grade, status or colour,
 * an unknown field or a duplicate title fails the build with a message naming the book.
 * The spine is laid out from the title (see spineLayout), so any title fits.
 */
import { z } from 'astro/zod';
import raw from './hut.json';
import substack from './substack.json';

export const SPINES = ['ridge', 'alpine', 'signal', 'lake', 'forest'] as const;
export const GRADES = { 'A+': 'Changed how I see things', A: 'Carry it up the hill', B: 'Read it at the hut', C: 'Leave it at the bottom', '?': 'Not graded yet' } as const;
export const STATUS = { read: 'Read', rereading: 'Read · going over it again', reading: 'On the table', next: 'Next up' } as const;

const Book = z.object({
  title: z.string().trim().min(1),
  author: z.string().trim().min(1),
  grade: z.enum(['A+', 'A', 'B', 'C', '?']).default('?'),
  status: z.enum(['read', 'rereading', 'reading', 'next']).default('read'),
  spine: z.enum(SPINES).optional(),
  year: z.number().int().nullable().optional(),
  kind: z.string().optional(),
  hook: z.string().default(''),
  take: z.string().default(''),
  stuck: z.array(z.string()).default([]),
  essays: z.array(z.string()).default([]),
}).strict();

const Hut = z.object({
  _note: z.string().optional(),
  lamp: z.string().optional(),
  houseRules: z.array(z.string()).default([]),
  books: z.array(Book).min(1),
}).strict();

const parsed = Hut.safeParse(raw);
if (!parsed.success) {
  const lines = parsed.error.issues.map(i => {
    const [k, n] = i.path;
    const where = k === 'books' && typeof n === 'number' ? `book ${n + 1} ("${(raw as any).books?.[n]?.title ?? '?'}")${i.path.length > 2 ? ` → ${i.path.slice(2).join('.')}` : ''}` : i.path.join('.') || 'hut.json';
    return `  - ${where}: ${i.message}`;
  });
  throw new Error(`src/data/hut.json is not valid:\n${lines.join('\n')}`);
}
const data = parsed.data;

const seen = new Set<string>();
for (const b of data.books) {
  if (seen.has(b.title)) throw new Error(`src/data/hut.json: "${b.title}" is on the shelf twice`);
  seen.add(b.title);
}

// Essays are Substack slugs (the part after /p/). An unknown one is dropped with a warning,
// so a renamed post never breaks the build.
const slugs = new Set(substack.posts.map(p => p.url.split('/p/')[1]));
for (const b of data.books) for (const s of b.essays) {
  if (!slugs.has(s)) console.warn(`[hut] "${b.title}": no essay with slug "${s}" in substack.json; skipped`);
}

// A spine colour for books without one: stable per title, never the same as its left neighbour
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
let prev = '';
export const books = data.books.map(b => {
  let spine: string = b.spine ?? SPINES[hash(b.title) % SPINES.length];
  if (!b.spine && spine === prev) spine = SPINES[(SPINES.indexOf(spine as any) + 1) % SPINES.length];
  prev = spine;
  return { ...b, spine, essays: b.essays.filter(s => slugs.has(s)) };
});
export type ShelfBook = (typeof books)[number];

export const houseRules = data.houseRules;
export const lampIndex = Math.max(0, books.findIndex(b => b.title === data.lamp));
export const lamp = books[lampIndex];

/**
 * Lay a spine out like a real book. Height and thickness vary along the shelf; the title is
 * fitted between the head band and the author: the fewest lines (1–3) that keep it at 14px or
 * more, growing the book up to the shelf's height before shrinking the type. Instrument Serif
 * measures 0.32–0.43 em per character; 0.44 keeps a margin.
 */
const EM = 0.44, MONO = 6.4, FIXED = 76, MAXH = 226;
const baseH = [208, 192, 218, 186, 202, 214, 194, 206, 222, 188, 212];
const thick = [4, 0, 8, 2, 6, 3, 9, 1, 5, 7, 2];
const surname = (a: string) => a.split(/ & | and /)[0].trim().split(' ').slice(-1)[0];
const split = (t: string, n: number): string[] => {
  const w = t.split(' ');
  if (n === 1 || w.length < n) return [t];
  let best: string[] = [t], score = Infinity;
  for (let k = 1; k <= w.length - n + 1; k++) {
    const cand = [w.slice(0, k).join(' '), ...split(w.slice(k).join(' '), n - 1)];
    const m = Math.max(...cand.map(l => l.length));
    if (cand.length === n && m < score) { score = m; best = cand; }
  }
  return best;
};
export function spineLayout(b: ShelfBook, i: number) {
  const author = surname(b.author).toUpperCase().slice(0, 14);
  const label = i % 3 === 1;
  const room = FIXED + author.length * MONO + (label ? 18 : 0);
  const base = baseH[i % baseH.length];
  let pick = { lines: [b.title], fs: 0, H: base };
  for (const n of [1, 2, 3]) {
    const lines = split(b.title, n), longest = Math.max(...lines.map(l => l.length));
    const H = Math.min(MAXH, Math.max(base, Math.ceil(room + longest * EM * (n === 1 ? 15 : 14))));
    const fs = Math.min(n === 1 ? 19 : 17, (H - room) / (longest * EM));
    if (fs > pick.fs) pick = { lines, fs, H };
    if (fs >= (n === 1 ? 15 : 14)) break;
  }
  const fs = Math.max(10, Math.floor(pick.fs * 2) / 2);
  const w = Math.round(fs * 1.1 * pick.lines.length + 26 + (label ? 10 : 0) + thick[i % thick.length]);
  return { author, lines: pick.lines, fs, H: pick.H, w: Math.max(44, w), label };
}
