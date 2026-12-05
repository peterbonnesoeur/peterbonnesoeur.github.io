# Website revamp: code assessment and design space

_December 2026. Branch `claude/peterbonnesoeur-website-revamp-wkgi14`._

## 1. Where the site stands today

Astro 5 static site, Tailwind v4, no JS framework, 10 pages, builds in ~1.4 s.
The bones are good: a single source of truth for the career data
(`src/data/resume.json`), content collections for blog and projects, and a
clear outdoor/trail identity (topo lines, elevation chart, summit hunt).

### What to keep as-is (the "contract")

| Thing | Where | Why it must survive |
|---|---|---|
| Livraisons PDF → Excel | `/tools/livraisons-pdf` | Your mom uses it. URL must not change (bookmarks). |
| Commandes expédiées → Excel | `/tools/commandes-expediees` | Same. |
| Markdown / Notion → LinkedIn | `/tools/*-to-linkedin` | Public tools, possibly linked from posts. |
| Easter eggs | see CLAUDE.md | Photo click escalation, backtick terminal, Konami trail mode, 5 summit markers, `/coffee`, 404 Toilet Radar. |
| `resume.json` as data source | `src/data/` | Feeds the timeline; the new design should read the same file. |
| Static GitHub Pages deploy | `.github/workflows/deploy.yml` | Free, works, custom domain. |

Both family tools run **entirely in the browser** (pdf.js reads the PDF, ExcelJS writes the
file, nothing is uploaded). That is the right design for business documents; keep it.

### Findings, ranked

**Bugs**

1. **The summit hunt cannot be completed.** Marker #5 in `Footer.astro` has the Tailwind
   class `hidden` (`display:none`), so nobody can ever click it. Max reachable is 4/5.
2. **Konami trail mode renames the wrong label.** `KonamiEgg.astro` maps `'Work'`, but the
   nav label is `'Experience'`, so that link never becomes "The Ascent".

**Performance (the biggest win available)**

3. **19 MB of images in `public/`**, served untouched: `basketball.png` 8.1 MB,
   `profile.png` 4.5 MB (displayed at 256 px), `facemask.gif` 4.1 MB. The homepage alone
   pulls the 4.5 MB portrait. Moving them to `src/assets` + `astro:assets` `<Image>`
   (AVIF/WebP, sized) should cut page weight by >95%.
4. **Third-party runtime dependencies**: Google Fonts, and pdf.js / ExcelJS / marked from
   jsDelivr, unpinned for `marked`. If the CDN is down or blocked (some corporate
   networks), your mom's tool breaks. Self-host via npm + Vite bundling, pin versions.
5. **Build-time fetch to Open-Meteo** in `Hero.astro` for Zürich's elevation. It is a
   constant (408 m); the fetch only adds a network failure mode to every build.

**Maintainability**

6. **The two family tools are ~1,350 lines of near-duplicate inline JS** (`handleFile`,
   `parsePdf`, `groupByLine`, `renderRows`, `buildRowTr`, `buildExcel`, filename helpers),
   each in an `is:inline` script, so no types, no bundling, no tests. Same for the two
   LinkedIn tools (85-line diff between them). Extract a small shared module
   (`src/lib/pdf-table/`: PDF → positioned text lines → column assignment; `src/lib/xlsx/`:
   styled workbook writer) and keep only the per-format column rules in each page. Add
   2–3 fixture PDFs + a Vitest test per format: the column-detection logic has already
   needed three fix commits.
7. **Dead code**: `Skills.astro` (183 lines) is imported nowhere.
8. **Content collections use the legacy `type: 'content'` API**; Astro 5 wants `loader: glob(...)`.
   Low priority, but do it during the rewrite.
9. **Hard-coded copy inside components** (`FeaturedWork.astro` cards, `Hero.astro` trail
   markers, `About.astro` facts) duplicates what `resume.json` already holds. Move it to
   data so the new UI is a pure renderer.

**Accessibility**

10. **No `prefers-reduced-motion` handling anywhere**, and every `<section>` starts at
    `opacity:0` via JS, so content is invisible if the script fails. The new design will
    have far more motion, so this has to be designed in from day one.
11. Filter buttons have no `aria-pressed`; the terminal overlay is not a dialog (no focus trap,
    no `role="dialog"`); the editable tables in the family tools have no keyboard model.

## 2. The inspiration: what StyleFeatures actually is

