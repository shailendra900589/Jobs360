import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';
import { ControlTowerService, SlaConfig, CapacityAssumptionsConfig } from './control-tower.service';

@ApiTags('Bulk Hiring Control Tower (V2.2)')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('organizations/:orgId')
export class ControlTowerController {
  constructor(private readonly controlTower: ControlTowerService) {}

  // ============================================================
  // BRANCH SCOPE PERMISSIONS
  // ============================================================

  @Get('members/:membershipId/branch-scopes')
  listBranchScopes(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('membershipId') membershipId: string,
  ) {
    return this.controlTower.listMemberBranchScopes(user, orgId, membershipId);
  }

  @Post('members/:membershipId/branch-scopes')
  grantBranchScope(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: { branch_id: string },
  ) {
    return this.controlTower.grantMemberBranchScope(user, orgId, membershipId, body.branch_id);
  }

  @Delete('members/:membershipId/branch-scopes/:branchId')
  revokeBranchScope(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('membershipId') membershipId: string,
    @Param('branchId') branchId: string,
  ) {
    return this.controlTower.revokeMemberBranchScope(user, orgId, membershipId, branchId);
  }

  // ============================================================
  // CAMPAIGN SETUP & VERSIONED TARGETS
  // ============================================================

  @Post('control-tower/campaigns')
  createCampaign(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Body()
    body: {
      name: string;
      description?: string;
      starts_at?: string;
      ends_at?: string;
      owner_membership_id?: string;
      agency_grant_id?: string;
      hiring_org_id?: string;
      sla_config?: Partial<SlaConfig>;
      capacity_assumptions?: Partial<CapacityAssumptionsConfig>;
      targets?: Array<{
        branch_id: string;
        role_id: string;
        approved_openings: number;
        deadline_date: string;
        owner_membership_id?: string;
        status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
        reason?: string;
      }>;
    },
  ) {
    return this.controlTower.createControlTowerCampaign(user, orgId, body);
  }

  @Patch('control-tower/campaigns/:campaignId')
  updateCampaign(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'ARCHIVED';
      ends_at?: string | null;
      owner_membership_id?: string;
      sla_config?: Partial<SlaConfig>;
      capacity_assumptions?: Partial<CapacityAssumptionsConfig>;
    },
  ) {
    return this.controlTower.updateCampaignConfig(user, orgId, campaignId, body);
  }

  @Post('control-tower/campaigns/:campaignId/targets')
  createTarget(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Body()
    body: {
      branch_id: string;
      role_id: string;
      approved_openings: number;
      deadline_date: string;
      owner_membership_id?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
      reason?: string;
    },
  ) {
    return this.controlTower.createTarget(user, orgId, campaignId, body);
  }

  @Patch('control-tower/campaigns/:campaignId/targets/:targetId')
  reviseTarget(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Param('targetId') targetId: string,
    @Body()
    body: {
      approved_openings?: number;
      deadline_date?: string;
      owner_membership_id?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'FILLED' | 'CANCELLED';
      reason: string;
    },
  ) {
    return this.controlTower.reviseTarget(user, orgId, campaignId, targetId, body);
  }

  @Get('control-tower/campaigns/:campaignId/targets/:targetId/revisions')
  listTargetRevisions(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Param('targetId') targetId: string,
  ) {
    return this.controlTower.listTargetRevisions(user, orgId, campaignId, targetId);
  }

  // ============================================================
  // CONTROL TOWER PROGRESS, DRILL-DOWN & EXPORTS
  // ============================================================

  @Get('control-tower/campaigns/:campaignId')
  getCampaignControlTower(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Query('branch_id') branch_id?: string,
    @Query('role_id') role_id?: string,
    @Query('status') status?: string,
    @Query('include_capacity_estimates') include_capacity_estimates?: string,
    @Query('lookback_days') lookback_days?: string,
    @Query('min_sample_size') min_sample_size?: string,
    @Query('as_of_date') as_of_date?: string,
  ) {
    return this.controlTower.getCampaignControlTower(user, orgId, campaignId, {
      branch_id,
      role_id,
      status,
      include_capacity_estimates: include_capacity_estimates !== 'false',
      lookback_days: lookback_days ? Number(lookback_days) : undefined,
      min_sample_size: min_sample_size ? Number(min_sample_size) : undefined,
      as_of_date,
    });
  }

  @Get('control-tower/campaigns/:campaignId/targets/:targetId/drilldown')
  getTargetDrilldown(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Param('targetId') targetId: string,
    @Query('include_capacity_estimates') include_capacity_estimates?: string,
    @Query('as_of_date') as_of_date?: string,
  ) {
    return this.controlTower.getTargetDrilldown(user, orgId, campaignId, targetId, {
      include_capacity_estimates: include_capacity_estimates !== 'false',
      as_of_date,
    });
  }

  @Get('control-tower/campaigns/:campaignId/export')
  exportControlTower(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Query('format') format?: 'JSON' | 'CSV',
    @Query('branch_id') branch_id?: string,
    @Query('role_id') role_id?: string,
    @Query('status') status?: string,
  ) {
    return this.controlTower.exportControlTower(user, orgId, campaignId, {
      format,
      branch_id,
      role_id,
      status,
    });
  }

  // ============================================================
  // EXPLICIT ATTRIBUTION & CROSS-BRANCH TRANSFERS
  // ============================================================

  @Post('control-tower/campaigns/:campaignId/attributions')
  attributeJoiningCase(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Body() body: { joining_case_id: string; target_id: string; reason?: string },
  ) {
    return this.controlTower.attributeJoiningCase(user, orgId, campaignId, body);
  }

  @Post('control-tower/campaigns/:campaignId/attributions/:attributionId/transfer')
  transferAttribution(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Param('attributionId') attributionId: string,
    @Body() body: { to_target_id: string; reason: string },
  ) {
    return this.controlTower.transferAttribution(user, orgId, campaignId, attributionId, body);
  }

  // ============================================================
  // SLA ACTION QUEUE & DEDUPLICATED REMINDERS
  // ============================================================

  @Post('control-tower/campaigns/:campaignId/sla/sync')
  syncSlaTasks(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Body() body: { send_reminders?: boolean; as_of_date?: string } = {},
  ) {
    return this.controlTower.syncCampaignSlaTasks(user, orgId, campaignId, body);
  }

  @Get('control-tower/campaigns/:campaignId/action-queue')
  listActionQueue(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Query('status') status?: string,
    @Query('branch_id') branch_id?: string,
    @Query('priority') priority?: string,
  ) {
    return this.controlTower.listActionQueue(user, orgId, campaignId, { status, branch_id, priority });
  }

  @Post('control-tower/campaigns/:campaignId/action-queue/:taskId/resolve')
  resolveActionQueueTask(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('campaignId') campaignId: string,
    @Param('taskId') taskId: string,
    @Body() body: { status?: 'RESOLVED' | 'CANCELLED'; reason?: string },
  ) {
    return this.controlTower.resolveActionQueueTask(user, orgId, campaignId, taskId, body);
  }
}
