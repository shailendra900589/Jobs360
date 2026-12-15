import type { MetadataRoute } from 'next';
import { searchSiteUrl } from '@/lib/search-site';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = searchSiteUrl();
  if (!siteUrl) return { rules: { userAgent: '*', disallow: '/' } };

  return {
    rules: {
      userAgent: '*',
      allow: ['/api/v1/media/brand/'],
      disallow: ['/candidate', '/employer', '/admin', '/profile', '/login', '/api/'],
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
