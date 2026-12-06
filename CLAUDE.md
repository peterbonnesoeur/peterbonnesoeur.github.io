# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Maxime Bonnesoeur's personal portfolio — built with Astro 5, Tailwind CSS v4, and MDX. Deployed to GitHub Pages at `www.maximebonnesoeur.ovh`.

## Commands

```bash
npm run dev      # Start dev server (copies tool libraries to public/vendor first)
npm run build    # Build static site to dist/
npm run preview  # Preview built site locally
python3 scripts/build-terrain.py <tile_dir>   # rebuild the Zürich heightmap (rarely)
python3 scripts/build-runs.py <runs.json>     # redraw Strava runs (see docs/strava.md)
python3 scripts/build-route.py                # redraw the home route
node scripts/fetch-substack.mjs               # refresh src/data/substack.json (weekly by .github/workflows/substack.yml; --force to rewrite)
```

Before/after check for a release: `.claude/skills/before-after-release/` (SKILL.md + compare.mjs).

Push to `main` triggers automatic GitHub Actions deploy.

## Architecture

- **Static-only output** — no SSR, no server endpoints (`output: 'static'` in `astro.config.mjs`)
- **No JS frameworks** — vanilla JS/TS. New code uses bundled `<script>` blocks (typed, minified); older components still use `<script is:inline>`
- **Tailwind v4** loaded via `@tailwindcss/vite` Vite plugin, NOT PostCSS
- **Content Collections** for blog (MDX) and projects (Markdown), schemas defined with Zod in `src/content.config.ts`
- **Dark mode** via `html.dark` class, toggled by `ThemeToggle.astro`, persisted in `localStorage`
- **Map Room journey** (`MapRoom.astro` + `src/scripts/map-room/`): raw WebGL2 relief of Zürich. The hero draws it in stages as you scroll (contours → shading → hachures/lake → lift into a 3D model → marked route). Then it docks, driven by scroll (`dockWindow()` in `map-room.ts`): on desktop into the left 44 % beside the text column, on phones into a strip under the nav whose lower edge rides the top of the incoming page. The canvas never resizes: a `clip-path` on `.map-fixed` plus an off-axis projection draw only the window (`html[data-docking]`, `[data-docked]`, `--dock`, `--strip-bottom`). Docked, the camera flies between `[data-cam]` anchors (base camp, career stops `wp:N`, ridge, the reading hut, Felsenegg); `[data-dusk]` (the hut) turns the map to night while it is on screen. Content sits on `.sheet` paper panels. Renders only on change (0 fps at rest). No WebGL → poster + `html.no-journey`; reduced motion → static. The A/B/C layout review is closed: see `docs/proposals.md`
- Overlays placed from the 3D projection: map labels, career signposts, the walker (a white-red-white blaze), the leader line, and the trail index (built from `[data-stop]` anchors with ids; on phones a "current stop" plate on the map strip that opens the list)
- Home route: `terrain.json` `route` from `scripts/build-route.py` (hand-placed HB → Uto Kulm → Felsenegg, ridge snapped to the crest; not GPS), marked the Swiss way: yellow (Wanderweg) to Triemli, white-red-white (Bergwanderweg) up the hill
- Terrain data: `public/terrain/zurich-dem.png` (heights in R/G, lake signed distance in B) + `src/data/terrain.json` (bounds, labels, route, Strava summary). Strava runs: `public/terrain/zurich-runs.bin` (line geometry, privacy-trimmed, no dates), drawn in lake-ink blue as "nerves" that fire one after another; never commit raw runs
- Fonts are self-hosted via `@fontsource` (Instrument Serif, Inter Variable, JetBrains Mono); tool libraries (pdf.js 3.11.174, ExcelJS 4.4.0, marked) are copied from `node_modules` to `public/vendor` by `scripts/copy-vendor.mjs`: no CDN

- `/blog/` is the essay archive: Substack essays (out-links) and posts from `src/content/blog`, newest first; not in the nav (the hut links to it)

## Key Files

| What | Where |
|---|---|
| Global styles & color tokens | `src/styles/global.css` |
| Base HTML layout (meta, nav, footer, scroll reveal) | `src/layouts/BaseLayout.astro` |
| Homepage composition | `src/pages/index.astro` |
| Career data (single source of truth) | `src/data/resume.json` |
| Content schemas | `src/content.config.ts` (glob loaders) |
| Map Room renderer | `src/scripts/map-room/map-room.ts`, `shaders.ts` |

## Components

