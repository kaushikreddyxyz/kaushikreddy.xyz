# TODO

Deliberately deferred — recorded rather than half-built. Each item notes
the missing scaffolding.

## Slash commands awaiting scaffolding

- ~~/md~~ — DONE: raw mirrors published at /raw/<collection>/<slug>.md
  each build; /md opens the current page's mirror in a new tab.
- **/pdf** — open the current post's PDF in a new tab.
  Needs: real PDF assets per post (`public/papers/*.pdf` are filler
  paths in `alsoOn` frontmatter today). Once present, the command reads
  the post's `alsoOn` pdf link (already in the DOM footer).
- **/source** — open this page's source on GitHub in a new tab.
  Needs: the site repo to be public + its URL confirmed; command then
  maps `location.pathname` → `github.com/<repo>/blob/main/src/content/...`.
  (All three should `window.open(..., '_blank')` — never replace the
  current tab.)

## Theme / viewing

- **/theme + dark mode**: token system already centralizes colors in
  `:root` (global.css); needs a dark token set, `data-theme` toggle,
  persisted preference, `prefers-color-scheme` default, and a pass over
  Shiki code themes (dark theme already configured in astro.config) and
  KaTeX. Then a `/theme` command + a quiet toggle in the nav.
- Reading-width / font-size controls could join the same "viewing" menu
  as the font lab (Cmd+Shift+F) — decide after the font choice is baked.

## /graph

- Obsidian-style graph view of the site: nodes = posts/notes/research,
  edges = internal links + shared tags. Needs: build-time link
  extraction (already parsing dist HTML in build-search-index.mjs — can
  emit `graph.json` from the same pass), then a canvas/SVG force layout
  page at /graph and a `/graph` command. Keep it light: no d3, a tiny
  hand-rolled simulation is enough at this scale.

## Search

- Optional better encoder: potion-base-32M (~4x download) or a true
  reranker if corpus outgrows the current quality. Revisit when there
  are >50 real posts.
- Index multilingual? Only if content ever isn't English.

## Media

- LQIP/multi-resolution images (blur-up: low-res inline placeholder →
  swap high-res on load; `loading=lazy decoding=async` already applied).
  Build the Sharp pipeline when the first real images land.

## Content & launch

- [ ] **Before replacing the sample articles**, preserve the pages the browser
  tests use (especially `stress-test` and `localizing-factual-recall`) as
  test-only fixtures. Run `npm run test:search` against those fixtures and
  keep them out of the public build. `npm run test:agents` already builds
  its own temporary content.

- [ ] **Retire the temporary landing page when launching Astro on the main domain.**
  - Set the production build and MCP content origin to the final site URL.
  - Move both `kaushikreddy.xyz` and `www.kaushikreddy.xyz` to the full site
    or its canonical redirect. Remove the old `kaushikreddy-landing` routes.
  - Verify both homepages, `/agents/`, Markdown, search and WebMCP. Confirm
    `get_site_info` and `get_post` return production links without a detour to `dev.`.
  - Retire the unused landing Worker and remove `landing/`, its build script,
    npm commands and landing-only tests and docs. Keep `mcp.kaushikreddy.xyz`.

- Real bio, portrait photo, now page, social URLs sanity check.
- Bake font choice from the lab into tokens; drop unused font files.
- OG/social meta, RSS feed, favicon, sitemap.
- Deploy pipeline: public/fonts/ is gitignored (licensed Suisse fonts) —
  deployment must copy fonts separately. OpenSearch template assumes
  https://kaushikreddy.xyz.
