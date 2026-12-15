import type { NextConfig } from 'next';

const apiBase = (
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://127.0.0.1:4000/api/v1'
).replace(/\/$/, '');
const indexNowKey = process.env.INDEXNOW_KEY?.trim();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      ...(indexNowKey && /^[a-z0-9-]{8,128}$/i.test(indexNowKey)
        ? [{ source: `/${indexNowKey}.txt`, destination: '/indexnow-key' }]
        : []),
      {
        source: '/api/v1/media/brand/:filename',
        destination: `${apiBase}/media/brand/:filename`,
      },
    ];
  },
};

export default nextConfig;
