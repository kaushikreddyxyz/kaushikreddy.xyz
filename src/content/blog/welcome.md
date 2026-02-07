---
title: "A First Post with Math, Code, and Dense Sidenotes"
description: "Demonstrates inline LaTeX, code formatting, and LessWrong-style stacked sidenotes."
pubDate: 2026-02-07
tags:
  - demo
  - math
  - notes
---

This starter post is intentionally dense so you can validate the reading experience quickly.
Inline math works as expected, so expressions like $f(x)=\int_0^\infty e^{-xt}g(t)\,dt$ can stay in
flow without formatting hacks.[^math-style]

The same is true for technical prose. You can reference implementation details with inline code,
for example `torch.compile(model)` or `jax.jit(loss_fn)`, and switch to a full code block only
when it helps legibility.[^code-inline][^code-block][^workflow-note]

```python
from math import sqrt

def posterior_mean(mu0: float, sigma0: float, xbar: float, sigma: float, n: int) -> float:
    precision_prior = 1.0 / (sigma0 ** 2)
    precision_data = n / (sigma ** 2)
    return (precision_prior * mu0 + precision_data * xbar) / (precision_prior + precision_data)

print(round(posterior_mean(0.0, 1.0, 0.24, 0.6, 40), 4))
```

When multiple notes appear in the same vertical neighborhood, the desktop layout auto-detects
overlap, compresses them into a stack, and expands the stack on hover or focus.[^stack-1][^stack-2][^stack-3][^stack-4]
The mobile layout still uses normal footnotes, so readability degrades gracefully instead of
depending on a fragile interaction model.

Display math is supported too:

$$
\mu_n=\frac{\frac{1}{\sigma_0^2}\mu_0+\frac{n}{\sigma^2}\bar{x}}{\frac{1}{\sigma_0^2}+\frac{n}{\sigma^2}}.
$$

[^math-style]: You can write inline equations with `$...$` and display equations with `$$...$$`.
    KaTeX renders these at build time from Markdown.

[^code-inline]: Inline code snippets are styled independently from prose and remain readable even
    in long paragraphs.

[^code-block]: Fenced code blocks use Shiki syntax highlighting through Astro's Markdown pipeline.
    Language fences such as ` ```python ` or ` ```ts ` are supported by default.

[^workflow-note]: Authoring flow: add a `.md` file under `src/content/blog`, commit, and deploy.
    No hand-tuning of HTML should be required for normal posts.

[^stack-1]: This intentionally long note exists to force spatial pressure in the sidenote rail.
    It should collapse into a stack when neighboring notes occupy the same region.

[^stack-2]: In compressed mode, the first note in the stack gets an explicit "Expand" control.
    Hovering the marker or the note also expands that cluster.

[^stack-3]: Marker hover highlights the sidenote and the corresponding footnote entry below.
    The reverse interaction is also wired, so note hover highlights the marker.

[^stack-4]: Footnotes remain in the document as the canonical fallback for accessibility and
    narrow screens; the sidenotes are a rendering enhancement, not a separate source format.

