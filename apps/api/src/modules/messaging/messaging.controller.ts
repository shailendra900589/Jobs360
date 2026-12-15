import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { MessagingService } from './messaging.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Talent Search, Invites, Contact Grants & Messaging')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('organizations/:orgId/talent')
  searchTalent(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('role') role?: string,
    @Query('skill') skill?: string,
    @Query('city') city?: string,
    @Query('availability') availability?: string,
  ) {
    return this.messaging.searchTalent(user, orgId, { role, skill, city, availability });
  }

  @Post('organizations/:orgId/sourcing-invites')
  sendInvite(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body() body: { candidate_id: string; job_id: string; message?: string },
  ) {
    return this.messaging.sendSourcingInvite(user, orgId, body);
  }

  @Get('me/invites')
  listMyInvites(@CurrentUser() user: AuthUser) {
    return this.messaging.listCandidateInvites(user);
  }

  @Post('me/invites/:id/respond')
  respondInvite(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { decision: 'ACCEPTED' | 'DECLINED' },
  ) {
    return this.messaging.respondToInvite(user, id, body);
  }

  @Get('me/contact-grants')
  listGrants(@CurrentUser() user: AuthUser) {
    return this.messaging.listContactGrants(user);
  }

  @Post('me/contact-grants')
  createGrant(@CurrentUser() user: AuthUser, @Body() body: any) {
    return this.messaging.createContactGrant(user, body);
  }

  @Delete('me/contact-grants/:id')
  revokeGrant(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.messaging.revokeContactGrant(user, id);
  }

  @Post('organizations/:orgId/contact-grants/:id/call-demo')
  callDemo(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('id') grantId: string,
  ) {
    return this.messaging.initiateDemoMaskedCall(user, orgId, grantId);
  }

  @Get('conversations')
  listConversations(@CurrentUser() user: AuthUser) {
    return this.messaging.listConversations(user);
  }

  @Post('conversations')
  ensureConversation(@CurrentUser() user: AuthUser, @Body() body: { application_id: string }) {
    return this.messaging.ensureApplicationConversation(user, body);
  }

  @Get('conversations/:id/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.messaging.listMessages(user, id);
  }

  @Post('conversations/:id/messages')
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { body: string; client_message_id?: string },
  ) {
    return this.messaging.sendMessage(user, id, body);
  }
}
