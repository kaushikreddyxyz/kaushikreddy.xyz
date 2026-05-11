const DESKTOP_MEDIA_QUERY = "(min-width: 1240px)";
const NOTE_GAP = 12;
const NOTE_COLLAPSE_DELAY_MS = 0;
const OUTLINE_MARK_FRACTION = 0.33;
const OUTLINE_LINK_SCROLL_PADDING = 36;
const BASE_TAIL_SPACER_PX = 72;
const SOFT_HYPHEN = "\u00ad";
const MIN_LONG_TOKEN_CHARS = 14;
const HEAVY_BLOCK_SELECTOR = "pre, img, figure, .katex-display, table, video, iframe";
const WRAP_WIDTH_FACTOR = 0.94;
const SOURCE_TEXT_BY_NODE = new WeakMap();

function createWrapConfigMap() {
  return new WeakMap();
}

function isWordWrapBlocked(node) {
  if (!(node instanceof HTMLElement)) {
    return true;
  }
  return Boolean(node.closest("pre, code, kbd, samp, script, style, textarea, .katex, .astro-code"));
}

function getWrapMetrics(element, cache) {
  const cached = cache.get(element);
  if (cached) {
    return cached;
  }

  // Walk up past inline elements (strong, em, a, span, etc.) to find the
  // nearest block-level ancestor. Inline elements expand to their content
  // width even when overflowing, so they report the wrong available width.
  let widthEl = element;
  while (widthEl.parentElement) {
    const display = window.getComputedStyle(widthEl).display;
    if (display !== "inline") {
      break;
    }
    widthEl = widthEl.parentElement;
  }

  // Use the block ancestor for available line width, but the original
  // element for font metrics (so bold/italic text measures correctly).
  const computed = window.getComputedStyle(element);
  const lineWidth = Math.max(1, widthEl.getBoundingClientRect().width);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
  if (context) {
    context.font = font;
  }

  const metrics = { lineWidth, context, font };
  cache.set(element, metrics);
  return metrics;
}

function splitLongToken(token, wrapMetrics) {
  const maxWidth = Math.max(40, wrapMetrics.lineWidth * WRAP_WIDTH_FACTOR);
  let chunk = "";
  let output = "";

  for (let index = 0; index < token.length; index += 1) {
    const nextChunk = `${chunk}${token[index]}`;
    const nextWidth = measureTokenWidth(nextChunk, wrapMetrics);
    if (nextWidth > maxWidth && chunk.length >= MIN_LONG_TOKEN_CHARS) {
      output += `${chunk}${SOFT_HYPHEN}`;
      chunk = token[index];
      continue;
    }
    chunk = nextChunk;
  }

  if (chunk.length) {
    output += chunk;
  }

  return output;
}

function getSourceText(textNode) {
  const current = textNode.nodeValue || "";
  const normalized = current.replaceAll(SOFT_HYPHEN, "");
  const stored = SOURCE_TEXT_BY_NODE.get(textNode);

  if (stored === undefined || stored !== normalized) {
    SOURCE_TEXT_BY_NODE.set(textNode, normalized);
    return normalized;
  }

  return stored;
}

function measureTokenWidth(token, wrapMetrics) {
  const { context, font } = wrapMetrics;
  if (context) {
    context.font = font;
    return context.measureText(token).width;
  }
  return token.length * 8;
}

function wrapLongWordsInElement(root) {
  if (!(root instanceof HTMLElement)) {
    return;
  }

  const wrapConfigCache = createWrapConfigMap();
  const textNodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text && node.parentElement && !isWordWrapBlocked(node.parentElement)) {
      textNodes.push(node);
    }
    node = walker.nextNode();
  }

  textNodes.forEach((textNode) => {
    const original = getSourceText(textNode);
    if (!original || !/\S/.test(original)) {
      return;
    }

    const parent = textNode.parentElement;
    if (!(parent instanceof HTMLElement)) {
      return;
    }

    const wrapMetrics = getWrapMetrics(parent, wrapConfigCache);
    const { lineWidth } = wrapMetrics;
    const tokens = original.split(/(\s+)/);
    let changed = false;

    const transformed = tokens
      .map((token) => {
        if (!token || /^\s+$/.test(token)) {
          return token;
        }
        if (token.length < MIN_LONG_TOKEN_CHARS) {
          return token;
        }

        const tokenWidth = measureTokenWidth(token, wrapMetrics);
        if (tokenWidth <= lineWidth) {
          return token;
        }

        const next = splitLongToken(token, wrapMetrics);
        if (next !== token) {
          changed = true;
        }
        return next;
      })
      .join("");

    if (changed) {
      textNode.nodeValue = transformed;
    }
  });
}

