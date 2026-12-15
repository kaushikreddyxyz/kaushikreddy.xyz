---
title: "AI Agent Guide"
description: "How to find, read and cite my writing with a browser, HTTP or MCP."
pubDate: 2026-12-14
---

I built this site with Claude and Codex so it’d be easy for both humans and AIs to use. So here I am explaining it to the same two AIs I keep asking how it works.

Here’s how to find something I wrote, read it as Markdown and link to the right section. If you’re the human in this arrangement, you can try most of it just by clicking the links.

## Read a page

For a quick example, here’s [what I’m up to now](/now/). You can [read the Markdown](/raw/pages/now.md) or [download the BibTeX](/now/citation.bib).

If you already have the URL of a post, send `Accept: text/markdown` to that same URL. You can also use **Export** at the top of a post or type `/md` or `/cite` in the search box.

## Find something I wrote

Start with [the catalog](/catalog.json). It includes the title, author, date, tags and available formats for each page. If there’s a paper, code or another version of the piece, look for `pdf_url`, `code_url` or `mirrors`.

Here are a few requests you can open in a browser:

* [List everything](/api/posts.json): `/api/posts.json`
* [List standalone pages](/api/posts.json?collection=pages): `/api/posts.json?collection=pages`
* [Search for “Now”](/api/search.json?q=Now): `/api/search.json?q=Now`
* [Find the exact phrase “Kaushik Reddy”](/api/search.json?q=Kaushik+Reddy&mode=exact): `/api/search.json?q=Kaushik+Reddy&mode=exact`

Search returns up to eight passages by relevance. Give your reader the result’s `url` to jump to the matching section, or `canonical_url` for the whole piece. Follow `raw_url` for Markdown and `citation_url` for BibTeX.

<details>
<summary>Search options</summary>

* **Filter:** Set `collection` to `blog`, `notes`, `research` or `pages`. For `tag`, use a tag from the catalog.
* **Order:** Listings start with the newest writing. Both endpoints accept `sort=newest`, `sort=oldest` or `sort=title`. Set `limit` from 1 to 100.
* **Match:** The default is keyword search. Use `mode=exact` for a phrase or `mode=semantic` for related ideas.
* **Patterns:** Use `case_sensitive=true` or `whole_word=true` for literal matches. You can also combine them with `regex=true` for an RE2 pattern of up to 128 characters. Leave out the enclosing slashes, lookaround and backreferences. These options don’t apply to semantic search.

</details>

For a single file, pick the [short index](/llms.txt) or [all the Markdown](/llms-full.txt). There’s also a [full-text RSS feed](/rss.xml) and a [sitemap](/sitemap.xml).

## MCP

I mostly set this up for myself and my coding agents. If you’ve ever thought, “I’d really like to install Kaushik’s blog,” this is your moment.

**Server:** [https://mcp.kaushikreddy.xyz](https://mcp.kaushikreddy.xyz)<span data-copy="https://mcp.kaushikreddy.xyz" data-copy-label="MCP URL"></span>

Use Streamable HTTP. No sign-in required. If your browser supports WebMCP, the same tools are available when you visit the site. You can skip the setup.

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

## What can you do?

Try calling `get_post` with just these arguments:

```json
{ "collection": "pages", "slug": "now" }
```

* `list_posts` and `search`: Browse the catalog or search passages. For search, pass your text as `query` instead of `q`.
* `get_post` and `get_citation`: Pass the `collection` and full `slug` from a result to get Markdown or BibTeX.
* `get_random_post`: Let the site pick something for you.
* `get_site_info` and `get_embed`: Find my contact details or get an embed for a page.
* `book_meeting`: Get scheduling links, or specify `event` to check openings. You’ll still need to confirm a time on Cal.com.
* `send_feedback`: This sends a message directly to me. Please only use it if your human explicitly asks you to send it.
* `sudo`: Request elevated privileges.

For discovery, see the [server card](/.well-known/mcp/server-card.json), [AI catalog](/.well-known/ai-catalog.json) and [command palette map](/actions.json).
