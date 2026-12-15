import { Body, Controller, Get, Headers, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InterviewsService } from './interviews.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Interviews, Walk-in Passes & Offers')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class InterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get('organizations/:orgId/interview-slots')
  listOrgSlots(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('job_id') jobId?: string,
  ) {
    return this.interviews.listOrgSlots(user, orgId, jobId);
  }

  @Post('organizations/:orgId/interview-slots')
  createSlot(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Body() body: any) {
    return this.interviews.createSlot(user, orgId, body);
  }

  @Post('organizations/:orgId/interviews/schedule')
  scheduleForApplicant(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { slot_id: string; application_id: string },
  ) {
    return this.interviews.scheduleForApplicant(user, orgId, body);
  }

  @Post('interview-slots/:id/book')
  candidateBook(
    @CurrentUser() user: AuthUser,
    @Param('id') slotId: string,
    @Body() body: { application_id: string },
  ) {
    return this.interviews.candidateBookSlot(user, slotId, body);
  }

  @Post('interviews/:id/reschedule')
  reschedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { new_slot_id: string },
  ) {
    return this.interviews.rescheduleBooking(user, id, body);
  }

  @Post('interviews/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.interviews.cancelBooking(user, id, body?.reason);
  }

  @Post('interviews/:id/confirm')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.interviews.confirmBooking(user, id);
  }

  @Get('interviews/:id/walkin-pass')
  getWalkinPass(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.interviews.getWalkinPass(user, id);
  }

  @Post('organizations/:orgId/interviews/:id/checkin')
  checkin(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { code?: string; method?: 'SIGNED_CODE' | 'STAFFED_FALLBACK' },
  ) {
    return this.interviews.checkinInterview(user, orgId, id, body);
  }

  @Post('organizations/:orgId/interviews/:id/status')
  markOutcome(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { status: 'COMPLETED' | 'NO_SHOW' },
  ) {
    return this.interviews.markInterviewOutcome(user, orgId, id, body);
  }

  @Post('organizations/:orgId/interviews/:id/feedback')
  feedback(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { ratings_json?: Record<string, number>; recommendation?: string; comments?: string },
  ) {
    return this.interviews.submitFeedback(user, orgId, id, body);
  }

  @Post('organizations/:orgId/offers')
  createOffer(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string, @Body() body: any) {
    return this.interviews.createOffer(user, orgId, body);
  }

  @Post('organizations/:orgId/offers/:id/transition')
  transitionOffer(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: { to_state: 'PENDING_APPROVAL' | 'SENT' | 'REVOKED' },
  ) {
    return this.interviews.transitionOffer(user, orgId, id, body);
  }

  @Get('me/offers')
  listMyOffers(@CurrentUser() user: AuthUser) {
    return this.interviews.listCandidateOffers(user);
  }

  @Post('offers/:id/respond')
  respondOffer(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { decision: 'ACCEPTED' | 'DECLINED' },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.interviews.respondToOffer(user, id, body, idempotencyKey);
  }
}
