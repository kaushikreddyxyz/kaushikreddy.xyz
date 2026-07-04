import { defineCollection, z } from "astro:content";

const blog = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    description: z.string().max(220).optional(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    draft: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
    // Sidebar segment-compression threshold (doc px). Segments between
    // headings shorter than ~this stop demanding proportional rail space.
    // "auto" = per-post optimum, 0 = strictly proportional, larger = more
    // compression of tight heading pairs.
    sidebarCompression: z.union([z.literal("auto"), z.number().min(0)]).default("auto"),
  }),
});

export const collections = { blog };
