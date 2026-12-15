import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import crypto from 'node:crypto';
import { DatabaseService } from '../../common/database.service';
import { OrgAccessService } from '../../common/org-access.service';
import { AuditService } from '../../common/audit.service';
import { RateLimitService } from '../../common/rate-limit.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Enterprise Integrations (SSO, Webhooks & ATS)')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('organizations/:orgId')
export class IntegrationsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Get('sso-config')
  async getSsoConfig(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const config = await this.db.oneOrNull(`SELECT * FROM org_sso_configs WHERE org_id = $1`, [orgId]);
    return {
      config,
      dependency_note:
        'Live enterprise SSO requires external IdP credentials (Okta/Azure AD/Google Workspace OIDC/SAML). DEMO_SSO provider is supported locally.',
    };
  }

  @Put('sso-config')
  async upsertSsoConfig(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { provider: 'OIDC' | 'SAML' | 'DEMO_SSO'; issuer_url: string; client_id: string; email_domain: string; enabled: boolean },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    if (!body.email_domain || !body.issuer_url || !body.client_id) {
      throw new BadRequestException({ code: 'SSO_FIELDS_REQUIRED', message: 'issuer_url, client_id, and email_domain are required.' });
    }
    const config = await this.db.oneOrNull(
      `INSERT INTO org_sso_configs (org_id, provider, issuer_url, client_id, email_domain, enabled)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (org_id) DO UPDATE
       SET provider = $2, issuer_url = $3, client_id = $4, email_domain = $5, enabled = $6, updated_at = NOW()
       RETURNING *`,
      [orgId, body.provider || 'DEMO_SSO', body.issuer_url, body.client_id, body.email_domain.toLowerCase(), Boolean(body.enabled)],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORG_SSO_CONFIG',
      resourceId: config.id,
      action: 'SSO_CONFIG_UPDATED',
    });
    return config;
  }

  @Get('webhooks')
  async listWebhooks(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER']);
    const items = await this.db.many(
      `SELECT id, org_id, target_url, event_types, enabled, created_at FROM org_webhooks WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    const deliveries = await this.db.many(
      `SELECT * FROM org_webhook_deliveries WHERE org_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [orgId],
    );
    return { items, deliveries };
  }

  @Post('webhooks')
  async createWebhook(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { target_url: string; event_types?: string[] },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    if (!body.target_url?.startsWith('http')) {
      throw new BadRequestException({ code: 'INVALID_WEBHOOK_URL', message: 'Valid http(s) target_url required.' });
    }
    const secret = `whsec_${crypto.randomBytes(16).toString('hex')}`;
    const hook = await this.db.oneOrNull(
      `INSERT INTO org_webhooks (org_id, target_url, signing_secret, event_types, enabled)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING id, org_id, target_url, signing_secret, event_types, enabled, created_at`,
      [orgId, body.target_url, secret, body.event_types || ['application.created', 'application.transitioned', 'interview.booked']],
    );
    return hook;
  }

  @Post('webhook-deliveries/:deliveryId/replay')
  async replayWebhookDelivery(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('deliveryId') deliveryId: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const updated = await this.db.oneOrNull(
      `UPDATE org_webhook_deliveries
       SET status = 'DELIVERED', attempts = attempts + 1, last_http_status = 200, updated_at = NOW()
       WHERE id = $1 AND org_id = $2 RETURNING *`,
      [deliveryId, orgId],
    );
    if (!updated) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Webhook delivery not found.' });
    return updated;
  }

  @Post('ats-exports')
  async createAtsExport(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { connector_type?: 'GENERIC_ATS_DEMO' | 'DARWINBOX_DEMO' | 'ZOHO_RECRUIT_DEMO'; format?: 'JSON' | 'CSV'; branch_id?: string; campaign_id?: string },
  ) {
    const scope = await this.orgAccess.getScopedAccessContext(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    this.rateLimit.enforce(`ats-export:${orgId}`, 10, 60_000);

    if (body.branch_id) {
      this.orgAccess.assertBranchAllowed(scope, body.branch_id);
    }

    const where: string[] = [
      `j.org_id = $1`,
      `(j.agency_grant_id IS NULL OR EXISTS (
         SELECT 1 FROM agency_grants ag
         WHERE ag.id = j.agency_grant_id AND ag.agency_org_id = j.org_id
           AND ag.client_org_id = j.hiring_org_id
           AND ag.revoked_at IS NULL AND ag.expires_at > NOW()
       ))`,
    ];
    const params: any[] = [orgId];

    if (!scope.isOrgOwner) {
      params.push(scope.assignedJobIds || []);
      where.push(`j.id = ANY($${params.length}::uuid[])`);
    }
    if (!scope.isOrgOwner && scope.allowedBranchIds !== null) {
      params.push(scope.allowedBranchIds);
      where.push(`COALESCE(js.branch_id, jc.branch_id) = ANY($${params.length}::uuid[])`);
    }
    if (body.branch_id) {
      params.push(body.branch_id);
      where.push(`COALESCE(js.branch_id, jc.branch_id) = $${params.length}::uuid`);
    }
    if (body.campaign_id) {
      params.push(body.campaign_id);
      where.push(`j.campaign_id = $${params.length}::uuid`);
    }

    // Scoped strictly to org, active agency grant, branch scope, and assigned jobs (no blanket talent export!)
    const records = await this.db.many(
      `SELECT a.id AS application_id, a.status, a.submitted_at, jv.title AS job_title,
              cp.display_name AS candidate_name, cp.headline,
              COALESCE(js.branch_id, jc.branch_id) AS branch_id,
              j.campaign_id
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
       LEFT JOIN job_sites js ON js.id = a.site_id
       LEFT JOIN joining_cases jc ON jc.application_id = a.id AND jc.lifecycle_state NOT IN ('CANCELLED', 'WITHDRAWN')
       WHERE ${where.join(' AND ')}
       ORDER BY a.submitted_at DESC`,
      params,
    );

    const exp = await this.db.oneOrNull(
      `INSERT INTO org_ats_exports (org_id, requested_by, format, connector_type, record_count, status)
       VALUES ($1, $2, $3, $4, $5, 'COMPLETED') RETURNING *`,
      [orgId, user.id, body.format || 'JSON', body.connector_type || 'GENERIC_ATS_DEMO', records.length],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ATS_EXPORT',
      resourceId: exp.id,
      action: 'ATS_APPLICANT_EXPORT',
      metadata: { record_count: records.length, connector: exp.connector_type },
    });

    return {
      export: exp,
      adapter_notice: 'Demo ATS connector export (scoped strictly to your org applicants; no unconsented talent data).',
      records,
    };
  }

  @Get('ats-exports')
  async listAtsExports(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER']);
    const items = await this.db.many(
      `SELECT * FROM org_ats_exports WHERE org_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [orgId],
    );
    return { items };
  }
}
