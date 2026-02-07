# Academic Blog Scaffold (Astro)

This project is a static, Markdown-first blog scaffold designed for:

- inline and display LaTeX
- syntax-highlighted code blocks + inline code
- LessWrong-style sidenotes that also remain standard footnotes

## Run locally

```bash
npm install
npm run dev
```

Build output:

```bash
npm run build
```

## Authoring workflow

1. Add a Markdown file to `src/content/blog`.
2. Include frontmatter:

```md
---
title: "Post title"
description: "Optional short description"
pubDate: 2026-02-07
tags: ["example"]
---
```

3. Write content in standard Markdown.

## Formatting rules

- Inline math: `$...$`
- Display math: `$$...$$`
- Inline code: `` `code` ``
- Code block:

````md
```python
print("hello")
```
````

- Sidenotes/footnotes:

```md
Sentence with a note.[^my-note]

[^my-note]: Footnote text goes here.
```

The runtime reads regular footnotes and renders them as margin sidenotes on desktop, while
retaining the footnote section for mobile/accessibility.

# KaushikReddy.xyz
