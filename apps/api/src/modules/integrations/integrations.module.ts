import { Module } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { AtsSyncController } from './ats-sync.controller';
import { AtsSyncService } from './ats-sync.service';

@Module({
  controllers: [IntegrationsController, AtsSyncController],
  providers: [AtsSyncService],
  exports: [AtsSyncService],
})
export class IntegrationsModule {}
