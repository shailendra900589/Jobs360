import { Module } from '@nestjs/common';
import { OrganizationsController } from './organizations.controller';
import { BrandMediaService } from './brand-media.service';

@Module({
  controllers: [OrganizationsController],
  providers: [BrandMediaService],
  exports: [BrandMediaService],
})
export class OrganizationsModule {}
