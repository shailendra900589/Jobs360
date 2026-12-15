import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { EvidenceRef, JoiningService } from './joining.service';
import { AdminGuard, AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('V2.1 Verified Joining, Retention & Hiring Outcomes')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class JoiningController {
  constructor(private readonly joining: JoiningService) {}

  // ==================== CANDIDATE JOINING PLAN & RETENTION ====================

  @Get('me/joining-cases')
  listMyJoiningCases(@CurrentUser() user: AuthUser) {
    return this.joining.listCandidateJoiningCases(user);
  }

  @Get('me/joining-cases/:id')
  getMyJoiningCase(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.joining.getCandidateJoiningCaseDetail(user, id);
  }

  @Post('me/joining-cases/:id/confirm')
  candidateConfirm(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { actual_start_date: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.confirmJoining(user, id, 'CANDIDATE', null, body, idempotencyKey);
  }

  @Post('me/joining-cases/:id/propose-date')
  candidateProposeDate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      proposed_start_date: string;
      reason: string;
      accept_counter?: boolean;
      evidence_refs?: EvidenceRef[];
      expected_version?: number;
    },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.proposeDateChange(user, id, 'CANDIDATE', null, body, idempotencyKey);
  }

  @Post('me/joining-cases/:id/report-did-not-start')
  candidateReportDidNotStart(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.reportDidNotStart(user, id, 'CANDIDATE', null, body, idempotencyKey);
  }

  @Post('me/joining-cases/:id/flag-discrepancy')
  candidateFlagDiscrepancy(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.flagDiscrepancy(user, id, 'CANDIDATE', null, body, idempotencyKey);
  }

  @Post('me/joining-cases/:id/withdraw')
  candidateWithdraw(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.withdrawJoiningCase(user, id, body || {}, idempotencyKey);
  }

  @Patch('me/joining-cases/:id/checklist/:itemId')
  candidateChecklistUpdate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { status: 'PENDING' | 'COMPLETED'; notes?: string; evidence_file_id?: string | null },
  ) {
    return this.joining.candidateUpdateChecklistItem(user, id, itemId, body);
  }

  @Post('me/retention-checkins/:id/respond')
  candidateRespondCheckin(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: 'ACTIVE' | 'LEFT'; notes?: string; evidence_refs?: EvidenceRef[] },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.recordRetentionCheckin(user, id, 'CANDIDATE', null, body, idempotencyKey);
  }

  // ==================== EMPLOYER JOINING QUEUE & HIRING OUTCOMES ====================

  @Get('organizations/:orgId/joining-cases')
  listOrgJoiningCases(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('branch_id') branch_id?: string,
    @Query('role_id') role_id?: string,
    @Query('source') source?: string,
    @Query('hiring_cohort') hiring_cohort?: string,
    @Query('date_from') date_from?: string,
    @Query('date_to') date_to?: string,
    @Query('bucket') bucket?: string,
  ) {
    return this.joining.listOrgJoiningQueue(user, orgId, {
      branch_id,
      role_id,
      source,
      hiring_cohort,
      date_from,
      date_to,
      bucket,
    });
  }

  @Get('organizations/:orgId/joining-cases/:id')
  getOrgJoiningCase(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.joining.getOrgJoiningCaseDetail(user, orgId, id);
  }

  @Patch('organizations/:orgId/joining-cases/:id/plan')
  updateOrgJoiningPlan(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.joining.updateJoiningPlan(user, orgId, id, body);
  }

  @Post('organizations/:orgId/joining-cases/:id/confirm')
  employerConfirm(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { actual_start_date: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.confirmJoining(user, id, 'EMPLOYER', orgId, body, idempotencyKey);
  }

  @Post('organizations/:orgId/joining-cases/:id/propose-date')
  employerProposeDate(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body()
    body: {
      proposed_start_date: string;
      reason: string;
      accept_counter?: boolean;
      evidence_refs?: EvidenceRef[];
      expected_version?: number;
    },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.proposeDateChange(user, id, 'EMPLOYER', orgId, body, idempotencyKey);
  }

  @Post('organizations/:orgId/joining-cases/:id/report-did-not-start')
  employerReportDidNotStart(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.reportDidNotStart(user, id, 'EMPLOYER', orgId, body, idempotencyKey);
  }

  @Post('organizations/:orgId/joining-cases/:id/flag-discrepancy')
  employerFlagDiscrepancy(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { reason: string; evidence_refs?: EvidenceRef[]; expected_version?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.flagDiscrepancy(user, id, 'EMPLOYER', orgId, body, idempotencyKey);
  }

  @Patch('organizations/:orgId/joining-cases/:id/checklist/:itemId')
  employerChecklistUpdate(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { status: 'PENDING' | 'COMPLETED' | 'WAIVED'; notes?: string },
  ) {
    return this.joining.employerUpdateChecklistItem(user, orgId, id, itemId, body);
  }

  @Post('organizations/:orgId/retention-checkins/:id/respond')
  employerRespondCheckin(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { status: 'ACTIVE' | 'LEFT'; notes?: string; evidence_refs?: EvidenceRef[] },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.joining.recordRetentionCheckin(user, id, 'EMPLOYER', orgId, body, idempotencyKey);
  }

  @Post('organizations/:orgId/retention-checkins/send-reminders')
  processReminders(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body?: { as_of_date?: string },
  ) {
    return this.joining.processRetentionReminders(user, orgId, body);
  }

  @Get('organizations/:orgId/analytics/hiring-outcomes')
  getHiringOutcomes(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('branch_id') branch_id?: string,
    @Query('role_id') role_id?: string,
    @Query('source') source?: string,
    @Query('hiring_cohort') hiring_cohort?: string,
    @Query('date_from') date_from?: string,
    @Query('date_to') date_to?: string,
  ) {
    return this.joining.getHiringOutcomesDashboard(user, orgId, {
      branch_id,
      role_id,
      source,
      hiring_cohort,
      date_from,
      date_to,
    });
  }

  // ==================== ADMIN AUTHORIZED DISPUTE REVIEW ====================

  @UseGuards(AdminGuard)
  @Get('admin/joining-cases')
  adminListJoiningCases(@Query('status') status?: string) {
    return this.joining.adminListJoiningCases(status);
  }

  @UseGuards(AdminGuard)
  @Get('admin/joining-cases/:id')
  adminGetJoiningCase(@CurrentUser() admin: AuthUser, @Param('id') id: string) {
    return this.joining.adminGetJoiningCase(admin, id);
  }

  @UseGuards(AdminGuard)
  @Post('admin/joining-cases/:id/resolve')
  adminResolveDispute(
    @CurrentUser() admin: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      resolution: 'CONFIRMED_JOINED' | 'CONFIRMED_DID_NOT_START';
      actual_start_date?: string;
      reason: string;
      evidence_refs?: EvidenceRef[];
    },
  ) {
    return this.joining.adminResolveDispute(admin, id, body);
  }

  @UseGuards(AdminGuard)
  @Post('admin/retention-checkins/:id/resolve')
  adminResolveRetention(
    @CurrentUser() admin: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: 'ACTIVE' | 'LEFT' | 'UNKNOWN'; reason: string; evidence_refs?: EvidenceRef[] },
  ) {
    return this.joining.adminResolveRetentionCheckin(admin, id, body);
  }
}
