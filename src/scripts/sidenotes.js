const DESKTOP_MEDIA_QUERY = "(min-width: 1180px)";
const NOTE_GAP = 14;
const STACK_OFFSET = 18;
const CLUSTER_VIEWPORT_FRACTION = 0.58;
const MIN_CLUSTER_BUDGET = 240;
const COLLAPSE_DELAY_MS = 130;

function initSidenoteLayout(layoutRoot) {
  if (!(layoutRoot instanceof HTMLElement)) {
    return;
  }
  if (layoutRoot.dataset.sidenoteReady === "true") {
    return;
  }
  layoutRoot.dataset.sidenoteReady = "true";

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

  for (const ref of refs) {
    const href = ref.getAttribute("href");
    if (!href) {
      continue;
    }

    const footnote = footnoteMap.get(href);
    if (!(footnote instanceof HTMLElement)) {
      continue;
    }

    const index = items.length;
    if (!ref.id) {
      ref.id = `fnref-${index + 1}`;
    }

    const noteNumber = ref.textContent?.trim() || `${index + 1}`;
    const card = document.createElement("article");
    card.className = "sidenote-card";
    card.innerHTML = `
      <div class="sidenote-index">${noteNumber}</div>
      <div class="sidenote-content"></div>
      <button class="sidenote-expand-toggle" type="button" hidden></button>
      <a class="sidenote-backlink" href="#${ref.id}" aria-label="Jump back to the reference">Back to text</a>
    `;

    const contentSlot = card.querySelector(".sidenote-content");
    if (!(contentSlot instanceof HTMLElement)) {
      continue;
    }

    const clone = footnote.cloneNode(true);
    if (clone instanceof HTMLElement) {
      clone.querySelectorAll("[data-footnote-backref]").forEach((node) => node.remove());
      Array.from(clone.childNodes).forEach((node) => contentSlot.append(node));
    }

    fragment.append(card);
    items.push({
      index,
      ref,
      footnote,
      card,
      idealTop: 0,
      top: 0,
      fullHeight: 0,
      collapsedHeight: 0,
      clusterId: -1,
    });
  }

  if (!items.length) {
    return;
  }

  column.replaceChildren(fragment);

  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  const clusterLocks = new Set();
  const clusterStarts = new Map();
  const clusterById = new Map();
  let hoverCluster = null;
  let activeIndex = -1;
  let collapseTimer = 0;
  let rafHandle = 0;

  function setActive(index) {
    activeIndex = index;
    items.forEach((item) => {
      const isActive = item.index === index;
      item.ref.classList.toggle("is-active-note", isActive);
      item.card.classList.toggle("is-active-note", isActive);
      item.footnote.classList.toggle("is-active-note", isActive);
    });
  }

  function clearActive() {
    setActive(-1);
  }

  function hideToggle(item) {
    const toggle = item.card.querySelector(".sidenote-expand-toggle");
    if (toggle instanceof HTMLButtonElement) {
      toggle.hidden = true;
      toggle.textContent = "";
    }
  }

  function measureHeights() {
    items.forEach((item) => {
      item.card.classList.remove("is-collapsed");
      item.fullHeight = item.card.getBoundingClientRect().height;
      item.card.classList.add("is-collapsed");
      item.collapsedHeight = item.card.getBoundingClientRect().height;
      item.card.classList.remove("is-collapsed");
    });
  }

  function computeIdealTops() {
    const columnTop = column.getBoundingClientRect().top + window.scrollY;
    items.forEach((item) => {
      const markerTop = item.ref.getBoundingClientRect().top + window.scrollY;
      item.idealTop = Math.max(0, markerTop - columnTop - 8);
    });
  }

  function detectClusters() {
    clusterStarts.clear();
    clusterById.clear();

    const rawGroups = [];
    let currentGroup = [items[0]];

    for (let idx = 1; idx < items.length; idx += 1) {
      const previous = items[idx - 1];
      const current = items[idx];
      const previousIdealBottom = previous.idealTop + previous.fullHeight + NOTE_GAP;

      if (current.idealTop <= previousIdealBottom) {
        currentGroup.push(current);
      } else {
        if (currentGroup.length > 1) {
          rawGroups.push(currentGroup);
        }
        currentGroup = [current];
      }
    }

    if (currentGroup.length > 1) {
      rawGroups.push(currentGroup);
    }

    rawGroups.forEach((group, groupIndex) => {
      const startIndex = group[0].index;
      const endIndex = group[group.length - 1].index;
      const naturalHeight =
        group.reduce((sum, item) => sum + item.fullHeight, 0) + NOTE_GAP * (group.length - 1);
      const nextItem = items[endIndex + 1];
      const localBudget = nextItem
        ? Math.max(MIN_CLUSTER_BUDGET, nextItem.idealTop - group[0].idealTop - NOTE_GAP)
        : Number.POSITIVE_INFINITY;
      const viewportBudget = Math.max(
        MIN_CLUSTER_BUDGET,
        window.innerHeight * CLUSTER_VIEWPORT_FRACTION,
      );
      const compressed = naturalHeight > Math.min(localBudget, viewportBudget);
      const cluster = {
        id: groupIndex,
        startIndex,
        endIndex,
        items: group,
        compressed,
      };

      clusterStarts.set(startIndex, cluster);
      clusterById.set(groupIndex, cluster);
      group.forEach((item) => {
        item.clusterId = groupIndex;
      });
    });
  }

  function placeItem(item, top, collapsed, clusterId) {
    item.top = top;
    item.clusterId = clusterId;
    item.card.dataset.clusterId = `${clusterId}`;
    item.card.classList.toggle("is-collapsed", collapsed);
    item.card.style.transform = `translateY(${top}px)`;
  }

  function clusterIsExpanded(clusterId) {
    return hoverCluster === clusterId || clusterLocks.has(clusterId);
  }

  function layout() {
    rafHandle = 0;

    if (!media.matches) {
      column.hidden = true;
      column.style.height = "0px";
      items.forEach((item) => {
        item.card.classList.remove("is-collapsed");
        item.card.style.transform = "";
        item.card.dataset.clusterId = "-1";
        hideToggle(item);
      });
      clearActive();
      return;
    }

    column.hidden = false;
    items.forEach((item) => {
      item.clusterId = -1;
      hideToggle(item);
    });

    measureHeights();
    computeIdealTops();
    detectClusters();

    let cursor = 0;
    for (let idx = 0; idx < items.length; idx += 1) {
      const cluster = clusterStarts.get(idx);
      if (cluster) {
        const expanded = !cluster.compressed || clusterIsExpanded(cluster.id);
        if (expanded) {
          cluster.items.forEach((item, offset) => {
            const top = Math.max(item.idealTop, cursor);
            placeItem(item, top, false, cluster.id);
            cursor = top + item.fullHeight + NOTE_GAP;

            const toggle = item.card.querySelector(".sidenote-expand-toggle");
            if (toggle instanceof HTMLButtonElement) {
              if (offset === 0 && cluster.compressed && clusterLocks.has(cluster.id)) {
                toggle.hidden = false;
                toggle.textContent = "Collapse stacked notes";
              } else {
                toggle.hidden = true;
              }
            }
          });
        } else {
          const stackTop = Math.max(cluster.items[0].idealTop, cursor);
          cluster.items.forEach((item, offset) => {
            const top = stackTop + offset * STACK_OFFSET;
            placeItem(item, top, true, cluster.id);

            const toggle = item.card.querySelector(".sidenote-expand-toggle");
            if (toggle instanceof HTMLButtonElement) {
              if (offset === 0) {
                toggle.hidden = false;
                toggle.textContent = `Expand ${cluster.items.length} stacked notes`;
              } else {
                toggle.hidden = true;
              }
            }
          });

          const collapsedHeight =
            cluster.items[0].collapsedHeight + STACK_OFFSET * (cluster.items.length - 1);
          cursor = stackTop + collapsedHeight + NOTE_GAP;
        }

        idx = cluster.endIndex;
        continue;
      }

      const item = items[idx];
      const top = Math.max(item.idealTop, cursor);
      placeItem(item, top, false, -1);
      cursor = top + item.fullHeight + NOTE_GAP;
    }

    column.style.height = `${Math.max(cursor, content.offsetHeight)}px`;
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

  function clearClusterHoverSoon() {
    window.clearTimeout(collapseTimer);
    collapseTimer = window.setTimeout(() => {
      hoverCluster = null;
      scheduleLayout();
    }, COLLAPSE_DELAY_MS);
  }

  function toggleClusterLock(clusterId) {
    if (clusterId < 0 || !clusterById.has(clusterId)) {
      return;
    }
    if (clusterLocks.has(clusterId)) {
      clusterLocks.delete(clusterId);
    } else {
      clusterLocks.add(clusterId);
    }
    scheduleLayout();
  }

  items.forEach((item) => {
    const onEnter = () => {
      window.clearTimeout(collapseTimer);
      setActive(item.index);
      if (item.clusterId >= 0 && clusterById.has(item.clusterId)) {
        hoverCluster = item.clusterId;
        scheduleLayout();
      }
    };

    const onLeave = () => {
      clearClusterHoverSoon();
      window.setTimeout(() => {
        if (!column.matches(":hover")) {
          clearActive();
        }
      }, COLLAPSE_DELAY_MS);
    };

    item.ref.addEventListener("mouseenter", onEnter);
    item.ref.addEventListener("focus", onEnter);
    item.ref.addEventListener("mouseleave", onLeave);
    item.ref.addEventListener("blur", clearActive);

    item.card.addEventListener("mouseenter", onEnter);
    item.card.addEventListener("focusin", onEnter);
    item.card.addEventListener("mouseleave", onLeave);
    item.card.addEventListener("focusout", () => {
      if (!item.card.contains(document.activeElement)) {
        clearClusterHoverSoon();
      }
    });

    item.footnote.addEventListener("mouseenter", onEnter);
    item.footnote.addEventListener("focusin", onEnter);
    item.footnote.addEventListener("mouseleave", onLeave);
    item.footnote.addEventListener("focusout", () => {
      if (!item.footnote.contains(document.activeElement)) {
        clearClusterHoverSoon();
        clearActive();
      }
    });

    const toggle = item.card.querySelector(".sidenote-expand-toggle");
    if (toggle instanceof HTMLButtonElement) {
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        toggleClusterLock(item.clusterId);
      });
    }
  });

  const resizeObserver = new ResizeObserver(() => scheduleLayout());
  resizeObserver.observe(content);
  window.addEventListener("resize", scheduleLayout, { passive: true });
  media.addEventListener("change", scheduleLayout);

  scheduleLayout();
}

function initializeSidenotes() {
  document.querySelectorAll("[data-sidenote-layout]").forEach((node) => initSidenoteLayout(node));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeSidenotes, { once: true });
} else {
  initializeSidenotes();
}

document.addEventListener("astro:page-load", initializeSidenotes);
