import type { CollectionEntry } from "astro:content";

export function publication(data: CollectionEntry<"research">["data"]) {
  return {
    byline: (data.authors ?? ["Kaushik Reddy"]).join(", "),
    notes: data.authorNotes,
    code: data.code ?? data.alsoOn.find(link => link.kind === "github")?.url,
  };
}
