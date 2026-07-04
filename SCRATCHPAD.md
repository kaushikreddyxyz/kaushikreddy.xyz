# Site Build Scratchpad

Goal: finished, classy, timeless personal site replacing kaushikreddy.xyz.
References: jinzhouwu.com, jasminexli.com/now, tobyord.com, LessWrong, ai-2027.
Everything content-editable via .md files. Filler content OK for now.

## Architecture

- Astro static site (existing). Each page = a wrapper over a Markdown file:
  - `src/content/pages/home.md` — frontmatter: name, bio lines, social links,
    portrait path; body = optional longer intro.
  - `src/content/pages/now.md` — frontmatter: updated date; body = the now text.
  - `src/content/blog/*.md` — existing posts (unchanged).
- `src/pages/index.astro`, `src/pages/now.astro` render those .md files.
- Icons: inline SVG set (GitHub, LinkedIn, X, LessWrong, Substack) — single
  component, currentColor, no external requests.
- Portrait: `public/portrait.jpg` placeholder (grayscale) until real photo.

## Search (Cmd+K / '/')

- Build time: `scripts/build-search-index.mjs` chunks every page/post by
  heading section -> embeds with small model -> writes
  `public/search/index.json` (int8 vectors + title/url/anchor/snippet).
- Client, lazy: after idle, fetch index.json (small) immediately for lexical
  search; dynamically import embedding runtime only when idle/palette opened.
- Model: smallest viable — evaluate Model2Vec static embeddings
  (potion-base-8M/4M: no transformer inference, just tokenize+average,
  few MB int8) vs transformers.js + gte-tiny. Decide by measured size+quality
  on real content. Rerank: skip heavy cross-encoder; hybrid lexical+semantic
  fusion instead (flagged as future upgrade).
- UI: centered modal; Cmd/Ctrl+K or '/' open, Esc close, arrows navigate,
  Enter selects; top-5 with confidence bars (normalized cosine); progress
  bar while embedding; "keyword results (semantic loading…)" state.

## Design iteration loop

- Workflow-based orchestration (native subagent orchestrator; scripts are
  persisted on disk per run): screenshot pages (Chrome headless) -> parallel
  design critics judge vs references -> synthesize fixes -> apply -> repeat
  until critics converge. Stress-test post = robustness check.

## Status

- [x] Phase 0: blog reading experience (sidebar invariants, Gambetta,
      copy buttons) — committed febc289.
- [ ] Phase 1: pages-as-md architecture + front page + now page + icons +
      placeholder portrait + nav update.
- [ ] Phase 2: search index build + palette UI + lexical fallback.
- [ ] Phase 3: semantic embeddings (lazy model), confidence UI.
- [ ] Phase 4: design-critic iteration loop over all pages; polish pass.
- [ ] Phase 5: final robustness sweep (zoom, mobile, stress post), commit.

## Open questions for Kaushik (non-blocking, filler used meanwhile)

- Real bio text, social URLs, portrait photo.
- Domain/deploy target (assumed: static host, unchanged).

## Notes / red flags

- public/fonts/ is gitignored (commercial Suisse fonts) — Gambetta woff2s
  also live there untracked; deploy must copy fonts separately.
