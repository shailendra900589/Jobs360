'use client';

import { VerifiedBadge } from '@/components/VerifiedBadge';
import { displayLabel } from '@/lib/display-label';
import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  FolderKanban,
  Gift,
  HeartHandshake,
  MapPin,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { dict, formatInrMinor, type Locale } from '@/lib/i18n';
import type { PublicBrandView } from '@/lib/brand';
import { BrandImage } from './BrandImage';
import { BrandVideoCard } from './BrandVideoCard';

interface BrandedJobViewProps {
  job: any;
  brand: PublicBrandView;
  sites?: any[];
  skills?: any[];
  upcomingSlots?: any[];
  commuteFit?: any;
  relatedJobs?: any[];
  locale?: Locale;
  mode?: 'live' | 'preview';
  previewViewport?: 'desktop' | 'mobile';
  hasApplied?: boolean;
  applyPanel?: ReactNode;
}

export function BrandedJobView({
  job,
  brand,
  sites = [],
  skills = [],
  upcomingSlots = [],
  commuteFit = null,
  relatedJobs = [],
  locale = 'en',
  mode = 'live',
  previewViewport = 'desktop',
  hasApplied = false,
  applyPanel,
}: BrandedJobViewProps) {
  const t = dict[locale];
  const isPreview = mode === 'preview';
  const isCompactPreview = isPreview && previewViewport === 'mobile';

  const title = displayLabel(locale === 'hi' && job.title_hi ? job.title_hi : job.title);
  const description = locale === 'hi' && job.description_hi ? job.description_hi : job.description;
  const brandIntro = locale === 'hi' && job.brand_intro_hi ? job.brand_intro_hi : job.brand_intro;
  const companyOverview = locale === 'hi' && brand.overview_hi ? brand.overview_hi : brand.overview;
  const secondaryOverview =
    locale === 'hi'
      ? brand.overview && brand.overview !== companyOverview
        ? brand.overview
        : ''
      : brand.overview_hi && brand.overview_hi !== companyOverview
        ? brand.overview_hi
        : '';

  const payBasisLabel =
    job.pay_basis === 'TAKE_HOME_ESTIMATE'
      ? locale === 'hi'
        ? 'अनुमानित इन-हैंड वेतन'
        : 'Estimated take-home pay'
      : job.pay_basis === 'GROSS'
        ? locale === 'hi'
          ? 'कटौती से पहले का वेतन'
          : 'Gross pay before deductions'
        : locale === 'hi'
          ? 'वेतन का आधार नहीं बताया गया'
          : 'Pay basis unspecified';

  const payFormatted = formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period || 'MONTHLY', locale);
  const workModeLabel = String(job.work_mode || 'ONSITE').replaceAll('_', ' ').toLowerCase();
  const employmentTypeLabel = String(job.employment_type || 'FULL_TIME').replaceAll('_', ' ').toLowerCase();

  const projects = (brand.projects || []).filter((p) => p?.title?.trim());
  const culture = (brand.culture_highlights || []).filter((c) => c?.title?.trim() || c?.description?.trim());
  const benefits = (brand.benefits || []).filter((b) => typeof b === 'string' && b.trim());
  const growth = (brand.growth_opportunities || []).filter((g) => typeof g === 'string' && g.trim());

  return (
    <div className={`branded-jd ${isCompactPreview ? 'branded-jd-mobile-preview' : ''}`}>
      {/* Branded Hero Banner: Responsive Cover + Logo + Verified Employer Identity */}
      <section className="card branded-hero overflow-hidden">
        <div className="branded-cover-wrap">
          <BrandImage
            src={brand.cover_image_url}
            alt={brand.cover_image_alt || `${displayLabel(job.hiring_org_name)} workplace cover`}
            variant="cover"
            orgName={displayLabel(job.hiring_org_name)}
            className="w-full h-full object-contain"
          />
        </div>

        <div className="branded-hero-body">
          <div className="branded-identity-row">
            <div className="branded-logo-frame">
              <BrandImage
                src={brand.logo_url}
                alt={brand.logo_alt || `${displayLabel(job.hiring_org_name)} logo`}
                variant="logo"
                orgName={displayLabel(job.hiring_org_name)}
                className="w-full h-full object-contain"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {job.hiring_org_status === 'VERIFIED' && (
                  <VerifiedBadge label={t.verifiedEmployer} scope={job.hiring_org_verification_scope} />
              )}
                {job.last_reconfirmed_at && (
                  <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    {t.freshnessLabel}: {new Date(job.last_reconfirmed_at).toLocaleDateString('en-IN')}
                  </span>
                )}
              </div>

              {isPreview ? (
                <h2 className="text-2xl sm:text-[32px] font-bold leading-tight text-[var(--text-strong)]">
                  {title || 'Untitled Job Draft'}
                </h2>
              ) : (
                <h1 className="text-[26px] sm:text-[34px] font-bold leading-tight text-[var(--text-strong)]">
                  {title}
                </h1>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--text-secondary)]">
                {isPreview || !job.hiring_org_slug ? (
                  <span className="font-semibold text-[var(--primary)]">{displayLabel(job.hiring_org_name)}</span>
                ) : (
                  <Link
                    href={`/companies/${job.hiring_org_slug}`}
                    className="font-semibold text-[var(--primary)] hover:underline"
                  >
                    {displayLabel(job.hiring_org_name)}
                  </Link>
                )}
                {job.posted_by_agency && (
                  <span className="text-xs px-2 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border-decorative)]">
                    Agency: <strong>{displayLabel(job.posting_org_name)}</strong>
                  </span>
                )}
              </div>
            </div>

            {!isPreview && job.can_apply && !hasApplied && (
              <div className="w-full sm:w-auto sm:self-end">
                <a href="#apply" className="btn-primary w-full sm:w-auto">
                  {t.applyNow}
                </a>
              </div>
            )}
          </div>

          {/* High-Visibility Key Job Facts Strip */}
          <div className="branded-facts-strip" aria-label="Key job facts">
            <div className="branded-fact-cell">
              <div className="text-xs text-[var(--text-secondary)]">{t.fixedPay}</div>
              <div className="text-lg font-bold tabular-nums text-[var(--primary)]">{payFormatted}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">{payBasisLabel}</div>
            </div>
            <div className="branded-fact-cell">
              <div className="text-xs text-[var(--text-secondary)]">{t.shift}</div>
              <div className="text-sm font-semibold flex items-center gap-1.5 mt-0.5">
                <Clock className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
                <span>{job.shift_details || 'Day Shift'}</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                {job.weekly_offs || '1 weekly off'}
              </div>
            </div>
            <div className="branded-fact-cell">
              <div className="text-xs text-[var(--text-secondary)]">
                {t.workMode} & {t.openings}
              </div>
              <div className="text-sm font-semibold capitalize mt-0.5">
                {workModeLabel} · {employmentTypeLabel}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 tabular-nums">
                {job.openings || 1} opening(s) · {t.employerDeclaredPay}
              </div>
            </div>
            <div className="branded-fact-cell">
              <div className="text-xs text-[var(--text-secondary)]">Worksite</div>
              <div className="text-sm font-semibold flex items-center gap-1.5 mt-0.5">
                <MapPin className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
                <span>
                  {sites.length > 0
                    ? `${sites[0].locality_name ? `${sites[0].locality_name}, ` : ''}${sites[0].city_name}`
                    : workModeLabel === 'remote'
                      ? 'Remote'
                      : 'Confirmed on listing'}
                </span>
              </div>
              {sites.length > 1 && (
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  +{sites.length - 1} more worksite(s)
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main Content + Authoritative Apply Sidebar */}
      <div className={isCompactPreview ? 'space-y-5' : 'public-detail-layout'}>
        <div className="public-detail-main">
          {/* Job-Specific Introduction (optional) */}
          {brandIntro && (
            <section className="card p-5 sm:p-6 space-y-2 border-l-4 border-l-[var(--primary)]">
              <h2 className="text-lg font-bold text-[var(--text-strong)]">
                {locale === 'hi' ? 'इस भूमिका के बारे में संदेश' : 'Why this role'}
              </h2>
              <p className="whitespace-pre-line text-sm sm:text-base text-[var(--text-strong)] leading-relaxed">
                {brandIntro}
              </p>
            </section>
          )}

          {/* Authoritative Job Description, Terms Details, Skills & Interview Slots */}
          <section aria-labelledby="branded-jd-heading" className="card p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="branded-jd-heading" className="text-xl font-bold text-[var(--text-strong)]">
                {locale === 'hi' ? 'जॉब का विवरण और शर्तें' : 'Job Description & Terms'}
              </h2>
              <span className="chip-highlight text-xs font-semibold px-2.5 py-1 rounded-md">
                {t.employerDeclaredPay}
              </span>
            </div>

            <div className="whitespace-pre-line text-[var(--text-strong)] leading-relaxed">
              {description || 'Role description will appear here.'}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--border-decorative)] text-sm">
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.incentives}</div>
                <div className="font-semibold mt-0.5">{job.incentive_details || 'None declared'}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.travel}</div>
                <div className="font-semibold mt-0.5">{job.travel_expectations || 'No field travel required'}</div>
              </div>
            </div>

            {sites.length > 0 && (
              <div className="border-t border-[var(--border-decorative)] pt-4 space-y-2">
                <h3 className="font-semibold text-sm flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
                  Worksite Locations (Public Landmarks)
                </h3>
                <div className="flex flex-wrap gap-2">
                  {sites.map((s: any, idx: number) => (
                    <div
                      key={s.site_id || s.branch_id || idx}
                      className="text-sm px-3 py-2 rounded-[10px] border border-[var(--border-decorative)]"
                    >
                      <strong>{s.label}</strong>
                      {s.public_landmark ? ` — ${s.public_landmark}` : ''}{' '}
                      {s.city_name ? `(${s.locality_name ? `${s.locality_name}, ` : ''}${s.city_name})` : ''}
                    </div>
                  ))}
                </div>
                {commuteFit && (
                  <div className="chip-info rounded-[10px] p-3 text-sm mt-2">
                    <strong>{t.commuteTitle}:</strong> ~{commuteFit.distance_km} km (~{commuteFit.estimated_minutes} min
                    estimate) from {commuteFit.from_locality}.{' '}
                    <span className="text-xs">({commuteFit.estimate_label})</span>
                  </div>
                )}
              </div>
            )}

            {skills.length > 0 && (
              <div className="space-y-2 border-t border-[var(--border-decorative)] pt-4">
                <h3 className="font-semibold text-sm">Required Skills</h3>
                <div className="flex flex-wrap gap-2">
                  {skills.map((s: any) => (
                    <span key={s.id} className="px-3 py-1 rounded-full text-xs font-semibold bg-[var(--surface-alt)]">
                      {locale === 'hi' ? s.label_hi : s.label_en}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {upcomingSlots.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-[var(--border-decorative)]">
                <h3 className="font-semibold text-sm flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
                  Upcoming Interview / Walk-in Slots
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {upcomingSlots.map((sl: any) => (
                    <div key={sl.id} className="text-xs p-3 rounded-[10px] bg-[var(--surface-alt)]">
                      <div className="font-bold">
                        {sl.mode} · {new Date(sl.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                      </div>
                      <div className="text-[var(--text-secondary)]">
                        {sl.venue_summary} ({sl.capacity - sl.booked_count} of {sl.capacity} seats left)
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* About the Company (omitted if empty) */}
          {(companyOverview || secondaryOverview) && (
            <section className="card p-5 sm:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-bold flex items-center gap-2 text-[var(--text-strong)]">
                  <Compass className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                  About {displayLabel(job.hiring_org_name)}
                </h2>
                {!isPreview && job.hiring_org_slug && (
                  <Link
                    href={`/companies/${job.hiring_org_slug}`}
                    className="text-xs font-semibold text-[var(--primary)] hover:underline"
                  >
                    View full company profile →
                  </Link>
                )}
              </div>
              {companyOverview && (
                <p className="whitespace-pre-line text-sm sm:text-base text-[var(--text-strong)] leading-relaxed">
                  {companyOverview}
                </p>
              )}
              {secondaryOverview && (
                <p className="whitespace-pre-line text-sm text-[var(--text-secondary)] leading-relaxed">
                  {secondaryOverview}
                </p>
              )}
            </section>
          )}

          {/* Relevant Projects (omitted if empty) */}
          {projects.length > 0 && (
            <section className="card p-5 sm:p-6 space-y-4">
              <h2 className="text-xl font-bold flex items-center gap-2 text-[var(--text-strong)]">
                <FolderKanban className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                {locale === 'hi' ? 'प्रमुख प्रोजेक्ट्स और काम' : 'Projects & Work Highlights'}
              </h2>
              <div className={isCompactPreview ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
                {projects.map((project) => (
                  <article
                    key={project.id || project.title}
                    className="rounded-[12px] border border-[var(--border-decorative)] overflow-hidden bg-[var(--surface-alt)] flex flex-col"
                  >
                    {project.image_url && (
                      <div className="aspect-[16/9] w-full overflow-hidden bg-[var(--surface)]">
                        <BrandImage
                          src={project.image_url}
                          alt={project.image_alt || project.title}
                          variant="project"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="p-4 space-y-1.5 flex-1">
                      <h3 className="font-bold text-base text-[var(--text-strong)]">{displayLabel(project.title)}</h3>
                      {project.description && (
                        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{project.description}</p>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Culture Highlights (omitted if empty) */}
          {culture.length > 0 && (
            <section className="card p-5 sm:p-6 space-y-4">
              <h2 className="text-xl font-bold flex items-center gap-2 text-[var(--text-strong)]">
                <HeartHandshake className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                {locale === 'hi' ? 'कार्य संस्कृति' : 'Workplace Culture'}
              </h2>
              <div className={isCompactPreview ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
                {culture.map((item) => (
                  <div
                    key={item.id || item.title}
                    className="p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] space-y-1"
                  >
                    {item.title && <h3 className="font-bold text-sm text-[var(--text-strong)]">{displayLabel(item.title)}</h3>}
                    {item.description && (
                      <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                        {item.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Benefits & Growth Opportunities (each omitted if empty) */}
          {(benefits.length > 0 || growth.length > 0) && (
            <div className={isCompactPreview ? 'grid grid-cols-1 gap-5' : 'grid grid-cols-1 md:grid-cols-2 gap-5'}>
              {benefits.length > 0 && (
                <section className="card p-5 sm:p-6 space-y-3">
                  <h2 className="text-lg font-bold flex items-center gap-2 text-[var(--text-strong)]">
                    <Gift className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                    {locale === 'hi' ? 'कर्मचारी लाभ' : 'Benefits & Support'}
                  </h2>
                  <ul className="space-y-2">
                    {benefits.map((benefit, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm text-[var(--text-strong)]">
                        <CheckCircle2 className="w-4 h-4 text-[var(--success-text)] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{benefit}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {growth.length > 0 && (
                <section className="card p-5 sm:p-6 space-y-3">
                  <h2 className="text-lg font-bold flex items-center gap-2 text-[var(--text-strong)]">
                    <TrendingUp className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                    {locale === 'hi' ? 'करियर ग्रोथ के अवसर' : 'Growth Opportunities'}
                  </h2>
                  <ul className="space-y-2">
                    {growth.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm text-[var(--text-strong)]">
                        <TrendingUp className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {/* Company Video (poster / provider link before playback, no autoplay; omitted if empty) */}
          {(brand.video || brand.video_url) && (
            <section className="card p-5 sm:p-6 space-y-3">
              <h2 className="text-xl font-bold text-[var(--text-strong)]">
                {locale === 'hi' ? 'कंपनी वीडियो' : 'Company video'}
              </h2>
              <BrandVideoCard
                video={brand.video}
                videoUrl={brand.video_url}
                videoTitle={brand.video_title}
                orgName={displayLabel(job.hiring_org_name)}
              />
            </section>
          )}
        </div>

        {/* Apply Sidebar (live authoritative Apply panel OR non-interactive Preview card) */}
        <aside className={isCompactPreview ? 'space-y-4' : 'public-detail-aside'} aria-label={t.applyNow}>
          {applyPanel ? (
            applyPanel
          ) : (
            <section className="card application-panel p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-bold">{t.applyNow}</h3>
                <span className="chip-highlight text-xs font-semibold px-2 py-0.5 rounded-md">
                  {job.apply_mode === 'RESUME_REQUIRED' ? t.resumeRequired : t.resumeOptional}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Preview only. Candidates see the declared pay and shift terms when applying.
              </p>
              <button type="button" disabled className="btn-primary w-full opacity-80 cursor-default">
                {t.applyNow}
              </button>
            </section>
          )}
        </aside>
      </div>

      {/* Related Open Roles from the Same Hiring Company (omitted if none) */}
      {!isPreview && relatedJobs.length > 0 && (
        <section aria-labelledby="related-company-roles" className="card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="related-company-roles" className="text-xl font-bold flex items-center gap-2 text-[var(--text-strong)]">
              <Briefcase className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
              More open roles at {displayLabel(job.hiring_org_name)}
            </h2>
            {job.hiring_org_slug && (
              <Link
                href={`/companies/${job.hiring_org_slug}#openings`}
                className="text-xs font-semibold text-[var(--primary)] hover:underline"
              >
                See all openings →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {relatedJobs.map((rj: any) => (
              <Link
                key={rj.id}
                href={`/jobs/${rj.public_slug}`}
                className="p-4 rounded-[12px] border border-[var(--border-decorative)] hover:border-[var(--primary)] transition-colors bg-[var(--surface-alt)] block space-y-1.5"
              >
                <div className="font-bold text-base text-[var(--text-strong)]">
                  {displayLabel(locale === 'hi' && rj.title_hi ? rj.title_hi : rj.title)}
                </div>
                <div className="text-sm font-bold tabular-nums text-[var(--primary)]">
                  {formatInrMinor(rj.fixed_pay_min_minor, rj.fixed_pay_max_minor, rj.pay_period || 'MONTHLY', locale)}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {[
                    rj.primary_locality && rj.primary_city
                      ? `${rj.primary_locality}, ${rj.primary_city}`
                      : rj.primary_city,
                    rj.work_mode ? String(rj.work_mode).replaceAll('_', ' ').toLowerCase() : null,
                    rj.shift_details,
                    rj.openings ? `${rj.openings} openings` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}







