'use client';

import { displayLabel } from '@/lib/display-label';
import { workspaceRole } from '@/lib/workspace-role';
import { PageMessage } from '@/components/PageMessage';
import Link from 'next/link';
import { WorkspaceLayout } from '@/components/WorkspaceLayout';
import { WorkspaceMetrics } from '@/components/WorkspaceMetrics';
import { useCallback, useEffect, useState } from 'react';
import { BarChart3, CheckCircle, Flag, ShieldCheck, XCircle } from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api';

export default function AdminPage() {
  const { me, loading, announce } = useApp();
  const [tab, setTab] = useState<'verification' | 'joining_disputes' | 'moderation' | 'audit' | 'funnel'>('verification');
  const [cases, setCases] = useState<any[]>([]);
  const [joiningCases, setJoiningCases] = useState<any[]>([]);
  const [resolveReasons, setResolveReasons] = useState<Record<string, string>>({});
  const [resolveDates, setResolveDates] = useState<Record<string, string>>({});
  const [reports, setReports] = useState<any[]>([]);
  const [audits, setAudits] = useState<any[]>([]);
  const [funnel, setFunnel] = useState<any>(null);
  const [msg, setMsg] = useState('');

  const isAdmin = workspaceRole(me) === 'admin';

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    const [vc, jc, rep, aud, fn] = await Promise.all([
      apiFetch('/admin/verification-cases').catch(() => ({ items: [] })),
      apiFetch('/admin/joining-cases').catch(() => ({ items: [] })),
      apiFetch('/admin/reports').catch(() => ({ items: [] })),
      apiFetch('/admin/audit-events?limit=40').catch(() => ({ items: [] })),
      apiFetch('/admin/funnel').catch(() => null),
    ]);
    setCases(vc.items || []);
    setJoiningCases(jc.items || []);
    setReports(rep.items || []);
    setAudits(aud.items || []);
    setFunnel(fn);
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const decideVerification = async (caseId: string, decision: 'VERIFIED' | 'NEEDS_INFO' | 'REJECTED') => {
    await apiFetch(`/admin/verification-cases/${caseId}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        verification_scope: decision === 'VERIFIED' ? 'GSTIN & Business Identity Verified' : undefined,
        reviewer_notes: `Reviewed via Admin Console (${decision})`,
      }),
    });
    setMsg(`Verification case updated to ${decision}.`);
    announce(`Verification case ${decision}`);
    await loadAll();
  };

  const decideReport = async (reportId: string, decision: 'SUSPEND_JOB' | 'REVOKE_ORG' | 'DISMISS') => {
    await apiFetch(`/admin/reports/${reportId}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision, notes: `Actioned by moderator: ${decision}` }),
    });
    setMsg(`Moderation action ${decision} applied and audited.`);
    announce(`Moderation decision ${decision} recorded`);
    await loadAll();
  };

  const resolveJoiningDispute = async (
    caseId: string,
    resolution: 'CONFIRMED_JOINED' | 'CONFIRMED_DID_NOT_START',
    fallbackDate: string,
  ) => {
    const reason = (resolveReasons[caseId] || '').trim();
    if (reason.length < 5) {
      setMsg('Audit reason (at least 5 characters) is required to resolve a joining dispute.');
      return;
    }
    await apiFetch(`/admin/joining-cases/${caseId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({
        resolution,
        actual_start_date: resolution === 'CONFIRMED_JOINED' ? resolveDates[caseId] || fallbackDate : undefined,
        reason,
        evidence_refs: [{ kind: 'ADMIN_AUDIT_REVIEW', note: reason }],
      }),
    });
    setMsg(`Joining dispute resolved as ${resolution} with audit record.`);
    announce(`Joining dispute resolved as ${resolution}`);
    await loadAll();
  };

  if (loading) return <div className="max-w-6xl mx-auto p-6">Loading admin console...</div>;
  if (!isAdmin) {
    return <PageMessage icon={<ShieldCheck size={22} />}
      title="Admin & moderation"
      description="Sign in with an administrator or moderator account to access review queues."
      action={{ href: '/login', label: 'Go to sign in' }}
    />;
  }

  return (
    <div className="market-wrap py-8 space-y-6">
      <div className="workspace-banner workspace-heading flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="workspace-title flex items-center gap-2.5">
            <ShieldCheck className="w-7 h-7 text-[var(--primary)]" aria-hidden="true" />
            Admin console
          </h1>
        </div>
        <Link
          href="/profile"
          className="btn-secondary"
        >
          Edit My Profile
        </Link>
      </div>

      <WorkspaceMetrics label="Moderation summary" metrics={[
        { label: 'Pending verifications', value: cases.filter((item) => item.status === 'UNDER_REVIEW').length, onSelect: () => setTab('verification') },
        { label: 'Joining disputes', value: joiningCases.filter((item) => item.lifecycle_state === 'DISPUTED').length, onSelect: () => setTab('joining_disputes') },
        { label: 'Open abuse reports', value: reports.filter((item) => item.status === 'OPEN').length, onSelect: () => setTab('moderation') },
      ]} />

      {msg && (
        <div role="status" className="chip-success rounded-[12px] p-3.5 text-sm font-medium">
          {msg}
        </div>
      )}

      <WorkspaceLayout label="Moderation sections" active={tab} onSelect={setTab} groups={[
        { label: 'Review queues', items: [
          { id: 'verification', label: 'Verification queue', icon: ShieldCheck },
          { id: 'joining_disputes', label: 'Joining disputes' },
          { id: 'moderation', label: 'Abuse reports', icon: Flag },
        ] },
        { label: 'Reporting', items: [
          { id: 'funnel', label: 'Weekly funnel', icon: BarChart3 },
          { id: 'audit', label: 'Audit events' },
        ] },
      ]}>
      {tab === 'verification' && (
        <section className="space-y-3" aria-labelledby="verification-queue-title">
          <h2 id="verification-queue-title" className="text-xl font-semibold">Verification queue</h2>
          {cases.length === 0 && (
            <p className="card p-5 text-sm text-[var(--text-secondary)]">No verification cases to display.</p>
          )}
          {cases.map((vc) => (
            <div key={vc.id} className="card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-lg">{displayLabel(vc.display_name)}</span>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-md ${
                      vc.status === 'VERIFIED'
                        ? 'chip-success'
                        : vc.status === 'UNDER_REVIEW'
                          ? 'chip-warning'
                          : 'chip-error'
                    }`}
                  >
                    {vc.status}
                  </span>
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Legal: {displayLabel(vc.legal_name)} · Type: {vc.type} · Org Type: {vc.org_type}
                </div>
                {vc.submitted_notes && <div className="text-sm">{vc.submitted_notes}</div>}
                <pre className="text-xs bg-[var(--surface-alt)] p-2 rounded overflow-auto">
                  {JSON.stringify(vc.evidence_json)}
                </pre>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button type="button" onClick={() => decideVerification(vc.id, 'VERIFIED')} className="btn-primary text-sm">
                  <CheckCircle className="w-4 h-4" />
                  Approve Verified
                </button>
                <button type="button" onClick={() => decideVerification(vc.id, 'NEEDS_INFO')} className="btn-secondary text-sm">
                  Needs Info
                </button>
                <button type="button" onClick={() => decideVerification(vc.id, 'REJECTED')} className="btn-secondary text-sm">
                  <XCircle className="w-4 h-4" />
                  Reject
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === 'joining_disputes' && (
        <section className="space-y-3">
          {joiningCases.length === 0 ? (
            <div className="card p-6 text-sm text-[var(--text-secondary)]">No joining cases in review yet.</div>
          ) : (
            joiningCases.map((jc) => (
              <div key={jc.id} className="card p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-lg">
                      {jc.candidate_name} · {displayLabel(jc.job_title)} ({displayLabel(jc.hiring_org_name)})
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                      Planned Start: {jc.planned_start_date} · Candidate Claim: <strong>{jc.candidate_claim_type || 'none'}</strong> ({jc.candidate_claimed_date || '—'}) · Employer Claim: <strong>{jc.employer_claim_type || 'none'}</strong> ({jc.employer_claimed_date || '—'})
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded ${jc.lifecycle_state === 'DISPUTED' ? 'chip-error' : jc.lifecycle_state === 'JOINED' ? 'chip-success' : 'chip-info'}`}>
                      {jc.lifecycle_state}
                    </span>
                    <span className="chip-warning text-xs font-bold px-2 py-0.5 rounded">
                      {jc.confirmation_level}
                    </span>
                  </div>
                </div>
                {jc.dispute_reason && (
                  <div className="chip-error p-2.5 rounded text-xs">
                    <strong>Dispute Reason:</strong> {jc.dispute_reason}
                  </div>
                )}
                {jc.resolution_reason && (
                  <div className="chip-success p-2.5 rounded text-xs">
                    <strong>Resolved:</strong> {jc.resolution_reason} (Actual Start: {jc.actual_start_date || 'N/A'})
                  </div>
                )}
                {jc.lifecycle_state === 'DISPUTED' && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-decorative)]">
                    <input
                      type="date"
                      aria-label="Verified actual start date"
                      value={resolveDates[jc.id] || jc.planned_start_date}
                      onChange={(e) => setResolveDates((p) => ({ ...p, [jc.id]: e.target.value }))}
                      className="input-field w-40 min-h-[38px] text-xs"
                    />
                    <input
                      type="text"
                      value={resolveReasons[jc.id] || ''}
                      onChange={(e) => setResolveReasons((p) => ({ ...p, [jc.id]: e.target.value }))}
                      placeholder="Mandatory audit resolution reason (min 5 chars)..."
                      className="input-field w-72 min-h-[38px] text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => resolveJoiningDispute(jc.id, 'CONFIRMED_JOINED', jc.planned_start_date)}
                      className="btn-primary text-xs min-h-[38px]"
                    >
                      <CheckCircle className="w-3.5 h-3.5" /> Resolve: Verified Joined
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveJoiningDispute(jc.id, 'CONFIRMED_DID_NOT_START', jc.planned_start_date)}
                      className="btn-secondary text-xs min-h-[38px]"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Resolve: Did Not Start
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {tab === 'moderation' && (
        <section className="space-y-3">
          {reports.length === 0 ? (
            <div className="card p-6 text-sm text-[var(--text-secondary)]">No abuse reports submitted yet.</div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="card p-5 flex flex-col md:flex-row justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="chip-error text-xs font-semibold px-2 py-0.5 rounded">{r.reason_code}</span>
                    <span className="chip-info text-xs font-semibold px-2 py-0.5 rounded">{r.status}</span>
                    <span className="text-xs text-[var(--text-secondary)]">{r.target_type}</span>
                  </div>
                  <div className="font-bold">{r.target_job_title || r.target_org_name || r.target_id}</div>
                  <p className="text-sm text-[var(--text-secondary)]">{r.details}</p>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0 items-center">
                  {r.target_type === 'JOB' && (
                    <button type="button" onClick={() => decideReport(r.id, 'SUSPEND_JOB')} className="btn-primary text-xs">
                      Suspend Job Immediately
                    </button>
                  )}
                  {r.target_type === 'ORGANIZATION' && (
                    <button type="button" onClick={() => decideReport(r.id, 'REVOKE_ORG')} className="btn-primary text-xs">
                      Revoke Org
                    </button>
                  )}
                  <button type="button" onClick={() => decideReport(r.id, 'DISMISS')} className="btn-secondary text-xs">
                    Dismiss
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {tab === 'funnel' && funnel && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['Verified Orgs', funnel.totals?.verified_orgs],
              ['Active Jobs', funnel.totals?.active_jobs],
              ['7d Applications', funnel.totals?.weekly_applications],
              ['7d Interviews', funnel.totals?.weekly_interviews],
              ['7d Confirmed Hires', funnel.totals?.weekly_hires],
              ['7d Fraud Reports', funnel.totals?.weekly_reports],
            ].map(([label, val]) => (
              <div key={String(label)} className="card p-4">
                <div className="text-xs text-[var(--text-secondary)]">{label}</div>
                <div className="text-2xl font-bold tabular-nums text-[var(--primary)] mt-1">{val ?? 0}</div>
              </div>
            ))}
          </div>
          <div className="card p-5 overflow-x-auto">
            <h2 className="font-bold mb-3">Marketplace Cohorts by City</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border-decorative)] text-left">
                  <th className="p-2">City</th>
                  <th className="p-2">Active Jobs</th>
                  <th className="p-2">Applications</th>
                  <th className="p-2">Interviews</th>
                  <th className="p-2">Hires</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-decorative)] tabular-nums">
                {(funnel.cohorts_by_city || []).map((c: any) => (
                  <tr key={c.city_name}>
                    <td className="p-2 font-semibold">{c.city_name}</td>
                    <td className="p-2">{c.active_jobs}</td>
                    <td className="p-2">{c.applications}</td>
                    <td className="p-2">{c.interviews}</td>
                    <td className="p-2">{c.hires}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'audit' && (
        <section className="card p-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[var(--border-decorative)] text-left">
                <th className="p-2">Timestamp (IST)</th>
                <th className="p-2">Action</th>
                <th className="p-2">Resource</th>
                <th className="p-2">Organization</th>
                <th className="p-2">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-decorative)]">
              {audits.map((a) => (
                <tr key={a.id}>
                  <td className="p-2 tabular-nums whitespace-nowrap">
                    {new Date(a.occurred_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </td>
                  <td className="p-2 font-semibold">{a.action}</td>
                  <td className="p-2">{a.resource_type}</td>
                  <td className="p-2">{a.org_name || '—'}</td>
                  <td className="p-2">{a.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      </WorkspaceLayout>
    </div>
  );
}










