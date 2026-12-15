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
import { OrgAccessService, OrgRole, ScopedAccessContext } from '../../common/org-access.service';
import { AuthUser } from '../../common/auth.guard';
import { deriveCampaignAttributionStatus } from '../../common/campaign-attribution.helper';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CT_READ_ROLES: OrgRole[] = ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER'];
const CT_WRITE_ROLES: OrgRole[] = ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER'];

export interface SlaConfig {
  applicant_review_hours: number;
  interview_schedule_hours: number;
  joining_confirm_hours: number;
  reminder_cooldown_hours: number;
}

export interface CapacityAssumptionsConfig {
  lookback_days: number;
  min_sample_size: number;
  override_attendance_rate: number | null;
  override_interview_to_join_rate: number | null;
}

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

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysIso(targetIso: string, baseIso: string): number {
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [by, bm, bd] = baseIso.split('-').map(Number);
  const tUtc = Date.UTC(ty, tm - 1, td);
  const bUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((tUtc - bUtc) / 86_400_000);
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function normalizeSlaConfig(raw?: Partial<SlaConfig> | null): SlaConfig {
  const clamp = (v: any, def: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(Math.max(Math.round(n), min), max);
  };
  return {
    applicant_review_hours: clamp(raw?.applicant_review_hours, 48, 1, 720),
    interview_schedule_hours: clamp(raw?.interview_schedule_hours, 48, 1, 720),
    joining_confirm_hours: clamp(raw?.joining_confirm_hours, 24, 1, 720),
    reminder_cooldown_hours: clamp(raw?.reminder_cooldown_hours, 24, 1, 168),
  };
}

function normalizeCapacityConfig(raw?: Partial<CapacityAssumptionsConfig> | null): CapacityAssumptionsConfig {
  const lookback = Number.isFinite(Number(raw?.lookback_days))
    ? Math.min(Math.max(Math.round(Number(raw?.lookback_days)), 14), 365)
    : 90;
  const minSample = Number.isFinite(Number(raw?.min_sample_size))
    ? Math.min(Math.max(Math.round(Number(raw?.min_sample_size)), 3), 500)
    : 5;
  const parseRate = (v: any): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > 1) {
      throw new BadRequestException({
        code: 'INVALID_CAPACITY_RATE',
        message: 'Override conversion/attendance rates must be between 0 (exclusive) and 1 (inclusive).',
      });
    }
    return Math.round(n * 10000) / 10000;
  };
  return {
    lookback_days: lookback,
    min_sample_size: minSample,
    override_attendance_rate: parseRate(raw?.override_attendance_rate),
    override_interview_to_join_rate: parseRate(raw?.override_interview_to_join_rate),
  };
}

function csvEscape(v: any): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

