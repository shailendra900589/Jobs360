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
  variant = 'default',
  showPayTag = false,
}: {
  job: any;
  locale: Locale;
  onCompareToggle?: (job: any) => void;
  isCompared?: boolean;
  variant?: 'default' | 'featured';
  showPayTag?: boolean;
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
  const minExperience = Number(job.min_exp_months || 0);
  const maxExperience = Number(job.max_exp_months || 0);
  const formatExperience = (months: number) => {
    const years = Math.floor(months / 12);
    const remainingMonths = months % 12;
    const yearLabel = locale === 'hi' ? 'वर्ष' : years === 1 ? 'yr' : 'yrs';
    const monthLabel = locale === 'hi' ? 'महीने' : 'mos';
    return [
      ...(years ? [`${years} ${yearLabel}`] : []),
      ...(remainingMonths ? [`${remainingMonths} ${monthLabel}`] : []),
    ].join(' ');
  };
  const experienceText = minExperience === 0
    ? maxExperience === 0
      ? (locale === 'hi' ? 'फ्रेशर' : 'Fresher')
      : `${locale === 'hi' ? 'फ्रेशर' : 'Fresher'} – ${formatExperience(maxExperience)}`
    : `${formatExperience(minExperience)}${maxExperience ? ` – ${formatExperience(maxExperience)}` : '+'}`;
  const employmentTypeLabel = String(job.employment_type || 'FULL_TIME')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
  const shiftTypeLabel = String(job.shift_type || '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
  const postedAt = job.last_reconfirmed_at || job.first_published_at || job.published_at;
  const jobDescription = locale === 'hi' && job.description_hi ? job.description_hi : job.description;

  return (
    <article className={`card card-interactive marketplace-job ${variant === 'featured' ? 'marketplace-job-featured' : 'marketplace-job-listing'}`}>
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
      </div>

      {variant !== 'featured' && (
        <div className="marketplace-job-pay">
          <div>
            <div className="marketplace-job-pay-label">{hi ? 'वेतन' : 'Salary'}</div>
            <div className="marketplace-job-pay-amount">
              {formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period, locale)}
            </div>
          </div>
          <span className="marketplace-job-pay-basis">
            {job.pay_basis === 'TAKE_HOME_ESTIMATE' ? (hi ? 'अनुमानित इन-हैंड' : 'Est. take-home') : (hi ? 'तय वेतन' : 'Fixed pay')}
          </span>
        </div>
      )}

      {variant === 'featured' && (
        <>
          <div className="marketplace-job-tags" aria-label={hi ? 'नौकरी की जानकारी' : 'Job highlights'}>
            {job.role_label_en && (
              <span>{hi ? job.role_label_hi || job.role_label_en : job.role_label_en}</span>
            )}
            <span>{employmentTypeLabel}</span>
            <span>{workModeLabel}</span>
            <span>{experienceText}</span>
            {job.openings != null && <span>{openingsText}</span>}
            {shiftTypeLabel && <span>{shiftTypeLabel} {hi ? 'शिफ़्ट' : 'shift'}</span>}
            {showPayTag && (
              <span className="marketplace-job-featured-pay">
                {hi ? 'वेतन' : 'Pay'}: {formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period, locale)}
              </span>
            )}
          </div>
        </>
      )}

      <div className="marketplace-job-facts">
        {locality && (
          <span className="marketplace-job-fact">
            <MapPin aria-hidden="true" />
            <span><small>{hi ? 'लोकेशन' : 'Location'}</small><strong>{locality}</strong></span>
            {job.commute_fit?.distance_km != null && (
              <span className="marketplace-job-distance">
                (~{job.commute_fit.distance_km} km)
              </span>
            )}
          </span>
        )}
        {variant !== 'featured' && job.shift_details && (
          <span className="marketplace-job-fact">
            <Clock aria-hidden="true" />
            <span><small>{hi ? 'शिफ्ट' : 'Shift'}</small><strong>{job.shift_details}</strong></span>
          </span>
        )}
        {variant !== 'featured' && (
          <>
            <span className="marketplace-job-fact">
              <BriefcaseBusiness aria-hidden="true" />
              <span><small>{hi ? 'अनुभव' : 'Experience'}</small><strong>{experienceText}</strong></span>
            </span>
            <span className="marketplace-job-fact">
              <Users aria-hidden="true" />
              <span><small>{hi ? 'काम का प्रकार' : 'Job type'}</small><strong>{employmentTypeLabel} · {workModeLabel}</strong></span>
            </span>
          </>
        )}
      </div>

      {variant === 'featured' && jobDescription && (
        <p className="marketplace-job-description">{jobDescription}</p>
      )}

      {variant !== 'featured' && job.fit_explanation?.reasons?.length > 0 && (
        <div className="marketplace-job-match">
          <Sparkles className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[var(--primary)] tabular-nums shrink-0">
            {job.fit_explanation.score_pct}% {hi ? 'मैच' : 'match'}
          </span>
          <span className="min-w-0 break-words">{job.fit_explanation.reasons[0]}</span>
        </div>
      )}
      <div className="marketplace-job-footer">
        {variant === 'featured' ? (
          <div className="marketplace-job-featured-meta">
            {postedAt && (
              <span className="marketplace-job-featured-posted">
                {hi ? 'पोस्ट किया गया' : 'Posted'} {new Date(postedAt).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-GB', {
                  day: '2-digit',
                  month: 'short',
                  year: '2-digit',
                })}
              </span>
            )}
            {job.is_sponsored && <span className="chip-info job-status-chip">{t.sponsored}</span>}
          </div>
        ) : (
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
              <span className="marketplace-job-updated">
                {hi ? 'अपडेट:' : 'Updated'} {new Date(job.last_reconfirmed_at).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN')}
              </span>
            )}
          </div>
        )}

        <div className="marketplace-job-actions">
          {onCompareToggle && (
            <button
              type="button"
              onClick={() => onCompareToggle(job)}
              className={isCompared ? 'btn-primary text-xs px-3 min-h-[38px]' : 'btn-secondary text-xs px-3 min-h-[38px]'}
              aria-pressed={Boolean(isCompared)}
              aria-label={isCompared
                ? (hi ? 'तुलना से हटाएँ' : 'Remove from comparison')
                : (hi ? 'तुलना के लिए चुनें' : 'Add to comparison')}
            >
              <Scale className="w-3.5 h-3.5" aria-hidden="true" />
              {isCompared ? (hi ? 'चुना गया' : 'Comparing') : (hi ? 'तुलना करें' : 'Compare')}
            </button>
          )}
          <Link href={`/jobs/${job.public_slug}`} className="btn-primary marketplace-job-view">
            <span>{variant === 'featured' ? (hi ? 'आवेदन करें' : 'Apply') : t.viewDetails}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}





