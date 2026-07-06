function initSidebar(): void {
  const content = document.querySelector('.post-content') as HTMLElement | null;
  if (!content) return;

  const headingEls = Array.from(
    content.querySelectorAll<HTMLElement>('h2[id], h3[id]')
  ).filter((el) => !el.closest('[data-footnotes]'));

  if (headingEls.length === 0) return;

  const sidebar = document.createElement('nav');
  sidebar.className = 'scroll-sidebar';
  sidebar.setAttribute('aria-label', 'Document outline');

  const titleEl = document.querySelector<HTMLElement>('.post-header h1');

  function createDot(): SVGSVGElement {
    const NS = 'http://www.w3.org/2000/svg';
    const dot = document.createElementNS(NS, 'svg');
    dot.setAttribute('class', 'sidebar-dot');
    dot.setAttribute('viewBox', '0 0 13 13');
    dot.setAttribute('width', '13');
    dot.setAttribute('height', '13');
    dot.setAttribute('aria-hidden', 'true');
    const halo = document.createElementNS(NS, 'circle');
    halo.setAttribute('cx', '6.5');
    halo.setAttribute('cy', '6.5');
    halo.setAttribute('r', '6');
    halo.setAttribute('class', 'sidebar-dot-halo');
    dot.appendChild(halo);
    const inner = document.createElementNS(NS, 'circle');
    inner.setAttribute('cx', '6.5');
    inner.setAttribute('cy', '6.5');
    inner.setAttribute('r', '2');
    inner.setAttribute('class', 'sidebar-dot-inner');
    dot.appendChild(inner);
    return dot;
  }

  const track = document.createElement('div');
  track.className = 'sidebar-track';

  const line = document.createElement('div');
  line.className = 'sidebar-line';
  track.appendChild(line);

  const progressBar = document.createElement('div');
  progressBar.className = 'sidebar-progress';
  track.appendChild(progressBar);

  // The post title is part of the track: its dot marks document position
  // 0 (exactly proportional, like every other knot), but the item is
  // pinned at the rail top — its transform cancels the pan each frame,
  // so other headings slide underneath it instead of it scrolling away.
  let titleItem: HTMLAnchorElement | null = null;
  let titleLabel: HTMLElement | null = null;
  if (titleEl) {
    titleItem = document.createElement('a');
    titleItem.className = 'sidebar-item sidebar-item-title';
    titleItem.href = '#';
    const tDot = createDot();
    const tLabel = document.createElement('span');
    tLabel.className = 'sidebar-label sidebar-title';
    tLabel.textContent = titleEl.textContent || '';
    titleLabel = tLabel;
    titleItem.appendChild(tDot);
    titleItem.appendChild(tLabel);
    track.appendChild(titleItem);
    titleItem.addEventListener('click', (e) => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // ── Layout contract & tuning constants ──
  // The sidebar self-calibrates from live measurements (content left edge,
  // header height, label heights, document height), so site redesigns
  // (nav, fonts, measure) are absorbed automatically on the next refresh.
  // The only structural assumptions are the selectors used above:
  // `.post-content` with `h2[id]/h3[id]`, and optionally `.post-header h1`
  // + `.post-meta time` for the rail header. Everything below is a knob.
  const PAD_TOP_PCT = 6;
  const RAIL_PAD_TOP = 24;
  const RAIL_PAD_BOT = 28;
  const MIN_GAP_PX = 10;
  // Gap kept between the track's end and the footer as it pushes in.
  const FOOTER_GAP = 12;
  // Where a clicked heading lands, as a fraction of the viewport height.
  const LANDING_FRAC = 0.1;
  // Active-highlight threshold, derived from LANDING_FRAC so a clicked
  // heading always ends up highlighted.
  const HIGHLIGHT_FRAC = LANDING_FRAC + 0.05;

  interface HeadingEntry {
    el: HTMLElement;
    link: HTMLElement;
    docTop: number;
    pos: number;
  }

  const headings: HeadingEntry[] = [];

  headingEls.forEach((el) => {
    const link = document.createElement('a');
    link.className = 'sidebar-item';
    const level = parseInt(el.tagName.slice(1), 10);
    link.classList.add(`level-${level}`);
    link.href = `#${el.id}`;

    const dot = createDot();

    const label = document.createElement('span');
    label.className = 'sidebar-label';
    label.textContent = el.textContent || '';

    link.appendChild(dot);
    link.appendChild(label);
    track.appendChild(link);

    headings.push({ el, link, docTop: 0, pos: 0 });

    link.addEventListener('click', (e) => {
      e.preventDefault();
      const top =
        el.getBoundingClientRect().top +
        window.scrollY -
        window.innerHeight * LANDING_FRAC;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    });
  });

  const railView = document.createElement('div');
  railView.className = 'sidebar-railview';
  railView.appendChild(track);
  sidebar.appendChild(railView);
  document.body.appendChild(sidebar);

  // End-of-post spacer, sized so the LAST heading can be scrolled to the
  // same landing position as every other heading. Without it, a short
  // final section clamps the scroll early and the last heading can never
  // reach the top of the screen.
  const endSpacer = document.createElement('div');
  endSpacer.className = 'post-end-spacer';
  endSpacer.setAttribute('aria-hidden', 'true');
  (content!.closest('.post') || content!).appendChild(endSpacer);

  function sizeEndSpacer(): void {
    const vpH = window.innerHeight;
    const last = headings[headings.length - 1];
    const lastTop = () => last.el.getBoundingClientRect().top + window.scrollY;
    // Scrolling to lastTop - LANDING_FRAC*vpH requires the document to be
    // at least lastTop + (1 - LANDING_FRAC)*vpH tall. Model-based pass:
    const current = endSpacer.offsetHeight;
    const baseDocH = document.documentElement.scrollHeight - current;
    const needed = Math.max(
      0,
      Math.ceil(lastTop() + (1 - LANDING_FRAC) * vpH - baseDocH)
    );
    if (Math.abs(needed - current) > 1) {
      endSpacer.style.height = `${needed}px`;
    }
    // Closed-loop pass: whatever layout actually did (margin collapse,
    // scrollbars, late font shifts), verify the scroll target is truly
    // reachable and absorb any residual shortfall.
    const shortfall = Math.ceil(
      lastTop() +
        (1 - LANDING_FRAC) * vpH -
        document.documentElement.scrollHeight
    );
    if (shortfall > 0) {
      endSpacer.style.height = `${endSpacer.offsetHeight + shortfall}px`;
    }
  }

  let railTop = 0;
  let viewH = 0;
  let trackH = 0;
  let usable = 0;
  let docH = 0;
  let knotDoc: number[] = [];
  let cumRail: number[] = [];
  let panCentered = false;
  let panQ0 = 0;
  let panQ1 = 1;

  function gapBetween(a: HeadingEntry, b: HeadingEntry, minGap: number): number {
    return (a.link.offsetHeight + b.link.offsetHeight) / 2 + minGap;
  }

  // Truncation ladder: a legality fallback ONLY (used when full labels
  // cannot satisfy the bar-fit ceiling and the alternative is hiding the
  // sidebar) — never to shorten an already-legal track.
  const LEVELS = ['', 'clamp-2', 'clamp-1'];

  function applyLevel(cls: string): void {
    sidebar.classList.remove('clamp-2', 'clamp-1');
    if (cls) sidebar.classList.add(cls);
  }

  // ── Segment compression (the proportionality relaxation) ──
  //
  // Each between-headings segment contributes rail length proportional to
  // warp(d) = sqrt(T² + d²) rather than its raw document length d. This is
  // a SMOOTH floor: segments much longer than T stay exactly proportional
  // (warp(d) ≈ d), back-to-back headings get ≈ T, and small amounts of
  // text in between blend continuously — no if/then special cases.
  // T = 0 disables warping entirely (pure proportionality); larger T
  // compresses tight pairs harder. Set per post via the frontmatter field
  // `sidebarCompression: auto | 0 | <px>`; "auto" sweeps T and picks the
  // least compression within 5% of the shortest legal track.
  const compressionRaw = (content!.dataset.sidebarCompression || 'auto').trim();
  const compressionSetting: 'auto' | number =
    compressionRaw === 'auto' ? 'auto' : Math.max(0, parseFloat(compressionRaw) || 0);

  function warp(d: number, T: number): number {
    return Math.sqrt(T * T + d * d);
  }

  // Segment j spans knotDoc[j]..knotDoc[j+1]. Head (j=0) and tail (last)
  // segments carry no label constraint and are never warped.
  function segWeights(segs: number[], T: number): { w: number[]; sigma: number } {
    const w = segs.map((d, j) =>
      j === 0 || j === segs.length - 1 ? Math.max(d, 0) : warp(d, T)
    );
    return { w, sigma: w.reduce((a, b) => a + b, 0) };
  }

  // Minimal legal scale for a given T: every pair's rail share
  // S * w[j] / sigma must hold its measured label gap. gaps[j] pairs
  // with segment j: gaps[0] is the sticky title vs the first heading
  // (over the head segment), gaps[j>0] are between headings j-1 and j.
  function minScaleFor(T: number, gaps: number[], segs: number[]): number {
    const { w, sigma } = segWeights(segs, T);
    let s = 0;
    for (let i = 0; i < gaps.length; i++) {
      if (gaps[i] <= 0) continue;
      const wi = w[i];
      if (wi <= 0) return Infinity;
      s = Math.max(s, (gaps[i] * sigma) / wi);
    }
    return s;
  }

  function chooseT(gaps: number[], segs: number[]): number {
    if (compressionSetting !== 'auto') return compressionSetting;
    const cands = [0];
    for (let t = 8; t < docH / 2; t *= 2) cands.push(t);
    let bestS = Infinity;
    for (const t of cands) bestS = Math.min(bestS, minScaleFor(t, gaps, segs));
    for (const t of cands) {
      if (minScaleFor(t, gaps, segs) <= bestS * 1.05) return t;
    }
    return 0;
  }

  function calculatePositions(): void {
    const windowH = window.innerHeight;
    docH = document.documentElement.scrollHeight;
    if (docH <= 0 || windowH <= 0) return;

    // The rail spans from just below the menubar to the bottom: the
    // title is a sticky track item (see above), not reserved space.
    const chromeH =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--chrome-h')
      ) || 34;
    railTop = Math.max((windowH * PAD_TOP_PCT) / 100, chromeH + 22);
    railView.style.top = `${railTop}px`;
    viewH = windowH - railTop;

    headings.forEach((h) => {
      h.docTop = h.el.getBoundingClientRect().top + window.scrollY;
    });

    // Hard invariants, in order: (1) dots sit at exactly proportional
    // document positions — never nudged; (2) labels never overlap;
    // (3) the viewport bar, whose track height is scale*windowH/docH,
    // always fits fully inside the rail. (3) fixes the one immovable
    // ceiling on the scale; when full labels would need more than that,
    // truncate them (2 lines, then 1) to shrink the needed scale; if even
    // one-line labels can't satisfy it, hide the sidebar entirely rather
    // than break a rule.
    const spanPads = RAIL_PAD_TOP + RAIL_PAD_BOT;
    sidebar.classList.remove('rules-unmet');

    const knots = [0, ...headings.map((h) => h.docTop), docH];
    const segs: number[] = [];
    for (let j = 1; j < knots.length; j++) segs.push(knots[j] - knots[j - 1]);

    // Minimal track: the scale is exactly the smallest value at which
    // full labels fit the (possibly warped) proportional map. Truncation
    // levels only enter if the bar-fit ceiling is otherwise unreachable.
    let accepted = false;
    let S = 0;
    let w: number[] = [];
    let sigma = 0;
    for (const cls of LEVELS) {
      applyLevel(cls);
      // gaps[0]: the title item is top-anchored at the doc-start knot,
      // so the first heading (dot-centered) needs the title's full
      // height plus half its own before the head segment ends.
      const headGap = titleItem
        ? titleItem.offsetHeight + headings[0].link.offsetHeight / 2 + MIN_GAP_PX
        : 0;
      const gaps: number[] = [headGap];
      for (let i = 1; i < headings.length; i++) {
        gaps.push(gapBetween(headings[i - 1], headings[i], MIN_GAP_PX));
      }
      const T = chooseT(gaps, segs);
      const sw = segWeights(segs, T);
      const sMin = minScaleFor(T, gaps, segs);
      // Bar-fit ceiling: the warped length of the worst viewport-sized
      // window, scaled, must fit inside the rail.
      const winW = maxWindowWeight(sw.w, knots, Math.min(windowH, docH));
      const sCeil = winW > 0 ? ((viewH - spanPads) * sw.sigma) / winW : Infinity;
      if (sMin <= sCeil) {
        const floor = Math.min(viewH - spanPads, sCeil);
        S = Math.min(Math.max(sMin, floor), sCeil);
        w = sw.w;
        sigma = sw.sigma;
        accepted = true;
        break;
      }
    }
    if (!accepted) {
      applyLevel('');
      sidebar.classList.add('rules-unmet');
      usable = 0;
      knotDoc = [];
      return;
    }

    knotDoc = knots;
    cumRail = [RAIL_PAD_TOP];
    for (let j = 0; j < w.length; j++) {
      cumRail.push(cumRail[j] + (S * w[j]) / sigma);
    }
    headings.forEach((h, i) => {
      h.pos = cumRail[i + 1];
    });
    trackH = RAIL_PAD_TOP + S + RAIL_PAD_BOT;
    usable = S;
    // Progress pan endpoints: bar-center in track coordinates at the two
    // scroll extremes. The pan advances in proportion to the bar's own
    // progress between them, so the rail never moves backward on screen,
    // and when the map is unwarped the on-screen speed is exactly
    // constant. Fall back to the centered pan if the knot check finds any
    // scroll position where the bar would poke outside the rail.
    const vpH = Math.min(windowH, docH);
    panQ0 = (docToTrack(0) + docToTrack(vpH)) / 2;
    panQ1 = (docToTrack(docH - vpH) + docToTrack(docH)) / 2;
    panCentered = !progressPanVisible(vpH);
    track.style.height = `${trackH}px`;
    line.style.top = `${RAIL_PAD_TOP}px`;
    line.style.height = `${trackH - RAIL_PAD_TOP - RAIL_PAD_BOT}px`;
    headings.forEach((h) => {
      h.link.style.top = `${h.pos}px`;
    });
    if (titleItem) titleItem.style.top = `${RAIL_PAD_TOP}px`;
  }

  // Piecewise-linear map from a document y-coordinate to a track pixel.
  // Linear (uniform-rate) within every segment; segment shares are exactly
  // proportional except where the compression warp floors a tight pair.
  function docToTrack(docPos: number): number {
    const n = knotDoc.length;
    if (n < 2) return RAIL_PAD_TOP;
    const d = Math.min(Math.max(docPos, 0), knotDoc[n - 1]);
    let j = 0;
    while (j < n - 2 && d > knotDoc[j + 1]) j++;
    const segLen = knotDoc[j + 1] - knotDoc[j];
    const frac = segLen > 0 ? (d - knotDoc[j]) / segLen : 1;
    return cumRail[j] + frac * (cumRail[j + 1] - cumRail[j]);
  }

  // Warped weight of the heaviest viewport-sized window; the extremum of
  // this piecewise-linear functional is always at a knot boundary, so
  // checking knot-aligned candidates is exact.
  function maxWindowWeight(w: number[], knots: number[], vpH: number): number {
    const cum = [0];
    for (let j = 0; j < w.length; j++) cum.push(cum[j] + w[j]);
    const total = knots[knots.length - 1];
    if (vpH >= total) return cum[w.length];
    const at = (dRaw: number): number => {
      const d = Math.min(Math.max(dRaw, 0), total);
      let j = 0;
      while (j < knots.length - 2 && d > knots[j + 1]) j++;
      const seg = knots[j + 1] - knots[j];
      const f = seg > 0 ? (d - knots[j]) / seg : 1;
      return cum[j] + f * w[j];
    };
    let best = 0;
    const cands: number[] = [0, total - vpH];
    knots.forEach((k) => {
      cands.push(k, k - vpH);
    });
    for (const s of cands) {
      const a = Math.min(Math.max(s, 0), total - vpH);
      best = Math.max(best, at(a + vpH) - at(a));
    }
    return best;
  }

  function progressPan(barTop: number, barBot: number): number {
    const scrollable = Math.max(0, trackH - viewH);
    if (scrollable === 0 || panQ1 - panQ0 <= 0) return 0;
    const t = ((barTop + barBot) / 2 - panQ0) / (panQ1 - panQ0);
    return Math.min(1, Math.max(0, t)) * scrollable;
  }

  // True iff the progress pan keeps the whole bar inside the rail viewport
  // for every scroll position. Map and pan are both piecewise linear in
  // scroll, so checking knot-aligned candidates is exact.
  function progressPanVisible(vpH: number): boolean {
    if (trackH <= viewH) return true;
    const cands: number[] = [0, docH - vpH];
    knotDoc.forEach((k) => {
      cands.push(k, k - vpH);
    });
    for (const c of cands) {
      const s = Math.min(Math.max(c, 0), Math.max(0, docH - vpH));
      const top = docToTrack(s);
      const bot = docToTrack(s + vpH);
      const p = progressPan(top, bot);
      if (top - p < -0.5) return false;
      if (bot - p > viewH + 0.5) return false;
    }
    return true;
  }

  function onScroll(): void {
    const vpH = window.innerHeight;
    const scrollTop = window.scrollY;

    const highlightThreshold = vpH * HIGHLIGHT_FRAC;
    let activeIdx = titleItem ? -1 : 0;
    headings.forEach((h, i) => {
      if (h.docTop - scrollTop <= highlightThreshold) activeIdx = i;
    });
    headings.forEach((h, i) => {
      h.link.classList.toggle('active', i === activeIdx);
    });
    if (titleItem) titleItem.classList.toggle('active', activeIdx === -1);

    if (docH <= 0 || usable <= 0) return;

    const pbarTop = docToTrack(scrollTop);
    const pbarBot = docToTrack(scrollTop + vpH);
    progressBar.style.top = `${pbarTop}px`;
    progressBar.style.height = `${Math.max(pbarBot - pbarTop, 2)}px`;

    // Progress pan: advances with the bar's own progress through the
    // track, so the rail never moves backward on screen, and speed is
    // exactly constant wherever the map is unwarped. Centered pan is the
    // guaranteed-visible fallback. Dot↔bar correspondence is
    // pan-invariant either way.
    const scrollable = Math.max(0, trackH - viewH);
    let pan = panCentered
      ? Math.min(Math.max((pbarTop + pbarBot) / 2 - viewH / 2, 0), scrollable)
      : progressPan(pbarTop, pbarBot);
    // Footer push: when the footer scrolls into view, it shoves the track
    // up ahead of it — the rail rides the page out at the very bottom
    // instead of being covered. The extra shift is bounded by the rail
    // pads (RAIL_PAD_TOP + RAIL_PAD_BOT > footer height + gap), so the
    // viewport bar itself is never clipped.
    // ONLY while the footer is actually inside the viewport — at every
    // other scroll position the track pans freely (its overflow is
    // clipped by the rail view, never clamped).
    const footerEl = document.querySelector('.site-footer');
    if (footerEl) {
      const fTop = footerEl.getBoundingClientRect().top;
      if (fTop < vpH) {
        const bottomLimit = fTop - FOOTER_GAP;
        const trackBottomScreen = railTop + trackH - pan;
        if (trackBottomScreen > bottomLimit) {
          pan += trackBottomScreen - bottomLimit;
        }
      }
    }
    track.style.transform = `translateY(${-pan}px)`;
    // Sticky title TEXT: cancel the pan on the label only, so the text
    // stays pinned at the rail top while its dot (the doc-start knot)
    // rides the track and slides out through the top fade like any
    // other knot.
    if (titleItem && titleLabel) {
      titleLabel.style.transform = `translateY(${pan}px)`;
      // Any heading label that would pass through the pinned title text
      // fades out underneath it (track-coordinate test, pan-invariant).
      const tTop = RAIL_PAD_TOP + pan;
      const tBot = tTop + titleLabel.offsetHeight;
      headings.forEach((h) => {
        const half = h.link.offsetHeight / 2;
        const under = h.pos - half < tBot + 4 && h.pos + half > tTop - 4;
        h.link.classList.toggle('under-title', under);
      });
    }
  }

  function checkVisibility(): void {
    const contentLeft = content!.getBoundingClientRect().left;
    const visible = contentLeft > 60 && window.innerWidth >= 1024;
    sidebar.classList.toggle('visible', visible);
    // generous clearance so labels never look about to collide with the
    // main text column
    const safeWidth = Math.max(0, contentLeft - 110);
    sidebar.style.setProperty('--sidebar-safe-width', `${safeWidth}px`);
  }

  document.addEventListener('mousemove', (e) => {
    const contentLeft = content!.getBoundingClientRect().left;
    const threshold = Math.min(contentLeft - 16, 300);
    sidebar.classList.toggle('hovering', e.clientX < threshold);
  });

  sidebar.addEventListener('mouseleave', () => {
    sidebar.classList.remove('hovering');
  });

  let ticking = false;
  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(() => {
        onScroll();
        ticking = false;
      });
      ticking = true;
    }
  });

  function refresh(): void {
    checkVisibility();
    sizeEndSpacer();
    calculatePositions();
    onScroll();
  }

  window.addEventListener('resize', refresh);

  // Re-sync whenever the document's height changes (images, fonts, lazy
  // content) so proportional positions never go stale.
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(refresh);
    ro.observe(document.body);
  }

  refresh();

  window.addEventListener('load', refresh);
  // Late font swaps change label metrics without necessarily resizing the
  // body — refresh once fonts settle.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(refresh);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSidebar);
} else {
  initSidebar();
}
