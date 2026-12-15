'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { confirmationLevelLabel, dict, lifecycleStateLabel, Locale } from '@/lib/i18n';

interface Props {
  cases: any[];
  locale: Locale;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function CandidateJoiningSection({ cases, locale, onRefresh, onNotify }: Props) {
  const t = dict[locale];
  const [dateInputs, setDateInputs] = useState<Record<string, string>>({});
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});
  const [issueInputs, setIssueInputs] = useState<Record<string, string>>({});
  const [proposeDates, setProposeDates] = useState<Record<string, string>>({});
  const [proposeReasons, setProposeReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    setErrorMsg('');
    try {
      await fn();
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  if (cases.length === 0) {
    return (
      <div className="card p-6 text-sm text-[var(--text-secondary)]">
        {locale === 'hi'
          ? 'ऑफर स्वीकार करने के बाद आपका जॉइनिंग प्लान, चेकलिस्ट और दिन 7 / दिन 30 चेक-इन यहाँ दिखाई देंगे।'
          : 'Once you accept a valid job offer, your Joining Plan, worksite reporting instructions, pre-joining checklist, and Day 7 / Day 30 check-ins will appear here.'}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div role="alert" className="chip-error rounded-[10px] p-3 text-sm font-medium">
          {errorMsg}
        </div>
      )}

      {cases.map((jc) => {
        const confirmDate = dateInputs[jc.id] || jc.planned_start_date || '';
        const isClosed = ['JOINED', 'WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state) ||
          (jc.lifecycle_state === 'DID_NOT_START' && ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_DID_NOT_START'].includes(jc.confirmation_level));
        const isDisputed = jc.lifecycle_state === 'DISPUTED' || jc.confirmation_level === 'CONFLICTING';

        return (
          <article key={jc.id} className="card p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg">
                  {locale === 'hi' && jc.job_title_hi ? jc.job_title_hi : jc.job_title}
                </h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  {jc.hiring_org_name} · Offer v{jc.offer_version_no}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span
                  className={`text-xs font-bold px-2.5 py-1 rounded-md inline-flex items-center gap-1 ${
                    jc.lifecycle_state === 'JOINED'
                      ? 'chip-success'
                      : isDisputed
                        ? 'chip-error'
                        : jc.lifecycle_state === 'DATE_CHANGE_REQUESTED'
                          ? 'chip-warning'
                          : 'chip-info'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {lifecycleStateLabel(jc.lifecycle_state, locale)}
                </span>
                <span
                  className={`text-xs font-bold px-2.5 py-1 rounded-md inline-flex items-center gap-1 ${
                    jc.confirmation_level === 'DUAL_CONFIRMED' || jc.confirmation_level === 'DISPUTE_RESOLVED_JOINED'
                      ? 'chip-success'
                      : jc.confirmation_level === 'CONFLICTING'
                        ? 'chip-error'
                        : jc.confirmation_level === 'SINGLE_PARTY_CONFIRMED'
                          ? 'chip-warning'
                          : 'chip-highlight'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  {confirmationLevelLabel(jc.confirmation_level, locale)}
                </span>
              </div>
            </div>

            {/* Joining Plan Metadata: Date, Branch Location, Reporting Instructions */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[var(--surface-alt)] rounded-[12px] p-4 text-sm">
              <div>
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                  {locale === 'hi' ? 'निर्धारित जॉइनिंग तिथि' : 'Planned Start Date'}
                </div>
                <div className="font-bold tabular-nums mt-0.5">{jc.planned_start_date}</div>
                {jc.actual_start_date && (
                  <div className="text-xs text-[var(--success-text)] font-semibold tabular-nums mt-0.5">
                    {locale === 'hi' ? 'सत्यापित वास्तविक तिथि:' : 'Verified Actual Start:'} {jc.actual_start_date}
                  </div>
                )}
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                  {locale === 'hi' ? 'कार्यस्थल शाखा' : 'Worksite Location'}
                </div>
                <div className="font-semibold mt-0.5">
                  {jc.branch_label || 'Main Branch'} {jc.city_name ? `· ${locale === 'hi' && jc.city_name_hi ? jc.city_name_hi : jc.city_name}` : ''}
                </div>
                {jc.branch_landmark && <div className="text-xs text-[var(--text-secondary)]">{jc.branch_landmark}</div>}
                {jc.branch_address && <div className="text-xs text-[var(--text-secondary)]">{jc.branch_address}</div>}
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {locale === 'hi' ? 'रिपोर्टिंग निर्देश' : 'Reporting Instructions'}
                </div>
                <div className="text-xs mt-0.5">{jc.reporting_instructions}</div>
              </div>
            </div>

            {isDisputed && (
              <div className="chip-error rounded-[12px] p-3 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <strong>{locale === 'hi' ? 'अधिकृत समीक्षा के लिए भेजा गया:' : 'Routed to Authorized Review:'}</strong>{' '}
                  {jc.dispute_reason || 'Conflicting joining dates or claims.'}
                </div>
              </div>
            )}

            {/* Pre-joining Checklist */}
            {Array.isArray(jc.checklist) && jc.checklist.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wide text-[var(--primary)] flex items-center gap-1.5">
                  <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                  {locale === 'hi' ? 'प्री-जॉइनिंग चेकलिस्ट' : 'Pre-Joining Checklist'}
                </div>
                <div className="space-y-1.5">
                  {jc.checklist.map((item: any) => (
                    <label
                      key={item.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-[10px] border border-[var(--border-decorative)] text-sm cursor-pointer min-h-[44px]"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.status === 'COMPLETED'}
                          disabled={busyId === item.id || isClosed}
                          onChange={(e) =>
                            runAction(item.id, async () => {
                              await apiFetch(`/me/joining-cases/${jc.id}/checklist/${item.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: e.target.checked ? 'COMPLETED' : 'PENDING' }),
                              });
                              onNotify(`Checklist updated: ${item.title}`);
                            })
                          }
                          className="w-5 h-5"
                        />
                        <span className={item.status === 'COMPLETED' ? 'line-through text-[var(--text-secondary)]' : ''}>
                          {locale === 'hi' && item.title_hi ? item.title_hi : item.title}
                        </span>
                      </span>
                      <span className={`text-xs px-2 py-0.5 rounded font-semibold ${item.status === 'COMPLETED' ? 'chip-success' : 'chip-highlight'}`}>
                        {item.status} {item.required ? '· Required' : ''}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Party Actions (Independent confirmation, date change, report issue / did not start) */}
            {!isClosed && !isDisputed && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-decorative)]">
                {/* Confirm Joining */}
                <div className="p-3 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <div className="text-xs font-bold">{t.confirmJoiningBtn}</div>
                  <input
                    type="date"
                    aria-label="Actual start date"
                    value={confirmDate}
                    onChange={(e) => setDateInputs((p) => ({ ...p, [jc.id]: e.target.value }))}
                    className="input-field text-xs"
                  />
                  <input
                    type="text"
                    value={noteInputs[jc.id] || ''}
                    onChange={(e) => setNoteInputs((p) => ({ ...p, [jc.id]: e.target.value }))}
                    placeholder={locale === 'hi' ? 'साक्ष्य नोट (वैकल्पिक, जैसे जॉइनिंग बैज)' : 'Evidence note (optional, e.g. induction desk)'}
                    className="input-field text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyId === jc.id || !confirmDate}
                    onClick={() =>
                      runAction(jc.id, async () => {
                        const res = await apiFetch(`/me/joining-cases/${jc.id}/confirm`, {
                          method: 'POST',
                          body: JSON.stringify({
                            actual_start_date: confirmDate,
                            evidence_refs: noteInputs[jc.id] ? [{ kind: 'CANDIDATE_NOTE', note: noteInputs[jc.id] }] : [],
                          }),
                        });
                        onNotify(`Joining status updated: ${res.joining_case.confirmation_level}`);
                      })
                    }
                    className="btn-primary text-xs w-full"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {t.confirmJoiningBtn}
                  </button>
                </div>

                {/* Propose Date Change */}
                <div className="p-3 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <div className="text-xs font-bold">{t.proposeDateBtn}</div>
                  <input
                    type="date"
                    aria-label="Proposed start date"
                    value={proposeDates[jc.id] || ''}
                    onChange={(e) => setProposeDates((p) => ({ ...p, [jc.id]: e.target.value }))}
                    className="input-field text-xs"
                  />
                  <input
                    type="text"
                    value={proposeReasons[jc.id] || ''}
                    onChange={(e) => setProposeReasons((p) => ({ ...p, [jc.id]: e.target.value }))}
                    placeholder={locale === 'hi' ? 'कारण लिखें...' : 'Reason for date change...'}
                    className="input-field text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyId === jc.id || !proposeDates[jc.id] || !proposeReasons[jc.id]}
                    onClick={() =>
                      runAction(jc.id, async () => {
                        await apiFetch(`/me/joining-cases/${jc.id}/propose-date`, {
                          method: 'POST',
                          body: JSON.stringify({
                            proposed_start_date: proposeDates[jc.id],
                            reason: proposeReasons[jc.id],
                          }),
                        });
                        onNotify(`Date change request sent for ${proposeDates[jc.id]}.`);
                      })
                    }
                    className="btn-secondary text-xs w-full"
                  >
                    {t.proposeDateBtn}
                  </button>
                </div>

                {/* Report Issue / Did Not Start */}
                <div className="p-3 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <div className="text-xs font-bold">{t.reportIssueBtn}</div>
                  <input
                    type="text"
                    value={issueInputs[jc.id] || ''}
                    onChange={(e) => setIssueInputs((p) => ({ ...p, [jc.id]: e.target.value }))}
                    placeholder={locale === 'hi' ? 'समस्या या कारण लिखें...' : 'Describe issue or why you did not start...'}
                    className="input-field text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === jc.id || !issueInputs[jc.id]}
                      onClick={() =>
                        runAction(jc.id, async () => {
                          await apiFetch(`/me/joining-cases/${jc.id}/flag-discrepancy`, {
                            method: 'POST',
                            body: JSON.stringify({
                              reason: issueInputs[jc.id],
                              evidence_refs: [{ kind: 'CANDIDATE_DISCREPANCY', note: issueInputs[jc.id] }],
                            }),
                          });
                          onNotify('Discrepancy flagged and routed to authorized review.');
                        })
                      }
                      className="btn-secondary text-xs flex-1"
                    >
                      {locale === 'hi' ? 'विसंगति रिपोर्ट' : 'Report Issue'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === jc.id || !issueInputs[jc.id]}
                      onClick={() =>
                        runAction(jc.id, async () => {
                          await apiFetch(`/me/joining-cases/${jc.id}/report-did-not-start`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: issueInputs[jc.id] }),
                          });
                          onNotify('Did-not-start reported.');
                        })
                      }
                      className="btn-secondary text-xs flex-1"
                    >
                      {locale === 'hi' ? 'शुरू नहीं किया' : 'Did Not Start'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Day 7 & Day 30 Retention Check-ins */}
            {Array.isArray(jc.retention_checkins) && jc.retention_checkins.length > 0 && (
              <div className="pt-3 border-t border-[var(--border-decorative)] space-y-2">
                <div className="text-xs font-bold uppercase tracking-wide text-[var(--primary)]">
                  {t.retentionCheckinsTitle}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {jc.retention_checkins.map((rc: any) => (
                    <div key={rc.id} className="p-3 rounded-[10px] border border-[var(--border-decorative)] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold">
                          Day {rc.milestone_day} Check-in · <span className="tabular-nums">{rc.scheduled_for}</span>
                        </div>
                        <div className="text-[var(--text-secondary)]">
                          Status: <strong>{rc.status}</strong> ({rc.source || rc.response_state})
                        </div>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === rc.id}
                          onClick={() =>
                            runAction(rc.id, async () => {
                              await apiFetch(`/me/retention-checkins/${rc.id}/respond`, {
                                method: 'POST',
                                body: JSON.stringify({ status: 'ACTIVE', notes: 'Candidate self check-in: active' }),
                              });
                              onNotify(`Day ${rc.milestone_day} check-in recorded as ACTIVE.`);
                            })
                          }
                          className="btn-primary text-xs min-h-[36px] px-2.5"
                        >
                          {t.markActiveBtn}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rc.id}
                          onClick={() =>
                            runAction(rc.id, async () => {
                              await apiFetch(`/me/retention-checkins/${rc.id}/respond`, {
                                method: 'POST',
                                body: JSON.stringify({ status: 'LEFT', notes: 'Candidate self check-in: left role' }),
                              });
                              onNotify(`Day ${rc.milestone_day} check-in recorded as LEFT.`);
                            })
                          }
                          className="btn-secondary text-xs min-h-[36px] px-2.5"
                        >
                          {t.markLeftBtn}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
