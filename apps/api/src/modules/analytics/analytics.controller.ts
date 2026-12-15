import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../../common/database.service';
import { OrgAccessService } from '../../common/org-access.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Employer Analytics & Cohort Funnel')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('organizations/:orgId/analytics')
export class AnalyticsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @Get()
  async getOrgAnalytics(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('days') daysParam = '30',
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'BILLING_MANAGER']);
    const windowDays = Math.min(Math.max(Number(daysParam) || 30, 7), 365);

    const [summary, funnelByRole, credits] = await Promise.all([
      this.db.oneOrNull<any>(
        `SELECT
           (SELECT COUNT(*)::int FROM jobs WHERE org_id = $1 AND status = 'PUBLISHED' AND (expires_at IS NULL OR expires_at > NOW())) AS active_jobs,
           (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.org_id = $1 AND a.submitted_at >= NOW() - ($2 || ' days')::interval) AS total_applications,
           (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.org_id = $1 AND a.status IN ('SUBMITTED', 'IN_REVIEW')) AS applications_requiring_action,
           (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.org_id = $1 AND a.status <> 'SUBMITTED' AND a.submitted_at >= NOW() - ($2 || ' days')::interval) AS responded_applications,
           (SELECT COUNT(DISTINCT ib.application_id)::int FROM interview_bookings ib JOIN applications a ON a.id = ib.application_id JOIN jobs j ON j.id = a.job_id WHERE j.org_id = $1 AND ib.status <> 'CANCELLED' AND ib.created_at >= NOW() - ($2 || ' days')::interval) AS interviewed_applicants,
           (SELECT COUNT(*)::int FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id JOIN jobs j ON j.id = s.job_id WHERE j.org_id = $1 AND ib.status IN ('SCHEDULED','CONFIRMED') AND s.start_at >= NOW()) AS upcoming_interviews,
           (SELECT COUNT(*)::int FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id JOIN jobs j ON j.id = s.job_id WHERE j.org_id = $1 AND ib.status = 'COMPLETED') AS completed_interviews,
           (SELECT COUNT(*)::int FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id JOIN jobs j ON j.id = s.job_id WHERE j.org_id = $1 AND ib.status IN ('COMPLETED', 'NO_SHOW')) AS terminal_interviews,
           (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.org_id = $1 AND a.status = 'HIRED' AND a.updated_at >= NOW() - ($2 || ' days')::interval) AS confirmed_hires,
           (SELECT COUNT(*)::int FROM reports r JOIN jobs j ON j.id = r.target_id WHERE r.target_type = 'JOB' AND j.org_id = $1 AND r.created_at >= NOW() - ($2 || ' days')::interval) AS fraud_reports`,
        [orgId, String(windowDays)],
      ),
      this.db.many(
        `SELECT rt.label_en AS role_name, rt.label_hi AS role_name_hi,
                COUNT(DISTINCT j.id)::int AS jobs_count,
                COUNT(DISTINCT a.id)::int AS applications,
                COUNT(DISTINCT a.id) FILTER (WHERE a.status IN ('SHORTLISTED', 'INTERVIEW', 'OFFERED', 'ACCEPTED', 'HIRED'))::int AS shortlisted_plus,
                COUNT(DISTINCT ib.application_id) FILTER (WHERE ib.status <> 'CANCELLED')::int AS interviews,
                COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'HIRED')::int AS hires
         FROM jobs j
         JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
         JOIN role_titles rt ON rt.id = jv.role_id
         LEFT JOIN applications a ON a.job_id = j.id AND a.submitted_at >= NOW() - ($2 || ' days')::interval
         LEFT JOIN interview_bookings ib ON ib.application_id = a.id
         WHERE j.org_id = $1
         GROUP BY rt.id, rt.label_en, rt.label_hi
         ORDER BY applications DESC`,
        [orgId, String(windowDays)],
      ),
      this.db.many(
        `SELECT credit_type, COALESCE(SUM(delta), 0)::int AS balance FROM credit_ledger WHERE org_id = $1 GROUP BY credit_type`,
        [orgId],
      ),
    ]);

    const totalApps = summary?.total_applications || 0;
    const terminalInterviews = summary?.terminal_interviews || 0;

    return {
      window_days: windowDays,
      summary,
      rates: {
        recruiter_response_rate: {
          pct: totalApps > 0 ? Math.round((summary.responded_applications / totalApps) * 100) : null,
          numerator: summary.responded_applications,
          denominator: totalApps,
          window_days: windowDays,
        },
        applicant_to_interview_rate: {
          pct: totalApps > 0 ? Math.round((summary.interviewed_applicants / totalApps) * 100) : null,
          numerator: summary.interviewed_applicants,
          denominator: totalApps,
          window_days: windowDays,
        },
        interview_show_rate: {
          pct: terminalInterviews > 0 ? Math.round((summary.completed_interviews / terminalInterviews) * 100) : null,
          numerator: summary.completed_interviews,
          denominator: terminalInterviews,
          window_days: windowDays,
        },
      },
      cohorts_by_role: funnelByRole,
      credits,
    };
  }
}
