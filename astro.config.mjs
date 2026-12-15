import { defineConfig } from "astro/config";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeContentImages from "./scripts/rehype-content-images.mjs";
import rehypeFootnotes from "./scripts/rehype-footnotes.mjs";
import rehypeTableCells from "./scripts/rehype-table-cells.mjs";
import { productionFontAssets } from "./scripts/site-fonts.mjs";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import cloudflare from "@astrojs/cloudflare";
import { DEFAULT_ORIGIN, CAL_URL, FEEDBACK_FORM_URL } from "./src/lib/site-actions.mjs";

// Bare email addresses stay plain text: GFM's autolink-literal would wrap
// every literal address in a mailto link, but the site's convention is a
// copyable unit (data-copy) next to plain text instead. Intentional
// [text](mailto:...) links are untouched — only autolinks, where the
// display text IS the address, get unwrapped.
function remarkPlainEmails() {
  const walk = (node) => {
    if (!node.children) return;
    node.children = node.children.map((child) => {
      if (
        child.type === "link" &&
        typeof child.url === "string" &&
        child.url.startsWith("mailto:") &&
        child.children?.length === 1 &&
        child.children[0].type === "text" &&
        child.url.slice(7) === child.children[0].value
      ) {
        return child.children[0];
      }
      walk(child);
      return child;
    });
  };
  return (tree) => walk(tree);
}

// " --- " in prose becomes a spaced em dash (smartypants leaves it alone).
function remarkEmDash() {
  const walk = (node) => {
    if (node.type === "text" && typeof node.value === "string") {
      node.value = node.value.replace(/ --- /g, " — ");
    }
    if (node.children) node.children.forEach(walk);
  };
  return (tree) => walk(tree);
}

export default defineConfig({
  // The static WebMCP worker loads the RE2 matcher on demand.
  vite: { worker: { format: 'es' } },
  // Keep the content store local even when a test build shares node_modules.
  cacheDir: "./.astro/cache",
  site: process.env.SITE || DEFAULT_ORIGIN,
  redirects: {
    "/calendar": { status: 302, destination: CAL_URL },
    "/feedback": { status: 302, destination: FEEDBACK_FORM_URL },
  },
  // Speculative loading: prefetch same-site links on hover/focus (desktop)
  // and on touchstart (mobile) for near-instant navigations.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },

  markdown: {
    smartypants: true,
    remarkPlugins: [remarkGfm, remarkMath, remarkEmDash, remarkPlainEmails],
    // Parse authored HTML figures too, so their images get the same defaults as Markdown images.
    rehypePlugins: [rehypeKatex, rehypeRaw, rehypeContentImages, rehypeFootnotes, rehypeTableCells],
    syntaxHighlight: "shiki",
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
      wrap: false,
    },
  },

  integrations: [productionFontAssets()],
  adapter: cloudflare()
});
