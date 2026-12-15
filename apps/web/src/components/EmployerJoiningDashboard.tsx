'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Filter,
  History,
  Info,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { confirmationLevelLabel, dict, lifecycleStateLabel, Locale } from '@/lib/i18n';
import { displayLabel } from '@/lib/display-label';

function readableStatus(value: unknown) {
  if (!value) return '—';
  const words = String(value).replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const eventLabels: Record<string, string> = {
  CASE_CREATED: 'Offer accepted',
  PARTY_CONFIRMED_JOINING: 'Start date confirmed',
  ROUTED_TO_REVIEW: 'Sent for review',
  RETENTION_SCHEDULED: 'Follow-ups scheduled',
  DISPUTE_RESOLVED: 'Dispute resolved',
};

interface Props {
  orgId: string;
  locale: Locale;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function EmployerJoiningDashboard({ orgId, locale, onNotify }: Props) {
  const t = dict[locale];
  const hi = locale === 'hi';
  const [view, setView] = useState<'overview' | 'queue'>('overview');
  const [loading, setLoading] = useState(true);
  const dataRequest = useRef(0);
  const caseDialog = useRef<HTMLDialogElement>(null);

  // Shared filters across Hiring Outcomes Dashboard & Joining Queue
  const [branchId, setBranchId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [source, setSource] = useState('');
  const [hiringCohort, setHiringCohort] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [activeBucket, setActiveBucket] = useState<'upcoming' | 'at_risk' | 'pending_confirmation' | 'disputed' | 'completed'>('pending_confirmation');

  const [outcomes, setOutcomes] = useState<any>(null);
  const [queue, setQueue] = useState<any>(null);
  const [selectedCaseDetail, setSelectedCaseDetail] = useState<any>(null);
  const [confirmDates, setConfirmDates] = useState<Record<string, string>>({});
  const [evidenceNotes, setEvidenceNotes] = useState<Record<string, string>>({});
  const [dnsReasons, setDnsReasons] = useState<Record<string, string>>({});

  const buildQuery = useCallback(() => {
    const qs = new URLSearchParams();
    if (branchId) qs.set('branch_id', branchId);
    if (roleId) qs.set('role_id', roleId);
    if (source) qs.set('source', source);
    if (hiringCohort) qs.set('hiring_cohort', hiringCohort);
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    const s = qs.toString();
    return s ? `?${s}` : '';
  }, [branchId, roleId, source, hiringCohort, dateFrom, dateTo]);

  const loadData = useCallback(async () => {
    if (!orgId) return;
    const request = ++dataRequest.current;
    setLoading(true);
    const qs = buildQuery();
    const [outRes, qRes] = await Promise.all([
      apiFetch(`/organizations/${orgId}/analytics/hiring-outcomes${qs}`).catch(() => null),
      apiFetch(`/organizations/${orgId}/joining-cases${qs}`).catch(() => null),
    ]);
    if (request !== dataRequest.current) return;
    setOutcomes(outRes);
    setQueue(qRes);
    setLoading(false);
  }, [orgId, buildQuery]);

  useEffect(() => {
    void loadData();
    return () => { dataRequest.current += 1; };
  }, [loadData]);

  useEffect(() => {
    if (selectedCaseDetail && caseDialog.current && !caseDialog.current.open) caseDialog.current.showModal();
  }, [selectedCaseDetail]);

  const openCaseDetail = async (caseId: string) => {
    try {
      const detail = await apiFetch(`/organizations/${orgId}/joining-cases/${caseId}`);
      setSelectedCaseDetail(detail);
    } catch (err: any) {
      onNotify('error', err.message);
    }
  };

  const confirmJoining = async (jc: any) => {
    try {
      const dt = confirmDates[jc.id] || jc.planned_start_date;
      const res = await apiFetch(`/organizations/${orgId}/joining-cases/${jc.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          actual_start_date: dt,
          evidence_refs: evidenceNotes[jc.id] ? [{ kind: 'EMPLOYER_ATTENDANCE', note: evidenceNotes[jc.id] }] : [{ kind: 'EMPLOYER_HR_CONFIRMATION' }],
        }),
      });
      onNotify('success', `Joining updated. ${confirmationLevelLabel(res.joining_case.confirmation_level, locale)}.`);
      await loadData();
    } catch (err: any) {
      onNotify('error', err.message);
    }
  };

  const reportDidNotStart = async (jc: any) => {
    const reason = dnsReasons[jc.id]?.trim();
    if (!reason) {
      onNotify('error', 'Enter a reason before reporting did-not-start or flagging discrepancy.');
      return;
    }
    try {
      const res = await apiFetch(`/organizations/${orgId}/joining-cases/${jc.id}/report-did-not-start`, {
        method: 'POST',
        body: JSON.stringify({ reason, evidence_refs: [{ kind: 'EMPLOYER_REPORT', note: reason }] }),
      });
      onNotify('success', `Case updated. ${lifecycleStateLabel(res.joining_case.lifecycle_state, locale)}.`);
      await loadData();
    } catch (err: any) {
      onNotify('error', err.message);
    }
  };

  const recordRetention = async (checkinId: string, status: 'ACTIVE' | 'LEFT', day: number) => {
    try {
      const res = await apiFetch(`/organizations/${orgId}/retention-checkins/${checkinId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ status, notes: `Employer Day ${day} check-in: ${status}` }),
      });
      onNotify('success', `Day ${day} follow-up saved · ${res.status === 'ACTIVE' ? 'Still employed' : res.status === 'LEFT' ? 'Left' : readableStatus(res.status)}.`);
      await loadData();
    } catch (err: any) {
      onNotify('error', err.message);
    }
  };

  const sendDueReminders = async () => {
    try {
      const res = await apiFetch(`/organizations/${orgId}/retention-checkins/send-reminders`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onNotify(
        'success',
        `Evaluated ${res.due_evaluated} due check-in(s): ${res.reminders_sent} sent, ${res.reminders_deduped} deduped, ${res.reminders_skipped_by_preference} opted out.`,
      );
      await loadData();
    } catch (err: any) {
      onNotify('error', err.message);
    }
  };

  const m = outcomes?.metrics;
  const opts = outcomes?.filter_options || { branches: [], roles: [], sources: [], cohorts: [] };
  const bucketItems = queue?.grouped?.[activeBucket] || [];
  const activeFilters = [branchId, roleId, source, hiringCohort, dateFrom, dateTo].filter(Boolean).length;
  const historyCase = selectedCaseDetail?.joining_case;

  return (
    <div className="space-y-6">
      {/* Shared Filter Bar (Branch, Role, Source, Hiring Cohort, Date Range) */}
      <section aria-label={hi ? 'जॉइनिंग और फॉलो-अप' : 'Joining & follow-up'} className="card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-xl">{hi ? 'जॉइनिंग और फॉलो-अप' : 'Joining & follow-up'}</h2>
            <p className="text-sm text-[var(--text-secondary)]">{hi ? 'स्वीकृत ऑफ़र, सत्यापित जॉइनिंग और दिन 7 / 30 का फॉलो-अप देखें।' : 'Track accepted offers, verified starts and Day 7 / 30 follow-ups.'}</p>
          </div>
          {view === 'queue' && <button type="button" onClick={sendDueReminders} className="btn-secondary text-xs min-h-[38px]">
            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            {locale === 'hi' ? 'देय रिटेंशन रिमाइंडर भेजें' : 'Send Due Retention Reminders'}
          </button>}
        </div>

        <nav className="employer-module-nav" aria-label={hi ? 'जॉइनिंग के विकल्प' : 'Joining views'}>
          <button type="button" aria-pressed={view === 'overview'} onClick={() => setView('overview')}>{hi ? 'सारांश' : 'Overview'}</button>
          <button type="button" aria-pressed={view === 'queue'} onClick={() => setView('queue')}>{hi ? 'जॉइनिंग क्यू' : 'Joining queue'}</button>
        </nav>
        <details className="joining-disclosure">
          <summary><Filter size={16} aria-hidden="true" /> {hi ? 'फ़िल्टर' : 'Filters'}{activeFilters > 0 && ` · ${activeFilters}`}</summary>
        <div className="joining-filters">
          <select aria-label="Filter by Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} className="input-field text-xs">
            <option value="">All Branches</option>
            {opts.branches.map((b: any) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>

          <select aria-label="Filter by Role" value={roleId} onChange={(e) => setRoleId(e.target.value)} className="input-field text-xs">
            <option value="">All Roles</option>
            {opts.roles.map((r: any) => (
              <option key={r.id} value={r.id}>{locale === 'hi' && r.label_hi ? r.label_hi : r.label_en}</option>
            ))}
          </select>

          <select aria-label="Filter by Source" value={source} onChange={(e) => setSource(e.target.value)} className="input-field text-xs">
            <option value="">All Sources</option>
            {opts.sources.map((s: string) => (
              <option key={s} value={s}>{readableStatus(s)}</option>
            ))}
          </select>

          <select aria-label="Filter by Hiring Cohort" value={hiringCohort} onChange={(e) => setHiringCohort(e.target.value)} className="input-field text-xs">
            <option value="">All Hiring Cohorts</option>
            {opts.cohorts.map((c: any) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>

          <label className="employer-field">From
          <input
            type="date"
            aria-label="Date From"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="input-field text-xs"
          />
          </label>
          <label className="employer-field">To
          <input
            type="date"
            aria-label="Date To"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="input-field text-xs"
          />
          </label>
        </div>
        {activeFilters > 0 && <button type="button" className="btn-secondary text-xs mt-3" onClick={() => {
          setBranchId(''); setRoleId(''); setSource(''); setHiringCohort(''); setDateFrom(''); setDateTo('');
        }}>{hi ? 'फ़िल्टर हटाएं' : 'Clear filters'}</button>}
        </details>
      </section>

      {(view === 'overview' ? !outcomes : !queue) && (
        <div className="card p-5 text-sm" role="status">
          {loading ? 'Loading joining records…' : 'Joining records could not be loaded.'}
          {!loading && <button type="button" className="btn-secondary ml-2" onClick={() => void loadData()}>Try again</button>}
        </div>
      )}

      {/* Hiring Outcomes Report + Metric Definitions Beside the Report */}
      {view === 'overview' && m && (
        <div className="space-y-4">
          <div className="space-y-4 min-w-0">
            {/* Separate Top-Level Metrics: Offer Accepted, Verified Joined, Day 7, Day 30 Retained */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="card p-4 space-y-1">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">{t.offerAcceptedMetric}</div>
                <div className="text-3xl font-bold tabular-nums text-[var(--text-strong)]">{m.offer_accepted}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Single-party pending: <strong className="tabular-nums">{m.single_party_confirmed_pending}</strong> · Disputed: <strong className="tabular-nums">{m.disputed_cases}</strong>
                </div>
              </div>

              <div className="card p-4 space-y-1 border-[var(--primary)]">
                <div className="text-xs font-semibold text-[var(--primary)] flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {t.verifiedJoinedMetric}
                </div>
                <div className="text-3xl font-bold tabular-nums text-[var(--primary)]">{m.verified_joined}</div>
                <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                  {m.verified_join_rate_pct != null ? `${m.verified_join_rate_pct}%` : '—'} ({m.verified_joined} / {m.offer_accepted} accepted)
                </div>
                {m.legacy_manual_hires > 0 && (
                  <div className="text-[11px] chip-highlight px-1.5 py-0.5 rounded w-fit tabular-nums">
                    Legacy manual hires: {m.legacy_manual_hires} (separate)
                  </div>
                )}
              </div>

              <div className="card p-4 space-y-1">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">{t.day7RetentionMetric}</div>
                <div className="text-3xl font-bold tabular-nums text-[var(--primary)]">
                  {m.day7_retention.active_count}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                  Rate: {m.day7_retention.retained_of_verified_joined_pct != null ? `${m.day7_retention.retained_of_verified_joined_pct}%` : '—'} ({m.day7_retention.active_count} / {m.verified_joined})
                </div>
                <div className="text-[11px] chip-info px-1.5 py-0.5 rounded w-fit tabular-nums">
                  {m.day7_retention.answered_total} of {m.day7_retention.scheduled_total} follow-ups answered
                </div>
              </div>

              <div className="card p-4 space-y-1">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">{t.day30RetainedMetric}</div>
                <div className="text-3xl font-bold tabular-nums text-[var(--primary)]">
                  {m.day30_retained.active_count}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                  Rate: {m.day30_retained.retained_of_verified_joined_pct != null ? `${m.day30_retained.retained_of_verified_joined_pct}%` : '—'} ({m.day30_retained.active_count} / {m.verified_joined})
                </div>
                <div className="text-[11px] chip-info px-1.5 py-0.5 rounded w-fit tabular-nums">
                  {m.day30_retained.answered_total} of {m.day30_retained.scheduled_total} follow-ups answered
                </div>
              </div>
            </div>

            {/* Breakdown by Branch & Role */}
            <div className="card p-4 overflow-x-auto space-y-2">
              <h3 className="font-bold text-sm">
                {locale === 'hi' ? 'शाखा के अनुसार हायरिंग परिणाम' : 'Outcomes by Branch'}
              </h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-decorative)] text-left text-[var(--text-secondary)]">
                    <th className="p-2">Branch</th>
                    <th className="p-2">Offer Accepted</th>
                    <th className="p-2">Verified Joined</th>
                    <th className="p-2">Day 7 still employed</th>
                    <th className="p-2">Day 30 still employed</th>
                    <th className="p-2">Disputed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-decorative)] tabular-nums">
                  {(outcomes.breakdowns?.by_branch || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-3 text-[var(--text-secondary)]">
                        No joining records match the current filters yet.
                      </td>
                    </tr>
                  ) : (
                    outcomes.breakdowns.by_branch.map((b: any) => (
                      <tr key={b.key}>
                        <td className="p-2 font-semibold">{b.label}</td>
                        <td className="p-2">{b.offer_accepted}</td>
                        <td className="p-2 font-bold text-[var(--primary)]">{b.verified_joined}</td>
                        <td className="p-2">{b.day7_active} · {b.day7_answered} answered</td>
                        <td className="p-2">{b.day30_active} · {b.day30_answered} answered</td>
                        <td className="p-2">{b.disputed}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Metric Definitions & Denominators Panel Beside the Report */}
          <details className="joining-disclosure card p-4">
            <summary>
              <Info className="w-4 h-4" aria-hidden="true" />
              {hi ? 'आंकड़ों की गणना' : 'How these numbers are calculated'}
            </summary>
            <div className="joining-metric-notes">
              {(outcomes.metric_definitions || []).map((def: any) => (
                <div key={def.key} className="p-2.5 rounded-[10px] bg-[var(--surface-alt)] space-y-1">
                  <div className="font-bold flex justify-between gap-2">
                    <span>{locale === 'hi' ? def.label_hi : def.label_en}</span>
                    <span className="tabular-nums text-[var(--primary)]">
                      {def.numerator} / {def.denominator}
                    </span>
                  </div>
                  <p className="text-[var(--text-secondary)] leading-snug">
                    {locale === 'hi' ? def.definition_hi : def.definition_en}
                  </p>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    Denominator: <strong>{def.denominator_label}</strong>
                    {def.coverage_denominator != null && (
                      <> · Coverage: <strong className="tabular-nums">{def.coverage_numerator}/{def.coverage_denominator}</strong></>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      )}

      {/* RECRUITER JOINING QUEUE (Grouped: Upcoming, At Risk, Pending Confirmation, Disputed, Completed) */}
      {view === 'queue' && queue && <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-lg flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
            {t.joiningQueueTitle}
          </h2>
          <div className="employer-module-nav" role="group" aria-label="Queue filters">
            {(
              [
                ['upcoming', t.bucketUpcoming],
                ['at_risk', t.bucketAtRisk],
                ['pending_confirmation', t.bucketPendingConfirm],
                ['disputed', t.bucketDisputed],
                ['completed', t.bucketCompleted],
              ] as const
            ).map(([bucketId, label]) => (
              <button
                key={bucketId}
                type="button"
                aria-pressed={activeBucket === bucketId}
                onClick={() => setActiveBucket(bucketId)}
              >
                {label} ({queue?.counts?.[bucketId] ?? 0})
              </button>
            ))}
          </div>
        </div>

        {bucketItems.length === 0 ? (
          <div className="card p-6 text-sm text-[var(--text-secondary)]">
            No joining cases in this view.
          </div>
        ) : (
          <div className="space-y-3">
            {bucketItems.map((jc: any) => {
              const dtVal = confirmDates[jc.id] || jc.planned_start_date;
              const isDisputed = jc.lifecycle_state === 'DISPUTED' || jc.confirmation_level === 'CONFLICTING';
              const isClosed = jc.queue_bucket === 'completed';

              return (
                <div key={jc.id} className="card p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-base">
                        {displayLabel(jc.candidate_name)} · <span className="text-[var(--primary)]">{displayLabel(jc.job_title)}</span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {jc.branch_label || 'Worksite pending'} · Planned start: <strong>{jc.planned_start_date}</strong>
                        {jc.actual_start_date && <> · Verified Start: <strong>{jc.actual_start_date}</strong></>}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                        Owner: {displayLabel(jc.assigned_owner_name) || 'Unassigned'}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-xs font-bold px-2 py-0.5 rounded ${isDisputed ? 'chip-error' : jc.lifecycle_state === 'JOINED' ? 'chip-success' : 'chip-info'}`}>
                        {lifecycleStateLabel(jc.lifecycle_state, locale)}
                      </span>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded ${jc.confirmation_level === 'DUAL_CONFIRMED' ? 'chip-success' : jc.confirmation_level === 'CONFLICTING' ? 'chip-error' : 'chip-warning'}`}>
                        {confirmationLevelLabel(jc.confirmation_level, locale)}
                      </span>
                      <button type="button" onClick={() => openCaseDetail(jc.id)} className="btn-secondary text-xs min-h-[36px] px-2.5">
                        <History className="w-3.5 h-3.5" aria-hidden="true" />
                        View history
                      </button>
                    </div>
                  </div>

                  {isDisputed && (
                    <div className="chip-error rounded-[10px] p-2.5 text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        <strong>Disputed:</strong> {jc.dispute_reason} (Candidate: {jc.candidate_claim_type || 'none'} {jc.candidate_claimed_date || ''} | Employer: {jc.employer_claim_type || 'none'} {jc.employer_claimed_date || ''}). Awaiting authorized Admin resolution.
                      </span>
                    </div>
                  )}

                  {!isClosed && !isDisputed && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-decorative)]">
                      <input
                        type="date"
                        aria-label="Employer confirmed start date"
                        value={dtVal}
                        onChange={(e) => setConfirmDates((p) => ({ ...p, [jc.id]: e.target.value }))}
                        className="input-field w-40 min-h-[38px] text-xs"
                      />
                      <input
                        type="text"
                        value={evidenceNotes[jc.id] || ''}
                        onChange={(e) => setEvidenceNotes((p) => ({ ...p, [jc.id]: e.target.value }))}
                        placeholder="Attendance/HR evidence ref..."
                        className="input-field w-52 min-h-[38px] text-xs"
                      />
                      <button type="button" onClick={() => confirmJoining(jc)} className="btn-primary text-xs min-h-[38px]">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {t.confirmJoiningBtn}
                      </button>

                      <input
                        type="text"
                        value={dnsReasons[jc.id] || ''}
                        onChange={(e) => setDnsReasons((p) => ({ ...p, [jc.id]: e.target.value }))}
                        placeholder="Did-not-start reason..."
                        className="input-field w-48 min-h-[38px] text-xs"
                      />
                      <button type="button" onClick={() => reportDidNotStart(jc)} className="btn-secondary text-xs min-h-[38px]">
                        {t.reportDidNotStartBtn}
                      </button>
                    </div>
                  )}

                  {/* Retention Check-ins (Day 7 & Day 30) */}
                  {Array.isArray(jc.retention_checkins) && jc.retention_checkins.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-decorative)]">
                      {jc.retention_checkins.map((rc: any) => (
                        <div key={rc.id} className="p-2.5 rounded-[10px] bg-[var(--surface-alt)] flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold tabular-nums">
                            Day {rc.milestone_day} · {rc.scheduled_for}
                          </span>
                          <span className={`px-2 py-0.5 rounded font-semibold ${rc.status === 'ACTIVE' ? 'chip-success' : rc.status === 'LEFT' || rc.status === 'DISPUTED' ? 'chip-error' : 'chip-highlight'}`}>
                            {rc.status === 'ACTIVE' ? 'Still employed' : readableStatus(rc.status)}
                          </span>
                          <button type="button" onClick={() => recordRetention(rc.id, 'ACTIVE', rc.milestone_day)} className="btn-primary text-xs min-h-[32px] px-2">
                            Still employed
                          </button>
                          <button type="button" onClick={() => recordRetention(rc.id, 'LEFT', rc.milestone_day)} className="btn-secondary text-xs min-h-[32px] px-2">
                            Left
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>}

      {selectedCaseDetail && historyCase && (
        <dialog
          ref={caseDialog}
          className="card joining-history-dialog"
          aria-labelledby="joining-history-title"
          onClose={() => setSelectedCaseDetail(null)}
        >
          <header className="joining-history-header">
            <div>
              <h3 id="joining-history-title" className="text-lg font-bold">Joining history</h3>
              <p className="text-sm text-[var(--text-secondary)]">{displayLabel(historyCase.candidate_name)}</p>
            </div>
            <button type="button" className="btn-secondary" aria-label="Close joining history" onClick={() => caseDialog.current?.close()}>
              <X size={17} aria-hidden="true" />
            </button>
          </header>

          <div className="joining-history-body">
            <dl className="joining-history-summary">
              <div><dt>Status</dt><dd>{lifecycleStateLabel(historyCase.lifecycle_state, locale)}</dd></div>
              <div><dt>Confirmation</dt><dd>{confirmationLevelLabel(historyCase.confirmation_level, locale)}</dd></div>
              <div>
                <dt>Contact</dt>
                <dd>{historyCase.candidate_contact?.display_masked || (historyCase.candidate_contact?.consent_status === 'HIDDEN_UNTIL_CONSENT' ? 'Hidden until consent' : 'Unavailable')}</dd>
              </div>
              {historyCase.hire_verification_provenance && (
                <div><dt>Verified by</dt><dd>{readableStatus(historyCase.hire_verification_provenance)}</dd></div>
              )}
            </dl>

            <h4 className="font-semibold">Activity timeline</h4>
            {!(selectedCaseDetail.events ?? []).length && <p className="text-sm text-[var(--text-secondary)]">No activity recorded yet.</p>}
            <ol className="joining-timeline">
              {(selectedCaseDetail.events ?? []).map((ev: any) => (
                <li key={ev.id}>
                  <div className="joining-timeline-heading">
                    <h5>{eventLabels[ev.event_type] || readableStatus(ev.event_type)}</h5>
                    <time dateTime={ev.occurred_at}>{new Date(ev.occurred_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST</time>
                  </div>
                  <div className="joining-timeline-actor">
                    {readableStatus(ev.actor_party)}
                    {ev.actor_name && ev.actor_name.toLowerCase() !== ev.actor_party?.toLowerCase() && ` · ${displayLabel(ev.actor_name)}`}
                  </div>
                  {ev.reason && <p>{String(ev.reason).replace(/\b(CANDIDATE|EMPLOYER|SYSTEM|ADMIN)\b/g, readableStatus)}</p>}
                  {Array.isArray(ev.evidence_refs_json) && ev.evidence_refs_json.length > 0 && (
                    <details className="joining-disclosure">
                      <summary>Evidence details</summary>
                      <ul className="joining-evidence">
                        {ev.evidence_refs_json.map((item: Record<string, unknown>, index: number) => (
                          <li key={index}>
                            <strong>{readableStatus(item.kind)}</strong>
                            <dl>
                              {Object.entries(item).filter(([key, value]) => key !== 'kind' && value != null).map(([key, value]) => (
                                <div key={key}><dt>{readableStatus(key)}</dt><dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>
                              ))}
                            </dl>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </dialog>
      )}
    </div>
  );
}

