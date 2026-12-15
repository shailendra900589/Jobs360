import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { IdempotencyService } from '../../common/idempotency.service';
import { OrgAccessService, OrgRole } from '../../common/org-access.service';
import { syncCampaignAttributionTx } from '../../common/campaign-attribution.helper';
import { AuthUser } from '../../common/auth.guard';

export interface EvidenceRef {
  kind: string;
  note?: string;
  ref_id?: string;
  file_id?: string;
  url?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOINING_ORG_ROLES: OrgRole[] = ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER'];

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

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sanitizeEvidenceRefs(refs: any): EvidenceRef[] {
  if (!Array.isArray(refs)) return [];
  return refs
    .filter((r) => r && typeof r === 'object' && typeof r.kind === 'string' && r.kind.trim())
    .slice(0, 10)
    .map((r) => ({
      kind: String(r.kind).trim().slice(0, 64),
      ...(r.note ? { note: String(r.note).trim().slice(0, 500) } : {}),
      ...(r.ref_id ? { ref_id: String(r.ref_id).trim().slice(0, 128) } : {}),
      ...(r.file_id && UUID_RE.test(String(r.file_id)) ? { file_id: String(r.file_id) } : {}),
      ...(r.url ? { url: String(r.url).trim().slice(0, 500) } : {}),
    }));
}

@Injectable()
export class JoiningService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  private computeQueueBucket(row: {
    lifecycle_state: string;
    confirmation_level: string;
    planned_start_date: string;
    pending_required_checklist?: number;
  }): { bucket: 'disputed' | 'pending_confirmation' | 'at_risk' | 'upcoming' | 'completed'; risk_flags: string[] } {
    const riskFlags: string[] = [];
    const today = todayIsoDate();
    const planned = formatDateOnly(row.planned_start_date) || today;
    const inThreeDays = addDaysToIsoDate(today, 3);

    if (row.lifecycle_state === 'DISPUTED' || row.confirmation_level === 'CONFLICTING') {
      riskFlags.push('CONFLICT_NEEDS_REVIEW');
      return { bucket: 'disputed', risk_flags: riskFlags };
    }

    const isTerminalDidNotStart =
      row.lifecycle_state === 'DID_NOT_START' &&
      ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_DID_NOT_START'].includes(row.confirmation_level);

    if (['JOINED', 'WITHDRAWN', 'CANCELLED'].includes(row.lifecycle_state) || isTerminalDidNotStart) {
      return { bucket: 'completed', risk_flags: riskFlags };
    }

    if (row.confirmation_level === 'SINGLE_PARTY_CONFIRMED') {
      riskFlags.push('AWAITING_SECOND_PARTY_CONFIRMATION');
      return { bucket: 'pending_confirmation', risk_flags: riskFlags };
    }

    if (planned <= today) {
      riskFlags.push('START_DATE_REACHED_UNCONFIRMED');
      return { bucket: 'pending_confirmation', risk_flags: riskFlags };
    }

    if (row.lifecycle_state === 'DATE_CHANGE_REQUESTED') {
      riskFlags.push('DATE_CHANGE_PENDING');
      return { bucket: 'at_risk', risk_flags: riskFlags };
    }

    if (planned <= inThreeDays && Number(row.pending_required_checklist || 0) > 0) {
      riskFlags.push('REQUIRED_CHECKLIST_INCOMPLETE');
      return { bucket: 'at_risk', risk_flags: riskFlags };
    }

    return { bucket: 'upcoming', risk_flags: riskFlags };
  }

  private async scheduleRetentionCheckinsTx(
    client: PoolClient,
    joiningCase: {
      id: string;
      org_id: string;
      candidate_id: string;
      assigned_owner_membership_id: string | null;
    },
    actualStartDate: string,
    actorUserId: string,
  ) {
    const milestones = [7, 30] as const;
    const createdOrUpdated: any[] = [];

    for (const day of milestones) {
      const scheduledFor = addDaysToIsoDate(actualStartDate, day);
      const res = await client.query(
        `INSERT INTO retention_checkins (joining_case_id, milestone_day, scheduled_for, status, response_state)
         VALUES ($1, $2, $3::date, 'UNKNOWN', 'PENDING')
         ON CONFLICT (joining_case_id, milestone_day) DO UPDATE
         SET scheduled_for = CASE
               WHEN retention_checkins.response_state = 'PENDING' THEN EXCLUDED.scheduled_for
               ELSE retention_checkins.scheduled_for
             END,
             response_state = CASE
               WHEN retention_checkins.response_state = 'CANCELLED' THEN 'PENDING'
               ELSE retention_checkins.response_state
             END,
             version = retention_checkins.version + 1,
             updated_at = NOW()
         RETURNING id, joining_case_id, milestone_day, TO_CHAR(scheduled_for, 'YYYY-MM-DD') AS scheduled_for,
                   status, response_state, source, version`,
        [joiningCase.id, day, scheduledFor],
      );
      createdOrUpdated.push(res.rows[0]);
    }

    await client.query(
      `INSERT INTO joining_events (
         joining_case_id, actor_user_id, actor_party, event_type,
         from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
         reason, metadata_json
       )
       VALUES ($1, $2, 'SYSTEM', 'RETENTION_SCHEDULED', 'JOINED', 'JOINED', 'DUAL_CONFIRMED', 'DUAL_CONFIRMED',
               'Day 7 and Day 30 retention check-ins scheduled from verified actual start date', $3::jsonb)`,
      [
        joiningCase.id,
        actorUserId,
        JSON.stringify({
          actual_start_date: actualStartDate,
          day7_scheduled_for: addDaysToIsoDate(actualStartDate, 7),
          day30_scheduled_for: addDaysToIsoDate(actualStartDate, 30),
        }),
      ],
    );

    await this.audit.emitOutbox(
      {
        aggregateType: 'JOINING_CASE',
        aggregateId: joiningCase.id,
        type: 'retention.checkins_scheduled',
        payload: {
          joining_case_id: joiningCase.id,
          actual_start_date: actualStartDate,
          checkins: createdOrUpdated,
        },
      },
      client,
    );

    return createdOrUpdated;
  }

  private async promoteApplicationToVerifiedHiredTx(
    client: PoolClient,
    joiningCase: {
      id: string;
      application_id: string;
      org_id: string;
      candidate_id: string;
    },
    actualStartDate: string,
    provenance: 'DUAL_CONFIRMED' | 'ADMIN_RESOLVED',
    actorUserId: string,
    reasonCode: string,
  ) {
    const appRes = await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [joiningCase.application_id]);
    const app = appRes.rows[0];
    if (!app) return;

    const prevStatus = app.status;
    await client.query(
      `UPDATE applications
       SET status = 'HIRED',
           hired_at = COALESCE($2::date::timestamptz, NOW()),
           hire_verification_provenance = $3,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1`,
      [joiningCase.application_id, actualStartDate, provenance],
    );

    await client.query(
      `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
       VALUES ($1, $2, $3, 'HIRED', 'Hired — Verified Joining', $4)`,
      [joiningCase.application_id, actorUserId, prevStatus, reasonCode],
    );

