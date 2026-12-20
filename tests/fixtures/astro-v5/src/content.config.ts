import { defineCollection, reference } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      description: z.string().optional(),
      pubDate: z.coerce.date(),
      // No post sets updatedDate. Frontmatter inference would miss it.
      updatedDate: z.coerce.date().optional(),
      draft: z.boolean().default(false),
      category: z.enum(['engineering', 'design', 'notes']),
      tags: z.array(z.string()).default([]),
      readingMinutes: z.number().optional(),
      author: reference('authors'),
      heroImage: image().optional(),
    }),
});

const authors = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/authors' }),
  schema: z.object({
    name: z.string(),
    bio: z.string().optional(),
  }),
});

export const collections = { blog, authors };
