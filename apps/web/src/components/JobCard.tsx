'use client';

import { VerifiedBadge } from '@/components/VerifiedBadge';
import { displayLabel } from '@/lib/display-label';
import Link from 'next/link';
import { ArrowRight, BriefcaseBusiness, Clock, FileCheck2, MapPin, Megaphone, Scale, Sparkles, Users } from 'lucide-react';
import { dict, formatInrMinor, Locale } from '@/lib/i18n';

export function JobCard({
  job,
  locale,
  onCompareToggle,
  isCompared,
}: {
  job: any;
  locale: Locale;
  onCompareToggle?: (job: any) => void;
  isCompared?: boolean;
}) {
  const t = dict[locale];
  const hi = locale === 'hi';
  const title = displayLabel(locale === 'hi' && job.title_hi ? job.title_hi : job.title);
  const firstSite = Array.isArray(job.sites) && job.sites[0] ? job.sites[0] : null;
  const locality = firstSite
    ? (locale === 'hi'
        ? [firstSite.locality_name_hi || firstSite.locality_name, firstSite.city_name_hi || firstSite.city_name]
        : [firstSite.locality_name, firstSite.city_name]
      )
        .filter((v) => typeof v === 'string' && v.trim().length > 0)
        .join(', ')
    : '';

  const orgInitials = String(job.hiring_org_name || 'K')
    .replace(/\[DEMO\]/gi, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const workModeLabel = String(job.work_mode || 'ONSITE')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());

  const openingsCount = Number(job.openings || 1);
  const openingsText =
    locale === 'hi'
      ? `${openingsCount} पद`
      : `${openingsCount} ${openingsCount === 1 ? 'opening' : 'openings'}`;

  return (
    <article className="card card-interactive marketplace-job">
      <div className="marketplace-job-header">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="marketplace-job-avatar">
            {orgInitials}
          </div>

          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-[var(--text-strong)] leading-snug break-words">
              <Link href={`/jobs/${job.public_slug}`} className="marketplace-job-title hover:text-[var(--primary)] transition-colors">
                {title}
              </Link>
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[13.5px] text-[var(--text-secondary)]">
              <Link
                href={`/companies/${job.hiring_org_slug}`}
                className="font-medium hover:text-[var(--primary)] hover:underline break-words"
              >
                {displayLabel(job.hiring_org_name)}
              </Link>
              {job.hiring_org_status === 'VERIFIED' && (
                <VerifiedBadge label={t.verifiedEmployer} />
              )}
              {job.posted_by_agency && (
                <span className="text-xs text-[var(--text-muted)]">· via {displayLabel(job.posting_org_name)}</span>
              )}
            </div>
          </div>
        </div>
        <div className="marketplace-job-pay">
          <div className="text-[16px] font-bold tabular-nums text-[var(--primary)]">
            {formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period, locale)}
          </div>
          <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
            {job.pay_basis === 'TAKE_HOME_ESTIMATE' ? (hi ? 'अनुमानित इन-हैंड' : 'Est. take-home') : (hi ? 'तय वेतन' : 'Fixed pay')}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13.5px] text-[var(--text-secondary)]">
        {locality && (
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            <span>{locality}</span>
            {job.commute_fit?.distance_km != null && (
              <span className="text-xs font-medium text-[var(--info-text)] tabular-nums">
                (~{job.commute_fit.distance_km} km)
              </span>
            )}
          </span>
        )}
        {job.shift_details && (
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            <span>{job.shift_details}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <BriefcaseBusiness size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
          {workModeLabel}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Users size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
          {openingsText}
        </span>
      </div>
      {job.fit_explanation?.reasons?.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
          <Sparkles className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[var(--primary)] tabular-nums shrink-0">
            {job.fit_explanation.score_pct}% match
          </span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="min-w-0 break-words">{job.fit_explanation.reasons[0]}</span>
        </div>
      )}
      <div className="marketplace-job-footer">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {job.apply_mode !== 'RESUME_REQUIRED' && (
            <span className="chip-highlight job-status-chip">
              <FileCheck2 size={13} aria-hidden="true" />
              {t.resumeOptional}
            </span>
          )}
          {job.is_sponsored && (
            <span className="chip-info job-status-chip">
              <Megaphone size={13} aria-hidden="true" />
              {t.sponsored}
            </span>
          )}
          {job.last_reconfirmed_at && (
            <span className="text-xs text-[var(--text-muted)] hidden sm:inline truncate">
              Updated {new Date(job.last_reconfirmed_at).toLocaleDateString('en-IN')}
            </span>
          )}
        </div>

        <div className="marketplace-job-actions">
          {onCompareToggle && (
            <button
              type="button"
              onClick={() => onCompareToggle(job)}
              className={isCompared ? 'btn-primary text-xs px-3 min-h-[38px]' : 'btn-secondary text-xs px-3 min-h-[38px]'}
              aria-pressed={Boolean(isCompared)}
            >
              <Scale className="w-3.5 h-3.5" aria-hidden="true" />
              {isCompared ? (hi ? 'चुना गया' : 'Comparing') : (hi ? 'तुलना करें' : 'Compare')}
            </button>
          )}
          <Link href={`/jobs/${job.public_slug}`} className="btn-secondary text-[13px] px-4 min-h-[38px]">
            <span>{t.viewDetails}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}