    await this.audit.emitOutbox(
      {
        aggregateType: 'APPLICATION',
        aggregateId: joiningCase.application_id,
        type: 'application.verified_hired',
        payload: {
          application_id: joiningCase.application_id,
          joining_case_id: joiningCase.id,
          actual_start_date: actualStartDate,
          hire_verification_provenance: provenance,
        },
      },
      client,
    );
  }

  private async getOwnerUserIdTx(client: PoolClient, membershipId: string | null, jobId: string): Promise<string | null> {
    if (membershipId) {
      const m = await client.query<{ user_id: string }>(`SELECT user_id FROM org_memberships WHERE id = $1`, [membershipId]);
      if (m.rows[0]) return m.rows[0].user_id;
    }
    const j = await client.query<{ creator_id: string }>(`SELECT creator_id FROM jobs WHERE id = $1`, [jobId]);
    return j.rows[0]?.creator_id ?? null;
  }

  private async fetchCaseBundle(caseId: string, includeCandidateContactForOrgId?: string | null) {
    const jc = await this.db.oneOrNull<any>(
      `SELECT jc.id, jc.application_id, jc.offer_id, jc.offer_version_no, jc.org_id, jc.hiring_org_id,
              jc.job_id, jc.candidate_id, jc.branch_id, jc.assigned_owner_membership_id,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
              TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
              jc.reporting_instructions, jc.lifecycle_state, jc.confirmation_level,
              jc.candidate_claim_type,
              TO_CHAR(jc.candidate_claimed_date, 'YYYY-MM-DD') AS candidate_claimed_date,
              jc.candidate_claim_at, jc.candidate_evidence_ref,
              jc.employer_claim_type,
              TO_CHAR(jc.employer_claimed_date, 'YYYY-MM-DD') AS employer_claimed_date,
              jc.employer_claim_at, jc.employer_evidence_ref,
              jc.dispute_reason, jc.dispute_opened_at, jc.resolved_by, jc.resolved_at,
              jc.resolution_reason, jc.verified_joined_at, jc.version, jc.created_at, jc.updated_at,
              a.status AS application_status, a.source AS application_source,
              a.hire_verification_provenance, a.hired_at,
              jv.title AS job_title, jv.title_hi AS job_title_hi,
              rt.id AS role_id, rt.label_en AS role_name, rt.label_hi AS role_name_hi,
              ho.display_name AS hiring_org_name, ho.slug AS hiring_org_slug,
              o.compensation_json AS offer_compensation_json,
              b.label AS branch_label, b.public_landmark AS branch_landmark, b.address_private AS branch_address,
              c.name AS city_name, c.name_hi AS city_name_hi,
              cp.display_name AS candidate_name, cp.headline AS candidate_headline,
              COALESCE(owner_cp.display_name, 'Hiring Owner') AS assigned_owner_name
       FROM joining_cases jc
       JOIN applications a ON a.id = jc.application_id
       JOIN offers o ON o.id = jc.offer_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN role_titles rt ON rt.id = jv.role_id
       JOIN organizations ho ON ho.id = jc.hiring_org_id
       LEFT JOIN branches b ON b.id = jc.branch_id
       LEFT JOIN cities c ON c.id = b.city_id
       JOIN candidate_profiles cp ON cp.user_id = jc.candidate_id
       LEFT JOIN org_memberships om ON om.id = jc.assigned_owner_membership_id
       LEFT JOIN candidate_profiles owner_cp ON owner_cp.user_id = om.user_id
       WHERE jc.id = $1`,
      [caseId],
    );
    if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });

    const [checklist, events, checkins] = await Promise.all([
      this.db.many(
        `SELECT * FROM joining_checklist_items WHERE joining_case_id = $1 ORDER BY position ASC, created_at ASC`,
        [caseId],
      ),
      this.db.many(
        `SELECT je.id, je.joining_case_id, je.actor_user_id, je.actor_party, je.event_type,
                je.from_lifecycle_state, je.to_lifecycle_state,
                je.from_confirmation_level, je.to_confirmation_level,
                TO_CHAR(je.proposed_date, 'YYYY-MM-DD') AS proposed_date,
                je.reason, je.evidence_refs_json, je.metadata_json, je.occurred_at,
                COALESCE(cp.display_name, 'Platform User') AS actor_name
         FROM joining_events je
         LEFT JOIN candidate_profiles cp ON cp.user_id = je.actor_user_id
         WHERE je.joining_case_id = $1
         ORDER BY je.occurred_at ASC`,
        [caseId],
      ),
      this.db.many(
        `SELECT id, joining_case_id, milestone_day,
                TO_CHAR(scheduled_for, 'YYYY-MM-DD') AS scheduled_for,
                status, response_state, source,
                candidate_status, candidate_responded_at, candidate_notes,
                employer_status, employer_responded_at, employer_notes,
                evidence_refs_json, recorded_by, recorded_at, reminder_sent_at, version, created_at, updated_at
         FROM retention_checkins
         WHERE joining_case_id = $1
         ORDER BY milestone_day ASC`,
        [caseId],
      ),
    ]);

    // Scoped candidate contact check (never leak raw PII; show masked handle ONLY if active contact grant exists)
    let scopedContact: { consent_status: string; display_masked: string | null } | undefined;
    if (includeCandidateContactForOrgId) {
      const grant = await this.db.oneOrNull(
        `SELECT id FROM contact_grants
         WHERE candidate_id = $1 AND org_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
         LIMIT 1`,
        [jc.candidate_id, includeCandidateContactForOrgId],
      );
      if (grant) {
        const ident = await this.db.oneOrNull<{ display_masked: string }>(
          `SELECT display_masked FROM user_identities WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
          [jc.candidate_id],
        );
        scopedContact = {
          consent_status: 'ACTIVE_GRANT',
          display_masked: ident?.display_masked ?? null,
        };
      } else {
        scopedContact = {
          consent_status: 'HIDDEN_UNTIL_CONSENT',
          display_masked: null,
        };
      }
    }

    const pendingReq = checklist.filter((i: any) => i.required && i.status === 'PENDING').length;
    const { bucket, risk_flags } = this.computeQueueBucket({
      lifecycle_state: jc.lifecycle_state,
      confirmation_level: jc.confirmation_level,
      planned_start_date: jc.planned_start_date,
      pending_required_checklist: pendingReq,
    });

    return {
      joining_case: {
        ...jc,
        queue_bucket: bucket,
        risk_flags,
        ...(scopedContact ? { candidate_contact: scopedContact } : {}),
      },
      checklist,
      events,
      retention_checkins: checkins,
    };
  }

  // ============================================================
  // CANDIDATE ENDPOINTS
  // ============================================================

  async listCandidateJoiningCases(user: AuthUser) {
    const rows = await this.db.many<any>(
      `SELECT jc.id, jc.application_id, jc.offer_id, jc.offer_version_no, jc.org_id, jc.hiring_org_id, jc.job_id,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
              TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
              jc.reporting_instructions, jc.lifecycle_state, jc.confirmation_level,
              jc.candidate_claim_type, TO_CHAR(jc.candidate_claimed_date, 'YYYY-MM-DD') AS candidate_claimed_date,
              jc.employer_claim_type, TO_CHAR(jc.employer_claimed_date, 'YYYY-MM-DD') AS employer_claimed_date,
              jc.dispute_reason, jc.resolution_reason, jc.verified_joined_at, jc.version, jc.updated_at,
              jv.title AS job_title, jv.title_hi AS job_title_hi,
              ho.display_name AS hiring_org_name,
              b.label AS branch_label, b.public_landmark AS branch_landmark, b.address_private AS branch_address,
              c.name AS city_name, c.name_hi AS city_name_hi,
              (SELECT COALESCE(json_agg(json_build_object(
                'id', ci.id, 'title', ci.title, 'title_hi', ci.title_hi, 'category', ci.category,
                'required', ci.required, 'owner_party', ci.owner_party, 'status', ci.status, 'notes', ci.notes
              ) ORDER BY ci.position ASC), '[]'::json)
               FROM joining_checklist_items ci WHERE ci.joining_case_id = jc.id) AS checklist,
              (SELECT COALESCE(json_agg(json_build_object(
                'id', rc.id, 'milestone_day', rc.milestone_day,
                'scheduled_for', TO_CHAR(rc.scheduled_for, 'YYYY-MM-DD'),
                'status', rc.status, 'response_state', rc.response_state, 'source', rc.source,
                'candidate_status', rc.candidate_status, 'employer_status', rc.employer_status
              ) ORDER BY rc.milestone_day ASC), '[]'::json)
               FROM retention_checkins rc WHERE rc.joining_case_id = jc.id) AS retention_checkins
       FROM joining_cases jc
       JOIN applications a ON a.id = jc.application_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN organizations ho ON ho.id = jc.hiring_org_id
       LEFT JOIN branches b ON b.id = jc.branch_id
       LEFT JOIN cities c ON c.id = b.city_id
       WHERE jc.candidate_id = $1
       ORDER BY jc.created_at DESC`,
      [user.id],
    );
    return { items: rows };
  }

  async getCandidateJoiningCaseDetail(user: AuthUser, caseId: string) {
    const ownerCheck = await this.db.oneOrNull<{ id: string }>(
      `SELECT id FROM joining_cases WHERE id = $1 AND candidate_id = $2`,
      [caseId, user.id],
    );
    if (!ownerCheck) {
      throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
    }
    return this.fetchCaseBundle(caseId, null);
  }

  async candidateUpdateChecklistItem(
    user: AuthUser,
    caseId: string,
    itemId: string,
    body: { status: 'PENDING' | 'COMPLETED'; notes?: string; evidence_file_id?: string | null },
  ) {
    if (!['PENDING', 'COMPLETED'].includes(body.status)) {
      throw new BadRequestException({ code: 'INVALID_CHECKLIST_STATUS', message: 'Status must be PENDING or COMPLETED.' });
    }
    return this.db.transaction(async (client) => {
      const jc = (
        await client.query(`SELECT * FROM joining_cases WHERE id = $1 AND candidate_id = $2 FOR UPDATE`, [caseId, user.id])
      ).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });

      const item = (
        await client.query(
          `UPDATE joining_checklist_items
           SET status = $3,
               notes = COALESCE($4, notes),
               evidence_file_id = COALESCE($5::uuid, evidence_file_id),
               completed_by = CASE WHEN $3 = 'COMPLETED' THEN $6::uuid ELSE NULL END,
               completed_at = CASE WHEN $3 = 'COMPLETED' THEN NOW() ELSE NULL END,
               updated_at = NOW()
           WHERE id = $1 AND joining_case_id = $2
           RETURNING *`,
          [itemId, caseId, body.status, body.notes ?? null, body.evidence_file_id ?? null, user.id],
        )
      ).rows[0];
      if (!item) throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           reason, metadata_json
         )
         VALUES ($1, $2, 'CANDIDATE', 'CHECKLIST_UPDATED', $3, $3, $4, $4, $5, $6::jsonb)`,
        [
          caseId,
          user.id,
          jc.lifecycle_state,
          jc.confirmation_level,
          `Checklist "${item.title}" marked ${body.status}`,
          JSON.stringify({ item_id: itemId, status: body.status }),
        ],
      );
      return item;
    });
  }

  // ============================================================
  // EMPLOYER / RECRUITER ENDPOINTS (ORG + ASSIGNED-JOB SCOPED)
  // ============================================================

  private buildFilterSql(
    orgId: string,
    isOrgOwner: boolean,
    membershipId: string,
    userId: string,
    filters: {
      branch_id?: string;
      role_id?: string;
      source?: string;
      hiring_cohort?: string;
      date_from?: string;
      date_to?: string;
    },
    tablePrefix = 'jc',
  ) {
    const params: any[] = [orgId];
    const where: string[] = [`${tablePrefix}.org_id = $1`];

    if (!isOrgOwner) {
      params.push(membershipId, userId);
      const mIdx = params.length - 1;
      const uIdx = params.length;
      where.push(
        `(${tablePrefix}.assigned_owner_membership_id = $${mIdx} OR j.creator_id = $${uIdx} OR EXISTS (SELECT 1 FROM job_assignments ja WHERE ja.job_id = j.id AND ja.membership_id = $${mIdx}))`,
      );
    }

    if (filters.branch_id && UUID_RE.test(filters.branch_id)) {
      params.push(filters.branch_id);
      where.push(`${tablePrefix}.branch_id = $${params.length}::uuid`);
    }
    if (filters.role_id && UUID_RE.test(filters.role_id)) {
      params.push(filters.role_id);
      where.push(`jv.role_id = $${params.length}::uuid`);
    }
    if (filters.source) {
      params.push(filters.source.toUpperCase());
      where.push(`a.source = $${params.length}`);
    }
    if (filters.hiring_cohort) {
      if (UUID_RE.test(filters.hiring_cohort)) {
        params.push(filters.hiring_cohort);
        where.push(`j.campaign_id = $${params.length}::uuid`);
      } else if (/^\d{4}-\d{2}$/.test(filters.hiring_cohort)) {
        params.push(filters.hiring_cohort);
        where.push(`TO_CHAR(${tablePrefix}.planned_start_date, 'YYYY-MM') = $${params.length}`);
      }
    }
    if (filters.date_from && ISO_DATE_RE.test(filters.date_from)) {
      params.push(filters.date_from);
      where.push(`${tablePrefix}.created_at >= $${params.length}::date`);
    }
    if (filters.date_to && ISO_DATE_RE.test(filters.date_to)) {
      params.push(filters.date_to);
      where.push(`${tablePrefix}.created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }

    return { params, whereSql: where.join(' AND ') };
  }

  async listOrgJoiningQueue(
    user: AuthUser,
    orgId: string,
    filters: {
      branch_id?: string;
      role_id?: string;
      source?: string;
      hiring_cohort?: string;
      date_from?: string;
      date_to?: string;
      bucket?: string;
    },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, JOINING_ORG_ROLES);
    const isOwner = ctx.roles.includes('ORG_OWNER');

    const { params, whereSql } = this.buildFilterSql(orgId, isOwner, ctx.membershipId, user.id, filters, 'jc');

    const rows = await this.db.many<any>(
      `SELECT jc.id, jc.application_id, jc.offer_id, jc.offer_version_no, jc.org_id, jc.job_id,
              jc.candidate_id, jc.branch_id, jc.assigned_owner_membership_id,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
              TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
              jc.reporting_instructions, jc.lifecycle_state, jc.confirmation_level,
              jc.candidate_claim_type, TO_CHAR(jc.candidate_claimed_date, 'YYYY-MM-DD') AS candidate_claimed_date,
              jc.employer_claim_type, TO_CHAR(jc.employer_claimed_date, 'YYYY-MM-DD') AS employer_claimed_date,
              jc.dispute_reason, jc.resolution_reason, jc.verified_joined_at, jc.version, jc.created_at, jc.updated_at,
              a.source AS application_source, a.status AS application_status, a.hire_verification_provenance,
              jv.title AS job_title, jv.title_hi AS job_title_hi,
              rt.id AS role_id, rt.label_en AS role_name, rt.label_hi AS role_name_hi,
              b.label AS branch_label, b.public_landmark AS branch_landmark,
              cp.display_name AS candidate_name, cp.headline AS candidate_headline,
              COALESCE(owner_cp.display_name, 'Hiring Owner') AS assigned_owner_name,
              camp.id AS campaign_id, camp.name AS campaign_name,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM') AS cohort_month,
              (SELECT COUNT(*)::int FROM joining_checklist_items ci WHERE ci.joining_case_id = jc.id AND ci.required = TRUE AND ci.status = 'PENDING') AS pending_required_checklist,
              EXISTS (
                SELECT 1 FROM contact_grants cg
                WHERE cg.candidate_id = jc.candidate_id AND cg.org_id = jc.org_id AND cg.revoked_at IS NULL AND cg.expires_at > NOW()
              ) AS has_active_contact_grant,
              (SELECT COALESCE(json_agg(json_build_object(
                'id', rc.id, 'milestone_day', rc.milestone_day,
                'scheduled_for', TO_CHAR(rc.scheduled_for, 'YYYY-MM-DD'),
                'status', rc.status, 'response_state', rc.response_state, 'source', rc.source,
                'candidate_status', rc.candidate_status, 'employer_status', rc.employer_status
              ) ORDER BY rc.milestone_day ASC), '[]'::json)
               FROM retention_checkins rc WHERE rc.joining_case_id = jc.id) AS retention_checkins
       FROM joining_cases jc
       JOIN applications a ON a.id = jc.application_id
       JOIN jobs j ON j.id = jc.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN role_titles rt ON rt.id = jv.role_id
       JOIN candidate_profiles cp ON cp.user_id = jc.candidate_id
       LEFT JOIN branches b ON b.id = jc.branch_id
       LEFT JOIN campaigns camp ON camp.id = j.campaign_id
       LEFT JOIN org_memberships om ON om.id = jc.assigned_owner_membership_id
       LEFT JOIN candidate_profiles owner_cp ON owner_cp.user_id = om.user_id
       WHERE ${whereSql}
       ORDER BY jc.planned_start_date ASC, jc.created_at DESC`,
      params,
    );

    const enriched = rows.map((r) => {
      const { bucket, risk_flags } = this.computeQueueBucket(r);
      return {
        ...r,
        queue_bucket: bucket,
        risk_flags,
        contact_visibility: r.has_active_contact_grant ? 'SCOPED_GRANT_ACTIVE' : 'HIDDEN_UNTIL_CONSENT',
      };
    });

    const filtered = filters.bucket ? enriched.filter((r) => r.queue_bucket === filters.bucket) : enriched;

    const grouped = {
      upcoming: enriched.filter((r) => r.queue_bucket === 'upcoming'),
      at_risk: enriched.filter((r) => r.queue_bucket === 'at_risk'),
      pending_confirmation: enriched.filter((r) => r.queue_bucket === 'pending_confirmation'),
      disputed: enriched.filter((r) => r.queue_bucket === 'disputed'),
      completed: enriched.filter((r) => r.queue_bucket === 'completed'),
    };

    return {
      scope: isOwner ? 'ORG_FULL' : 'ASSIGNED_JOBS_ONLY',
      counts: {
        upcoming: grouped.upcoming.length,
        at_risk: grouped.at_risk.length,
        pending_confirmation: grouped.pending_confirmation.length,
        disputed: grouped.disputed.length,
        completed: grouped.completed.length,
        total: enriched.length,
      },
      items: filtered,
      grouped,
    };
  }

  private async verifyRecruiterCaseScope(user: AuthUser, orgId: string, caseId: string) {
    const row = await this.db.oneOrNull<any>(
      `SELECT id, org_id, hiring_org_id, job_id, assigned_owner_membership_id
       FROM joining_cases WHERE id = $1`,
      [caseId],
    );
    if (!row) {
      throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
    }
    if (row.org_id !== orgId) {
      throw new ForbiddenException({
        code: 'CROSS_COMPANY_JOINING_ACCESS_DENIED',
        message: 'Joining case does not belong to this organization.',
      });
    }
    const { ctx } = await this.orgAccess.verifyJobAssignmentOrOwner(
      user,
      orgId,
      row.job_id,
      JOINING_ORG_ROLES,
      row.assigned_owner_membership_id,
    );
    return { ctx, caseMeta: row };
  }

  async getOrgJoiningCaseDetail(user: AuthUser, orgId: string, caseId: string) {
    await this.verifyRecruiterCaseScope(user, orgId, caseId);
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'JOINING_CASE',
      resourceId: caseId,
      action: 'JOINING_CASE_SCOPED_VIEW',
    });
    return this.fetchCaseBundle(caseId, orgId);
  }

  async updateJoiningPlan(
    user: AuthUser,
    orgId: string,
    caseId: string,
    body: {
      planned_start_date?: string;
      reporting_instructions?: string;
      branch_id?: string | null;
      assigned_owner_membership_id?: string | null;
      add_checklist_item?: { title: string; title_hi?: string; category?: string; required?: boolean; owner_party?: 'CANDIDATE' | 'EMPLOYER' | 'BOTH' };
      expected_version?: number;
    },
  ) {
    await this.verifyRecruiterCaseScope(user, orgId, caseId);
    if (body.planned_start_date && !ISO_DATE_RE.test(body.planned_start_date)) {
      throw new BadRequestException({ code: 'INVALID_DATE_FORMAT', message: 'planned_start_date must be YYYY-MM-DD.' });
    }

    return this.db.transaction(async (client) => {
      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }
      if (['JOINED', 'WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
        throw new ConflictException({ code: 'JOINING_CASE_CLOSED', message: `Cannot edit plan in ${jc.lifecycle_state} state.` });
      }

      if (body.branch_id) {
        const b = await client.query(`SELECT id FROM branches WHERE id = $1 AND org_id IN ($2, $3)`, [
          body.branch_id,
          orgId,
          jc.hiring_org_id,
        ]);
        if (!b.rows[0]) {
          throw new ForbiddenException({ code: 'INVALID_BRANCH_TENANT', message: 'Branch does not belong to hiring org.' });
        }
      }

      if (body.assigned_owner_membership_id) {
        const om = await client.query(
          `SELECT id FROM org_memberships WHERE id = $1 AND org_id = $2 AND status = 'ACTIVE'`,
          [body.assigned_owner_membership_id, orgId],
        );
        if (!om.rows[0]) {
          throw new BadRequestException({ code: 'INVALID_OWNER_MEMBERSHIP', message: 'Assigned owner must be an active member of this org.' });
        }
      }

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET planned_start_date = COALESCE($2::date, planned_start_date),
               reporting_instructions = COALESCE($3, reporting_instructions),
               branch_id = COALESCE($4::uuid, branch_id),
               assigned_owner_membership_id = COALESCE($5::uuid, assigned_owner_membership_id),
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            caseId,
            body.planned_start_date ?? null,
            body.reporting_instructions ?? null,
            body.branch_id ?? null,
            body.assigned_owner_membership_id ?? null,
          ],
        )
      ).rows[0];

      if (body.add_checklist_item?.title?.trim()) {
        const pos = (
          await client.query<{ p: number }>(`SELECT COALESCE(MAX(position), -1)::int + 1 AS p FROM joining_checklist_items WHERE joining_case_id = $1`, [caseId])
        ).rows[0].p;
        await client.query(
          `INSERT INTO joining_checklist_items (joining_case_id, title, title_hi, category, required, owner_party, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            caseId,
            body.add_checklist_item.title.trim(),
            body.add_checklist_item.title_hi || '',
            body.add_checklist_item.category || 'PRE_JOINING',
            Boolean(body.add_checklist_item.required),
            body.add_checklist_item.owner_party || 'CANDIDATE',
            pos,
          ],
        );
      }

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           proposed_date, reason, metadata_json
         )
         VALUES ($1, $2, 'EMPLOYER', 'PLAN_UPDATED', $3, $3, $4, $4, $5::date, 'Employer updated joining plan details', $6::jsonb)`,
        [
          caseId,
          user.id,
          jc.lifecycle_state,
          jc.confirmation_level,
          body.planned_start_date ?? null,
          JSON.stringify({
            branch_id: updated.branch_id,
            assigned_owner_membership_id: updated.assigned_owner_membership_id,
          }),
        ],
      );

      await this.audit.logAudit(
        { actorUserId: user.id, orgId, resourceType: 'JOINING_CASE', resourceId: caseId, action: 'JOINING_PLAN_UPDATED' },
        client,
      );

      return updated;
    });
  }

  async employerUpdateChecklistItem(
    user: AuthUser,
    orgId: string,
    caseId: string,
    itemId: string,
    body: { status: 'PENDING' | 'COMPLETED' | 'WAIVED'; notes?: string },
  ) {
    await this.verifyRecruiterCaseScope(user, orgId, caseId);
    if (!['PENDING', 'COMPLETED', 'WAIVED'].includes(body.status)) {
      throw new BadRequestException({ code: 'INVALID_CHECKLIST_STATUS', message: 'Status must be PENDING, COMPLETED, or WAIVED.' });
    }
    return this.db.transaction(async (client) => {
      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      const item = (
        await client.query(
          `UPDATE joining_checklist_items
           SET status = $3,
               notes = COALESCE($4, notes),
               completed_by = CASE WHEN $3 IN ('COMPLETED', 'WAIVED') THEN $5::uuid ELSE NULL END,
               completed_at = CASE WHEN $3 IN ('COMPLETED', 'WAIVED') THEN NOW() ELSE NULL END,
               updated_at = NOW()
           WHERE id = $1 AND joining_case_id = $2
           RETURNING *`,
          [itemId, caseId, body.status, body.notes ?? null, user.id],
        )
      ).rows[0];
      if (!item) throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           reason, metadata_json
         )
         VALUES ($1, $2, 'EMPLOYER', 'CHECKLIST_UPDATED', $3, $3, $4, $4, $5, $6::jsonb)`,
        [
          caseId,
          user.id,
          jc.lifecycle_state,
          jc.confirmation_level,
          `Employer marked checklist "${item.title}" as ${body.status}`,
          JSON.stringify({ item_id: itemId, status: body.status }),
        ],
      );
      return item;
    });
  }

  // ============================================================
  // SHARED PARTY ACTIONS (CONFIRM, PROPOSE DATE, DID NOT START, FLAG DISCREPANCY, WITHDRAW)
  // ============================================================

  async confirmJoining(
    user: AuthUser,
    caseId: string,
    party: 'CANDIDATE' | 'EMPLOYER',
    orgId: string | null,
    body: { actual_start_date: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    idempotencyKey?: string,
  ) {
    if (!body.actual_start_date || !ISO_DATE_RE.test(body.actual_start_date)) {
      throw new BadRequestException({
        code: 'INVALID_START_DATE',
        message: 'actual_start_date in YYYY-MM-DD format is required.',
      });
    }
    if (party === 'EMPLOYER') {
      await this.verifyRecruiterCaseScope(user, orgId!, caseId);
    }

    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `joining-confirm:${party}:${caseId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (party === 'CANDIDATE' && jc.candidate_id !== user.id) {
        throw new ForbiddenException({ code: 'JOINING_CASE_NOT_OWNED', message: 'You do not own this joining case.' });
      }
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }

      if (jc.lifecycle_state === 'DISPUTED' || jc.confirmation_level === 'CONFLICTING') {
        throw new ConflictException({
          code: 'JOINING_CASE_IN_DISPUTE',
          message: 'This joining case is under authorized dispute review and cannot be directly confirmed.',
        });
      }
      if (
        ['JOINED', 'WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state) ||
        (jc.lifecycle_state === 'DID_NOT_START' &&
          ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_DID_NOT_START'].includes(jc.confirmation_level))
      ) {
        throw new ConflictException({
          code: 'JOINING_CASE_CLOSED',
          message: `Joining case is already closed in ${jc.lifecycle_state} (${jc.confirmation_level}).`,
        });
      }

      const prevLifecycle = jc.lifecycle_state;
      const prevConfirmation = jc.confirmation_level;

      const otherClaimType = party === 'CANDIDATE' ? jc.employer_claim_type : jc.candidate_claim_type;
      const otherClaimDate = formatDateOnly(party === 'CANDIDATE' ? jc.employer_claimed_date : jc.candidate_claimed_date);

      let nextLifecycle = 'PLANNED';
      let nextConfirmation = 'SINGLE_PARTY_CONFIRMED';
      let actualStartDate: string | null = jc.actual_start_date ? formatDateOnly(jc.actual_start_date) : null;
      let disputeReason: string | null = null;
      let verifiedJoined = false;
      let routedToReview = false;

      if (otherClaimType === 'CONFIRMED_STARTED') {
        if (otherClaimDate === body.actual_start_date) {
          nextLifecycle = 'JOINED';
          nextConfirmation = 'DUAL_CONFIRMED';
          actualStartDate = body.actual_start_date;
          verifiedJoined = true;
        } else {
          nextLifecycle = 'DISPUTED';
          nextConfirmation = 'CONFLICTING';
          disputeReason = `Conflicting start dates: ${party === 'CANDIDATE' ? 'candidate' : 'employer'} confirmed ${body.actual_start_date} vs ${party === 'CANDIDATE' ? 'employer' : 'candidate'} confirmed ${otherClaimDate}`;
          routedToReview = true;
        }
      } else if (otherClaimType === 'DID_NOT_START') {
        nextLifecycle = 'DISPUTED';
        nextConfirmation = 'CONFLICTING';
        disputeReason = `Conflicting joining claims: ${party.toLowerCase()} confirmed started on ${body.actual_start_date}, while the other party reported DID_NOT_START`;
        routedToReview = true;
      } else if (otherClaimType === 'DATE_CHANGE_REQUESTED' && otherClaimDate && otherClaimDate !== body.actual_start_date) {
        nextLifecycle = 'DISPUTED';
        nextConfirmation = 'CONFLICTING';
        disputeReason = `Conflicting dates: ${party.toLowerCase()} confirmed started on ${body.actual_start_date} while other party requested date change to ${otherClaimDate}`;
        routedToReview = true;
      }

      const claimCols =
        party === 'CANDIDATE'
          ? `candidate_claim_type = 'CONFIRMED_STARTED', candidate_claimed_date = $2::date, candidate_claim_at = NOW(), candidate_evidence_ref = $3::jsonb`
          : `employer_claim_type = 'CONFIRMED_STARTED', employer_claimed_date = $2::date, employer_claim_at = NOW(), employer_evidence_ref = $3::jsonb`;

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET ${claimCols},
               lifecycle_state = $4,
               confirmation_level = $5,
               actual_start_date = COALESCE($6::date, actual_start_date),
               verified_joined_at = CASE WHEN $7 THEN NOW() ELSE verified_joined_at END,
               dispute_reason = COALESCE($8, dispute_reason),
               dispute_opened_at = CASE WHEN $9 THEN NOW() ELSE dispute_opened_at END,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            caseId,
            body.actual_start_date,
            JSON.stringify(evidenceRefs),
            nextLifecycle,
            nextConfirmation,
            actualStartDate,
            verifiedJoined,
            disputeReason,
            routedToReview,
          ],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           proposed_date, reason, evidence_refs_json
         )
         VALUES ($1, $2, $3, 'PARTY_CONFIRMED_JOINING', $4, $5, $6, $7, $8::date, $9, $10::jsonb)`,
        [
          caseId,
          user.id,
          party,
          prevLifecycle,
          nextLifecycle,
          prevConfirmation,
          nextConfirmation,
          body.actual_start_date,
          `${party} confirmed joining on ${body.actual_start_date}`,
          JSON.stringify(evidenceRefs),
        ],
      );

      let retentionCheckins: any[] = [];
      if (verifiedJoined && actualStartDate) {
        await this.promoteApplicationToVerifiedHiredTx(
          client,
          jc,
          actualStartDate,
          'DUAL_CONFIRMED',
          user.id,
          'JOINING_DUAL_CONFIRMED',
        );
        retentionCheckins = await this.scheduleRetentionCheckinsTx(client, jc, actualStartDate, user.id);

        await this.audit.emitOutbox(
          {
            aggregateType: 'JOINING_CASE',
            aggregateId: caseId,
            type: 'joining.dual_confirmed',
            payload: {
              joining_case_id: caseId,
              application_id: jc.application_id,
              actual_start_date: actualStartDate,
              confirmation_level: 'DUAL_CONFIRMED',
            },
          },
          client,
        );
      } else if (routedToReview) {
        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             reason, evidence_refs_json
           )
           VALUES ($1, $2, 'SYSTEM', 'ROUTED_TO_REVIEW', $3, 'DISPUTED', $4, 'CONFLICTING', $5, $6::jsonb)`,
          [caseId, user.id, prevLifecycle, prevConfirmation, disputeReason, JSON.stringify(evidenceRefs)],
        );
        await this.audit.emitOutbox(
          {
            aggregateType: 'JOINING_CASE',
            aggregateId: caseId,
            type: 'joining.disputed',
            payload: { joining_case_id: caseId, reason: disputeReason },
          },
          client,
        );
      } else {
        // Single-party confirmed — notify counterparty to confirm independently
        const counterpartyUserId =
          party === 'CANDIDATE'
            ? await this.getOwnerUserIdTx(client, jc.assigned_owner_membership_id, jc.job_id)
            : jc.candidate_id;
        if (counterpartyUserId) {
          await this.audit.createNotification(
            {
              userId: counterpartyUserId,
              eventType: 'JOINING_CONFIRMATION_NEEDED',
              eventGroup: 'JOINING',
              title: 'Joining confirmation pending your review',
              titleHi: 'जॉइनिंग पुष्टि के लिए आपकी सहमति आवश्यक है',
              body: `The other party confirmed joining for ${body.actual_start_date}. Please confirm independently or report any discrepancy.`,
              bodyHi: `दूसरे पक्ष ने ${body.actual_start_date} को जॉइनिंग की पुष्टि की है। कृपया अपनी स्वतंत्र पुष्टि दर्ज करें।`,
              dedupeKey: `joining-single-confirm:${caseId}:${party}:${updated.version}`,
              payload: { joining_case_id: caseId, confirmation_level: 'SINGLE_PARTY_CONFIRMED' },
            },
            client,
          );
        }
      }

      await syncCampaignAttributionTx(
        client,
        updated,
        user.id,
        verifiedJoined
          ? 'Dual-confirmed verified join'
          : routedToReview
            ? 'Joining confirmation conflict routed to review'
            : `${party} single-party joining confirmation`,
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: jc.org_id,
          resourceType: 'JOINING_CASE',
          resourceId: caseId,
          action: verifiedJoined ? 'JOINING_DUAL_CONFIRMED' : routedToReview ? 'JOINING_CONFLICT_ROUTED' : `JOINING_SINGLE_CONFIRMED_${party}`,
          reason: disputeReason || `Start date ${body.actual_start_date}`,
        },
        client,
      );

      const response = {
        joining_case: {
          ...updated,
          planned_start_date: formatDateOnly(updated.planned_start_date),
          actual_start_date: formatDateOnly(updated.actual_start_date),
        },
        retention_checkins: retentionCheckins,
      };
      await this.idempotency.save(client, user.id, `joining-confirm:${party}:${caseId}`, idempotencyKey, idem.requestHash, caseId, response, 200);
      return response;
    });
  }

  async proposeDateChange(
    user: AuthUser,
    caseId: string,
    party: 'CANDIDATE' | 'EMPLOYER',
    orgId: string | null,
    body: {
      proposed_start_date: string;
      reason: string;
      accept_counter?: boolean;
      evidence_refs?: EvidenceRef[];
      expected_version?: number;
    },
    idempotencyKey?: string,
  ) {
    if (!body.proposed_start_date || !ISO_DATE_RE.test(body.proposed_start_date)) {
      throw new BadRequestException({ code: 'INVALID_START_DATE', message: 'proposed_start_date (YYYY-MM-DD) is required.' });
    }
    if (!body.reason?.trim()) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A reason for the date change is required.' });
    }
    if (party === 'EMPLOYER') {
      await this.verifyRecruiterCaseScope(user, orgId!, caseId);
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `joining-date:${party}:${caseId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (party === 'CANDIDATE' && jc.candidate_id !== user.id) {
        throw new ForbiddenException({ code: 'JOINING_CASE_NOT_OWNED', message: 'You do not own this joining case.' });
      }
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }
      if (['JOINED', 'DISPUTED', 'WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
        throw new ConflictException({ code: 'JOINING_CASE_NOT_RESCHEDULABLE', message: `Cannot change date in ${jc.lifecycle_state} state.` });
      }

      const otherClaimType = party === 'CANDIDATE' ? jc.employer_claim_type : jc.candidate_claim_type;
      const otherClaimDate = formatDateOnly(party === 'CANDIDATE' ? jc.employer_claimed_date : jc.candidate_claimed_date);

      // If other party already confirmed started or did-not-start, date change triggers conflict -> review
      if (otherClaimType === 'CONFIRMED_STARTED' || otherClaimType === 'DID_NOT_START') {
        const disputeReason = `Date change to ${body.proposed_start_date} conflicts with counterparty claim (${otherClaimType})`;
        const updated = (
          await client.query(
            `UPDATE joining_cases
             SET lifecycle_state = 'DISPUTED', confirmation_level = 'CONFLICTING',
                 dispute_reason = $2, dispute_opened_at = NOW(), version = version + 1, updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [caseId, disputeReason],
          )
        ).rows[0];

        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             proposed_date, reason, evidence_refs_json
           )
           VALUES ($1, $2, $3, 'ROUTED_TO_REVIEW', $4, 'DISPUTED', $5, 'CONFLICTING', $6::date, $7, $8::jsonb)`,
          [caseId, user.id, party, jc.lifecycle_state, jc.confirmation_level, body.proposed_start_date, disputeReason, JSON.stringify(evidenceRefs)],
        );
        const resObj = { joining_case: { ...updated, planned_start_date: formatDateOnly(updated.planned_start_date) }, accepted: false, disputed: true };
        await this.idempotency.save(client, user.id, `joining-date:${party}:${caseId}`, idempotencyKey, idem.requestHash, caseId, resObj, 200);
        return resObj;
      }

      // If counterparty already proposed the EXACT same date (or accept_counter matches it), both agree -> update planned_start_date!
      const agreesWithCounter = otherClaimType === 'DATE_CHANGE_REQUESTED' && otherClaimDate === body.proposed_start_date;

      let updated: any;
      if (agreesWithCounter) {
        updated = (
          await client.query(
            `UPDATE joining_cases
             SET planned_start_date = $2::date,
                 lifecycle_state = 'PLANNED',
                 confirmation_level = 'UNCONFIRMED',
                 candidate_claim_type = NULL, candidate_claimed_date = NULL,
                 employer_claim_type = NULL, employer_claimed_date = NULL,
                 version = version + 1,
                 updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [caseId, body.proposed_start_date],
          )
        ).rows[0];

        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             proposed_date, reason, evidence_refs_json
           )
           VALUES ($1, $2, $3, 'DATE_CHANGE_ACCEPTED', $4, 'PLANNED', $5, 'UNCONFIRMED', $6::date, $7, $8::jsonb)`,
          [caseId, user.id, party, jc.lifecycle_state, jc.confirmation_level, body.proposed_start_date, body.reason.trim(), JSON.stringify(evidenceRefs)],
        );
      } else {
        const claimCols =
          party === 'CANDIDATE'
            ? `candidate_claim_type = 'DATE_CHANGE_REQUESTED', candidate_claimed_date = $2::date, candidate_claim_at = NOW(), candidate_evidence_ref = $3::jsonb`
            : `employer_claim_type = 'DATE_CHANGE_REQUESTED', employer_claimed_date = $2::date, employer_claim_at = NOW(), employer_evidence_ref = $3::jsonb`;

        updated = (
          await client.query(
            `UPDATE joining_cases
             SET ${claimCols},
                 lifecycle_state = 'DATE_CHANGE_REQUESTED',
                 version = version + 1,
                 updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [caseId, body.proposed_start_date, JSON.stringify(evidenceRefs)],
          )
        ).rows[0];

        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             proposed_date, reason, evidence_refs_json
           )
           VALUES ($1, $2, $3, 'DATE_CHANGE_PROPOSED', $4, 'DATE_CHANGE_REQUESTED', $5, $5, $6::date, $7, $8::jsonb)`,
          [caseId, user.id, party, jc.lifecycle_state, jc.confirmation_level, body.proposed_start_date, body.reason.trim(), JSON.stringify(evidenceRefs)],
        );
      }

      const counterpartyUserId =
        party === 'CANDIDATE'
          ? await this.getOwnerUserIdTx(client, jc.assigned_owner_membership_id, jc.job_id)
          : jc.candidate_id;
      if (counterpartyUserId) {
        await this.audit.createNotification(
          {
            userId: counterpartyUserId,
            eventType: agreesWithCounter ? 'JOINING_DATE_UPDATED' : 'JOINING_DATE_CHANGE_REQUESTED',
            eventGroup: 'JOINING',
            title: agreesWithCounter
              ? `Joining date updated to ${body.proposed_start_date}`
              : `Start date change requested: ${body.proposed_start_date}`,
            titleHi: agreesWithCounter
              ? `जॉइनिंग तिथि ${body.proposed_start_date} तय हुई`
              : `नई जॉइनिंग तिथि का अनुरोध: ${body.proposed_start_date}`,
            body: body.reason.trim(),
            dedupeKey: `joining-date:${caseId}:${updated.version}`,
            payload: { joining_case_id: caseId, proposed_start_date: body.proposed_start_date, accepted: agreesWithCounter },
          },
          client,
        );
      }

      const response = {
        joining_case: { ...updated, planned_start_date: formatDateOnly(updated.planned_start_date) },
        accepted: agreesWithCounter,
        disputed: false,
      };
      await this.idempotency.save(client, user.id, `joining-date:${party}:${caseId}`, idempotencyKey, idem.requestHash, caseId, response, 200);
      return response;
    });
  }

  async reportDidNotStart(
    user: AuthUser,
    caseId: string,
    party: 'CANDIDATE' | 'EMPLOYER',
    orgId: string | null,
    body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    idempotencyKey?: string,
  ) {
    if (!body.reason?.trim()) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A reason is required to report did-not-start.' });
    }
    if (party === 'EMPLOYER') {
      await this.verifyRecruiterCaseScope(user, orgId!, caseId);
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `joining-dns:${party}:${caseId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (party === 'CANDIDATE' && jc.candidate_id !== user.id) {
        throw new ForbiddenException({ code: 'JOINING_CASE_NOT_OWNED', message: 'You do not own this joining case.' });
      }
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }
      if (['JOINED', 'DISPUTED', 'WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
        throw new ConflictException({ code: 'JOINING_CASE_CLOSED', message: `Cannot report did-not-start in ${jc.lifecycle_state} state.` });
      }

      const otherClaimType = party === 'CANDIDATE' ? jc.employer_claim_type : jc.candidate_claim_type;

      let nextLifecycle = 'DID_NOT_START';
      let nextConfirmation = 'SINGLE_PARTY_CONFIRMED';
      let disputeReason: string | null = null;
      let routedToReview = false;

      if (otherClaimType === 'CONFIRMED_STARTED') {
        nextLifecycle = 'DISPUTED';
        nextConfirmation = 'CONFLICTING';
        disputeReason = `Conflicting claims: ${party.toLowerCase()} reported DID_NOT_START while counterparty confirmed started`;
        routedToReview = true;
      } else if (otherClaimType === 'DID_NOT_START') {
        nextLifecycle = 'DID_NOT_START';
        nextConfirmation = 'DUAL_CONFIRMED';
      }

      const claimCols =
        party === 'CANDIDATE'
          ? `candidate_claim_type = 'DID_NOT_START', candidate_claim_at = NOW(), candidate_evidence_ref = $2::jsonb`
          : `employer_claim_type = 'DID_NOT_START', employer_claim_at = NOW(), employer_evidence_ref = $2::jsonb`;

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET ${claimCols},
               lifecycle_state = $3,
               confirmation_level = $4,
               dispute_reason = COALESCE($5, dispute_reason),
               dispute_opened_at = CASE WHEN $6 THEN NOW() ELSE dispute_opened_at END,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId, JSON.stringify(evidenceRefs), nextLifecycle, nextConfirmation, disputeReason, routedToReview],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           reason, evidence_refs_json
         )
         VALUES ($1, $2, $3, 'DID_NOT_START_REPORTED', $4, $5, $6, $7, $8, $9::jsonb)`,
        [caseId, user.id, party, jc.lifecycle_state, nextLifecycle, jc.confirmation_level, nextConfirmation, body.reason.trim(), JSON.stringify(evidenceRefs)],
      );

      if (routedToReview) {
        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             reason, evidence_refs_json
           )
           VALUES ($1, $2, 'SYSTEM', 'ROUTED_TO_REVIEW', $3, 'DISPUTED', $4, 'CONFLICTING', $5, $6::jsonb)`,
          [caseId, user.id, jc.lifecycle_state, jc.confirmation_level, disputeReason, JSON.stringify(evidenceRefs)],
        );
        await this.audit.emitOutbox(
          {
            aggregateType: 'JOINING_CASE',
            aggregateId: caseId,
            type: 'joining.disputed',
            payload: { joining_case_id: caseId, reason: disputeReason },
          },
          client,
        );
      }

      await syncCampaignAttributionTx(
        client,
        updated,
        user.id,
        routedToReview
          ? 'Joining conflict routed to review'
          : `${party} reported did-not-start`,
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: jc.org_id,
          resourceType: 'JOINING_CASE',
          resourceId: caseId,
          action: routedToReview ? 'JOINING_CONFLICT_ROUTED' : `JOINING_DID_NOT_START_${party}`,
          reason: body.reason.trim(),
        },
        client,
      );

      const response = { joining_case: { ...updated, planned_start_date: formatDateOnly(updated.planned_start_date) } };
      await this.idempotency.save(client, user.id, `joining-dns:${party}:${caseId}`, idempotencyKey, idem.requestHash, caseId, response, 200);
      return response;
    });
  }

  async flagDiscrepancy(
    user: AuthUser,
    caseId: string,
    party: 'CANDIDATE' | 'EMPLOYER',
    orgId: string | null,
    body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    idempotencyKey?: string,
  ) {
    if (!body.reason?.trim()) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Reason is required to flag a discrepancy.' });
    }
    if (party === 'EMPLOYER') {
      await this.verifyRecruiterCaseScope(user, orgId!, caseId);
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `joining-flag:${party}:${caseId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (party === 'CANDIDATE' && jc.candidate_id !== user.id) {
        throw new ForbiddenException({ code: 'JOINING_CASE_NOT_OWNED', message: 'You do not own this joining case.' });
      }
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }
      if (['WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
        throw new ConflictException({ code: 'JOINING_CASE_CLOSED', message: `Cannot flag discrepancy in ${jc.lifecycle_state} state.` });
      }

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET lifecycle_state = 'DISPUTED',
               confirmation_level = 'CONFLICTING',
               dispute_reason = $2,
               dispute_opened_at = COALESCE(dispute_opened_at, NOW()),
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId, body.reason.trim()],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           reason, evidence_refs_json
         )
         VALUES ($1, $2, $3, 'DISCREPANCY_FLAGGED', $4, 'DISPUTED', $5, 'CONFLICTING', $6, $7::jsonb)`,
        [caseId, user.id, party, jc.lifecycle_state, jc.confirmation_level, body.reason.trim(), JSON.stringify(evidenceRefs)],
      );

      await this.audit.emitOutbox(
        {
          aggregateType: 'JOINING_CASE',
          aggregateId: caseId,
          type: 'joining.disputed',
          payload: { joining_case_id: caseId, flagged_by: party, reason: body.reason.trim() },
        },
        client,
      );

      await syncCampaignAttributionTx(
        client,
        updated,
        user.id,
        `${party} flagged joining discrepancy: ${body.reason.trim()}`,
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: jc.org_id,
          resourceType: 'JOINING_CASE',
          resourceId: caseId,
          action: `JOINING_DISCREPANCY_FLAGGED_${party}`,
          reason: body.reason.trim(),
        },
        client,
      );

      const response = { joining_case: { ...updated, planned_start_date: formatDateOnly(updated.planned_start_date) } };
      await this.idempotency.save(client, user.id, `joining-flag:${party}:${caseId}`, idempotencyKey, idem.requestHash, caseId, response, 200);
      return response;
    });
  }

  async withdrawJoiningCase(
    user: AuthUser,
    caseId: string,
    body: { reason?: string; expected_version?: number },
    idempotencyKey?: string,
  ) {
    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `joining-withdraw:${caseId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 AND candidate_id = $2 FOR UPDATE`, [caseId, user.id])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (body.expected_version != null && Number(body.expected_version) !== jc.version) {
        throw new ConflictException({ code: 'STALE_JOINING_CASE_VERSION', message: 'Joining case was modified concurrently.' });
      }
      if (jc.lifecycle_state === 'JOINED') {
        throw new ConflictException({ code: 'ALREADY_VERIFIED_JOINED', message: 'Cannot withdraw after joining is verified. Flag a discrepancy or record retention status instead.' });
      }
      if (['WITHDRAWN', 'CANCELLED'].includes(jc.lifecycle_state)) {
        throw new ConflictException({ code: 'JOINING_CASE_CLOSED', message: `Joining case is already ${jc.lifecycle_state}.` });
      }

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET lifecycle_state = 'WITHDRAWN', version = version + 1, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId],
        )
      ).rows[0];

      // Cancel any scheduled retention check-ins if they existed
      await client.query(
        `UPDATE retention_checkins SET response_state = 'CANCELLED', updated_at = NOW() WHERE joining_case_id = $1 AND response_state = 'PENDING'`,
        [caseId],
      );

      // Transition application to WITHDRAWN if still pre-hire
      const app = (await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [jc.application_id])).rows[0];
      if (app && !['HIRED', 'REJECTED', 'WITHDRAWN'].includes(app.status)) {
        await client.query(`UPDATE applications SET status = 'WITHDRAWN', version = version + 1, updated_at = NOW() WHERE id = $1`, [app.id]);
        await client.query(
          `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
           VALUES ($1, $2, $3, 'WITHDRAWN', 'Withdrawn by Candidate', 'JOINING_WITHDRAWN')`,
          [app.id, user.id, app.status],
        );
      }

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           reason
         )
         VALUES ($1, $2, 'CANDIDATE', 'CASE_WITHDRAWN', $3, 'WITHDRAWN', $4, $4, $5)`,
        [caseId, user.id, jc.lifecycle_state, jc.confirmation_level, body.reason?.trim() || 'Candidate withdrew before joining'],
      );

      await syncCampaignAttributionTx(client, updated, user.id, 'Candidate withdrew before joining');

      const response = { joining_case: { ...updated, planned_start_date: formatDateOnly(updated.planned_start_date) } };
      await this.idempotency.save(client, user.id, `joining-withdraw:${caseId}`, idempotencyKey, idem.requestHash, caseId, response, 200);
      return response;
    });
  }

  // ============================================================
  // ADMIN AUTHORIZED DISPUTE REVIEW & RESOLUTION
  // ============================================================

  async adminListJoiningCases(status?: string) {
    const items = await this.db.many<any>(
      `SELECT jc.id, jc.application_id, jc.offer_id, jc.offer_version_no, jc.org_id, jc.job_id,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
              TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
              jc.lifecycle_state, jc.confirmation_level,
              jc.candidate_claim_type, TO_CHAR(jc.candidate_claimed_date, 'YYYY-MM-DD') AS candidate_claimed_date,
              jc.employer_claim_type, TO_CHAR(jc.employer_claimed_date, 'YYYY-MM-DD') AS employer_claimed_date,
              jc.dispute_reason, jc.dispute_opened_at, jc.resolution_reason, jc.resolved_at,
              jv.title AS job_title, ho.display_name AS hiring_org_name,
              cp.display_name AS candidate_name
       FROM joining_cases jc
       JOIN applications a ON a.id = jc.application_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN organizations ho ON ho.id = jc.hiring_org_id
       JOIN candidate_profiles cp ON cp.user_id = jc.candidate_id
       WHERE ($1::text IS NULL OR jc.lifecycle_state = $1)
       ORDER BY CASE WHEN jc.lifecycle_state = 'DISPUTED' THEN 0 ELSE 1 END, jc.dispute_opened_at ASC NULLS LAST, jc.created_at DESC
       LIMIT 100`,
      [status || null],
    );
    return { items };
  }

  async adminGetJoiningCase(admin: AuthUser, caseId: string) {
    await this.audit.logAudit({
      actorUserId: admin.id,
      resourceType: 'JOINING_CASE',
      resourceId: caseId,
      action: 'ADMIN_JOINING_CASE_REVIEW_READ',
    });
    return this.fetchCaseBundle(caseId, null);
  }

  async adminResolveDispute(
    admin: AuthUser,
    caseId: string,
    body: {
      resolution: 'CONFIRMED_JOINED' | 'CONFIRMED_DID_NOT_START';
      actual_start_date?: string;
      reason: string;
      evidence_refs?: EvidenceRef[];
    },
  ) {
    if (!['PLATFORM_ADMIN', 'MODERATOR'].includes(admin.platformRole)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_DISPUTE_RESOLUTION',
        message: 'Only Platform Admin or Moderator can resolve joining disputes.',
      });
    }
    if (!['CONFIRMED_JOINED', 'CONFIRMED_DID_NOT_START'].includes(body.resolution)) {
      throw new BadRequestException({ code: 'INVALID_RESOLUTION', message: 'Resolution must be CONFIRMED_JOINED or CONFIRMED_DID_NOT_START.' });
    }
    if (!body.reason?.trim() || body.reason.trim().length < 5) {
      throw new BadRequestException({
        code: 'RESOLUTION_REASON_REQUIRED',
        message: 'A detailed audit reason (minimum 5 characters) is required to resolve a dispute.',
      });
    }
    if (body.resolution === 'CONFIRMED_JOINED' && (!body.actual_start_date || !ISO_DATE_RE.test(body.actual_start_date))) {
      throw new BadRequestException({
        code: 'ACTUAL_START_DATE_REQUIRED',
        message: 'actual_start_date (YYYY-MM-DD) is required when resolving as CONFIRMED_JOINED.',
      });
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const jc = (await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [caseId])).rows[0];
      if (!jc) throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found.' });
      if (jc.lifecycle_state !== 'DISPUTED' && jc.confirmation_level !== 'CONFLICTING') {
        throw new ConflictException({ code: 'CASE_NOT_DISPUTED', message: 'Only disputed joining cases can be resolved through dispute review.' });
      }

      const isJoined = body.resolution === 'CONFIRMED_JOINED';
      const nextLifecycle = isJoined ? 'JOINED' : 'DID_NOT_START';
      const nextConfirmation = isJoined ? 'DISPUTE_RESOLVED_JOINED' : 'DISPUTE_RESOLVED_DID_NOT_START';

      const updated = (
        await client.query(
          `UPDATE joining_cases
           SET lifecycle_state = $2,
               confirmation_level = $3,
               actual_start_date = CASE WHEN $4 THEN $5::date ELSE NULL END,
               verified_joined_at = CASE WHEN $4 THEN NOW() ELSE NULL END,
               resolved_by = $6,
               resolved_at = NOW(),
               resolution_reason = $7,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId, nextLifecycle, nextConfirmation, isJoined, body.actual_start_date ?? null, admin.id, body.reason.trim()],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO joining_events (
           joining_case_id, actor_user_id, actor_party, event_type,
           from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
           proposed_date, reason, evidence_refs_json
         )
         VALUES ($1, $2, 'ADMIN', 'DISPUTE_RESOLVED', $3, $4, $5, $6, $7::date, $8, $9::jsonb)`,
        [
          caseId,
          admin.id,
          jc.lifecycle_state,
          nextLifecycle,
          jc.confirmation_level,
          nextConfirmation,
          body.actual_start_date ?? null,
          body.reason.trim(),
          JSON.stringify(evidenceRefs),
        ],
      );

      let retentionCheckins: any[] = [];
      if (isJoined && body.actual_start_date) {
        await this.promoteApplicationToVerifiedHiredTx(
          client,
          jc,
          body.actual_start_date,
          'ADMIN_RESOLVED',
          admin.id,
          'JOINING_DISPUTE_RESOLVED_JOINED',
        );
        retentionCheckins = await this.scheduleRetentionCheckinsTx(client, jc, body.actual_start_date, admin.id);
      } else {
        await client.query(
          `UPDATE retention_checkins SET response_state = 'CANCELLED', updated_at = NOW() WHERE joining_case_id = $1 AND response_state = 'PENDING'`,
          [caseId],
        );
      }

      await syncCampaignAttributionTx(
        client,
        updated,
        admin.id,
        `Admin resolved joining dispute: ${body.resolution}`,
      );

      await this.audit.logAudit(
        {
          actorUserId: admin.id,
          orgId: jc.org_id,
          resourceType: 'JOINING_CASE',
          resourceId: caseId,
          action: `ADMIN_JOINING_DISPUTE_${body.resolution}`,
          reason: body.reason.trim(),
          metadata: { actual_start_date: body.actual_start_date ?? null, evidence_refs: evidenceRefs },
        },
        client,
      );

      await this.audit.emitOutbox(
        {
          aggregateType: 'JOINING_CASE',
          aggregateId: caseId,
          type: 'joining.dispute_resolved',
          payload: {
            joining_case_id: caseId,
            resolution: body.resolution,
            actual_start_date: body.actual_start_date ?? null,
            resolved_by: admin.id,
          },
        },
        client,
      );

      // Notify both candidate and employer owner
      await this.audit.createNotification(
        {
          userId: jc.candidate_id,
          eventType: 'JOINING_DISPUTE_RESOLVED',
          eventGroup: 'JOINING',
          title: `Joining dispute resolved: ${nextLifecycle}`,
          titleHi: `जॉइनिंग विवाद का निर्णय: ${nextLifecycle}`,
          body: body.reason.trim(),
          dedupeKey: `joining-resolved:cand:${caseId}:${updated.version}`,
          payload: { joining_case_id: caseId, resolution: body.resolution },
        },
        client,
      );
      const ownerUserId = await this.getOwnerUserIdTx(client, jc.assigned_owner_membership_id, jc.job_id);
      if (ownerUserId) {
        await this.audit.createNotification(
          {
            userId: ownerUserId,
            eventType: 'JOINING_DISPUTE_RESOLVED',
            eventGroup: 'JOINING',
            title: `Joining dispute resolved: ${nextLifecycle}`,
            titleHi: `जॉइनिंग विवाद का निर्णय: ${nextLifecycle}`,
            body: body.reason.trim(),
            dedupeKey: `joining-resolved:emp:${caseId}:${updated.version}`,
            payload: { joining_case_id: caseId, resolution: body.resolution },
          },
          client,
        );
      }

      return {
        joining_case: {
          ...updated,
          planned_start_date: formatDateOnly(updated.planned_start_date),
          actual_start_date: formatDateOnly(updated.actual_start_date),
        },
        retention_checkins: retentionCheckins,
      };
    });
  }

  // ============================================================
  // RETENTION CHECK-INS (RECORDING, CONFLICT DETECTION, REMINDERS)
  // ============================================================

  async recordRetentionCheckin(
    user: AuthUser,
    checkinId: string,
    party: 'CANDIDATE' | 'EMPLOYER',
    orgId: string | null,
    body: { status: 'ACTIVE' | 'LEFT'; notes?: string; evidence_refs?: EvidenceRef[] },
    idempotencyKey?: string,
  ) {
    if (!['ACTIVE', 'LEFT'].includes(body.status)) {
      throw new BadRequestException({ code: 'INVALID_RETENTION_STATUS', message: 'Status must be ACTIVE or LEFT.' });
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    const meta = await this.db.oneOrNull<any>(
      `SELECT rc.id, rc.joining_case_id, jc.org_id, jc.job_id, jc.candidate_id, jc.assigned_owner_membership_id
       FROM retention_checkins rc
       JOIN joining_cases jc ON jc.id = rc.joining_case_id
       WHERE rc.id = $1`,
      [checkinId],
    );
    if (!meta) throw new NotFoundException({ code: 'CHECKIN_NOT_FOUND', message: 'Retention check-in not found.' });

    if (party === 'CANDIDATE') {
      if (meta.candidate_id !== user.id) {
        throw new ForbiddenException({ code: 'CHECKIN_NOT_OWNED', message: 'Retention check-in does not belong to you.' });
      }
    } else {
      if (meta.org_id !== orgId) {
        throw new ForbiddenException({
          code: 'CROSS_COMPANY_RETENTION_ACCESS_DENIED',
          message: 'Retention check-in does not belong to this organization.',
        });
      }
      await this.orgAccess.verifyJobAssignmentOrOwner(user, orgId!, meta.job_id, JOINING_ORG_ROLES, meta.assigned_owner_membership_id);
    }

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `retention-respond:${party}:${checkinId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) return idem.response;

      const rc = (await client.query(`SELECT * FROM retention_checkins WHERE id = $1 FOR UPDATE`, [checkinId])).rows[0];
      if (rc.response_state === 'CANCELLED') {
        throw new ConflictException({ code: 'CHECKIN_CANCELLED', message: 'Retention check-in was cancelled.' });
      }

      const nextCandStatus = party === 'CANDIDATE' ? body.status : rc.candidate_status;
      const nextEmpStatus = party === 'EMPLOYER' ? body.status : rc.employer_status;

      let resolvedStatus: 'ACTIVE' | 'LEFT' | 'DISPUTED' = body.status;
      let resolvedSource: 'CANDIDATE_SELF' | 'EMPLOYER_REPORT' | 'DUAL_CONFIRMED' =
        party === 'CANDIDATE' ? 'CANDIDATE_SELF' : 'EMPLOYER_REPORT';

      if (nextCandStatus && nextEmpStatus) {
        if (nextCandStatus === nextEmpStatus) {
          resolvedStatus = nextCandStatus;
          resolvedSource = 'DUAL_CONFIRMED';
        } else {
          resolvedStatus = 'DISPUTED';
          resolvedSource = party === 'CANDIDATE' ? 'CANDIDATE_SELF' : 'EMPLOYER_REPORT';
        }
      }

      const mergedEvidence = [...(Array.isArray(rc.evidence_refs_json) ? rc.evidence_refs_json : []), ...evidenceRefs];
      const partySql =
        party === 'CANDIDATE'
          ? `candidate_status = $2, candidate_responded_at = NOW(), candidate_notes = COALESCE($3, candidate_notes)`
          : `employer_status = $2, employer_responded_at = NOW(), employer_notes = COALESCE($3, employer_notes)`;

      const updated = (
        await client.query(
          `UPDATE retention_checkins
           SET ${partySql},
               status = $4,
               response_state = 'RESPONDED',
               source = $5,
               evidence_refs_json = $6::jsonb,
               recorded_by = $7,
               recorded_at = NOW(),
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, joining_case_id, milestone_day,
                     TO_CHAR(scheduled_for, 'YYYY-MM-DD') AS scheduled_for,
                     status, response_state, source,
                     candidate_status, candidate_responded_at, candidate_notes,
                     employer_status, employer_responded_at, employer_notes,
                     evidence_refs_json, recorded_by, recorded_at, version`,
          [checkinId, body.status, body.notes ?? '', resolvedStatus, resolvedSource, JSON.stringify(mergedEvidence), user.id],
        )
      ).rows[0];

      await this.audit.emitOutbox(
        {
          aggregateType: 'RETENTION_CHECKIN',
          aggregateId: checkinId,
          type: resolvedStatus === 'DISPUTED' ? 'retention.checkin_disputed' : 'retention.checkin_recorded',
          payload: {
            checkin_id: checkinId,
            joining_case_id: meta.joining_case_id,
            milestone_day: rc.milestone_day,
            status: resolvedStatus,
            source: resolvedSource,
            actor_party: party,
          },
        },
        client,
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: meta.org_id,
          resourceType: 'RETENTION_CHECKIN',
          resourceId: checkinId,
          action: `RETENTION_DAY${rc.milestone_day}_${resolvedStatus}`,
          reason: body.notes || `Recorded by ${party}`,
          metadata: { source: resolvedSource },
        },
        client,
      );

      await this.idempotency.save(client, user.id, `retention-respond:${party}:${checkinId}`, idempotencyKey, idem.requestHash, checkinId, updated, 200);
      return updated;
    });
  }

  async adminResolveRetentionCheckin(
    admin: AuthUser,
    checkinId: string,
    body: { status: 'ACTIVE' | 'LEFT' | 'UNKNOWN'; reason: string; evidence_refs?: EvidenceRef[] },
  ) {
    if (!['PLATFORM_ADMIN', 'MODERATOR'].includes(admin.platformRole)) {
      throw new ForbiddenException({ code: 'FORBIDDEN_ADMIN', message: 'Admin or Moderator role required.' });
    }
    if (!['ACTIVE', 'LEFT', 'UNKNOWN'].includes(body.status) || !body.reason?.trim()) {
      throw new BadRequestException({ code: 'INVALID_RESOLUTION', message: 'Valid status (ACTIVE/LEFT/UNKNOWN) and reason required.' });
    }
    const evidenceRefs = sanitizeEvidenceRefs(body.evidence_refs);

    return this.db.transaction(async (client) => {
      const rc = (
        await client.query(
          `SELECT rc.*, jc.org_id FROM retention_checkins rc JOIN joining_cases jc ON jc.id = rc.joining_case_id WHERE rc.id = $1 FOR UPDATE OF rc`,
          [checkinId],
        )
      ).rows[0];
      if (!rc) throw new NotFoundException({ code: 'CHECKIN_NOT_FOUND', message: 'Retention check-in not found.' });

      const updated = (
        await client.query(
          `UPDATE retention_checkins
           SET status = $2,
               response_state = CASE WHEN $2 = 'UNKNOWN' THEN 'UNANSWERED_OVERDUE' ELSE 'RESPONDED' END,
               source = 'ADMIN_VERIFIED',
               evidence_refs_json = evidence_refs_json || $3::jsonb,
               recorded_by = $4,
               recorded_at = NOW(),
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, joining_case_id, milestone_day, TO_CHAR(scheduled_for, 'YYYY-MM-DD') AS scheduled_for,
                     status, response_state, source, recorded_by, recorded_at, version`,
          [checkinId, body.status, JSON.stringify(evidenceRefs), admin.id],
        )
      ).rows[0];

      await this.audit.logAudit(
        {
          actorUserId: admin.id,
          orgId: rc.org_id,
          resourceType: 'RETENTION_CHECKIN',
          resourceId: checkinId,
          action: `ADMIN_RETENTION_RESOLVED_${body.status}`,
          reason: body.reason.trim(),
        },
        client,
      );
      return updated;
    });
  }

  // Deduplicated retention reminders + overdue unanswered sweep (respects notification_preferences!)
  async processRetentionReminders(
    user: AuthUser,
    orgId: string,
    body?: { as_of_date?: string },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, JOINING_ORG_ROLES);
    const isOwner = ctx.roles.includes('ORG_OWNER');
    const asOfDate = body?.as_of_date && ISO_DATE_RE.test(body.as_of_date) ? body.as_of_date : todayIsoDate();

    return this.db.transaction(async (client) => {
      const scopeSql = isOwner
        ? ''
        : `AND (jc.assigned_owner_membership_id = $3 OR j.creator_id = $4 OR EXISTS (SELECT 1 FROM job_assignments ja WHERE ja.job_id = j.id AND ja.membership_id = $3))`;
      const params = isOwner ? [orgId, asOfDate] : [orgId, asOfDate, ctx.membershipId, user.id];

      // Find due check-ins that are still unanswered
      const due = (
        await client.query<any>(
          `SELECT rc.id, rc.joining_case_id, rc.milestone_day,
                  TO_CHAR(rc.scheduled_for, 'YYYY-MM-DD') AS scheduled_for,
                  rc.status, rc.response_state, rc.reminder_sent_at,
                  jc.candidate_id, jc.assigned_owner_membership_id, jc.job_id,
                  jv.title AS job_title, jv.title_hi AS job_title_hi
           FROM retention_checkins rc
           JOIN joining_cases jc ON jc.id = rc.joining_case_id
           JOIN applications a ON a.id = jc.application_id
           JOIN jobs j ON j.id = jc.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           WHERE jc.org_id = $1
             AND rc.response_state IN ('PENDING', 'UNANSWERED_OVERDUE')
             AND rc.scheduled_for <= $2::date
             ${scopeSql}
           FOR UPDATE OF rc`,
          params,
        )
      ).rows;

      let remindersSent = 0;
      let remindersDeduped = 0;
      let remindersSkippedByPreference = 0;
      let markedUnansweredUnknown = 0;

      for (const item of due) {
        // Mark overdue unanswered check-ins explicitly as UNKNOWN / UNANSWERED_OVERDUE
        if (item.scheduled_for < asOfDate && item.response_state === 'PENDING') {
          await client.query(
            `UPDATE retention_checkins
             SET status = 'UNKNOWN',
                 response_state = 'UNANSWERED_OVERDUE',
                 source = COALESCE(source, 'SYSTEM_UNANSWERED'),
                 updated_at = NOW()
             WHERE id = $1`,
            [item.id],
          );
          markedUnansweredUnknown++;
        }

        // Candidate reminder (deduplicated + respects notification_preferences for event_group='RETENTION')
        const candRes = await this.audit.createNotification(
          {
            userId: item.candidate_id,
            eventType: `RETENTION_DAY${item.milestone_day}_REMINDER`,
            eventGroup: 'RETENTION',
            title: `Day ${item.milestone_day} joining check-in: ${item.job_title}`,
            titleHi: `दिन ${item.milestone_day} फॉलो-अप चेक-इन: ${item.job_title_hi || item.job_title}`,
            body: `Quick 1-tap check-in: are you currently active in your role? Unanswered check-ins remain UNKNOWN.`,
            bodyHi: `त्वरित चेक-इन: क्या आप वर्तमान में इस नौकरी में कार्यरत हैं? उत्तर न देने पर स्थिति अज्ञात (UNKNOWN) रहेगी।`,
            dedupeKey: `retention-reminder:${item.id}:CANDIDATE:day${item.milestone_day}`,
            payload: { checkin_id: item.id, joining_case_id: item.joining_case_id, milestone_day: item.milestone_day },
          },
          client,
        );
        if (candRes.created) remindersSent++;
        else if (candRes.skipped_reason === 'NOTIFICATION_PREFERENCE_DISABLED') remindersSkippedByPreference++;
        else remindersDeduped++;

        // Employer owner reminder
        const ownerUserId = await this.getOwnerUserIdTx(client, item.assigned_owner_membership_id, item.job_id);
        if (ownerUserId) {
          const empRes = await this.audit.createNotification(
            {
              userId: ownerUserId,
              eventType: `RETENTION_DAY${item.milestone_day}_REMINDER`,
              eventGroup: 'RETENTION',
              title: `Day ${item.milestone_day} retention check-in due (${item.job_title})`,
              titleHi: `दिन ${item.milestone_day} रिटेंशन चेक-इन देय (${item.job_title_hi || item.job_title})`,
              body: `Record Day ${item.milestone_day} retention outcome (ACTIVE / LEFT) for this verified joiner.`,
              bodyHi: `इस सत्यापित जॉइनर के लिए दिन ${item.milestone_day} रिटेंशन स्थिति (ACTIVE / LEFT) दर्ज करें।`,
              dedupeKey: `retention-reminder:${item.id}:EMPLOYER:day${item.milestone_day}`,
              payload: { checkin_id: item.id, joining_case_id: item.joining_case_id, milestone_day: item.milestone_day },
            },
            client,
          );
          if (empRes.created) remindersSent++;
          else if (empRes.skipped_reason === 'NOTIFICATION_PREFERENCE_DISABLED') remindersSkippedByPreference++;
          else remindersDeduped++;
        }

        if (!item.reminder_sent_at) {
          await client.query(`UPDATE retention_checkins SET reminder_sent_at = NOW(), updated_at = NOW() WHERE id = $1`, [item.id]);
        }
      }

      return {
        as_of_date: asOfDate,
        due_evaluated: due.length,
        reminders_sent: remindersSent,
        reminders_deduped: remindersDeduped,
        reminders_skipped_by_preference: remindersSkippedByPreference,
        marked_unanswered_unknown: markedUnansweredUnknown,
      };
    });
  }

  // ============================================================
  // EMPLOYER HIRING OUTCOMES DASHBOARD (SEPARATE METRICS, COVERAGE, DENOMINATORS & DEFINITIONS)
  // ============================================================

  async getHiringOutcomesDashboard(
    user: AuthUser,
    orgId: string,
    filters: {
      branch_id?: string;
      role_id?: string;
      source?: string;
      hiring_cohort?: string;
      date_from?: string;
      date_to?: string;
    },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, JOINING_ORG_ROLES);
    const isOwner = ctx.roles.includes('ORG_OWNER');

    // Filter clause for joining_cases
    const { params, whereSql } = this.buildFilterSql(orgId, isOwner, ctx.membershipId, user.id, filters, 'jc');

    const [casesRows, legacyManualRow, filterBranches, filterRoles, filterCampaigns] = await Promise.all([
      this.db.many<any>(
        `SELECT jc.id, jc.lifecycle_state, jc.confirmation_level, jc.branch_id,
                TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
                TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
                TO_CHAR(jc.planned_start_date, 'YYYY-MM') AS cohort_month,
                a.source AS application_source,
                rt.id AS role_id, rt.label_en AS role_name, rt.label_hi AS role_name_hi,
                COALESCE(b.label, 'Unassigned Branch') AS branch_label,
                camp.id AS campaign_id, camp.name AS campaign_name,
                rc7.status AS day7_status, rc7.response_state AS day7_response_state,
                TO_CHAR(rc7.scheduled_for, 'YYYY-MM-DD') AS day7_scheduled_for,
                rc30.status AS day30_status, rc30.response_state AS day30_response_state,
                TO_CHAR(rc30.scheduled_for, 'YYYY-MM-DD') AS day30_scheduled_for
         FROM joining_cases jc
         JOIN applications a ON a.id = jc.application_id
         JOIN jobs j ON j.id = jc.job_id
         JOIN job_versions jv ON jv.id = a.applied_job_version_id
         JOIN role_titles rt ON rt.id = jv.role_id
         LEFT JOIN branches b ON b.id = jc.branch_id
         LEFT JOIN campaigns camp ON camp.id = j.campaign_id
         LEFT JOIN retention_checkins rc7 ON rc7.joining_case_id = jc.id AND rc7.milestone_day = 7 AND rc7.response_state <> 'CANCELLED'
         LEFT JOIN retention_checkins rc30 ON rc30.joining_case_id = jc.id AND rc30.milestone_day = 30 AND rc30.response_state <> 'CANCELLED'
         WHERE ${whereSql}`,
        params,
      ),
      // Historical legacy manual hires (kept strictly separate from Verified Joined!)
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
         JOIN job_versions jv ON jv.id = a.applied_job_version_id
         WHERE j.org_id = $1
           AND a.status = 'HIRED'
           AND a.hire_verification_provenance IN ('LEGACY_MANUAL', 'SINGLE_PARTY_EMPLOYER')
           AND NOT EXISTS (SELECT 1 FROM joining_cases jc WHERE jc.application_id = a.id AND jc.lifecycle_state = 'JOINED')`,
        [orgId],
      ),
      this.db.many(`SELECT id, label FROM branches WHERE org_id = $1 ORDER BY label ASC`, [orgId]),
      this.db.many(
        `SELECT DISTINCT rt.id, rt.label_en, rt.label_hi
         FROM jobs j
         JOIN job_versions jv ON jv.job_id = j.id
         JOIN role_titles rt ON rt.id = jv.role_id
         WHERE j.org_id = $1
         ORDER BY rt.label_en ASC`,
        [orgId],
      ),
      this.db.many(`SELECT id, name FROM campaigns WHERE org_id = $1 ORDER BY created_at DESC`, [orgId]),
    ]);

    const offerAccepted = casesRows.length;
    const isVerifiedJoined = (r: any) =>
      r.lifecycle_state === 'JOINED' && ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED'].includes(r.confirmation_level);

    const verifiedJoinedRows = casesRows.filter(isVerifiedJoined);
    const verifiedJoined = verifiedJoinedRows.length;
    const singlePartyConfirmed = casesRows.filter(
      (r) => !isVerifiedJoined(r) && r.confirmation_level === 'SINGLE_PARTY_CONFIRMED',
    ).length;
    const disputedCount = casesRows.filter(
      (r) => r.lifecycle_state === 'DISPUTED' || r.confirmation_level === 'CONFLICTING',
    ).length;
    const didNotStartCount = casesRows.filter((r) => r.lifecycle_state === 'DID_NOT_START').length;

    const computeRetentionBlock = (rows: any[], prefix: 'day7' | 'day30') => {
      const scheduled = rows.filter((r) => r[`${prefix}_scheduled_for`] != null);
      const answered = scheduled.filter(
        (r) => r[`${prefix}_response_state`] === 'RESPONDED' && ['ACTIVE', 'LEFT', 'DISPUTED'].includes(r[`${prefix}_status`]),
      );
      const active = scheduled.filter((r) => r[`${prefix}_status`] === 'ACTIVE').length;
      const left = scheduled.filter((r) => r[`${prefix}_status`] === 'LEFT').length;
      const disputed = scheduled.filter((r) => r[`${prefix}_status`] === 'DISPUTED').length;
      // Unanswered follow-ups are strictly treated as UNKNOWN — never counted as ACTIVE!
      const unknown = scheduled.filter((r) => r[`${prefix}_status`] === 'UNKNOWN' || r[`${prefix}_response_state`] !== 'RESPONDED').length;
      const scheduledTotal = scheduled.length;
      const answeredTotal = answered.length;

      return {
        active_count: active,
        left_count: left,
        disputed_count: disputed,
        unknown_count: unknown,
        scheduled_total: scheduledTotal,
        answered_total: answeredTotal,
        followup_coverage_pct: scheduledTotal > 0 ? Math.round((answeredTotal / scheduledTotal) * 100) : null,
        retained_of_verified_joined_pct: verifiedJoined > 0 ? Math.round((active / verifiedJoined) * 100) : null,
        retained_of_answered_pct: answeredTotal > 0 ? Math.round((active / answeredTotal) * 100) : null,
      };
    };

    const day7 = computeRetentionBlock(verifiedJoinedRows, 'day7');
    const day30 = computeRetentionBlock(verifiedJoinedRows, 'day30');

    const aggregateBreakdown = (keyFn: (r: any) => { key: string; label: string }) => {
      const map = new Map<
        string,
        {
          key: string;
          label: string;
          offer_accepted: number;
          verified_joined: number;
          day7_active: number;
          day7_answered: number;
          day30_active: number;
          day30_answered: number;
          disputed: number;
        }
      >();
      for (const r of casesRows) {
        const { key, label } = keyFn(r);
        if (!map.has(key)) {
          map.set(key, {
            key,
            label,
            offer_accepted: 0,
            verified_joined: 0,
            day7_active: 0,
            day7_answered: 0,
            day30_active: 0,
            day30_answered: 0,
            disputed: 0,
          });
        }
        const entry = map.get(key)!;
        entry.offer_accepted++;
        if (isVerifiedJoined(r)) {
          entry.verified_joined++;
          if (r.day7_status === 'ACTIVE') entry.day7_active++;
          if (r.day7_response_state === 'RESPONDED') entry.day7_answered++;
          if (r.day30_status === 'ACTIVE') entry.day30_active++;
          if (r.day30_response_state === 'RESPONDED') entry.day30_answered++;
        }
        if (r.lifecycle_state === 'DISPUTED' || r.confirmation_level === 'CONFLICTING') {
          entry.disputed++;
        }
      }
      return Array.from(map.values());
    };

    const cohortMonths = Array.from(new Set(casesRows.map((r) => r.cohort_month).filter(Boolean))).sort().reverse();

    const metricDefinitions = [
      {
        key: 'offer_accepted',
        label_en: 'Offer Accepted',
        label_hi: 'स्वीकृत ऑफर',
        definition_en: 'Count of joining cases created from candidate acceptance of the current valid offer version in the selected filter scope.',
        definition_hi: 'चयनित फ़िल्टर दायरे में वैध ऑफर संस्करण स्वीकार किए जाने पर बने जॉइनिंग केस की संख्या।',
        numerator: offerAccepted,
        denominator: offerAccepted,
        denominator_label: 'Accepted offers in scope',
      },
      {
        key: 'verified_joined',
        label_en: 'Verified Joined',
        label_hi: 'सत्यापित जॉइनिंग',
        definition_en: 'Only cases with DUAL_CONFIRMED (both candidate & employer agreed on actual start date) or DISPUTE_RESOLVED_JOINED. Excludes single-party claims and legacy manual hires.',
        definition_hi: 'केवल दोनों पक्षों द्वारा पुष्टि (DUAL_CONFIRMED) या अधिकृत विवाद समाधान के बाद सत्यापित जॉइनिंग। एकपक्षीय दावे इसमें शामिल नहीं हैं।',
        numerator: verifiedJoined,
        denominator: offerAccepted,
        denominator_label: 'Offer accepted in scope',
        rate_pct: offerAccepted > 0 ? Math.round((verifiedJoined / offerAccepted) * 100) : null,
      },
      {
        key: 'day7_retention',
        label_en: 'Day 7 Retention & Coverage',
        label_hi: 'दिन 7 रिटेंशन और कवरेज',
        definition_en: 'Day 7 ACTIVE count over Verified Joined (unanswered check-ins remain UNKNOWN and never inflate retention). Coverage = answered / scheduled Day 7 check-ins.',
        definition_hi: 'सत्यापित जॉइनिंग में से दिन 7 पर ACTIVE कर्मचारियों की संख्या। अनुत्तरित चेक-इन UNKNOWN रहते हैं।',
        numerator: day7.active_count,
        denominator: verifiedJoined,
        denominator_label: 'Verified joined in scope',
        coverage_numerator: day7.answered_total,
        coverage_denominator: day7.scheduled_total,
        rate_pct: day7.retained_of_verified_joined_pct,
        coverage_pct: day7.followup_coverage_pct,
      },
      {
        key: 'day30_retained',
        label_en: 'Day 30 Retained & Coverage',
        label_hi: 'दिन 30 रिटेंशन और कवरेज',
        definition_en: 'Day 30 ACTIVE count over Verified Joined. Unanswered check-ins are treated as UNKNOWN and reported separately via Follow-up Coverage so missing data never inflates retention.',
        definition_hi: 'सत्यापित जॉइनिंग में से दिन 30 पर ACTIVE कर्मचारियों की संख्या। अनुपस्थित डेटा को अलग फॉलो-अप कवरेज के रूप में दिखाया जाता है।',
        numerator: day30.active_count,
        denominator: verifiedJoined,
        denominator_label: 'Verified joined in scope',
        coverage_numerator: day30.answered_total,
        coverage_denominator: day30.scheduled_total,
        rate_pct: day30.retained_of_verified_joined_pct,
        coverage_pct: day30.followup_coverage_pct,
      },
    ];

    return {
      scope: isOwner ? 'ORG_FULL' : 'ASSIGNED_JOBS_ONLY',
      filters_applied: filters,
      metrics: {
        offer_accepted: offerAccepted,
        verified_joined: verifiedJoined,
        verified_join_rate_pct: offerAccepted > 0 ? Math.round((verifiedJoined / offerAccepted) * 100) : null,
        single_party_confirmed_pending: singlePartyConfirmed,
        disputed_cases: disputedCount,
        did_not_start: didNotStartCount,
        legacy_manual_hires: legacyManualRow?.cnt ?? 0,
        day7_retention: day7,
        day30_retained: day30,
      },
      metric_definitions: metricDefinitions,
      breakdowns: {
        by_branch: aggregateBreakdown((r) => ({ key: r.branch_id || 'unassigned', label: r.branch_label })),
        by_role: aggregateBreakdown((r) => ({ key: r.role_id, label: r.role_name })),
        by_source: aggregateBreakdown((r) => ({ key: r.application_source, label: r.application_source })),
        by_cohort: aggregateBreakdown((r) => ({
          key: r.campaign_id || r.cohort_month || 'unknown',
          label: r.campaign_name ? `${r.campaign_name} (${r.cohort_month})` : `Cohort ${r.cohort_month}`,
        })),
      },
      filter_options: {
        branches: filterBranches,
        roles: filterRoles,
        sources: ['DIRECT_SEARCH', 'SOURCING_INVITE', 'AGENCY', 'CAMPAIGN', 'REFERRAL'],
        cohorts: [
          ...filterCampaigns.map((c: any) => ({ id: c.id, label: `Campaign: ${c.name}` })),
          ...cohortMonths.map((m) => ({ id: m, label: `Start Month: ${m}` })),
        ],
      },
    };
  }
}
