# Website review · December 15, 2026

Review `dev` in [kaushikreddyxyz/kaushikreddy.xyz](https://github.com/kaushikreddyxyz/kaushikreddy.xyz). This branch includes main through `acd94bd` and the subsequent MCP endpoint change `63b95a6`. Compare with `git diff acd94bd...HEAD` on `dev`. Report findings before deployment. Leave the Open Graph design unchanged.

## Set up on this machine

- [ ] Check `git status -sb` and preserve unrelated edits. Fetch `origin/dev` and review that branch. On a fresh machine, use `git clone -b dev https://github.com/kaushikreddyxyz/kaushikreddy.xyz.git`.
- [ ] Run `git submodule update --init private/site-fonts` with existing authorized access, then `npm ci` and `npx playwright install chromium webkit`. See the README for local font setup.
- [ ] Run `npm run check`, `npm run build:dev-ci`, `npm run test:search` and `npm run test:agents`.
- [ ] Run `npm run preview` for the built site, including PDFs. Open [the local preview](http://127.0.0.1:8787/). All paths below are relative to this origin.
- [ ] Check Chromium and WebKit at 320, 375, 390, 768, 1024 and 1440 px. Record the route, width, browser and reproduction steps for issues.

## Homepage and shared navigation

- [ ] At `/`, check the white background, dark gray text, original typefaces and green bars. Header and footer text and icons are larger and opaque white.
- [ ] Search shows a lens alone through 420 px, then the lens and label. Check the tap target, tooltip, slash and ⌘K or Ctrl+K shortcuts.
- [ ] Check balanced social icon sizes, hover colors and working footer links. No copyright line.
- [ ] Check the roughly 20% smaller mobile portrait and one row of `/calendar`, `/feedback` and `/now` links. Each prefills the palette. Do not send feedback.
- [ ] Selected Writing links to published articles in ascending `selected` order, with dates. Drafts and unselected articles stay out.

## Reading and navigation

- [ ] Start at `/blog/localizing-factual-recall/`. Dates, duration and word count wrap cleanly. Tags below are muted gray-green, about 12.6 px, and gain a green rule and tint on hover, focus or press without shifting.
- [ ] On phones, scroll past the first heading. The sticky bar tracks the section. Tap anywhere on it to open the outline in place.
- [ ] The expanded outline shows the article title and highlights the current section, including nested headings. Tapping the title collapses in place on mobile and desktop.
- [ ] Select a heading to navigate. Verify the destination clears the sticky header, the mobile list closes and reading progress updates.
- [ ] No reader-facing Show or Hide setting. Check 399 and 400 words in isolated samples. The default starts at 400. Frontmatter `outline: true` or `outline: false` overrides it. Headingless articles omit the outline.
- [ ] Mobile footnote markers look like desktop markers. Only genuine hover or keyboard focus should highlight them. A tap leaves no persistent chip.
- [ ] Each tap opens its note after the entire paragraph without a jump. Retap or use × to dismiss. Check multiple notes, endnote fallback and desktop margin notes with link copying.
- [ ] At `/blog/stress-test/`, inspect dates, captions, notes, regular-weight monospace, syntax colors, inline code, long formulas, code blocks and tables. Check for page-wide overflow.

## Listings, search and research

- [ ] At `/blog/`, `/notes/`, `/research/` and `/tags/mech-interp/`, sort by length and compare displayed counts with the ordering.
- [ ] At `/search/`, Grouped shows page lengths and Flat shows passage lengths. Test sorting and follow a matching heading and footnote.
- [ ] Check the research index and `/research/sae-feature-geometry/` for matching bylines and PDF links. Test `authors`, `authorNotes` and `code` on a separate example. Only supplied details and links should appear.
- [ ] Recheck Markdown and BibTeX export on articles, the guide at `/agents/`, footnote search links, and the MCP Endpoint welcome page. Leave `send_feedback` untouched.

## PDFs and printing

- [ ] Open article PDFs from all three collections. Inspect `/blog/localizing-factual-recall/article.pdf` and `/blog/stress-test/article.pdf` closely.
- [ ] **Footnotes belong at the bottom of the page containing each reference.** Check first, middle and final pages, dense notes, repeated citations, numbering and links in both directions. Look for overlap or clipping.
- [ ] Verify selectable text, document structure, bookmarks, typography, math, code, figures, captions, hyperlinks, page breaks and research credits. No site navigation or interactive controls.
- [ ] Test a local `pdf: "/papers/example.pdf"` and an HTTPS override in isolated samples. The visible link and keyboard shortcut should use the same file.
- [ ] Try ⌘P or Ctrl+P where the browser allows it. The prepared PDF opens in a new tab without losing position. Check editing fields, dialogs, ordinary pages and browser-menu printing.
