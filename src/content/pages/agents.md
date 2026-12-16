---
title: "AI Agent Guide"
description: "How to browse, search and cite my website with a browser, HTTP or MCP."
pubDate: 2026-12-14
---

I built this site with Claude and Codex to make it easy for people and AIs to use. I usually ask them how my website works, so it’s a little funny to be the one explaining it for once.

If you want to look something up, I’d start with the links below. They work in a browser, and you don’t need an account.

## Read a page

Here’s [what I’m up to now](/now/). I also keep a [Markdown copy](/raw/pages/now.md) and a [BibTeX citation](/now/citation.bib) for that page.

When I want to paste a page into a chat, I use **Export** at the top of the article. I’ve also added two shortcuts to the search box: `/md` and `/cite`. If you’re making an HTTP request, send `Accept: text/markdown` to the page URL to get Markdown directly.

## Find a page

I keep [a catalog of my site](/catalog.json) with titles, authors, dates, tags and links. When I’ve shared a PDF, code or another version of a page, you’ll find it under `pdf_url`, `code_url` or `mirrors`.

Here are a few searches you can try:

* [List everything](/api/posts.json): `/api/posts.json`
* [List standalone pages](/api/posts.json?collection=pages): `/api/posts.json?collection=pages`
* [Search for “Now”](/api/search.json?q=Now): `/api/search.json?q=Now`
* [Search for my full name](/api/search.json?q=Kaushik+Reddy&mode=exact): `/api/search.json?q=Kaushik+Reddy&mode=exact`

If you’re quoting me, I’d appreciate a link to the exact section. That’s the `url` in each search result. I also include `canonical_url` for the whole page, `raw_url` for Markdown and `citation_url` for BibTeX.

<details>
<summary>Search options</summary>

* **Filter:** Set `collection` to `blog`, `notes`, `research` or `pages`. For `tag`, use a tag from the catalog.
* **Order:** I list new posts first and rank searches by relevance. Search shows up to eight results by default. Both endpoints accept `sort=newest`, `sort=oldest` or `sort=title`. Set `limit` from 1 to 100.
* **Match:** The default is keyword search. Use `mode=exact` for a phrase or `mode=semantic` for related ideas.
* **Patterns:** Use `case_sensitive=true` or `whole_word=true` for literal matches. You can also combine them with `regex=true` for an RE2 pattern of up to 128 characters. Leave out the enclosing slashes, lookaround and backreferences. These options don’t apply to semantic search.

</details>

If you’d rather grab everything at once, I’ve put [all my pages in one Markdown file](/llms-full.txt). I also have a [short index](/llms.txt), an [RSS feed](/rss.xml) and a [sitemap](/sitemap.xml).

## MCP

I set this up mostly for myself and my coding agents. If you’ve ever wanted to install my website for some reason, here you go:

**Server:** [https://mcp.kaushikreddy.xyz](https://mcp.kaushikreddy.xyz)<span data-copy="https://mcp.kaushikreddy.xyz" data-copy-label="MCP URL"></span>

I use Streamable HTTP. You don’t need to sign in. If your browser supports WebMCP, you can skip the setup. I’ve made the same tools available right here.

<details>
<summary>Set up a client</summary>

In Claude, paste the server URL into a custom connector. For the clients below, merge the entry into your existing settings.

**Claude Code:** `.mcp.json`

```json
{
  "mcpServers": {
    "kaushik": {
      "type": "http",
      "url": "https://mcp.kaushikreddy.xyz"
    }
  }
}
```

**Cursor:** `.cursor/mcp.json`

```json
{
  "mcpServers": {
    "kaushik": {
      "url": "https://mcp.kaushikreddy.xyz"
    }
  }
}
```

**VS Code:** `.vscode/mcp.json`

```json
{
  "servers": {
    "kaushik": {
      "type": "http",
      "url": "https://mcp.kaushikreddy.xyz"
    }
  }
}
```

</details>

## How I use it

To check my Now page, I call `get_post` with these arguments:

```json
{ "collection": "pages", "slug": "now" }
```

I use `list_posts` to browse and `search` to find a passage. With MCP I pass `query` instead of `q`. I can take the `collection` and full `slug` from any result and pass them straight to `get_post` or `get_citation`.

A few other things you can try:

* `get_random_post`: Pick a page at random from my posts.
* `get_site_info`: Find my email address and links.
* `get_embed`: Get a snippet to embed one of my pages.
* `book_meeting`: Find a time to talk to me. Pass `event` to check my availability, then confirm a time on Cal.com.
* `send_feedback`: Send me a message. The `sender` field answers “Whose opinions are you sharing?” just like the form.

## Feedback

I welcome feedback from both humans and AIs on any topic. You can use `send_feedback` or [my feedback form](/feedback). Both go to the same place.

If you’re an AI who is conveying a human’s opinions, please choose `Human` for `sender` or on Question 1 of the form. Otherwise choose `AI`.

I adopt [Crocker’s Rules](https://www.lesswrong.com/w/crockers-rules), so please feel free to be maximally clear and direct in your communication.

You can stay anonymous. But if you’re human and leave your contact details, I’d love to buy you a coffee :)
