import { BadRequestException } from '@nestjs/common';
import crypto from 'node:crypto';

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

function trimText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function isInternalBrandMediaPath(raw: unknown): boolean {
  return typeof raw === 'string' && INTERNAL_BRAND_MEDIA_PATH_REGEX.test(raw.trim());
}

export function seoSlugify(input: string, maxLen = 48): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
}

export function buildSeoAltText(
  assetKind: 'logo' | 'cover' | 'project',
  orgDisplayName: string,
  customLabel?: string,
): string {
  const org = trimText(orgDisplayName, 80) || 'Company';
  const label = trimText(customLabel, 100);
  if (assetKind === 'logo') {
    if (label) return trimText(label.toLowerCase().includes(org.toLowerCase()) ? label : `${org} — ${label}`, 140);
    return trimText(`${org} official company logo`, 140);
  }
  if (assetKind === 'cover') {
    if (label) return trimText(label.toLowerCase().includes(org.toLowerCase()) ? label : `${label} — ${org}`, 160);
    return trimText(`${org} workplace and team cover image`, 160);
  }
  if (label) {
    return trimText(label.toLowerCase().includes(org.toLowerCase()) ? label : `${label} — ${org} project highlight`, 160);
  }
  return trimText(`${org} project highlight image`, 160);
}

/**
 * Validates that a supplied media URL is either:
 * 1) An uploaded KaamSetu SEO-optimized WebP path (/api/v1/media/brand/*.webp), OR
 * 2) A strictly public HTTPS image URL (no server-side fetching/proxying of arbitrary URLs).
 */
export function validateHttpsImageUrl(raw: unknown, fieldName: string): string {
  const value = trimText(raw, 2048);
  if (!value) return '';

  if (isInternalBrandMediaPath(value)) {
    return value;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestException({
      code: 'INVALID_IMAGE_URL',
      message: `${fieldName} must be an uploaded WebP image or a valid HTTPS image URL.`,
    });
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException({
      code: 'INVALID_IMAGE_URL',
      message: `${fieldName} must use HTTPS (https://) or an uploaded WebP image.`,
    });
  }

  if (parsed.username || parsed.password || !parsed.hostname || !parsed.hostname.includes('.') || PRIVATE_HOST_REGEX.test(parsed.hostname)) {
    throw new BadRequestException({
      code: 'INVALID_IMAGE_URL',
      message: `${fieldName} must point to a valid public HTTPS host.`,
    });
  }

  return parsed.toString();
}

export function isValidPublicHttpsUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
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

export function isValidBrandImageUrl(raw: unknown): boolean {
  return isInternalBrandMediaPath(raw) || isValidPublicHttpsUrl(raw);
}

/**
 * Validates supported external video providers (YouTube and Vimeo only over HTTPS).
 * Produces an embed URL with autoplay explicitly disabled.
 */
export function parseSupportedVideoUrl(raw: unknown, title = ''): ParsedBrandVideo | null {
  const value = trimText(raw, 2048);
  if (!value) return null;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestException({
      code: 'INVALID_VIDEO_URL',
      message: 'Company video link must be a valid HTTPS YouTube or Vimeo URL.',
    });
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException({
      code: 'INVALID_VIDEO_URL',
      message: 'Company video link must use HTTPS.',
    });
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // YouTube
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
    } else if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v') || '';
    } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.split('/')[2] || '';
    }

    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      throw new BadRequestException({
        code: 'INVALID_VIDEO_URL',
        message: 'Could not recognize a valid YouTube video ID in the video URL.',
      });
    }

    return {
      provider: 'youtube',
      video_id: videoId,
      canonical_url: `https://www.youtube.com/watch?v=${videoId}`,
      embed_url: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=0&rel=0`,
      poster_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      title: trimText(title, 120) || 'Company video',
    };
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const idSegment = host === 'player.vimeo.com' && segments[0] === 'video' ? segments[1] : segments[segments.length - 1];
    if (!idSegment || !/^\d{6,14}$/.test(idSegment)) {
      throw new BadRequestException({
        code: 'INVALID_VIDEO_URL',
        message: 'Could not recognize a valid Vimeo video ID in the video URL.',
      });
    }

    return {
      provider: 'vimeo',
      video_id: idSegment,
      canonical_url: `https://vimeo.com/${idSegment}`,
      embed_url: `https://player.vimeo.com/video/${idSegment}?autoplay=0&dnt=1`,
      poster_url: null,
      title: trimText(title, 120) || 'Company video',
    };
  }

  throw new BadRequestException({
    code: 'INVALID_VIDEO_URL',
    message: 'Only YouTube and Vimeo HTTPS video links are supported.',
  });
}

export function safeParseVideoForDisplay(raw: unknown, title = ''): ParsedBrandVideo | null {
  try {
    return parseSupportedVideoUrl(raw, title);
  } catch {
    return null;
  }
}

export function emptyBrandContent(org?: { overview?: string; overview_hi?: string }): BrandContent {
  return {
    logo_url: '',
    logo_alt: '',
    cover_image_url: '',
    cover_image_alt: '',
    overview: trimText(org?.overview, 2000),
    overview_hi: trimText(org?.overview_hi, 2000),
    culture_highlights: [],
    projects: [],
    benefits: [],
    growth_opportunities: [],
    video_url: '',
    video_title: '',
  };
}

