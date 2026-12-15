import { defineCollection, z } from "astro:content";

// Shared schema for all written content (blog, notes, research).
const writing = z.object({
  title: z.string(),
  description: z.string().max(220).optional(),
  pubDate: z.coerce.date(),
  updatedDate: z.coerce.date().optional(),
  outline: z.boolean().optional(),
  selected: z.number().int().positive().optional(),
  draft: z.boolean().default(false),
  authors: z.array(z.string().trim().min(1)).nonempty().optional(),
  pdf: z.union([
    z.string().regex(/^\/(?!\/)[^\\\s?#]+\.pdf$/i),
    z.string().url().startsWith("https://"),
  ]).optional(),
  tags: z.array(z.string()).default([]),
  scholarly: z.boolean().default(false),
  // Mirrors of this piece elsewhere, rendered as small icons below the post.
  alsoOn: z
    .array(
      z.object({
        kind: z.enum(["lesswrong", "substack", "pdf", "scholar", "arxiv", "x", "github"]),
        url: z.string(),
      })
    )
    .default([]),
});

const blog = defineCollection({ type: "content", schema: writing });
const notes = defineCollection({ type: "content", schema: writing });
const research = defineCollection({
  type: "content",
  schema: writing.extend({
    authorNotes: z.string().trim().min(1).optional(),
    code: z.string().url().startsWith("https://").optional(),
  }),
});

// Standalone pages (home, now, …): each page is a wrapper over one .md file.
const pages = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    draft: z.boolean().default(false),
    pubDate: z.coerce.date().optional(),
    updated: z.coerce.date().optional(),
    name: z.string().optional(),
    portrait: z.string().optional(),
    social: z
      .array(z.object({ label: z.string(), url: z.string() }))
      .default([]),
  }),
});

export const collections = { blog, notes, research, pages };
