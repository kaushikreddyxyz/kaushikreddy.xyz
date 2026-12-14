# KaushikReddy.xyz

Static, Markdown-first academic blog scaffold with a LessWrong-inspired reading experience.

## Included Features

- Inline/display LaTeX via KaTeX (`$...$` and `$$...$$`)
- Native inline code + syntax-highlighted fenced code blocks (Shiki)
- Dual footnote + sidenote rendering
- Hover-expand long sidenotes on desktop or tap a reference on mobile to read it below the paragraph.
- On phones, the current section appears beneath the site header after you scroll past the first heading. Tap anywhere on that bar to open the outline in place. The current section is highlighted. Tap a heading to jump to it. Tap the article title to collapse the outline without leaving the section.
- Article tags link to their tag pages. Listings and grouped search show article word counts. Flat search shows the length of each passage.
- Each published article has a PDF link in its metadata.
- Figure utilities with captions, alignment, and easy size control
- Search from the keyboard palette or the full search page. Type `@` for
  sections or `#` for tags, then press Tab or Space to apply a highlighted
  filter. In the palette, **Elsewhere** groups external `@` destinations.
  Click one or press Enter to open it in a new tab. Tab completes it as a
  chip so you can search destinations that support it. Type `/` to browse commands and
  press Esc to return to search. Use **Full search** in the palette to keep your
  query, filters, and matching options on the full page. Switch to **Pattern**
  for literal, case-sensitive, whole-word, or regex matching. On the full
  search page, sort by relevance, date, title, or length. Wider screens offer
  Grouped and Flat views. Sections and tags appear in a sidebar when their
  labels fit on one line. Its `#` column counts matching pages. In tighter
  layouts, type `@` or `#`, or tap their shortcuts, for suggestions beneath
  the field. Phone results are grouped by
  page. With an empty query, Semantic lists eligible pages and Pattern waits for text. Filter
  completion skips sections and tags already applied. The search field
  underlines the active **Semantic** or **Pattern**
  mode. In Pattern mode, **Aa** toggles case sensitivity, underlined **ab**
  toggles whole-word matching, and `.*` toggles regex. Lists paginate at
  100 rows. When the result count would crowd the toolbar, it appears below
  the list, just before any page numbers. Search and listing pages read URL
  arguments on load, and using the controls leaves the address as opened.

## Embedding a page

Open the command palette and run `/embed` to copy a responsive iframe for the
current page. The card shows its title and description and links back to the
original. Articles also show their section and publication date.

Each published page includes Open Graph and Twitter Card metadata and an
absolute oEmbed discovery link in its initial HTML. Posts get a 1200 × 630 PNG
title card at build time. Other pages use the site portrait. Consumers can request
`GET /oembed?url=<encoded-page-URL>&format=json`; positive integer `maxwidth`
and `maxheight` parameters constrain the returned iframe's dimensions.
Add `shape=square` for an optional 360 × 360 card. It shrinks to fit a narrower
column and honors either size limit. Full pages allow same-origin framing;
third-party sites should frame the dedicated card.
Card URLs mirror source paths, e.g. `/embed/blog/localizing-factual-recall/`.
WordPress discovery gets a sandbox-compatible card and a fallback link for
readers with JavaScript disabled.
New posts and tags get cards automatically. Register new standalone pages
in `src/lib/embed-pages.ts`. Use `SITE` at build time to select the public origin.

## Run Locally

```bash
npm ci
npm run dev
```

Then open `http://localhost:4321/`.

For local previews with the full font lab, initialize the private font
submodule and copy its webfonts to the ignored development directory:

```sh
git submodule update --init private/site-fonts
mkdir -p public/fonts
cp private/site-fonts/web/*.woff2 public/fonts/
```

Open `?fonts` on the development server to compare typefaces. Add
`?prose=airy` or `?prose=light` to compare body text at its natural proportions.

Fragment Sans uses weight 375 for ordinary text and a 7% vertical stretch.
Suisse Works uses Book (450) for page titles, article outline titles, and menu and search result titles.
Prose blocks and standard controls share these styles. In custom controls,
wrap the label in a `span.ui-text` so the stretch applies once to the text
and the surrounding hit target keeps its dimensions.

Clipped labels use a gradient at the end of the text. For a new single-line
label, place `fade-overflow` on the element that owns `overflow: hidden` and
`white-space: nowrap`. Its containing control keeps its full hit area.

Menu lists use straight dividers and a left accent on hover or focus. Palette
rows and search filters use filled highlights. Blog, Notes, Research, and the
post list for each tag can be sorted by date, title, or length. The tag index
lists tags by page count.

Build:

```bash
npm run build
```

## Article PDFs

`npm run build` installs the lockfile's Playwright Chromium headless shell
if needed and prints each published blog post, note and research article to
`article.pdf` beside its HTML. The build machine needs Chromium's system
libraries. On supported Linux hosts, `npx playwright install-deps chromium`
installs them. The browser runs only at build time.

Use `npm run preview` to review generated links. The Astro dev server only
shows explicitly supplied PDFs. After changing just `src/styles/pdf.css`,
run `npm run build:pdfs` to reprint the existing build. The renderer serves
assets from `dist` without making external requests. Keep article images
local. Audio and video become links.

To use a prepared PDF, put the file in `public/papers/` and add
`pdf: "/papers/my-paper.pdf"` to the article frontmatter. The build checks
the local file and skips automatic generation for that article. An absolute
HTTPS URL also works and is left unverified. The separate `alsoOn` list
controls crosspost icons.

On article pages with a PDF, ⌘P on Apple keyboards or Ctrl+P elsewhere
opens the same link in a new tab when the browser allows it. The browser's
Print menu remains available.

## Working on search

