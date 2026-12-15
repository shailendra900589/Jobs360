import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';
import { AtsSyncService, ConnectorType } from './ats-sync.service';

@ApiTags('ATS/HRMS Sync (V2.3)')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('organizations/:orgId/ats-sync')
export class AtsSyncController {
  constructor(private readonly atsSync: AtsSyncService) {}

  @Get('connectors')
  listConnectors(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.atsSync.listConnectors(user, orgId);
  }

  @Post('connectors/:connectorType/approve')
  approveConnector(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('connectorType') connectorType: string,
    @Body() body: { action?: 'APPROVE' | 'DISABLE' } = {},
  ) {
    return this.atsSync.approveOrUpdateConnector(user, orgId, connectorType, body);
  }

  @Get('mappings')
  listMappings(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('entity_type') entityType?: string,
  ) {
    return this.atsSync.listMappings(user, orgId, entityType);
  }

  @Post('mappings')
  upsertMapping(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body()
    body: {
      connector_type?: ConnectorType;
      entity_type: 'APPLICATION' | 'OFFER' | 'JOINING_CASE' | 'CAMPAIGN_TARGET';
      external_id: string;
      internal_id: string;
    },
  ) {
    return this.atsSync.upsertMapping(user, orgId, body);
  }

  @Post('csv/preview')
  previewCsv(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body()
    body: {
      csv_text: string;
      filename?: string;
      connector_type?: ConnectorType;
      column_mapping?: Record<string, string>;
    },
  ) {
    return this.atsSync.previewCsv(user, orgId, body);
  }

  @Post('csv/import')
  importCsv(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body()
    body: {
      csv_text: string;
      filename?: string;
      connector_type?: ConnectorType;
      column_mapping?: Record<string, string>;
    },
  ) {
    return this.atsSync.importCsv(user, orgId, body);
  }

  @Get('batches')
  listBatches(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    return this.atsSync.listBatches(user, orgId);
  }

  @Get('batches/:batchId')
  getBatchDetail(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('batchId') batchId: string,
  ) {
    return this.atsSync.getBatchDetail(user, orgId, batchId);
  }

  @Get('review-queue')
  listReviewQueue(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Query('outcome') outcome?: string,
  ) {
    return this.atsSync.listReviewQueue(user, orgId, outcome);
  }

  @Post('records/:recordId/retry')
  retryRecord(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('recordId') recordId: string,
    @Body()
    body: {
      override_payload?: Record<string, string>;
      map_to_application_id?: string;
      map_to_joining_case_id?: string;
    } = {},
  ) {
    return this.atsSync.retryFailedRecord(user, orgId, recordId, body);
  }

  @Post('records/:recordId/resolve')
  resolveConflict(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('recordId') recordId: string,
    @Body() body: { resolution_note: string },
  ) {
    return this.atsSync.resolveConflictRecord(user, orgId, recordId, body);
  }
}
