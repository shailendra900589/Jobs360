'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BellRing,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  History,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { dict, Locale } from '@/lib/i18n';

interface Props {
  orgId: string;
  locale: Locale;
  branches: any[];
  roles: any[];
  members: any[];
  campaigns: any[];
  onRefreshOrg: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function EmployerControlTower({
  orgId,
  locale,
  branches,
  roles,
  members,
  campaigns,
  onRefreshOrg,
  onNotify,
}: Props) {
  const t = dict[locale];
  const isHi = locale === 'hi';

  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [subView, setSubView] = useState<'progress' | 'setup' | 'queue'>('progress');
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [savingCampaign, setSavingCampaign] = useState(false);
  const [loading, setLoading] = useState(false);

  // Filters & capacity toggle
  const [filterBranchId, setFilterBranchId] = useState('');
  const [filterRoleId, setFilterRoleId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [includeCapacity, setIncludeCapacity] = useState(true);

  // Control Tower payload & Action Queue
  const [towerData, setTowerData] = useState<any>(null);
  const [actionQueue, setActionQueue] = useState<any[]>([]);
  const [slaSyncSummary, setSlaSyncSummary] = useState<any>(null);

  // Drill-down & revision modal
  const [drilldown, setDrilldown] = useState<any>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);
  const [revisingTarget, setRevisingTarget] = useState<any>(null);
  const [revOpenings, setRevOpenings] = useState('');
  const [revDeadline, setRevDeadline] = useState('');
  const [revOwner, setRevOwner] = useState('');
  const [revStatus, setRevStatus] = useState('ACTIVE');
  const [revReason, setRevReason] = useState('');

  // Transfer modal state inside drilldown
  const [transferAttrId, setTransferAttrId] = useState<string | null>(null);
  const [transferToTargetId, setTransferToTargetId] = useState('');
  const [transferReason, setTransferReason] = useState('');

  // Campaign Setup form
  const [campName, setCampName] = useState('');
  const [campDesc, setCampDesc] = useState('');
  const [slaReviewHrs, setSlaReviewHrs] = useState('48');
  const [slaInterviewHrs, setSlaInterviewHrs] = useState('48');
  const [slaJoiningHrs, setSlaJoiningHrs] = useState('24');
  const [slaCooldownHrs, setSlaCooldownHrs] = useState('24');
  const [capLookbackDays, setCapLookbackDays] = useState('90');
  const [capMinSample, setCapMinSample] = useState('5');

  // Add Target form (for currently selected campaign)
  const [targetBranchId, setTargetBranchId] = useState('');
  const [targetRoleId, setTargetRoleId] = useState('');
  const [targetOpenings, setTargetOpenings] = useState('5');
  const [targetDeadline, setTargetDeadline] = useState(() => {
    const d = new Date(Date.now() + 21 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [targetOwnerId, setTargetOwnerId] = useState('');
  const [targetReason, setTargetReason] = useState('');

  useEffect(() => {
    if (!selectedCampaignId && campaigns.length > 0) {
      setSelectedCampaignId(campaigns[0].id);
    }
  }, [campaigns, selectedCampaignId]);

  useEffect(() => {
    if (!targetBranchId && branches[0]) setTargetBranchId(branches[0].id);
    if (!targetRoleId && roles[0]) setTargetRoleId(roles[0].id);
    if (!targetOwnerId && members[0]) setTargetOwnerId(members[0].id);
  }, [branches, roles, members, targetBranchId, targetRoleId, targetOwnerId]);

  const loadControlTower = useCallback(async () => {
    if (!orgId || !selectedCampaignId) {
      setTowerData(null);
      setActionQueue([]);
      return;
    }
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterBranchId) qs.set('branch_id', filterBranchId);
      if (filterRoleId) qs.set('role_id', filterRoleId);
      if (filterStatus) qs.set('status', filterStatus);
      qs.set('include_capacity_estimates', String(includeCapacity));

      const qQs = new URLSearchParams();
      if (filterBranchId) qQs.set('branch_id', filterBranchId);

      const [ct, aq] = await Promise.all([
        apiFetch(`/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}?${qs.toString()}`),
        apiFetch(`/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/action-queue?${qQs.toString()}`),
      ]);
      setTowerData(ct);
      setActionQueue(aq.items || []);
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to load Control Tower');
    } finally {
      setLoading(false);
    }
  }, [orgId, selectedCampaignId, filterBranchId, filterRoleId, filterStatus, includeCapacity, onNotify]);

  useEffect(() => {
    loadControlTower();
  }, [loadControlTower]);

  const openDrilldown = async (targetId: string) => {
    if (!selectedCampaignId) return;
    setDrilldownLoading(true);
    setTransferAttrId(null);
    try {
      const data = await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/targets/${targetId}/drilldown?include_capacity_estimates=${includeCapacity}`,
      );
      setDrilldown(data);
    } catch (err: any) {
      onNotify('error', err.message || 'Could not load target drill-down');
    } finally {
      setDrilldownLoading(false);
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCampaign || !campName.trim()) return;
    setSavingCampaign(true);
    try {
      const res = await apiFetch(`/organizations/${orgId}/control-tower/campaigns`, {
        method: 'POST',
        body: JSON.stringify({
          name: campName.trim(),
          description: campDesc,
          sla_config: {
            applicant_review_hours: Number(slaReviewHrs) || 48,
            interview_schedule_hours: Number(slaInterviewHrs) || 48,
            joining_confirm_hours: Number(slaJoiningHrs) || 24,
            reminder_cooldown_hours: Number(slaCooldownHrs) || 24,
          },
          capacity_assumptions: {
            lookback_days: Number(capLookbackDays) || 90,
            min_sample_size: Number(capMinSample) || 5,
          },
        }),
      });
      setCampName('');
      setCampDesc('');
      onNotify('success', isHi ? 'बल्क हायरिंग अभियान बनाया गया।' : 'Bulk hiring campaign created.');
      await onRefreshOrg();
      if (res?.campaign?.id) {
        setSelectedCampaignId(res.campaign.id);
        setCreatingCampaign(false);
      }
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to create campaign');
    } finally {
      setSavingCampaign(false);
    }
  };

  const handleAddTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampaignId) return;
    try {
      await apiFetch(`/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/targets`, {
        method: 'POST',
        body: JSON.stringify({
          branch_id: targetBranchId,
          role_id: targetRoleId,
          approved_openings: Number(targetOpenings),
          deadline_date: targetDeadline,
          owner_membership_id: targetOwnerId || undefined,
          reason: targetReason || undefined,
        }),
      });
      setTargetReason('');
      onNotify('success', isHi ? 'अभियान लक्ष्य (v1) जोड़ा गया।' : 'Campaign target (v1) added.');
      setSubView('progress');
      await loadControlTower();
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to create target');
    }
  };

  const startReviseTarget = (row: any) => {
    setRevisingTarget(row);
    setRevOpenings(String(row.approved_target));
    setRevDeadline(row.deadline_date);
    setRevOwner(row.owner_membership_id || '');
    setRevStatus(row.status);
    setRevReason('');
  };

  const handleReviseTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisingTarget || !selectedCampaignId) return;
    try {
      await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/targets/${revisingTarget.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            approved_openings: Number(revOpenings),
            deadline_date: revDeadline,
            owner_membership_id: revOwner || undefined,
            status: revStatus,
            reason: revReason,
          }),
        },
      );
      onNotify(
        'success',
        isHi
          ? `लक्ष्य v${revisingTarget.current_version_no + 1} में संशोधित हुआ।`
          : `Target revised to v${revisingTarget.current_version_no + 1}.`,
      );
      const updatedId = revisingTarget.id;
      setRevisingTarget(null);
      await loadControlTower();
      if (drilldown?.target?.id === updatedId) {
        await openDrilldown(updatedId);
      }
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to revise target');
    }
  };

  const handleTransferAttribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferAttrId || !selectedCampaignId) return;
    try {
      await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/attributions/${transferAttrId}/transfer`,
        {
          method: 'POST',
          body: JSON.stringify({
            to_target_id: transferToTargetId,
            reason: transferReason,
          }),
        },
      );
      onNotify(
        'success',
        isHi
          ? 'जॉइनिंग श्रेय बिना दोहरी गिनती के स्थानांतरित किया गया।'
          : 'Hire credit transferred across branches without duplicate counting.',
      );
      const currentTargetId = drilldown?.target?.id;
      setTransferAttrId(null);
      setTransferReason('');
      await loadControlTower();
      if (currentTargetId) await openDrilldown(currentTargetId);
    } catch (err: any) {
      onNotify('error', err.message || 'Transfer failed');
    }
  };

  const handleSyncSla = async () => {
    if (!selectedCampaignId) return;
    try {
      const res = await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/sla/sync`,
        { method: 'POST', body: JSON.stringify({ send_reminders: true }) },
      );
      setSlaSyncSummary(res);
      onNotify(
        'success',
        isHi
          ? `SLA सिंक पूर्ण: ${res.reminders_sent} रिमाइंडर भेजे गए, ${res.cancelled_tasks} हल किए गए कार्य रद्द हुए।`
          : `SLA sync done: ${res.reminders_sent} reminders sent, ${res.reminders_deduplicated} deduped, ${res.cancelled_tasks} resolved tasks auto-cancelled.`,
      );
      await loadControlTower();
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to sync SLA queue');
    }
  };

  const handleResolveTask = async (taskId: string) => {
    if (!selectedCampaignId) return;
    try {
      await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/action-queue/${taskId}/resolve`,
        { method: 'POST', body: JSON.stringify({ status: 'RESOLVED', reason: 'Completed via Control Tower' }) },
      );
      onNotify('success', isHi ? 'कार्य पूर्ण चिह्नित किया गया।' : 'Action queue task resolved.');
      await loadControlTower();
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to resolve task');
    }
  };

