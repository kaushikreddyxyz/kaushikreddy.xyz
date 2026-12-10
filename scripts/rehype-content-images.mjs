import { readFile } from "node:fs/promises";
import { imageMetadata } from "astro/assets/utils";
import { visit } from "unist-util-visit";

const publicDir = new URL("../public/", import.meta.url);

// Astro sizes imported assets. Root-relative images are served directly from
// public/, so supply their aspect ratio here without probing remote URLs.
async function publicImageSize(src) {
  try {
    const file = new URL(`.${src}`, publicDir);
    if (!file.href.startsWith(publicDir.href)) return;
    return await imageMetadata(await readFile(file), src);
  } catch {
    // Missing files and unsupported formats retain their authored markup.
  }
}

export default function rehypeContentImages() {
  return async (tree) => {
    const sizes = new Map();
    const images = [];
    visit(tree, { type: "element", tagName: "img" }, (node) => {
      images.push(node.properties);
    });
    await Promise.all(images.map(async (attrs) => {
      attrs.loading ??= "lazy";
      attrs.decoding ??= "async";
      const { src, width, height } = attrs;
      if (typeof src !== "string" || !/^\/(?!\/)/.test(src) || (width != null && height != null)) return;
      if (!sizes.has(src)) sizes.set(src, publicImageSize(src));
      const size = await sizes.get(src);
      if (!size) return;
      if (width == null && height == null) {
        attrs.width = size.width;
        attrs.height = size.height;
      } else if (height == null && Number(width) > 0) {
        attrs.height = Math.max(1, Math.round(Number(width) * size.height / size.width));
      } else if (width == null && Number(height) > 0) {
        attrs.width = Math.max(1, Math.round(Number(height) * size.width / size.height));
      }
    }));
  };
}
