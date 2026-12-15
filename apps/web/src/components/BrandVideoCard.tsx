'use client';

import { useState } from 'react';
import { ExternalLink, Play, Video } from 'lucide-react';
import { ParsedBrandVideo, parseBrandVideoClient } from '@/lib/brand';
import { BrandImage } from './BrandImage';

interface BrandVideoCardProps {
  video?: ParsedBrandVideo | null;
  videoUrl?: string;
  videoTitle?: string;
  orgName?: string;
}

export function BrandVideoCard({ video, videoUrl, videoTitle, orgName }: BrandVideoCardProps) {
  const [loaded, setLoaded] = useState(false);

  const resolved = video || parseBrandVideoClient(videoUrl, videoTitle);
  if (!resolved) return null;

  const providerLabel = resolved.provider === 'youtube' ? 'YouTube' : 'Vimeo';

  return (
    <div className="brand-video-card">
      {!loaded ? (
        <div className="brand-video-poster">
          {resolved.poster_url ? (
            <BrandImage
              src={resolved.poster_url}
              alt={`${resolved.title} video preview`}
              variant="cover"
              orgName={orgName}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="brand-video-vimeo-poster">
              <Video className="w-8 h-8 text-[var(--primary)]" aria-hidden="true" />
              <span className="font-semibold text-sm text-[var(--text-strong)]">{resolved.title}</span>
              <span className="text-xs text-[var(--text-secondary)]">Hosted on {providerLabel}</span>
            </div>
          )}
          <div className="brand-video-overlay">
            <button
              type="button"
              onClick={() => setLoaded(true)}
              className="btn-primary text-sm"
              aria-label={`Play ${resolved.title} on ${providerLabel}`}
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              Play video ({providerLabel})
            </button>
          </div>
        </div>
      ) : (
        <div className="brand-video-frame-wrap">
          <iframe
            src={resolved.embed_url}
            title={resolved.title}
            loading="lazy"
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="w-full h-full border-0"
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[var(--surface-alt)] border-t border-[var(--border-decorative)]">
        <div className="min-w-0">
          <div className="font-semibold text-sm text-[var(--text-strong)] truncate">{resolved.title}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {providerLabel} · Click Play to load video (no autoplay)
          </div>
        </div>
        <a
          href={resolved.canonical_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] hover:underline shrink-0"
        >
          Watch on {providerLabel}
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