  const handleExport = async (format: 'CSV' | 'JSON') => {
    if (!selectedCampaignId) return;
    try {
      const qs = new URLSearchParams({ format });
      if (filterBranchId) qs.set('branch_id', filterBranchId);
      if (filterRoleId) qs.set('role_id', filterRoleId);
      if (filterStatus) qs.set('status', filterStatus);
      const res = await apiFetch(
        `/organizations/${orgId}/control-tower/campaigns/${selectedCampaignId}/export?${qs.toString()}`,
      );
      const blob =
        format === 'CSV'
          ? new Blob([res.csv], { type: 'text/csv;charset=utf-8' })
          : new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = format === 'CSV' ? res.filename : `control-tower-${selectedCampaignId.slice(0, 8)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('success', `Exported ${res.record_count} scoped target rows (${format}).`);
    } catch (err: any) {
      onNotify('error', err.message || 'Export failed');
    }
  };

  const deadlineChipClass = (status: string) => {
    if (status === 'MET') return 'chip-success';
    if (status === 'OVERDUE') return 'chip-error';
    if (status === 'AT_RISK') return 'chip-warning';
    return 'chip-info';
  };

  const summary = towerData?.summary;
  const targets: any[] = towerData?.targets || [];
  const openTasks = actionQueue.filter((q) => q.status === 'OPEN');
  const selectedCampaign = campaigns.find((campaign) => campaign.id === selectedCampaignId);

  return (
    <div className="space-y-6">
      {/* Header & Campaign Picker */}
      <div className="card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Layers className="w-5 h-5 text-[var(--primary)]" />
            {t.controlTowerTitle}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            {isHi
              ? 'कार्यस्थल और भूमिका के अनुसार भर्ती लक्ष्य, जॉइनिंग और लंबित काम ट्रैक करें।'
              : 'Track hiring targets, verified starts and pending actions by worksite and role.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {campaigns.length > 0 && <select
            aria-label="Select Campaign"
            value={selectedCampaignId}
            onChange={(e) => {
              setSelectedCampaignId(e.target.value);
              setCreatingCampaign(false);
              setDrilldown(null);
            }}
            className="input-field w-auto max-w-full"
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>}
          <button type="button" className="btn-primary" onClick={() => {
            setCreatingCampaign(true);
            setSubView('setup');
          }}>
            <Plus size={16} aria-hidden="true" /> {isHi ? 'नया अभियान' : 'New campaign'}
          </button>

          {selectedCampaignId && <button
            type="button"
            onClick={() => loadControlTower()}
            className="btn-secondary text-xs min-h-[44px]"
            aria-label="Refresh campaign"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>}

          {selectedCampaignId && (
            <>
              <button type="button" onClick={() => handleExport('CSV')} className="btn-secondary text-xs min-h-[44px]">
                <Download className="w-4 h-4" /> CSV
              </button>
              <button type="button" onClick={() => handleExport('JSON')} className="btn-secondary text-xs min-h-[44px]">
                <Download className="w-4 h-4" /> JSON
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub-view Switcher */}
      <div className="employer-module-nav" role="group" aria-label={isHi ? 'अभियान के विकल्प' : 'Campaign views'}>
        <button
          type="button"
          aria-pressed={subView === 'progress'}
          onClick={() => setSubView('progress')}
        >
          <ClipboardList className="w-4 h-4" /> {t.progressTableTitle} ({targets.length})
        </button>
        <button
          type="button"
          aria-pressed={subView === 'queue'}
          onClick={() => setSubView('queue')}
        >
          <BellRing className="w-4 h-4" /> {t.actionQueueTitle} ({openTasks.length})
        </button>
        <button
          type="button"
          aria-pressed={subView === 'setup'}
          onClick={() => {
            setCreatingCampaign(false);
            setSubView('setup');
          }}
        >
          <Plus className="w-4 h-4" /> {t.campaignSetupTitle}
        </button>
      </div>

      {/* Grand Totals & Reconciliation Strip */}
      {summary && subView !== 'setup' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="card p-4">
              <div className="text-xs text-[var(--text-secondary)]">{t.approvedTargetCol}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{summary.approved_target}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">{summary.active_targets} active targets</div>
            </div>
            <div className="card p-4 border-l-4 border-l-[var(--success)]">
              <div className="text-xs text-[var(--text-secondary)]">{t.verifiedJoinsCol}</div>
              <div className="text-2xl font-bold tabular-nums text-[var(--success)] mt-1">{summary.verified_joins}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {isHi ? 'केवल सत्यापित जॉइनिंग' : 'Dual / Admin verified only'}
              </div>
            </div>
            <div className="card p-4 border-l-4 border-l-[var(--warning)]">
              <div className="text-xs text-[var(--text-secondary)]">{t.pendingJoinsCol}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{summary.pending_joining_confirmations}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {summary.single_party_confirmed_joins} single-party · {summary.disputed_joins} disputed
              </div>
            </div>
            <div className="card p-4">
              <div className="text-xs text-[var(--text-secondary)]">{t.remainingHiresCol}</div>
              <div className="text-2xl font-bold tabular-nums text-[var(--primary)] mt-1">{summary.remaining_hires}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {summary.overfill_hires > 0 ? `+${summary.overfill_hires} overfill` : `${summary.targets_met} met`}
              </div>
            </div>
            <div className="card p-4">
              <div className="text-xs text-[var(--text-secondary)]">{t.interviewSlotsCol}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                {summary.upcoming_booked_slots} / {summary.upcoming_open_slots}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Cap {summary.upcoming_total_slot_capacity} ({summary.upcoming_slot_count} slots)
              </div>
            </div>
            <div className="card p-4">
              <div className="text-xs text-[var(--text-secondary)]">{isHi ? 'समय-सीमा जोखिम' : 'Deadline Health'}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                <span className={summary.targets_overdue > 0 ? 'text-[var(--error)]' : ''}>
                  {summary.targets_overdue}
                </span>
                <span className="text-sm font-normal text-[var(--text-secondary)]"> / {summary.targets_at_risk} risk</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">{summary.open_sla_tasks} open SLA tasks</div>
            </div>
          </div>

          {towerData?.reconciliation && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-[10px] bg-[var(--surface-alt)] border border-[var(--border)]">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--success)]" />
                <strong>{isHi ? 'मिलान सत्यापित:' : 'Reconciliation Verified:'}</strong>{' '}
                {towerData.reconciliation.distinct_verified_joining_cases} distinct verified joining cases,{' '}
                {towerData.reconciliation.distinct_pending_joining_cases} pending (zero double-counting).
              </span>
              {towerData.scope?.branch_restricted && (
                <span className="chip-info px-2 py-0.5 rounded-full">
                  {isHi ? 'सीमित ब्रांच एक्सेस सक्रिय' : 'Branch-Scoped View Active'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 1: BRANCH × ROLE PROGRESS TABLE */}
      {subView !== 'setup' && !selectedCampaignId && (
        <div className="card p-6 space-y-2">
          <h3 className="font-semibold">{isHi ? 'कोई भर्ती अभियान नहीं' : 'No hiring campaigns yet'}</h3>
          <p className="text-sm text-[var(--text-secondary)]">{isHi ? 'लक्ष्य तय करने और प्रगति देखने के लिए अभियान बनाएं।' : 'Create a campaign to set hiring targets and track progress.'}</p>
        </div>
      )}
      {subView === 'progress' && selectedCampaignId && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="card p-4 flex flex-wrap items-center gap-3">
            <SlidersHorizontal className="w-4 h-4 text-[var(--text-secondary)]" />
            <select
              aria-label="Filter by Branch"
              value={filterBranchId}
              onChange={(e) => setFilterBranchId(e.target.value)}
              className="input-field w-auto text-xs"
            >
              <option value="">{isHi ? 'सभी ब्रांच' : 'All Branches'}</option>
              {(towerData?.filter_options?.branches || branches).map((b: any) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Role"
              value={filterRoleId}
              onChange={(e) => setFilterRoleId(e.target.value)}
              className="input-field w-auto text-xs"
            >
              <option value="">{isHi ? 'सभी रोल' : 'All Roles'}</option>
              {(towerData?.filter_options?.roles || roles).map((r: any) => (
                <option key={r.id} value={r.id}>
                  {isHi && (r.title_hi || r.label_hi) ? (r.title_hi || r.label_hi) : (r.title_en || r.label_en)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="input-field w-auto text-xs"
            >
              <option value="">{isHi ? 'सभी स्थिति' : 'All Statuses'}</option>
              {['ACTIVE', 'DRAFT', 'PAUSED', 'FILLED', 'CANCELLED'].map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2 text-xs ml-auto cursor-pointer">
              <input
                type="checkbox"
                checked={includeCapacity}
                onChange={(e) => setIncludeCapacity(e.target.checked)}
              />
              <span>{isHi ? 'इंटरव्यू क्षमता अनुमान दिखाएं' : 'Show Interview-Capacity Estimates'}</span>
            </label>
          </div>

          {/* Progress Table */}
          {targets.length === 0 ? (
            <div className="card p-8 text-center space-y-2">
              <p className="text-sm text-[var(--text-secondary)]">
                {selectedCampaignId
                  ? isHi
                    ? 'इस अभियान के लिए अभी कोई ब्रांच × रोल लक्ष्य नहीं है।'
                    : 'No branch × role targets found for this campaign and filter scope.'
                  : isHi
                    ? 'शुरू करने के लिए अभियान सेटअप टैब में नया अभियान बनाएं।'
                    : 'Create a bulk hiring campaign in Campaign Setup to begin tracking targets.'}
              </p>
              <button type="button" onClick={() => setSubView('setup')} className="btn-primary text-xs">
                <Plus className="w-4 h-4" /> {t.campaignSetupTitle}
              </button>
            </div>
          ) : (
            <div className="card overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[var(--surface-alt)] border-b border-[var(--border)]">
                    <th className="p-3 font-semibold">{isHi ? 'ब्रांच / रोल' : 'Branch & Role'}</th>
                    <th className="p-3 font-semibold text-right">{t.approvedTargetCol}</th>
                    <th className="p-3 font-semibold text-right">{t.verifiedJoinsCol}</th>
                    <th className="p-3 font-semibold text-right">{t.pendingJoinsCol}</th>
                    <th className="p-3 font-semibold text-right">{t.remainingHiresCol}</th>
                    <th className="p-3 font-semibold text-right">{t.interviewSlotsCol}</th>
                    {includeCapacity && <th className="p-3 font-semibold">{t.capacityEstimateCol}</th>}
                    <th className="p-3 font-semibold">{t.deadlineCol}</th>
                    <th className="p-3 font-semibold">{t.ownerCol}</th>
                    <th className="p-3 font-semibold text-right">{isHi ? 'कार्रवाई' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {targets.map((row) => (
                    <tr key={row.id} className="hover:bg-[var(--surface-alt)]/60">
                      <td className="p-3">
                        <div className="font-bold text-[var(--text-primary)]">{row.branch_label}</div>
                        <div className="text-[var(--text-secondary)]">
                          {isHi && row.role_title_hi ? row.role_title_hi : row.role_title_en} ·{' '}
                          <span className="font-mono">v{row.current_version_no}</span> · {row.status}
                        </div>
                      </td>
                      <td className="p-3 text-right font-bold tabular-nums">{row.approved_target}</td>
                      <td className="p-3 text-right font-bold tabular-nums text-[var(--success)]">
                        {row.verified_joins}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        <span className="font-semibold">{row.pending_joining_confirmations}</span>
                        {row.disputed_joins > 0 && (
                          <div className="text-[10px] text-[var(--error)] font-semibold">
                            {row.disputed_joins} disputed
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-right font-bold tabular-nums text-[var(--primary)]">
                        {row.remaining_hires}
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        <div>
                          <strong>{row.upcoming_slots.booked_slots}</strong> / {row.upcoming_slots.open_slots}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          Cap {row.upcoming_slots.total_capacity}
                        </div>
                      </td>
                      {includeCapacity && (
                        <td className="p-3 max-w-[230px]">
                          {row.capacity_estimate?.status === 'AVAILABLE' ? (
                            <div className="space-y-0.5">
                              <div className="font-semibold tabular-nums">
                                Need ~{row.capacity_estimate.estimated_slots_needed} slots
                                {row.capacity_estimate.slot_capacity_gap > 0 && (
                                  <span className="text-[var(--error)] ml-1">
                                    (gap {row.capacity_estimate.slot_capacity_gap})
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                                Show {Math.round(row.capacity_estimate.assumptions.attendance_rate * 100)}% · Conv{' '}
                                {Math.round(row.capacity_estimate.assumptions.interview_to_join_rate * 100)}% (n=
                                {row.capacity_estimate.sample_size.completed_interviews},{' '}
                                {row.capacity_estimate.date_window.lookback_days}d)
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="chip-warning px-2 py-0.5 rounded-full text-[10px] inline-block">
                                {t.estimateUnavailable}
                              </span>
                              <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                                Actual cap: {row.upcoming_slots.total_capacity} (n=
                                {row.capacity_estimate?.sample_size?.completed_interviews ?? 0}/
                                {row.capacity_estimate?.sample_size?.min_sample_size_required ?? 5})
                              </div>
                            </div>
                          )}
                        </td>
                      )}
                      <td className="p-3">
                        <div className="tabular-nums font-medium">{row.deadline_date}</div>
                        <span className={`${deadlineChipClass(row.deadline_status)} px-2 py-0.5 rounded-full text-[10px] inline-block mt-0.5`}>
                          {row.deadline_status} ({row.days_to_deadline >= 0 ? `${row.days_to_deadline}d` : `${Math.abs(row.days_to_deadline)}d late`})
                        </span>
                      </td>
                      <td className="p-3">{row.owner_name}</td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDrilldown(row.id)}
                            className="btn-secondary text-xs px-2.5 py-1.5 min-h-[36px]"
                          >
                            <Eye className="w-3.5 h-3.5" /> {isHi ? 'विवरण' : 'Drill-down'}
                          </button>
                          <button
                            type="button"
                            onClick={() => startReviseTarget(row)}
                            className="btn-secondary text-xs px-2.5 py-1.5 min-h-[36px]"
                          >
                            <History className="w-3.5 h-3.5" /> {isHi ? 'संशोधन' : 'Revise'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TARGET DRILL-DOWN PANEL */}
          {drilldownLoading && (
            <div className="card p-5 text-sm text-[var(--text-secondary)]">Loading drill-down details...</div>
          )}
          {drilldown && !drilldownLoading && (
            <div className="card p-6 space-y-5 border-2 border-[var(--primary)]">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-[var(--primary)] uppercase tracking-wide">
                    {isHi ? 'लक्ष्य ड्रिल-डाउन और मिलान' : 'Target Drill-Down & Underlying Records'}
                  </div>
                  <h3 className="text-lg font-bold mt-0.5">
                    {drilldown.target.branch_label} — {drilldown.target.role_title_en} (v{drilldown.target.current_version_no})
                  </h3>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap gap-3 tabular-nums">
                    <span>Approved: <strong>{drilldown.target.approved_target}</strong></span>
                    <span>Verified Joins: <strong className="text-[var(--success)]">{drilldown.target.verified_joins}</strong></span>
                    <span>Pending Confirmations: <strong>{drilldown.target.pending_joining_confirmations}</strong></span>
                    <span>Remaining: <strong>{drilldown.target.remaining_hires}</strong></span>
                    <span>Owner: <strong>{drilldown.target.owner_name}</strong></span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrilldown(null)}
                  className="btn-secondary p-2 min-h-[40px]"
                  aria-label="Close drill-down"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Capacity Assumptions Box */}
              {drilldown.target.capacity_estimate && (
                <div className="p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border)] text-xs space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-[var(--primary)]" />
                    {isHi ? 'इंटरव्यू क्षमता अनुमान और धारणाएं' : 'Interview-Capacity Estimate & Assumptions'}
                  </div>
                  {drilldown.target.capacity_estimate.status === 'AVAILABLE' ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 tabular-nums">
                      <div>
                        Est. Completed Interviews Needed:{' '}
                        <strong>{drilldown.target.capacity_estimate.estimated_completed_interviews_needed}</strong>
                      </div>
                      <div>
                        Est. Booked Slots Needed:{' '}
                        <strong>{drilldown.target.capacity_estimate.estimated_slots_needed}</strong> (Gap:{' '}
                        <strong>{drilldown.target.capacity_estimate.slot_capacity_gap}</strong>)
                      </div>
                      <div>
                        Rates ({drilldown.target.capacity_estimate.assumptions.source}): Attendance{' '}
                        <strong>{Math.round(drilldown.target.capacity_estimate.assumptions.attendance_rate * 100)}%</strong>,
                        Interview→Join{' '}
                        <strong>{Math.round(drilldown.target.capacity_estimate.assumptions.interview_to_join_rate * 100)}%</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[var(--text-secondary)]">
                      {isHi ? drilldown.target.capacity_estimate.reason_hi : drilldown.target.capacity_estimate.reason_en}
                    </div>
                  )}
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    Window: {drilldown.target.capacity_estimate.date_window.from} →{' '}
                    {drilldown.target.capacity_estimate.date_window.to} ({drilldown.target.capacity_estimate.date_window.lookback_days}d) ·
                    Sample: {drilldown.target.capacity_estimate.sample_size.completed_interviews} completed /{' '}
                    {drilldown.target.capacity_estimate.sample_size.completed_or_noshow_bookings} show-denom (min required{' '}
                    {drilldown.target.capacity_estimate.sample_size.min_sample_size_required}) · Actual upcoming capacity:{' '}
                    {drilldown.target.upcoming_slots.total_capacity} ({drilldown.target.upcoming_slots.booked_slots} booked,{' '}
                    {drilldown.target.upcoming_slots.open_slots} open).
                  </div>
                </div>
              )}

              {/* Verified Joins vs Pending Confirmations */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <h4 className="font-bold text-sm text-[var(--success)]">
                    {t.verifiedJoinsCol} ({drilldown.verified_joins.length})
                  </h4>
                  {drilldown.verified_joins.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">No verified joins attributed yet.</p>
                  ) : (
                    drilldown.verified_joins.map((vj: any) => (
                      <div key={vj.attribution_id} className="p-2.5 rounded bg-[var(--surface)] border border-[var(--border)] text-xs flex items-center justify-between gap-2">
                        <div>
                          <strong>{vj.candidate_name}</strong> · {vj.job_title}
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {vj.confirmation_level} · Started {vj.actual_start_date || vj.planned_start_date}
                          </div>
                        </div>
                        {drilldown.transfer_destinations?.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTransferAttrId(vj.attribution_id);
                              setTransferToTargetId(drilldown.transfer_destinations[0].id);
                            }}
                            className="btn-secondary text-[11px] px-2 py-1"
                          >
                            <ArrowRightLeft className="w-3 h-3" /> Transfer
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <h4 className="font-bold text-sm">
                    {t.pendingJoinsCol} ({drilldown.pending_joining_confirmations.length})
                  </h4>
                  {drilldown.pending_joining_confirmations.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">No pending joining confirmations.</p>
                  ) : (
                    drilldown.pending_joining_confirmations.map((pj: any) => (
                      <div key={pj.attribution_id} className="p-2.5 rounded bg-[var(--surface)] border border-[var(--border)] text-xs flex items-center justify-between gap-2">
                        <div>
                          <strong>{pj.candidate_name}</strong> · {pj.job_title}
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {pj.lifecycle_state} / {pj.confirmation_level} · Planned {pj.planned_start_date}
                          </div>
                        </div>
                        {drilldown.transfer_destinations?.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTransferAttrId(pj.attribution_id);
                              setTransferToTargetId(drilldown.transfer_destinations[0].id);
                            }}
                            className="btn-secondary text-[11px] px-2 py-1"
                          >
                            <ArrowRightLeft className="w-3 h-3" /> Transfer
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Cross-Branch Transfer Form */}
              {transferAttrId && (
                <form
                  onSubmit={handleTransferAttribution}
                  className="p-4 rounded-[12px] border border-[var(--primary)] bg-[var(--surface)] space-y-3"
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-[var(--primary)]" />
                    Cross-Branch Attribution Transfer (Zero Double-Counting)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <select
                      required
                      value={transferToTargetId}
                      onChange={(e) => setTransferToTargetId(e.target.value)}
                      className="input-field text-xs"
                    >
                      {drilldown.transfer_destinations.map((dest: any) => (
                        <option key={dest.id} value={dest.id}>
                          {dest.branch_label} · {dest.role_title} (target {dest.approved_openings})
                        </option>
                      ))}
                    </select>
                    <input
                      required
                      minLength={3}
                      value={transferReason}
                      onChange={(e) => setTransferReason(e.target.value)}
                      placeholder="Transfer reason (e.g. Candidate reallocated to Branch B)"
                      className="input-field text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" className="btn-primary text-xs">
                      Confirm Transfer
                    </button>
                    <button type="button" onClick={() => setTransferAttrId(null)} className="btn-secondary text-xs">
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Upcoming Slots & Revision Audit Trail */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <h4 className="font-bold text-sm">Upcoming Interview Slots ({drilldown.upcoming_slots.length})</h4>
                  {drilldown.upcoming_slots.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">No upcoming open interview slots.</p>
                  ) : (
                    drilldown.upcoming_slots.map((sl: any) => (
                      <div key={sl.id} className="p-2 rounded bg-[var(--surface)] text-xs flex justify-between tabular-nums">
                        <span>
                          <strong>{sl.job_title}</strong> ({sl.mode}) · {new Date(sl.start_at).toLocaleString()}
                        </span>
                        <span>
                          Booked {sl.booked_slots} / Open {sl.open_slots} (Cap {sl.capacity})
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  <h4 className="font-bold text-sm flex items-center gap-1.5">
                    <History className="w-4 h-4" /> Target Revision Audit Trail ({drilldown.revisions.length})
                  </h4>
                  {drilldown.revisions.map((rev: any) => (
                    <div key={rev.id} className="p-2 rounded bg-[var(--surface)] text-xs space-y-0.5">
                      <div className="flex justify-between font-semibold">
                        <span>
                          v{rev.version_no}: {rev.previous_approved_openings ?? '—'} → {rev.new_approved_openings} openings ({rev.new_status})
                        </span>
                        <span className="text-[var(--text-secondary)] tabular-nums">{rev.new_deadline_date}</span>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {rev.reason} · by {rev.actor_name}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: RECRUITER SLA ACTION QUEUE */}
      {subView === 'queue' && selectedCampaignId && (
        <div className="space-y-4">
          <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-base">{t.actionQueueTitle}</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {isHi
                  ? 'SLA आधारित अनुस्मारक स्वचालित रूप से डुप्लिकेट-मुक्त हैं और कार्य पूर्ण होने पर रद्द हो जाते हैं।'
                  : 'Configurable SLA reminders are deduplicated per cooldown window and auto-cancelled once resolved.'}
              </p>
            </div>
            <button type="button" onClick={handleSyncSla} className="btn-primary text-xs min-h-[44px]">
              <BellRing className="w-4 h-4" /> {isHi ? 'SLA जांचें और रिमाइंडर भेजें' : 'Evaluate SLA & Send Reminders'}
            </button>
          </div>

          {slaSyncSummary && (
            <div className="chip-info rounded-[12px] p-3 text-xs tabular-nums">
              Created: <strong>{slaSyncSummary.created_tasks}</strong> · Auto-cancelled resolved:{' '}
              <strong>{slaSyncSummary.cancelled_tasks}</strong> · Reminders sent:{' '}
              <strong>{slaSyncSummary.reminders_sent}</strong> · Deduped:{' '}
              <strong>{slaSyncSummary.reminders_deduplicated}</strong> · Skipped by user pref:{' '}
              <strong>{slaSyncSummary.reminders_skipped_by_preference}</strong>
            </div>
          )}

          {actionQueue.length === 0 ? (
            <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
              {isHi ? 'कोई लंबित SLA कार्य नहीं है।' : 'No SLA action queue items for your scope.'}
            </div>
          ) : (
            <div className="space-y-2">
              {actionQueue.map((task) => (
                <div
                  key={task.id}
                  className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          task.priority === 'HIGH'
                            ? 'chip-error px-2 py-0.5 rounded-full font-semibold'
                            : 'chip-warning px-2 py-0.5 rounded-full font-semibold'
                        }
                      >
                        {task.priority}
                      </span>
                      <span className="chip-info px-2 py-0.5 rounded-full">{task.status}</span>
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">{task.task_type}</span>
                    </div>
                    <div className="font-bold text-sm">{isHi && task.title_hi ? task.title_hi : task.title}</div>
                    <div className="text-[var(--text-secondary)]">
                      Branch: <strong>{task.branch_label || 'Org-wide'}</strong> · Assignee:{' '}
                      <strong>{task.assigned_recruiter_name}</strong> · Due:{' '}
                      <span className="tabular-nums">{new Date(task.due_at).toLocaleString()}</span> · Reminders sent:{' '}
                      <strong className="tabular-nums">{task.reminder_count}</strong>
                    </div>
                  </div>
                  {task.status === 'OPEN' && (
                    <button
                      type="button"
                      onClick={() => handleResolveTask(task.id)}
                      className="btn-secondary text-xs min-h-[40px] shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4" /> {isHi ? 'पूर्ण चिह्नित करें' : 'Mark Resolved'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: CAMPAIGN SETUP & TARGET CREATION */}
      {subView === 'setup' && (
        <div className="employer-form-panel">
          {(!selectedCampaignId || creatingCampaign) ? (
          <form onSubmit={handleCreateCampaign} className="card p-5 space-y-4">
            <h3 className="font-bold text-lg">{isHi ? 'भर्ती अभियान बनाएं' : 'Create a hiring campaign'}</h3>
            <label className="employer-field">Campaign name
            <input
              required
              value={campName}
              onChange={(e) => setCampName(e.target.value)}
              placeholder="e.g. Bengaluru warehouse hiring"
              className="input-field text-sm"
            />
            </label>
            <label className="employer-field">Hiring objective · optional
            <textarea
              rows={2}
              value={campDesc}
              onChange={(e) => setCampDesc(e.target.value)}
              className="input-field text-sm"
            />
            </label>
            <details className="campaign-advanced">
              <summary>Advanced settings</summary>
              <div className="employer-form-grid">
              <label className="space-y-1">
                <span>Application review deadline · hours</span>
                <input type="number" min={1} value={slaReviewHrs} onChange={(e) => setSlaReviewHrs(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Interview scheduling deadline · hours</span>
                <input type="number" min={1} value={slaInterviewHrs} onChange={(e) => setSlaInterviewHrs(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Joining confirmation deadline · hours</span>
                <input type="number" min={1} value={slaJoiningHrs} onChange={(e) => setSlaJoiningHrs(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Time between reminders · hours</span>
                <input type="number" min={1} value={slaCooldownHrs} onChange={(e) => setSlaCooldownHrs(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Capacity history · days</span>
                <input type="number" min={14} value={capLookbackDays} onChange={(e) => setCapLookbackDays(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Minimum historical sample</span>
                <input type="number" min={3} value={capMinSample} onChange={(e) => setCapMinSample(e.target.value)} className="input-field" />
              </label>
              </div>
            </details>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary" disabled={savingCampaign || !campName.trim()}>
                <Plus size={16} aria-hidden="true" /> {savingCampaign ? 'Creating…' : 'Create campaign'}
              </button>
              {selectedCampaignId && <button type="button" className="btn-secondary" onClick={() => setCreatingCampaign(false)}>Cancel</button>}
            </div>
          </form>
          ) : (
          <form onSubmit={handleAddTarget} className="card p-5 space-y-4">
            <h3 className="font-bold text-lg">Add a hiring target</h3>
            {selectedCampaign && <p className="text-sm text-[var(--text-secondary)]">{selectedCampaign.name}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1">
                    <span>Branch</span>
                    <select required value={targetBranchId} onChange={(e) => setTargetBranchId(e.target.value)} className="input-field">
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span>Role</span>
                    <select required value={targetRoleId} onChange={(e) => setTargetRoleId(e.target.value)} className="input-field">
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label_en || r.title_en}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span>Approved Openings</span>
                    <input type="number" min={0} required value={targetOpenings} onChange={(e) => setTargetOpenings(e.target.value)} className="input-field" />
                  </label>
                  <label className="space-y-1">
                    <span>Hiring deadline</span>
                    <input type="date" required value={targetDeadline} onChange={(e) => setTargetDeadline(e.target.value)} className="input-field" />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span>Responsible Recruiter</span>
                    <select value={targetOwnerId} onChange={(e) => setTargetOwnerId(e.target.value)} className="input-field">
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.display_name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <input
                  value={targetReason}
                  onChange={(e) => setTargetReason(e.target.value)}
                  placeholder="Initial approval note (optional)"
                  className="input-field text-xs"
                />
                <button type="submit" className="btn-primary text-sm min-h-[44px]">
                  <Plus className="w-4 h-4" /> Add target
                </button>
          </form>
          )}
        </div>
      )}

      {/* REVISE TARGET MODAL */}
      {revisingTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleReviseTarget} className="card p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">
                Revise Target: {revisingTarget.branch_label} · {revisingTarget.role_title_en} (v{revisingTarget.current_version_no} → v{revisingTarget.current_version_no + 1})
              </h3>
              <button type="button" onClick={() => setRevisingTarget(null)} className="btn-secondary p-1.5">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span>Approved Openings</span>
                <input type="number" min={0} required value={revOpenings} onChange={(e) => setRevOpenings(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Deadline Date</span>
                <input type="date" required value={revDeadline} onChange={(e) => setRevDeadline(e.target.value)} className="input-field" />
              </label>
              <label className="space-y-1">
                <span>Status</span>
                <select value={revStatus} onChange={(e) => setRevStatus(e.target.value)} className="input-field">
                  {['DRAFT', 'ACTIVE', 'PAUSED', 'FILLED', 'CANCELLED'].map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span>Responsible Recruiter</span>
                <select value={revOwner} onChange={(e) => setRevOwner(e.target.value)} className="input-field">
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span>Audit Revision Reason (required)</span>
              <input
                required
                minLength={3}
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
                placeholder="e.g. Ops approved +3 headcount for festive peak"
                className="input-field"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevisingTarget(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Save Revision v{revisingTarget.current_version_no + 1}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

