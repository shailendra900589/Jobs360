import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JobsService } from './jobs.service';
import { DatabaseService } from '../../common/database.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';
import { OrgAccessService } from '../../common/org-access.service';

@ApiTags('Jobs & Templates')
@Controller()
export class JobsController {
  constructor(
    private readonly jobsService: JobsService,
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/jobs')
  listOrgJobs(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.jobsService.listOrgJobs(user, orgId);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/jobs')
  createJob(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Body() body: any) {
    return this.jobsService.createJob(user, orgId, body);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch('organizations/:orgId/jobs/:id/draft')
  updateDraftOrRevise(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.jobsService.updateDraftOrRevise(user, orgId, id, body);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/jobs/:id/transition')
  transitionJob(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { to_state: string; reason_code?: string; expires_days?: number },
  ) {
    return this.jobsService.transitionJob(user, orgId, id, body);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/jobs/:id/reconfirm')
  reconfirmJob(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Param('id') id: string) {
    return this.jobsService.reconfirmJob(user, orgId, id);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/jobs/:id/reopen')
  reopenJob(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Param('id') id: string) {
    return this.jobsService.reopenTerminalJob(user, orgId, id);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('organizations/:orgId/jobs/:id/assignments')
  async listJobAssignments(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') jobId: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);
    const items = await this.db.many(
      `SELECT ja.job_id, ja.membership_id, ja.assignment_role, m.user_id,
              COALESCE(cp.display_name, 'Team Member') AS display_name
       FROM job_assignments ja
       JOIN org_memberships m ON m.id = ja.membership_id
       LEFT JOIN candidate_profiles cp ON cp.user_id = m.user_id
       WHERE ja.job_id = $1 AND m.org_id = $2`,
      [jobId, orgId],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/jobs/:id/assignments')
  async assignJobMember(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') jobId: string,
    @Body() body: { membership_id: string; assignment_role?: 'RECRUITER' | 'HIRING_MANAGER' | 'INTERVIEWER' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'HIRING_MANAGER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);
    const role = body.assignment_role || 'RECRUITER';
    const mem = await this.db.oneOrNull(
      `SELECT id FROM org_memberships WHERE id = $1 AND org_id = $2 AND status = 'ACTIVE'`,
      [body.membership_id, orgId],
    );
    if (!mem) {
      throw new Error('Membership not found in this organization.');
    }
    await this.db.query(
      `INSERT INTO job_assignments (job_id, membership_id, assignment_role)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [jobId, body.membership_id, role],
    );
    return { job_id: jobId, membership_id: body.membership_id, assignment_role: role };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Delete('organizations/:orgId/jobs/:id/assignments/:membershipId')
  async removeJobAssignment(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') jobId: string,
    @Param('membershipId') membershipId: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'HIRING_MANAGER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);
    await this.db.query(
      `DELETE FROM job_assignments WHERE job_id = $1 AND membership_id = $2`,
      [jobId, membershipId],
    );
    return { removed: true };
  }

  // Phase 2: Regional Job Templates
  @Get('job-templates')
  async listTemplates(@Query('city_id') cityId?: string, @Query('role_id') roleId?: string) {
    const items = await this.db.many(
      `SELECT t.*, r.label_en AS role_label_en, r.label_hi AS role_label_hi, c.name AS city_name
       FROM job_templates t
       JOIN role_titles r ON r.id = t.role_id
       LEFT JOIN cities c ON c.id = t.city_id
       WHERE t.is_system = TRUE
         AND ($1::uuid IS NULL OR t.city_id = $1::uuid)
         AND ($2::uuid IS NULL OR t.role_id = $2::uuid)
       ORDER BY t.created_at DESC`,
      [cityId || null, roleId || null],
    );
    return { items };
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('organizations/:orgId/job-templates')
  async createOrgTemplate(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { role_id: string; city_id?: string; name: string; name_hi?: string; template_json: Record<string, any> },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    return this.db.oneOrNull(
      `INSERT INTO job_templates (org_id, role_id, city_id, name, name_hi, template_json, is_system)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, FALSE)
       RETURNING *`,
      [orgId, body.role_id, body.city_id ?? null, body.name, body.name_hi || '', JSON.stringify(body.template_json || {})],
    );
  }
}
