# KaushikReddy.xyz

Kaushik Reddy's website, built with Astro and Markdown. Browser tabs use
`Page Name - Kaushik Reddy`. The home tab uses `Home` as its page name.
Pass the plain title to the layout so sharing metadata and citations retain it.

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
  press Esc to return to search. `/rss` opens the feed in a new tab. `/md` opens
  the current page’s Markdown or the site’s Markdown index if the page has no mirror.
  Use **Full search** in the palette to keep your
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

PDF footnotes appear at the bottom of the page that cites them. The print
layout reserves space for the notes before placing each paragraph. If one
block and its notes exceed a full page, split the block or use a prepared PDF.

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

## Agent interfaces

Start at `/agents/` or use the palette command `/agents` (alias `/mcp`).
Edit the guide in `src/content/pages/agents.md`. It uses the article layout
and is available to agents as collection `pages`, slug `agents`. Standalone
pages stay out of the writing feed and follow posts in date-sorted listings.
The footer link is marked `data-nosnippet` to exclude its text from Google snippets.

On the site Worker, GET and HEAD requests for articles, the homepage,
`/now/` and `/agents/` default to HTML. Send `Accept: text/markdown` to request Markdown
at the same URL. HTML wins ties with an explicit `text/html`.
HTML responses advertise the raw URL via a `Link` header, and both formats
send `Vary: Accept`. Run `npm run preview` to try both formats locally.

```sh
curl -I http://127.0.0.1:8787/now/
curl -H 'Accept: text/markdown' http://127.0.0.1:8787/now/
```

The Worker uses the published catalog to identify these pages. Keep
`assets.run_worker_first` in `wrangler.jsonc` in sync with new content routes.
On static hosts or the Astro dev server, use the direct `raw_url` instead.

The catalog, portable Markdown, BibTeX, feed, sitemap and section index are
static. The site Worker handles `/api/posts.json` and `/api/search.json`
using those assets. Search matches authors and descriptions once per article
alongside titles, tags and section text. The index stores each KaTeX expression
once as TeX while the article retains its visual layout and MathML.
Catalog entries and search results include `code_url` (null when absent)
and `mirrors` (an array of `kind` and
`url` pairs from `alsoOn`). Neither route calls Workers AI.

WebMCP and remote MCP expose the same ten tools from `src/lib/agent-tools.mjs`.
Remote MCP uses Streamable HTTP without credentials. On the content site,
WebMCP uses the site Worker for `list_posts`, `search` and `get_embed`. Run
`npm run preview` to test these locally. Articles and citations still come
from static files. Use `get_site_info` for email and site links, `get_random_post`
for a random article, and `get_embed` for iframe HTML.

Send the negotiated `MCP-Protocol-Version` header on each tool call. For
`2025-06-18` and later, read successful results from `structuredContent`.
The required `content` array stays empty to avoid duplicating long articles.
Clients using `2025-03-26` or omitting the header receive JSON text in
`content[0].text`. Tool errors use text for all versions.

On the content site, WebMCP uses the configured MCP endpoint for
`book_meeting` and `send_feedback`. The separate landing page uses it for
all tools. Both sites load the client with the page and register all tools
in parallel when the browser supports WebMCP.
The browser Origin check applies to cross-origin requests. Only
`send_feedback` writes externally and requires an explicit request.
Its `submitted: true` receipt means the request to the feedback form
completed with an HTTP success status. This replaces `delivered: true`.
The form doesn't confirm that Kaushik received the message. Never retry
automatically.

The MCP Worker uses Cloudflare rate limit bindings for up to 120 RPC
messages and three feedback submissions per IP per minute. Each Cloudflare
location counts separately, so these are approximate limits. Legacy batches
are capped at ten messages and counted individually. On HTTP 429, wait for
`Retry-After` (60 seconds). WebMCP never retries feedback automatically.
Missing bindings return 503. Keep both namespace IDs distinct from other
limits in this Cloudflare account.

### Remote MCP discovery

The Streamable HTTP endpoint is `https://mcp.kaushikreddy.xyz`. Use that
URL directly, without adding a path. `/agents/#mcp` has a copy button,
and copyable client settings. `/llms.txt` advertises the URL
near the top. A client decides whether to offer or enable a connection.

If a Python client receives Cloudflare 1010, identify the application with
its own descriptive `User-Agent` header as suggested by
[Cloudflare](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/).
This keeps the site's Browser Integrity Check in place.

