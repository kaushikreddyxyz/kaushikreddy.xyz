import { defineConfig } from "astro/config";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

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
  // Speculative loading: prefetch same-site links on hover/focus (desktop)
  // and on touchstart (mobile) for near-instant navigations.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  markdown: {
    smartypants: true,
    remarkPlugins: [remarkGfm, remarkMath, remarkEmDash],
    rehypePlugins: [rehypeKatex],
    syntaxHighlight: "shiki",
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
      wrap: false,
    },
  },
});
