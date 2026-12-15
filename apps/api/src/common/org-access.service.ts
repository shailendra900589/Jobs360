import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { AuthUser } from './auth.guard';

export type OrgRole =
  | 'ORG_OWNER'
  | 'RECRUITER'
  | 'HIRING_MANAGER'
  | 'INTERVIEWER'
  | 'AGENCY_RECRUITER'
  | 'BILLING_MANAGER';

export interface OrgMembershipContext {
  membershipId: string;
  orgId: string;
  roles: OrgRole[];
  orgType: 'COMPANY' | 'AGENCY';
  orgStatus: string;
}

export interface ScopedAccessContext extends OrgMembershipContext {
  userId: string;
  isOrgOwner: boolean;
  /** null means unrestricted org-wide branch access; non-null array means strictly restricted to these branch IDs */
  allowedBranchIds: string[] | null;
  /** null means unrestricted org-wide job access (ORG_OWNER); non-null array means assigned/created job IDs */
  assignedJobIds: string[] | null;
}

@Injectable()
export class OrgAccessService {
  constructor(private readonly db: DatabaseService) {}

  async requireOrgRole(
    user: AuthUser,
    orgId: string,
    allowedRoles: OrgRole[],
  ): Promise<OrgMembershipContext> {
    const row = await this.db.oneOrNull<{
      membership_id: string;
      org_id: string;
      org_type: 'COMPANY' | 'AGENCY';
      org_status: string;
      roles: OrgRole[];
    }>(
      `SELECT m.id AS membership_id, m.org_id, o.type AS org_type, o.status AS org_status,
              COALESCE(ARRAY_AGG(mr.role) FILTER (WHERE mr.role IS NOT NULL), ARRAY[]::TEXT[]) AS roles
       FROM org_memberships m
       JOIN organizations o ON o.id = m.org_id
       LEFT JOIN membership_roles mr ON mr.membership_id = m.id
       WHERE m.org_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE'
       GROUP BY m.id, m.org_id, o.type, o.status`,
      [orgId, user.id],
    );

    if (!row) {
      throw new ForbiddenException({
        code: 'CROSS_TENANT_ACCESS_DENIED',
        message: 'You do not have active membership in this organization.',
      });
    }

    const hasPermittedRole =
      allowedRoles.length === 0 || row.roles.some((r) => allowedRoles.includes(r));

    if (!hasPermittedRole) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ORG_ROLE',
        message: `Requires one of roles: ${allowedRoles.join(', ')}`,
      });
    }

    return {
      membershipId: row.membership_id,
      orgId: row.org_id,
      roles: row.roles,
      orgType: row.org_type,
      orgStatus: row.org_status,
    };
  }

  async verifyJobBelongsToOrg(jobId: string, orgId: string): Promise<{
    id: string;
    org_id: string;
    hiring_org_id: string;
    agency_grant_id: string | null;
    creator_id: string;
    status: string;
    live_version_id: string | null;
  }> {
    const job = await this.db.oneOrNull<{
      id: string;
      org_id: string;
      hiring_org_id: string;
      agency_grant_id: string | null;
      creator_id: string;
      status: string;
      live_version_id: string | null;
    }>(
      `SELECT id, org_id, hiring_org_id, agency_grant_id, creator_id, status, live_version_id
       FROM jobs WHERE id = $1`,
      [jobId],
    );

    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job not found.' });
    }

    if (job.org_id !== orgId) {
      throw new ForbiddenException({
        code: 'CROSS_COMPANY_JOB_ACCESS_DENIED',
        message: 'Job does not belong to this organization.',
      });
    }

    // If acting via agency grant, ensure grant is still active & unrevoked
    if (job.agency_grant_id) {
      const grant = await this.db.oneOrNull(
        `SELECT id FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND client_org_id = $3
           AND revoked_at IS NULL AND expires_at > NOW()`,
        [job.agency_grant_id, orgId, job.hiring_org_id],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'AGENCY_GRANT_INACTIVE',
          message: 'Agency authorization for this client organization is expired or revoked.',
        });
      }
    }

    return job;
  }

  // V2.1: Enforce org + assigned-job scoping for recruiters/hiring managers/agency recruiters.
  // ORG_OWNER has full org scope; other permitted roles require assignment on the job, job creator, or case owner.
  async verifyJobAssignmentOrOwner(
    user: AuthUser,
    orgId: string,
    jobId: string,
    allowedRoles: OrgRole[],
    assignedOwnerMembershipId?: string | null,
  ): Promise<{ ctx: OrgMembershipContext; job: Awaited<ReturnType<OrgAccessService['verifyJobBelongsToOrg']>> }> {
    const ctx = await this.requireOrgRole(user, orgId, allowedRoles);
    const job = await this.verifyJobBelongsToOrg(jobId, orgId);

    if (ctx.roles.includes('ORG_OWNER')) {
      return { ctx, job };
    }

    if (job.creator_id === user.id || (assignedOwnerMembershipId && assignedOwnerMembershipId === ctx.membershipId)) {
      return { ctx, job };
    }

    const assigned = await this.db.oneOrNull(
      `SELECT 1 FROM job_assignments WHERE job_id = $1 AND membership_id = $2`,
      [jobId, ctx.membershipId],
    );
    if (!assigned) {
      throw new ForbiddenException({
        code: 'JOB_ASSIGNMENT_REQUIRED',
        message: 'Recruiter access is scoped to assigned jobs within your organization.',
      });
    }

    return { ctx, job };
  }

  async verifyApplicationBelongsToOrg(applicationId: string, orgId: string): Promise<{
    id: string;
    job_id: string;
    candidate_id: string;
    status: string;
    version: number;
    applied_job_version_id: string;
    job_org_id: string;
    hiring_org_id: string;
    agency_grant_id: string | null;
  }> {
    const app = await this.db.oneOrNull<any>(
      `SELECT a.id, a.job_id, a.candidate_id, a.status, a.version, a.applied_job_version_id,
              j.org_id AS job_org_id, j.hiring_org_id, j.agency_grant_id
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       WHERE a.id = $1`,
      [applicationId],
    );

    if (!app) {
      throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });
    }

    // Strict tenant isolation: org must own the job posting (or be the hiring_org if direct)
    if (app.job_org_id !== orgId && app.hiring_org_id !== orgId) {
      throw new ForbiddenException({
        code: 'CROSS_COMPANY_APPLICANT_ACCESS_DENIED',
        message: 'You are not authorized to access applicants belonging to another organization.',
      });
    }

    // If accessed by agency org, verify active grant for this specific client
    if (app.job_org_id === orgId && app.agency_grant_id) {
      const grant = await this.db.oneOrNull(
        `SELECT id FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND client_org_id = $3
           AND revoked_at IS NULL AND expires_at > NOW()`,
        [app.agency_grant_id, orgId, app.hiring_org_id],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'AGENCY_GRANT_INACTIVE',
          message: 'Agency client grant is revoked or expired; candidate access denied.',
        });
      }
    }

    return app;
  }

  /**
   * V2.2: Resolves full org + branch + job + agency scoped access context for Control Tower,
   * action queues, drill-downs, and exports.
   * - ORG_OWNER gets org-wide scope (unless agency grant on a specific campaign is revoked).
   * - Non-owners with rows in org_branch_scopes are strictly restricted to those branches.
   * - Non-owners are also scoped to assigned jobs (job_assignments / creator_id) or owned targets.
   */
  async getScopedAccessContext(
    user: AuthUser,
    orgId: string,
    allowedRoles: OrgRole[],
  ): Promise<ScopedAccessContext> {
    const ctx = await this.requireOrgRole(user, orgId, allowedRoles);
    const isOrgOwner = ctx.roles.includes('ORG_OWNER');

    if (isOrgOwner) {
      return {
        ...ctx,
        userId: user.id,
        isOrgOwner: true,
        allowedBranchIds: null,
        assignedJobIds: null,
      };
    }

    const branchRows = await this.db.many<{ branch_id: string }>(
      `SELECT branch_id FROM org_branch_scopes WHERE membership_id = $1 AND org_id = $2`,
      [ctx.membershipId, orgId],
    );
    const allowedBranchIds = branchRows.length > 0 ? branchRows.map((r) => r.branch_id) : null;

    const jobRows = await this.db.many<{ id: string }>(
      `SELECT DISTINCT j.id
       FROM jobs j
       LEFT JOIN job_assignments ja ON ja.job_id = j.id AND ja.membership_id = $2
       WHERE j.org_id = $1 AND (j.creator_id = $3 OR ja.membership_id IS NOT NULL)`,
      [orgId, ctx.membershipId, user.id],
    );
    const assignedJobIds = jobRows.map((r) => r.id);

    return {
      ...ctx,
      userId: user.id,
      isOrgOwner: false,
      allowedBranchIds,
      assignedJobIds,
    };
  }

  async verifyCampaignAccess(
    user: AuthUser,
    orgId: string,
    campaignId: string,
    allowedRoles: OrgRole[],
  ): Promise<{ ctx: ScopedAccessContext; campaign: any }> {
    const ctx = await this.getScopedAccessContext(user, orgId, allowedRoles);
    const campaign = await this.db.oneOrNull<any>(
      `SELECT * FROM campaigns WHERE id = $1`,
      [campaignId],
    );
    if (!campaign) {
      throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found.' });
    }
    if (campaign.org_id !== orgId) {
      throw new ForbiddenException({
        code: 'CROSS_TENANT_CAMPAIGN_DENIED',
        message: 'Campaign does not belong to this organization.',
      });
    }

    // Enforce active, unrevoked agency grant when campaign is operated under an agency grant
    if (campaign.agency_grant_id) {
      const grant = await this.db.oneOrNull(
        `SELECT id FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND client_org_id = $3
           AND revoked_at IS NULL AND expires_at > NOW()`,
        [campaign.agency_grant_id, orgId, campaign.hiring_org_id || orgId],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'AGENCY_GRANT_INACTIVE',
          message: 'Agency authorization for this campaign has been revoked or expired.',
        });
      }
    }

    return { ctx, campaign };
  }

  assertBranchAllowed(ctx: ScopedAccessContext, branchId: string) {
    if (!ctx.isOrgOwner && ctx.allowedBranchIds !== null && !ctx.allowedBranchIds.includes(branchId)) {
      throw new ForbiddenException({
        code: 'BRANCH_ACCESS_DENIED',
        message: 'Your account does not have permission to access this branch.',
      });
    }
  }
}
