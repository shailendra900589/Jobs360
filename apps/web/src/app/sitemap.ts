import type { MetadataRoute } from 'next';
import { SERVER_API_URL } from '@/lib/api';
import { searchSiteUrl } from '@/lib/search-site';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = searchSiteUrl();
  if (!siteUrl) return [];

  const response = await fetch(`${SERVER_API_URL}/search-index/jobs`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not load indexable jobs');
  const { items } = await response.json() as {
    items: { slug: string; company_slug: string; last_modified: string }[];
  };
  const companies = new Set(items.map((job) => job.company_slug));

  return [
    { url: `${siteUrl}/` },
    { url: `${siteUrl}/jobs` },
    ...items.map((job) => ({
      url: `${siteUrl}/jobs/${encodeURIComponent(job.slug)}`,
      lastModified: job.last_modified,
    })),
    ...Array.from(companies, (slug) => ({ url: `${siteUrl}/companies/${encodeURIComponent(slug)}` })),
  ];
}
