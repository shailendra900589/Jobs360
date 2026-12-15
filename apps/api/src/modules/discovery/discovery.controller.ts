import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DiscoveryService } from './discovery.service';
import { AuthGuard, AuthUser, CurrentUser, OptionalAuthGuard } from '../../common/auth.guard';

@ApiTags('Public Discovery & Recommendations')
@Controller()
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @UseGuards(OptionalAuthGuard)
  @Get('jobs')
  searchJobs(
    @CurrentUser() user: AuthUser | null,
    @Query('query') query?: string,
    @Query('q') q?: string,
    @Query('city') city?: string,
    @Query('locality') locality?: string,
    @Query('radius_km') radius_km?: string,
    @Query('role') role?: string,
    @Query('shift') shift?: string,
    @Query('employment_type') employment_type?: string,
    @Query('work_mode') work_mode?: string,
    @Query('salary_min_minor') salary_min_minor?: string,
    @Query('salary_period') salary_period?: string,
    @Query('verified_only') verified_only?: string,
    @Query('resume_required') resume_required?: string,
    @Query('sort') sort?: 'relevance' | 'freshness' | 'pay' | 'distance',
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
    @Query('compact') compact?: string,
  ) {
    return this.discovery.searchJobs(
      {
        query: query ?? q,
        city,
        locality,
        radius_km: radius_km ? Number(radius_km) : undefined,
        role,
        shift,
        employment_type,
        work_mode,
        salary_min_minor: salary_min_minor ? Number(salary_min_minor) : undefined,
        salary_period,
        verified_only: verified_only === 'true',
        resume_required,
        sort,
        limit: limit ? Number(limit) : undefined,
        cursor,
        compact: compact === 'true',
      },
      user,
    );
  }

  @UseGuards(OptionalAuthGuard)
  @Get('jobs/:slug')
  getJobDetail(@CurrentUser() user: AuthUser | null, @Param('slug') slug: string) {
    return this.discovery.getJobBySlug(slug, user);
  }

  @Get('search-index/jobs')
  getIndexableJobs() {
    return this.discovery.getIndexableJobs();
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('me/recommendations')
  getRecommendations(@CurrentUser() user: AuthUser) {
    return this.discovery.searchJobs({ sort: 'relevance', limit: 15 }, user);
  }
}
