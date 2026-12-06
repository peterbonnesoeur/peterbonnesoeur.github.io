import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const blog = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
  }),
});

const projects = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/projects' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      description: z.string(),
      // A relative path to src/assets (optimised by Astro), or a /public path
      // for files Astro cannot optimise (the animated face-mask WebP).
      image: z.union([image(), z.string().startsWith('/')]).optional(),
      // Served as-is from public/ (animated images), see CLAUDE.md
      imageUrl: z.string().startsWith('/').optional(),
      url: z.string().optional(),
      github: z.string().optional(),
      tags: z.array(z.string()).default([]),
      category: z.enum(['project', 'education', 'publication', 'certification']).default('project'),
      featured: z.boolean().default(false),
      order: z.number().default(0),
    }),
});

export const collections = { blog, projects };
