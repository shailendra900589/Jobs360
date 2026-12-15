export interface BrandCultureHighlight {
  id: string;
  title: string;
  description: string;
}

export interface BrandProject {
  id: string;
  title: string;
  description: string;
  image_url: string;
  image_alt: string;
}

export interface ParsedBrandVideo {
  provider: 'youtube' | 'vimeo';
  video_id: string;
  canonical_url: string;
  embed_url: string;
  poster_url: string | null;
  title: string;
}

export interface BrandContent {
  logo_url: string;
  logo_alt: string;
  cover_image_url: string;
  cover_image_alt: string;
  overview: string;
  overview_hi: string;
  culture_highlights: BrandCultureHighlight[];
  projects: BrandProject[];
  benefits: string[];
  growth_opportunities: string[];
  video_url: string;
  video_title: string;
  is_demo_brand?: boolean;
}

export interface PublicBrandView extends BrandContent {
  video: ParsedBrandVideo | null;
  published_version: number;
  published_at: string | null;
}

const PRIVATE_HOST_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)$/i;

export const INTERNAL_BRAND_MEDIA_PATH_REGEX = /^\/api\/v1\/media\/brand\/[a-z0-9][a-z0-9-]{2,120}\.webp$/;

export function isInternalBrandMediaPath(raw: string | null | undefined): boolean {
  return Boolean(raw && INTERNAL_BRAND_MEDIA_PATH_REGEX.test(raw.trim()));
}

export function isValidHttpsImageUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      Boolean(parsed.hostname) &&
      parsed.hostname.includes('.') &&
      !PRIVATE_HOST_REGEX.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function isValidBrandImageUrl(raw: string | null | undefined): boolean {
  return isInternalBrandMediaPath(raw) || isValidHttpsImageUrl(raw);
}

export function resolveAbsoluteSeoImageUrl(raw: string | null | undefined, siteUrl: string): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (isInternalBrandMediaPath(trimmed)) {
    return `${siteUrl.replace(/\/$/, '')}${trimmed}`;
  }
  if (isValidHttpsImageUrl(trimmed)) {
    return trimmed;
  }
  return null;
}

export function parseBrandVideoClient(raw: string | null | undefined, title = ''): ParsedBrandVideo | null {
  const value = (raw || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
      } else if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v') || '';
      } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      }
      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
      return {
        provider: 'youtube',
        video_id: videoId,
        canonical_url: `https://www.youtube.com/watch?v=${videoId}`,
        embed_url: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=0&rel=0`,
        poster_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        title: title.trim() || 'Company video',
      };
    }

    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      const idSegment = host === 'player.vimeo.com' && segments[0] === 'video' ? segments[1] : segments[segments.length - 1];
      if (!idSegment || !/^\d{6,14}$/.test(idSegment)) return null;
      return {
        provider: 'vimeo',
        video_id: idSegment,
        canonical_url: `https://vimeo.com/${idSegment}`,
        embed_url: `https://player.vimeo.com/video/${idSegment}?autoplay=0&dnt=1`,
        poster_url: null,
        title: title.trim() || 'Company video',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getOrgInitials(name: string): string {
  const words = (name || 'KS')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'KS';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
