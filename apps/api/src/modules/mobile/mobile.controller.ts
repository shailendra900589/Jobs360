import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, OptionalAuthGuard } from '../../common/auth.guard';
import { MobileService } from './mobile.service';

@ApiTags('Mobile BFF (Minimum Read Endpoints)')
@Controller('mobile')
export class MobileController {
  constructor(private readonly mobile: MobileService) {}

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('bootstrap')
  bootstrap(@CurrentUser() user: AuthUser, @Query('org_id') orgId?: string) {
    return this.mobile.getBootstrap(user, orgId);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('candidate/home')
  candidateHome(@CurrentUser() user: AuthUser) {
    return this.mobile.getCandidateHome(user);
  }

  @UseGuards(OptionalAuthGuard)
  @Get('jobs/:id/detail')
  jobDetail(@CurrentUser() user: AuthUser | null, @Param('id') idOrSlug: string) {
    return this.mobile.getMobileJobDetail(idOrSlug, user);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('recruiter/overview')
  recruiterOverview(@CurrentUser() user: AuthUser, @Query('org_id') orgId: string) {
    return this.mobile.getRecruiterOverview(user, orgId);
  }
}
