import { Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApplicationsService } from './applications.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Applications & Pipeline')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class ApplicationsController {
  constructor(private readonly appsService: ApplicationsService) {}

  @Post('jobs/:id/applications')
  applyToJob(
    @CurrentUser() user: AuthUser,
    @Param('id') jobId: string,
    @Body()
    body: {
      job_version_id?: string;
      site_id?: string | null;
      resume_id?: string | null;
      answers?: Array<{ question_id: string; answer: any }>;
    },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.appsService.applyToJob(user, jobId, body, idempotencyKey);
  }

  @Get('me/applications')
  listMyApplications(@CurrentUser() user: AuthUser) {
    return this.appsService.listCandidateApplications(user);
  }

  @Get('me/applications/:id')
  getMyApplicationDetail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.appsService.getCandidateApplicationDetail(user, id);
  }

  @Post('me/applications/:id/withdraw')
  withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { reason_code?: string }) {
    return this.appsService.withdrawApplication(user, id, body?.reason_code);
  }

  @Post('me/applications/:id/terms-response')
  termsResponse(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { job_version_id: string; decision: 'ACKNOWLEDGED_CONTINUE' | 'WITHDRAWN_ON_CHANGE' },
  ) {
    return this.appsService.respondToTermsChange(user, id, body);
  }

  @Get('organizations/:orgId/jobs/:id/applications')
  listJobApplications(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') jobId: string,
  ) {
    return this.appsService.listJobApplications(user, orgId, jobId);
  }

  @Get('organizations/:orgId/applications')
  listOrgApplications(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.appsService.listOrgApplications(user, orgId);
  }

  @Post('organizations/:orgId/applications/:id/transition')
  transitionApplication(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { to_state: string; reason_code?: string; expected_version?: number },
  ) {
    return this.appsService.transitionApplication(user, orgId, id, body);
  }

  @Post('organizations/:orgId/applications/bulk-transition')
  bulkTransition(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { application_ids: string[]; to_state: string; reason_code?: string },
  ) {
    return this.appsService.bulkTransitionApplications(user, orgId, body);
  }

  @Post('organizations/:orgId/applications/:id/notes')
  addNote(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { body: string; visibility?: 'ORG_INTERNAL' | 'HIRING_TEAM' },
  ) {
    return this.appsService.addRecruiterNote(user, orgId, id, body);
  }
}
