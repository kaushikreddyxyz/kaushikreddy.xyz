---
title: "Formatting & Layout Stress Test"
description: "Exercises every rendering feature: math, code, sidenotes, tables, and dense typography."
pubDate: 2026-01-15
tags:
  - demo
  - math
  - stress-test
---

## Inline Math and Prose

This starter section tests inline math interleaved with dense prose. An expression like
$\mu_n=\frac{\mu_0/\sigma_0^2 + n\bar{x}/\sigma^2}{1/\sigma_0^2 + n/\sigma^2}$ should sit
comfortably inside a normal paragraph without breaking the line rhythm.[^math-rendering]

A second inline expression with subscripts and operators:
$\mathbb{E}\!\left[\Delta\mathcal{L}_{t+1}\mid\mathcal{F}_t\right]$ should also flow
naturally.[^math-note]

### A Bayesian Update in Code

Inline code references like `jax.grad(loss_fn)` or `torch.compile(model)` should stay compact.[^code-note]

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

## Display Math

Display equations should center cleanly and not interfere with the sidenote rail:

$$
\log p(\theta \mid D) = \log p(\theta) + \sum_{i=1}^{n} \log p(x_i \mid \theta) - \log p(D)
$$

A second display equation with more vertical complexity:[^display-note]

$$
\hat{W}_{\text{proj}} = W_{\text{proj}} + \frac{(\mathbf{v}_1 - W_{\text{proj}} \, \mathbf{k}_1) \, \mathbf{k}_1^\top}{\mathbf{k}_1^\top \mathbf{k}_1}
$$

## Tables

| Method | Efficacy | Generalization | Specificity |
|--------|----------|---------------|-------------|
| Fine-tuning | 92% | 41% | 63% |
| ROME | 99% | 94% | 98% |
| MEMIT | 98% | 91% | 97% |
| Constrained FT | 95% | 72% | 85% |

## Blockquotes and Nested Lists

> The MLP layers of a transformer are not merely nonlinear feature extractors. They function as distributed associative memories, with each neuron contributing a fragment of the retrieval.

Nested list structure:

- **Causal tracing** identifies critical mediators
  - Clean run: record all hidden states
  - Corrupted run: perturb subject embeddings
  - Restoration: patch in clean states one at a time
- **ROME** modifies the MLP weight matrix
  1. Compute context-invariant key
  2. Optimize target value vector[^value-note]
  3. Apply rank-one update to $W_{\text{proj}}$

## Dense Stress Pass

Dense technical prose should feel deliberate, not loose. Every line carries signal: references
stay compact, annotations remain local, and long tokens degrade gracefully instead of tearing the
layout.[^dense-bold] This is exactly why sidenotes matter for research writing; if you have to jump
to the bottom of the page constantly, you lose the thread and your local stack of assumptions
collapses.

