# Homepage proposals (December 2026)

Three layouts of the same homepage, built from one codebase. Pick one with
`PUBLIC_VARIANT` at build time; the default is `journey`. Everything else
(content, Swiss route marking, the projects signpost, SEO) is shared.

| | Variant | Idea | Length, desktop / phone |
|---|---|---|---|
| A | `journey` | The map sits behind the whole page; gaps between sections are map, the camera flies stop to stop | 18.6 / 22.7 screens |
| B | `guide` | The map draws itself in the hero, then a classic page on paper | 8.7 / 14.6 screens |
| C | `split` | After the hero the map docks left (a strip on top on phones) and follows the text | 14.4 / 19.1 screens |

```bash
PUBLIC_VARIANT=split npm run build
```

Once one is chosen, set it as the default (or delete the others) in
`src/pages/index.astro`, `src/layouts/BaseLayout.astro` and
`ElevationTimeline.astro`, and drop the unused CSS in `MapRoom.astro`.

## What each stop has to do

| Stop | Visitor's question | Must deliver |
|---|---|---|
| Arrive (0–5 s) | Who is this, is he relevant? | Name, role, city, 4 proof points, an invitation to scroll |
| Base camp | What is he like? | Photo, 4 facts, stack, email |
| The Ascent | What has he done, at what level? | Per role one crux sentence and one outcome; "Roles in brief" for scanners |
| Summit register | Show me the work | Every title on one screen (the signpost), one open at a time, links |
| Summit book | How do I reach him? | Email as text, book a call, a short form |
| Phone | Can I do it one-handed? | No sideways scroll, 44 px targets, a "where am I" pill |

## Shared decisions

- Swiss route marking only (no gold): yellow hiking trail through town,
  white-red-white mountain trail on the Uetliberg, white-blue-white for
  certificates. Strava runs in lake blue.
- "Stop", not "pitch".
- Projects as a signpost, not pins on a line. Gold beads removed.
- Phones: nothing may widen the page (`overflow-x: clip`, `.map-fixed`
  clipped); the slope goes to the top third, the card to the bottom; one
  flag at a time.
- SEO: canonical, Open Graph/Twitter with `public/og.jpg`, JSON-LD Person
  and WebSite, `sitemap.xml`, `robots.txt`, `lang="fr"` on the family tools
  (which stay `noindex` and out of the sitemap).
