'use client';

import { useEffect, useRef, useState } from 'react';
import { Building2, ImageOff } from 'lucide-react';
import { getOrgInitials, isValidBrandImageUrl } from '@/lib/brand';

const metroKartDemoCover = '/api/v1/media/brand/metrokart-logistics-demo-metrokart-bengaluru-fulfillment-hub-84772bb5.webp';

interface BrandImageProps {
  src?: string | null;
  alt: string;
  variant: 'logo' | 'cover' | 'project';
  orgName?: string;
  className?: string;
  showFallbackNote?: boolean;
}

export function BrandImage({
  src,
  alt,
  variant,
  orgName = 'Company',
  className = '',
  showFallbackNote = false,
}: BrandImageProps) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const validSrc = isValidBrandImageUrl(src) ? src!.trim() : '';

  useEffect(() => {
    setFailed(false);
  }, [validSrc]);

  useEffect(() => {
    if (!validSrc || failed) return;
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth === 0) {
      setFailed(true);
    }
  }, [validSrc, failed]);

  if (variant === 'cover' && validSrc === metroKartDemoCover) {
    // The original demo artwork has its title cropped into the image.
    return (
      <div className={`metro-demo-cover ${className}`}>
        <span>MetroKart Bengaluru Hub</span>
      </div>
    );
  }

  if (validSrc && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={imgRef}
        src={validSrc}
        alt={alt}
        loading={variant === 'project' ? 'lazy' : 'eager'}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  if (variant === 'logo') {
    return (
      <div
        role="img"
        aria-label={alt || `${orgName} logo fallback`}
        data-brand-fallback="logo"
        className={`brand-logo-fallback ${className}`}
      >
        <span>{getOrgInitials(orgName)}</span>
      </div>
    );
  }

  if (variant === 'cover') {
    return (
      <div
        role="img"
        aria-label={alt || `${orgName} cover fallback`}
        data-brand-fallback="cover"
        className={`brand-cover-fallback ${className}`}
      >
        <div className="brand-cover-fallback-inner">
          <Building2 className="w-6 h-6 opacity-80" aria-hidden="true" />
          <span className="font-semibold text-sm">{orgName}</span>
          {showFallbackNote && failed && (
            <span className="text-xs opacity-90 inline-flex items-center gap-1">
              <ImageOff className="w-3.5 h-3.5" aria-hidden="true" />
              Image unavailable — showing fallback
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={alt || 'Project image fallback'}
      data-brand-fallback="project"
      className={`brand-project-fallback ${className}`}
    >
      <ImageOff className="w-5 h-5 text-[var(--text-secondary)]" aria-hidden="true" />
      <span className="text-xs text-[var(--text-secondary)]">
        {failed ? 'Image unavailable — fallback shown' : 'No project image'}
      </span>
    </div>
  );
}
