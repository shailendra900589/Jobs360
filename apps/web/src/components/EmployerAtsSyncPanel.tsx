'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  History,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Locale } from '@/lib/i18n';

interface Props {
  orgId: string;
  locale: Locale;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const SAMPLE_CSV = `external_id,action_type,joining_case_id,joining_status,actual_start_date,employee_code,source_updated_at,note
HRMS-EMP-1001,JOINING_UPDATE,,JOINED,2026-11-25,EMP1001,2026-11-25T10:30:00Z,Joined shift confirmed in HRMS`;

export function EmployerAtsSyncPanel({ orgId, locale, onNotify }: Props) {
  const isHi = locale === 'hi';
  const [loading, setLoading] = useState(false);
  const [connectors, setConnectors] = useState<any[]>([]);
  const [ownershipMatrix, setOwnershipMatrix] = useState<any[]>([]);
  const [mappings, setMappings] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [reviewQueue, setReviewQueue] = useState<any[]>([]);

  // CSV Import state
  const [filename, setFilename] = useState('hrms_joining_sync.csv');
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [previewResult, setPreviewResult] = useState<any>(null);

  // External-ID Mapping form
  const [mapEntityType, setMapEntityType] = useState<'JOINING_CASE' | 'APPLICATION' | 'OFFER' | 'CAMPAIGN_TARGET'>('JOINING_CASE');
  const [mapExternalId, setMapExternalId] = useState('');
  const [mapInternalId, setMapInternalId] = useState('');

  // Retry & Resolve inline inputs
  const [retryMapInputs, setRetryMapInputs] = useState<Record<string, string>>({});
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  const loadSyncData = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const [connRes, mapRes, batchRes, rqRes] = await Promise.all([
        apiFetch(`/organizations/${orgId}/ats-sync/connectors`),
        apiFetch(`/organizations/${orgId}/ats-sync/mappings`),
        apiFetch(`/organizations/${orgId}/ats-sync/batches`),
        apiFetch(`/organizations/${orgId}/ats-sync/review-queue`),
      ]);
      setConnectors(connRes.connectors || []);
      setOwnershipMatrix(connRes.field_ownership_matrix || []);
      setMappings(mapRes.items || []);
      setBatches(batchRes.items || []);
      setReviewQueue(rqRes.items || []);
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to load ATS/HRMS sync state');
    } finally {
      setLoading(false);
    }
  }, [orgId, onNotify]);

  useEffect(() => {
    loadSyncData();
  }, [loadSyncData]);

  const handleConnectorAction = async (connectorType: string, action: 'APPROVE' | 'DISABLE') => {
    try {
      await apiFetch(`/organizations/${orgId}/ats-sync/connectors/${connectorType}/approve`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(
        'success',
        action === 'APPROVE'
          ? `${connectorType} approved and activated for your organization.`
          : `${connectorType} disabled.`,
      );
      await loadSyncData();
    } catch (err: any) {
      onNotify('error', err.message || 'Connector action failed');
    }
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/organizations/${orgId}/ats-sync/mappings`, {
        method: 'POST',
        body: JSON.stringify({
          connector_type: 'CSV_HRMS_PILOT',
          entity_type: mapEntityType,
          external_id: mapExternalId,
          internal_id: mapInternalId,
        }),
      });
      setMapExternalId('');
      setMapInternalId('');
      onNotify('success', isHi ? 'बाहरी आईडी मैपिंग सहेजी गई।' : 'External-ID mapping saved.');
      await loadSyncData();
    } catch (err: any) {
      onNotify('error', err.message || 'Could not save mapping');
    }
  };

  const handlePreview = async () => {
    try {
      const res = await apiFetch(`/organizations/${orgId}/ats-sync/csv/preview`, {
        method: 'POST',
        body: JSON.stringify({ csv_text: csvText, filename }),
      });
      setPreviewResult(res);
      onNotify(
        'success',
        `Preview complete: ${res.summary.preview_ready} ready, ${res.summary.deduplicated_replays} replays, ${res.summary.out_of_order_rows} out-of-order, ${res.summary.conflict_rows} conflicts, ${res.summary.failed_rows} errors.`,
      );
    } catch (err: any) {
      onNotify('error', err.message || 'Preview failed');
    }
  };

  const handleCommitImport = async () => {
    try {
      const res = await apiFetch(`/organizations/${orgId}/ats-sync/csv/import`, {
        method: 'POST',
        body: JSON.stringify({ csv_text: csvText, filename }),
      });
      setPreviewResult(null);
      onNotify(
        'success',
        `Import batch completed: ${res.batch.applied_rows} applied, ${res.batch.deduplicated_rows} deduped, ${res.batch.out_of_order_rows} stale, ${res.batch.conflict_rows} conflict review, ${res.batch.failed_rows} failed.`,
      );
      await loadSyncData();
    } catch (err: any) {
      onNotify('error', err.message || 'CSV import failed');
    }
  };

  const handleRetryRecord = async (rec: any) => {
    try {
      const mappedId = retryMapInputs[rec.id]?.trim();
      const body: any = {};
      if (mappedId) {
        if (rec.action_type === 'JOINING_UPDATE') body.map_to_joining_case_id = mappedId;
        else body.map_to_application_id = mappedId;
      }
      const res = await apiFetch(`/organizations/${orgId}/ats-sync/records/${rec.id}/retry`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onNotify('success', `Record retried → outcome: ${res.outcome}`);
      await loadSyncData();
    } catch (err: any) {
      onNotify('error', err.message || 'Retry failed');
    }
  };

  const handleResolveConflict = async (recId: string) => {
    const note = resolveNotes[recId]?.trim();
    if (!note || note.length < 5) {
      onNotify('error', 'Enter a resolution note (min 5 characters).');
      return;
    }
    try {
      await apiFetch(`/organizations/${orgId}/ats-sync/records/${recId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolution_note: note }),
      });
      onNotify('success', 'Conflict record marked RESOLVED with audit trail.');
      await loadSyncData();
    } catch (err: any) {
      onNotify('error', err.message || 'Failed to resolve conflict');
    }
  };

  const csvConnector = connectors.find((c) => c.connector_type === 'CSV_HRMS_PILOT');
  const isCsvApproved = csvConnector?.status === 'APPROVED_ACTIVE';

  return (
    <div className="space-y-6">
      {/* Connector Registry & Employer Approval */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-lg flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[var(--primary)]" />
              {isHi ? 'V2.3 ATS / HRMS सिंक (पायलट CSV कनेक्टर)' : 'V2.3 ATS / HRMS Sync (Pilot CSV Connector)'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {isHi
                ? 'लाइव वेंडर API क्रेडेंशियल लंबित हैं; नियोक्ता-अनुमोदित CSV इम्पोर्ट के साथ प्रीव्यू, एक्सटर्नल-आईडी मैपिंग और कॉन्फ्लिक्ट क्यू सक्रिय है।'
                : 'Live vendor API connectors remain Pending Vendor Credentials. Employer-approved CSV import provides preview, external-ID mapping, replay deduplication, out-of-order protection, and row-level retry.'}
            </p>
          </div>
          <button type="button" onClick={loadSyncData} className="btn-secondary text-xs min-h-[40px]">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {connectors.map((c) => (
            <div key={c.connector_type} className="p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border)] space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="font-bold text-sm">{c.label}</div>
                <span
                  className={
                    c.status === 'APPROVED_ACTIVE'
                      ? 'chip-success px-2 py-0.5 rounded-full text-[10px] font-semibold'
                      : c.live_vendor_pending
                        ? 'chip-warning px-2 py-0.5 rounded-full text-[10px] font-semibold'
                        : 'chip-info px-2 py-0.5 rounded-full text-[10px] font-semibold'
                  }
                >
                  {c.status}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">{c.description}</p>
              {!c.live_vendor_pending && (
                <div className="pt-1 flex gap-2">
                  {c.status !== 'APPROVED_ACTIVE' ? (
                    <button
                      type="button"
                      onClick={() => handleConnectorAction(c.connector_type, 'APPROVE')}
                      className="btn-primary text-xs min-h-[36px]"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" /> Approve & Activate Connector
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleConnectorAction(c.connector_type, 'DISABLE')}
                      className="btn-secondary text-xs min-h-[36px]"
                    >
                      Disable Connector
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Field Ownership Matrix */}
      <div className="card p-5 space-y-3">
        <h3 className="font-bold text-base">
          {isHi ? 'सिस्टम-ऑफ-रिकॉर्ड और फ़ील्ड स्वामित्व नियम' : 'Field Ownership Rules (KaamSetu vs ATS/HRMS)'}
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[var(--surface-alt)] border-b border-[var(--border)]">
                <th className="p-2.5 font-semibold">Field / Domain</th>
                <th className="p-2.5 font-semibold">System of Record</th>
                <th className="p-2.5 font-semibold">Enforcement Rule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {ownershipMatrix.map((row) => (
                <tr key={row.field}>
                  <td className="p-2.5 font-medium">{row.field}</td>
                  <td className="p-2.5">
                    <span className={row.owner === 'KAAMSETU' ? 'chip-info px-2 py-0.5 rounded-full font-semibold' : 'chip-warning px-2 py-0.5 rounded-full font-semibold'}>
                      {row.owner}
                    </span>
                  </td>
                  <td className="p-2.5 text-[var(--text-secondary)]">{row.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CSV Import Workbench + External-ID Mapper */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-base flex items-center gap-2">
              <Upload className="w-4 h-4 text-[var(--primary)]" /> CSV Import with Dry-Run Preview
            </h3>
            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_CSV)}
              className="text-xs text-[var(--primary)] underline"
            >
              Load Sample CSV
            </button>
          </div>
          {!isCsvApproved && (
            <div className="chip-warning p-3 rounded-[10px] text-xs">
              Approve the <strong>CSV_HRMS_PILOT</strong> connector above before previewing or committing imports.
            </div>
          )}
          <input
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            placeholder="Filename (e.g. hrms_joining_2026-11-25.csv)"
            className="input-field text-xs"
          />
          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="input-field font-mono text-xs"
            aria-label="CSV Import Payload"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!isCsvApproved}
              onClick={handlePreview}
              className="btn-secondary text-xs min-h-[44px]"
            >
              <Play className="w-4 h-4" /> Dry-Run Preview
            </button>
            <button
              type="button"
              disabled={!isCsvApproved}
              onClick={handleCommitImport}
              className="btn-primary text-xs min-h-[44px]"
            >
              <Upload className="w-4 h-4" /> Commit CSV Import
            </button>
          </div>

          {previewResult && (
            <div className="p-3 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border)] space-y-2 text-xs">
              <div className="font-bold">
                Preview Summary ({previewResult.summary.total_rows} rows): Ready {previewResult.summary.preview_ready} ·
                Replays {previewResult.summary.deduplicated_replays} · Out-of-order {previewResult.summary.out_of_order_rows} ·
                Conflicts {previewResult.summary.conflict_rows} · Errors {previewResult.summary.failed_rows}
              </div>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {previewResult.rows.map((r: any) => (
                  <div key={`${r.row_number}-${r.external_id}`} className="p-2 rounded bg-[var(--surface)] flex flex-wrap justify-between gap-2">
                    <span>
                      Row #{r.row_number} · <strong>{r.external_id || '(missing)'}</strong> ({r.action_type})
                    </span>
                    <span className="font-semibold">
                      {r.outcome} {r.error_message || r.conflict_reason ? `— ${r.error_message || r.conflict_reason}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleAddMapping} className="lg:col-span-5 card p-5 space-y-3 h-fit">
          <h3 className="font-bold text-base flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[var(--primary)]" /> External-ID Mapping ({mappings.length})
          </h3>
          <select
            value={mapEntityType}
            onChange={(e) => setMapEntityType(e.target.value as any)}
            className="input-field text-xs"
          >
            <option value="JOINING_CASE">JOINING_CASE</option>
            <option value="APPLICATION">APPLICATION</option>
            <option value="OFFER">OFFER</option>
            <option value="CAMPAIGN_TARGET">CAMPAIGN_TARGET</option>
          </select>
          <input
            required
            value={mapExternalId}
            onChange={(e) => setMapExternalId(e.target.value)}
            placeholder="External ATS/HRMS ID (e.g. HRMS-EMP-1001)"
            className="input-field text-xs"
          />
          <input
            required
            value={mapInternalId}
            onChange={(e) => setMapInternalId(e.target.value)}
            placeholder="Internal KaamSetu UUID"
            className="input-field text-xs font-mono"
          />
          <button type="submit" className="btn-primary text-xs min-h-[44px]">
            Save External-ID Mapping
          </button>

          {mappings.length > 0 && (
            <div className="pt-2 space-y-1 max-h-48 overflow-y-auto text-[11px]">
              {mappings.slice(0, 15).map((m) => (
                <div key={m.id} className="p-2 rounded bg-[var(--surface-alt)] flex justify-between gap-2">
                  <span>
                    <strong>{m.external_id}</strong> ({m.entity_type})
                  </span>
                  <span className="font-mono text-[var(--text-secondary)]">{String(m.internal_id).slice(0, 8)}…</span>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Sync History & Failed/Conflict Retry Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card p-5 space-y-3">
          <h3 className="font-bold text-base flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--primary)]" /> Sync History ({batches.length})
          </h3>
          {batches.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No sync batches executed yet.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
              {batches.map((b) => (
                <div key={b.id} className="p-3 rounded-[10px] bg-[var(--surface-alt)] space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{b.source_filename} ({b.connector_type})</span>
                    <span>{b.status}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    Applied {b.applied_rows} · Replays {b.deduplicated_rows} · Out-of-order {b.out_of_order_rows} ·
                    Conflicts {b.conflict_rows} · Failed {b.failed_rows}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)] flex items-center gap-1">
                    <Clock className="w-3 h-3" /> {new Date(b.created_at).toLocaleString()} · by {b.created_by_name}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-5 space-y-3">
          <h3 className="font-bold text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[var(--warning)]" /> Failed & Conflict Review Queue ({reviewQueue.length})
          </h3>
          {reviewQueue.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[var(--success)]" /> No failed or conflicting sync rows pending.
            </p>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto text-xs">
              {reviewQueue.map((rec) => (
                <div key={rec.id} className="p-3 rounded-[10px] bg-[var(--surface-alt)] border border-[var(--border)] space-y-2">
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-bold">
                      Row #{rec.row_number} · {rec.external_id || '(no ext id)'}
                    </span>
                    <span className={rec.outcome === 'CONFLICT_REVIEW' ? 'chip-warning px-2 py-0.5 rounded-full text-[10px]' : 'chip-error px-2 py-0.5 rounded-full text-[10px]'}>
                      {rec.outcome} (retries: {rec.retry_count})
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {rec.conflict_reason || rec.error_message}
                  </div>
                  {rec.outcome === 'FAILED' ? (
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={retryMapInputs[rec.id] || ''}
                        onChange={(e) => setRetryMapInputs((p) => ({ ...p, [rec.id]: e.target.value }))}
                        placeholder="Optional internal UUID to map & retry"
                        className="input-field text-xs flex-1 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => handleRetryRecord(rec)}
                        className="btn-primary text-xs min-h-[36px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Retry
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={resolveNotes[rec.id] || ''}
                        onChange={(e) => setResolveNotes((p) => ({ ...p, [rec.id]: e.target.value }))}
                        placeholder="Audit resolution note (min 5 chars)"
                        className="input-field text-xs flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => handleResolveConflict(rec.id)}
                        className="btn-secondary text-xs min-h-[36px]"
                      >
                        Resolve Conflict
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
