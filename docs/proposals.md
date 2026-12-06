# Homepage layout: decision

Three layouts were built and compared in December 2026:

- A, journey: the map behind the whole page, open map stretches between sheets.
- B, field guide: the map in the hero only, then a plain page.
- C, split: after the hero the map docks beside the text (a strip on phones).

**C was chosen** and is the only layout in the code. A and B (and `JourneyGap.astro`,
`PUBLIC_VARIANT`) were removed; they live in git history at commit `3fc10cd`.

How the docking works: `dockWindow()` in `src/scripts/map-room/map-room.ts`. It is driven by
scroll, not a timer, so it never jumps: the canvas stays full screen, a `clip-path` shows the
window and the projection is shifted into it, so labels and signposts stay on the terrain.
