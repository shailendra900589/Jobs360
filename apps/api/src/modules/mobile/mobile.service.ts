import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../common/database.service';
import { AuthUser } from '../../common/auth.guard';
import { OrgAccessService, OrgRole } from '../../common/org-access.service';
import { DiscoveryService } from '../discovery/discovery.service';

const RECRUITER_MODE_ROLES: OrgRole[] = [
  'ORG_OWNER',
  'RECRUITER',
  'HIRING_MANAGER',
  'INTERVIEWER',
  'AGENCY_RECRUITER',
];

@Injectable()
export class MobileService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly discovery: DiscoveryService,
  ) {}

  async getBootstrap(user: AuthUser, requestedOrgId?: string) {
    const [
      userRow,
      profile,
      memberships,
      unreadNotifRow,
      convRow,
      pendingInviteRow,
      pendingOfferRow,
      pendingJoiningRow,
    ] = await Promise.all([
      this.db.oneOrNull<any>(
        `SELECT id, status, locale, platform_role, last_login_at FROM users WHERE id = $1`,
        [user.id],
      ),
      this.db.oneOrNull<any>(
        `SELECT cp.display_name, cp.headline, cp.discoverability, cp.profile_revision,
                c.name AS city_name, c.name_hi AS city_name_hi
         FROM candidate_profiles cp
         LEFT JOIN cities c ON c.id = cp.current_city_id
         WHERE cp.user_id = $1`,
        [user.id],
      ),
      this.db.many<any>(
        `SELECT m.id AS membership_id, m.org_id, o.display_name, o.slug, o.type AS org_type,
                o.status AS org_status, o.verification_scope,
                COALESCE(ARRAY_AGG(DISTINCT mr.role) FILTER (WHERE mr.role IS NOT NULL), ARRAY[]::TEXT[]) AS roles,
                COALESCE(ARRAY_AGG(DISTINCT obs.branch_id) FILTER (WHERE obs.branch_id IS NOT NULL), ARRAY[]::UUID[]) AS scoped_branch_ids
         FROM org_memberships m
         JOIN organizations o ON o.id = m.org_id
         LEFT JOIN membership_roles mr ON mr.membership_id = m.id
         LEFT JOIN org_branch_scopes obs ON obs.membership_id = m.id AND obs.org_id = m.org_id
         WHERE m.user_id = $1 AND m.status = 'ACTIVE'
         GROUP BY m.id, o.id
         ORDER BY o.display_name ASC`,
        [user.id],
      ),
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
        [user.id],
      ),
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(DISTINCT cm.conversation_id)::int AS cnt
         FROM conversation_members cm
         JOIN messages m ON m.conversation_id = cm.conversation_id
         WHERE cm.user_id = $1
           AND m.sender_user_id <> $1
           AND m.sent_at > COALESCE(cm.last_read_at, '1970-01-01'::timestamptz)`,
        [user.id],
      ),
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM sourcing_invites WHERE candidate_id = $1 AND status = 'SENT'`,
        [user.id],
      ),
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM offers o
         JOIN applications a ON a.id = o.application_id
         WHERE a.candidate_id = $1 AND o.status = 'SENT' AND (o.expires_at IS NULL OR o.expires_at > NOW())`,
        [user.id],
      ),
      this.db.oneOrNull<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM joining_cases jc
         WHERE jc.candidate_id = $1
           AND jc.lifecycle_state NOT IN ('JOINED', 'DID_NOT_START', 'WITHDRAWN', 'CANCELLED')
           AND jc.candidate_claim_at IS NULL`,
        [user.id],
      ),
    ]);

    const recruiterOrgs = memberships
      .filter((m) => (m.roles || []).some((r: OrgRole) => RECRUITER_MODE_ROLES.includes(r)))
      .map((m) => {
        const roles: string[] = m.roles || [];
        const isOwner = roles.includes('ORG_OWNER');
        const scopedBranches: string[] = m.scoped_branch_ids || [];
        return {
          org_id: m.org_id,
          membership_id: m.membership_id,
          display_name: m.display_name,
          slug: m.slug,
          org_type: m.org_type,
          org_status: m.org_status,
          verification_scope: m.verification_scope,
          roles,
          is_org_owner: isOwner,
          allowed_branch_ids: isOwner || scopedBranches.length === 0 ? null : scopedBranches,
        };
      });

    const allowedModes: Array<'CANDIDATE' | 'RECRUITER'> = ['CANDIDATE'];
    if (recruiterOrgs.length > 0) {
      allowedModes.push('RECRUITER');
    }

    const selectedOrg =
      (requestedOrgId ? recruiterOrgs.find((o) => o.org_id === requestedOrgId) : null) ||
      recruiterOrgs[0] ||
      null;

    return {
      profile_summary: {
        user_id: userRow?.id ?? user.id,
        display_name: profile?.display_name || 'Candidate',
        headline: profile?.headline || null,
        city_name: profile?.city_name || null,
        city_name_hi: profile?.city_name_hi || null,
        discoverability: profile?.discoverability || 'PRIVATE',
        status: userRow?.status || 'ACTIVE',
        platform_role: userRow?.platform_role || 'USER',
        onboarding_completed: Boolean(profile?.headline && profile?.city_name),
      },
      allowed_modes: allowedModes,
      selected_org_id: selectedOrg?.org_id ?? null,
      organizations: recruiterOrgs,
      locale: userRow?.locale === 'hi' ? 'hi' : 'en',
      counts: {
        unread_notifications: unreadNotifRow?.cnt ?? 0,
        recent_conversations: convRow?.cnt ?? 0,
        pending_invites: pendingInviteRow?.cnt ?? 0,
        pending_offers: pendingOfferRow?.cnt ?? 0,
        pending_joining_confirmations: pendingJoiningRow?.cnt ?? 0,
      },
      feature_flags: {
        demo_adapters_enabled: process.env.ENABLE_DEMO_ADAPTERS !== 'false',
        push_notifications_live: false,
        presigned_upload_live: false,
        live_ats_vendors_pending: ['DARWINBOX_LIVE', 'ZOHO_RECRUIT_LIVE', 'KEKA_LIVE'],
        web_handoff_base_url: process.env.CORS_ORIGIN || 'http://localhost:3000',
      },
    };
  }

  async getCandidateHome(user: AuthUser) {
    const [recommendations, savedRows, upcomingInterviews, pendingOffers, pendingJoining, pendingCheckins] =
      await Promise.all([
        this.discovery.searchJobs({ sort: 'relevance', limit: 10, compact: true }, user),
        this.db.many<{ job_id: string }>(`SELECT job_id FROM saved_jobs WHERE candidate_id = $1`, [user.id]),
        this.db.many<any>(
          `SELECT ib.id, ib.status, s.start_at, s.end_at, s.mode, s.venue_summary,
                  a.id AS application_id, j.id AS job_id, j.public_slug, jv.title, jv.title_hi,
                  o.display_name AS org_name
           FROM interview_bookings ib
           JOIN interview_slots s ON s.id = ib.slot_id
           JOIN applications a ON a.id = ib.application_id
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN organizations o ON o.id = j.hiring_org_id
           WHERE a.candidate_id = $1 AND ib.status IN ('REQUESTED','SCHEDULED','CONFIRMED') AND s.start_at > NOW()
           ORDER BY s.start_at ASC LIMIT 5`,
          [user.id],
        ),
        this.db.many<any>(
          `SELECT o.id, o.status, o.effective_start_date, o.expires_at, o.compensation_json,
                  a.id AS application_id, jv.title, jv.title_hi, org.display_name AS org_name
           FROM offers o
           JOIN applications a ON a.id = o.application_id
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN organizations org ON org.id = j.hiring_org_id
           WHERE a.candidate_id = $1 AND o.status = 'SENT'
           ORDER BY o.created_at DESC LIMIT 5`,
          [user.id],
        ),
        this.db.many<any>(
          `SELECT jc.id, jc.lifecycle_state, jc.confirmation_level, jc.planned_start_date, jc.actual_start_date,
                  jc.candidate_claim_at, jc.employer_claim_at,
                  a.id AS application_id, jv.title, jv.title_hi, org.display_name AS org_name
           FROM joining_cases jc
           JOIN applications a ON a.id = jc.application_id
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN organizations org ON org.id = j.hiring_org_id
           WHERE jc.candidate_id = $1 AND jc.lifecycle_state NOT IN ('DID_NOT_START', 'WITHDRAWN', 'CANCELLED')
           ORDER BY jc.planned_start_date ASC NULLS LAST LIMIT 5`,
          [user.id],
        ),
        this.db.many<any>(
          `SELECT rc.id, rc.joining_case_id, rc.milestone_day, rc.scheduled_for, rc.status, rc.response_state,
                  jv.title, jv.title_hi, org.display_name AS org_name
           FROM retention_checkins rc
           JOIN joining_cases jc ON jc.id = rc.joining_case_id
           JOIN applications a ON a.id = jc.application_id
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           JOIN organizations org ON org.id = j.hiring_org_id
           WHERE jc.candidate_id = $1 AND rc.candidate_status IS NULL AND rc.response_state IN ('PENDING', 'UNANSWERED_OVERDUE')
           ORDER BY rc.scheduled_for ASC LIMIT 5`,
          [user.id],
        ),
      ]);

    return {
      recommended_jobs: recommendations.items,
      saved_job_ids: savedRows.map((r) => r.job_id),
      action_cards: {
        upcoming_interviews: upcomingInterviews,
        pending_offers: pendingOffers,
        joining_cases: pendingJoining,
        pending_checkins: pendingCheckins,
      },
    };
  }

  async getMobileJobDetail(idOrSlug: string, user: AuthUser | null) {
    const detail = await this.discovery.getJobByIdOrSlug(idOrSlug, user);
    const jobId = detail.job.id;

    if (!user) {
      return {
        ...detail,
        is_saved: false,
        pending_terms_change: null,
        candidate_resumes: [],
      };
    }

    const [savedRow, resumes, termsAck] = await Promise.all([
      this.db.oneOrNull(
        `SELECT 1 FROM saved_jobs WHERE candidate_id = $1 AND job_id = $2`,
        [user.id, jobId],
      ),
      this.db.many(
        `SELECT r.id, r.label, r.source_type, r.version, f.original_name, f.scan_status
         FROM resumes r LEFT JOIN files f ON f.id = r.file_id
         WHERE r.candidate_id = $1 AND r.archived_at IS NULL
         ORDER BY r.created_at DESC LIMIT 10`,
        [user.id],
      ),
      detail.my_application && detail.my_application.applied_job_version_id !== detail.job.version_id
        ? this.db.oneOrNull(
            `SELECT id, decision, responded_at FROM terms_acknowledgements
             WHERE application_id = $1 AND job_version_id = $2`,
            [detail.my_application.id, detail.job.version_id],
          )
        : Promise.resolve(null),
    ]);

    const hasUnackedChange = Boolean(
      detail.my_application &&
        detail.my_application.applied_job_version_id !== detail.job.version_id &&
        !termsAck,
    );

    return {
      ...detail,
      is_saved: Boolean(savedRow),
      pending_terms_change: hasUnackedChange
        ? {
            applied_version_id: detail.my_application.applied_job_version_id,
            current_version_id: detail.job.version_id,
            current_version_no: detail.job.version_no,
            requires_response: true,
          }
        : null,
      candidate_resumes: resumes,
    };
  }

  async getRecruiterOverview(user: AuthUser, orgId: string) {
    if (!orgId) {
      throw new BadRequestException({ code: 'ORG_ID_REQUIRED', message: 'org_id query parameter is required.' });
    }

    const ctx = await this.orgAccess.getScopedAccessContext(user, orgId, RECRUITER_MODE_ROLES);

    const org = await this.db.oneOrNull<any>(
      `SELECT id, display_name, legal_name, slug, type, status, verification_scope, verified_at
       FROM organizations WHERE id = $1`,
      [orgId],
    );

    const branches = ctx.allowedBranchIds
      ? await this.db.many<any>(
          `SELECT b.id, b.label, c.name AS city_name, c.name_hi AS city_name_hi
           FROM branches b LEFT JOIN cities c ON c.id = b.city_id
           WHERE b.org_id = $1 AND b.id = ANY($2::uuid[]) ORDER BY b.label ASC`,
          [orgId, ctx.allowedBranchIds],
        )
      : await this.db.many<any>(
          `SELECT b.id, b.label, c.name AS city_name, c.name_hi AS city_name_hi
           FROM branches b LEFT JOIN cities c ON c.id = b.city_id
           WHERE b.org_id = $1 ORDER BY b.label ASC`,
          [orgId],
        );

    const jobFilterSql = ctx.isOrgOwner
      ? ''
      : ctx.assignedJobIds && ctx.assignedJobIds.length > 0
        ? ` AND j.id = ANY($2::uuid[])`
        : ` AND FALSE`;
    const jobParams: any[] = ctx.isOrgOwner
      ? [orgId]
      : ctx.assignedJobIds && ctx.assignedJobIds.length > 0
        ? [orgId, ctx.assignedJobIds]
        : [orgId];

    const [
      jobStats,
      appStats,
      interviewStats,
      joiningStats,
      branchCampaigns,
      overdueActions,
      joiningDisputes,
    ] = await Promise.all([
      this.db.oneOrNull<{ active_jobs: number; draft_jobs: number }>(
        `SELECT
           COUNT(*) FILTER (WHERE j.status = 'PUBLISHED' AND (j.expires_at IS NULL OR j.expires_at > NOW()))::int AS active_jobs,
           COUNT(*) FILTER (WHERE j.status = 'DRAFT')::int AS draft_jobs
         FROM jobs j
         WHERE j.org_id = $1 ${jobFilterSql}`,
        jobParams,
      ),
      this.db.oneOrNull<{ open_applicants: number; shortlisted: number }>(
        `SELECT
           COUNT(*) FILTER (WHERE a.status NOT IN ('REJECTED','WITHDRAWN','HIRED'))::int AS open_applicants,
           COUNT(*) FILTER (WHERE a.status = 'SHORTLISTED')::int AS shortlisted
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
         WHERE j.org_id = $1 ${jobFilterSql}`,
        jobParams,
      ),
      this.db.oneOrNull<{ upcoming_interviews: number }>(
        `SELECT COUNT(*)::int AS upcoming_interviews
         FROM interview_bookings ib
         JOIN interview_slots s ON s.id = ib.slot_id
         JOIN jobs j ON j.id = s.job_id
         WHERE j.org_id = $1 AND ib.status IN ('REQUESTED','SCHEDULED','CONFIRMED') AND s.start_at > NOW()
         ${jobFilterSql}`,
        jobParams,
      ),
      this.db.oneOrNull<{
        pending_joining: number;
        verified_joins: number;
        disputed_joining: number;
      }>(
        `SELECT
           COUNT(*) FILTER (
             WHERE jc.lifecycle_state NOT IN ('DID_NOT_START','WITHDRAWN','CANCELLED','DISPUTED')
               AND jc.confirmation_level NOT IN ('DUAL_CONFIRMED','DISPUTE_RESOLVED_JOINED')
           )::int AS pending_joining,
           COUNT(*) FILTER (
             WHERE jc.confirmation_level IN ('DUAL_CONFIRMED','DISPUTE_RESOLVED_JOINED')
           )::int AS verified_joins,
           COUNT(*) FILTER (WHERE jc.lifecycle_state = 'DISPUTED')::int AS disputed_joining
         FROM joining_cases jc
         JOIN applications a ON a.id = jc.application_id
         JOIN jobs j ON j.id = a.job_id
         WHERE j.org_id = $1 ${jobFilterSql}`,
        jobParams,
      ),
      this.db.many<any>(
        `SELECT
           ct.id AS target_id, ct.campaign_id, c.name AS campaign_name,
           ct.branch_id, b.label AS branch_label,
           rt.label_en AS role_label_en, rt.label_hi AS role_label_hi,
           ct.approved_openings AS approved_target, ct.deadline_date AS target_date, ct.current_version_no AS version_no,
           COUNT(cha.id) FILTER (WHERE cha.attribution_status = 'VERIFIED_JOINED')::int AS verified_joins,
           COUNT(cha.id) FILTER (WHERE cha.attribution_status = 'PENDING_CONFIRMATION')::int AS pending_joining
         FROM campaign_targets ct
         JOIN campaigns c ON c.id = ct.campaign_id
         JOIN branches b ON b.id = ct.branch_id
         JOIN role_titles rt ON rt.id = ct.role_id
         LEFT JOIN campaign_hire_attributions cha ON cha.target_id = ct.id
         WHERE c.org_id = $1
           AND c.status IN ('ACTIVE','DRAFT')
           AND ct.status IN ('ACTIVE','DRAFT','FILLED')
           ${ctx.allowedBranchIds ? 'AND ct.branch_id = ANY($2::uuid[])' : ''}
         GROUP BY ct.id, c.name, b.label, rt.label_en, rt.label_hi
         ORDER BY ct.deadline_date ASC NULLS LAST, b.label ASC
         LIMIT 25`,
        ctx.allowedBranchIds ? [orgId, ctx.allowedBranchIds] : [orgId],
      ),
      this.db.many<any>(
        `SELECT t.id, t.campaign_id, t.target_id, t.task_type, t.entity_id,
                t.status, t.priority, t.title, t.title_hi, t.due_at, t.branch_id, b.label AS branch_label
         FROM campaign_sla_tasks t
         JOIN campaigns c ON c.id = t.campaign_id
         LEFT JOIN branches b ON b.id = t.branch_id
         WHERE c.org_id = $1
           AND t.status = 'OPEN'
           AND t.due_at < NOW()
           ${ctx.allowedBranchIds ? 'AND (t.branch_id IS NULL OR t.branch_id = ANY($2::uuid[]))' : ''}
         ORDER BY t.due_at ASC
         LIMIT 15`,
        ctx.allowedBranchIds ? [orgId, ctx.allowedBranchIds] : [orgId],
      ),
      ctx.roles.some((r) => ['ORG_OWNER', 'HIRING_MANAGER', 'RECRUITER', 'AGENCY_RECRUITER'].includes(r))
        ? this.db.many<any>(
            `SELECT jc.id, jc.application_id, jc.lifecycle_state, jc.confirmation_level,
                    jc.planned_start_date, jc.candidate_claimed_date, jc.employer_claimed_date,
                    jc.dispute_reason, cp.display_name AS candidate_name,
                    jv.title AS job_title, jv.title_hi AS job_title_hi
             FROM joining_cases jc
             JOIN applications a ON a.id = jc.application_id
             JOIN jobs j ON j.id = a.job_id
             JOIN job_versions jv ON jv.id = a.applied_job_version_id
             LEFT JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
             WHERE j.org_id = $1 AND jc.lifecycle_state = 'DISPUTED'
             ${jobFilterSql}
             ORDER BY jc.updated_at DESC LIMIT 10`,
            jobParams,
          )
        : Promise.resolve([]),
    ]);

    const totalApprovedTarget = branchCampaigns.reduce((sum, r) => sum + Number(r.approved_target || 0), 0);
    const totalCampaignPending = branchCampaigns.reduce((sum, r) => sum + Number(r.pending_joining || 0), 0);
    const totalCampaignVerified = branchCampaigns.reduce((sum, r) => sum + Number(r.verified_joins || 0), 0);

    const webBase = process.env.CORS_ORIGIN || 'http://localhost:3000';
    const isOwner = ctx.isOrgOwner;
    const isPlatformAdmin = user.platformRole === 'PLATFORM_ADMIN';

    return {
      organization: {
        ...org,
        roles: ctx.roles,
        is_org_owner: isOwner,
        allowed_branch_ids: ctx.allowedBranchIds,
      },
      branches,
      metrics: {
        active_jobs: jobStats?.active_jobs ?? 0,
        draft_jobs: jobStats?.draft_jobs ?? 0,
        open_applicants: appStats?.open_applicants ?? 0,
        shortlisted: appStats?.shortlisted ?? 0,
        upcoming_interviews: interviewStats?.upcoming_interviews ?? 0,
        approved_target: totalApprovedTarget,
        pending_joining: Math.max(joiningStats?.pending_joining ?? 0, totalCampaignPending),
        verified_joins: Math.max(joiningStats?.verified_joins ?? 0, totalCampaignVerified),
        overdue_sla_actions: overdueActions.length,
        open_joining_disputes: joiningDisputes.length,
      },
      branch_campaigns: branchCampaigns.map((r) => ({
        ...r,
        remaining_hires: Math.max(0, Number(r.approved_target || 0) - Number(r.verified_joins || 0)),
      })),
      overdue_actions: overdueActions,
      joining_disputes: joiningDisputes,
      web_handoffs: {
        billing_setup: {
          mode: 'WEB_HANDOFF',
          allowed: isOwner || ctx.roles.includes('BILLING_MANAGER'),
          url: `${webBase}/employer?tab=billing&org=${orgId}`,
          status: 'DEMO_ADAPTER',
        },
        agency_grants: {
          mode: 'WEB_HANDOFF',
          allowed: isOwner,
          url: `${webBase}/employer?tab=branches&org=${orgId}`,
          status: 'ACTIVE',
        },
        ats_csv_sync: {
          mode: 'WEB_HANDOFF',
          allowed: isOwner || ctx.roles.includes('RECRUITER') || ctx.roles.includes('HIRING_MANAGER'),
          url: `${webBase}/employer?tab=integrations&org=${orgId}`,
          status: 'CSV_PILOT_ACTIVE',
        },
        live_ats_vendors: {
          mode: 'BLOCKED',
          allowed: false,
          url: null,
          status: 'PENDING_VENDOR_CREDENTIALS',
        },
        platform_moderation: {
          mode: 'WEB_HANDOFF',
          allowed: isPlatformAdmin,
          url: isPlatformAdmin ? `${webBase}/admin` : null,
          status: isPlatformAdmin ? 'ACTIVE' : 'FORBIDDEN_NON_ADMIN',
        },
      },
    };
  }
}