Each homepage section is a standalone `.astro` component in `src/components/`:
- `MapRoom.astro` — the hero (title cartouche, stage legend) plus the fixed map layer and trail index
- `Nav.astro` — top bar (About, Experience, Projects, Hut → `/#hut`, Tools, Contact); on phones a full-screen menu sheet kept outside `<nav>` (the bar's backdrop blur would trap a fixed child)
- `About.astro` — "Base Camp": photo card (click easter egg), facts
- `ElevationTimeline.astro` — "The Ascent": one stop per role (crux card tied to a signpost on the slope), then "Roles in brief" (1–2 outcomes visible, rest behind "more"); reads `resume.json` (`crux`, `show`), bold via `renderBold()`
- `Projects.astro` — "Summit register" as a Swiss signpost: one yellow arm per entry (tip white-red-white = publication, white-blue-white = certificate), the open entry beside the post (inline on phones); filterable by `category`
- `ReadingHut.astro` — "The reading hut", a rest stop: always-evening wooden room; a bookcase of graded books (`src/data/hut.json`, validated by `src/data/hut.ts`, grade `?` = not written up yet; spines are laid out from the title so any title fits) and a writing desk where the essays are letters: the newest open on paper with its first lines (`opening`), the others as envelopes that open on the desk (`src/data/substack.json`, refreshed weekly by `.github/workflows/substack.yml`, which stops early when nothing is new)
- `Contact.astro` — "Gipfelbuch" summit book; the form opens a prefilled mailto
- `SectionSign.astro` — yellow signpost section header; `TopoDivider.astro` — red-white-red trail blaze divider
- `Terminal.astro` — hidden terminal overlay (backtick key)
- `KonamiEgg.astro` — Konami code trail mode easter egg

## Adding a book to the hut

Append `{ "title": "…", "author": "…" }` to `books` in `src/data/hut.json`. Everything else is optional: `grade` (A+/A/B/C/?, default ?; A+ = changed how I see things), `status` (read/rereading/reading/next), `spine` colour (picked so neighbours differ), `year`, `kind`, `hook`, `take`, `stuck[]`, `essays[]` (Substack slugs). `npm run build` fails with the book and field named on a typo or unknown key; an unknown essay slug is skipped with a warning.

## Resume / Career Data

`src/data/resume.json` has four top-level arrays: `experience[]`, `education[]`, `academic[]`, `publications[]`.

Each `experience`/`education` entry needs:
- `sortYear` — chronological position on the elevation chart
- `elevation` — Y-axis position on SVG (arbitrary scale, higher = more senior)
- `type` — `"work"` or `"education"` for color coding
- `bullets[]` / `description` — support `**bold**` markdown syntax (rendered by `renderBold()`)

## Content Collections

**Blog** (`src/content/blog/*.mdx`):
```yaml
title: "Post Title"
description: "Summary"
date: 2026-03-05
tags: ["AI", "Tutorial"]
draft: false
```

**Projects** (`src/content/projects/*.md`):
```yaml
title: "Project Name"
description: "Short description"
image: "../../assets/projects/filename.png"  # optional, optimised by astro:assets
imageUrl: "/assets/img/projects/x.webp"      # optional, served as-is (animated images)
url: "https://..."                           # optional
github: "https://github.com/..."             # optional
tags: ["Tag1", "Tag2"]
category: "project"  # or: education, publication, certification
featured: false
order: 7             # lower = appears first
```

## Design System: "Map Room"

A Swiss survey sheet: paper, ink, contour brown, lake blue, trail-blaze red, signpost yellow.
Design rationale: `docs/revamp-assessment.md`. All tokens in `src/styles/global.css` `@theme`:
- **Backgrounds**: `parchment` (light) / `night` (dark, "read by headlamp")
- **Cards**: `warm-white` / `campfire`, borders `stone` / `campfire-border` (square corners, hairlines)
- **Text**: `slate` / `moonstone` (ink), `graphite` / `dim` (secondary); `pencil` for decoration only
- **Accents**: `trail-orange` (text-safe links, 4.7:1), `trail-bright` (fills), `ridge-red` (blaze), `signal` (signpost yellow), `alpine` (white-blue-white alpine route), `forest-green` (education), `topo-blue` / `lake` (water)
- **Fonts**: `Instrument Serif` (headings, `font-heading`), `Inter Variable` (body), `JetBrains Mono` (numbers, metadata)
- **Motion**: one curve, `var(--ease-trail)`; everything respects `prefers-reduced-motion`

Conventions:
- Every homepage section: `<TopoDivider />` then `<SectionSign waypoint place time title />`, on a `.sheet`
- Swiss route marking only, no gold: yellow = hiking trail / signposts / where you are; white-red-white = mountain trail (route on the hill, crux cards, publications); white-blue-white = alpine (certificates)
- SEO: `BaseLayout` sets canonical, Open Graph/Twitter (`public/og.jpg`), theme colour and optional JSON-LD (Person on the homepage); `src/pages/sitemap.xml.ts` lists public pages only; `public/robots.txt`
- Section wrapper: `max-w-6xl mx-auto px-6 py-24`; sections get `aria-labelledby`
- Card pattern: `bg-warm-white dark:bg-campfire border border-stone dark:border-campfire-border`
- Uppercase tracked labels: `.eyebrow` utility
- Scroll reveal is opt-out (`data-no-reveal`) and only hides content once JS has run (`html.js`)

## Hidden features — Do Not Remove

1. Profile photo click escalation (About section)
2. Terminal overlay (backtick key); `famille` lists the family tools
3. Konami code trail mode (renames nav, shoe confetti, Map Room switches to headlamp mode via the `trailmode` event)
4. Summit treasure hunt — 5 hidden `▲` markers with `data-summit` (1 About, 2 Contact, 3 /tools, 4 /coffee, 5 footer), progress in `localStorage`
5. `/coffee` hidden page
6. 404 Toilet Radar canvas mini-game
7. Family tools for my mother (`/tools/livraisons-pdf`, `/tools/commandes-expediees`): unlisted from /tools, `noindex`, URLs must never change. Fully client-side (no upload). French UI.