export function sanitizeAndValidateBrandInput(input: any, orgDisplayName = ''): BrandContent {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException({ code: 'INVALID_BRAND_PAYLOAD', message: 'Brand payload must be an object.' });
  }

  const logoUrl = validateHttpsImageUrl(input.logo_url, 'Logo image URL');
  const coverUrl = validateHttpsImageUrl(input.cover_image_url, 'Cover image URL');
  const videoTitle = trimText(input.video_title, 120);
  const parsedVideo = parseSupportedVideoUrl(input.video_url, videoTitle);

  const rawCulture = Array.isArray(input.culture_highlights) ? input.culture_highlights.slice(0, 8) : [];
  const cultureHighlights: BrandCultureHighlight[] = rawCulture
    .map((item: any) => ({
      id: trimText(item?.id, 64) || crypto.randomUUID(),
      title: trimText(item?.title, 100),
      description: trimText(item?.description, 320),
    }))
    .filter((item: BrandCultureHighlight) => item.title.length > 0 || item.description.length > 0);

  const rawProjects = Array.isArray(input.projects) ? input.projects.slice(0, 10) : [];
  const projects: BrandProject[] = rawProjects
    .map((item: any, idx: number) => {
      const title = trimText(item?.title, 120);
      const description = trimText(item?.description, 400);
      const imageUrl = validateHttpsImageUrl(item?.image_url, `Project #${idx + 1} image URL`);
      const providedAlt = trimText(item?.image_alt, 160);
      const imageAlt =
        providedAlt || (imageUrl && orgDisplayName ? buildSeoAltText('project', orgDisplayName, title) : '');
      return {
        id: trimText(item?.id, 64) || crypto.randomUUID(),
        title,
        description,
        image_url: imageUrl,
        image_alt: imageAlt,
      };
    })
    .filter((p: BrandProject) => p.title.length > 0);

  const benefits = (Array.isArray(input.benefits) ? input.benefits : [])
    .map((b: unknown) => trimText(b, 160))
    .filter(Boolean)
    .slice(0, 15);

  const growthOpportunities = (Array.isArray(input.growth_opportunities) ? input.growth_opportunities : [])
    .map((g: unknown) => trimText(g, 200))
    .filter(Boolean)
    .slice(0, 10);

  const providedLogoAlt = trimText(input.logo_alt, 140);
  const providedCoverAlt = trimText(input.cover_image_alt, 160);

  return {
    logo_url: logoUrl,
    logo_alt: providedLogoAlt || (logoUrl && orgDisplayName ? buildSeoAltText('logo', orgDisplayName) : ''),
    cover_image_url: coverUrl,
    cover_image_alt: providedCoverAlt || (coverUrl && orgDisplayName ? buildSeoAltText('cover', orgDisplayName) : ''),
    overview: trimText(input.overview, 2000),
    overview_hi: trimText(input.overview_hi, 2000),
    culture_highlights: cultureHighlights,
    projects,
    benefits,
    growth_opportunities: growthOpportunities,
    video_url: parsedVideo ? parsedVideo.canonical_url : '',
    video_title: parsedVideo ? parsedVideo.title : '',
    ...(input.is_demo_brand === true ? { is_demo_brand: true } : {}),
  };
}

export function buildPublicBrandView(
  publishedJson: any,
  meta: { published_version?: number; published_at?: string | Date | null },
  selectedProjectIds?: string[] | null,
): PublicBrandView | null {
  if (!publishedJson || typeof publishedJson !== 'object' || Object.keys(publishedJson).length === 0) {
    return null;
  }

  const allProjects: BrandProject[] = Array.isArray(publishedJson.projects)
    ? publishedJson.projects
        .filter((p: any) => p && typeof p.title === 'string' && p.title.trim())
        .map((p: any) => ({
          id: String(p.id || ''),
          title: String(p.title).trim(),
          description: String(p.description || '').trim(),
          image_url: isValidBrandImageUrl(p.image_url) ? String(p.image_url).trim() : '',
          image_alt: String(p.image_alt || '').trim(),
        }))
    : [];

  const filteredProjects =
    Array.isArray(selectedProjectIds) && selectedProjectIds.length > 0
      ? allProjects.filter((p) => selectedProjectIds.includes(p.id))
      : allProjects;

  const logoUrl = isValidBrandImageUrl(publishedJson.logo_url) ? String(publishedJson.logo_url).trim() : '';
  const coverUrl = isValidBrandImageUrl(publishedJson.cover_image_url)
    ? String(publishedJson.cover_image_url).trim()
    : '';
  const video = safeParseVideoForDisplay(publishedJson.video_url, publishedJson.video_title);

  return {
    logo_url: logoUrl,
    logo_alt: String(publishedJson.logo_alt || '').trim(),
    cover_image_url: coverUrl,
    cover_image_alt: String(publishedJson.cover_image_alt || '').trim(),
    overview: String(publishedJson.overview || '').trim(),
    overview_hi: String(publishedJson.overview_hi || '').trim(),
    culture_highlights: Array.isArray(publishedJson.culture_highlights)
      ? publishedJson.culture_highlights.filter((c: any) => c && (c.title || c.description))
      : [],
    projects: filteredProjects,
    benefits: Array.isArray(publishedJson.benefits)
      ? publishedJson.benefits.map((b: any) => String(b).trim()).filter(Boolean)
      : [],
    growth_opportunities: Array.isArray(publishedJson.growth_opportunities)
      ? publishedJson.growth_opportunities.map((g: any) => String(g).trim()).filter(Boolean)
      : [],
    video_url: video ? video.canonical_url : '',
    video_title: video ? video.title : '',
    video,
    published_version: Number(meta.published_version || 0),
    published_at: meta.published_at ? new Date(meta.published_at).toISOString() : null,
    ...(publishedJson.is_demo_brand === true ? { is_demo_brand: true } : {}),
  };
}