Ranking lives in `src/lib/search-ranking.ts`. The search engine loads the
index and model, requests cloud scores, and publishes updates. The palette
(`src/scripts/search.ts`) and the full search page (`src/scripts/search-page.ts`)
subscribe independently. They share mode controls, filter completion, and
result formatting. Change full-page grouping and result eligibility in
`search-page-results.ts`, which supplies both the displayed rows and the
entries counted by the sidebar. The sidebar keeps the full index’s section
and tag order while each count tracks the distinct matching pages.

The Web Worker caches the embedding model after initial page load, or when
the search palette opens if that happens first. Semantic search shows keyword
matches while the worker ranks passages and repairs likely spelling errors
against the corpus vocabulary. Cloudflare reranks 30 passages selected from
both rankings. Longer passages can send an excerpt around the matching terms.
The remaining passages keep their local order. Data Saver
skips the model download and uses the keyword shortlist for cloud reranking.
When replacing either model asset, update the cache version in
`src/lib/search-model.worker.ts`.

### Regression tests

Install the test browsers once with `npx playwright install chromium webkit`,
then run `npm run test:search`. The suite starts the dev server on loopback and
uses a small fixture index and a controlled reranker response. To test a build
already being served, set `SEARCH_TEST_URL` to its local origin. Set
`PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` to use an installed copy of Chrome.

## Deployment

Every push to `main` triggers Cloudflare Workers Builds to rebuild and deploy
`dev.kaushikreddy.xyz`. The build runs `npm run build:dev-ci`, verifies the
production webfonts from the pinned `private/site-fonts` submodule, and
rebuilds the search index and article PDFs. A successful build runs
`npx wrangler deploy`. You can follow the Cloudflare check on the GitHub commit.

For a manual dev deployment, run `npm run deploy`. To update a font,
push it to the private font repository, then commit the new submodule
revision in the site repository.
Run `npm run deploy:public` to publish the separate landing page in
`landing/assets` at `kaushikreddy.xyz` and `www.kaushikreddy.xyz`.

Each production build stages the WOFF2 files declared in
`src/styles/fonts.css` from the private submodule. Local builds can also
use `public/fonts/` when the submodule is unavailable. The deployed site
serves these webfonts to visitors. Desktop originals and font-lab candidates
stay out of the build output.

The site uses WOFF2. If your local package only has TTF or OTF files, generate
the web versions next to them:

```sh
for font in public/fonts/*.otf public/fonts/*.ttf; do
  [ -f "$font" ] || continue
  [ -f "${font%.*}.woff2" ] || uvx --from 'fonttools[woff]' fonttools ttLib.woff2 compress "$font"
done
for font in SuisseWorks-Book SuisseIntlMono-Regular; do
  uvx --from 'fonttools[woff]' pyftsubset "public/fonts/$font.woff2" \
    --flavor=woff2 --layout-features='*' \
    --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' \
    --output-file="public/fonts/$font-Latin.woff2"
done
```

## Authoring Workflow

1. Add a Markdown file in `src/content/blog`, `src/content/notes` or `src/content/research`.
2. Include frontmatter:

```md
---
title: "Post title"
description: "Optional summary"
pubDate: 2026-02-07
tags: ["example"]
---
```

3. Write normal Markdown.

### Article outlines

Blog, Notes and Research articles with section headings get an outline at
400 words or more. Add `outline: true` or `outline: false` to Markdown frontmatter
to override that default. Articles without section headings omit the outline.

### Selected Writing

Add `selected: 1` to an article's frontmatter to feature it on the homepage.
Use positive integers to order selections across Blog, Notes and Research.
Lower numbers appear first. Drafts and unmarked articles stay off this list.

### Research publications

The research index and article header show the authors, PDF and a Code link
when available. Authors default to Kaushik Reddy. Use `authorNotes` for
affiliations and contributions behind the optional **Author details** link.

```yaml
authors: ["Alex Chen", "Sam Rivera"]
authorNotes: |
  Alex Chen — Example University. Designed the experiments.
  Sam Rivera — Example Institute. Analysed the results.
code: "https://example.com/code"
```

An explicit `code` URL takes priority over a GitHub link in `alsoOn`.
Generated PDFs include the byline, author notes and code link. The usual
`pdf` override still applies.

## Formatting Rules

- Inline math: `$...$`
- Display math: `$$...$$`
- Inline code: `` `code` ``
- Code blocks:

````md
```python
print("hello")
```
````

### Sidenotes / Footnotes

```md
Sentence with a note.[^my-note]

[^my-note]: Footnote text.
```

On wide screens, hovering or focusing a reference or its margin note highlights
the pair. Click the reference or the note number to copy its link. The note
text is selectable. On narrow screens, tap a reference to open its note
below the paragraph. Tap again or use the close button to dismiss it.
Endnotes remain at the bottom and work without JavaScript. Click
the numbered chip at the start of an endnote or click its text to return
to the reference. Links inside the note open their own destinations.

Each citation gets its own number, even if it uses the same Markdown footnote
label again. Immediately consecutive citations of the same label use *Ibid.*
for the later note. A repeat after another citation shows the full note again.

### Figures with Caption + Alignment + Dimensions

Markdown images and HTML figures are rendered with native lazy loading and
asynchronous decoding. Local public images also get dimensions at build time
so the browser can reserve space while they load. For an image that should
load immediately, use an `<img>` with `loading="eager"`.

Use this block directly in Markdown:

```html
<figure class="post-figure align-right" style="--figure-width: 18rem; --figure-height: 12rem;">
  <img src="/images/example.svg" alt="description" />
  <figcaption>Caption text.</figcaption>
</figure>
```

- Alignment classes: `align-left`, `align-center`, `align-right`
- Width control: `--figure-width`
- Optional height control: `--figure-height`
