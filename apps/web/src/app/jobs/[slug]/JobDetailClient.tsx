'use client';

import { VerifiedBadge } from '@/components/VerifiedBadge';
import { displayLabel } from '@/lib/display-label';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bookmark,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Flag,
  MapPin,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { dict, formatInrMinor } from '@/lib/i18n';
import { apiFetch, ApiError } from '@/lib/api';
import { BrandedJobView } from '@/components/BrandedJobView';

export function JobDetailClient({ initialData }: { initialData: any }) {
  const { me, locale, announce } = useApp();
  const t = dict[locale];

  const [data, setData] = useState(initialData);
  const [resumes, setResumes] = useState<any[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState<string>('');
  const [selectedSiteId, setSelectedSiteId] = useState<string>(initialData.sites?.[0]?.site_id || '');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('ADVANCE_FEE_SCAM');
  const [reportDetails, setReportDetails] = useState('');

  const job = data.job;
  const companyInitials = String(job.hiring_org_name || 'K')
    .replace(/\[DEMO\]/gi, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word: string) => word[0]?.toUpperCase() || '')
    .join('');
  const minExperience = Number(job.min_exp_months || 0);
  const maxExperience = Number(job.max_exp_months || 0);
  const formatExperience = (months: number) => {
    const years = Math.floor(months / 12);
    const remainingMonths = months % 12;
    return [
      ...(years ? [`${years} ${locale === 'hi' ? 'वर्ष' : years === 1 ? 'year' : 'years'}`] : []),
      ...(remainingMonths ? [`${remainingMonths} ${locale === 'hi' ? 'महीने' : 'months'}`] : []),
    ].join(' ');
  };
  const experienceLabel = minExperience === 0
    ? maxExperience === 0
      ? (locale === 'hi' ? 'फ्रेशर' : 'Fresher')
      : `${locale === 'hi' ? 'फ्रेशर' : 'Fresher'} – ${formatExperience(maxExperience)}`
    : `${formatExperience(minExperience)}${maxExperience ? ` – ${formatExperience(maxExperience)}` : '+'}`;

  useEffect(() => {
    if (!me) return;
    // Refresh job detail with auth so my_application & commute_fit load accurately
    apiFetch(`/jobs/${job.public_slug}`)
      .then((fresh) => setData(fresh))
      .catch(() => {});
    apiFetch('/me/candidate-profile')
      .then((prof) => {
        const list = prof.resumes || [];
        setResumes(list);
        if (list[0]) setSelectedResumeId(list[0].id);
      })
      .catch(() => {});
  }, [me, job.public_slug]);

  const handleApply = async () => {
    if (!me) {
      setFeedback({ type: 'warning', text: 'Please sign in to submit your application.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const idempotencyKey = `web-apply-${job.id}-${job.version_id}`;
      const res = await apiFetch(`/jobs/${job.id}/applications`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          job_version_id: job.version_id,
          site_id: selectedSiteId || null,
          resume_id: selectedResumeId || null,
          answers: Object.entries(answers).map(([question_id, answer]) => ({ question_id, answer })),
        }),
      });
      setData((prev: any) => ({
        ...prev,
        my_application: res,
        job: { ...prev.job, can_apply: false },
      }));
      setFeedback({
        type: 'success',
        text: 'Application submitted. Track it in your Candidate Hub.',
      });
      announce('Application submitted and confirmed by server.');
    } catch (err: any) {
      if (err instanceof ApiError && err.code === 'JOB_VERSION_CHANGED') {
        const fresh = await apiFetch(`/jobs/${job.public_slug}`);
        setData(fresh);
        setFeedback({
          type: 'warning',
          text: 'Job terms were updated while you were viewing. Latest terms loaded — please review and apply again.',
        });
      } else {
        setFeedback({ type: 'error', text: err.message || 'Could not submit application.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSave = async () => {
    if (!me) return;
    if (saved) {
      await apiFetch(`/me/saved-jobs/${job.id}`, { method: 'DELETE' });
      setSaved(false);
    } else {
      await apiFetch(`/me/saved-jobs/${job.id}`, { method: 'PUT' });
      setSaved(true);
    }
  };

  const handleReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me) return;
    await apiFetch('/reports', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'JOB',
        target_id: job.id,
        reason_code: reportReason,
        details: reportDetails,
      }),
    });
    setShowReport(false);
    setReportDetails('');
    setFeedback({ type: 'success', text: 'Thank you. Your safety report has been queued for moderation review.' });
  };

  const title = displayLabel(locale === 'hi' && job.title_hi ? job.title_hi : job.title);
  const description = locale === 'hi' && job.description_hi ? job.description_hi : job.description;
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

  const applyAndReportPanel = (
    <>
      <section id="apply" className="card application-panel p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-xl font-bold">{t.applyNow}</h2>
          <span className="chip-highlight text-xs font-semibold px-2.5 py-1 rounded-md">
            {job.apply_mode === 'RESUME_REQUIRED' ? t.resumeRequired : t.resumeOptional}
          </span>
        </div>

        {feedback && (
          <div
            role="alert"
            className={`rounded-[10px] p-3 text-sm font-medium ${
              feedback.type === 'success'
                ? 'chip-success'
                : feedback.type === 'warning'
                  ? 'chip-warning'
                  : 'chip-error'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {data.my_application ? (
          <div className="chip-success rounded-[12px] p-4 application-actions">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              <span>
                You applied on {new Date(data.my_application.submitted_at).toLocaleDateString('en-IN')} · Status:{' '}
                <strong>{data.my_application.status}</strong>
              </span>
            </div>
            <Link href="/candidate" className="btn-primary text-sm">
              Track Application Timeline
            </Link>
          </div>
        ) : !job.can_apply ? (
          <p className="text-sm text-[var(--text-secondary)]">
            Applications are currently closed for this listing.
          </p>
        ) : !me ? (
          <div className="application-actions">
            <p className="text-sm text-[var(--text-secondary)]">
              Sign in with phone or email to apply.
            </p>
            <Link href="/login" className="btn-primary">
              Sign In to Apply
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {(data.sites || []).length > 1 && (
              <div>
                <label htmlFor="apply-site" className="block text-sm font-semibold mb-1">
                  Preferred Worksite
                </label>
                <select
                  id="apply-site"
                  value={selectedSiteId}
                  onChange={(e) => setSelectedSiteId(e.target.value)}
                  className="input-field"
                >
                  {data.sites.map((s: any) => (
                    <option key={s.site_id} value={s.site_id}>
                      {s.label} ({s.locality_name})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {job.apply_mode !== 'PROFILE_ONLY' && (
              <div>
                <label htmlFor="apply-resume" className="block text-sm font-semibold mb-1">
                  Resume ({job.apply_mode === 'RESUME_REQUIRED' ? 'Required' : 'Optional — you can apply with your structured profile'})
                </label>
                <select
                  id="apply-resume"
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                  className="input-field"
                >
                  {job.apply_mode !== 'RESUME_REQUIRED' && (
                    <option value="">Apply with structured profile (no resume)</option>
                  )}
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label} ({r.source_type})
                    </option>
                  ))}
                </select>
                {job.apply_mode === 'RESUME_REQUIRED' && resumes.length === 0 && (
                  <p className="text-xs text-[var(--error-text)] mt-1">
                    Add a resume in your{' '}
                    <Link href="/candidate" className="underline font-semibold">
                      Candidate Profile
                    </Link>{' '}
                    first.
                  </p>
                )}
              </div>
            )}

            {(data.screening_questions || []).map((q: any) => (
              <div key={q.id}>
                <label htmlFor={`screening-${q.id}`} className="block text-sm font-semibold mb-1">
                  {locale === 'hi' && q.label_hi ? q.label_hi : q.label} {q.required ? '*' : ''}
                </label>
                <input
                  type="text"
                  id={`screening-${q.id}`}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  className="input-field"
                  required={q.required}
                />
              </div>
            ))}

            <button type="button" onClick={handleApply} disabled={submitting} className="btn-primary w-full sm:w-auto">
              {submitting ? 'Submitting…' : t.applyNow}
            </button>
          </div>
        )}
      </section>

      {/* Abuse Report Panel */}
      {showReport && (
        <form id="report-job" onSubmit={handleReport} className="card p-5 space-y-3 border-[var(--error-text)]">
          <h3 className="font-bold text-[var(--error-text)]">Report Abuse or Advance-Fee Violation</h3>
          <select
            autoFocus
            aria-label="Report reason"
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            className="input-field"
          >
            <option value="ADVANCE_FEE_SCAM">Asking for registration/joining fee</option>
            <option value="MISLEADING_PAY">Misleading salary or terms</option>
            <option value="IMPERSONATION">Company impersonation</option>
            <option value="DUPLICATE_SPAM">Duplicate / spam posting</option>
            <option value="OTHER">Other safety concern</option>
          </select>
          <textarea
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            aria-label="Report details"
            placeholder="Describe what happened..."
            className="input-field min-h-[80px]"
          />
          <button type="submit" className="btn-primary">
            Submit Safety Report
          </button>
        </form>
      )}
    </>
  );

  return (
    <div className="market-wrap public-job-detail py-6 sm:py-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href="/jobs" className="text-[var(--primary)] font-semibold hover:underline">
          ← {locale === 'hi' ? 'सभी नौकरियों पर वापस जाएं' : 'Back to Jobs'}
        </Link>
        <div className="flex items-center gap-2">
          {me && (
            <>
              <button type="button" onClick={handleSave} className="btn-secondary text-xs px-3">
                <Bookmark className="w-4 h-4" aria-hidden="true" />
                {saved ? t.saved : t.saveJob}
              </button>
              <button
                type="button"
                aria-expanded={showReport}
                aria-controls="report-job"
                onClick={() => setShowReport((v) => !v)}
                className="btn-secondary text-xs px-3"
              >
                <Flag className="w-4 h-4" aria-hidden="true" />
                Report
              </button>
            </>
          )}
        </div>
      </div>

      {job.is_expired || job.status !== 'PUBLISHED' ? (
        <div className="chip-error rounded-[16px] p-4 flex items-center gap-3 font-semibold">
          <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>
            {locale === 'hi'
              ? 'यह नौकरी समाप्त या बंद हो चुकी है और अब आवेदन स्वीकार नहीं कर रही है।'
              : 'This listing is expired or closed and is no longer accepting applications.'}
          </span>
        </div>
      ) : null}

      {data.company_brand ? (
        <BrandedJobView
          job={job}
          brand={data.company_brand}
          sites={data.sites || []}
          skills={data.skills || []}
          upcomingSlots={data.upcoming_interview_slots || []}
          commuteFit={data.commute_fit}
          relatedJobs={data.related_jobs || []}
          locale={locale}
          mode="live"
          hasApplied={Boolean(data.my_application)}
          applyPanel={applyAndReportPanel}
        />
      ) : (
        <>
          {/* Legacy / Unbranded Header Card */}
          <section className="card listing-header job-detail-header">
            <div className="job-detail-header-main">
              <div className="job-detail-company-mark" aria-hidden="true">{companyInitials}</div>
              <div className="job-detail-title-wrap">
                <h1 className="job-detail-title">{title}</h1>
                <p className="job-detail-company">
                  <Link href={`/companies/${job.hiring_org_slug}`} className="font-semibold text-[var(--primary)] hover:underline">
                    {displayLabel(job.hiring_org_name)}
                  </Link>
                  {job.hiring_org_status === 'VERIFIED' && (
                    <VerifiedBadge label={t.verifiedEmployer} scope={job.hiring_org_verification_scope} />
                  )}
                  {job.last_reconfirmed_at && (
                    <span className="job-detail-freshness">
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      {t.freshnessLabel}: {new Date(job.last_reconfirmed_at).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN')}
                    </span>
                  )}
                  {job.posted_by_agency && (
                    <span className="text-sm">
                      · Agency: <strong>{displayLabel(job.posting_org_name)}</strong>
                    </span>
                  )}
                </p>
              </div>
              <div className="job-detail-header-pay">
                <span>{t.fixedPay}</span>
                <strong>{formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period, locale)}</strong>
                <small>{payBasisLabel}</small>
                {job.can_apply && !data.my_application && (
                  <a href="#apply" className="btn-primary hidden lg:inline-flex">
                    {t.applyNow}
                  </a>
                )}
              </div>
            </div>

            <div className="job-detail-facts" aria-label="Job highlights">
              {data.sites?.[0] && (
                <div className="job-detail-fact">
                  <MapPin aria-hidden="true" />
                  <span><small>{locale === 'hi' ? 'लोकेशन' : 'Location'}</small><strong>{data.sites[0].locality_name}, {data.sites[0].city_name}</strong></span>
                </div>
              )}
              <div className="job-detail-fact">
                <Clock aria-hidden="true" />
                <span><small>{t.shift}</small><strong>{job.shift_details || 'Not specified'}</strong></span>
              </div>
              <div className="job-detail-fact">
                <Briefcase aria-hidden="true" />
                <span><small>{locale === 'hi' ? 'अनुभव' : 'Experience'}</small><strong>{experienceLabel}</strong></span>
              </div>
              <div className="job-detail-fact">
                <Users aria-hidden="true" />
                <span><small>{t.openings}</small><strong>{job.openings} {locale === 'hi' ? 'पद' : 'openings'}</strong></span>
              </div>
            </div>

            {job.can_apply && !data.my_application && (
              <a href="#apply" className="btn-primary job-detail-mobile-apply lg:hidden">
                {t.applyNow}
              </a>
            )}
          </section>

          <div className="public-detail-layout">
            <div className="public-detail-main">
              <section aria-labelledby="terms-heading" className="card terms-panel job-detail-section p-5 sm:p-8 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h2 id="terms-heading" className="text-xl font-bold text-[var(--text-strong)]">
                    {t.termsCardTitle}
                  </h2>
                  <span className="chip-highlight text-xs font-semibold px-2.5 py-1 rounded-md">
                    {t.employerDeclaredPay}
                  </span>
                </div>

                <div className="listing-pay">
                  <div className="text-sm text-[var(--text-secondary)]">{t.fixedPay}</div>
                  <div className="text-xl sm:text-2xl font-bold tabular-nums text-[var(--primary)] mt-0.5">
                    {formatInrMinor(job.fixed_pay_min_minor, job.fixed_pay_max_minor, job.pay_period, locale)}
                  </div>
                  <div className="text-sm text-[var(--text-secondary)]">{payBasisLabel}</div>
                </div>

                <div className="listing-terms-grid">
                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">{t.incentives}</div>
                    <div className="text-sm font-semibold mt-0.5">{job.incentive_details || 'None declared'}</div>
                  </div>

                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">{t.shift}</div>
                    <div className="text-sm font-semibold mt-0.5 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
                      {job.shift_details}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">{t.weeklyOffs}</div>
                    <div className="text-sm font-semibold mt-0.5">{job.weekly_offs}</div>
                  </div>

                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {t.workMode} & {t.openings}
                    </div>
                    <div className="text-sm font-semibold mt-0.5">
                      <span className="capitalize">
                        {job.work_mode.replaceAll('_', ' ').toLowerCase()} · {job.employment_type.replaceAll('_', ' ').toLowerCase()}
                      </span>{' '}
                      · <span className="tabular-nums">{job.openings}</span> openings
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">{t.travel}</div>
                    <div className="text-sm font-semibold mt-0.5">{job.travel_expectations}</div>
                  </div>
                </div>

                {/* Worksite Landmarks & D2 Commute Estimate */}
                <div className="border-t border-[var(--border-decorative)] pt-4 space-y-2">
                  <h3 className="font-semibold text-sm flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
                    Worksites
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {(data.sites || []).map((s: any) => (
                      <div key={s.site_id} className="text-sm px-3 py-2 rounded-[10px] border border-[var(--border-decorative)]">
                        <strong>{s.label}</strong> — {s.public_landmark} ({s.locality_name}, {s.city_name})
                      </div>
                    ))}
                  </div>
                  {data.commute_fit && (
                    <div className="chip-info rounded-[10px] p-3 text-sm mt-2">
                      <strong>{t.commuteTitle}:</strong> ~{data.commute_fit.distance_km} km (~{data.commute_fit.estimated_minutes}{' '}
                      min estimate) from {data.commute_fit.from_locality}.{' '}
                      <span className="text-xs">({data.commute_fit.estimate_label})</span>
                    </div>
                  )}
                </div>
              </section>

              {/* Description & Skills */}
              <section className="card job-detail-section p-6 space-y-4">
                <h2 className="text-xl font-bold">Role Overview</h2>
                <p className="whitespace-pre-line text-[var(--text-strong)]">{description}</p>

                {(data.skills || []).length > 0 && (
                  <div className="space-y-2">
                    <h3 className="font-semibold text-sm">Required Skills</h3>
                    <div className="flex flex-wrap gap-2">
                      {data.skills.map((s: any) => (
                        <span key={s.id} className="px-3 py-1 rounded-full text-xs font-semibold bg-[var(--surface-alt)]">
                          {locale === 'hi' ? s.label_hi : s.label_en}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {(data.upcoming_interview_slots || []).length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[var(--border-decorative)]">
                    <h3 className="font-semibold text-sm flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
                      Upcoming Interview / Walk-in Slots
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {data.upcoming_interview_slots.map((sl: any) => (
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

              {/* Related Open Roles from Same Hiring Company */}
              {(data.related_jobs || []).length > 0 && (
                <section aria-labelledby="legacy-related-roles" className="card job-detail-section p-6 space-y-3">
                  <h2 id="legacy-related-roles" className="text-lg font-bold flex items-center gap-2">
                    <Briefcase className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                    More open roles at {displayLabel(job.hiring_org_name)}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {data.related_jobs.map((rj: any) => (
                      <Link
                        key={rj.id}
                        href={`/jobs/${rj.public_slug}`}
                        className="p-3.5 rounded-[12px] border border-[var(--border-decorative)] hover:border-[var(--primary)] bg-[var(--surface-alt)] block space-y-1"
                      >
                        <div className="font-bold text-sm text-[var(--text-strong)]">
                          {displayLabel(locale === 'hi' && rj.title_hi ? rj.title_hi : rj.title)}
                        </div>
                        <div className="text-xs font-bold tabular-nums text-[var(--primary)]">
                          {formatInrMinor(rj.fixed_pay_min_minor, rj.fixed_pay_max_minor, rj.pay_period || 'MONTHLY', locale)}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {[rj.primary_locality, rj.primary_city, rj.work_mode?.replaceAll('_', ' ').toLowerCase()]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>

            <aside className="public-detail-aside" aria-label={t.applyNow}>
              {applyAndReportPanel}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}






