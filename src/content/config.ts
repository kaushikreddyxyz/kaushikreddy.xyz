import { defineCollection, z } from "astro:content";

// Shared schema for all written content (blog, notes, research).
const writing = z.object({
  title: z.string(),
  description: z.string().max(220).optional(),
  pubDate: z.coerce.date(),
  updatedDate: z.coerce.date().optional(),
  draft: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  // Mirrors of this piece elsewhere, rendered as small icons below the post.
  alsoOn: z
    .array(
      z.object({
        kind: z.enum(["lesswrong", "substack", "pdf", "scholar", "arxiv", "x", "github"]),
        url: z.string(),
      })
    )
    .default([]),
  // Sidebar segment-compression threshold (doc px). Segments between
  // headings shorter than ~this stop demanding proportional rail space.
  // "auto" = per-post optimum, 0 = strictly proportional, larger = more
  // compression of tight heading pairs.
  sidebarCompression: z.union([z.literal("auto"), z.number().min(0)]).default("auto"),
});

const blog = defineCollection({ type: "content", schema: writing });
const notes = defineCollection({ type: "content", schema: writing });
const research = defineCollection({ type: "content", schema: writing });

// Standalone pages (home, now, …): each page is a wrapper over one .md file.
const pages = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    updated: z.coerce.date().optional(),
    name: z.string().optional(),
    portrait: z.string().optional(),
    social: z
      .array(z.object({ label: z.string(), url: z.string() }))
      .default([]),
  }),
});

export const collections = { blog, notes, research, pages };
