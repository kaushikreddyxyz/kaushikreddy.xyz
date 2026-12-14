import { describe, publishedEntries, type WritingCollection } from "./catalog";

export interface EmbedPage {
  path: string;
  title: string;
  description: string;
  collection?: WritingCollection;
  date?: Date;
}

export const menuPages = {
  blog: { path: "/blog/", title: "Blog", description: "Essays on AI safety, mechanistic interpretability, and deep learning." },
  notes: { path: "/notes/", title: "Notes", description: "Short, informal notes — half-formed thoughts and working observations." },
  research: { path: "/research/", title: "Research", description: "Papers, preprints, and research write-ups." },
  agents: { path: "/agents/", title: "For AI agents", description: "Browse, search, read and cite this site over HTTP, WebMCP or MCP." },
  search: { path: "/search/", title: "Search", description: "Search everything on this site." },
  tags: { path: "/tags/", title: "Tags", description: "Everything, by topic." },
} satisfies Record<string, EmbedPage>;

export function tagPage(tag: string): EmbedPage {
  return { path: `/tags/${encodeURIComponent(tag)}/`, title: `#${tag}`, description: `Everything tagged ${tag}.` };
}

export async function getEmbedPages(): Promise<EmbedPage[]> {
  const pages: EmbedPage[] = [...Object.values(menuPages)];
  const tags = new Set<string>();
  for (const entry of await publishedEntries()) {
    const doc = describe(entry, import.meta.env.SITE);
    pages.push({
      path: new URL(doc.url).pathname,
      title: doc.title,
      description: doc.description || `${doc.title} by Kaushik Reddy.`,
      ...(entry.collection === "pages" ? {} : { collection: entry.collection, date: entry.data.pubDate }),
    });
    for (const tag of doc.tags) tags.add(tag);
  }
  return [...pages, ...Array.from(tags, tagPage)];
}

export async function getEmbedTitles(): Promise<Record<string, string>> {
  return Object.fromEntries((await getEmbedPages()).map(page => [page.path, page.title]));
}