@Injectable()
export class ControlTowerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
  ) {}

  // ============================================================
  // BRANCH SCOPE MANAGEMENT (Fine-Grained Branch Permissions)
  // ============================================================

  async listMemberBranchScopes(user: AuthUser, orgId: string, membershipId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'HIRING_MANAGER']);
    const member = await this.db.oneOrNull(
      `SELECT id FROM org_memberships WHERE id = $1 AND org_id = $2`,
      [membershipId, orgId],
    );
    if (!member) {
      throw new NotFoundException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'Organization member not found.' });
    }
    const items = await this.db.many(
      `SELECT obs.membership_id, obs.branch_id, obs.granted_at, b.label AS branch_label
       FROM org_branch_scopes obs
       JOIN branches b ON b.id = obs.branch_id
       WHERE obs.membership_id = $1 AND obs.org_id = $2
       ORDER BY b.label ASC`,
      [membershipId, orgId],
    );
    return { items };
  }

  async grantMemberBranchScope(user: AuthUser, orgId: string, membershipId: string, branchId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const member = await this.db.oneOrNull(
      `SELECT id FROM org_memberships WHERE id = $1 AND org_id = $2 AND status = 'ACTIVE'`,
      [membershipId, orgId],
    );
    if (!member) {
      throw new NotFoundException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'Active organization member not found.' });
    }
    const branch = await this.db.oneOrNull(
      `SELECT id FROM branches WHERE id = $1 AND org_id = $2`,
      [branchId, orgId],
    );
    if (!branch) {
      throw new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch does not belong to this organization.' });
    }
    await this.db.query(
      `INSERT INTO org_branch_scopes (membership_id, org_id, branch_id, granted_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (membership_id, branch_id) DO NOTHING`,
      [membershipId, orgId, branchId, user.id],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORG_BRANCH_SCOPE',
      resourceId: membershipId,
      action: 'BRANCH_SCOPE_GRANTED',
      metadata: { branch_id: branchId },
    });
    return this.listMemberBranchScopes(user, orgId, membershipId);
  }

  async revokeMemberBranchScope(user: AuthUser, orgId: string, membershipId: string, branchId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    await this.db.query(
      `DELETE FROM org_branch_scopes WHERE membership_id = $1 AND org_id = $2 AND branch_id = $3`,
      [membershipId, orgId, branchId],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORG_BRANCH_SCOPE',
      resourceId: membershipId,
      action: 'BRANCH_SCOPE_REVOKED',
      metadata: { branch_id: branchId },
    });
    return this.listMemberBranchScopes(user, orgId, membershipId);
  }

  // ============================================================
  // CAMPAIGN SETUP & VERSIONED TARGETS
  // ============================================================

  async createControlTowerCampaign(
    user: AuthUser,
    orgId: string,
    body: {
      name: string;
      description?: string;
      starts_at?: string;
      ends_at?: string;
      owner_membership_id?: string;
      agency_grant_id?: string;
      hiring_org_id?: string;
      sla_config?: Partial<SlaConfig>;
      capacity_assumptions?: Partial<CapacityAssumptionsConfig>;
      targets?: Array<{
        branch_id: string;
        role_id: string;
        approved_openings: number;
        deadline_date: string;
        owner_membership_id?: string;
        status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
        reason?: string;
      }>;
    },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, CT_WRITE_ROLES);
    if (!body.name?.trim()) {
      throw new BadRequestException({ code: 'CAMPAIGN_NAME_REQUIRED', message: 'Campaign name is required.' });
    }
    const slaConfig = normalizeSlaConfig(body.sla_config);
    const capacityConfig = normalizeCapacityConfig(body.capacity_assumptions);

    let hiringOrgId = orgId;
    if (body.agency_grant_id) {
      const grant = await this.db.oneOrNull<any>(
        `SELECT * FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [body.agency_grant_id, orgId],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'AGENCY_GRANT_INACTIVE',
          message: 'Active, unrevoked agency grant is required for an agency campaign.',
        });
      }
      hiringOrgId = grant.client_org_id;
    } else if (body.hiring_org_id && body.hiring_org_id !== orgId) {
      throw new ForbiddenException({
        code: 'AGENCY_GRANT_REQUIRED',
        message: 'An active agency grant is required to run a campaign for another organization.',
      });
    }

    return this.db.transaction(async (client) => {
      const ownerMembershipId = body.owner_membership_id || scope.membershipId;
      await this.assertValidOrgMembershipTx(client, orgId, ownerMembershipId);

      const campaign = (
        await client.query(
          `INSERT INTO campaigns (
             org_id, hiring_org_id, agency_grant_id, name, description,
             owner_membership_id, starts_at, ends_at, status,
             sla_config_json, capacity_assumptions_json
           )
           VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()), $8::timestamptz, 'ACTIVE', $9::jsonb, $10::jsonb)
           RETURNING *`,
          [
            orgId,
            hiringOrgId,
            body.agency_grant_id ?? null,
            body.name.trim(),
            body.description?.trim() || '',
            ownerMembershipId,
            body.starts_at ?? null,
            body.ends_at ?? null,
            JSON.stringify(slaConfig),
            JSON.stringify(capacityConfig),
          ],
        )
      ).rows[0];

      const createdTargets: any[] = [];
      for (const t of body.targets || []) {
        const created = await this.createTargetTx(client, scope, campaign, t, user.id);
        createdTargets.push(created);
      }

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN',
          resourceId: campaign.id,
          action: 'CONTROL_TOWER_CAMPAIGN_CREATED',
          metadata: { targets_count: createdTargets.length },
        },
        client,
      );

      return { campaign, targets: createdTargets };
    });
  }

  async updateCampaignConfig(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    body: {
      name?: string;
      description?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'ARCHIVED';
      ends_at?: string | null;
      owner_membership_id?: string;
      sla_config?: Partial<SlaConfig>;
      capacity_assumptions?: Partial<CapacityAssumptionsConfig>;
    },
  ) {
    const { campaign } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);

    const nextSla = body.sla_config
      ? normalizeSlaConfig({ ...(campaign.sla_config_json || {}), ...body.sla_config })
      : normalizeSlaConfig(campaign.sla_config_json);
    const nextCap = body.capacity_assumptions
      ? normalizeCapacityConfig({ ...(campaign.capacity_assumptions_json || {}), ...body.capacity_assumptions })
      : normalizeCapacityConfig(campaign.capacity_assumptions_json);

    return this.db.transaction(async (client) => {
      if (body.owner_membership_id) {
        await this.assertValidOrgMembershipTx(client, orgId, body.owner_membership_id);
      }
      const updated = (
        await client.query(
          `UPDATE campaigns
           SET name = COALESCE($2, name),
               description = COALESCE($3, description),
               status = COALESCE($4, status),
               ends_at = CASE WHEN $5::boolean THEN $6::timestamptz ELSE ends_at END,
               owner_membership_id = COALESCE($7::uuid, owner_membership_id),
               sla_config_json = $8::jsonb,
               capacity_assumptions_json = $9::jsonb,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            campaignId,
            body.name?.trim() || null,
            body.description !== undefined ? body.description.trim() : null,
            body.status || null,
            body.ends_at !== undefined,
            body.ends_at ?? null,
            body.owner_membership_id || null,
            JSON.stringify(nextSla),
            JSON.stringify(nextCap),
          ],
        )
      ).rows[0];

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          action: 'CONTROL_TOWER_CAMPAIGN_UPDATED',
          metadata: { status: updated.status, sla_config: nextSla, capacity_assumptions: nextCap },
        },
        client,
      );
      return updated;
    });
  }

  async createTarget(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    body: {
      branch_id: string;
      role_id: string;
      approved_openings: number;
      deadline_date: string;
      owner_membership_id?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
      reason?: string;
    },
  ) {
    const { ctx, campaign } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    return this.db.transaction(async (client) => {
      const target = await this.createTargetTx(client, ctx, campaign, body, user.id);
      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN_TARGET',
          resourceId: target.id,
          action: 'CAMPAIGN_TARGET_CREATED',
          reason: body.reason?.trim() || 'Initial target v1',
          metadata: {
            campaign_id: campaignId,
            branch_id: target.branch_id,
            role_id: target.role_id,
            approved_openings: target.approved_openings,
            deadline_date: formatDateOnly(target.deadline_date),
          },
        },
        client,
      );
      return target;
    });
  }

  async reviseTarget(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    targetId: string,
    body: {
      approved_openings?: number;
      deadline_date?: string;
      owner_membership_id?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
      reason: string;
    },
  ) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    if (!body.reason?.trim() || body.reason.trim().length < 3) {
      throw new BadRequestException({
        code: 'REVISION_REASON_REQUIRED',
        message: 'A revision reason (min 3 characters) is required to revise a campaign target.',
      });
    }
    if (body.approved_openings !== undefined && (!Number.isInteger(body.approved_openings) || body.approved_openings < 0)) {
      throw new BadRequestException({
        code: 'INVALID_OPENINGS',
        message: 'approved_openings must be a non-negative integer.',
      });
    }
    if (body.deadline_date !== undefined && !ISO_DATE_RE.test(body.deadline_date)) {
      throw new BadRequestException({
        code: 'INVALID_DEADLINE_DATE',
        message: 'deadline_date must be in YYYY-MM-DD format.',
      });
    }
    if (body.status && !['DRAFT', 'ACTIVE', 'PAUSED', 'FILLED', 'CANCELLED'].includes(body.status)) {
      throw new BadRequestException({ code: 'INVALID_TARGET_STATUS', message: 'Invalid campaign target status.' });
    }

    return this.db.transaction(async (client) => {
      const existing = (
        await client.query(
          `SELECT * FROM campaign_targets WHERE id = $1 AND campaign_id = $2 AND org_id = $3 FOR UPDATE`,
          [targetId, campaignId, orgId],
        )
      ).rows[0];
      if (!existing) {
        throw new NotFoundException({ code: 'CAMPAIGN_TARGET_NOT_FOUND', message: 'Campaign target not found.' });
      }

      this.orgAccess.assertBranchAllowed(ctx, existing.branch_id);
      await this.assertTargetScopeTx(client, ctx, existing);

      const nextOwner = body.owner_membership_id ?? existing.owner_membership_id;
      if (nextOwner) {
        await this.assertValidOrgMembershipTx(client, orgId, nextOwner);
      }
      const nextOpenings = body.approved_openings ?? existing.approved_openings;
      const nextDeadline = body.deadline_date ?? formatDateOnly(existing.deadline_date)!;
      const nextStatus = body.status ?? existing.status;
      const nextVersion = existing.current_version_no + 1;

      const updated = (
        await client.query(
          `UPDATE campaign_targets
           SET approved_openings = $2,
               deadline_date = $3::date,
               owner_membership_id = $4,
               status = $5,
               current_version_no = $6,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [targetId, nextOpenings, nextDeadline, nextOwner, nextStatus, nextVersion],
        )
      ).rows[0];

      const revision = (
        await client.query(
          `INSERT INTO campaign_target_revisions (
             target_id, version_no,
             previous_approved_openings, new_approved_openings,
             previous_deadline_date, new_deadline_date,
             previous_owner_membership_id, new_owner_membership_id,
             previous_status, new_status,
             reason, actor_user_id
           )
           VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8, $9, $10, $11, $12)
           RETURNING *`,
          [
            targetId,
            nextVersion,
            existing.approved_openings,
            nextOpenings,
            formatDateOnly(existing.deadline_date),
            nextDeadline,
            existing.owner_membership_id,
            nextOwner,
            existing.status,
            nextStatus,
            body.reason.trim(),
            user.id,
          ],
        )
      ).rows[0];

      // Auto-cancel open deadline/capacity SLA tasks if target is now FILLED or CANCELLED
      if (['FILLED', 'CANCELLED'].includes(nextStatus)) {
        await client.query(
          `UPDATE campaign_sla_tasks
           SET status = 'CANCELLED',
               resolved_at = NOW(),
               resolved_by = $2,
               resolved_reason = $3,
               updated_at = NOW()
           WHERE target_id = $1 AND status = 'OPEN' AND entity_type = 'CAMPAIGN_TARGET'`,
          [targetId, user.id, `Target status changed to ${nextStatus}`],
        );
      }

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN_TARGET',
          resourceId: targetId,
          action: 'CAMPAIGN_TARGET_REVISED',
          reason: body.reason.trim(),
          metadata: {
            version_no: nextVersion,
            previous_approved_openings: existing.approved_openings,
            new_approved_openings: nextOpenings,
            previous_deadline_date: formatDateOnly(existing.deadline_date),
            new_deadline_date: nextDeadline,
            previous_status: existing.status,
            new_status: nextStatus,
          },
        },
        client,
      );

      return {
        target: { ...updated, deadline_date: formatDateOnly(updated.deadline_date) },
        revision: {
          ...revision,
          previous_deadline_date: formatDateOnly(revision.previous_deadline_date),
          new_deadline_date: formatDateOnly(revision.new_deadline_date),
        },
      };
    });
  }

  async listTargetRevisions(user: AuthUser, orgId: string, campaignId: string, targetId: string) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_READ_ROLES);
    const target = await this.db.oneOrNull<any>(
      `SELECT * FROM campaign_targets WHERE id = $1 AND campaign_id = $2 AND org_id = $3`,
      [targetId, campaignId, orgId],
    );
    if (!target) {
      throw new NotFoundException({ code: 'CAMPAIGN_TARGET_NOT_FOUND', message: 'Campaign target not found.' });
    }
    this.orgAccess.assertBranchAllowed(ctx, target.branch_id);
    await this.assertTargetScopeDb(ctx, target);

    const items = await this.db.many<any>(
      `SELECT r.*,
              TO_CHAR(r.previous_deadline_date, 'YYYY-MM-DD') AS previous_deadline_date,
              TO_CHAR(r.new_deadline_date, 'YYYY-MM-DD') AS new_deadline_date,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Recruiter') AS actor_name
       FROM campaign_target_revisions r
       JOIN users u ON u.id = r.actor_user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE r.target_id = $1
       ORDER BY r.version_no DESC`,
      [targetId],
    );
    return { items };
  }

  // ============================================================
  // EXPLICIT ATTRIBUTION & CROSS-BRANCH TRANSFER (Zero Double-Counting)
  // ============================================================

  async attributeJoiningCase(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    body: { joining_case_id: string; target_id: string; reason?: string },
  ) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    if (!body.joining_case_id || !body.target_id) {
      throw new BadRequestException({
        code: 'ATTRIBUTION_FIELDS_REQUIRED',
        message: 'joining_case_id and target_id are required.',
      });
    }

    return this.db.transaction(async (client) => {
      const target = (
        await client.query(
          `SELECT * FROM campaign_targets WHERE id = $1 AND campaign_id = $2 AND org_id = $3 FOR UPDATE`,
          [body.target_id, campaignId, orgId],
        )
      ).rows[0];
      if (!target) {
        throw new NotFoundException({ code: 'CAMPAIGN_TARGET_NOT_FOUND', message: 'Campaign target not found.' });
      }
      this.orgAccess.assertBranchAllowed(ctx, target.branch_id);
      await this.assertTargetScopeTx(client, ctx, target);

      const jc = (
        await client.query(
          `SELECT jc.*, j.campaign_id AS job_campaign_id
           FROM joining_cases jc
           JOIN jobs j ON j.id = jc.job_id
           WHERE jc.id = $1 AND jc.org_id = $2
           FOR UPDATE OF jc`,
          [body.joining_case_id, orgId],
        )
      ).rows[0];
      if (!jc) {
        throw new NotFoundException({ code: 'JOINING_CASE_NOT_FOUND', message: 'Joining case not found in this organization.' });
      }

      const existing = (
        await client.query(
          `SELECT * FROM campaign_hire_attributions WHERE joining_case_id = $1 OR application_id = $2 FOR UPDATE`,
          [jc.id, jc.application_id],
        )
      ).rows[0];
      if (existing) {
        if (existing.target_id === target.id) {
          return { attribution: existing, deduplicated: true };
        }
        throw new ConflictException({
          code: 'HIRE_ALREADY_ATTRIBUTED',
          message: 'This hire/joining case is already attributed to another campaign target. Use the transfer action to move credit without double-counting.',
        });
      }

      const status = deriveCampaignAttributionStatus(jc.lifecycle_state, jc.confirmation_level);
      const isVerified = status === 'VERIFIED_JOINED';
      const inserted = (
        await client.query(
          `INSERT INTO campaign_hire_attributions (
             joining_case_id, application_id, campaign_id, target_id, org_id,
             branch_id, role_id, attribution_status, attributed_by, verified_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10 THEN NOW() ELSE NULL END)
           RETURNING *`,
          [
            jc.id,
            jc.application_id,
            campaignId,
            target.id,
            orgId,
            target.branch_id,
            target.role_id,
            status,
            user.id,
            isVerified,
          ],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO campaign_hire_attribution_events (
           attribution_id, event_type, from_target_id, to_target_id,
           from_branch_id, to_branch_id, from_status, to_status, reason, actor_user_id
         )
         VALUES ($1, 'ATTRIBUTED', NULL, $2, NULL, $3, NULL, $4, $5, $6)`,
        [inserted.id, target.id, target.branch_id, status, body.reason?.trim() || 'Manual campaign target attribution', user.id],
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN_HIRE_ATTRIBUTION',
          resourceId: inserted.id,
          action: 'CAMPAIGN_HIRE_ATTRIBUTED',
          reason: body.reason?.trim() || 'Explicit attribution',
          metadata: { joining_case_id: jc.id, target_id: target.id },
        },
        client,
      );

      return { attribution: inserted, deduplicated: false };
    });
  }

  async transferAttribution(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    attributionId: string,
    body: { to_target_id: string; reason: string },
  ) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    if (!body.to_target_id || !body.reason?.trim() || body.reason.trim().length < 3) {
      throw new BadRequestException({
        code: 'TRANSFER_FIELDS_REQUIRED',
        message: 'to_target_id and a transfer reason (min 3 characters) are required.',
      });
    }

    return this.db.transaction(async (client) => {
      const attr = (
        await client.query(
          `SELECT * FROM campaign_hire_attributions
           WHERE id = $1 AND campaign_id = $2 AND org_id = $3
           FOR UPDATE`,
          [attributionId, campaignId, orgId],
        )
      ).rows[0];
      if (!attr) {
        throw new NotFoundException({ code: 'ATTRIBUTION_NOT_FOUND', message: 'Hire attribution not found in this campaign.' });
      }

      const fromTarget = (
        await client.query(`SELECT * FROM campaign_targets WHERE id = $1`, [attr.target_id])
      ).rows[0];
      const toTarget = (
        await client.query(
          `SELECT * FROM campaign_targets WHERE id = $1 AND campaign_id = $2 AND org_id = $3 FOR UPDATE`,
          [body.to_target_id, campaignId, orgId],
        )
      ).rows[0];
      if (!toTarget) {
        throw new NotFoundException({ code: 'DESTINATION_TARGET_NOT_FOUND', message: 'Destination campaign target not found.' });
      }
      if (toTarget.status === 'CANCELLED') {
        throw new ConflictException({ code: 'DESTINATION_TARGET_CANCELLED', message: 'Cannot transfer a hire to a cancelled target.' });
      }

      // Enforce branch & target permissions on BOTH source and destination!
      this.orgAccess.assertBranchAllowed(ctx, fromTarget.branch_id);
      this.orgAccess.assertBranchAllowed(ctx, toTarget.branch_id);
      await this.assertTargetScopeTx(client, ctx, fromTarget);
      await this.assertTargetScopeTx(client, ctx, toTarget);

      if (attr.target_id === toTarget.id) {
        return { attribution: attr, transferred: false };
      }

      // Re-read joining_case source of truth so status stays 100% synced during transfer
      const jc = (
        await client.query(`SELECT * FROM joining_cases WHERE id = $1 FOR UPDATE`, [attr.joining_case_id])
      ).rows[0];
      const syncedStatus = deriveCampaignAttributionStatus(jc.lifecycle_state, jc.confirmation_level);
      const isVerified = syncedStatus === 'VERIFIED_JOINED';

      const updated = (
        await client.query(
          `UPDATE campaign_hire_attributions
           SET target_id = $2,
               branch_id = $3,
               role_id = $4,
               attribution_status = $5,
               verified_at = CASE WHEN $6 THEN COALESCE(verified_at, NOW()) ELSE NULL END,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [attr.id, toTarget.id, toTarget.branch_id, toTarget.role_id, syncedStatus, isVerified],
        )
      ).rows[0];

      // Keep joining_cases.branch_id aligned with the transferred branch & record joining_events trail
      if (jc.branch_id !== toTarget.branch_id) {
        await client.query(
          `UPDATE joining_cases SET branch_id = $2, version = version + 1, updated_at = NOW() WHERE id = $1`,
          [jc.id, toTarget.branch_id],
        );
        await client.query(
          `INSERT INTO joining_events (
             joining_case_id, actor_user_id, actor_party, event_type,
             from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
             reason, metadata_json
           )
           VALUES ($1, $2, 'EMPLOYER', 'PLAN_UPDATED', $3, $3, $4, $4, $5, $6::jsonb)`,
          [
            jc.id,
            user.id,
            jc.lifecycle_state,
            jc.confirmation_level,
            `Cross-branch transfer: ${body.reason.trim()}`,
            JSON.stringify({ from_branch_id: fromTarget.branch_id, to_branch_id: toTarget.branch_id, from_target_id: fromTarget.id, to_target_id: toTarget.id }),
          ],
        );
      }

      await client.query(
        `INSERT INTO campaign_hire_attribution_events (
           attribution_id, event_type, from_target_id, to_target_id,
           from_branch_id, to_branch_id, from_status, to_status, reason, actor_user_id
         )
         VALUES ($1, 'TRANSFERRED', $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          attr.id,
          fromTarget.id,
          toTarget.id,
          fromTarget.branch_id,
          toTarget.branch_id,
          attr.attribution_status,
          syncedStatus,
          body.reason.trim(),
          user.id,
        ],
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN_HIRE_ATTRIBUTION',
          resourceId: attr.id,
          action: 'CAMPAIGN_HIRE_TRANSFERRED',
          reason: body.reason.trim(),
          metadata: {
            joining_case_id: jc.id,
            from_target_id: fromTarget.id,
            to_target_id: toTarget.id,
            from_branch_id: fromTarget.branch_id,
            to_branch_id: toTarget.branch_id,
          },
        },
        client,
      );

      return { attribution: updated, transferred: true };
    });
  }

  // ============================================================
  // CONTROL TOWER DASHBOARD (BRANCH-BY-ROLE PROGRESS + CAPACITY + RECONCILIATION)
  // ============================================================

  async getCampaignControlTower(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    filters: {
      branch_id?: string;
      role_id?: string;
      status?: string;
      include_capacity_estimates?: boolean;
      lookback_days?: number;
      min_sample_size?: number;
      as_of_date?: string;
    } = {},
  ) {
    const { ctx, campaign } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_READ_ROLES);
    if (filters.branch_id) {
      this.orgAccess.assertBranchAllowed(ctx, filters.branch_id);
    }

    const asOfDate = filters.as_of_date && ISO_DATE_RE.test(filters.as_of_date) ? filters.as_of_date : todayIsoDate();
    const includeCapacity = filters.include_capacity_estimates !== false;
    const baseCapConfig = normalizeCapacityConfig(campaign.capacity_assumptions_json);
    const capConfig = normalizeCapacityConfig({
      ...baseCapConfig,
      ...(filters.lookback_days !== undefined ? { lookback_days: filters.lookback_days } : {}),
      ...(filters.min_sample_size !== undefined ? { min_sample_size: filters.min_sample_size } : {}),
    });

    const rows = await this.computeScopedTargetRows(ctx, orgId, campaignId, {
      branch_id: filters.branch_id,
      role_id: filters.role_id,
      status: filters.status,
      asOfDate,
      includeCapacity,
      capConfig,
    });

    // Aggregate grand totals directly from visible rows so summary ALWAYS reconciles 100%
    const activeRows = rows.filter((r) => r.status !== 'CANCELLED');
    const summary = {
      targets_total: rows.length,
      active_targets: activeRows.length,
      approved_target: activeRows.reduce((s, r) => s + r.approved_target, 0),
      verified_joins: activeRows.reduce((s, r) => s + r.verified_joins, 0),
      pending_joining_confirmations: activeRows.reduce((s, r) => s + r.pending_joining_confirmations, 0),
      single_party_confirmed_joins: activeRows.reduce((s, r) => s + r.single_party_confirmed_joins, 0),
      unconfirmed_joins: activeRows.reduce((s, r) => s + r.unconfirmed_joins, 0),
      disputed_joins: activeRows.reduce((s, r) => s + r.disputed_joins, 0),
      did_not_start_count: activeRows.reduce((s, r) => s + r.did_not_start_count, 0),
      withdrawn_count: activeRows.reduce((s, r) => s + r.withdrawn_count, 0),
      remaining_hires: activeRows.reduce((s, r) => s + r.remaining_hires, 0),
      overfill_hires: activeRows.reduce((s, r) => s + r.overfill_hires, 0),
      upcoming_slot_count: activeRows.reduce((s, r) => s + r.upcoming_slots.slot_count, 0),
      upcoming_total_slot_capacity: activeRows.reduce((s, r) => s + r.upcoming_slots.total_capacity, 0),
      upcoming_booked_slots: activeRows.reduce((s, r) => s + r.upcoming_slots.booked_slots, 0),
      upcoming_open_slots: activeRows.reduce((s, r) => s + r.upcoming_slots.open_slots, 0),
      targets_met: activeRows.filter((r) => r.deadline_status === 'MET').length,
      targets_on_track: activeRows.filter((r) => r.deadline_status === 'ON_TRACK').length,
      targets_at_risk: activeRows.filter((r) => r.deadline_status === 'AT_RISK').length,
      targets_overdue: activeRows.filter((r) => r.deadline_status === 'OVERDUE').length,
      open_sla_tasks: activeRows.reduce((s, r) => s + r.open_sla_tasks, 0),
    };

    // Unattributed campaign joining cases (for complete reconciliation visibility)
    const unattributedCountRow = await this.db.oneOrNull<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM joining_cases jc
       JOIN jobs j ON j.id = jc.job_id
       LEFT JOIN campaign_hire_attributions cha ON cha.joining_case_id = jc.id
       WHERE j.campaign_id = $1 AND jc.org_id = $2 AND cha.id IS NULL
         AND jc.lifecycle_state NOT IN ('CANCELLED', 'WITHDRAWN')`,
      [campaignId, orgId],
    );

    // Distinct attributed joining cases across active targets to guarantee zero double-counting
    const activeTargetIds = activeRows.map((r) => r.id);
    const distinctCheck =
      activeTargetIds.length > 0
        ? await this.db.oneOrNull<{ distinct_verified: number; distinct_pending: number }>(
            `SELECT
               COUNT(DISTINCT cha.joining_case_id) FILTER (
                 WHERE jc.lifecycle_state = 'JOINED' AND jc.confirmation_level IN ('DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED')
               )::int AS distinct_verified,
               COUNT(DISTINCT cha.joining_case_id) FILTER (
                 WHERE jc.lifecycle_state IN ('PLANNED', 'DATE_CHANGE_REQUESTED')
               )::int AS distinct_pending
             FROM campaign_hire_attributions cha
             JOIN joining_cases jc ON jc.id = cha.joining_case_id
             WHERE cha.target_id = ANY($1::uuid[])`,
            [activeTargetIds],
          )
        : { distinct_verified: 0, distinct_pending: 0 };

    const reconciliation = {
      reconciled:
        summary.verified_joins === Number(distinctCheck?.distinct_verified || 0) &&
        summary.pending_joining_confirmations === Number(distinctCheck?.distinct_pending || 0),
      distinct_verified_joining_cases: Number(distinctCheck?.distinct_verified || 0),
      distinct_pending_joining_cases: Number(distinctCheck?.distinct_pending || 0),
      unattributed_campaign_joining_cases: Number(unattributedCountRow?.cnt || 0),
      as_of_date: asOfDate,
    };

    // Filter options scoped to allowed branches
    const branches = await this.db.many(
      `SELECT id, label, public_landmark FROM branches
       WHERE org_id = $1
         AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
       ORDER BY label ASC`,
      [campaign.hiring_org_id || orgId, ctx.allowedBranchIds],
    );
    const roles = await this.db.many(`SELECT id, label_en AS title_en, label_hi AS title_hi, label_en, label_hi FROM role_titles ORDER BY label_en ASC`);

    return {
      campaign: {
        ...campaign,
        sla_config: normalizeSlaConfig(campaign.sla_config_json),
        capacity_assumptions: capConfig,
      },
      scope: {
        is_org_owner: ctx.isOrgOwner,
        branch_restricted: ctx.allowedBranchIds !== null,
        allowed_branch_ids: ctx.allowedBranchIds,
      },
      summary,
      reconciliation,
      targets: rows,
      filter_options: { branches, roles },
    };
  }

  // ============================================================
  // TARGET DRILL-DOWN (Exact Underlying Records Reconciling to Row Totals)
  // ============================================================

  async getTargetDrilldown(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    targetId: string,
    options: { include_capacity_estimates?: boolean; as_of_date?: string } = {},
  ) {
    const { ctx, campaign } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_READ_ROLES);
    const targetRow = await this.db.oneOrNull<any>(
      `SELECT * FROM campaign_targets WHERE id = $1 AND campaign_id = $2 AND org_id = $3`,
      [targetId, campaignId, orgId],
    );
    if (!targetRow) {
      throw new NotFoundException({ code: 'CAMPAIGN_TARGET_NOT_FOUND', message: 'Campaign target not found.' });
    }
    this.orgAccess.assertBranchAllowed(ctx, targetRow.branch_id);
    await this.assertTargetScopeDb(ctx, targetRow);

    const asOfDate = options.as_of_date && ISO_DATE_RE.test(options.as_of_date) ? options.as_of_date : todayIsoDate();
    const capConfig = normalizeCapacityConfig(campaign.capacity_assumptions_json);
    const computedRows = await this.computeScopedTargetRows(ctx, orgId, campaignId, {
      target_id: targetId,
      asOfDate,
      includeCapacity: options.include_capacity_estimates !== false,
      capConfig,
    });
    const targetSummary = computedRows[0];

    // 1. Version revisions
    const revisions = await this.db.many<any>(
      `SELECT r.id, r.version_no, r.previous_approved_openings, r.new_approved_openings,
              TO_CHAR(r.previous_deadline_date, 'YYYY-MM-DD') AS previous_deadline_date,
              TO_CHAR(r.new_deadline_date, 'YYYY-MM-DD') AS new_deadline_date,
              r.previous_status, r.new_status, r.reason, r.created_at,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Recruiter') AS actor_name
       FROM campaign_target_revisions r
       JOIN users u ON u.id = r.actor_user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE r.target_id = $1
       ORDER BY r.version_no DESC`,
      [targetId],
    );

    // 2. All attributed joining cases for this target (partitioned exactly to match counts)
    const attributions = await this.db.many<any>(
      `SELECT cha.id AS attribution_id, cha.joining_case_id, cha.application_id,
              cha.attribution_status, cha.attributed_at, cha.verified_at,
              jc.lifecycle_state, jc.confirmation_level,
              TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
              TO_CHAR(jc.actual_start_date, 'YYYY-MM-DD') AS actual_start_date,
              jc.dispute_reason, jc.verified_joined_at,
              cp.display_name AS candidate_name,
              jv.title AS job_title, j.id AS job_id
       FROM campaign_hire_attributions cha
       JOIN joining_cases jc ON jc.id = cha.joining_case_id
       JOIN applications a ON a.id = jc.application_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN jobs j ON j.id = jc.job_id
       JOIN candidate_profiles cp ON cp.user_id = jc.candidate_id
       WHERE cha.target_id = $1
       ORDER BY cha.attributed_at DESC`,
      [targetId],
    );

    const verifiedJoins = attributions.filter(
      (a) => a.lifecycle_state === 'JOINED' && ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED'].includes(a.confirmation_level),
    );
    const pendingConfirmations = attributions.filter((a) =>
      ['PLANNED', 'DATE_CHANGE_REQUESTED'].includes(a.lifecycle_state),
    );
    const disputedJoins = attributions.filter(
      (a) => a.lifecycle_state === 'DISPUTED' || a.confirmation_level === 'CONFLICTING',
    );
    const otherAttributions = attributions.filter(
      (a) => !verifiedJoins.includes(a) && !pendingConfirmations.includes(a) && !disputedJoins.includes(a),
    );

    // 3. Attribution transfer & sync events touching this target
    const attributionEvents = await this.db.many<any>(
      `SELECT e.*,
              fb.label AS from_branch_label, tb.label AS to_branch_label,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'System') AS actor_name
       FROM campaign_hire_attribution_events e
       LEFT JOIN branches fb ON fb.id = e.from_branch_id
       LEFT JOIN branches tb ON tb.id = e.to_branch_id
       LEFT JOIN users u ON u.id = e.actor_user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE e.from_target_id = $1 OR e.to_target_id = $1
       ORDER BY e.occurred_at DESC
       LIMIT 50`,
      [targetId],
    );

    // 4. Linked campaign jobs for this branch & role
    const linkedJobs = await this.db.many<any>(
      `SELECT DISTINCT j.id, j.status, j.public_slug, jv.title, js.id AS site_id, js.openings AS site_openings,
              (SELECT COUNT(*)::int FROM applications a WHERE a.job_id = j.id AND (a.site_id = js.id OR a.site_id IS NULL)) AS applications_count
       FROM jobs j
       JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
       JOIN job_sites js ON js.job_version_id = jv.id AND js.branch_id = $2
       WHERE j.campaign_id = $1 AND j.org_id = $3 AND jv.role_id = $4
       ORDER BY j.id`,
      [campaignId, targetRow.branch_id, orgId, targetRow.role_id],
    );

    // 5. Upcoming interview slots for this target (reconciles 1-to-1 with targetSummary.upcoming_slots)
    const upcomingSlots = await this.db.many<any>(
      `SELECT s.id, s.job_id, s.site_id, s.start_at, s.end_at, s.timezone, s.capacity, s.mode,
              s.venue_summary, s.landmark, s.status, jv.title AS job_title,
              COUNT(ib.id) FILTER (WHERE ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED'))::int AS booked_slots,
              GREATEST(s.capacity - COUNT(ib.id) FILTER (WHERE ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED'))::int, 0)::int AS open_slots
       FROM interview_slots s
       JOIN jobs j ON j.id = s.job_id
       JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
       LEFT JOIN job_sites js ON js.id = s.site_id
       LEFT JOIN interview_bookings ib ON ib.slot_id = s.id
       WHERE j.campaign_id = $1 AND j.org_id = $2 AND jv.role_id = $3
         AND s.status = 'OPEN' AND s.end_at > NOW()
         AND (
           js.branch_id = $4
           OR (s.site_id IS NULL AND EXISTS (SELECT 1 FROM job_sites js2 WHERE js2.job_version_id = jv.id AND js2.branch_id = $4))
         )
       GROUP BY s.id, jv.title
       ORDER BY s.start_at ASC`,
      [campaignId, orgId, targetRow.role_id, targetRow.branch_id],
    );

    // 6. Open SLA tasks for this target
    const openSlaTasks = await this.db.many<any>(
      `SELECT t.*, COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Unassigned') AS assigned_recruiter_name
       FROM campaign_sla_tasks t
       LEFT JOIN org_memberships om ON om.id = t.assigned_membership_id
       LEFT JOIN users u ON u.id = om.user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE t.target_id = $1 AND t.status = 'OPEN'
       ORDER BY CASE t.priority WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END, t.due_at ASC`,
      [targetId],
    );

    // 7. Transfer destination candidates within the same campaign & permitted scope
    const transferDestinations = await this.db.many<any>(
      `SELECT ct.id, ct.branch_id, b.label AS branch_label, ct.role_id, rt.label_en AS role_title, ct.approved_openings, ct.status
       FROM campaign_targets ct
       JOIN branches b ON b.id = ct.branch_id
       JOIN role_titles rt ON rt.id = ct.role_id
       WHERE ct.campaign_id = $1 AND ct.org_id = $2 AND ct.id != $3 AND ct.status != 'CANCELLED'
         AND ($4::uuid[] IS NULL OR ct.branch_id = ANY($4::uuid[]))
       ORDER BY b.label ASC, rt.label_en ASC`,
      [campaignId, orgId, targetId, ctx.allowedBranchIds],
    );

    return {
      target: targetSummary,
      revisions,
      linked_jobs: linkedJobs,
      verified_joins: verifiedJoins,
      pending_joining_confirmations: pendingConfirmations,
      disputed_joins: disputedJoins,
      other_attributions: otherAttributions,
      upcoming_slots: upcomingSlots,
      attribution_events: attributionEvents,
      open_sla_tasks: openSlaTasks,
      transfer_destinations: transferDestinations,
      reconciliation_check: {
        verified_joins_match: verifiedJoins.length === targetSummary.verified_joins,
        pending_confirmations_match: pendingConfirmations.length === targetSummary.pending_joining_confirmations,
        disputed_joins_match: disputedJoins.length === targetSummary.disputed_joins,
        booked_slots_match: upcomingSlots.reduce((s, sl) => s + Number(sl.booked_slots), 0) === targetSummary.upcoming_slots.booked_slots,
        open_slots_match: upcomingSlots.reduce((s, sl) => s + Number(sl.open_slots), 0) === targetSummary.upcoming_slots.open_slots,
      },
    };
  }

  // ============================================================
  // CONFIGURABLE SLA ACTION QUEUE, DEDUPLICATED REMINDERS & AUTO-CANCELLATION
  // ============================================================

  async syncCampaignSlaTasks(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    options: { send_reminders?: boolean; as_of_date?: string } = {},
  ) {
    const { ctx, campaign } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    const sla = normalizeSlaConfig(campaign.sla_config_json);
    const asOfDate = options.as_of_date && ISO_DATE_RE.test(options.as_of_date) ? options.as_of_date : todayIsoDate();
    const sendReminders = options.send_reminders !== false;

    const result = await this.db.transaction(async (client) => {
      // Load campaign targets (all non-cancelled for campaign-wide SLA evaluation)
      const targets = (
        await client.query<any>(
          `SELECT ct.*, b.label AS branch_label, rt.label_en AS role_title_en, rt.label_hi AS role_title_hi
           FROM campaign_targets ct
           JOIN branches b ON b.id = ct.branch_id
           JOIN role_titles rt ON rt.id = ct.role_id
           WHERE ct.campaign_id = $1 AND ct.org_id = $2`,
          [campaignId, orgId],
        )
      ).rows;

      const targetByBranchRole = new Map<string, any>();
      for (const t of targets) {
        targetByBranchRole.set(`${t.branch_id}:${t.role_id}`, t);
      }

      // Track active SLA keys so resolved/obsolete tasks are auto-cancelled
      const activeKeys = new Set<string>();
      const desiredTasks: Array<{
        task_type: string;
        entity_type: string;
        entity_id: string;
        target_id: string | null;
        branch_id: string | null;
        job_id: string | null;
        assigned_membership_id: string | null;
        due_at: Date;
        priority: 'HIGH' | 'MEDIUM' | 'LOW';
        title: string;
        title_hi: string;
        details: Record<string, any>;
      }> = [];

      // 1. Overdue SUBMITTED applications (> applicant_review_hours)
      const overdueReviews = (
        await client.query<any>(
          `SELECT a.id, a.job_id, a.submitted_at, jv.role_id, jv.title AS job_title,
                  COALESCE(js.branch_id, (SELECT js2.branch_id FROM job_sites js2 WHERE js2.job_version_id = jv.id LIMIT 1)) AS branch_id,
                  cp.display_name AS candidate_name,
                  (SELECT ja.membership_id FROM job_assignments ja WHERE ja.job_id = j.id LIMIT 1) AS job_owner_membership_id
           FROM applications a
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
           LEFT JOIN job_sites js ON js.id = a.site_id
           WHERE j.campaign_id = $1 AND j.org_id = $2
             AND a.status = 'SUBMITTED'
             AND a.submitted_at <= NOW() - ($3 || ' hours')::interval`,
          [campaignId, orgId, String(sla.applicant_review_hours)],
        )
      ).rows;

      for (const r of overdueReviews) {
        const t = r.branch_id ? targetByBranchRole.get(`${r.branch_id}:${r.role_id}`) : null;
        const dueAt = new Date(new Date(r.submitted_at).getTime() + sla.applicant_review_hours * 3_600_000);
        const key = `APPLICANT_REVIEW_OVERDUE:APPLICATION:${r.id}`;
        activeKeys.add(key);
        desiredTasks.push({
          task_type: 'APPLICANT_REVIEW_OVERDUE',
          entity_type: 'APPLICATION',
          entity_id: r.id,
          target_id: t?.id ?? null,
          branch_id: r.branch_id ?? t?.branch_id ?? null,
          job_id: r.job_id,
          assigned_membership_id: t?.owner_membership_id ?? r.job_owner_membership_id ?? campaign.owner_membership_id ?? null,
          due_at: dueAt,
          priority: 'MEDIUM',
          title: `Review application from ${r.candidate_name} (${r.job_title})`,
          title_hi: `${r.candidate_name} के आवेदन की समीक्षा करें (${r.job_title})`,
          details: { sla_hours: sla.applicant_review_hours, candidate_name: r.candidate_name },
        });
      }

      // 2. Overdue SHORTLISTED applications without active interview booking (> interview_schedule_hours)
      const overdueInterviews = (
        await client.query<any>(
          `SELECT a.id, a.job_id, a.updated_at, jv.role_id, jv.title AS job_title,
                  COALESCE(js.branch_id, (SELECT js2.branch_id FROM job_sites js2 WHERE js2.job_version_id = jv.id LIMIT 1)) AS branch_id,
                  cp.display_name AS candidate_name,
                  (SELECT ja.membership_id FROM job_assignments ja WHERE ja.job_id = j.id LIMIT 1) AS job_owner_membership_id
           FROM applications a
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
           LEFT JOIN job_sites js ON js.id = a.site_id
           WHERE j.campaign_id = $1 AND j.org_id = $2
             AND a.status = 'SHORTLISTED'
             AND a.updated_at <= NOW() - ($3 || ' hours')::interval
             AND NOT EXISTS (
               SELECT 1 FROM interview_bookings ib
               WHERE ib.application_id = a.id AND ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED', 'COMPLETED')
             )`,
          [campaignId, orgId, String(sla.interview_schedule_hours)],
        )
      ).rows;

      for (const r of overdueInterviews) {
        const t = r.branch_id ? targetByBranchRole.get(`${r.branch_id}:${r.role_id}`) : null;
        const dueAt = new Date(new Date(r.updated_at).getTime() + sla.interview_schedule_hours * 3_600_000);
        const key = `INTERVIEW_SCHEDULING_OVERDUE:APPLICATION:${r.id}`;
        activeKeys.add(key);
        desiredTasks.push({
          task_type: 'INTERVIEW_SCHEDULING_OVERDUE',
          entity_type: 'APPLICATION',
          entity_id: r.id,
          target_id: t?.id ?? null,
          branch_id: r.branch_id ?? t?.branch_id ?? null,
          job_id: r.job_id,
          assigned_membership_id: t?.owner_membership_id ?? r.job_owner_membership_id ?? campaign.owner_membership_id ?? null,
          due_at: dueAt,
          priority: 'MEDIUM',
          title: `Schedule interview for shortlisted candidate ${r.candidate_name}`,
          title_hi: `शॉर्टलिस्ट उम्मीदवार ${r.candidate_name} के लिए इंटरव्यू शेड्यूल करें`,
          details: { sla_hours: sla.interview_schedule_hours, candidate_name: r.candidate_name },
        });
      }

      // 3. Overdue Joining Confirmations & Disputed Joining Cases
      const pendingOrDisputedJoinings = (
        await client.query<any>(
          `SELECT jc.id, jc.job_id, jc.branch_id, jc.assigned_owner_membership_id,
                  jc.lifecycle_state, jc.confirmation_level,
                  TO_CHAR(jc.planned_start_date, 'YYYY-MM-DD') AS planned_start_date,
                  jc.updated_at, cha.target_id,
                  cp.display_name AS candidate_name
           FROM joining_cases jc
           JOIN jobs j ON j.id = jc.job_id
           JOIN candidate_profiles cp ON cp.user_id = jc.candidate_id
           LEFT JOIN campaign_hire_attributions cha ON cha.joining_case_id = jc.id
           WHERE j.campaign_id = $1 AND jc.org_id = $2
             AND jc.lifecycle_state NOT IN ('JOINED', 'DID_NOT_START', 'WITHDRAWN', 'CANCELLED')`,
          [campaignId, orgId],
        )
      ).rows;

      for (const jc of pendingOrDisputedJoinings) {
        if (jc.lifecycle_state === 'DISPUTED' || jc.confirmation_level === 'CONFLICTING') {
          const key = `JOINING_DISPUTE_ATTENTION:JOINING_CASE:${jc.id}`;
          activeKeys.add(key);
          desiredTasks.push({
            task_type: 'JOINING_DISPUTE_ATTENTION',
            entity_type: 'JOINING_CASE',
            entity_id: jc.id,
            target_id: jc.target_id ?? null,
            branch_id: jc.branch_id ?? null,
            job_id: jc.job_id,
            assigned_membership_id: jc.assigned_owner_membership_id ?? campaign.owner_membership_id ?? null,
            due_at: new Date(),
            priority: 'HIGH',
            title: `Joining dispute requires evidence/resolution: ${jc.candidate_name}`,
            title_hi: `जॉइनिंग विवाद पर कार्रवाई आवश्यक: ${jc.candidate_name}`,
            details: { candidate_name: jc.candidate_name, planned_start_date: jc.planned_start_date },
          });
        } else if (
          jc.planned_start_date <= asOfDate &&
          ['UNCONFIRMED', 'SINGLE_PARTY_CONFIRMED'].includes(jc.confirmation_level)
        ) {
          const startTs = new Date(`${jc.planned_start_date}T00:00:00Z`).getTime();
          const dueAt = new Date(startTs + sla.joining_confirm_hours * 3_600_000);
          if (Date.now() >= dueAt.getTime() || jc.planned_start_date < asOfDate) {
            const key = `JOINING_CONFIRMATION_OVERDUE:JOINING_CASE:${jc.id}`;
            activeKeys.add(key);
            desiredTasks.push({
              task_type: 'JOINING_CONFIRMATION_OVERDUE',
              entity_type: 'JOINING_CASE',
              entity_id: jc.id,
              target_id: jc.target_id ?? null,
              branch_id: jc.branch_id ?? null,
              job_id: jc.job_id,
              assigned_membership_id: jc.assigned_owner_membership_id ?? campaign.owner_membership_id ?? null,
              due_at: dueAt,
              priority: 'HIGH',
              title: `Confirm joining for ${jc.candidate_name} (planned ${jc.planned_start_date})`,
              title_hi: `${jc.candidate_name} की जॉइनिंग पुष्टि करें (तिथि ${jc.planned_start_date})`,
              details: {
                candidate_name: jc.candidate_name,
                planned_start_date: jc.planned_start_date,
                confirmation_level: jc.confirmation_level,
              },
            });
          }
        }
      }

      // 4. Target Deadline Risk (remaining_hires > 0 and deadline <= 7 days or overdue)
      for (const t of targets) {
        if (t.status !== 'ACTIVE') continue;
        const verifiedCnt = (
          await client.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt
             FROM campaign_hire_attributions cha
             JOIN joining_cases jc ON jc.id = cha.joining_case_id
             WHERE cha.target_id = $1
               AND jc.lifecycle_state = 'JOINED'
               AND jc.confirmation_level IN ('DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED')`,
            [t.id],
          )
        ).rows[0].cnt;
        const remaining = Math.max(t.approved_openings - Number(verifiedCnt), 0);
        const deadlineIso = formatDateOnly(t.deadline_date)!;
        const daysLeft = diffDaysIso(deadlineIso, asOfDate);

        if (remaining > 0 && daysLeft <= 7) {
          const key = `TARGET_DEADLINE_RISK:CAMPAIGN_TARGET:${t.id}`;
          activeKeys.add(key);
          desiredTasks.push({
            task_type: 'TARGET_DEADLINE_RISK',
            entity_type: 'CAMPAIGN_TARGET',
            entity_id: t.id,
            target_id: t.id,
            branch_id: t.branch_id,
            job_id: null,
            assigned_membership_id: t.owner_membership_id ?? campaign.owner_membership_id ?? null,
            due_at: new Date(`${deadlineIso}T18:00:00Z`),
            priority: daysLeft < 0 ? 'HIGH' : 'MEDIUM',
            title:
              daysLeft < 0
                ? `Overdue target: ${t.branch_label} · ${t.role_title_en} (${remaining} hires remaining)`
                : `Deadline approaching (${daysLeft}d): ${t.branch_label} · ${t.role_title_en} (${remaining} remaining)`,
            title_hi:
              daysLeft < 0
                ? `समय-सीमा पार: ${t.branch_label} · ${t.role_title_hi || t.role_title_en} (${remaining} शेष)`
                : `समय-सीमा निकट (${daysLeft} दिन): ${t.branch_label} · ${t.role_title_hi || t.role_title_en} (${remaining} शेष)`,
            details: { remaining_hires: remaining, deadline_date: deadlineIso, days_to_deadline: daysLeft },
          });
        }
      }

      // Cancel any currently OPEN tasks whose condition has been resolved!
      const openTasks = (
        await client.query<any>(
          `SELECT * FROM campaign_sla_tasks WHERE campaign_id = $1 AND status = 'OPEN' FOR UPDATE`,
          [campaignId],
        )
      ).rows;

      let cancelledCount = 0;
      const openByKey = new Map<string, any>();
      for (const ot of openTasks) {
        const key = `${ot.task_type}:${ot.entity_type}:${ot.entity_id}`;
        if (!activeKeys.has(key)) {
          await client.query(
            `UPDATE campaign_sla_tasks
             SET status = 'CANCELLED',
                 resolved_at = NOW(),
                 resolved_reason = 'Underlying SLA condition resolved',
                 updated_at = NOW()
             WHERE id = $1`,
            [ot.id],
          );
          cancelledCount++;
        } else {
          openByKey.set(key, ot);
        }
      }

      let createdCount = 0;
      let remindersSent = 0;
      let remindersDeduplicated = 0;
      let remindersSkippedByPreference = 0;

      const cooldownMs = sla.reminder_cooldown_hours * 3_600_000;
      const cooldownBucket = Math.floor(Date.now() / cooldownMs);

      for (const dt of desiredTasks) {
        const key = `${dt.task_type}:${dt.entity_type}:${dt.entity_id}`;
        let taskRow = openByKey.get(key);
        if (!taskRow) {
          taskRow = (
            await client.query(
              `INSERT INTO campaign_sla_tasks (
                 org_id, campaign_id, target_id, branch_id, job_id,
                 task_type, entity_type, entity_id, assigned_membership_id,
                 due_at, status, priority, title, title_hi, details_json
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN', $11, $12, $13, $14::jsonb)
               ON CONFLICT DO NOTHING
               RETURNING *`,
              [
                orgId,
                campaignId,
                dt.target_id,
                dt.branch_id,
                dt.job_id,
                dt.task_type,
                dt.entity_type,
                dt.entity_id,
                dt.assigned_membership_id,
                dt.due_at,
                dt.priority,
                dt.title,
                dt.title_hi,
                JSON.stringify(dt.details),
              ],
            )
          ).rows[0];
          if (taskRow) createdCount++;
        } else {
          // Keep priority/title/owner fresh
          taskRow = (
            await client.query(
              `UPDATE campaign_sla_tasks
               SET assigned_membership_id = $2, priority = $3, title = $4, title_hi = $5,
                   details_json = $6::jsonb, updated_at = NOW()
               WHERE id = $1
               RETURNING *`,
              [taskRow.id, dt.assigned_membership_id, dt.priority, dt.title, dt.title_hi, JSON.stringify(dt.details)],
            )
          ).rows[0];
        }

        if (sendReminders && taskRow && taskRow.assigned_membership_id) {
          const recentlyReminded =
            taskRow.last_reminded_at && Date.now() - new Date(taskRow.last_reminded_at).getTime() < cooldownMs;
          if (recentlyReminded) {
            remindersDeduplicated++;
            continue;
          }

          const assignee = (
            await client.query<{ user_id: string }>(
              `SELECT user_id FROM org_memberships WHERE id = $1 AND status = 'ACTIVE'`,
              [taskRow.assigned_membership_id],
            )
          ).rows[0];

          if (assignee?.user_id) {
            const notif = await this.audit.createNotification(
              {
                userId: assignee.user_id,
                eventType: 'CAMPAIGN_SLA_REMINDER',
                eventGroup: 'CAMPAIGN_SLA',
                title: `[SLA] ${taskRow.title}`,
                titleHi: `[SLA] ${taskRow.title_hi || taskRow.title}`,
                body: `Campaign: ${campaign.name}. Action required to keep hiring targets on schedule.`,
                bodyHi: `अभियान: ${campaign.name}। भर्ती लक्ष्य समय पर पूरा करने के लिए कार्रवाई आवश्यक है।`,
                dedupeKey: `campaign-sla:${taskRow.id}:${cooldownBucket}`,
                payload: {
                  campaign_id: campaignId,
                  task_id: taskRow.id,
                  task_type: taskRow.task_type,
                  target_id: taskRow.target_id,
                },
              },
              client,
            );
            if (notif.created) {
              remindersSent++;
              await client.query(
                `UPDATE campaign_sla_tasks
                 SET reminder_count = reminder_count + 1, last_reminded_at = NOW(), updated_at = NOW()
                 WHERE id = $1`,
                [taskRow.id],
              );
            } else if (notif.skipped_reason === 'USER_PREFERENCE_DISABLED') {
              remindersSkippedByPreference++;
            } else {
              remindersDeduplicated++;
            }
          }
        }
      }

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          action: 'CAMPAIGN_SLA_SYNCED',
          metadata: {
            created_tasks: createdCount,
            cancelled_tasks: cancelledCount,
            reminders_sent: remindersSent,
            reminders_deduplicated: remindersDeduplicated,
            reminders_skipped_by_preference: remindersSkippedByPreference,
          },
        },
        client,
      );

      return {
        created_tasks: createdCount,
        cancelled_tasks: cancelledCount,
        open_tasks_count: desiredTasks.length,
        reminders_sent: remindersSent,
        reminders_deduplicated: remindersDeduplicated,
        reminders_skipped_by_preference: remindersSkippedByPreference,
        sla_config: sla,
      };
    });

    const queue = await this.listActionQueue(user, orgId, campaignId, { status: 'OPEN' });
    return { ...result, scoped_open_tasks: queue.items };
  }

  async listActionQueue(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    filters: { status?: string; branch_id?: string; priority?: string } = {},
  ) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_READ_ROLES);
    if (filters.branch_id) {
      this.orgAccess.assertBranchAllowed(ctx, filters.branch_id);
    }

    const where: string[] = [`t.campaign_id = $1`, `t.org_id = $2`];
    const params: any[] = [campaignId, orgId];

    if (filters.status) {
      params.push(filters.status);
      where.push(`t.status = $${params.length}`);
    }
    if (filters.branch_id) {
      params.push(filters.branch_id);
      where.push(`t.branch_id = $${params.length}::uuid`);
    }
    if (filters.priority) {
      params.push(filters.priority);
      where.push(`t.priority = $${params.length}`);
    }

    // Strict branch + job/owner scoping for non-owners
    if (!ctx.isOrgOwner) {
      if (ctx.allowedBranchIds !== null) {
        params.push(ctx.allowedBranchIds);
        where.push(`t.branch_id = ANY($${params.length}::uuid[])`);
      }
      params.push(ctx.membershipId);
      const memParam = `$${params.length}::uuid`;
      params.push(ctx.assignedJobIds || []);
      const jobsParam = `$${params.length}::uuid[]`;
      where.push(`(t.assigned_membership_id = ${memParam} OR (t.job_id IS NOT NULL AND t.job_id = ANY(${jobsParam})))`);
    }

    const items = await this.db.many<any>(
      `SELECT t.*,
              b.label AS branch_label,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Unassigned') AS assigned_recruiter_name
       FROM campaign_sla_tasks t
       LEFT JOIN branches b ON b.id = t.branch_id
       LEFT JOIN org_memberships om ON om.id = t.assigned_membership_id
       LEFT JOIN users u ON u.id = om.user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE ${where.join(' AND ')}
       ORDER BY
         CASE t.status WHEN 'OPEN' THEN 0 WHEN 'RESOLVED' THEN 1 ELSE 2 END,
         CASE t.priority WHEN 'HIGH' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END,
         t.due_at ASC`,
      params,
    );
    return { items };
  }

  async resolveActionQueueTask(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    taskId: string,
    body: { status?: 'RESOLVED' | 'CANCELLED'; reason?: string },
  ) {
    const { ctx } = await this.orgAccess.verifyCampaignAccess(user, orgId, campaignId, CT_WRITE_ROLES);
    const nextStatus = body.status === 'CANCELLED' ? 'CANCELLED' : 'RESOLVED';

    const task = await this.db.oneOrNull<any>(
      `SELECT * FROM campaign_sla_tasks WHERE id = $1 AND campaign_id = $2 AND org_id = $3`,
      [taskId, campaignId, orgId],
    );
    if (!task) {
      throw new NotFoundException({ code: 'SLA_TASK_NOT_FOUND', message: 'Action queue task not found.' });
    }
    if (task.branch_id) {
      this.orgAccess.assertBranchAllowed(ctx, task.branch_id);
    }
    if (
      !ctx.isOrgOwner &&
      task.assigned_membership_id !== ctx.membershipId &&
      (!task.job_id || !(ctx.assignedJobIds || []).includes(task.job_id))
    ) {
      throw new ForbiddenException({
        code: 'SLA_TASK_SCOPE_DENIED',
        message: 'You are not assigned to this action queue task.',
      });
    }

    const updated = await this.db.oneOrNull(
      `UPDATE campaign_sla_tasks
       SET status = $2,
           resolved_at = NOW(),
           resolved_by = $3,
           resolved_reason = $4,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [taskId, nextStatus, user.id, body.reason?.trim() || `Marked ${nextStatus} by recruiter`],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'CAMPAIGN_SLA_TASK',
      resourceId: taskId,
      action: `SLA_TASK_${nextStatus}`,
      reason: body.reason?.trim(),
    });
    return updated;
  }

  // ============================================================
  // SCOPED EXPORT (JSON / CSV) ENFORCING ORG, BRANCH, AGENCY & JOB PERMISSIONS
  // ============================================================

  async exportControlTower(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    filters: { format?: 'JSON' | 'CSV'; branch_id?: string; role_id?: string; status?: string } = {},
  ) {
    const data = await this.getCampaignControlTower(user, orgId, campaignId, {
      branch_id: filters.branch_id,
      role_id: filters.role_id,
      status: filters.status,
      include_capacity_estimates: true,
    });
    const format = filters.format === 'CSV' ? 'CSV' : 'JSON';

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'CAMPAIGN_EXPORT',
      resourceId: campaignId,
      action: 'CONTROL_TOWER_EXPORT',
      metadata: {
        format,
        branch_id: filters.branch_id ?? null,
        targets_exported: data.targets.length,
        branch_restricted: data.scope.branch_restricted,
      },
    });

    if (format === 'CSV') {
      const headers = [
        'target_id',
        'version_no',
        'branch',
        'role',
        'status',
        'approved_target',
        'verified_joins',
        'pending_joining_confirmations',
        'disputed_joins',
        'remaining_hires',
        'upcoming_booked_slots',
        'upcoming_open_slots',
        'deadline_date',
        'deadline_status',
        'responsible_recruiter',
        'capacity_estimate_status',
        'estimated_slots_needed',
      ];
      const csvLines = [headers.join(',')];
      for (const t of data.targets) {
        csvLines.push(
          [
            t.id,
            t.current_version_no,
            t.branch_label,
            t.role_title_en,
            t.status,
            t.approved_target,
            t.verified_joins,
            t.pending_joining_confirmations,
            t.disputed_joins,
            t.remaining_hires,
            t.upcoming_slots.booked_slots,
            t.upcoming_slots.open_slots,
            t.deadline_date,
            t.deadline_status,
            t.owner_name,
            t.capacity_estimate?.status || 'NOT_REQUESTED',
            t.capacity_estimate?.estimated_slots_needed ?? '',
          ]
            .map(csvEscape)
            .join(','),
        );
      }
      return {
        format: 'CSV',
        filename: `control-tower-${campaignId.slice(0, 8)}.csv`,
        record_count: data.targets.length,
        csv: csvLines.join('\n'),
        summary: data.summary,
        reconciliation: data.reconciliation,
      };
    }

    return {
      format: 'JSON',
      record_count: data.targets.length,
      campaign: data.campaign,
      scope: data.scope,
      summary: data.summary,
      reconciliation: data.reconciliation,
      targets: data.targets,
    };
  }

  // ============================================================
  // INTERNAL COMPUTATION & SCOPE HELPERS
  // ============================================================

  private async computeScopedTargetRows(
    ctx: ScopedAccessContext,
    orgId: string,
    campaignId: string,
    opts: {
      branch_id?: string;
      role_id?: string;
      status?: string;
      target_id?: string;
      asOfDate: string;
      includeCapacity: boolean;
      capConfig: CapacityAssumptionsConfig;
    },
  ) {
    const where: string[] = [`ct.campaign_id = $1`, `ct.org_id = $2`];
    const params: any[] = [campaignId, orgId];

    if (opts.target_id) {
      params.push(opts.target_id);
      where.push(`ct.id = $${params.length}::uuid`);
    }
    if (opts.branch_id) {
      params.push(opts.branch_id);
      where.push(`ct.branch_id = $${params.length}::uuid`);
    }
    if (opts.role_id) {
      params.push(opts.role_id);
      where.push(`ct.role_id = $${params.length}::uuid`);
    }
    if (opts.status) {
      params.push(opts.status);
      where.push(`ct.status = $${params.length}`);
    }

    // Strict branch + job/owner scoping for non-owners
    if (!ctx.isOrgOwner) {
      if (ctx.allowedBranchIds !== null) {
        params.push(ctx.allowedBranchIds);
        where.push(`ct.branch_id = ANY($${params.length}::uuid[])`);
      }
      params.push(ctx.membershipId);
      const memParam = `$${params.length}::uuid`;
      params.push(ctx.assignedJobIds || []);
      const jobsParam = `$${params.length}::uuid[]`;
      where.push(`(
        ct.owner_membership_id = ${memParam}
        OR EXISTS (
          SELECT 1
          FROM jobs j
          JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
          JOIN job_sites js ON js.job_version_id = jv.id
          WHERE j.campaign_id = ct.campaign_id
            AND j.org_id = ct.org_id
            AND j.id = ANY(${jobsParam})
            AND js.branch_id = ct.branch_id
            AND jv.role_id = ct.role_id
        )
      )`);
    }

    const targets = await this.db.many<any>(
      `SELECT ct.*,
              TO_CHAR(ct.deadline_date, 'YYYY-MM-DD') AS deadline_date,
              b.label AS branch_label, b.public_landmark AS branch_landmark, c.name AS city_name,
              rt.label_en AS role_title_en, rt.label_hi AS role_title_hi,
              om.user_id AS owner_user_id,
              COALESCE(cp.display_name, (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = u.id LIMIT 1), 'Unassigned') AS owner_name,
              (SELECT COUNT(*)::int FROM campaign_target_revisions r WHERE r.target_id = ct.id) AS revision_count,
              (SELECT COUNT(*)::int FROM campaign_sla_tasks st WHERE st.target_id = ct.id AND st.status = 'OPEN') AS open_sla_tasks
       FROM campaign_targets ct
       JOIN branches b ON b.id = ct.branch_id
       JOIN cities c ON c.id = b.city_id
       JOIN role_titles rt ON rt.id = ct.role_id
       LEFT JOIN org_memberships om ON om.id = ct.owner_membership_id
       LEFT JOIN users u ON u.id = om.user_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
       WHERE ${where.join(' AND ')}
       ORDER BY b.label ASC, rt.label_en ASC`,
      params,
    );

    if (targets.length === 0) return [];

    const targetIds = targets.map((t) => t.id);

    // 1. Live attribution counts joined directly to V2.1 joining_cases (single source of truth!)
    const attrAggRows = await this.db.many<any>(
      `SELECT
         cha.target_id,
         COUNT(*) FILTER (
           WHERE jc.lifecycle_state = 'JOINED' AND jc.confirmation_level IN ('DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED')
         )::int AS verified_joins,
         COUNT(*) FILTER (
           WHERE jc.lifecycle_state IN ('PLANNED', 'DATE_CHANGE_REQUESTED')
         )::int AS pending_joining_confirmations,
         COUNT(*) FILTER (
           WHERE jc.lifecycle_state IN ('PLANNED', 'DATE_CHANGE_REQUESTED') AND jc.confirmation_level = 'SINGLE_PARTY_CONFIRMED'
         )::int AS single_party_confirmed_joins,
         COUNT(*) FILTER (
           WHERE jc.lifecycle_state IN ('PLANNED', 'DATE_CHANGE_REQUESTED') AND jc.confirmation_level = 'UNCONFIRMED'
         )::int AS unconfirmed_joins,
         COUNT(*) FILTER (
           WHERE jc.lifecycle_state = 'DISPUTED' OR jc.confirmation_level = 'CONFLICTING'
         )::int AS disputed_joins,
         COUNT(*) FILTER (WHERE jc.lifecycle_state = 'DID_NOT_START')::int AS did_not_start_count,
         COUNT(*) FILTER (WHERE jc.lifecycle_state = 'WITHDRAWN')::int AS withdrawn_count
       FROM campaign_hire_attributions cha
       JOIN joining_cases jc ON jc.id = cha.joining_case_id
       WHERE cha.target_id = ANY($1::uuid[])
       GROUP BY cha.target_id`,
      [targetIds],
    );
    const attrMap = new Map(attrAggRows.map((r) => [r.target_id, r]));

    // 2. Upcoming open interview slot capacity & active bookings per target
    const slotAggRows = await this.db.many<any>(
      `WITH target_slots AS (
         SELECT DISTINCT
           ct.id AS target_id,
           s.id AS slot_id,
           s.capacity
         FROM campaign_targets ct
         JOIN jobs j ON j.campaign_id = ct.campaign_id AND j.org_id = ct.org_id
         JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
         JOIN interview_slots s ON s.job_id = j.id AND s.status = 'OPEN' AND s.end_at > NOW()
         LEFT JOIN job_sites js ON js.id = s.site_id
         WHERE ct.id = ANY($1::uuid[])
           AND jv.role_id = ct.role_id
           AND (
             js.branch_id = ct.branch_id
             OR (s.site_id IS NULL AND EXISTS (SELECT 1 FROM job_sites js2 WHERE js2.job_version_id = jv.id AND js2.branch_id = ct.branch_id))
           )
       ),
       slot_bookings AS (
         SELECT
           ts.target_id,
           ts.slot_id,
           ts.capacity,
           COUNT(ib.id) FILTER (WHERE ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED'))::int AS booked
         FROM target_slots ts
         LEFT JOIN interview_bookings ib ON ib.slot_id = ts.slot_id
         GROUP BY ts.target_id, ts.slot_id, ts.capacity
       )
       SELECT
         target_id,
         COUNT(*)::int AS slot_count,
         COALESCE(SUM(capacity), 0)::int AS total_capacity,
         COALESCE(SUM(booked), 0)::int AS booked_slots,
         COALESCE(SUM(GREATEST(capacity - booked, 0)), 0)::int AS open_slots
       FROM slot_bookings
       GROUP BY target_id`,
      [targetIds],
    );
    const slotMap = new Map(slotAggRows.map((r) => [r.target_id, r]));

    // 3. Optional historical conversion & attendance stats (org-wide & per-role) in lookback window
    let orgHist: { completed_or_noshow: number; completed: number; verified_from_completed: number } | null = null;
    const roleHistMap = new Map<string, { completed_or_noshow: number; completed: number; verified_from_completed: number }>();
    const windowEndIso = opts.asOfDate;
    const windowStartIso = addDaysIso(windowEndIso, -opts.capConfig.lookback_days);

    if (opts.includeCapacity) {
      const histRows = await this.db.many<any>(
        `SELECT
           jv.role_id,
           COUNT(*) FILTER (WHERE ib.status IN ('COMPLETED', 'NO_SHOW'))::int AS completed_or_noshow,
           COUNT(*) FILTER (WHERE ib.status = 'COMPLETED')::int AS completed,
           COUNT(DISTINCT ib.application_id) FILTER (
             WHERE ib.status = 'COMPLETED'
               AND EXISTS (
                 SELECT 1 FROM joining_cases jc
                 WHERE jc.application_id = ib.application_id
                   AND jc.lifecycle_state = 'JOINED'
                   AND jc.confirmation_level IN ('DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED')
               )
           )::int AS verified_from_completed
         FROM interview_bookings ib
         JOIN applications a ON a.id = ib.application_id
         JOIN jobs j ON j.id = a.job_id
         JOIN job_versions jv ON jv.id = a.applied_job_version_id
         WHERE j.org_id = $1
           AND ib.created_at >= $2::date
           AND ib.created_at < ($3::date + INTERVAL '1 day')
         GROUP BY jv.role_id`,
        [orgId, windowStartIso, windowEndIso],
      );

      let totalShowDenom = 0;
      let totalCompleted = 0;
      let totalVerified = 0;
      for (const hr of histRows) {
        const entry = {
          completed_or_noshow: Number(hr.completed_or_noshow || 0),
          completed: Number(hr.completed || 0),
          verified_from_completed: Number(hr.verified_from_completed || 0),
        };
        roleHistMap.set(hr.role_id, entry);
        totalShowDenom += entry.completed_or_noshow;
        totalCompleted += entry.completed;
        totalVerified += entry.verified_from_completed;
      }
      orgHist = {
        completed_or_noshow: totalShowDenom,
        completed: totalCompleted,
        verified_from_completed: totalVerified,
      };
    }

    return targets.map((t) => {
      const a = attrMap.get(t.id);
      const sl = slotMap.get(t.id);

      const approvedTarget = Number(t.approved_openings);
      const verifiedJoins = Number(a?.verified_joins || 0);
      const pendingConfirmations = Number(a?.pending_joining_confirmations || 0);
      const singlePartyConfirmed = Number(a?.single_party_confirmed_joins || 0);
      const unconfirmedJoins = Number(a?.unconfirmed_joins || 0);
      const disputedJoins = Number(a?.disputed_joins || 0);
      const didNotStartCount = Number(a?.did_not_start_count || 0);
      const withdrawnCount = Number(a?.withdrawn_count || 0);
      const remainingHires = Math.max(approvedTarget - verifiedJoins, 0);
      const overfillHires = Math.max(verifiedJoins - approvedTarget, 0);

      const upcomingSlots = {
        slot_count: Number(sl?.slot_count || 0),
        total_capacity: Number(sl?.total_capacity || 0),
        booked_slots: Number(sl?.booked_slots || 0),
        open_slots: Number(sl?.open_slots || 0),
      };

      const daysToDeadline = diffDaysIso(t.deadline_date, opts.asOfDate);
      let deadlineStatus: 'MET' | 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'CANCELLED';
      if (t.status === 'CANCELLED') {
        deadlineStatus = 'CANCELLED';
      } else if (remainingHires === 0) {
        deadlineStatus = 'MET';
      } else if (daysToDeadline < 0) {
        deadlineStatus = 'OVERDUE';
      } else if (daysToDeadline <= 7) {
        deadlineStatus = 'AT_RISK';
      } else {
        deadlineStatus = 'ON_TRACK';
      }

      let capacityEstimate: any = null;
      if (opts.includeCapacity) {
        const roleStats = roleHistMap.get(t.role_id);
        const useRoleStats =
          roleStats &&
          roleStats.completed_or_noshow >= opts.capConfig.min_sample_size &&
          roleStats.completed >= opts.capConfig.min_sample_size;
        const chosenStats = useRoleStats
          ? roleStats!
          : orgHist || { completed_or_noshow: 0, completed: 0, verified_from_completed: 0 };

        const hasOverrides =
          opts.capConfig.override_attendance_rate !== null &&
          opts.capConfig.override_interview_to_join_rate !== null;

        const histAttendance =
          chosenStats.completed_or_noshow > 0 ? chosenStats.completed / chosenStats.completed_or_noshow : null;
        const histConv =
          chosenStats.completed > 0 ? chosenStats.verified_from_completed / chosenStats.completed : null;

        const attendanceRate = opts.capConfig.override_attendance_rate ?? histAttendance;
        const convRate = opts.capConfig.override_interview_to_join_rate ?? histConv;

        const sufficientHistory =
          hasOverrides ||
          (chosenStats.completed_or_noshow >= opts.capConfig.min_sample_size &&
            chosenStats.completed >= opts.capConfig.min_sample_size &&
            attendanceRate !== null &&
            attendanceRate > 0 &&
            convRate !== null &&
            convRate > 0);

        const source = hasOverrides
          ? 'CONFIGURED_OVERRIDE'
          : useRoleStats
            ? 'HISTORICAL_ROLE'
            : 'HISTORICAL_ORG';

        if (!sufficientHistory) {
          capacityEstimate = {
            status: 'UNAVAILABLE_INSUFFICIENT_HISTORY',
            actual_slot_capacity: upcomingSlots,
            estimated_completed_interviews_needed: null,
            estimated_slots_needed: null,
            slot_capacity_gap: null,
            projected_verified_joins: null,
            sample_size: {
              completed_or_noshow_bookings: chosenStats.completed_or_noshow,
              completed_interviews: chosenStats.completed,
              verified_joins_from_interviews: chosenStats.verified_from_completed,
              min_sample_size_required: opts.capConfig.min_sample_size,
            },
            date_window: {
              from: windowStartIso,
              to: windowEndIso,
              lookback_days: opts.capConfig.lookback_days,
            },
            assumptions: {
              attendance_rate: attendanceRate !== null ? Math.round(attendanceRate * 10000) / 10000 : null,
              interview_to_join_rate: convRate !== null ? Math.round(convRate * 10000) / 10000 : null,
              source,
            },
            reason_en: `Estimate unavailable: requires at least ${opts.capConfig.min_sample_size} completed interviews with verified-join history in the ${opts.capConfig.lookback_days}-day window (found ${chosenStats.completed} completed, ${chosenStats.verified_from_completed} verified joins). Showing actual slot capacity only.`,
            reason_hi: `अनुमान उपलब्ध नहीं: ${opts.capConfig.lookback_days} दिनों की अवधि में कम से कम ${opts.capConfig.min_sample_size} पूर्ण इंटरव्यू और सत्यापित जॉइनिंग इतिहास आवश्यक है (प्राप्त: ${chosenStats.completed} पूर्ण, ${chosenStats.verified_from_completed} सत्यापित जॉइनिंग)। केवल वास्तविक स्लॉट क्षमता दिखाई जा रही है।`,
          };
        } else {
          const estCompletedNeeded = remainingHires === 0 ? 0 : Math.ceil(remainingHires / convRate!);
          const estSlotsNeeded = estCompletedNeeded === 0 ? 0 : Math.ceil(estCompletedNeeded / attendanceRate!);
          const slotGap = Math.max(estSlotsNeeded - upcomingSlots.total_capacity, 0);
          const projectedJoins = Math.floor(upcomingSlots.total_capacity * attendanceRate! * convRate!);
          capacityEstimate = {
            status: 'AVAILABLE',
            actual_slot_capacity: upcomingSlots,
            estimated_completed_interviews_needed: estCompletedNeeded,
            estimated_slots_needed: estSlotsNeeded,
            slot_capacity_gap: slotGap,
            projected_verified_joins: projectedJoins,
            sample_size: {
              completed_or_noshow_bookings: chosenStats.completed_or_noshow,
              completed_interviews: chosenStats.completed,
              verified_joins_from_interviews: chosenStats.verified_from_completed,
              min_sample_size_required: opts.capConfig.min_sample_size,
            },
            date_window: {
              from: windowStartIso,
              to: windowEndIso,
              lookback_days: opts.capConfig.lookback_days,
            },
            assumptions: {
              attendance_rate: Math.round(attendanceRate! * 10000) / 10000,
              interview_to_join_rate: Math.round(convRate! * 10000) / 10000,
              source,
            },
            reason_en: null,
            reason_hi: null,
          };
        }
      }

      return {
        id: t.id,
        campaign_id: t.campaign_id,
        branch_id: t.branch_id,
        branch_label: t.branch_label,
        branch_landmark: t.branch_landmark,
        city_name: t.city_name,
        role_id: t.role_id,
        role_title_en: t.role_title_en,
        role_title_hi: t.role_title_hi,
        owner_membership_id: t.owner_membership_id,
        owner_user_id: t.owner_user_id,
        owner_name: t.owner_name,
        status: t.status,
        current_version_no: Number(t.current_version_no),
        revision_count: Number(t.revision_count),
        approved_target: approvedTarget,
        verified_joins: verifiedJoins,
        pending_joining_confirmations: pendingConfirmations,
        single_party_confirmed_joins: singlePartyConfirmed,
        unconfirmed_joins: unconfirmedJoins,
        disputed_joins: disputedJoins,
        did_not_start_count: didNotStartCount,
        withdrawn_count: withdrawnCount,
        remaining_hires: remainingHires,
        overfill_hires: overfillHires,
        upcoming_slots: upcomingSlots,
        deadline_date: t.deadline_date,
        days_to_deadline: daysToDeadline,
        deadline_status: deadlineStatus,
        open_sla_tasks: Number(t.open_sla_tasks || 0),
        capacity_estimate: capacityEstimate,
      };
    });
  }

  private async createTargetTx(
    client: PoolClient,
    ctx: ScopedAccessContext,
    campaign: any,
    body: {
      branch_id: string;
      role_id: string;
      approved_openings: number;
      deadline_date: string;
      owner_membership_id?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
      reason?: string;
    },
    actorUserId: string,
  ) {
    if (!body.branch_id || !body.role_id) {
      throw new BadRequestException({ code: 'TARGET_FIELDS_REQUIRED', message: 'branch_id and role_id are required.' });
    }
    if (!Number.isInteger(body.approved_openings) || body.approved_openings < 0) {
      throw new BadRequestException({ code: 'INVALID_OPENINGS', message: 'approved_openings must be a non-negative integer.' });
    }
    if (!body.deadline_date || !ISO_DATE_RE.test(body.deadline_date)) {
      throw new BadRequestException({ code: 'INVALID_DEADLINE_DATE', message: 'deadline_date (YYYY-MM-DD) is required.' });
    }

    this.orgAccess.assertBranchAllowed(ctx, body.branch_id);

    const branchOrgId = campaign.hiring_org_id || campaign.org_id;
    const branch = (
      await client.query(`SELECT id FROM branches WHERE id = $1 AND (org_id = $2 OR org_id = $3)`, [
        body.branch_id,
        campaign.org_id,
        branchOrgId,
      ])
    ).rows[0];
    if (!branch) {
      throw new BadRequestException({
        code: 'INVALID_CAMPAIGN_BRANCH',
        message: 'Branch does not belong to this campaign organization.',
      });
    }

    const role = (await client.query(`SELECT id FROM role_titles WHERE id = $1`, [body.role_id])).rows[0];
    if (!role) {
      throw new BadRequestException({ code: 'INVALID_ROLE_ID', message: 'Role title not found.' });
    }

    const ownerMembershipId = body.owner_membership_id || campaign.owner_membership_id || ctx.membershipId;
    if (ownerMembershipId) {
      await this.assertValidOrgMembershipTx(client, campaign.org_id, ownerMembershipId);
    }

    const status = body.status || 'ACTIVE';
    const dup = (
      await client.query(
        `SELECT id FROM campaign_targets WHERE campaign_id = $1 AND branch_id = $2 AND role_id = $3`,
        [campaign.id, body.branch_id, body.role_id],
      )
    ).rows[0];
    if (dup) {
      throw new ConflictException({
        code: 'DUPLICATE_CAMPAIGN_TARGET',
        message: 'A target already exists for this branch and role in this campaign. Revise the existing target instead.',
      });
    }

    const target = (
      await client.query(
        `INSERT INTO campaign_targets (
           campaign_id, org_id, branch_id, role_id, owner_membership_id,
           approved_openings, deadline_date, status, current_version_no, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, 1, $9)
         RETURNING *`,
        [
          campaign.id,
          campaign.org_id,
          body.branch_id,
          body.role_id,
          ownerMembershipId,
          body.approved_openings,
          body.deadline_date,
          status,
          actorUserId,
        ],
      )
    ).rows[0];

    await client.query(
      `INSERT INTO campaign_target_revisions (
         target_id, version_no,
         previous_approved_openings, new_approved_openings,
         previous_deadline_date, new_deadline_date,
         previous_owner_membership_id, new_owner_membership_id,
         previous_status, new_status,
         reason, actor_user_id
       )
       VALUES ($1, 1, NULL, $2, NULL, $3::date, NULL, $4, NULL, $5, $6, $7)`,
      [
        target.id,
        body.approved_openings,
        body.deadline_date,
        ownerMembershipId,
        status,
        body.reason?.trim() || 'Initial campaign target created (v1)',
        actorUserId,
      ],
    );

    return { ...target, deadline_date: formatDateOnly(target.deadline_date) };
  }

  private async assertValidOrgMembershipTx(client: PoolClient, orgId: string, membershipId: string) {
    const row = (
      await client.query(`SELECT id FROM org_memberships WHERE id = $1 AND org_id = $2 AND status = 'ACTIVE'`, [
        membershipId,
        orgId,
      ])
    ).rows[0];
    if (!row) {
      throw new BadRequestException({
        code: 'INVALID_OWNER_MEMBERSHIP',
        message: 'Assigned recruiter must be an active member of this organization.',
      });
    }
  }

  private async assertTargetScopeTx(client: PoolClient, ctx: ScopedAccessContext, target: any) {
    if (ctx.isOrgOwner) return;
    if (target.owner_membership_id === ctx.membershipId) return;
    const assigned = (
      await client.query(
        `SELECT 1
         FROM jobs j
         JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
         JOIN job_sites js ON js.job_version_id = jv.id
         WHERE j.campaign_id = $1 AND j.org_id = $2
           AND j.id = ANY($3::uuid[])
           AND js.branch_id = $4 AND jv.role_id = $5
         LIMIT 1`,
        [target.campaign_id, target.org_id, ctx.assignedJobIds || [], target.branch_id, target.role_id],
      )
    ).rows[0];
    if (!assigned) {
      throw new ForbiddenException({
        code: 'TARGET_ACCESS_DENIED',
        message: 'Recruiter access is scoped to owned targets or assigned campaign jobs.',
      });
    }
  }

  private async assertTargetScopeDb(ctx: ScopedAccessContext, target: any) {
    if (ctx.isOrgOwner) return;
    if (target.owner_membership_id === ctx.membershipId) return;
    const assigned = await this.db.oneOrNull(
      `SELECT 1
       FROM jobs j
       JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
       JOIN job_sites js ON js.job_version_id = jv.id
       WHERE j.campaign_id = $1 AND j.org_id = $2
         AND j.id = ANY($3::uuid[])
         AND js.branch_id = $4 AND jv.role_id = $5
       LIMIT 1`,
      [target.campaign_id, target.org_id, ctx.assignedJobIds || [], target.branch_id, target.role_id],
    );
    if (!assigned) {
      throw new ForbiddenException({
        code: 'TARGET_ACCESS_DENIED',
        message: 'Recruiter access is scoped to owned targets or assigned campaign jobs.',
      });
    }
  }
}
