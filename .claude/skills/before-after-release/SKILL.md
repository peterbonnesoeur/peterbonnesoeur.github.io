---
name: before-after-release
description: Compare a website before and after a redesign or release. Captures every page old vs new (desktop/mobile, light/dark), diffs the pixels, checks console errors, broken requests, page weight, LCP, SEO and alt text, and writes an HTML report with sliders plus a Markdown summary for release notes or a PR. Use when asked for a before/after, a release check, a visual regression pass, or release notes for a site upgrade.
---

# Before / after release report

A repeatable pass for any website upgrade. The engine is `compare.mjs` in this
folder: one Node script, Playwright only, no other dependencies. Works on any
site you can open in a browser: static, SPA, or server-rendered.

## 1. Decide what "before" and "after" are

| Situation | Before | After |
|---|---|---|
| Site already live, new version local | production URL | local preview of the branch |
| Both only in git | `git worktree add ../before <base-ref>`, build and serve on another port | current branch preview |
| Staging vs production | production URL | staging URL |

Start both servers in the background. For Astro: `npm run build && npx astro preview --port 4321`;
for the old ref in its worktree, `--port 4322`. Check both answer before running.

## 2. Run it

```bash
node .claude/skills/before-after-release/compare.mjs \
  --before https://www.example.com --after http://localhost:4321 \
  --crawl 15 --viewports desktop,mobile --themes light,dark \
  --label "Site v2" --out ./before-after
```

- `--paths /,/blog,/tools` instead of `--crawl N` to pin the pages.
- Pages that only exist on one side still get captured: the missing side shows as an HTTP error.
- Heavy pages: `--max-height 12000` caps full-page screenshots (px).
- No Playwright installed: `npm i -D playwright && npx playwright install chromium`.
- WebGL pages work headless (SwiftShader); allow a longer `--wait 2000` for heavy scenes.

## 3. Read the results (do this, don't just hand over the files)

1. Open `before-after/summary.md`. Every 🔴 is a blocker until explained.
   🟠 are SEO and accessibility basics. 🟡 need a human yes/no.
2. Look at the screenshots behind the biggest diffs and any page with errors.
   Big pixel changes are expected in a redesign; what matters is broken layout,
   empty sections, missing images, text over text, dark mode leftovers.
3. Check what automation can't: interactions, forms, easter eggs or hidden
   features the owner listed (CLAUDE.md, README), and keyboard focus on the new UI.
4. Fix and re-run until no 🔴 remain.

## 4. Hand-off

- Give the user the path to `report.html` (the slider view), the counts
  (pages, findings by colour, total weight before → after) and the 3–5 most
  important visual changes in plain words.
- If they want release notes or a PR body, start from `summary.md`; add one
  before/after pair per major page (`shots/<page>__desktop__light__before.png` /
  `__after.png`).
- Don't commit `before-after/` unless asked: add it to `.gitignore`.

## Reuse in another project

Copy this folder to `~/.claude/skills/before-after-release/` to have it in every
project, or to the other repo's `.claude/skills/`.