The [MCP Server Card extension](https://github.com/modelcontextprotocol/ext-server-card/blob/main/docs/discovery.md)
describes the connection. The main site, the separate landing page and the
MCP host serve these public documents with wildcard CORS.

- `/.well-known/ai-catalog.json` follows the [AI Catalog 0.9 release candidate](https://github.com/Agent-Card/ai-catalog/blob/main/specification/ai-catalog.md).
  Its entry points to the MCP host's `/server-card`.
- `/.well-known/mcp/server-card.json` serves the same card as plain JSON
  for clients looking at the older path.

`mcp/server.json` is the [Registry manifest](https://modelcontextprotocol.io/registry/remote-servers).
It supplies the server identity and version for the card and handshake.
Use `(cd mcp && mcp-publisher validate server.json)` after changing it.
Deployment does not publish a Registry listing. First verify discovery and
an anonymous tool call against the live hosts. Publishing under
`xyz.kaushikreddy/writing` requires [domain authentication](https://modelcontextprotocol.io/registry/authentication)
for `kaushikreddy.xyz`. Only public verification material belongs in DNS
or the landing site. Keep the signing key outside this repository.

### Tool usage

Use `list_posts` with `limit: 1` for the newest post and `get_post` with
`collection: "pages", slug: "now"` for the Now page. Results include page URLs.
`/actions.json` maps the command palette to the shared tools.

Only `query` is required for `search` (use `q` over HTTP). By default it returns
up to eight keyword matches by relevance. Filter by `collection` or `tag`,
or set `limit` (1–100). Use `mode: "exact"` for a phrase. Enabling
`case_sensitive` or `whole_word` also selects literal matching. For related
concepts use `mode: "semantic"` without those flags. It loads the local model
on demand and returns keyword matches with a warning if the model is missing.

For regex, set `regex: true` on the same search tool. For example,
`{"query":"causal (tracing|inference)","regex":true}` or
`/api/search.json?q=causal+(tracing%7Cinference)&regex=true`. Omit surrounding
slashes. The HTTP API and both MCP interfaces use RE2JS. Patterns can
combine with `case_sensitive` and `whole_word`, but not semantic search.
Lookaround, backreferences and patterns matching empty text are unsupported.
Queries exceeding 128 characters, the repetition budget, 256 compiled
instructions or the scan budget return an error. Search uses the first match
per field. Narrow a large search by collection or tag.

The palette and full search page keep JavaScript regex syntax. A dedicated
Web Worker runs each pattern, including patterns from shared URLs, and sends
back counts and offsets for highlighting. A new search cancels the previous
one. The browser terminates the worker after one second. On Cloudflare,
the safeguards are bounded work and the platform CPU limit. A JavaScript
timer cannot interrupt a synchronous match.

Calling `book_meeting` without arguments returns links. To check public
availability, pass an event, for example
`{"event":"15min","days":3,"time_zone":"America/Los_Angeles"}`.
The optional `start` is a local YYYY-MM-DD date. Defaults are today, seven
days and UTC. `available_starts` contains ISO timestamps, an empty array if
there are no slots, or null if Cal.com is unavailable. A person must confirm
on Cal.com. No calendar credentials or booking writes are involved.

The normal `npm run build` (including the CI build) regenerates these assets
from published Markdown. The guide uses permanent pages as examples.
The short index links a current tag when available. New tags need no
registration. A content edit only requires the site build and deployment.
Redeploy the separate MCP Worker when its code, shared tools or origin change.
Use `draft: true` to exclude an article from the site and its exports.
**Files in `public/` are still published**, even if only a draft links to them.
Keep unpublished PDFs and images outside `public/` until release.

Optional frontmatter fields include `authors` (a list of names), `pdf`
(a site-relative path or HTTPS URL) and, for research, `code` (an HTTPS
URL that takes precedence over a GitHub mirror in `alsoOn`).

For a scholarly paper, set `scholarly: true` and specify the full paper as
a local `pdf` under that article’s URL, for example
`/research/my-paper/paper.pdf`. The build checks the file. Ordinary web
articles omit Scholar metadata.

Run `npm run test:agents` for an isolated production build with replacement
articles, unfamiliar tags, a draft and a nested post. Use `npm run preview`
to test embeds and Cloudflare response headers at `http://127.0.0.1:8787/`.
Use `PORT=8790 npm run preview` to change both the listening port and the
origin in generated links. A static server cannot serve filtered HTTP queries.

For an independent retest, use a separate checkout. Run the following from
its root, with the last command in a second terminal. Discovery and WebMCP
use the local endpoints. The guide’s copyable client settings always show
the public URL from the registry manifest. Use the local endpoint for tests.

```sh
SITE=http://127.0.0.1:8787 PUBLIC_MCP_URL=http://127.0.0.1:8788 npm run build
npx wrangler dev --local --port 8787
npx wrangler dev --local --config mcp/wrangler.toml --port 8788 --var SITE_ORIGIN:http://127.0.0.1:8787 --var PUBLIC_MCP_URL:http://127.0.0.1:8788
```

Start at `http://127.0.0.1:8787/`. Check the guide with JavaScript disabled,
then use a WebMCP-capable browser and a Streamable HTTP client separately.
Compare the section link, Markdown and BibTeX for the same search hit.
Leave `send_feedback` untouched even in local previews.

Deploy the site before updating the separate MCP Worker with `npm run deploy:mcp`.
For a different host, set `SITE` for the site build and point the MCP Worker's
`SITE_ORIGIN` at that same origin. When overriding the endpoint, set
`PUBLIC_MCP_URL` for both site builds and the MCP Worker. Keep the registry
manifest aligned with the public endpoint.

## Deployment

> **Full site launch only**
>
> Retire the temporary `kaushikreddy-landing` Worker when Astro takes over
> `kaushikreddy.xyz` and `www.kaushikreddy.xyz`. Follow the
> [launch checklist](TODO.md#content--launch). Until then, `npm run deploy:public`
> publishes only the temporary links page.

Every push to `main` triggers Cloudflare Workers Builds to rebuild and deploy
`dev.kaushikreddy.xyz`. The build runs `npm run build:dev-ci`, verifies the
production webfonts from the pinned `private/site-fonts` submodule, and
rebuilds the search index and article PDFs. A successful build runs
`npx wrangler deploy`. You can follow the Cloudflare check on the GitHub commit.

For a manual dev deployment, run `npm run deploy`. To update a font,
push it to the private font repository, then commit the new submodule
revision in the site repository.
Run `npm run build:landing` to stage `landing/assets` with the discovery
documents and a short `llms.txt` in `landing/dist`. This build omits articles.
`npm run deploy:public` rebuilds and publishes that separate landing page
at `kaushikreddy.xyz` and `www.kaushikreddy.xyz`.
Both domains temporarily redirect known content and API reads to the site
Worker (`SITE_ORIGIN` or the default content origin). They keep their homepages,
discovery documents and WebMCP client local. Allow the two exact browser
origins in the remote Worker's `ALLOWED_ORIGINS`. Keep the official website
and MCP addresses in `mcp/server.json` independent of this routing.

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
