// Runs in the print page, after fonts, images and equations have settled.
// Chromium doesn't reserve space for footnotes. Pack the actual DOM blocks
// together with the notes they cite, retaining the original anchors both ways.
export function paginateFootnotes() {
  const article = document.querySelector("article.post");
  const content = article.querySelector(".post-content");
  const endnotes = content.querySelector("section[data-footnotes]");
  if (!endnotes) return;
  const notes = new Map([...endnotes.querySelectorAll(":scope > ol > li")].map(li => [li.id, li]));
  endnotes.remove();
  const blocks = [...content.children];
  const header = article.querySelector(".post-header");
  article.replaceChildren();

  function newPage() {
    const sheet = document.createElement("div");
    sheet.className = "pdf-page";
    const body = content.cloneNode(false);
    const footer = endnotes.cloneNode(false);
    const list = document.createElement("ol");
    footer.removeAttribute("aria-labelledby");
    footer.setAttribute("aria-label", "Footnotes");
    footer.append(list);
    body.append(footer);
    sheet.append(body);
    article.append(sheet);
    return { sheet, body, footer, list };
  }

  let page = newPage();
  page.sheet.prepend(header);

  function addNotes(block) {
    for (const ref of block.querySelectorAll("a[data-footnote-ref]")) {
      const note = notes.get(ref.hash.slice(1));
      if (!note || page.list.contains(note)) continue;
      page.list.append(note);
      addNotes(note);
    }
  }

  function bodyLimit() {
    return page.list.childElementCount
      ? page.footer.getBoundingClientRect().top - 12
      : page.sheet.getBoundingClientRect().bottom;
  }

  function fits() {
    return page.footer.previousElementSibling.getBoundingClientRect().bottom <= bodyLimit();
  }

  // Treat headings and rules as part of the following block. For long code
  // listings, break only between highlighted source lines.
  const group = [];
  for (const block of blocks) {
    group.push(block);
    if (block.matches("h1,h2,h3,h4,h5,h6,hr") && block !== blocks.at(-1)) continue;
    const oldCount = page.list.childElementCount;
    page.footer.before(...group);
    group.forEach(addNotes);
    if (!fits() && block.matches("pre")) {
      const code = block.querySelector("code");
      const lines = [...block.querySelectorAll("code > .line")];
      if (lines.length > 1) {
        const limit = bodyLimit();
        const cut = lines.findIndex(line => line.getBoundingClientRect().bottom + 16 > limit);
        if (cut >= 4 && lines.length - cut >= 2) {
          const rest = block.cloneNode(false);
          const tail = code.cloneNode(false);
          const range = document.createRange();
          range.setStartBefore(lines[cut]);
          range.setEnd(code, code.childNodes.length);
          tail.append(range.extractContents());
          rest.append(tail);
          if (code.lastChild?.nodeType === Node.TEXT_NODE && !code.lastChild.textContent.trim()) code.lastChild.remove();
          blocks.splice(blocks.indexOf(block) + 1, 0, rest);
        }
      }
    }
    if (!fits()) {
      const moved = [...page.list.children].slice(oldCount);
      group.forEach(el => el.remove());
      moved.forEach(note => note.remove());
      if (page.body.childElementCount > 1 || page.sheet.contains(header)) page = newPage();
      page.footer.before(...group);
      page.list.append(...moved);
      if (!fits()) {
        // Let native pagination split oversized displays and listings that
        // have no footnotes. Never silently clip or detach a citation.
        if (moved.length) throw new Error(`Footnoted block exceeds one page: ${block.textContent.slice(0, 60)}`);
        page.sheet.classList.add("pdf-flow");
        if (block !== blocks.at(-1)) page = newPage();
      }
    }
    group.length = 0;
  }
  for (const footer of article.querySelectorAll("section[data-footnotes]")) {
    if (!footer.querySelector("li")) footer.remove();
  }
}