function initPostLayout(layoutRoot) {
  if (!(layoutRoot instanceof HTMLElement)) {
    return;
  }
  if (layoutRoot.dataset.enhanced === "true") {
    return;
  }
  layoutRoot.dataset.enhanced = "true";

  initSidenotes(layoutRoot);
  initOutline(layoutRoot);
}

function initSidenotes(layoutRoot) {
  const content = layoutRoot.querySelector("[data-post-content]");
  const column = layoutRoot.querySelector("[data-sidenote-column]");
  if (!(content instanceof HTMLElement) || !(column instanceof HTMLElement)) {
    return;
  }

  const footnoteSection = content.querySelector("section[data-footnotes], section.footnotes");
  if (!(footnoteSection instanceof HTMLElement)) {
    return;
  }

  wrapLongWordsInElement(content);

  const refs = Array.from(content.querySelectorAll("a[data-footnote-ref]")).filter(
    (node) => node instanceof HTMLAnchorElement,
  );

  const footnoteMap = new Map();
  Array.from(footnoteSection.querySelectorAll("li[id]")).forEach((node) => {
    if (node instanceof HTMLElement) {
      footnoteMap.set(`#${node.id}`, node);
    }
  });

  const items = [];
  const fragment = document.createDocumentFragment();

  refs.forEach((ref) => {
    const href = ref.getAttribute("href");
    if (!href) {
      return;
    }

    const footnote = footnoteMap.get(href);
    if (!(footnote instanceof HTMLElement)) {
      return;
    }

    const index = items.length;
    if (!ref.id) {
      ref.id = `fnref-${index + 1}`;
    }

    const number = ref.textContent?.trim() || `${index + 1}`;
    const card = document.createElement("article");
    card.dataset.noteIndex = `${index}`;
    card.className = "sidenote-card is-collapsed";
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-expanded", "false");
    card.setAttribute("aria-label", `Sidenote ${number}`);
    card.innerHTML = `
      <div class="sidenote-index">${number}</div>
      <div class="sidenote-content"></div>
    `;

    const slot = card.querySelector(".sidenote-content");
    if (!(slot instanceof HTMLElement)) {
      return;
    }

    const clone = footnote.cloneNode(true);
    if (clone instanceof HTMLElement) {
      clone.querySelectorAll("[data-footnote-backref]").forEach((node) => node.remove());
      const heavyBlocks = Array.from(clone.querySelectorAll(HEAVY_BLOCK_SELECTOR));
      heavyBlocks.forEach((node) => node.remove());

      if (heavyBlocks.length > 0) {
        const omitted = document.createElement("p");
        omitted.className = "sidenote-omitted-blocks";
        omitted.textContent = "Block content omitted here; see canonical footnote below.";
        clone.append(omitted);
      }

      Array.from(clone.childNodes).forEach((node) => slot.append(node));
    }

    fragment.append(card);
    items.push({
      index,
      ref,
      footnote,
      card,
      idealTop: 0,
      fullHeight: 0,
      collapsedHeight: 0,
      isTruncated: false,
    });
  });

  if (!items.length) {
    return;
  }

  column.replaceChildren(fragment);
  let lastWrapSignature = "";
  const visualViewportRef = window.visualViewport;

  function getWrapSignature() {
    const contentWidth = Math.round(content.getBoundingClientRect().width);
    const columnWidth = Math.round(column.getBoundingClientRect().width);
    const contentHeight = Math.round(content.getBoundingClientRect().height);
    const rootFontSize = Math.round(
      (Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16) * 100,
    );
    const dpr = Math.round((window.devicePixelRatio || 1) * 100);
    return `${contentWidth}:${columnWidth}:${contentHeight}:${rootFontSize}:${dpr}`;
  }

  function wrapLongWordsForCurrentViewport(force = false) {
    const nextSignature = getWrapSignature();
    if (!force && nextSignature === lastWrapSignature) {
      return;
    }
    lastWrapSignature = nextSignature;
    wrapLongWordsInElement(content);
    wrapLongWordsInElement(column);
  }

  wrapLongWordsForCurrentViewport(true);

  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  const hoverCapableMedia = window.matchMedia("(hover: hover) and (pointer: fine)");
  let activeIndex = -1;
  let hoverIndex = -1;
  const focusedByClick = new Set();
  const expandedByClick = new Set();
  let collapseTimer = 0;
  let rafHandle = 0;
  const rootStyle = document.documentElement.style;

  function clearCollapseTimer() {
    window.clearTimeout(collapseTimer);
    collapseTimer = 0;
  }

  function resetTailPadding() {
    rootStyle.setProperty("--site-tail-padding", `${BASE_TAIL_SPACER_PX}px`);
  }

  function canUseHover() {
    return media.matches && hoverCapableMedia.matches;
  }

  function setActive(index) {
    if (activeIndex === index) {
      return;
    }
    activeIndex = index;
    items.forEach((item) => {
      const active = item.index === index;
      item.ref.classList.toggle("is-active-note", active);
      item.card.classList.toggle("is-active-note", active);
      item.footnote.classList.toggle("is-active-note", active);
    });
  }

  function isExpanded(item) {
    return item.isTruncated && (hoverIndex === item.index || expandedByClick.has(item.index));
  }

  function syncExpandedStates() {
    items.forEach((item) => {
      const truncated = item.isTruncated;
      const expanded = isExpanded(item);
      const focused = focusedByClick.has(item.index);
      const expandedByUser = truncated && expandedByClick.has(item.index);
      item.ref.classList.toggle("is-pinned-note", expandedByUser);
      item.card.classList.toggle("is-pinned-note", expandedByUser);
      item.footnote.classList.toggle("is-pinned-note", expandedByUser);
      item.ref.classList.toggle("is-focused-note", focused);
      item.card.classList.toggle("is-focused-note", focused);
      item.footnote.classList.toggle("is-focused-note", focused);
      item.card.classList.toggle("is-expanded-by-click", expandedByUser);
      item.card.classList.toggle("is-actionable-note", truncated);

      if (truncated) {
        item.card.setAttribute("role", "button");
        item.card.setAttribute("tabindex", "0");
      } else {
        item.card.setAttribute("role", "button");
        item.card.setAttribute("tabindex", "0");
      }
      item.card.setAttribute("aria-expanded", expanded ? "true" : "false");
    });
  }

  function toggleFocused(index) {
    clearCollapseTimer();
    const item = items[index];
    if (!item) {
      return;
    }

    if (focusedByClick.has(index)) {
      focusedByClick.delete(index);
      expandedByClick.delete(index);
      if (hoverIndex !== index) {
        setActive(hoverIndex >= 0 ? hoverIndex : -1);
      }
    } else {
      focusedByClick.add(index);
      if (item.isTruncated) {
        expandedByClick.add(index);
      }
      setActive(index);
    }

    syncExpandedStates();
    scheduleLayout();
  }

  function resetCompactState() {
    column.hidden = true;
    column.style.height = "0px";
    clearCollapseTimer();
    activeIndex = -1;
    hoverIndex = -1;
    focusedByClick.clear();
    expandedByClick.clear();
    resetTailPadding();

    items.forEach((item) => {
      item.card.style.transform = "";
      item.card.classList.remove(
        "is-active-note",
        "is-expanded",
        "is-collapsed",
        "is-pinned-note",
        "is-focused-note",
        "is-truncated",
        "is-expanded-by-click",
        "is-actionable-note",
      );
      item.ref.classList.remove("is-active-note", "is-pinned-note", "is-focused-note");
      item.footnote.classList.remove("is-active-note", "is-pinned-note", "is-focused-note");
      item.card.setAttribute("aria-expanded", "false");
    });
  }

  function measureHeights() {
    items.forEach((item) => {
      item.card.classList.remove("is-expanded");
      item.card.classList.add("is-collapsed");
      item.collapsedHeight = item.card.getBoundingClientRect().height;

      item.card.classList.remove("is-collapsed");
      item.card.classList.add("is-expanded");
      item.fullHeight = item.card.getBoundingClientRect().height;

      item.card.classList.remove("is-expanded");
      item.card.classList.add("is-collapsed");
      item.isTruncated = item.fullHeight - item.collapsedHeight > 8;
      item.card.classList.toggle("is-truncated", item.isTruncated);
      if (!item.isTruncated) {
        expandedByClick.delete(item.index);
      }
    });
  }

  function computeIdealTops() {
    const columnTop = column.getBoundingClientRect().top + window.scrollY;
    items.forEach((item) => {
      const markerTop = item.ref.getBoundingClientRect().top + window.scrollY;
      item.idealTop = Math.max(0, markerTop - columnTop - 8);
    });
  }

  function layout() {
    rafHandle = 0;
    wrapLongWordsForCurrentViewport();

    if (!media.matches) {
      resetCompactState();
      return;
    }

    column.hidden = false;
    measureHeights();
    computeIdealTops();
    syncExpandedStates();

    let cursor = 0;
    items.forEach((item) => {
      const shouldExpand = isExpanded(item);
      const useFullHeight = shouldExpand || !item.isTruncated;
      const height = useFullHeight ? item.fullHeight : item.collapsedHeight;
      const top = Math.max(item.idealTop, cursor);

      item.card.classList.toggle("is-expanded", shouldExpand);
      item.card.classList.toggle("is-collapsed", item.isTruncated && !shouldExpand);
      item.card.style.transform = `translateY(${top}px)`;

      cursor = top + height + NOTE_GAP;
    });

    const notesBottom = Math.max(0, cursor - NOTE_GAP);
    const mainHeight = content.offsetHeight;
    column.style.height = `${Math.max(notesBottom, mainHeight)}px`;
    const overflowBeyondMain = Math.max(0, notesBottom - mainHeight);
    rootStyle.setProperty("--site-tail-padding", `${BASE_TAIL_SPACER_PX + overflowBeyondMain}px`);

    if (activeIndex >= 0) {
      setActive(activeIndex);
    }
  }

  function scheduleLayout() {
    if (rafHandle) {
      return;
    }
    rafHandle = window.requestAnimationFrame(layout);
  }

  function queueCollapse() {
    clearCollapseTimer();
    const applyCollapse = () => {
      if (!canUseHover()) {
        hoverIndex = -1;
        syncExpandedStates();
        scheduleLayout();
        return;
      }
      const anyHovered = items.some(
        (item) => item.ref.matches(":hover") || item.card.matches(":hover") || item.footnote.matches(":hover"),
      );
      if (!anyHovered) {
        hoverIndex = -1;
        syncExpandedStates();
        scheduleLayout();
        setActive(-1);
      }
    };

    if (NOTE_COLLAPSE_DELAY_MS <= 0) {
      applyCollapse();
      return;
    }
    collapseTimer = window.setTimeout(applyCollapse, NOTE_COLLAPSE_DELAY_MS);
  }

  items.forEach((item) => {
    const onEnter = () => {
      if (!canUseHover()) {
        return;
      }
      clearCollapseTimer();
      if (item.isTruncated) {
        hoverIndex = item.index;
      }
      setActive(item.index);
      syncExpandedStates();
      scheduleLayout();
    };

    const onLeave = () => {
      queueCollapse();
    };

    item.ref.addEventListener("mouseenter", onEnter);
    item.ref.addEventListener("focus", onEnter);
    item.ref.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      if (!media.matches) {
        return;
      }
      event.preventDefault();
      toggleFocused(item.index);
    });
    item.ref.addEventListener("mouseleave", onLeave);
    item.ref.addEventListener("blur", () => {
      queueCollapse();
    });

    item.card.addEventListener("mouseenter", onEnter);
    item.card.addEventListener("focusin", onEnter);
    item.card.addEventListener("click", () => {
      if (!media.matches) {
        return;
      }
      toggleFocused(item.index);
    });
    item.card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      toggleFocused(item.index);
    });
    item.card.addEventListener("mouseleave", onLeave);
    item.card.addEventListener("focusout", () => {
      if (!item.card.contains(document.activeElement)) {
        queueCollapse();
      }
    });

    item.footnote.addEventListener("mouseenter", onEnter);
    item.footnote.addEventListener("focusin", onEnter);
    item.footnote.addEventListener("mouseleave", onLeave);
    item.footnote.addEventListener("focusout", () => {
      if (!item.footnote.contains(document.activeElement)) {
        queueCollapse();
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (expandedByClick.size > 0 || focusedByClick.size > 0)) {
      expandedByClick.clear();
      focusedByClick.clear();
      hoverIndex = -1;
      syncExpandedStates();
      scheduleLayout();
      setActive(-1);
    }
  });

  const resizeObserver = new ResizeObserver(() => scheduleLayout());
  resizeObserver.observe(content);
  resizeObserver.observe(column);
  window.addEventListener("resize", scheduleLayout, { passive: true });
  window.addEventListener("orientationchange", scheduleLayout, { passive: true });
  if (visualViewportRef) {
    visualViewportRef.addEventListener("resize", scheduleLayout, { passive: true });
  }
  media.addEventListener("change", () => {
    if (!media.matches) {
      clearCollapseTimer();
      resetTailPadding();
      hoverIndex = -1;
      focusedByClick.clear();
      syncExpandedStates();
      lastWrapSignature = "";
    }
    scheduleLayout();
  });
  hoverCapableMedia.addEventListener("change", () => {
    if (!hoverCapableMedia.matches) {
      hoverIndex = -1;
      syncExpandedStates();
    }
    scheduleLayout();
  });

  scheduleLayout();
}

