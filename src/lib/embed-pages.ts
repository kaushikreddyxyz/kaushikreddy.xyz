import { getCollection, getEntry } from "astro:content";

const collections = ["blog", "notes", "research"] as const;
type WritingCollection = (typeof collections)[number];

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
  search: { path: "/search/", title: "Search", description: "Search everything on this site." },
  tags: { path: "/tags/", title: "Tags", description: "Everything, by topic." },
} satisfies Record<string, EmbedPage>;

export function tagPage(tag: string): EmbedPage {
  return { path: `/tags/${encodeURIComponent(tag)}/`, title: `#${tag}`, description: `Everything tagged ${tag}.` };
}

export async function getEmbedPages(): Promise<EmbedPage[]> {
  const [home, now, ...writing] = await Promise.all([
    getEntry("pages", "home"),
    getEntry("pages", "now"),
    ...collections.map(collection => getCollection(collection, ({ data }) => !data.draft)),
  ] as const);
  if (!home || !now) throw new Error("Missing home or now page");

  const pages: EmbedPage[] = [
    { path: "/", title: home.data.title, description: home.data.description ?? "" },
    { path: "/now/", title: now.data.title, description: now.data.description ?? "" },
    ...Object.values(menuPages),
  ];
  const tags = new Set<string>();
  for (const post of writing.flat()) {
    const slug = post.id.replace(/\.mdx?$/, "").split("/").map(encodeURIComponent).join("/");
    pages.push({
      path: `/${post.collection}/${slug}/`,
      title: post.data.title,
      description: post.data.description ?? `${post.data.title} by Kaushik Reddy.`,
      collection: post.collection,
      date: post.data.pubDate,
    });
    for (const tag of post.data.tags) tags.add(tag.toLowerCase());
  }
  return [...pages, ...Array.from(tags, tagPage)];
}

export async function getEmbedTitles(): Promise<Record<string, string>> {
  return Object.fromEntries((await getEmbedPages()).map(page => [page.path, page.title]));
}