[socialacolyte.github.io/stylefeatures](https://socialacolyte.github.io/stylefeatures) is a
catalogue of **116 interface pieces** (built 7 Nov 2026), MIT-licensed code, each a
standalone folder with no build step. Its core idea:

> **Take a real, historical, physical object and make it a working piece of UI.**
> A toggle is a Persian pen box whose tray slides out. A progress bar is a steel chisel
> being tempered. Pagination is a Senet board. A loader is an engraved Hohmann transfer orbit.

The catalogue in groups:

| Group | Count | What it does | Examples |
|---|---|---|---|
| Images & materials | 14 | Artwork you look _into_, mostly WebGL shaders after Evan Wallace | `gold-ground` (glinting mosaic), `raking-light`, `loupe`, `ripple-pool`, `candle-light`, `excavation` |
| Objects you handle | 6 | Physics: pull, throw, crack | `kintsugi`, `moodboard` (tldraw-like board), `specimen-tray`, `page-turn` |
| Buttons & controls | 24 | Real objects as form controls | `telegraph-key` (Send), `hohmann-button`, `elephant-clock` (countdown), `jubako` (tabs), `senet` (pagination), `badbezan` (range) |
| Type & text | 9 | Text layout as material, built on Cheng Lou's _pretext_ | `pretext-calligram` (text in a vase), `pretext-burn`, `pretext-weathering`, `stitch-type` |
| Nature / watercolour / Renaissance / biodiversity | ~25 | **"Painted in front of you as you scroll, in the order it was made"** | `wet-on-wet` (Homer: pencil → washes → blooms), `woodblock-print` (block by block), `branch-growth`, `meander` (Fisk's river maps) |
| Demo sites | 18 | A fake cursor plays your product like a film (`tour.js`) | `terminal`, `split`, `agentic`, `versus`, `scrub`, `deck` |
| Personal sites | 10 | Whole-site templates | `portfolio` (shelf of spines), `cv` (folding sheet), `scholar` (site as a paper), `changelog` (life as release notes), `canvas` |

**Its visual language:** warm paper (`#f3f0e8`), near-black ink, one terracotta accent
(`#c96f4a`), Cormorant Garamond + Inter, hairline rules, uppercase tracked eyebrows,
a single easing curve (`cubic-bezier(.2,.7,.2,1)`). Motion is slow and physical. Sound is
opt-in. Every piece credits its sources and ships a still fallback.

**Notable discipline worth copying:** the render loop runs only while something moves
("0 frames/s at rest"), heavy pieces start on `IntersectionObserver`, and every artwork is
public domain / CC0 with a credits file.

**Coincidence worth exploiting:** your current palette (parchment `#FAF6F1`, trail-orange
`#E8764B`) is already almost the same paper-and-terracotta world. The revamp does not need
a new colour identity; it needs a new **interaction** identity.

## 3. Design space

StyleFeatures' recipe is _a real artefact from your own world, made interactive_. So the
question is: which artefacts belong to Maxime? Trail running, Swiss mountains, Zürich,
EPFL robotics, AI engineering, coffee, a toilet finder. Four directions:

### A. The Map Room (Swiss cartography) ★ recommended

The site is a Swiss relief map being made in front of you, in the cartographer's order.

- **Hero:** a real 3D terrain (open swissALTI3D elevation data, free since 2021) rendered in
  WebGL with a hand-painted relief-shading shader: on scroll the map builds up as
  contour lines → hachures → hillshade wash → lake blue → lettering → your trail in red.
  Exactly the `wet-on-wet` / `woodblock-print` mechanic, applied to cartography.
- **Career = the route.** `resume.json` already has `elevation` and `sortYear`: turn the SVG
  elevation chart into a real line across the terrain; each role is a waypoint, scroll flies
  the camera along it (the `scrub` pattern). The 2D profile stays as the accessible version.
- **Navigation = yellow hiking signposts** ("Projects · 4 min", "Tools · 7 min" reading time),
  section breaks = red-white-red trail blazes (replaces `TopoDivider`).
- **Projects = summit register / gear shed drawer** (`specimen-tray` mechanic: a drawer that
  slides out, items with weight, tags that swing).
- **Contact = the Gipfelbuch** (summit logbook): sign it with an `ink-pad`-style pen field.
- **Easter eggs fit natively:** the 5 summit markers become cairns on the 3D map; Konami
  trail mode switches the map to night/headlamp mode.
- Public-domain sources: Dufour map (1845–65) and Siegfried map hachures for texture
  references; swissALTI3D / SRTM for geometry. Avoid copying Imhof's own plates (still in
  copyright) or any swisstopo branding: do the _technique_, not the artwork.

### B. The Lab Notebook (robotics + research)

The site as an EPFL engineering notebook / paper, after the `scholar` template: name as
title, bio as abstract, ICRA paper opens to its key figure, projects as numbered figures
with `raking-light` blueprint relighting, robot-arm technical drawings that ink themselves
in. Strong for credibility, weaker on personality; best as the styling of `/blog`.

### C. The Agent Console (AI engineer)

Lead with the work: the `agentic` / `split` / `terminal` demo-film patterns show Toilet Radar,
the LinkedIn tools and the PDF extractor _running_ (a fake cursor drops a PDF, the table
fills, the Excel downloads). Great for the Tools page and for project detail pages, too
"product launch" for a homepage.

### D. Changelog of a life

The `changelog` template: "now" at the top, then your life as release notes
(`v2026.1 · joined Synthex as founding Lead AI Engineer`) with a year rail. Cheap to build,
very developer-native, but generic: many people will have this site.

### Recommendation: A as the spine, B and C as rooms

- **Home** = The Map Room (A), the only place with heavy 3D.
- **Projects / blog** = lab-notebook typography (B): fast, readable, printable.
- **Tools** = demo-film cards (C): each tool card plays a 6-second silent tour on hover.
  The family tools get the same refresh but stay **unlisted** (not on the public Tools page,
  same URLs, `noindex`), reachable from a hidden link (e.g. a terminal command `famille`).

## 4. 3D in the browser: options and budget

| Option | Size (gzip) | Good for | Verdict |
|---|---|---|---|
| CSS 3D + SVG | 0 | Signposts, drawer, cards | Use for all UI pieces |
| Canvas 2D | 0 | Hachures, ink, particles | Use for drawing-order effects |
| Raw WebGL2 / [OGL](https://github.com/oframe/ogl) | 0 / ~15 KB | One terrain mesh + custom shader | **Recommended for the hero** |
| Three.js | ~150–170 KB | GLTF models, many objects, post-processing | Only if we add modelled objects (summit cross, gear) |
| WebGPU | 0 | Compute (e.g. erosion sim) | Not yet: Safari/iOS coverage is still the risk |

Rules for the 3D layer:

- **One canvas, one scene,** lazy-started by `IntersectionObserver`, paused off-screen,
  0 fps at rest.
- **Poster first:** a pre-rendered AVIF of the finished map is the LCP image; WebGL fades in
  over it. No WebGL / `prefers-reduced-motion` / `saveData` → the poster and the 2D profile
  are the whole experience, and nothing is lost.
- **Budget:** homepage ≤ 300 KB JS+CSS gzip before the terrain tile, terrain heightmap
  ≤ 400 KB (a 512×512 16-bit PNG of the Zürich → Glarus Alps area is plenty), LCP < 2 s on 4G.
- **Scripts move from `is:inline` to bundled modules** (`<script>` in Astro, processed by
  Vite) so they are typed, minified, hashed and testable. Still no framework.

## 5. Proposed plan

1. **Foundation (no visual change):** fix the two easter-egg bugs, convert images to
   `astro:assets`, self-host fonts and libs, delete `Skills.astro`, migrate collections to
   loaders, extract the shared PDF→table and Excel modules with fixture tests.
2. **Design system v2:** tokens (keep parchment/trail-orange, add ink/rule/lake/blaze-red),
   type pairing, one easing curve, motion tokens with reduced-motion variants, signpost +
   blaze + drawer components.
3. **Map Room hero + route timeline** with poster fallback.
4. **Projects drawer, Gipfelbuch contact, notebook-style blog.**
5. **Tools as demo films; family tools refreshed and unlisted.**
6. **Easter eggs re-homed** in the new world, all 6 verified.

## 6. Open decisions for you

- Direction A (Map Room) as the spine, or another direction?
- Which terrain: Zürich + Uetliberg (home), a route you actually ran, or the Alps panorama?
- Family tools: keep them listed on `/tools` as today, or unlist them (same URLs)?
- Sound: none, or opt-in (wind, footsteps, a pen on paper)?
- Headings: keep DM Serif Display, or move to a cartographic pairing (e.g. a condensed
  grotesk for map lettering + a serif for prose)?