To stress wrapping, this paragraph includes emphasized long tokens like
*counterfactualtraceabilitywithoutsemanticcompressionandwithoutauditboundaries*[^dense-italic]
and hyperlink text such as
[modelrevisionpipelinewithoutcheckpointfences](https://example.com/modelrevisionpipelinewithoutcheckpointfences).[^dense-link]

It also embeds a long inline code reference:
`stream_validator.collector.chain_stage_without_manual_breakpoints_or_aliases("batch:alpha:reconciliation")`[^dense-code]
to verify that code wraps naturally.

### Zoom and Reflow Behavior

Screen-awareness matters: a wrapping strategy that works at one viewport and fails at another is
not robust enough. This paragraph carries a long unbroken token in normal prose,
zoomsynchronizedreflowverificationprotocolwithoutescapehatchesoradhoctruncationfallbacks, plus
two inline math cases that stress baseline alignment:
$\operatorname{PosteriorShift}_{\text{ultralongdiagnosticdescriptorwithoutmanuallinebreaks}}(\theta)$[^dense-math]
and
$\left(\dfrac{\sum_{i=1}^{n}\left(x_i-\bar{x}\right)^2}{\sqrt{\sum_{i=1}^{n}\left(y_i-\bar{y}\right)^2}+\epsilon}\right)^{\!2}$.[^dense-tall]

### Sidenote Density

This section packs footnote references close together to stress sidenote collision detection.
First claim.[^claim-a] Second claim.[^claim-b] Third claim.[^claim-c] These three should stack
neatly in the margin without overlapping.

A paragraph with a reused reference: this claim appears here[^reused] and again here[^reused] to verify
that each instance gets its own sidenote positioned near its reference.

---

## TypeScript Code Block

```typescript
interface FactualEdit {
  subject: string;
  relation: string;
  oldObject: string;
  newObject: string;
  layer: number;
}

function applyROME(
  model: TransformerModel,
  edit: FactualEdit,
): TransformerModel {
  const key = computeSubjectKey(model, edit.subject, edit.layer);
  const value = optimizeTargetValue(model, edit, key);

  const W = model.layers[edit.layer].mlp.W_proj;
  const residual = subtractMatVec(value, matVec(W, key));
  const delta = outerProduct(residual, key);
  const scale = 1 / dot(key, key);

  model.layers[edit.layer].mlp.W_proj = addMat(W, scaleMat(delta, scale));
  return model;
}
```

## Open Questions

#### How distributed is factual storage really?

Causal tracing reveals *dominant* sites of mediation, but a long tail of smaller contributions
from other components may exist.[^distributed]

#### What is the relationship between factual recall and in-context learning?

Models can acquire new facts from their context window. Whether in-context and parametric facts
share retrieval mechanisms remains open.[^icl]

[^math-rendering]: Write inline equations with `$...$` and display equations with `$$...$$`. KaTeX
    renders at build time, so there is no client-side JavaScript cost for math.

[^math-note]: Conditional expectations with calligraphic filtration symbols are a good test of
    KaTeX's font rendering across different baseline alignments.

[^code-note]: Fenced code blocks get syntax highlighting from Shiki with the solarized-light
    theme. Inline code is styled separately for high-contrast readability.

[^display-note]: The Sherman-Morrison formula connection becomes clearer when you consider the
    constraint that $\hat{W}$ should satisfy $\hat{W}\mathbf{k}_1 = \mathbf{v}_1$ while minimizing
    $\|\hat{W} - W\|_F$. The solution is exactly a rank-one perturbation.

[^value-note]: The target value vector $\mathbf{v}_1$ is optimized via gradient descent so that
    the model produces the desired new fact. A regularization term $\lambda\|\mathbf{v}\|^2$
    prevents drift from the manifold of typical value vectors.

[^dense-bold]: **hyperparametercalibrationwithoutregularizationbarriersandwithoutdistributionchecks**
    stays bold and should wrap cleanly because it is plain emphasized prose.

[^dense-italic]:
    *counterfactualtraceabilitywithoutsemanticcompressionandwithoutauditboundaries* should follow
    the same long-word wrapping path as plain text.

[^dense-link]:
    [modelrevisionpipelinewithoutcheckpointfences](https://example.com/modelrevisionpipelinewithoutcheckpointfences)
    checks that hyperlink text keeps link styling while wrapping.

[^dense-code]:
    Inline code should wrap without artifacts:
    `stream_validator.collector.chain_stage_without_manual_breakpoints_or_aliases("batch:alpha:reconciliation")`.

[^dense-math]:
    Inline math with a long subscript descriptor:
    $\operatorname{PosteriorShift}_{\text{ultralongdiagnosticdescriptorwithoutmanuallinebreaks}}(\theta)$.

[^dense-tall]:
    Tall inline math:
    $\left(\dfrac{\sum_{i=1}^{n}\left(x_i-\bar{x}\right)^2}{\sqrt{\sum_{i=1}^{n}\left(y_i-\bar{y}\right)^2}+\epsilon}\right)^{\!2}$.
    This exercises vertical rhythm when math is taller than surrounding text.

[^claim-a]: First densely-packed sidenote. Short and to the point.

[^claim-b]: Second sidenote immediately below. Tests collision detection between closely-spaced
    margin notes.

[^claim-c]: Third sidenote in the cluster. If all three render without overlap, the collision
    avoidance logic is working correctly.

[^reused]: This footnote is referenced twice in the text. Each reference should produce its own
    sidenote positioned near the reference point, not a single shared sidenote.

[^distributed]: The distinction between *mediation* and *storage* remains open. A component can
    mediate a prediction without being the sole site of storage.

[^icl]: Recent work suggests parametric and in-context knowledge may use partially overlapping
    circuits, but the mechanistic picture is still incomplete.
