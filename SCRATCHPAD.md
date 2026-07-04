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
- [x] Phase 1: pages-as-md architecture + home + now + icons + placeholder
      portrait + nav — committed 1dd4562.
- [x] Phase 2+3: search — Model2Vec potion-base-8M int8 (~7.7MB, lazy,
      Data-Saver aware), index from dist HTML, isomorphic embedder,
      Cmd+K palette w/ keyword fallback + progress + confidence bars —
      committed c9155bd. Verified: throttled upgrade path works.
- [x] Phase 4: design-critic loop. Round 1 (3 critics + synthesis,
      24 findings → 12-item plan): unified column (container = --measure),
      serif bio + list descriptions, human dates, title+date list rows,
      Blog→Writing naming, de-chromed search trigger, icon normalization,
      smartypants + em-dash remark plugin, sup/cite micro-typography,
      search snippet fix (mid-tag slice bug) + monotone confidence.
      Skipped by owner preference: tag chips stay bordered-rect; rail
      header/hover-labels stay; confidence bars stay. Round 2 verdict:
      CONVERGED; applied its 4 polish items (accent footnote refs, LW mark
      weight, warm scrim, Now date format).
- [x] Phase 5 (v2, commit 7f6054d): white/Obsidian theme; IA = Home,
      Notes, Blog, Research (+Now, 404); real usernames @kaushikreddyxyz;
      also-on icon rows; search v2 (rerank stage, #tag/@scope/@external
      commands + typeahead, bold matches, blur scrim, CCW confidence
      rings, arrival flash); font lab (Cmd+Shift+F / ?fonts); Astro hover
      prefetch; lazy content images.
- [ ] Phase 6 (next): pick fonts via lab and bake choice into tokens;
      LQIP/multi-res image pipeline once real images exist; real content
      (bio/portrait/now/papers PDFs); OG meta, RSS, favicon, sitemap;
      deploy pipeline (public/fonts gitignored — copy on deploy);
      design-critic round 3 on the white theme.

## Open questions for Kaushik (non-blocking, filler used meanwhile)

- Real bio text, social URLs, portrait photo.
- Domain/deploy target (assumed: static host, unchanged).

## Notes / red flags

- public/fonts/ is gitignored (commercial Suisse fonts) — Gambetta woff2s
  also live there untracked; deploy must copy fonts separately.
