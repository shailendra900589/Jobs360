import { Module } from '@nestjs/common';
import { CommonModule } from './common/common.module';
import { AuthModule } from './modules/auth/auth.module';
import { TaxonomyModule } from './modules/taxonomy/taxonomy.module';
import { CandidateModule } from './modules/candidate/candidate.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { InterviewsModule } from './modules/interviews/interviews.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { TrustModule } from './modules/trust/trust.module';
import { BillingModule } from './modules/billing/billing.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { JoiningModule } from './modules/joining/joining.module';
import { ControlTowerModule } from './modules/control-tower/control-tower.module';
import { MobileModule } from './modules/mobile/mobile.module';

@Module({
  imports: [
    CommonModule,
    AuthModule,
    TaxonomyModule,
    CandidateModule,
    OrganizationsModule,
    JobsModule,
    DiscoveryModule,
    ApplicationsModule,
    InterviewsModule,
    MessagingModule,
    TrustModule,
    BillingModule,
    AnalyticsModule,
    IntegrationsModule,
    JoiningModule,
    ControlTowerModule,
    MobileModule,
  ],
})
export class AppModule {}
