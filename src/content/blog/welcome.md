---
title: "A LessWrong-Style Demo Post (Math, Code, Images, and Hover Sidenotes)"
description: "Demonstrates a LessWrong-like reading layout with a left outline rail, inline math, code, and expandable sidenotes."
pubDate: 2026-02-07
tags:
  - demo
  - math
  - notes
---

## Human Data

This starter post is tuned for dense technical writing. Inline math such as
$\mu_n=\frac{\mu_0/\sigma_0^2 + n\bar{x}/\sigma^2}{1/\sigma_0^2 + n/\sigma^2}$ can stay inside
normal prose without forcing a separate block.[^math-rendering]

The left side now tracks document structure while you scroll, including the active heading and
an estimate of how far the next section is xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.[^toc-note]

### A practical Bayesian update

Inline code and full code blocks are both first-class. For short references, use
`jax.grad(loss_fn)` or `torch.compile(model)`.[^code-note]

```python
from dataclasses import dataclass

@dataclass
class GaussianPosterior:
    mean: float
    variance: float


def posterior(mu0: float, sigma0: float, xbar: float, sigma: float, n: int) -> GaussianPosterior:
    prior_precision = 1.0 / (sigma0 ** 2)
    data_precision = n / (sigma ** 2)
    mean = (prior_precision * mu0 + data_precision * xbar) / (prior_precision + data_precision)
    variance = 1.0 / (prior_precision + data_precision)
    return GaussianPosterior(mean=mean, variance=variance)


print(posterior(0.0, 1.0, 0.18, 0.55, 60))
```

## Visual Intuition

The image block format is intentionally simple HTML so the same markdown file stays portable.
You can set alignment with classes and dimensions with CSS variables on `style`.[^figure-syntax]

<figure class="post-figure align-center" style="--figure-width: 34rem;">
  <img src="/images/brain-layers.svg" alt="Layered neural representation" />
  <figcaption>Centered figure. Use <code>align-center</code> and set width with <code>--figure-width</code>.</figcaption>
</figure>

<figure class="post-figure align-right" style="--figure-width: 15rem; --figure-height: 11rem;">
  <img src="/images/data-ribbon.svg" alt="Data ribbon visualization" />
  <figcaption>Right-aligned figure with explicit height.</figcaption>
</figure>

This paragraph wraps naturally around a right-aligned figure on desktop. On smaller screens,
all figure alignments gracefully collapse to centered blocks.

<figure class="post-figure align-left" style="--figure-width: 16rem; --figure-height: 10rem;">
  <img src="/images/equation-grid.svg" alt="Equation grid sketch" />
  <figcaption>Left-aligned figure for in-flow side illustrations.</figcaption>
</figure>

Left alignment works the same way and is useful for diagrams that support the nearby paragraph.

## Long Sidenote Behavior

The sidenote system is now non-stacked and hover-driven. A long note remains compressed until the
reader hovers or focuses the marker.[^very-long-hover-note]

Display math still works as expected:

$$
\log p(\theta \mid D) = \log p(\theta) + \sum_{i=1}^n \log p(x_i \mid \theta) - \log p(D).
$$

## Notes on Authoring

Use normal Markdown plus standard footnote syntax.[^workflow-note] The renderer keeps footnotes in
place for mobile/accessibility and adds a desktop sidenote rail automatically.

A shared claim can be referenced early[^shared-claim] and later[^shared-claim] without duplicating
the canonical footnote entry.

Sidenotes should preserve basic formatting fidelity: compact headers, links, italics, bold text,
inline code, and inline math.[^format-stress]

Heavy block content can stay in canonical footnotes and be intentionally omitted from the sidenote
rail.[^block-only]

[^math-rendering]: Write inline equations with `$...$` and display equations with `$$...$$`. KaTeX
    renders at build time.

[^toc-note]: The left rail uses your `h2`, `h3`, and `h4` headings. It highlights the current
    section and shows progress toward the next heading.

[^code-note]: Fenced code blocks get syntax highlighting from Shiki, while inline code is styled
    separately for high-contrast technical prose.

[^figure-syntax]: Figure pattern:
    
    <figure class="post-figure align-right" style="--figure-width: 18rem; --figure-height: 12rem;">
      <img src="/images/example.svg" alt="description" />
      <figcaption>Caption text here.</figcaption>
    </figure>

[^very-long-hover-note]: This note is deliberately long to validate hover-only expansion behavior.
    In the collapsed state, the note is truncated so it does not dominate the right rail. On hover,
    the full content expands and the note column reflows around that expanded height.
    xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

    The intended behavior mirrors LessWrong's reading ergonomics: references remain compact while
    still allowing deep side commentary when needed. This pattern is especially helpful in academic
    writing where annotations can include assumptions, caveats, or alternate derivations.

    In practice, this avoids forcing the reader to jump to the page bottom for every substantial
    annotation while still preserving ordinary footnotes as the canonical fallback representation.

[^workflow-note]: Authoring workflow remains simple: add markdown in `src/content/blog`, commit,
    and deploy. No manual HTML tweaking is required for math, code, or standard notes.

[^shared-claim]: Reused references should keep one canonical footnote entry while generating one
    sidenote per marker.

[^format-stress]:

    #### Compact heading inside a sidenote

    This line mixes **bold emphasis**, *italics*, [a hyperlink](https://example.com), inline code
    `torch.nn.Module`, and inline math $p(\theta \mid x)$ in one place.

    This paragraph is intentionally long so formatting spans more than one line in the sidenote
    rail, and it includes another long token to stress wrapping behavior:
    xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.

    Nested note references should map to their own sidenotes near the nested marker.[^nested-stress]

[^nested-stress]: Nested sidenote check with **bold**, *italics*, `numpy.ndarray`, and inline
    math $E[X]=\mu$.

[^block-only]: This footnote includes block-level content to confirm it stays in canonical
    footnotes while the sidenote rail omits it.

    ```python
    def square(x: float) -> float:
        return x * x
    ```

    $$
    \int_0^1 x^2 \, dx = \frac{1}{3}
    $$

    ![Decorative ribbon](/images/data-ribbon.svg)
