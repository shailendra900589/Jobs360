import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Metadata, type OutputInfo } from 'sharp';
import { buildSeoAltText, seoSlugify } from '../../common/brand.util';

export type BrandAssetKind = 'logo' | 'cover' | 'project';

export interface UploadedBrandMediaResult {
  url: string;
  filename: string;
  seo_alt: string;
  format: 'webp';
  mime_type: 'image/webp';
  width: number;
  height: number;
  original_format: string;
  original_bytes: number;
  optimized_bytes: number;
  savings_pct: number;
}

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'tiff']);
const SAFE_WEBP_FILENAME_REGEX = /^[a-z0-9][a-z0-9-]{2,120}\.webp$/;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const ASSET_PROFILES: Record<
  BrandAssetKind,
  { maxWidth: number; maxHeight: number; quality: number; defaultSlug: string }
> = {
  logo: { maxWidth: 512, maxHeight: 512, quality: 86, defaultSlug: 'official-logo' },
  cover: { maxWidth: 1600, maxHeight: 640, quality: 82, defaultSlug: 'workplace-cover' },
  project: { maxWidth: 1200, maxHeight: 800, quality: 82, defaultSlug: 'project-highlight' },
};

export function getBrandMediaDir(): string {
  if (process.env.BRAND_MEDIA_DIR?.trim()) {
    return path.resolve(process.env.BRAND_MEDIA_DIR.trim());
  }
  const cwd = process.cwd();
  const apiRoot = path.basename(cwd).toLowerCase() === 'api' ? cwd : path.join(cwd, 'apps', 'api');
  return path.join(apiRoot, 'uploads', 'brand');
}

@Injectable()
export class BrandMediaService {
  async processAndSaveBrandImage(params: {
    buffer: Buffer;
    originalName?: string;
    orgSlug: string;
    orgDisplayName: string;
    assetKind?: string;
    seoLabel?: string;
  }): Promise<UploadedBrandMediaResult> {
    const { buffer, originalName, orgSlug, orgDisplayName, seoLabel } = params;

    if (!buffer || buffer.length === 0) {
      throw new BadRequestException({
        code: 'FILE_REQUIRED',
        message: 'Please choose an image file to upload.',
      });
    }

    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: 'Image file must be 8 MB or smaller.',
      });
    }

    const assetKind: BrandAssetKind =
      params.assetKind === 'logo' || params.assetKind === 'cover' || params.assetKind === 'project'
        ? params.assetKind
        : 'project';

    let metadata: Metadata;
    try {
      metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
    } catch {
      throw new BadRequestException({
        code: 'INVALID_IMAGE_FILE',
        message: 'Uploaded file is not a valid raster image (PNG, JPG, WebP, GIF, or AVIF).',
      });
    }

    const originalFormat = (metadata.format || '').toLowerCase();
    if (!ALLOWED_SHARP_FORMATS.has(originalFormat)) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_IMAGE_FORMAT',
        message: 'Only PNG, JPEG, WebP, GIF, and AVIF image files can be uploaded (SVG/HTML/documents are blocked).',
      });
    }

    const profile = ASSET_PROFILES[assetKind];

    let optimizedBuffer: Buffer;
    let outputInfo: OutputInfo;
    try {
      const converted = await sharp(buffer, { limitInputPixels: 40_000_000 })
        .rotate() // Apply EXIF orientation & strip camera/GPS metadata
        .resize({
          width: profile.maxWidth,
          height: profile.maxHeight,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({
          quality: profile.quality,
          effort: 5,
        })
        .toBuffer({ resolveWithObject: true });

      optimizedBuffer = converted.data;
      outputInfo = converted.info;
    } catch {
      throw new BadRequestException({
        code: 'IMAGE_CONVERSION_FAILED',
        message: 'Could not optimize and convert image to WebP. Please try a different image.',
      });
    }

    // Build clean SEO-friendly filename: <org-slug>-<descriptor>-<hash>.webp
    const orgPart = seoSlugify(orgSlug || orgDisplayName, 40) || 'employer';
    const rawBaseName = originalName ? path.parse(originalName).name : '';
    const descriptorSource = (seoLabel || '').trim() || (assetKind === 'project' ? rawBaseName : '') || profile.defaultSlug;
    const descriptorPart = seoSlugify(descriptorSource, 44) || profile.defaultSlug;
    const hash = crypto.createHash('sha256').update(optimizedBuffer).digest('hex').slice(0, 8);

    const filename = `${orgPart}-${descriptorPart}-${hash}.webp`;
    if (!SAFE_WEBP_FILENAME_REGEX.test(filename)) {
      throw new BadRequestException({
        code: 'INVALID_MEDIA_FILENAME',
        message: 'Could not generate a valid SEO filename for the uploaded image.',
      });
    }

    const mediaDir = getBrandMediaDir();
    await fs.mkdir(mediaDir, { recursive: true });
    const fullPath = path.join(mediaDir, filename);
    await fs.writeFile(fullPath, optimizedBuffer);

    const originalBytes = buffer.length;
    const optimizedBytes = optimizedBuffer.length;
    const savingsPct =
      originalBytes > 0 ? Math.max(0, Math.round(((originalBytes - optimizedBytes) / originalBytes) * 100)) : 0;

    return {
      url: `/api/v1/media/brand/${filename}`,
      filename,
      seo_alt: buildSeoAltText(assetKind, orgDisplayName, seoLabel),
      format: 'webp',
      mime_type: 'image/webp',
      width: outputInfo.width,
      height: outputInfo.height,
      original_format: originalFormat,
      original_bytes: originalBytes,
      optimized_bytes: optimizedBytes,
      savings_pct: savingsPct,
    };
  }

  async resolveBrandMediaFile(filename: string): Promise<{ filePath: string; size: number; filename: string }> {
    const cleanName = String(filename || '').trim();
    if (!SAFE_WEBP_FILENAME_REGEX.test(cleanName)) {
      throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Image not found.' });
    }

    const mediaDir = getBrandMediaDir();
    const resolvedPath = path.resolve(mediaDir, cleanName);
    if (!resolvedPath.startsWith(path.resolve(mediaDir) + path.sep)) {
      throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Image not found.' });
    }

    try {
      const stat = await fs.stat(resolvedPath);
      if (!stat.isFile()) {
        throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Image not found.' });
      }
      return { filePath: resolvedPath, size: stat.size, filename: cleanName };
    } catch {
      throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'Image not found.' });
    }
  }
}
