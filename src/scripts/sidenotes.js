const DESKTOP_MEDIA_QUERY = "(min-width: 1240px)";
const NOTE_GAP = 12;
const NOTE_COLLAPSE_DELAY_MS = 110;
const OUTLINE_MARK_FRACTION = 0.33;
const OUTLINE_LINK_SCROLL_PADDING = 36;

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
    card.innerHTML = `
      <div class="sidenote-index">${number}</div>
      <div class="sidenote-content"></div>
      <p class="sidenote-expand-hint" aria-hidden="true">Hover or click to pin</p>
      <a class="sidenote-backlink" href="#${ref.id}" aria-label="Jump back to reference ${number}">Back to text</a>
    `;

    const slot = card.querySelector(".sidenote-content");
    if (!(slot instanceof HTMLElement)) {
      return;
    }

    const clone = footnote.cloneNode(true);
    if (clone instanceof HTMLElement) {
      clone.querySelectorAll("[data-footnote-backref]").forEach((node) => node.remove());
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

  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  let activeIndex = -1;
  let expandedIndex = -1;
  let pinnedIndex = -1;
  let collapseTimer = 0;
  let rafHandle = 0;

  function clearCollapseTimer() {
    window.clearTimeout(collapseTimer);
    collapseTimer = 0;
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

  function setExpanded(index) {
    if (expandedIndex === index) {
      return;
    }
    expandedIndex = index;
    scheduleLayout();
  }

  function setPinned(index) {
    if (pinnedIndex === index) {
      return;
    }

    pinnedIndex = index;
    items.forEach((item) => {
      const pinned = item.index === pinnedIndex;
      item.ref.classList.toggle("is-pinned-note", pinned);
      item.card.classList.toggle("is-pinned-note", pinned);
      item.footnote.classList.toggle("is-pinned-note", pinned);
    });

    if (pinnedIndex >= 0) {
      setActive(pinnedIndex);
      setExpanded(pinnedIndex);
      return;
    }

    if (!column.matches(":hover")) {
      setExpanded(-1);
    }
  }

  function togglePinned(index) {
    clearCollapseTimer();
    if (pinnedIndex === index) {
      setPinned(-1);
      if (!column.matches(":hover")) {
        setActive(-1);
      }
      return;
    }
    setPinned(index);
  }

  function resetCompactState() {
    column.hidden = true;
    column.style.height = "0px";
    clearCollapseTimer();
    activeIndex = -1;
    expandedIndex = -1;
    pinnedIndex = -1;

    items.forEach((item) => {
      item.card.style.transform = "";
      item.card.classList.remove("is-active-note", "is-expanded", "is-collapsed", "is-pinned-note", "is-truncated");
      item.ref.classList.remove("is-active-note", "is-pinned-note");
      item.footnote.classList.remove("is-active-note", "is-pinned-note");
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

    if (!media.matches) {
      resetCompactState();
      return;
    }

    column.hidden = false;
    measureHeights();
    computeIdealTops();

    let cursor = 0;
    items.forEach((item) => {
      const shouldExpand = item.index === expandedIndex || item.index === pinnedIndex;
      const useFullHeight = shouldExpand || !item.isTruncated;
      const height = useFullHeight ? item.fullHeight : item.collapsedHeight;
      const top = Math.max(item.idealTop, cursor);

      item.card.classList.toggle("is-expanded", useFullHeight);
      item.card.classList.toggle("is-collapsed", !useFullHeight);
      item.card.style.transform = `translateY(${top}px)`;

      cursor = top + height + NOTE_GAP;
    });

    column.style.height = `${Math.max(cursor, content.offsetHeight)}px`;
    if (pinnedIndex >= 0) {
      setActive(pinnedIndex);
    } else if (activeIndex >= 0) {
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
    collapseTimer = window.setTimeout(() => {
      if (pinnedIndex >= 0) {
        setExpanded(pinnedIndex);
        setActive(pinnedIndex);
        return;
      }
      if (!column.matches(":hover")) {
        setExpanded(-1);
        setActive(-1);
      }
    }, NOTE_COLLAPSE_DELAY_MS);
  }

  items.forEach((item) => {
    const onEnter = () => {
      clearCollapseTimer();
      if (pinnedIndex >= 0 && pinnedIndex !== item.index) {
        setActive(pinnedIndex);
        return;
      }
      setActive(item.index);
      setExpanded(item.index);
    };

    const onLeave = () => {
      if (pinnedIndex >= 0) {
        setActive(pinnedIndex);
        setExpanded(pinnedIndex);
        return;
      }
      queueCollapse();
    };

    item.ref.addEventListener("mouseenter", onEnter);
    item.ref.addEventListener("focus", onEnter);
    item.ref.addEventListener("click", (event) => {
      if (!media.matches) {
        return;
      }
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      togglePinned(item.index);
    });
    item.ref.addEventListener("mouseleave", onLeave);
    item.ref.addEventListener("blur", () => {
      if (pinnedIndex >= 0) {
        setActive(pinnedIndex);
        setExpanded(pinnedIndex);
        return;
      }
      queueCollapse();
    });

    item.card.addEventListener("mouseenter", onEnter);
    item.card.addEventListener("focusin", onEnter);
    item.card.addEventListener("click", (event) => {
      if (!media.matches) {
        return;
      }
      if (!(event.target instanceof Element)) {
        return;
      }
      if (event.target.closest(".sidenote-backlink")) {
        return;
      }
      togglePinned(item.index);
    });
    item.card.addEventListener("mouseleave", onLeave);
    item.card.addEventListener("focusout", () => {
      if (!item.card.contains(document.activeElement) && pinnedIndex < 0) {
        queueCollapse();
      }
    });

    item.footnote.addEventListener("mouseenter", onEnter);
    item.footnote.addEventListener("focusin", onEnter);
    item.footnote.addEventListener("mouseleave", onLeave);
    item.footnote.addEventListener("focusout", () => {
      if (!item.footnote.contains(document.activeElement)) {
        if (pinnedIndex >= 0) {
          setActive(pinnedIndex);
          setExpanded(pinnedIndex);
          return;
        }
        queueCollapse();
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && pinnedIndex >= 0) {
      setPinned(-1);
      setActive(-1);
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (pinnedIndex < 0 || !media.matches) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    const clickedRef = items.some((item) => item.ref.contains(target));
    if (clickedRef || column.contains(target)) {
      return;
    }
    setPinned(-1);
    setActive(-1);
  });

  const resizeObserver = new ResizeObserver(() => scheduleLayout());
  resizeObserver.observe(content);
  window.addEventListener("resize", scheduleLayout, { passive: true });
  media.addEventListener("change", () => {
    if (!media.matches) {
      clearCollapseTimer();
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
      activeLink.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }

  function updateOutline() {
    rafHandle = 0;

    const markerYViewport = window.innerHeight * OUTLINE_MARK_FRACTION;
    const markerYDocument = window.scrollY + markerYViewport;

    let currentIndex = -1;
    for (let idx = 0; idx < headingNodes.length; idx += 1) {
      const headingY = getAnchorY(headingNodes[idx]);
      if (headingY <= markerYDocument) {
        currentIndex = idx;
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
  scheduleUpdate();
}

function initializePostEnhancements() {
  document.querySelectorAll("[data-post-layout]").forEach((node) => initPostLayout(node));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializePostEnhancements, { once: true });
} else {
  initializePostEnhancements();
}

document.addEventListener("astro:page-load", initializePostEnhancements);
