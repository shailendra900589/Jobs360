import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import crypto from 'node:crypto';
import { PoolClient } from 'pg';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { OrgAccessService, OrgRole, ScopedAccessContext } from '../../common/org-access.service';
import { AuthUser } from '../../common/auth.guard';
import { syncCampaignAttributionTx } from '../../common/campaign-attribution.helper';

const SYNC_ROLES: OrgRole[] = ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER'];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ConnectorType = 'CSV_HRMS_PILOT' | 'DARWINBOX_LIVE' | 'ZOHO_RECRUIT_LIVE' | 'KEKA_LIVE';

export const FIELD_OWNERSHIP_MATRIX = [
  {
    field: 'Candidate Consent & Contact Grants',
    owner: 'KAAMSETU',
    rule: 'Strictly candidate-controlled; ATS/HRMS imports can never grant, extend, or bypass contact_grants.',
  },
  {
    field: 'Candidate Joining Confirmation & Candidate Evidence',
    owner: 'KAAMSETU',
    rule: 'Preserved exclusively from authenticated candidate actions (candidate_claim_*); imports can never overwrite candidate claims.',
  },
  {
    field: 'Verified Join Counting & Confirmation Level',
    owner: 'KAAMSETU',
    rule: 'Computed strictly by V2.1 rules (DUAL_CONFIRMED or DISPUTE_RESOLVED_JOINED). Imported HRMS joining counts only as employer-side evidence.',
  },
  {
    field: 'Job Terms Card (Frozen Job Versions) & Campaign Approved Targets',
    owner: 'KAAMSETU',
    rule: 'Immutable frozen terms per application and versioned campaign targets; external imports cannot alter approved headcount or terms.',
  },
  {
    field: 'External Record IDs & Employee Codes',
    owner: 'ATS_HRMS',
    rule: 'Mapped in ats_external_id_mappings per org and connector for replay deduplication and out-of-order tracking.',
  },
  {
    field: 'Employer Pipeline Stage Updates (IN_REVIEW / SHORTLISTED / INTERVIEW / OFFERED / REJECTED)',
    owner: 'ATS_HRMS',
    rule: 'Accepted for open pre-hire applications; direct HIRED overrides or regressions on HIRED/WITHDRAWN route to conflict review.',
  },
  {
    field: 'Employer-Side Joining Evidence (JOINED / DID_NOT_START / DATE_CHANGED)',
    owner: 'ATS_HRMS',
    rule: 'Written to joining_cases.employer_claim_* with ATS_HRMS_IMPORT evidence provenance; completes DUAL_CONFIRMED only if candidate independently confirmed the same date.',
  },
];

const CONNECTOR_CATALOG: Array<{
  connector_type: ConnectorType;
  label: string;
  mode: 'CSV_IMPORT' | 'LIVE_API_PENDING';
  default_status: 'PENDING_APPROVAL' | 'PENDING_VENDOR_CREDENTIALS';
  description: string;
  live_vendor_pending: boolean;
}> = [
  {
    connector_type: 'CSV_HRMS_PILOT',
    label: 'ATS/HRMS CSV Pilot Connector (Employer-Approved)',
    mode: 'CSV_IMPORT',
    default_status: 'PENDING_APPROVAL',
    description:
      'Employer-approved CSV import workflow with dry-run preview, external-ID mapping, replay deduplication, out-of-order protection, and row-level conflict/retry queue.',
    live_vendor_pending: false,
  },
  {
    connector_type: 'DARWINBOX_LIVE',
    label: 'Darwinbox HRMS Live API Sync',
    mode: 'LIVE_API_PENDING',
    default_status: 'PENDING_VENDOR_CREDENTIALS',
    description: 'Pending live Darwinbox tenant credentials, API key, and webhook secret from pilot employer.',
    live_vendor_pending: true,
  },
  {
    connector_type: 'ZOHO_RECRUIT_LIVE',
    label: 'Zoho Recruit Live API Sync',
    mode: 'LIVE_API_PENDING',
    default_status: 'PENDING_VENDOR_CREDENTIALS',
    description: 'Pending live Zoho Recruit OAuth2 client credentials and organization domain from pilot employer.',
    live_vendor_pending: true,
  },
  {
    connector_type: 'KEKA_LIVE',
    label: 'Keka HRMS Live API Sync',
    mode: 'LIVE_API_PENDING',
    default_status: 'PENDING_VENDOR_CREDENTIALS',
    description: 'Pending live Keka HRMS OAuth2 API credentials from pilot employer.',
    live_vendor_pending: true,
  },
];

