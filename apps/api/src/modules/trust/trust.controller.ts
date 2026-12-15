import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { AdminGuard, AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Trust, Notifications, Support & Admin')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class TrustController {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  @Get('me/notification-preferences')
  async listNotificationPreferences(@CurrentUser() user: AuthUser) {
    const items = await this.db.many(
      `SELECT event_group, channel, enabled, quiet_hours
       FROM notification_preferences
       WHERE user_id = $1
       ORDER BY event_group ASC, channel ASC`,
      [user.id],
    );
    return { items };
  }

  @Post('me/notification-preferences')
  async upsertNotificationPreference(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      event_group: string;
      channel?: 'IN_APP' | 'EMAIL' | 'SMS' | 'PUSH';
      enabled: boolean;
      quiet_hours?: string | null;
    },
  ) {
    if (!body.event_group?.trim() || typeof body.enabled !== 'boolean') {
      throw new BadRequestException({
        code: 'INVALID_NOTIFICATION_PREFERENCE',
        message: 'event_group and boolean enabled are required.',
      });
    }
    const channel = body.channel || 'IN_APP';
    if (!['IN_APP', 'EMAIL', 'SMS', 'PUSH'].includes(channel)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL', message: 'Invalid notification channel.' });
    }
    return this.db.oneOrNull(
      `INSERT INTO notification_preferences (user_id, event_group, channel, enabled, quiet_hours)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, event_group, channel)
       DO UPDATE SET enabled = $4, quiet_hours = COALESCE($5, notification_preferences.quiet_hours)
       RETURNING *`,
      [user.id, body.event_group.trim().toUpperCase(), channel, body.enabled, body.quiet_hours ?? null],
    );
  }

  @Get('notifications')
  async listNotifications(@CurrentUser() user: AuthUser) {
    const items = await this.db.many(
      `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [user.id],
    );
    const unreadCount = items.filter((n) => n.state === 'UNREAD').length;
    return { unread_count: unreadCount, items };
  }

  @Post('notifications/:id/read')
  async markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const updated = await this.db.oneOrNull(
      `UPDATE notifications SET state = 'READ', read_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, user.id],
    );
    if (!updated) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    return updated;
  }

  @Post('reports')
  async createReport(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      target_type: 'JOB' | 'ORGANIZATION' | 'CONVERSATION' | 'MESSAGE' | 'USER';
      target_id: string;
      reason_code: 'ADVANCE_FEE_SCAM' | 'IMPERSONATION' | 'DUPLICATE_SPAM' | 'MISLEADING_PAY' | 'HARASSMENT' | 'OTHER';
      details?: string;
    },
  ) {
    if (!body.target_type || !body.target_id || !body.reason_code) {
      throw new BadRequestException({ code: 'REPORT_FIELDS_REQUIRED', message: 'target_type, target_id, and reason_code are required.' });
    }
    const report = await this.db.oneOrNull(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason_code, details, status)
       VALUES ($1, $2, $3, $4, $5, 'OPEN') RETURNING *`,
      [user.id, body.target_type, body.target_id, body.reason_code, body.details || ''],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      resourceType: 'REPORT',
      resourceId: report.id,
      action: 'ABUSE_REPORT_SUBMITTED',
      reason: body.reason_code,
    });
    return report;
  }

  @Post('support/tickets')
  async createTicket(
    @CurrentUser() user: AuthUser,
    @Body() body: { category: string; body: string },
  ) {
    if (!body.category?.trim() || !body.body?.trim()) {
      throw new BadRequestException({ code: 'TICKET_FIELDS_REQUIRED', message: 'category and body are required.' });
    }
    return this.db.oneOrNull(
      `INSERT INTO support_tickets (requester_id, category, status, body)
       VALUES ($1, $2, 'OPEN', $3) RETURNING *`,
      [user.id, body.category.trim(), body.body.trim()],
    );
  }

  @Get('support/tickets')
  async listMyTickets(@CurrentUser() user: AuthUser) {
    const items = await this.db.many(
      `SELECT * FROM support_tickets WHERE requester_id = $1 ORDER BY created_at DESC`,
      [user.id],
    );
    return { items };
  }

  // ==================== ADMIN & MODERATION QUEUES ====================

  @UseGuards(AdminGuard)
  @Get('admin/verification-cases')
  async listVerificationCases(@Query('status') status?: string) {
    const items = await this.db.many(
      `SELECT vc.*, o.display_name, o.legal_name, o.slug, o.type AS org_type, o.status AS org_status
       FROM verification_cases vc
       JOIN organizations o ON o.id = vc.org_id
       WHERE ($1::text IS NULL OR vc.status = $1)
       ORDER BY CASE WHEN vc.status = 'UNDER_REVIEW' THEN 0 ELSE 1 END, vc.created_at ASC`,
      [status || null],
    );
    return { items };
  }

  @UseGuards(AdminGuard)
  @Post('admin/verification-cases/:id/decision')
  async decideVerificationCase(
    @CurrentUser() admin: AuthUser,
    @Param('id') caseId: string,
    @Body()
    body: {
      decision: 'VERIFIED' | 'NEEDS_INFO' | 'REJECTED' | 'REVOKED';
      verification_scope?: string;
      reason_code?: string;
      reviewer_notes?: string;
    },
  ) {
    if (!['VERIFIED', 'NEEDS_INFO', 'REJECTED', 'REVOKED'].includes(body.decision)) {
      throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Decision must be VERIFIED, NEEDS_INFO, REJECTED, or REVOKED.' });
    }

    return this.db.transaction(async (client) => {
      const vc = (
        await client.query(`SELECT * FROM verification_cases WHERE id = $1 FOR UPDATE`, [caseId])
      ).rows[0];
      if (!vc) throw new NotFoundException({ code: 'CASE_NOT_FOUND', message: 'Verification case not found.' });

      const updatedCase = (
        await client.query(
          `UPDATE verification_cases
           SET status = $2,
               reviewed_by = $3,
               approved_at = CASE WHEN $2 = 'VERIFIED' THEN NOW() ELSE approved_at END,
               expires_at = CASE WHEN $2 = 'VERIFIED' THEN NOW() + INTERVAL '365 days' ELSE expires_at END,
               reason_code = $4,
               reviewer_notes = $5,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [caseId, body.decision, admin.id, body.reason_code || body.decision, body.reviewer_notes || ''],
        )
      ).rows[0];

      const scope =
        body.decision === 'VERIFIED'
          ? body.verification_scope || `${vc.type} Verified by Platform Admin`
          : null;

      const updatedOrg = (
        await client.query(
          `UPDATE organizations
           SET status = $2,
               verification_scope = COALESCE($3, verification_scope),
               verified_at = CASE WHEN $2 = 'VERIFIED' THEN NOW() ELSE verified_at END,
               verification_expires_at = CASE WHEN $2 = 'VERIFIED' THEN NOW() + INTERVAL '365 days' ELSE verification_expires_at END,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [vc.org_id, body.decision, scope],
        )
      ).rows[0];

      // Notify org owners
      const owners = await client.query<{ user_id: string }>(
        `SELECT m.user_id FROM org_memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         WHERE m.org_id = $1 AND m.status = 'ACTIVE' AND mr.role = 'ORG_OWNER'`,
        [vc.org_id],
      );
      for (const owner of owners.rows) {
        await this.audit.createNotification(
          {
            userId: owner.user_id,
            eventType: 'ORG_VERIFICATION_DECISION',
            title: `Organization verification: ${body.decision}`,
            titleHi: `संगठन सत्यापन निर्णय: ${body.decision}`,
            body: `${updatedOrg.display_name} verification status updated to ${body.decision}.`,
            dedupeKey: `org-verify:${caseId}:${body.decision}`,
            payload: { org_id: vc.org_id, case_id: caseId, decision: body.decision },
          },
          client,
        );
      }

      await this.audit.logAudit(
        {
          actorUserId: admin.id,
          orgId: vc.org_id,
          resourceType: 'VERIFICATION_CASE',
          resourceId: caseId,
          action: `VERIFICATION_${body.decision}`,
          reason: body.reviewer_notes || body.reason_code || '',
        },
        client,
      );

      return { verification_case: updatedCase, organization: updatedOrg };
    });
  }

  @UseGuards(AdminGuard)
  @Get('admin/reports')
  async listReports(@Query('status') status?: string) {
    const items = await this.db.many(
      `SELECT r.*,
              (SELECT jv.title FROM jobs j JOIN job_versions jv ON jv.id = j.live_version_id WHERE j.id = r.target_id) AS target_job_title,
              (SELECT o.display_name FROM organizations o WHERE o.id = r.target_id) AS target_org_name
       FROM reports r
       WHERE ($1::text IS NULL OR r.status = $1)
       ORDER BY CASE WHEN r.status = 'OPEN' THEN 0 ELSE 1 END, r.created_at ASC`,
      [status || null],
    );
    return { items };
  }

  @UseGuards(AdminGuard)
  @Post('admin/reports/:id/decision')
  async decideReport(
    @CurrentUser() admin: AuthUser,
    @Param('id') reportId: string,
    @Body() body: { decision: 'SUSPEND_JOB' | 'REVOKE_ORG' | 'WARN' | 'DISMISS' | 'REINSTATE'; reason_code?: string; notes?: string },
  ) {
    if (!['SUSPEND_JOB', 'REVOKE_ORG', 'WARN', 'DISMISS', 'REINSTATE'].includes(body.decision)) {
      throw new BadRequestException({ code: 'INVALID_MOD_DECISION', message: 'Invalid moderation decision.' });
    }

    return this.db.transaction(async (client) => {
      const report = (await client.query(`SELECT * FROM reports WHERE id = $1 FOR UPDATE`, [reportId])).rows[0];
      if (!report) throw new NotFoundException({ code: 'REPORT_NOT_FOUND', message: 'Report not found.' });

      const nextReportStatus = body.decision === 'DISMISS' ? 'DISMISSED' : 'RESOLVED_ACTIONED';
      await client.query(`UPDATE reports SET status = $2, updated_at = NOW() WHERE id = $1`, [
        reportId,
        nextReportStatus,
      ]);

      // Apply enforcement immediately
      if (body.decision === 'SUSPEND_JOB' && report.target_type === 'JOB') {
        await client.query(`UPDATE jobs SET status = 'SUSPENDED', updated_at = NOW() WHERE id = $1`, [report.target_id]);
        await client.query(
          `INSERT INTO job_state_events (job_id, actor_user_id, from_state, to_state, reason_code)
           VALUES ($1, $2, 'PUBLISHED', 'SUSPENDED', $3)`,
          [report.target_id, admin.id, body.reason_code || 'MODERATION_SUSPENDED'],
        );
      } else if (body.decision === 'REVOKE_ORG' && report.target_type === 'ORGANIZATION') {
        await client.query(`UPDATE organizations SET status = 'REVOKED', updated_at = NOW() WHERE id = $1`, [
          report.target_id,
        ]);
        await client.query(`UPDATE jobs SET status = 'SUSPENDED', updated_at = NOW() WHERE org_id = $1 AND status = 'PUBLISHED'`, [
          report.target_id,
        ]);
      } else if (body.decision === 'REINSTATE' && report.target_type === 'JOB') {
        await client.query(`UPDATE jobs SET status = 'IN_REVIEW', updated_at = NOW() WHERE id = $1`, [report.target_id]);
      }

      const modAction = (
        await client.query(
          `INSERT INTO moderation_actions (report_id, target_type, target_id, staff_id, decision, reason_code, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [reportId, report.target_type, report.target_id, admin.id, body.decision, body.reason_code || report.reason_code, body.notes || ''],
        )
      ).rows[0];

      await this.audit.logAudit(
        {
          actorUserId: admin.id,
          resourceType: report.target_type,
          resourceId: report.target_id,
          action: `MODERATION_${body.decision}`,
          reason: body.notes || body.reason_code || '',
        },
        client,
      );

      return { moderation_action: modAction, report_status: nextReportStatus };
    });
  }

  @UseGuards(AdminGuard)
  @Get('admin/audit-events')
  async listAuditEvents(@Query('limit') limit = '50') {
    const items = await this.db.many(
      `SELECT ae.*, o.display_name AS org_name
       FROM audit_events ae
       LEFT JOIN organizations o ON o.id = ae.org_id
       ORDER BY ae.occurred_at DESC
       LIMIT $1`,
      [Math.min(Math.max(Number(limit) || 50, 1), 200)],
    );
    return { items };
  }

  @UseGuards(AdminGuard)
  @Get('admin/funnel')
  async getPlatformFunnel() {
    const [totals, byCity] = await Promise.all([
      this.db.oneOrNull(
        `SELECT
           (SELECT COUNT(*)::int FROM organizations WHERE status = 'VERIFIED') AS verified_orgs,
           (SELECT COUNT(*)::int FROM jobs WHERE status = 'PUBLISHED' AND (expires_at IS NULL OR expires_at > NOW())) AS active_jobs,
           (SELECT COUNT(*)::int FROM applications WHERE submitted_at >= NOW() - INTERVAL '7 days') AS weekly_applications,
           (SELECT COUNT(*)::int FROM interview_bookings WHERE created_at >= NOW() - INTERVAL '7 days' AND status <> 'CANCELLED') AS weekly_interviews,
           (SELECT COUNT(*)::int FROM applications WHERE status = 'HIRED' AND updated_at >= NOW() - INTERVAL '7 days') AS weekly_hires,
           (SELECT COUNT(*)::int FROM reports WHERE created_at >= NOW() - INTERVAL '7 days') AS weekly_reports`,
      ),
      this.db.many(
        `SELECT c.name AS city_name,
                COUNT(DISTINCT j.id)::int AS active_jobs,
                COUNT(DISTINCT a.id)::int AS applications,
                COUNT(DISTINCT ib.id) FILTER (WHERE ib.status <> 'CANCELLED')::int AS interviews,
                COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'HIRED')::int AS hires
         FROM cities c
         LEFT JOIN branches b ON b.city_id = c.id
         LEFT JOIN job_sites js ON js.branch_id = b.id
         LEFT JOIN job_versions jv ON jv.id = js.job_version_id
         LEFT JOIN jobs j ON j.live_version_id = jv.id AND j.status = 'PUBLISHED'
         LEFT JOIN applications a ON a.job_id = j.id
         LEFT JOIN interview_bookings ib ON ib.application_id = a.id
         GROUP BY c.id, c.name
         ORDER BY applications DESC`,
      ),
    ]);

    return {
      window: 'LAST_7_DAYS',
      totals,
      cohorts_by_city: byCity,
    };
  }
}
