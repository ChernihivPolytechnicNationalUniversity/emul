import { defineCollection } from "astro:content"
import { z } from "astro/zod"
import { docsLoader } from "@astrojs/starlight/loaders"
import { docsSchema } from "@astrojs/starlight/schema"

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({ extend: z.object({ part: z.string().optional(), family: z.string().optional(), notParts: z.array(z.string()).optional(), verified: z.coerce.date().optional() }) }),
  }),
}
