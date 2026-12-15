// Print the static article at its canonical URL so relative links work in the
// PDF. Intercept every request locally, including the site's fonts and images.
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { chromium } from "@playwright/test";
import { paginateFootnotes } from "./pdf-footnotes.mjs";

const dist = resolve("dist");
function assetPath(pathname) {
  const path = resolve(dist, "." + decodeURIComponent(pathname));
  if (!path.startsWith(dist + sep)) throw new Error(`Invalid asset path: ${pathname}`);
  return path;
}

async function printArticle(page, file) {
  const html = await readFile(file, "utf8");
  if (!html.includes('<article class="post">')) return;
  const [, url] = html.match(/<link rel="canonical" href="([^"]+)"/);
  await page.route(url, route => route.fulfill({
    body: html, contentType: "text/html",
    headers: { "Content-Security-Policy": "script-src 'none'; frame-src 'none'" },
  }), { times: 1 });
  await page.goto(url);
  const pdf = page.locator(".pdf-link a");
  const href = await pdf.getAttribute("href");
  if (!(await pdf.getAttribute("data-generated"))) {
    if (href.startsWith("/")) {
      const bytes = await readFile(assetPath(href));
      if (bytes.toString("ascii", 0, 5) !== "%PDF-") throw new Error(`Invalid PDF: ${href}`);
    }
    console.log("Custom PDF:", href);
    return;
  }

  await page.addStyleTag({ path: "src/styles/pdf.css" });
  await page.evaluate(async () => {
    const article = document.querySelector("article.post");
    const header = article.querySelector("header");
    document.body.replaceChildren(article);
    article.replaceChildren(header, article.querySelector(".post-content"));
    // Keep text in normal flow across page breaks (no screen stretching).
    document.documentElement.dataset.prosePreview = "print";
    const author = document.createElement("a");
    author.href = location.href;
    author.textContent = header.querySelector(".paper-authors")?.textContent ?? "Kaushik Reddy";
    const date = header.querySelector("time");
    const code = header.querySelector(".article-links > a");
    const notes = header.querySelector(".paper-byline p");
    header.replaceChildren(header.querySelector("h1"), author, "  ·  ", date);
    if (code) header.append("  ·  ", code);
    if (notes) header.append(notes);

    for (const media of article.querySelectorAll("video, iframe, audio")) {
      const link = document.createElement("a");
      link.href = media.src || media.querySelector("source")?.src || location.href;
      link.textContent = media.title || (media.matches("audio") ? "Listen online" : "Watch online");
      (media.closest(".embed-video") || media).replaceWith(link);
    }
    for (const details of article.querySelectorAll("details")) details.open = true;
    await Promise.all([...document.images].map(async image => {
      image.loading = "eager";
      await image.decode().catch(() => { throw new Error(`Could not print image: ${image.src}`); });
    }));
    await document.fonts.ready;
    for (const font of document.fonts) {
      if (font.status === "error") throw new Error(`Failed to load ${font.family}`);
    }

    // Fit exceptional equations (including tall matrices) to the printable
    // area. Keep KaTeX text and vectors intact instead of taking screenshots.
    for (const math of article.querySelectorAll(".katex")) {
      const width = math.parentElement.clientWidth || article.clientWidth;
      // Explicit KaTeX line breaks can straddle pages. Size each line to
      // fit, leaving room for an accompanying heading.
      const lines = math.querySelectorAll(".katex-html > .newline").length + 1;
      const height = lines === 1 ? math.scrollHeight : Math.max(
        ...[...math.querySelectorAll(".katex-html > .base")].map(base => base.offsetHeight)
      );
      const scale = Math.min(1, width / math.scrollWidth, 820 / height);
      if (scale < 1) math.style.zoom = scale * 0.99;
    }
  });
  await page.evaluate(paginateFootnotes);
  await page.pdf({
    path: join(dirname(file), "article.pdf"),
    preferCSSPageSize: true, printBackground: true, tagged: true, outline: true,
  });
  console.log("Printed", href);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.emulateMedia({ media: "print" });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(page.url()).origin ||
        !["stylesheet", "font", "image"].includes(request.resourceType())) return route.abort();
    await route.fulfill({ path: assetPath(url.pathname) }).catch(() => route.abort());
  });
  for (const path of (await readdir(dist, { recursive: true })).sort()) {
    if (path.endsWith("/index.html") && !path.startsWith("embed/")) {
      await printArticle(page, join(dist, path));
    }
  }
} finally {
  await browser.close();
}
