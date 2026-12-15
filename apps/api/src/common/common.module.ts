import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { AuthGuard, OptionalAuthGuard, AdminGuard } from './auth.guard';
import { OrgAccessService } from './org-access.service';
import { IdempotencyService } from './idempotency.service';
import { AuditService } from './audit.service';
import { RateLimitService } from './rate-limit.service';
import { HealthController } from './health.controller';

@Global()
@Module({
  controllers: [HealthController],
  providers: [
    DatabaseService,
    AuthGuard,
    OptionalAuthGuard,
    AdminGuard,
    OrgAccessService,
    IdempotencyService,
    AuditService,
    RateLimitService,
  ],
  exports: [
    DatabaseService,
    AuthGuard,
    OptionalAuthGuard,
    AdminGuard,
    OrgAccessService,
    IdempotencyService,
    AuditService,
    RateLimitService,
  ],
})
export class CommonModule {}