function formatDateOnly(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val.slice(0, 10);
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** RFC-4180 compliant CSV parser (handles quoted values, commas in quotes, escaped double-quotes, CRLF/LF). */
export function parseCsvText(csvText: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const text = (csvText || '').replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) matrix.push(row);

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = matrix[r][c] ?? '';
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function computeRowIdempotencyHash(normalized: Record<string, any>): string {
  const canonical = JSON.stringify({
    external_id: normalized.external_id || '',
    action_type: normalized.action_type || '',
    stage: normalized.stage || '',
    joining_status: normalized.joining_status || '',
    actual_start_date: normalized.actual_start_date || '',
    planned_start_date: normalized.planned_start_date || '',
    employee_code: normalized.employee_code || '',
    source_updated_at: normalized.source_updated_at || '',
    note: normalized.note || '',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

interface ParsedSyncRow {
  row_number: number;
  external_id: string;
  action_type: 'APPLICATION_STAGE' | 'OFFER_SYNC' | 'JOINING_UPDATE';
  application_id: string | null;
  joining_case_id: string | null;
  offer_id: string | null;
  campaign_target_id: string | null;
  stage: string | null;
  joining_status: string | null;
  actual_start_date: string | null;
  planned_start_date: string | null;
  employee_code: string | null;
  source_updated_at: string | null;
  note: string;
  raw: Record<string, string>;
}

@Injectable()
export class AtsSyncService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
  ) {}

  // ============================================================
  // CONNECTORS & EMPLOYER APPROVAL
  // ============================================================

  async listConnectors(user: AuthUser, orgId: string) {
    await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const existing = await this.db.many<any>(
      `SELECT * FROM org_ats_connectors WHERE org_id = $1`,
      [orgId],
    );
    const byType = new Map(existing.map((c) => [c.connector_type, c]));

    const connectors = CONNECTOR_CATALOG.map((cat) => {
      const saved = byType.get(cat.connector_type);
      return {
        connector_type: cat.connector_type,
        label: cat.label,
        mode: cat.mode,
        status: saved?.status || cat.default_status,
        live_vendor_pending: cat.live_vendor_pending,
        description: cat.description,
        id: saved?.id || null,
        approved_by: saved?.approved_by || null,
        approved_at: saved?.approved_at || null,
      };
    });

    return {
      connectors,
      field_ownership_matrix: FIELD_OWNERSHIP_MATRIX,
      live_vendor_notice:
        'Live vendor API connectors (Darwinbox, Zoho Recruit, Keka) remain PENDING_VENDOR_CREDENTIALS until employer API keys and OAuth credentials are provisioned. Use the employer-approved CSV_HRMS_PILOT connector for verified pilot sync.',
    };
  }

  async approveOrUpdateConnector(
    user: AuthUser,
    orgId: string,
    connectorType: string,
    body: { action?: 'APPROVE' | 'DISABLE' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const cat = CONNECTOR_CATALOG.find((c) => c.connector_type === connectorType);
    if (!cat) {
      throw new BadRequestException({ code: 'INVALID_CONNECTOR_TYPE', message: `Unknown connector type: ${connectorType}` });
    }

    if (cat.live_vendor_pending && body.action !== 'DISABLE') {
      throw new ConflictException({
        code: 'LIVE_VENDOR_CREDENTIALS_PENDING',
        message: `${cat.label} cannot be activated yet because live vendor API credentials are not configured. Approve CSV_HRMS_PILOT for the pilot workflow.`,
      });
    }

    const nextStatus = body.action === 'DISABLE' ? 'DISABLED' : 'APPROVED_ACTIVE';
    const row = await this.db.oneOrNull<any>(
      `INSERT INTO org_ats_connectors (org_id, connector_type, mode, status, approved_by, approved_at, field_ownership_json)
       VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'APPROVED_ACTIVE' THEN $5::uuid ELSE NULL END, CASE WHEN $4 = 'APPROVED_ACTIVE' THEN NOW() ELSE NULL END, $6::jsonb)
       ON CONFLICT (org_id, connector_type) DO UPDATE
       SET status = $4,
           approved_by = CASE WHEN $4 = 'APPROVED_ACTIVE' THEN $5::uuid ELSE org_ats_connectors.approved_by END,
           approved_at = CASE WHEN $4 = 'APPROVED_ACTIVE' THEN NOW() ELSE org_ats_connectors.approved_at END,
           field_ownership_json = $6::jsonb,
           updated_at = NOW()
       RETURNING *`,
      [orgId, cat.connector_type, cat.mode, nextStatus, user.id, JSON.stringify(FIELD_OWNERSHIP_MATRIX)],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORG_ATS_CONNECTOR',
      resourceId: row.id,
      action: nextStatus === 'APPROVED_ACTIVE' ? 'ATS_CONNECTOR_APPROVED' : 'ATS_CONNECTOR_DISABLED',
      metadata: { connector_type: cat.connector_type },
    });

    return row;
  }

  // ============================================================
  // EXTERNAL-ID MAPPINGS
  // ============================================================

  async listMappings(user: AuthUser, orgId: string, entityType?: string) {
    await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const items = await this.db.many<any>(
      `SELECT * FROM ats_external_id_mappings
       WHERE org_id = $1 AND ($2::text IS NULL OR entity_type = $2)
       ORDER BY updated_at DESC LIMIT 200`,
      [orgId, entityType || null],
    );
    return { items };
  }

  async upsertMapping(
    user: AuthUser,
    orgId: string,
    body: {
      connector_type?: ConnectorType;
      entity_type: 'APPLICATION' | 'OFFER' | 'JOINING_CASE' | 'CAMPAIGN_TARGET';
      external_id: string;
      internal_id: string;
    },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const connectorType = body.connector_type || 'CSV_HRMS_PILOT';
    if (!['APPLICATION', 'OFFER', 'JOINING_CASE', 'CAMPAIGN_TARGET'].includes(body.entity_type)) {
      throw new BadRequestException({ code: 'INVALID_ENTITY_TYPE', message: 'Invalid entity_type.' });
    }
    if (!body.external_id?.trim() || !body.internal_id || !UUID_RE.test(body.internal_id)) {
      throw new BadRequestException({ code: 'INVALID_MAPPING_FIELDS', message: 'Valid external_id and UUID internal_id are required.' });
    }

    // Verify internal entity belongs to this org and user's branch/job scope
    await this.verifyInternalEntityScope(scope, orgId, body.entity_type, body.internal_id);

    const row = await this.db.oneOrNull<any>(
      `INSERT INTO ats_external_id_mappings (org_id, connector_type, entity_type, external_id, internal_id, created_by)
       VALUES ($1, $2, $3, $4, $5::uuid, $6)
       ON CONFLICT (org_id, connector_type, entity_type, external_id) DO UPDATE
       SET internal_id = $5::uuid, updated_at = NOW()
       RETURNING *`,
      [orgId, connectorType, body.entity_type, body.external_id.trim(), body.internal_id, user.id],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ATS_EXTERNAL_MAPPING',
      resourceId: row.id,
      action: 'ATS_EXTERNAL_ID_MAPPED',
      metadata: { entity_type: body.entity_type, external_id: body.external_id.trim(), internal_id: body.internal_id },
    });

    return row;
  }

  // ============================================================
  // CSV PREVIEW & COMMIT IMPORT
  // ============================================================

  async previewCsv(
    user: AuthUser,
    orgId: string,
    body: { csv_text: string; filename?: string; connector_type?: ConnectorType; column_mapping?: Record<string, string> },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const connector = await this.requireApprovedConnector(orgId, body.connector_type || 'CSV_HRMS_PILOT');
    const parsed = this.parseAndNormalizeRows(body.csv_text, body.column_mapping);

    const results: any[] = [];
    let readyCount = 0;
    let dedupeCount = 0;
    let outOfOrderCount = 0;
    let conflictCount = 0;
    let failedCount = 0;

    for (const row of parsed.rows) {
      const evaluation = await this.evaluateRowReadOnly(scope, orgId, connector, row);
      results.push(evaluation);
      if (evaluation.outcome === 'PREVIEW_READY') readyCount++;
      else if (evaluation.outcome === 'DEDUPLICATED_REPLAY') dedupeCount++;
      else if (evaluation.outcome === 'IGNORED_OUT_OF_ORDER') outOfOrderCount++;
      else if (evaluation.outcome === 'CONFLICT_REVIEW') conflictCount++;
      else failedCount++;
    }

    return {
      mode: 'PREVIEW',
      connector: { id: connector.id, connector_type: connector.connector_type, status: connector.status },
      filename: body.filename || 'import.csv',
      headers: parsed.headers,
      summary: {
        total_rows: results.length,
        preview_ready: readyCount,
        deduplicated_replays: dedupeCount,
        out_of_order_rows: outOfOrderCount,
        conflict_rows: conflictCount,
        failed_rows: failedCount,
      },
      field_ownership_matrix: FIELD_OWNERSHIP_MATRIX,
      rows: results,
    };
  }

  async importCsv(
    user: AuthUser,
    orgId: string,
    body: { csv_text: string; filename?: string; connector_type?: ConnectorType; column_mapping?: Record<string, string> },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const connector = await this.requireApprovedConnector(orgId, body.connector_type || 'CSV_HRMS_PILOT');
    const parsed = this.parseAndNormalizeRows(body.csv_text, body.column_mapping);
    const contentHash = crypto.createHash('sha256').update(body.csv_text || '').digest('hex');

    const batch = await this.db.oneOrNull<any>(
      `INSERT INTO ats_sync_batches (org_id, connector_id, connector_type, mode, source_filename, content_sha256, status, total_rows, created_by)
       VALUES ($1, $2, $3, 'IMPORT', $4, $5, 'COMPLETED', $6, $7)
       RETURNING *`,
      [orgId, connector.id, connector.connector_type, body.filename || 'import.csv', contentHash, parsed.rows.length, user.id],
    );

    let applied = 0;
    let deduped = 0;
    let outOfOrder = 0;
    let conflicts = 0;
    let failed = 0;
    const processedRows: any[] = [];

    // Process each row in its own transaction so one bad/conflicting row never blocks valid rows
    for (const row of parsed.rows) {
      const rec = await this.processSingleRowTx(user, scope, orgId, connector, batch.id, row, null);
      processedRows.push(rec);
      if (rec.outcome === 'APPLIED') applied++;
      else if (rec.outcome === 'DEDUPLICATED_REPLAY') deduped++;
      else if (rec.outcome === 'IGNORED_OUT_OF_ORDER') outOfOrder++;
      else if (rec.outcome === 'CONFLICT_REVIEW') conflicts++;
      else failed++;
    }

    const batchStatus =
      failed > 0 || conflicts > 0
        ? applied > 0 || deduped > 0 || outOfOrder > 0
          ? 'COMPLETED_WITH_ERRORS'
          : failed === parsed.rows.length
            ? 'FAILED'
            : 'COMPLETED_WITH_ERRORS'
        : 'COMPLETED';

    const updatedBatch = await this.db.oneOrNull<any>(
      `UPDATE ats_sync_batches
       SET status = $2, applied_rows = $3, deduplicated_rows = $4, out_of_order_rows = $5,
           conflict_rows = $6, failed_rows = $7, completed_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [batch.id, batchStatus, applied, deduped, outOfOrder, conflicts, failed],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ATS_SYNC_BATCH',
      resourceId: batch.id,
      action: 'ATS_CSV_IMPORT_EXECUTED',
      metadata: {
        connector_type: connector.connector_type,
        total_rows: parsed.rows.length,
        applied,
        deduped,
        out_of_order: outOfOrder,
        conflicts,
        failed,
      },
    });

    return {
      batch: updatedBatch,
      records: processedRows,
    };
  }

  // ============================================================
  // SYNC HISTORY, FAILED-RECORD RETRY & CONFLICT REVIEW QUEUE
  // ============================================================

  async listBatches(user: AuthUser, orgId: string) {
    await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const items = await this.db.many<any>(
      `SELECT b.*,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Recruiter') AS created_by_name
       FROM ats_sync_batches b
       JOIN users u ON u.id = b.created_by
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE b.org_id = $1
       ORDER BY b.created_at DESC
       LIMIT 50`,
      [orgId],
    );
    return { items };
  }

  async getBatchDetail(user: AuthUser, orgId: string, batchId: string) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const batch = await this.db.oneOrNull<any>(
      `SELECT * FROM ats_sync_batches WHERE id = $1 AND org_id = $2`,
      [batchId, orgId],
    );
    if (!batch) {
      throw new NotFoundException({ code: 'SYNC_BATCH_NOT_FOUND', message: 'Sync batch not found.' });
    }

    const { where, params } = this.buildScopedRecordFilter(scope, orgId, [`r.batch_id = $1`], [batchId]);
    const records = await this.db.many<any>(
      `SELECT r.*, b.label AS branch_label
       FROM ats_sync_records r
       LEFT JOIN branches b ON b.id = r.branch_id
       WHERE ${where.join(' AND ')}
       ORDER BY r.row_number ASC`,
      params,
    );
    return { batch, records };
  }

  async listReviewQueue(user: AuthUser, orgId: string, outcome?: string) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const baseWhere = outcome
      ? [`r.org_id = $1`, `r.outcome = $2`]
      : [`r.org_id = $1`, `r.outcome IN ('FAILED', 'CONFLICT_REVIEW')`];
    const baseParams: any[] = outcome ? [orgId, outcome] : [orgId];

    const { where, params } = this.buildScopedRecordFilter(scope, orgId, baseWhere, baseParams);
    const items = await this.db.many<any>(
      `SELECT r.*, b.label AS branch_label, sb.source_filename, sb.connector_type
       FROM ats_sync_records r
       JOIN ats_sync_batches sb ON sb.id = r.batch_id
       LEFT JOIN branches b ON b.id = r.branch_id
       WHERE ${where.join(' AND ')}
       ORDER BY r.created_at DESC
       LIMIT 100`,
      params,
    );
    return { items };
  }

  async retryFailedRecord(
    user: AuthUser,
    orgId: string,
    recordId: string,
    body: {
      override_payload?: Record<string, string>;
      map_to_application_id?: string;
      map_to_joining_case_id?: string;
    } = {},
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    const existing = await this.db.oneOrNull<any>(
      `SELECT r.*, c.connector_type, c.status AS connector_status
       FROM ats_sync_records r
       JOIN org_ats_connectors c ON c.id = r.connector_id
       WHERE r.id = $1 AND r.org_id = $2`,
      [recordId, orgId],
    );
    if (!existing) {
      throw new NotFoundException({ code: 'SYNC_RECORD_NOT_FOUND', message: 'Sync record not found.' });
    }
    if (!['FAILED', 'CONFLICT_REVIEW'].includes(existing.outcome)) {
      throw new ConflictException({
        code: 'SYNC_RECORD_NOT_RETRYABLE',
        message: `Record in outcome ${existing.outcome} cannot be retried.`,
      });
    }
    if (existing.branch_id) {
      this.orgAccess.assertBranchAllowed(scope, existing.branch_id);
    }

    const connector = await this.requireApprovedConnector(orgId, existing.connector_type);

    // Optional inline external-ID mapping fix prior to retry
    if (body.map_to_joining_case_id && existing.external_id) {
      await this.upsertMapping(user, orgId, {
        connector_type: existing.connector_type,
        entity_type: 'JOINING_CASE',
        external_id: existing.external_id,
        internal_id: body.map_to_joining_case_id,
      });
    } else if (body.map_to_application_id && existing.external_id) {
      await this.upsertMapping(user, orgId, {
        connector_type: existing.connector_type,
        entity_type: 'APPLICATION',
        external_id: existing.external_id,
        internal_id: body.map_to_application_id,
      });
    }

    const mergedRaw: Record<string, string> = {
      ...(existing.raw_payload_json || {}),
      ...(body.override_payload || {}),
    };
    if (body.map_to_application_id) mergedRaw.application_id = body.map_to_application_id;
    if (body.map_to_joining_case_id) mergedRaw.joining_case_id = body.map_to_joining_case_id;

    const normalized = this.normalizeRow(existing.row_number, mergedRaw);
    const retried = await this.processSingleRowTx(user, scope, orgId, connector, existing.batch_id, normalized, existing.id);

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ATS_SYNC_RECORD',
      resourceId: existing.id,
      action: 'ATS_SYNC_RECORD_RETRIED',
      metadata: { outcome: retried.outcome, retry_count: retried.retry_count },
    });

    return retried;
  }

  async resolveConflictRecord(
    user: AuthUser,
    orgId: string,
    recordId: string,
    body: { resolution_note: string },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, SYNC_ROLES);
    if (!body.resolution_note?.trim() || body.resolution_note.trim().length < 5) {
      throw new BadRequestException({
        code: 'RESOLUTION_NOTE_REQUIRED',
        message: 'A resolution note (min 5 characters) is required to close a sync conflict.',
      });
    }

    const existing = await this.db.oneOrNull<any>(
      `SELECT * FROM ats_sync_records WHERE id = $1 AND org_id = $2`,
      [recordId, orgId],
    );
    if (!existing) {
      throw new NotFoundException({ code: 'SYNC_RECORD_NOT_FOUND', message: 'Sync record not found.' });
    }
    if (existing.branch_id) {
      this.orgAccess.assertBranchAllowed(scope, existing.branch_id);
    }

    const updated = await this.db.oneOrNull<any>(
      `UPDATE ats_sync_records
       SET outcome = 'RESOLVED',
           resolved_by = $2,
           resolved_at = NOW(),
           resolution_note = $3,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [recordId, user.id, body.resolution_note.trim()],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ATS_SYNC_RECORD',
      resourceId: recordId,
      action: 'ATS_SYNC_CONFLICT_RESOLVED',
      reason: body.resolution_note.trim(),
    });

    return updated;
  }

  // ============================================================
  // INTERNAL ROW PARSING, VALIDATION & TRANSACTIONAL EXECUTION
  // ============================================================

  private async requireApprovedConnector(orgId: string, connectorType: ConnectorType) {
    const connector = await this.db.oneOrNull<any>(
      `SELECT * FROM org_ats_connectors WHERE org_id = $1 AND connector_type = $2`,
      [orgId, connectorType],
    );
    if (!connector || connector.status !== 'APPROVED_ACTIVE') {
      throw new ForbiddenException({
        code: 'CONNECTOR_NOT_APPROVED',
        message: `Connector ${connectorType} is not approved and active for this organization.`,
      });
    }
    return connector;
  }

  private parseAndNormalizeRows(
    csvText: string,
    columnMapping?: Record<string, string>,
  ): { headers: string[]; rows: ParsedSyncRow[] } {
    if (!csvText || !csvText.trim()) {
      throw new BadRequestException({ code: 'CSV_EMPTY', message: 'CSV text is required.' });
    }
    const parsed = parseCsvText(csvText);
    if (parsed.rows.length === 0) {
      throw new BadRequestException({ code: 'CSV_NO_DATA_ROWS', message: 'CSV must include a header row and at least one data row.' });
    }
    if (parsed.rows.length > 500) {
      throw new BadRequestException({ code: 'CSV_ROW_LIMIT_EXCEEDED', message: 'Pilot CSV import supports up to 500 rows per batch.' });
    }

    const rows = parsed.rows.map((rawObj, idx) => {
      const remapped: Record<string, string> = { ...rawObj };
      if (columnMapping) {
        for (const [targetField, sourceCol] of Object.entries(columnMapping)) {
          const normSrc = sourceCol.trim().toLowerCase().replace(/\s+/g, '_');
          if (rawObj[normSrc] !== undefined) {
            remapped[targetField] = rawObj[normSrc];
          }
        }
      }
      return this.normalizeRow(idx + 2, remapped); // row 1 is header
    });

    return { headers: parsed.headers, rows };
  }

  private normalizeRow(rowNumber: number, raw: Record<string, string>): ParsedSyncRow {
    const rawAction = (raw.action_type || 'JOINING_UPDATE').trim().toUpperCase();
    const actionType = (['APPLICATION_STAGE', 'OFFER_SYNC', 'JOINING_UPDATE'].includes(rawAction)
      ? rawAction
      : 'JOINING_UPDATE') as ParsedSyncRow['action_type'];

    return {
      row_number: rowNumber,
      external_id: (raw.external_id || raw.hrms_id || raw.ats_id || '').trim(),
      action_type: actionType,
      application_id: raw.application_id?.trim() || null,
      joining_case_id: raw.joining_case_id?.trim() || null,
      offer_id: raw.offer_id?.trim() || null,
      campaign_target_id: raw.campaign_target_id?.trim() || null,
      stage: raw.stage ? raw.stage.trim().toUpperCase() : null,
      joining_status: raw.joining_status ? raw.joining_status.trim().toUpperCase() : null,
      actual_start_date: raw.actual_start_date?.trim() || null,
      planned_start_date: raw.planned_start_date?.trim() || null,
      employee_code: raw.employee_code?.trim() || null,
      source_updated_at: raw.source_updated_at?.trim() || null,
      note: (raw.note || raw.reason || '').trim(),
      raw,
    };
  }

  private validateRowShape(row: ParsedSyncRow): { code: string; message: string } | null {
    if (!row.external_id) {
      return { code: 'MISSING_EXTERNAL_ID', message: 'external_id is required for deduplication and external-ID mapping.' };
    }
    if (!row.source_updated_at || Number.isNaN(Date.parse(row.source_updated_at))) {
      return { code: 'INVALID_SOURCE_UPDATED_AT', message: 'Valid ISO timestamp source_updated_at is required for out-of-order safety.' };
    }
    if (row.application_id && !UUID_RE.test(row.application_id)) {
      return { code: 'INVALID_APPLICATION_ID', message: 'application_id must be a valid UUID.' };
    }
    if (row.joining_case_id && !UUID_RE.test(row.joining_case_id)) {
      return { code: 'INVALID_JOINING_CASE_ID', message: 'joining_case_id must be a valid UUID.' };
    }
    if (row.action_type === 'JOINING_UPDATE') {
      if (!row.joining_status || !['JOINED', 'DID_NOT_START', 'DATE_CHANGED'].includes(row.joining_status)) {
        return { code: 'INVALID_JOINING_STATUS', message: 'joining_status must be JOINED, DID_NOT_START, or DATE_CHANGED.' };
      }
      if (row.joining_status === 'JOINED' && (!row.actual_start_date || !ISO_DATE_RE.test(row.actual_start_date))) {
        return { code: 'MISSING_ACTUAL_START_DATE', message: 'actual_start_date (YYYY-MM-DD) is required when joining_status is JOINED.' };
      }
      if (row.joining_status === 'DATE_CHANGED' && (!row.planned_start_date || !ISO_DATE_RE.test(row.planned_start_date))) {
        return { code: 'MISSING_PLANNED_START_DATE', message: 'planned_start_date (YYYY-MM-DD) is required when joining_status is DATE_CHANGED.' };
      }
    } else if (row.action_type === 'APPLICATION_STAGE') {
      if (!row.stage) {
        return { code: 'MISSING_STAGE', message: 'stage is required for APPLICATION_STAGE rows.' };
      }
    }
    return null;
  }

  private async evaluateRowReadOnly(
    scope: ScopedAccessContext,
    orgId: string,
    connector: any,
    row: ParsedSyncRow,
  ) {
    const idempHash = computeRowIdempotencyHash(row);
    const shapeErr = this.validateRowShape(row);
    if (shapeErr) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        outcome: 'FAILED',
        error_code: shapeErr.code,
        error_message: shapeErr.message,
        conflict_reason: null,
      };
    }

    // Check replay deduplication
    const replay = await this.db.oneOrNull(
      `SELECT id FROM ats_sync_records
       WHERE org_id = $1 AND connector_id = $2 AND external_id = $3 AND idempotency_hash = $4 AND outcome = 'APPLIED'`,
      [orgId, connector.id, row.external_id, idempHash],
    );
    if (replay) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        outcome: 'DEDUPLICATED_REPLAY',
        error_code: null,
        error_message: 'Identical payload already applied; replay will be skipped.',
        conflict_reason: null,
      };
    }

    const resolved = await this.resolveTargetRecordDb(orgId, connector.connector_type, row);
    if ('error' in resolved) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        outcome: 'FAILED',
        error_code: resolved.error.code,
        error_message: resolved.error.message,
        conflict_reason: null,
      };
    }

    // Scope check (org + branch + job + agency grant)
    const scopeErr = await this.checkRowScopeError(scope, resolved.branch_id, resolved.job_id, resolved.agency_grant_id, orgId, resolved.hiring_org_id);
    if (scopeErr) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        outcome: 'FAILED',
        error_code: scopeErr.code,
        error_message: scopeErr.message,
        conflict_reason: null,
      };
    }

    // Out-of-order check
    if (
      resolved.mapping?.last_source_updated_at &&
      new Date(row.source_updated_at!).getTime() < new Date(resolved.mapping.last_source_updated_at).getTime()
    ) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        internal_entity_id: resolved.internal_id,
        outcome: 'IGNORED_OUT_OF_ORDER',
        error_code: null,
        error_message: `Incoming source_updated_at (${row.source_updated_at}) is older than last synced timestamp (${resolved.mapping.last_source_updated_at}).`,
        conflict_reason: null,
      };
    }

    // Preview conflict detection
    const conflict = this.detectConflictPreview(row, resolved);
    if (conflict) {
      return {
        row_number: row.row_number,
        external_id: row.external_id,
        action_type: row.action_type,
        internal_entity_id: resolved.internal_id,
        outcome: 'CONFLICT_REVIEW',
        error_code: null,
        error_message: null,
        conflict_reason: conflict,
      };
    }

    return {
      row_number: row.row_number,
      external_id: row.external_id,
      action_type: row.action_type,
      internal_entity_id: resolved.internal_id,
      branch_id: resolved.branch_id,
      outcome: 'PREVIEW_READY',
      error_code: null,
      error_message: null,
      conflict_reason: null,
    };
  }

  private async processSingleRowTx(
    user: AuthUser,
    scope: ScopedAccessContext,
    orgId: string,
    connector: any,
    batchId: string,
    row: ParsedSyncRow,
    retryRecordId: string | null,
  ) {
    const idempHash = computeRowIdempotencyHash(row);

    return this.db.transaction(async (client) => {
      const saveRecord = async (fields: {
        outcome: string;
        entity_type?: string;
        internal_entity_id?: string | null;
        application_id?: string | null;
        joining_case_id?: string | null;
        campaign_target_id?: string | null;
        branch_id?: string | null;
        job_id?: string | null;
        error_code?: string | null;
        error_message?: string | null;
        conflict_reason?: string | null;
      }) => {
        if (retryRecordId) {
          return (
            await client.query(
              `UPDATE ats_sync_records
               SET external_id = $2, idempotency_hash = $3, entity_type = $4,
                   internal_entity_id = $5, application_id = $6, joining_case_id = $7,
                   campaign_target_id = $8, branch_id = $9, job_id = $10,
                   source_updated_at = $11::timestamptz, raw_payload_json = $12::jsonb,
                   outcome = $13, error_code = $14, error_message = $15, conflict_reason = $16,
                   retry_count = retry_count + 1, updated_at = NOW()
               WHERE id = $1
               RETURNING *`,
              [
                retryRecordId,
                row.external_id,
                idempHash,
                fields.entity_type || (row.action_type === 'JOINING_UPDATE' ? 'JOINING_CASE' : 'APPLICATION'),
                fields.internal_entity_id ?? null,
                fields.application_id ?? null,
                fields.joining_case_id ?? null,
                fields.campaign_target_id ?? row.campaign_target_id ?? null,
                fields.branch_id ?? null,
                fields.job_id ?? null,
                row.source_updated_at && !Number.isNaN(Date.parse(row.source_updated_at)) ? row.source_updated_at : null,
                JSON.stringify(row.raw),
                fields.outcome,
                fields.error_code ?? null,
                fields.error_message ?? null,
                fields.conflict_reason ?? null,
              ],
            )
          ).rows[0];
        }

        return (
          await client.query(
            `INSERT INTO ats_sync_records (
               batch_id, org_id, connector_id, row_number, external_id, idempotency_hash,
               entity_type, internal_entity_id, application_id, joining_case_id, campaign_target_id,
               branch_id, job_id, action_type, source_updated_at, raw_payload_json,
               outcome, error_code, error_message, conflict_reason
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz, $16::jsonb, $17, $18, $19, $20)
             RETURNING *`,
            [
              batchId,
              orgId,
              connector.id,
              row.row_number,
              row.external_id,
              idempHash,
              fields.entity_type || (row.action_type === 'JOINING_UPDATE' ? 'JOINING_CASE' : 'APPLICATION'),
              fields.internal_entity_id ?? null,
              fields.application_id ?? null,
              fields.joining_case_id ?? null,
              fields.campaign_target_id ?? row.campaign_target_id ?? null,
              fields.branch_id ?? null,
              fields.job_id ?? null,
              row.action_type,
              row.source_updated_at && !Number.isNaN(Date.parse(row.source_updated_at)) ? row.source_updated_at : null,
              JSON.stringify(row.raw),
              fields.outcome,
              fields.error_code ?? null,
              fields.error_message ?? null,
              fields.conflict_reason ?? null,
            ],
          )
        ).rows[0];
      };

      const shapeErr = this.validateRowShape(row);
      if (shapeErr) {
        return saveRecord({ outcome: 'FAILED', error_code: shapeErr.code, error_message: shapeErr.message });
      }

      // 1. Replay deduplication check
      const existingReplay = (
        await client.query(
          `SELECT id FROM ats_sync_records
           WHERE org_id = $1 AND connector_id = $2 AND external_id = $3 AND idempotency_hash = $4 AND outcome = 'APPLIED'`,
          [orgId, connector.id, row.external_id, idempHash],
        )
      ).rows[0];
      if (existingReplay) {
        return saveRecord({
          outcome: 'DEDUPLICATED_REPLAY',
          error_message: `Deduplicated replay of already applied record ${existingReplay.id}`,
        });
      }

      // 2. Resolve target entity
      const resolved = await this.resolveTargetRecordTx(client, orgId, connector.connector_type, row);
      if ('error' in resolved) {
        return saveRecord({ outcome: 'FAILED', error_code: resolved.error.code, error_message: resolved.error.message });
      }

      // 3. Enforce org + branch + job + agency grant scope
      const scopeErr = await this.checkRowScopeError(
        scope,
        resolved.branch_id,
        resolved.job_id,
        resolved.agency_grant_id,
        orgId,
        resolved.hiring_org_id,
      );
      if (scopeErr) {
        return saveRecord({
          outcome: 'FAILED',
          entity_type: resolved.entity_type,
          internal_entity_id: resolved.internal_id,
          application_id: resolved.application_id,
          joining_case_id: resolved.joining_case_id,
          branch_id: resolved.branch_id,
          job_id: resolved.job_id,
          error_code: scopeErr.code,
          error_message: scopeErr.message,
        });
      }

      // 4. Out-of-order timestamp guard
      if (
        resolved.mapping?.last_source_updated_at &&
        new Date(row.source_updated_at!).getTime() < new Date(resolved.mapping.last_source_updated_at).getTime()
      ) {
        return saveRecord({
          outcome: 'IGNORED_OUT_OF_ORDER',
          entity_type: resolved.entity_type,
          internal_entity_id: resolved.internal_id,
          application_id: resolved.application_id,
          joining_case_id: resolved.joining_case_id,
          branch_id: resolved.branch_id,
          job_id: resolved.job_id,
          error_message: `Ignored stale update (${row.source_updated_at} < last synced ${resolved.mapping.last_source_updated_at}).`,
        });
      }

      // 5. Apply according to Field Ownership Matrix
      if (row.action_type === 'JOINING_UPDATE') {
        const jc = (
          await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [resolved.joining_case_id])
        ).rows[0];

        if (['WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
          return saveRecord({
            outcome: 'CONFLICT_REVIEW',
            entity_type: 'JOINING_CASE',
            internal_entity_id: jc.id,
            application_id: jc.application_id,
            joining_case_id: jc.id,
            branch_id: jc.branch_id,
            job_id: jc.job_id,
            conflict_reason: `Cannot apply HRMS ${row.joining_status} to ${jc.lifecycle_state} joining case; routed to conflict review.`,
          });
        }

        const evidenceRef = {
          kind: 'ATS_HRMS_IMPORT',
          connector: connector.connector_type,
          external_id: row.external_id,
          batch_id: batchId,
          ...(row.employee_code ? { employee_code: row.employee_code } : {}),
          source_updated_at: row.source_updated_at,
          ...(row.note ? { note: row.note } : {}),
        };

        if (row.joining_status === 'JOINED') {
          const prevLifecycle = jc.lifecycle_state;
          const prevConfirmation = jc.confirmation_level;
          let nextLifecycle = prevLifecycle;
          let nextConfirmation = prevConfirmation;
          let actualStartDate: string | null = formatDateOnly(jc.actual_start_date);
          let verifiedJoined = false;
          let conflictReason: string | null = null;

          if (!jc.candidate_claim_type || jc.candidate_claim_type === 'DATE_CHANGE_REQUESTED') {
            // ONLY employer-side evidence! Candidate confirmation preserved -> SINGLE_PARTY_CONFIRMED, NOT verified joined!
            nextConfirmation = 'SINGLE_PARTY_CONFIRMED';
            nextLifecycle = prevLifecycle === 'DATE_CHANGE_REQUESTED' ? 'PLANNED' : prevLifecycle;
          } else if (jc.candidate_claim_type === 'CONFIRMED_STARTED') {
            const candDate = formatDateOnly(jc.candidate_claimed_date);
            if (candDate === row.actual_start_date) {
              // Candidate ALREADY confirmed same date + HRMS employer evidence confirms -> DUAL_CONFIRMED!
              nextConfirmation = 'DUAL_CONFIRMED';
              nextLifecycle = 'JOINED';
              actualStartDate = row.actual_start_date;
              verifiedJoined = true;
            } else {
              nextConfirmation = 'CONFLICTING';
              nextLifecycle = 'DISPUTED';
              conflictReason = `HRMS reported JOINED on ${row.actual_start_date}, conflicting with candidate confirmation on ${candDate}.`;
            }
          } else if (jc.candidate_claim_type === 'DID_NOT_START') {
            nextConfirmation = 'CONFLICTING';
            nextLifecycle = 'DISPUTED';
            conflictReason = `HRMS reported JOINED on ${row.actual_start_date}, conflicting with candidate DID_NOT_START claim.`;
          }

          const updatedJc = (
            await client.query(
              `UPDATE joining_cases
               SET employer_claim_type = 'CONFIRMED_STARTED',
                   employer_claimed_date = $2::date,
                   employer_claim_at = NOW(),
                   employer_evidence_ref = COALESCE(employer_evidence_ref, '[]'::jsonb) || $3::jsonb,
                   lifecycle_state = $4,
                   confirmation_level = $5,
                   actual_start_date = COALESCE($6::date, actual_start_date),
                   verified_joined_at = CASE WHEN $7 THEN COALESCE(verified_joined_at, NOW()) ELSE verified_joined_at END,
                   dispute_reason = COALESCE($8, dispute_reason),
                   dispute_opened_at = CASE WHEN $8 IS NOT NULL THEN COALESCE(dispute_opened_at, NOW()) ELSE dispute_opened_at END,
                   version = version + 1,
                   updated_at = NOW()
               WHERE id = $1
               RETURNING *`,
              [
                jc.id,
                row.actual_start_date,
                JSON.stringify([evidenceRef]),
                nextLifecycle,
                nextConfirmation,
                actualStartDate,
                verifiedJoined,
                conflictReason,
              ],
            )
          ).rows[0];

          await client.query(
            `INSERT INTO joining_events (
               joining_case_id, actor_user_id, actor_party, event_type,
               from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
               proposed_date, reason, evidence_refs_json
             )
             VALUES ($1, $2, 'EMPLOYER', 'PARTY_CONFIRMED_JOINING', $3, $4, $5, $6, $7::date, $8, $9::jsonb)`,
            [
              jc.id,
              user.id,
              prevLifecycle,
              nextLifecycle,
              prevConfirmation,
              nextConfirmation,
              row.actual_start_date,
              `ATS/HRMS import (${connector.connector_type}, ext:${row.external_id}) recorded employer joining evidence`,
              JSON.stringify([evidenceRef]),
            ],
          );

          if (verifiedJoined && actualStartDate) {
            await this.promoteApplicationAndScheduleRetentionTx(client, updatedJc, actualStartDate, user.id);
          }

          await syncCampaignAttributionTx(
            client,
            updatedJc,
            user.id,
            verifiedJoined
              ? 'ATS/HRMS employer evidence completed dual-confirmed join'
              : conflictReason
                ? 'ATS/HRMS employer evidence conflicted with candidate claim'
                : 'ATS/HRMS recorded employer-side single-party joining evidence',
          );

          await this.upsertMappingTimestampTx(client, orgId, connector.connector_type, 'JOINING_CASE', row.external_id, jc.id, row.source_updated_at!, idempHash, user.id);

          if (conflictReason) {
            return saveRecord({
              outcome: 'CONFLICT_REVIEW',
              entity_type: 'JOINING_CASE',
              internal_entity_id: jc.id,
              application_id: jc.application_id,
              joining_case_id: jc.id,
              branch_id: jc.branch_id,
              job_id: jc.job_id,
              conflict_reason: conflictReason,
            });
          }

          return saveRecord({
            outcome: 'APPLIED',
            entity_type: 'JOINING_CASE',
            internal_entity_id: jc.id,
            application_id: jc.application_id,
            joining_case_id: jc.id,
            branch_id: jc.branch_id,
            job_id: jc.job_id,
          });
        }

        if (row.joining_status === 'DID_NOT_START') {
          const hasConflict = jc.candidate_claim_type === 'CONFIRMED_STARTED';
          const nextLifecycle = hasConflict ? 'DISPUTED' : 'DID_NOT_START';
          const nextConfirmation = hasConflict
            ? 'CONFLICTING'
            : jc.candidate_claim_type === 'DID_NOT_START'
              ? 'DUAL_CONFIRMED'
              : 'SINGLE_PARTY_CONFIRMED';
          const conflictReason = hasConflict
            ? `HRMS reported DID_NOT_START, conflicting with candidate joining confirmation on ${formatDateOnly(jc.candidate_claimed_date)}.`
            : null;

          const updatedJc = (
            await client.query(
              `UPDATE joining_cases
               SET employer_claim_type = 'DID_NOT_START',
                   employer_claim_at = NOW(),
                   employer_evidence_ref = COALESCE(employer_evidence_ref, '[]'::jsonb) || $2::jsonb,
                   lifecycle_state = $3,
                   confirmation_level = $4,
                   dispute_reason = COALESCE($5, dispute_reason),
                   dispute_opened_at = CASE WHEN $5 IS NOT NULL THEN COALESCE(dispute_opened_at, NOW()) ELSE dispute_opened_at END,
                   version = version + 1,
                   updated_at = NOW()
               WHERE id = $1 RETURNING *`,
              [jc.id, JSON.stringify([evidenceRef]), nextLifecycle, nextConfirmation, conflictReason],
            )
          ).rows[0];

          await syncCampaignAttributionTx(client, updatedJc, user.id, 'ATS/HRMS reported employer DID_NOT_START');
          await this.upsertMappingTimestampTx(client, orgId, connector.connector_type, 'JOINING_CASE', row.external_id, jc.id, row.source_updated_at!, idempHash, user.id);

          return saveRecord({
            outcome: hasConflict ? 'CONFLICT_REVIEW' : 'APPLIED',
            entity_type: 'JOINING_CASE',
            internal_entity_id: jc.id,
            application_id: jc.application_id,
            joining_case_id: jc.id,
            branch_id: jc.branch_id,
            job_id: jc.job_id,
            conflict_reason: conflictReason,
          });
        }

        // DATE_CHANGED
        await client.query(
          `UPDATE joining_cases
           SET employer_claim_type = 'DATE_CHANGE_REQUESTED',
               employer_claimed_date = $2::date,
               employer_claim_at = NOW(),
               employer_evidence_ref = COALESCE(employer_evidence_ref, '[]'::jsonb) || $3::jsonb,
               lifecycle_state = 'DATE_CHANGE_REQUESTED',
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1`,
          [jc.id, row.planned_start_date, JSON.stringify([evidenceRef])],
        );
        await this.upsertMappingTimestampTx(client, orgId, connector.connector_type, 'JOINING_CASE', row.external_id, jc.id, row.source_updated_at!, idempHash, user.id);

        return saveRecord({
          outcome: 'APPLIED',
          entity_type: 'JOINING_CASE',
          internal_entity_id: jc.id,
          application_id: jc.application_id,
          joining_case_id: jc.id,
          branch_id: jc.branch_id,
          job_id: jc.job_id,
        });
      }

      // APPLICATION_STAGE sync
      const app = (
        await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [resolved.application_id])
      ).rows[0];
      if (row.stage === 'HIRED') {
        return saveRecord({
          outcome: 'CONFLICT_REVIEW',
          entity_type: 'APPLICATION',
          internal_entity_id: app.id,
          application_id: app.id,
          branch_id: resolved.branch_id,
          job_id: app.job_id,
          conflict_reason: 'Direct HIRED override via ATS stage sync is blocked by field ownership rules. Submit JOINING_UPDATE to provide employer joining evidence.',
        });
      }
      if (['HIRED', 'WITHDRAWN'].includes(app.status)) {
        return saveRecord({
          outcome: 'CONFLICT_REVIEW',
          entity_type: 'APPLICATION',
          internal_entity_id: app.id,
          application_id: app.id,
          branch_id: resolved.branch_id,
          job_id: app.job_id,
          conflict_reason: `Cannot overwrite terminal application status ${app.status} with ATS stage ${row.stage}.`,
        });
      }
      const allowedStages = ['IN_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFERED', 'REJECTED'];
      if (!allowedStages.includes(row.stage!)) {
        return saveRecord({
          outcome: 'FAILED',
          entity_type: 'APPLICATION',
          internal_entity_id: app.id,
          application_id: app.id,
          branch_id: resolved.branch_id,
          job_id: app.job_id,
          error_code: 'UNSUPPORTED_ATS_STAGE',
          error_message: `Stage ${row.stage} is not allowed via ATS stage sync. Allowed: ${allowedStages.join(', ')}.`,
        });
      }

      await client.query(
        `UPDATE applications SET status = $2, version = version + 1, updated_at = NOW() WHERE id = $1`,
        [app.id, row.stage],
      );
      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, $3, $4, $4, 'ATS_HRMS_STAGE_SYNC')`,
        [app.id, user.id, app.status, row.stage],
      );
      await this.upsertMappingTimestampTx(client, orgId, connector.connector_type, 'APPLICATION', row.external_id, app.id, row.source_updated_at!, idempHash, user.id);

      return saveRecord({
        outcome: 'APPLIED',
        entity_type: 'APPLICATION',
        internal_entity_id: app.id,
        application_id: app.id,
        branch_id: resolved.branch_id,
        job_id: app.job_id,
      });
    });
  }

  private async promoteApplicationAndScheduleRetentionTx(
    client: PoolClient,
    jc: any,
    actualStartDate: string,
    actorUserId: string,
  ) {
    const app = (await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [jc.application_id])).rows[0];
    if (app && app.status !== 'HIRED') {
      await client.query(
        `UPDATE applications
         SET status = 'HIRED', hired_at = COALESCE(hired_at, NOW()),
             hire_verification_provenance = 'DUAL_CONFIRMED',
             version = version + 1, updated_at = NOW()
         WHERE id = $1`,
        [app.id],
      );
      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, $3, 'HIRED', 'Verified Joined', 'JOINING_DUAL_CONFIRMED_VIA_ATS')`,
        [app.id, actorUserId, app.status],
      );
    }

    for (const day of [7, 30]) {
      const scheduledFor = addDaysToIsoDate(actualStartDate, day);
      await client.query(
        `INSERT INTO retention_checkins (joining_case_id, milestone_day, scheduled_for, status, response_state)
         VALUES ($1, $2, $3::date, 'UNKNOWN', 'PENDING')
         ON CONFLICT (joining_case_id, milestone_day) DO UPDATE
         SET scheduled_for = EXCLUDED.scheduled_for,
             response_state = CASE WHEN retention_checkins.response_state = 'CANCELLED' THEN 'PENDING' ELSE retention_checkins.response_state END,
             updated_at = NOW()`,
        [jc.id, day, scheduledFor],
      );
    }
  }

  private async upsertMappingTimestampTx(
    client: PoolClient,
    orgId: string,
    connectorType: string,
    entityType: string,
    externalId: string,
    internalId: string,
    sourceUpdatedAt: string,
    payloadHash: string,
    userId: string,
  ) {
    await client.query(
      `INSERT INTO ats_external_id_mappings (
         org_id, connector_type, entity_type, external_id, internal_id,
         last_source_updated_at, last_payload_hash, created_by
       )
       VALUES ($1, $2, $3, $4, $5::uuid, $6::timestamptz, $7, $8)
       ON CONFLICT (org_id, connector_type, entity_type, external_id) DO UPDATE
       SET internal_id = $5::uuid,
           last_source_updated_at = GREATEST(COALESCE(ats_external_id_mappings.last_source_updated_at, $6::timestamptz), $6::timestamptz),
           last_payload_hash = $7,
           updated_at = NOW()`,
      [orgId, connectorType, entityType, externalId, internalId, sourceUpdatedAt, payloadHash, userId],
    );
  }

  private detectConflictPreview(row: ParsedSyncRow, resolved: any): string | null {
    if (row.action_type === 'APPLICATION_STAGE') {
      if (row.stage === 'HIRED') {
        return 'Direct HIRED override via ATS stage sync is blocked by field ownership rules.';
      }
      if (['HIRED', 'WITHDRAWN'].includes(resolved.application_status)) {
        return `Cannot overwrite terminal application status ${resolved.application_status}.`;
      }
    }
    if (row.action_type === 'JOINING_UPDATE') {
      if (['WITHDRAWN', 'CANCELLED'].includes(resolved.lifecycle_state)) {
        return `Cannot apply HRMS ${row.joining_status} to ${resolved.lifecycle_state} joining case.`;
      }
      if (row.joining_status === 'JOINED') {
        if (resolved.candidate_claim_type === 'DID_NOT_START') {
          return 'HRMS JOINED conflicts with candidate DID_NOT_START claim.';
        }
        if (
          resolved.candidate_claim_type === 'CONFIRMED_STARTED' &&
          formatDateOnly(resolved.candidate_claimed_date) !== row.actual_start_date
        ) {
          return `HRMS start date (${row.actual_start_date}) conflicts with candidate confirmed date (${formatDateOnly(resolved.candidate_claimed_date)}).`;
        }
      }
      if (row.joining_status === 'DID_NOT_START' && resolved.candidate_claim_type === 'CONFIRMED_STARTED') {
        return 'HRMS DID_NOT_START conflicts with candidate joining confirmation.';
      }
    }
    return null;
  }

  private async resolveTargetRecordDb(orgId: string, connectorType: string, row: ParsedSyncRow): Promise<any> {
    return this.resolveTargetRecordInternal((sql, p) => this.db.oneOrNull(sql, p), orgId, connectorType, row);
  }

  private async resolveTargetRecordTx(client: PoolClient, orgId: string, connectorType: string, row: ParsedSyncRow): Promise<any> {
    return this.resolveTargetRecordInternal(async (sql, p) => (await client.query(sql, p)).rows[0] || null, orgId, connectorType, row);
  }

  private async resolveTargetRecordInternal(
    queryOne: (sql: string, params: any[]) => Promise<any>,
    orgId: string,
    connectorType: string,
    row: ParsedSyncRow,
  ) {
    const entityType = row.action_type === 'JOINING_UPDATE' ? 'JOINING_CASE' : 'APPLICATION';
    const mapping = await queryOne(
      `SELECT * FROM ats_external_id_mappings
       WHERE org_id = $1 AND connector_type = $2 AND entity_type = $3 AND external_id = $4`,
      [orgId, connectorType, entityType, row.external_id],
    );

    if (entityType === 'JOINING_CASE') {
      let jcId = row.joining_case_id || mapping?.internal_id || null;
      if (!jcId && row.application_id) {
        const byApp = await queryOne(
          `SELECT id FROM joining_cases WHERE application_id = $1 AND org_id = $2 ORDER BY created_at DESC LIMIT 1`,
          [row.application_id, orgId],
        );
        jcId = byApp?.id || null;
      }
      if (!jcId) {
        return {
          error: {
            code: 'UNMAPPED_EXTERNAL_ID',
            message: `No joining_case_id provided or external_id mapping found for '${row.external_id}'. Map external_id before retrying.`,
          },
        };
      }
      const jc = await queryOne(
        `SELECT jc.*, j.agency_grant_id, j.hiring_org_id
         FROM joining_cases jc
         JOIN jobs j ON j.id = jc.job_id
         WHERE jc.id = $1 AND jc.org_id = $2`,
        [jcId, orgId],
      );
      if (!jc) {
        return { error: { code: 'JOINING_CASE_NOT_FOUND', message: `Joining case ${jcId} not found in this organization.` } };
      }
      return {
        entity_type: 'JOINING_CASE',
        internal_id: jc.id,
        joining_case_id: jc.id,
        application_id: jc.application_id,
        branch_id: jc.branch_id,
        job_id: jc.job_id,
        agency_grant_id: jc.agency_grant_id,
        hiring_org_id: jc.hiring_org_id,
        lifecycle_state: jc.lifecycle_state,
        candidate_claim_type: jc.candidate_claim_type,
        candidate_claimed_date: jc.candidate_claimed_date,
        mapping,
      };
    }

    const appId = row.application_id || mapping?.internal_id || null;
    if (!appId) {
      return {
        error: {
          code: 'UNMAPPED_EXTERNAL_ID',
          message: `No application_id provided or external_id mapping found for '${row.external_id}'.`,
        },
      };
    }
    const app = await queryOne(
      `SELECT a.id, a.job_id, a.status, j.agency_grant_id, j.hiring_org_id,
              COALESCE(js.branch_id, (SELECT js2.branch_id FROM job_sites js2 WHERE js2.job_version_id = a.applied_job_version_id LIMIT 1)) AS branch_id
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       LEFT JOIN job_sites js ON js.id = a.site_id
       WHERE a.id = $1 AND j.org_id = $2`,
      [appId, orgId],
    );
    if (!app) {
      return { error: { code: 'APPLICATION_NOT_FOUND', message: `Application ${appId} not found in this organization.` } };
    }
    return {
      entity_type: 'APPLICATION',
      internal_id: app.id,
      application_id: app.id,
      joining_case_id: null,
      branch_id: app.branch_id,
      job_id: app.job_id,
      agency_grant_id: app.agency_grant_id,
      hiring_org_id: app.hiring_org_id,
      application_status: app.status,
      mapping,
    };
  }

  private async checkRowScopeError(
    scope: ScopedAccessContext,
    branchId: string | null,
    jobId: string | null,
    agencyGrantId: string | null,
    orgId: string,
    hiringOrgId: string | null,
  ): Promise<{ code: string; message: string } | null> {
    if (agencyGrantId) {
      const grant = await this.db.oneOrNull(
        `SELECT id FROM agency_grants WHERE id = $1 AND agency_org_id = $2 AND client_org_id = $3 AND revoked_at IS NULL AND expires_at > NOW()`,
        [agencyGrantId, orgId, hiringOrgId || orgId],
      );
      if (!grant) {
        return { code: 'AGENCY_GRANT_INACTIVE', message: 'Agency client grant is revoked or expired.' };
      }
    }
    if (!scope.isOrgOwner) {
      if (scope.allowedBranchIds !== null && branchId && !scope.allowedBranchIds.includes(branchId)) {
        return { code: 'BRANCH_ACCESS_DENIED', message: 'Your account does not have permission to sync records for this branch.' };
      }
      if (jobId && !(scope.assignedJobIds || []).includes(jobId)) {
        return { code: 'JOB_ASSIGNMENT_REQUIRED', message: 'Your account is not assigned to the job for this record.' };
      }
    }
    return null;
  }

  private async verifyInternalEntityScope(
    scope: ScopedAccessContext,
    orgId: string,
    entityType: string,
    internalId: string,
  ) {
    if (entityType === 'JOINING_CASE') {
      const jc = await this.db.oneOrNull<any>(
        `SELECT id, branch_id, job_id FROM joining_cases WHERE id = $1 AND org_id = $2`,
        [internalId, orgId],
      );
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found in organization.' });
      if (jc.branch_id) this.orgAccess.assertBranchAllowed(scope, jc.branch_id);
      return;
    }
    if (entityType === 'APPLICATION') {
      const app = await this.db.oneOrNull<any>(
        `SELECT a.id, js.branch_id FROM applications a JOIN jobs j ON j.id = a.job_id LEFT JOIN job_sites js ON js.id = a.site_id WHERE a.id = $1 AND j.org_id = $2`,
        [internalId, orgId],
      );
      if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found in organization.' });
      if (app.branch_id) this.orgAccess.assertBranchAllowed(scope, app.branch_id);
      return;
    }
    if (entityType === 'CAMPAIGN_TARGET') {
      const ct = await this.db.oneOrNull<any>(
        `SELECT id, branch_id FROM campaign_targets WHERE id = $1 AND org_id = $2`,
        [internalId, orgId],
      );
      if (!ct) throw new NotFoundException({ code: 'CAMPAIGN_TARGET_NOT_FOUND', message: 'Campaign target not found.' });
      this.orgAccess.assertBranchAllowed(scope, ct.branch_id);
      return;
    }
    const offer = await this.db.oneOrNull<any>(
      `SELECT o.id, o.branch_id FROM offers o JOIN applications a ON a.id = o.application_id JOIN jobs j ON j.id = a.job_id WHERE o.id = $1 AND j.org_id = $2`,
      [internalId, orgId],
    );
    if (!offer) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found in organization.' });
    if (offer.branch_id) this.orgAccess.assertBranchAllowed(scope, offer.branch_id);
  }

  private buildScopedRecordFilter(
    scope: ScopedAccessContext,
    _orgId: string,
    baseWhere: string[],
    baseParams: any[],
  ) {
    const where = [...baseWhere];
    const params = [...baseParams];
    if (!scope.isOrgOwner) {
      if (scope.allowedBranchIds !== null) {
        params.push(scope.allowedBranchIds);
        where.push(`(r.branch_id IS NULL OR r.branch_id = ANY($${params.length}::uuid[]))`);
      }
      params.push(scope.assignedJobIds || []);
      where.push(`(r.job_id IS NULL OR r.job_id = ANY($${params.length}::uuid[]))`);
    }
    return { where, params };
  }
}
