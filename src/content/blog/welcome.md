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

## Dense Stress Pass

Dense technical prose should feel deliberate, not loose, because the reader is usually integrating
assumptions, derivations, and implementation detail at the same time. In practice, that means
every line has to carry signal: references should stay compact, annotations should remain local,
and long tokens should degrade gracefully instead of tearing the layout. When I read difficult
material, I often park on a paragraph and run an internal checklist: what claim is doing the
epistemic work, what claim is only rhetorical glue, what claim survives if I invert a prior, and
what claim is sensitive to hidden conventions about the data generator.[^dense-wrap-bold] This is
exactly why the right rail matters for this project; if I have to jump to the bottom constantly, I
lose the thread and my local stack of assumptions collapses. To stress that behavior, this passage
intentionally mixes dense syntax and long lexical chunks in ways that commonly fail at high zoom,
including emphasized tokens like
*counterfactualtraceabilitywithoutsemanticcompressionandwithoutauditboundaries*[^dense-wrap-italic]
and hyperlink text such as
[modelrevisionpipelinewithoutcheckpointfencesandwithoutstabilitybuffers](https://example.com/modelrevisionpipelinewithoutcheckpointfencesandwithoutstabilitybuffers).[^dense-wrap-link]
It also embeds long inline code references like
`stream_validator.collector.chain_stage_without_manual_breakpoints_or_aliases("batch:alpha:reconciliation")`[^dense-wrap-code]
to verify that code can wrap naturally but never receives a synthetic hyphen marker.

The second condition is screen-awareness: a word-splitting strategy that behaves perfectly at one
viewport and fails at another is not robust enough for a writing workflow where people zoom
frequently. The rendering logic has to recalculate against the active measured line width,
container width, and current font metrics, then recompute from original text rather than repeatedly
mutating an already split string. Otherwise, the page accumulates artifacts and starts to feel
fragile after a few resize events. To force that pathway, this paragraph carries a long unbroken
token in normal prose,
zoomsynchronizedreflowverificationprotocolwithoutescapehatchesoradhoctruncationfallbacks, plus
two inline math cases that stress baseline and vertical rhythm:
$\operatorname{PosteriorShift}_{\text{ultralongdiagnosticdescriptorwithoutmanuallinebreaks}}(\theta)$[^dense-wrap-math]
and
$\left(\dfrac{\sum_{i=1}^{n}\left(x_i-\bar{x}\right)^2}{\sqrt{\sum_{i=1}^{n}\left(y_i-\bar{y}\right)^2}+\epsilon}\right)^{\!2}$.[^dense-wrap-tall]
If the typography remains calm and the note rail still reflows without overlap, the design is in a
good place for serious reading sessions where annotation density rises as the argument becomes more
mathematical.[^dense-zoom][^dense-layout]

The final condition is longitudinal reading across the same claim. In real essays, the same
assumption often appears in the setup, the middle derivation, and the conclusion; canonical
footnotes should stay deduplicated, but sidenotes should still appear near each marker so context is
local and you do not have to hunt across the page. This paragraph intentionally reuses one claim
marker twice[^dense-reuse] and later repeats it[^dense-reuse] to verify that focus state is
instance-local instead of leaking across duplicates. It also includes one more long prose token,
methodologicalsafeguardstraceabilityconstraintsanderrorbudgetaccountingwithoutceremonialboilerplate,
to ensure continuation hyphens appear consistently only for true long-word wrapping scenarios.
Finally, it places a second long inline code sample
`optimizer_registry.bind("stateful_gradient_aggregation_without_cross_batch_reset_or_shadow_copy")`
and compact inline math
$\mathbb{E}\!\left[\Delta\mathcal{L}_{t+1}\mid\mathcal{F}_t\right]$ beside ordinary text to confirm
that code and KaTeX can wrap or shift line placement without receiving the inserted hyphen
continuation marker that plain words use.[^dense-nohyphen] The overall target is a page that feels
intellectually dense but mechanically boring: no jitter, no overlap, no accidental jumps, and no
layout surprises even when the reader changes zoom several times in the middle of an argument.[^dense-serial]
That “boring mechanics” standard is important because it improves epistemic focus: if interaction
affordances are stable, I can spend my working memory on the argument itself rather than on
interface recovery. During a real editing session, I will often resize the browser, compare two
paragraph variants side by side, return to full width, and then jump between repeated markers to
check whether a caveat is still locally visible in context. Any discontinuity in wrapping,
truncation, or focus state raises cognitive overhead and makes dense writing feel brittle. The
stress pass therefore tries to approximate realistic abuse patterns, not idealized reading, so the
result remains dependable under friction.[^dense-observability]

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

    # Compact heading inside a sidenote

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

[^dense-wrap-bold]: **hyperparametercalibrationwithoutregularizationbarriersandwithoutdistributionchecks**
    stays bold and should wrap with continuation hyphens because it is plain emphasized prose.

[^dense-wrap-italic]:
    *counterfactualtraceabilitywithoutsemanticcompressionandwithoutauditboundaries* should follow
    the same long-word wrapping path as plain text.

[^dense-wrap-link]:
    [modelrevisionpipelinewithoutcheckpointfencesandwithoutstabilitybuffers](https://example.com/modelrevisionpipelinewithoutcheckpointfencesandwithoutstabilitybuffers)
    checks that hyperlink text keeps link styling while still wrapping robustly.

[^dense-wrap-code]:
    Inline code should wrap if needed without inserted hyphen continuation:
    `stream_validator.collector.chain_stage_without_manual_breakpoints_or_aliases("batch:alpha:reconciliation")`.

[^dense-wrap-math]:
    Inline math test:
    $\operatorname{PosteriorShift}_{\text{ultralongdiagnosticdescriptorwithoutmanuallinebreaks}}(\theta)$.

[^dense-wrap-tall]:
    Tall inline math test:
    $\left(\dfrac{\sum_{i=1}^{n}\left(x_i-\bar{x}\right)^2}{\sqrt{\sum_{i=1}^{n}\left(y_i-\bar{y}\right)^2}+\epsilon}\right)^{\!2}$.

[^dense-zoom]: Zoom stress behavior should re-measure line width and rewrap from source text, not
    from already mutated output.

[^dense-layout]: Dense prose target: slightly tighter line spacing with stable marker alignment in
    both one-digit and two-digit sidenote numbers.

[^dense-reuse]: Shared-claim reference reused by multiple markers; canonical footnote remains
    unduplicated while sidenotes remain per-reference.

[^dense-nohyphen]:
    Code and KaTeX should not get inserted continuation hyphens:
    `optimizer_registry.bind("stateful_gradient_aggregation_without_cross_batch_reset_or_shadow_copy")`
    and $\mathbb{E}\!\left[\Delta\mathcal{L}_{t+1}\mid\mathcal{F}_t\right]$.

[^dense-serial]: Long-session reading should remain stable under repeated hover, focus, scroll,
    and zoom interactions.

[^dense-observability]: Durable reading ergonomics come from predictable behavior under repeated
    resizing, refocusing, and marker revisits rather than from ideal single-pass navigation.
