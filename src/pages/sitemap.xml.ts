/**
 * sitemap.xml, built with the site. Lists the public pages only:
 * the family tools (noindex), /coffee (an easter egg) and the 404 stay out.
 */
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

export const GET: APIRoute = async ({ site }) => {
  const posts = (await getCollection('blog')).filter(p => !p.data.draft);
  const today = new Date().toISOString().slice(0, 10);
  const pages: { path: string; lastmod: string; priority: string }[] = [
    { path: '/', lastmod: today, priority: '1.0' },
    { path: '/blog/', lastmod: today, priority: '0.6' },
    ...posts.map(p => ({ path: `/blog/${p.id.replace(/\.mdx?$/, '')}/`, lastmod: p.data.date.toISOString().slice(0, 10), priority: '0.5' })),
    { path: '/tools/', lastmod: today, priority: '0.5' },
    { path: '/tools/markdown-to-linkedin/', lastmod: today, priority: '0.6' },
    { path: '/tools/notion-to-linkedin/', lastmod: today, priority: '0.6' },
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(p => `  <url><loc>${new URL(p.path, site)}</loc><lastmod>${p.lastmod}</lastmod><priority>${p.priority}</priority></url>`).join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
};