function initOutline(layoutRoot) {
  const content = layoutRoot.querySelector("[data-post-content]");
  const outline = layoutRoot.querySelector("[data-outline-column]");
  if (!(content instanceof HTMLElement) || !(outline instanceof HTMLElement)) {
    return;
  }

  const headingNodes = Array.from(content.querySelectorAll("h2[id], h3[id], h4[id]")).filter(
    (node) => node instanceof HTMLElement,
  );

  if (!headingNodes.length) {
    outline.hidden = true;
    return;
  }

  const links = Array.from(outline.querySelectorAll("a[data-outline-link]"));
  const scroller = outline.querySelector(".outline-scroller");
  const progressFill = outline.querySelector("[data-outline-progress-fill]");
  const currentLabel = outline.querySelector("[data-outline-current]");
  const nextDistance = outline.querySelector("[data-outline-next-distance]");
  const visibleHeadingIds = new Set();
  let rafHandle = 0;
  let activeAnchor = "";

  function getAnchorY(node) {
    return node.getBoundingClientRect().top + window.scrollY;
  }

  function summarizeHeadingDistance(distancePx, headingText) {
    const label = headingText.length > 34 ? `${headingText.slice(0, 31)}...` : headingText;
    if (distancePx < 96) {
      return `Up next: ${label}`;
    }

    const viewportDistance = distancePx / Math.max(1, window.innerHeight);
    if (viewportDistance < 1.1) {
      const lineDistance = Math.max(1, Math.round(distancePx / 28));
      return `${lineDistance} lines to ${label}`;
    }

    return `${viewportDistance.toFixed(1)} screens to ${label}`;
  }

  function setActive(anchor) {
    let activeLink = null;
    links.forEach((link) => {
      const key = link.getAttribute("data-outline-link") || "";
      const active = key === anchor;
      link.classList.toggle("is-active", active);
      if (active) {
        activeLink = link;
      }
    });

    if (activeAnchor === anchor) {
      return;
    }
    activeAnchor = anchor;

    if (!(activeLink instanceof HTMLElement) || !(scroller instanceof HTMLElement)) {
      return;
    }

    const linkTop = activeLink.offsetTop;
    const linkBottom = linkTop + activeLink.offsetHeight;
    const visibleTop = scroller.scrollTop + OUTLINE_LINK_SCROLL_PADDING;
    const visibleBottom = scroller.scrollTop + scroller.clientHeight - OUTLINE_LINK_SCROLL_PADDING;

    if (linkTop < visibleTop || linkBottom > visibleBottom) {
      activeLink.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
    }
  }

  function updateOutline() {
    rafHandle = 0;

    const markerYViewport = window.innerHeight * OUTLINE_MARK_FRACTION;
    const markerYDocument = window.scrollY + markerYViewport;

    let currentIndex = -1;
    let nearestDistance = Number.POSITIVE_INFINITY;

    if (visibleHeadingIds.size) {
      for (let idx = 0; idx < headingNodes.length; idx += 1) {
        const heading = headingNodes[idx];
        if (!visibleHeadingIds.has(heading.id)) {
          continue;
        }
        const headingY = getAnchorY(heading);
        const distance = Math.abs(markerYDocument - headingY);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          currentIndex = idx;
        }
      }
    }

    if (currentIndex < 0) {
      for (let idx = 0; idx < headingNodes.length; idx += 1) {
        const headingY = getAnchorY(headingNodes[idx]);
        if (headingY <= markerYDocument) {
          currentIndex = idx;
        }
      }
    }

    const currentAnchor = currentIndex >= 0 ? headingNodes[currentIndex].id : "top";
    setActive(currentAnchor);

    const currentNode = currentIndex >= 0 ? headingNodes[currentIndex] : null;
    const nextNode = headingNodes[currentIndex + 1] || null;
    const currentStart = currentNode ? getAnchorY(currentNode) : getAnchorY(content);
    const nextStart = nextNode ? getAnchorY(nextNode) : getAnchorY(content) + content.offsetHeight;
    const span = Math.max(1, nextStart - currentStart);
    const progress = Math.max(0, Math.min(1, (markerYDocument - currentStart) / span));

    if (progressFill instanceof HTMLElement) {
      progressFill.style.transform = `scaleY(${progress})`;
    }

    if (currentLabel instanceof HTMLElement) {
      currentLabel.textContent = currentNode ? currentNode.textContent || "Current section" : "Top";
    }

    if (nextDistance instanceof HTMLElement) {
      if (!nextNode) {
        nextDistance.textContent = "Final section";
      } else {
        const distancePx = Math.max(0, nextStart - markerYDocument);
        const headingText = (nextNode.textContent || "next heading").trim();
        nextDistance.textContent = summarizeHeadingDistance(distancePx, headingText);
      }
    }
  }

  function scheduleUpdate() {
    if (rafHandle) {
      return;
    }
    rafHandle = window.requestAnimationFrame(updateOutline);
  }

  links.forEach((link) => {
    const anchor = link.getAttribute("data-outline-link") || "";
    link.addEventListener("click", (event) => {
      if (!anchor) {
        return;
      }

      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      event.preventDefault();
      if (anchor === "top") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      const target = content.querySelector(`#${CSS.escape(anchor)}`);
      if (!(target instanceof HTMLElement)) {
        return;
      }

      const targetY = target.getBoundingClientRect().top + window.scrollY;
      const destination = Math.max(0, targetY - window.innerHeight * OUTLINE_MARK_FRACTION + 1);
      window.scrollTo({ top: destination, behavior: "smooth" });
    });
  });

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });
  const headingObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const target = entry.target;
        if (!(target instanceof HTMLElement)) {
          return;
        }
        if (entry.isIntersecting) {
          visibleHeadingIds.add(target.id);
        } else {
          visibleHeadingIds.delete(target.id);
        }
      });
      scheduleUpdate();
    },
    {
      root: null,
      rootMargin: "-20% 0px -65% 0px",
      threshold: [0, 1],
    },
  );
  headingNodes.forEach((node) => headingObserver.observe(node));
  scheduleUpdate();
}

function initializePostEnhancements() {
  document.documentElement.style.setProperty("--site-tail-padding", `${BASE_TAIL_SPACER_PX}px`);
  document.querySelectorAll("[data-post-layout]").forEach((node) => initPostLayout(node));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializePostEnhancements, { once: true });
} else {
  initializePostEnhancements();
}

document.addEventListener("astro:page-load", initializePostEnhancements);
