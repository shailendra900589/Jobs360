import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Body,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';
import { OrgAccessService, OrgRole } from '../../common/org-access.service';
import { normalizeLookupHash, slugify } from '../../common/crypto.util';
import {
  buildPublicBrandView,
  emptyBrandContent,
  sanitizeAndValidateBrandInput,
} from '../../common/brand.util';
import { BrandMediaService } from './brand-media.service';

@ApiTags('Organizations, Branches & Verification')
@Controller()
export class OrganizationsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
    private readonly brandMedia: BrandMediaService,
  ) {}

  // Public SEO-optimized WebP brand media serving (immutable cached)
  @Get('media/brand/:filename')
  async serveBrandMedia(@Param('filename') filename: string, @Res() res: Response) {
    const file = await this.brandMedia.resolveBrandMediaFile(filename);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    return res.sendFile(file.filePath);
  }

  // Public Employer Brand Page (Phase 1 & Phase 3)
  @Get('companies/:slug')
  async getPublicCompany(@Param('slug') slug: string) {
    const org = await this.db.oneOrNull<any>(
      `SELECT id, type, legal_name, display_name, slug, status, verification_scope,
              verified_at, verification_expires_at, overview, overview_hi, website, created_at
       FROM organizations WHERE slug = $1`,
      [slug],
    );
    if (!org) {
      throw new NotFoundException({ code: 'COMPANY_NOT_FOUND', message: 'Company not found.' });
    }

    const [branches, activeJobs, metricsRow, brandRow] = await Promise.all([
      this.db.many(
        `SELECT b.id, b.label, b.public_landmark, c.name AS city_name, c.name_hi AS city_name_hi,
                l.name AS locality_name, l.name_hi AS locality_name_hi
         FROM branches b
         JOIN cities c ON c.id = b.city_id
         LEFT JOIN localities l ON l.id = b.locality_id
         WHERE b.org_id = $1 AND b.active = TRUE
         ORDER BY b.label ASC`,
        [org.id],
      ),
      this.db.many(
        `SELECT j.id, j.public_slug, j.status, j.first_published_at, j.expires_at, j.last_reconfirmed_at,
                jv.id AS version_id, jv.title, jv.title_hi, jv.fixed_pay_min_minor, jv.fixed_pay_max_minor,
                jv.pay_period, jv.pay_basis, jv.shift_details, jv.work_mode, jv.employment_type, jv.openings, jv.apply_mode
         FROM jobs j
         JOIN job_versions jv ON jv.id = j.live_version_id
         WHERE j.hiring_org_id = $1
           AND j.status = 'PUBLISHED'
           AND j.live_version_id IS NOT NULL
           AND (j.expires_at IS NULL OR j.expires_at > NOW())
           AND (
             j.agency_grant_id IS NULL
             OR EXISTS (
               SELECT 1 FROM agency_grants ag
               WHERE ag.id = j.agency_grant_id
                 AND ag.revoked_at IS NULL
                 AND ag.expires_at > NOW()
             )
           )
         ORDER BY j.first_published_at DESC`,
        [org.id],
      ),
      this.db.oneOrNull<any>(
        `SELECT COUNT(a.id)::int AS total_applications,
                COUNT(a.id) FILTER (WHERE a.status <> 'SUBMITTED')::int AS actioned_applications
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
         WHERE j.hiring_org_id = $1`,
        [org.id],
      ),
      this.db.oneOrNull<any>(
        `SELECT published_json, published_version, published_at
         FROM organization_brands
         WHERE org_id = $1`,
        [org.id],
      ),
    ]);

    const totalApps = metricsRow?.total_applications ?? 0;
    const hiringMetrics =
      totalApps >= 3
        ? {
            eligible: true,
            response_rate_pct: Math.round(((metricsRow.actioned_applications ?? 0) / totalApps) * 100),
            sample_size: totalApps,
          }
        : {
            eligible: false,
            note: 'Response metrics publish once minimum sample (3+ applications) is reached.',
            sample_size: totalApps,
          };

    return {
      organization: org,
      branches,
      active_jobs: activeJobs,
      hiring_metrics: hiringMetrics,
      published_brand: brandRow ? buildPublicBrandView(brandRow.published_json, brandRow) : null,
    };
  }

  // Employer Brand Studio (Draft / Publish / Hiring Brand Lookup)
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/brand')
  async getOrganizationBrand(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, []);
    const canEdit = ctx.roles.includes('ORG_OWNER');

    const [org, row] = await Promise.all([
      this.db.oneOrNull<any>(
        `SELECT id, type, legal_name, display_name, slug, status, overview, overview_hi, website
         FROM organizations WHERE id = $1`,
        [orgId],
      ),
      this.db.oneOrNull<any>(`SELECT * FROM organization_brands WHERE org_id = $1`, [orgId]),
    ]);
    if (!org) {
      throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    }

    const published = row?.published_json ? buildPublicBrandView(row.published_json, row) : null;
    const baseDraft = row?.draft_json
      ? { ...emptyBrandContent(org), ...row.draft_json }
      : row?.published_json
        ? { ...emptyBrandContent(org), ...row.published_json }
        : emptyBrandContent(org);
    const hasUnpublishedChanges = Boolean(
      canEdit &&
        row?.draft_json &&
        (!row.published_json || JSON.stringify(row.draft_json) !== JSON.stringify(row.published_json)),
    );

    return {
      organization: org,
      can_edit: canEdit,
      draft: canEdit ? baseDraft : null,
      published,
      published_version: Number(row?.published_version || 0),
      published_at: row?.published_at ? new Date(row.published_at).toISOString() : null,
      draft_updated_at: canEdit && row?.draft_updated_at ? new Date(row.draft_updated_at).toISOString() : null,
      has_unpublished_changes: hasUnpublishedChanges,
    };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/brand/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 8 * 1024 * 1024 },
    }),
  )
  async uploadOrganizationBrandMedia(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { asset_kind?: string; seo_label?: string },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);

    const org = await this.db.oneOrNull<{ id: string; slug: string; display_name: string }>(
      `SELECT id, slug, display_name FROM organizations WHERE id = $1`,
      [orgId],
    );
    if (!org) {
      throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    }

    if (!file?.buffer) {
      throw new BadRequestException({
        code: 'FILE_REQUIRED',
        message: 'Please attach an image file in the "file" field.',
      });
    }

    const result = await this.brandMedia.processAndSaveBrandImage({
      buffer: file.buffer,
      originalName: file.originalname,
      orgSlug: org.slug,
      orgDisplayName: org.display_name,
      assetKind: body?.asset_kind,
      seoLabel: body?.seo_label,
    });

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORGANIZATION_BRAND',
      resourceId: orgId,
      action: 'ORG_BRAND_MEDIA_UPLOADED',
      metadata: {
        asset_kind: body?.asset_kind || 'project',
        filename: result.filename,
        original_format: result.original_format,
        original_bytes: result.original_bytes,
        optimized_bytes: result.optimized_bytes,
        savings_pct: result.savings_pct,
      },
    });

    return result;
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Put('organizations/:orgId/brand/draft')
  async saveOrganizationBrandDraft(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: any,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const org = await this.db.oneOrNull<{ display_name: string }>(
      `SELECT display_name FROM organizations WHERE id = $1`,
      [orgId],
    );
    const sanitized = sanitizeAndValidateBrandInput(body, org?.display_name || '');

    const row = await this.db.oneOrNull<any>(
      `INSERT INTO organization_brands (org_id, draft_json, draft_updated_at, draft_updated_by, updated_at)
       VALUES ($1, $2::jsonb, NOW(), $3, NOW())
       ON CONFLICT (org_id) DO UPDATE
       SET draft_json = EXCLUDED.draft_json,
           draft_updated_at = NOW(),
           draft_updated_by = $3,
           updated_at = NOW()
       RETURNING *`,
      [orgId, JSON.stringify(sanitized), user.id],
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORGANIZATION_BRAND',
      resourceId: orgId,
      action: 'ORG_BRAND_DRAFT_SAVED',
    });

    const published = row?.published_json ? buildPublicBrandView(row.published_json, row) : null;
    const hasUnpublishedChanges = !row?.published_json || JSON.stringify(row.draft_json) !== JSON.stringify(row.published_json);

    return {
      draft: row.draft_json,
      published,
      published_version: Number(row?.published_version || 0),
      published_at: row?.published_at ? new Date(row.published_at).toISOString() : null,
      draft_updated_at: row?.draft_updated_at ? new Date(row.draft_updated_at).toISOString() : null,
      has_unpublished_changes: hasUnpublishedChanges,
    };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/brand/publish')
  async publishOrganizationBrand(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: any,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);

    return this.db.transaction(async (client) => {
      const orgMeta = (
        await client.query(`SELECT display_name FROM organizations WHERE id = $1`, [orgId])
      ).rows[0];
      let sourcePayload = body && typeof body === 'object' && Object.keys(body).length > 0 ? body : null;
      if (!sourcePayload) {
        const existing = (
          await client.query(`SELECT draft_json FROM organization_brands WHERE org_id = $1 FOR UPDATE`, [orgId])
        ).rows[0];
        if (!existing?.draft_json) {
          throw new BadRequestException({
            code: 'BRAND_DRAFT_REQUIRED',
            message: 'Save brand content before publishing.',
          });
        }
        sourcePayload = existing.draft_json;
      }

      const sanitized = sanitizeAndValidateBrandInput(sourcePayload, orgMeta?.display_name || '');
      const hasAnyContent = Boolean(
        sanitized.logo_url ||
          sanitized.cover_image_url ||
          sanitized.overview ||
          sanitized.overview_hi ||
          sanitized.culture_highlights.length > 0 ||
          sanitized.projects.length > 0 ||
          sanitized.benefits.length > 0 ||
          sanitized.growth_opportunities.length > 0 ||
          sanitized.video_url,
      );
      if (!hasAnyContent) {
        throw new BadRequestException({
          code: 'BRAND_CONTENT_EMPTY',
          message: 'Add at least one brand detail (logo, cover, overview, culture, projects, benefits, growth, or video) before publishing.',
        });
      }

      const row = (
        await client.query(
          `INSERT INTO organization_brands (
             org_id, draft_json, draft_updated_at, draft_updated_by,
             published_json, published_version, published_at, published_by, updated_at
           )
           VALUES ($1, $2::jsonb, NOW(), $3, $2::jsonb, 1, NOW(), $3, NOW())
           ON CONFLICT (org_id) DO UPDATE
           SET draft_json = EXCLUDED.draft_json,
               draft_updated_at = NOW(),
               draft_updated_by = $3,
               published_json = EXCLUDED.published_json,
               published_version = organization_brands.published_version + 1,
               published_at = NOW(),
               published_by = $3,
               updated_at = NOW()
           RETURNING *`,
          [orgId, JSON.stringify(sanitized), user.id],
        )
      ).rows[0];

      // Sync non-empty overviews to organizations record without touching live job versions
      if (sanitized.overview || sanitized.overview_hi) {
        await client.query(
          `UPDATE organizations
           SET overview = CASE WHEN $2 <> '' THEN $2 ELSE overview END,
               overview_hi = CASE WHEN $3 <> '' THEN $3 ELSE overview_hi END,
               updated_at = NOW()
           WHERE id = $1`,
          [orgId, sanitized.overview, sanitized.overview_hi],
        );
      }

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'ORGANIZATION_BRAND',
          resourceId: orgId,
          action: 'ORG_BRAND_PUBLISHED',
          metadata: { published_version: row.published_version },
        },
        client,
      );

      return {
        draft: row.draft_json,
        published: buildPublicBrandView(row.published_json, row),
        published_version: Number(row.published_version),
        published_at: new Date(row.published_at).toISOString(),
        draft_updated_at: new Date(row.draft_updated_at).toISOString(),
        has_unpublished_changes: false,
      };
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/hiring-brand')
  async getHiringBrandForJobAuthoring(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('agency_grant_id') agencyGrantId?: string,
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, [
      'ORG_OWNER',
      'RECRUITER',
      'HIRING_MANAGER',
      'AGENCY_RECRUITER',
    ]);

    let targetOrgId = orgId;
    let isClientBrand = false;

    if (agencyGrantId) {
      const grant = await this.db.oneOrNull<any>(
        `SELECT id, client_org_id
         FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [agencyGrantId, orgId],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'INVALID_AGENCY_GRANT',
          message: 'Active client authorization grant is required to view client branding.',
        });
      }
      targetOrgId = grant.client_org_id;
      isClientBrand = true;
    }

    const [targetOrg, brandRow] = await Promise.all([
      this.db.oneOrNull<any>(
        `SELECT id, display_name, slug, status, type, overview, overview_hi
         FROM organizations WHERE id = $1`,
        [targetOrgId],
      ),
      this.db.oneOrNull<any>(
        `SELECT published_json, published_version, published_at
         FROM organization_brands WHERE org_id = $1`,
        [targetOrgId],
      ),
    ]);
    if (!targetOrg) {
      throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Hiring organization not found.' });
    }

    return {
      hiring_org_id: targetOrg.id,
      hiring_org_name: targetOrg.display_name,
      hiring_org_slug: targetOrg.slug,
      hiring_org_status: targetOrg.status,
      is_client_brand: isClientBrand,
      can_manage_brand: !isClientBrand && ctx.roles.includes('ORG_OWNER'),
      published_brand: brandRow ? buildPublicBrandView(brandRow.published_json, brandRow) : null,
    };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations')
  async createOrganization(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      type?: 'COMPANY' | 'AGENCY';
      legal_name: string;
      display_name: string;
      overview?: string;
      overview_hi?: string;
      website?: string;
    },
  ) {
    if (!body.legal_name?.trim() || !body.display_name?.trim()) {
      throw new BadRequestException({
        code: 'ORG_NAME_REQUIRED',
        message: 'legal_name and display_name are required.',
      });
    }
    const orgType = body.type === 'AGENCY' ? 'AGENCY' : 'COMPANY';
    const slug = slugify(body.display_name);

    return this.db.transaction(async (client) => {
      const org = (
        await client.query(
          `INSERT INTO organizations (type, legal_name, display_name, slug, status, overview, overview_hi, website)
           VALUES ($1, $2, $3, $4, 'UNVERIFIED', $5, $6, $7)
           RETURNING *`,
          [
            orgType,
            body.legal_name.trim(),
            body.display_name.trim(),
            slug,
            body.overview ?? '',
            body.overview_hi ?? '',
            body.website ?? null,
          ],
        )
      ).rows[0];

      const membership = (
        await client.query(
          `INSERT INTO org_memberships (org_id, user_id, status) VALUES ($1, $2, 'ACTIVE') RETURNING id`,
          [org.id, user.id],
        )
      ).rows[0];

      const initialRoles: OrgRole[] =
        orgType === 'AGENCY'
          ? ['ORG_OWNER', 'AGENCY_RECRUITER', 'BILLING_MANAGER']
          : ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'BILLING_MANAGER'];

      for (const role of initialRoles) {
        await client.query(
          `INSERT INTO membership_roles (membership_id, role) VALUES ($1, $2)`,
          [membership.id, role],
        );
      }

      // Grant initial free starter credits
      await client.query(
        `INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key)
         VALUES ($1, 'JOB_POST', 3, 'STARTER_GRANT', $2, $3)
         ON CONFLICT DO NOTHING`,
        [org.id, String(org.id), `starter-grant-${org.id}`],
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: org.id,
          resourceType: 'ORGANIZATION',
          resourceId: org.id,
          action: 'ORGANIZATION_CREATED',
        },
        client,
      );

      return { organization: org, membership_id: membership.id, roles: initialRoles };
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId')
  async getOrganization(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, []);
    const org = await this.db.oneOrNull(`SELECT * FROM organizations WHERE id = $1`, [orgId]);
    const verificationCases = await this.db.many(
      `SELECT * FROM verification_cases WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    const credits = await this.db.many(
      `SELECT credit_type, COALESCE(SUM(delta), 0)::int AS balance
       FROM credit_ledger WHERE org_id = $1 GROUP BY credit_type`,
      [orgId],
    );
    return { organization: org, my_roles: ctx.roles, verification_cases: verificationCases, credits };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch('organizations/:orgId')
  async updateOrganization(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Body() body: any) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const updated = await this.db.oneOrNull(
      `UPDATE organizations
       SET display_name = COALESCE($2, display_name),
           overview = COALESCE($3, overview),
           overview_hi = COALESCE($4, overview_hi),
           website = COALESCE($5, website),
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [orgId, body.display_name ?? null, body.overview ?? null, body.overview_hi ?? null, body.website ?? null],
    );
    return updated;
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/verification-cases')
  async submitVerificationCase(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { type?: 'GSTIN_CIN' | 'DOMAIN_CONTROL' | 'MANUAL_REVIEW' | 'APPEAL'; submitted_notes?: string; evidence_json?: Record<string, any> },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER']);
    const caseType = body.type || 'GSTIN_CIN';

    return this.db.transaction(async (client) => {
      const vc = (
        await client.query(
          `INSERT INTO verification_cases (org_id, type, status, submitted_notes, evidence_json)
           VALUES ($1, $2, 'UNDER_REVIEW', $3, $4::jsonb)
           RETURNING *`,
          [orgId, caseType, body.submitted_notes || '', JSON.stringify(body.evidence_json || {})],
        )
      ).rows[0];

      await client.query(
        `UPDATE organizations SET status = 'UNDER_REVIEW', updated_at = NOW() WHERE id = $1`,
        [orgId],
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'VERIFICATION_CASE',
          resourceId: vc.id,
          action: 'VERIFICATION_SUBMITTED',
        },
        client,
      );

      return vc;
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/members')
  async listMembers(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    const items = await this.db.many(
      `SELECT m.id, m.org_id, m.user_id, m.status, m.created_at,
              COALESCE(cp.display_name, 'Team Member') AS display_name,
              (SELECT ui.display_masked FROM user_identities ui WHERE ui.user_id = m.user_id LIMIT 1) AS identity_masked,
              COALESCE(ARRAY_AGG(mr.role) FILTER (WHERE mr.role IS NOT NULL), ARRAY[]::TEXT[]) AS roles
       FROM org_memberships m
       LEFT JOIN candidate_profiles cp ON cp.user_id = m.user_id
       LEFT JOIN membership_roles mr ON mr.membership_id = m.id
       WHERE m.org_id = $1 AND m.status <> 'REMOVED'
       GROUP BY m.id, cp.display_name
       ORDER BY m.created_at ASC`,
      [orgId],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/members')
  async addMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { email?: string; phone?: string; roles: OrgRole[] },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const targetVal = (body.email || body.phone || '').trim();
    const targetType = body.email ? 'EMAIL' : 'PHONE';
    if (!targetVal || !Array.isArray(body.roles) || body.roles.length === 0) {
      throw new BadRequestException({ code: 'INVALID_MEMBER_PAYLOAD', message: 'Email/phone and roles[] required.' });
    }

    const identity = await this.db.oneOrNull<{ user_id: string }>(
      `SELECT user_id FROM user_identities WHERE type = $1 AND normalized_lookup_hash = $2`,
      [targetType, normalizeLookupHash(targetVal)],
    );
    if (!identity) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Target user must sign in once before being added to an organization.',
      });
    }

    return this.db.transaction(async (client) => {
      const mem = (
        await client.query(
          `INSERT INTO org_memberships (org_id, user_id, status, invited_by)
           VALUES ($1, $2, 'ACTIVE', $3)
           ON CONFLICT (org_id, user_id) DO UPDATE SET status = 'ACTIVE', updated_at = NOW()
           RETURNING *`,
          [orgId, identity.user_id, user.id],
        )
      ).rows[0];

      await client.query(`DELETE FROM membership_roles WHERE membership_id = $1`, [mem.id]);
      for (const r of body.roles) {
        await client.query(`INSERT INTO membership_roles (membership_id, role) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
          mem.id,
          r,
        ]);
      }

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'ORG_MEMBERSHIP',
          resourceId: mem.id,
          action: 'MEMBER_ADDED',
          metadata: { roles: body.roles },
        },
        client,
      );

      return { membership: mem, roles: body.roles };
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch('organizations/:orgId/members/:memberId')
  async updateMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('memberId') memberId: string,
    @Body() body: { roles?: OrgRole[]; status?: 'ACTIVE' | 'SUSPENDED' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    return this.db.transaction(async (client) => {
      const mem = (
        await client.query(
          `UPDATE org_memberships SET status = COALESCE($3, status), updated_at = NOW()
           WHERE id = $1 AND org_id = $2 RETURNING *`,
          [memberId, orgId, body.status ?? null],
        )
      ).rows[0];
      if (!mem) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found.' });
      if (Array.isArray(body.roles) && body.roles.length > 0) {
        await client.query(`DELETE FROM membership_roles WHERE membership_id = $1`, [memberId]);
        for (const r of body.roles) {
          await client.query(`INSERT INTO membership_roles (membership_id, role) VALUES ($1, $2)`, [memberId, r]);
        }
      }
      await this.audit.logAudit(
        { actorUserId: user.id, orgId, resourceType: 'ORG_MEMBERSHIP', resourceId: memberId, action: 'MEMBER_UPDATED' },
        client,
      );
      return mem;
    });
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Delete('organizations/:orgId/members/:memberId')
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('memberId') memberId: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    await this.db.query(
      `UPDATE org_memberships SET status = 'REMOVED', updated_at = NOW() WHERE id = $1 AND org_id = $2`,
      [memberId, orgId],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'ORG_MEMBERSHIP',
      resourceId: memberId,
      action: 'MEMBER_REMOVED',
    });
    return { removed: true };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/branches')
  async listBranches(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, []);
    const items = await this.db.many(
      `SELECT b.*, c.name AS city_name, c.name_hi AS city_name_hi, l.name AS locality_name, l.name_hi AS locality_name_hi
       FROM branches b
       JOIN cities c ON c.id = b.city_id
       LEFT JOIN localities l ON l.id = b.locality_id
       WHERE b.org_id = $1
       ORDER BY b.created_at DESC`,
      [orgId],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/branches')
  async createBranch(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body()
    body: {
      city_id: string;
      locality_id?: string;
      label: string;
      address_private: string;
      public_landmark: string;
      latitude?: number;
      longitude?: number;
    },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    if (!body.city_id || !body.label || !body.address_private || !body.public_landmark) {
      throw new BadRequestException({ code: 'BRANCH_FIELDS_REQUIRED', message: 'Branch city, label, address, and landmark are required.' });
    }
    let lat = body.latitude ?? null;
    let lng = body.longitude ?? null;
    if ((lat === null || lng === null) && body.locality_id) {
      const loc = await this.db.oneOrNull<{ latitude: number; longitude: number }>(
        `SELECT latitude, longitude FROM localities WHERE id = $1`,
        [body.locality_id],
      );
      if (loc) {
        lat = loc.latitude;
        lng = loc.longitude;
      }
    }

    return this.db.oneOrNull(
      `INSERT INTO branches (org_id, city_id, locality_id, label, address_private, public_landmark, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [orgId, body.city_id, body.locality_id ?? null, body.label.trim(), body.address_private.trim(), body.public_landmark.trim(), lat, lng],
    );
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/campaigns')
  async listCampaigns(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, []);
    const items = await this.db.many(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM jobs j WHERE j.campaign_id = c.id) AS jobs_count,
              (SELECT COUNT(a.id)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.campaign_id = c.id) AS applications_count
       FROM campaigns c WHERE c.org_id = $1 ORDER BY c.created_at DESC`,
      [orgId],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/campaigns')
  async createCampaign(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { name: string; starts_at?: string; ends_at?: string },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    if (!body.name?.trim()) {
      throw new BadRequestException({ code: 'CAMPAIGN_NAME_REQUIRED', message: 'Campaign name is required.' });
    }
    return this.db.oneOrNull(
      `INSERT INTO campaigns (org_id, name, starts_at, ends_at, status)
       VALUES ($1, $2, COALESCE($3::timestamptz, NOW()), $4::timestamptz, 'ACTIVE')
       RETURNING *`,
      [orgId, body.name.trim(), body.starts_at ?? null, body.ends_at ?? null],
    );
  }

  // Phase 3: Agency Grants management
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/agency-grants')
  async listAgencyGrants(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'AGENCY_RECRUITER']);
    const items = await this.db.many(
      `SELECT ag.*, aorg.display_name AS agency_name, corg.display_name AS client_name
       FROM agency_grants ag
       JOIN organizations aorg ON aorg.id = ag.agency_org_id
       JOIN organizations corg ON corg.id = ag.client_org_id
       WHERE ag.client_org_id = $1 OR ag.agency_org_id = $1
       ORDER BY ag.created_at DESC`,
      [orgId],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/agency-grants')
  async createAgencyGrant(
    @CurrentUser() user: AuthUser,
    @Param('orgId') clientOrgId: string,
    @Body() body: { agency_org_id: string; scope_json?: Record<string, any>; expires_days?: number },
  ) {
    await this.orgAccess.requireOrgRole(user, clientOrgId, ['ORG_OWNER']);
    if (!body.agency_org_id || body.agency_org_id === clientOrgId) {
      throw new BadRequestException({ code: 'INVALID_AGENCY_ORG', message: 'Distinct agency_org_id is required.' });
    }
    const agency = await this.db.oneOrNull(`SELECT id, type FROM organizations WHERE id = $1`, [body.agency_org_id]);
    if (!agency || agency.type !== 'AGENCY') {
      throw new BadRequestException({ code: 'NOT_AN_AGENCY', message: 'Target organization must be of type AGENCY.' });
    }
    const days = Math.min(Math.max(body.expires_days || 90, 1), 365);
    const grant = await this.db.oneOrNull(
      `INSERT INTO agency_grants (agency_org_id, client_org_id, scope_json, approved_by, expires_at)
       VALUES ($1, $2, $3::jsonb, $4, NOW() + ($5 || ' days')::interval)
       RETURNING *`,
      [body.agency_org_id, clientOrgId, JSON.stringify(body.scope_json || {}), user.id, String(days)],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId: clientOrgId,
      resourceType: 'AGENCY_GRANT',
      resourceId: grant.id,
      action: 'AGENCY_GRANT_CREATED',
    });
    return grant;
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Delete('organizations/:orgId/agency-grants/:grantId')
  async revokeAgencyGrant(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('grantId') grantId: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER']);
    const grant = await this.db.oneOrNull(
      `UPDATE agency_grants SET revoked_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND (client_org_id = $2 OR agency_org_id = $2)
       RETURNING *`,
      [grantId, orgId],
    );
    if (!grant) throw new ForbiddenException({ code: 'GRANT_NOT_FOUND', message: 'Agency grant not found for org.' });
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'AGENCY_GRANT',
      resourceId: grantId,
      action: 'AGENCY_GRANT_REVOKED',
    });
    return { revoked: true, grant };
  }
}
