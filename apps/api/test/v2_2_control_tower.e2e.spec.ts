import 'dotenv/config';
import 'reflect-metadata';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { AppModule } from '../dist/app.module';
import { ApiExceptionFilter } from '../dist/common/http-exception.filter';
import { DEMO_IDS } from '../dist/database/seed';

function addDaysIso(days: number): string {
  const now = new Date();
  const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
  return dt.toISOString().slice(0, 10);
}

describe('KaamSetu V2.2 — Bulk Hiring Control Tower E2E Suite (3-Branch Campaign)', () => {
  let app: INestApplication;
  const runSuffix = crypto.randomBytes(4).toString('hex');
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal';
  let pool: Pool;

  async function loginViaOtp(type: 'EMAIL' | 'PHONE', value: string, displayName?: string): Promise<string> {
    const start = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/start')
      .send({ type, value })
      .expect(201);

    const verify = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({
        challenge_id: start.body.challenge_id,
        code: start.body.demo_otp_code || '123456',
        display_name: displayName,
      })
      .expect(201);

    return verify.body.access_token;
  }

  async function createAndPublishCampaignJob(
    token: string,
    orgId: string,
    campaignId: string,
    branchId: string,
    roleId: string,
    title: string,
    agencyGrantId?: string,
    hiringOrgId?: string,
  ): Promise<{ jobId: string; siteId: string }> {
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        role_id: roleId,
        campaign_id: campaignId,
        ...(agencyGrantId ? { agency_grant_id: agencyGrantId, hiring_org_id: hiringOrgId } : {}),
        title,
        description: 'Zero-fee verified bulk hiring role with fixed salary and weekly off.',
        work_mode: 'ONSITE',
        employment_type: 'FULL_TIME',
        fixed_pay_min_minor: 1800000,
        fixed_pay_max_minor: 2400000,
        pay_period: 'MONTHLY',
        pay_basis: 'GROSS',
        openings: 5,
        apply_mode: 'PROFILE_ONLY',
        sites: [{ branch_id: branchId, openings: 5 }],
      })
      .expect(201);

    const jobId = draft.body.job.id;
    const siteRow = (
      await pool.query(`SELECT id FROM job_sites WHERE job_version_id = $1 AND branch_id = $2 LIMIT 1`, [
        draft.body.version.id,
        branchId,
      ])
    ).rows[0];
    const siteId = siteRow.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    return { jobId, siteId };
  }

  async function applyOfferAccept(
    empToken: string,
    candToken: string,
    orgId: string,
    jobId: string,
    siteId: string,
    branchId: string,
    plannedStartDate: string,
  ): Promise<{ applicationId: string; offerId: string; joiningCaseId: string }> {
    const applyRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ site_id: siteId })
      .expect(201);
    const applicationId = applyRes.body.id;

    const offerRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/offers`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        application_id: applicationId,
        compensation_json: { fixed_monthly_inr: 21000 },
        effective_start_date: plannedStartDate,
        expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        branch_id: branchId,
        reporting_instructions: 'Report to Branch HR Desk at 9:30 AM',
        send_immediately: true,
      })
      .expect(201);
    const offerId = offerRes.body.id;

    const acceptRes = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .set('Idempotency-Key', `accept-${offerId}`)
      .send({ decision: 'ACCEPTED' })
      .expect(201);

    return {
      applicationId,
      offerId,
      joiningCaseId: acceptRes.body.joining_case.id,
    };
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
  });

  it('1. Three-branch campaign E2E: versioned target revisions, duplicate joining events, cross-branch transfers, deadline calculations, and full reconciliation', async () => {
    const empToken = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const orgId = DEMO_IDS.orgMetroKart;
    const roleId = DEMO_IDS.roleWarehouse;

    // Create 3 fresh branches for clean three-branch isolation & exact reconciliation
    const createBranch = async (label: string) => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/branches`)
        .set('Authorization', `Bearer ${empToken}`)
        .send({
          city_id: DEMO_IDS.cityBengaluru,
          label: `${label} [${runSuffix}]`,
          address_private: `Plot 12, ${label}`,
          public_landmark: `Near ${label} Metro`,
        })
        .expect(201);
      return res.body.id as string;
    };

    const branchA = await createBranch('CT Branch North');
    const branchB = await createBranch('CT Branch East');
    const branchC = await createBranch('CT Branch South');

    const deadlineOnTrack = addDaysIso(20); // ON_TRACK
    const deadlineAtRisk = addDaysIso(3); // AT_RISK (<= 7 days)
    const deadlineOverdue = addDaysIso(-2); // OVERDUE (< 0 days)

    // 1. Setup 3-branch campaign with versioned targets (v1)
    const campRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        name: `3-Branch Bulk Drive [${runSuffix}]`,
        description: 'V2.2 Three-branch control tower verification campaign',
        sla_config: {
          applicant_review_hours: 24,
          interview_schedule_hours: 24,
          joining_confirm_hours: 12,
          reminder_cooldown_hours: 24,
        },
        capacity_assumptions: { lookback_days: 90, min_sample_size: 5 },
        targets: [
          { branch_id: branchA, role_id: roleId, approved_openings: 3, deadline_date: deadlineOnTrack, reason: 'Initial North target' },
          { branch_id: branchB, role_id: roleId, approved_openings: 2, deadline_date: deadlineAtRisk, reason: 'Initial East target' },
          { branch_id: branchC, role_id: roleId, approved_openings: 2, deadline_date: deadlineOverdue, reason: 'Initial South target' },
        ],
      })
      .expect(201);

    const campaignId = campRes.body.campaign.id as string;
    const targetA = campRes.body.targets.find((t: any) => t.branch_id === branchA);
    const targetB = campRes.body.targets.find((t: any) => t.branch_id === branchB);
    const targetC = campRes.body.targets.find((t: any) => t.branch_id === branchC);
    expect(targetA.current_version_no).toBe(1);
    expect(targetB.current_version_no).toBe(1);
    expect(targetC.current_version_no).toBe(1);

    // 2. Revise Branch A target: reject without reason (400), then revise 3 -> 5 openings with audit reason (v2)
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetA.id}`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ approved_openings: 5, reason: '' })
      .expect(400);

    const revRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetA.id}`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ approved_openings: 5, reason: 'Ops approved +2 additional headcount for peak season' })
      .expect(200);
    expect(revRes.body.target.current_version_no).toBe(2);
    expect(revRes.body.target.approved_openings).toBe(5);
    expect(revRes.body.revision.previous_approved_openings).toBe(3);
    expect(revRes.body.revision.new_approved_openings).toBe(5);

    // 3. Create & publish campaign jobs across all 3 branches + upcoming open interview slots
    const jobA = await createAndPublishCampaignJob(empToken, orgId, campaignId, branchA, roleId, `Warehouse North [${runSuffix}]`);
    const jobB = await createAndPublishCampaignJob(empToken, orgId, campaignId, branchB, roleId, `Warehouse East [${runSuffix}]`);
    const jobC = await createAndPublishCampaignJob(empToken, orgId, campaignId, branchC, roleId, `Warehouse South [${runSuffix}]`);

    const slotStart = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const slotEnd = new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString();

    const createSlot = async (jobId: string, siteId: string, capacity: number) => {
      const s = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/interview-slots`)
        .set('Authorization', `Bearer ${empToken}`)
        .send({
          job_id: jobId,
          site_id: siteId,
          start_at: slotStart,
          end_at: slotEnd,
          capacity,
          mode: 'WALK_IN',
          venue_summary: 'Branch Interview Desk',
          landmark: 'Near Main Gate',
        })
        .expect(201);
      return s.body.id as string;
    };

    const slotA = await createSlot(jobA.jobId, jobA.siteId, 4);
    await createSlot(jobB.jobId, jobB.siteId, 3);
    await createSlot(jobC.jobId, jobC.siteId, 2);

    // 4. Onboard 3 distinct candidates into the campaign
    const cand1Token = await loginViaOtp('EMAIL', `ct_c1_${runSuffix}@demo.kaamsetu.in`, 'CT Cand One');
    const cand2Token = await loginViaOtp('EMAIL', `ct_c2_${runSuffix}@demo.kaamsetu.in`, 'CT Cand Two');
    const cand3Token = await loginViaOtp('EMAIL', `ct_c3_${runSuffix}@demo.kaamsetu.in`, 'CT Cand Three');

    const startDate = addDaysIso(0);
    const c1 = await applyOfferAccept(empToken, cand1Token, orgId, jobA.jobId, jobA.siteId, branchA, startDate);
    const c2 = await applyOfferAccept(empToken, cand2Token, orgId, jobA.jobId, jobA.siteId, branchA, addDaysIso(4));
    const c3 = await applyOfferAccept(empToken, cand3Token, orgId, jobB.jobId, jobB.siteId, branchB, startDate);

    // Book 1 upcoming interview slot on Branch A so booked=1, open=3, cap=4
    await request(app.getHttpServer())
      .post(`/api/v1/interview-slots/${slotA}/book`)
      .set('Authorization', `Bearer ${cand2Token}`)
      .send({ application_id: c2.applicationId })
      .expect(201);

    // Candidate 1 single-party confirms -> MUST stay in pending_joining_confirmations, NOT verified_joins!
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${c1.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${cand1Token}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    const midTower = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    const midA = midTower.body.targets.find((t: any) => t.id === targetA.id);
    expect(midA.verified_joins).toBe(0);
    expect(midA.pending_joining_confirmations).toBe(2); // C1 single-party + C2 unconfirmed
    expect(midA.single_party_confirmed_joins).toBe(1);

    // Employer confirms Candidate 1 -> DUAL_CONFIRMED -> VERIFIED_JOINED!
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/joining-cases/${c1.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${empToken}`)
      .set('Idempotency-Key', `emp-confirm-${c1.joiningCaseId}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    // Duplicate confirmation retries (idempotent replay AND fresh non-idempotent call) MUST NOT double-count!
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/joining-cases/${c1.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${empToken}`)
      .set('Idempotency-Key', `emp-confirm-${c1.joiningCaseId}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/joining-cases/${c1.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ actual_start_date: startDate })
      .expect(409);

    // Dual-confirm Candidate 3 on Branch B
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${c3.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${cand3Token}`)
      .send({ actual_start_date: startDate })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/joining-cases/${c3.joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    // Verify duplicate manual attribution to another target is rejected (409 HIRE_ALREADY_ATTRIBUTED)
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/attributions`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ joining_case_id: c1.joiningCaseId, target_id: targetB.id })
      .expect(409);

    // 5. Cross-branch transfer: move Candidate 1's verified join from Branch A -> Branch C
    const drillABefore = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetA.id}/drilldown`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(drillABefore.body.verified_joins.length).toBe(1);
    const c1AttrId = drillABefore.body.verified_joins[0].attribution_id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/attributions/${c1AttrId}/transfer`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ to_target_id: targetC.id, reason: 'Reallocated verified hire to Branch South urgent shortage' })
      .expect(201);

    // 6. Full Control Tower Reconciliation & Deadline Verification
    const finalTower = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);

    const rowA = finalTower.body.targets.find((t: any) => t.id === targetA.id);
    const rowB = finalTower.body.targets.find((t: any) => t.id === targetB.id);
    const rowC = finalTower.body.targets.find((t: any) => t.id === targetC.id);

    // After transfer: Branch A=0 verified, 1 pending; Branch B=1 verified, 0 pending; Branch C=1 verified, 0 pending
    expect(rowA.approved_target).toBe(5);
    expect(rowA.verified_joins).toBe(0);
    expect(rowA.pending_joining_confirmations).toBe(1);
    expect(rowA.remaining_hires).toBe(5);
    expect(rowA.upcoming_slots).toEqual({ slot_count: 1, total_capacity: 4, booked_slots: 1, open_slots: 3 });
    expect(rowA.deadline_status).toBe('ON_TRACK');
    expect(rowA.days_to_deadline).toBe(20);

    expect(rowB.approved_target).toBe(2);
    expect(rowB.verified_joins).toBe(1);
    expect(rowB.remaining_hires).toBe(1);
    expect(rowB.upcoming_slots).toEqual({ slot_count: 1, total_capacity: 3, booked_slots: 0, open_slots: 3 });
    expect(rowB.deadline_status).toBe('AT_RISK');
    expect(rowB.days_to_deadline).toBe(3);

    expect(rowC.approved_target).toBe(2);
    expect(rowC.verified_joins).toBe(1);
    expect(rowC.remaining_hires).toBe(1);
    expect(rowC.upcoming_slots).toEqual({ slot_count: 1, total_capacity: 2, booked_slots: 0, open_slots: 2 });
    expect(rowC.deadline_status).toBe('OVERDUE');
    expect(rowC.days_to_deadline).toBe(-2);

    // Grand totals MUST reconcile 100% to sum of branch rows & distinct underlying joining cases
    const sum = finalTower.body.summary;
    expect(sum.approved_target).toBe(5 + 2 + 2);
    expect(sum.verified_joins).toBe(0 + 1 + 1); // Zero double-counting after transfer & retries!
    expect(sum.pending_joining_confirmations).toBe(1);
    expect(sum.remaining_hires).toBe(5 + 1 + 1);
    expect(sum.upcoming_total_slot_capacity).toBe(4 + 3 + 2);
    expect(sum.upcoming_booked_slots).toBe(1);
    expect(sum.upcoming_open_slots).toBe(3 + 3 + 2);
    expect(sum.targets_on_track).toBe(1);
    expect(sum.targets_at_risk).toBe(1);
    expect(sum.targets_overdue).toBe(1);
    expect(finalTower.body.reconciliation.reconciled).toBe(true);
    expect(finalTower.body.reconciliation.distinct_verified_joining_cases).toBe(2);

    // Verify EVERY branch drill-down reconciles to its progress row
    for (const targetId of [targetA.id, targetB.id, targetC.id]) {
      const dd = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetId}/drilldown`)
        .set('Authorization', `Bearer ${empToken}`)
        .expect(200);
      expect(dd.body.reconciliation_check).toEqual({
        verified_joins_match: true,
        pending_confirmations_match: true,
        disputed_joins_match: true,
        booked_slots_match: true,
        open_slots_match: true,
      });
    }

    // Verify Branch C drilldown shows the TRANSFERRED event and Branch A shows v2 revision trail
    const ddA = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetA.id}/drilldown`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(ddA.body.revisions.length).toBe(2);
    expect(ddA.body.revisions[0].version_no).toBe(2);

    const ddC = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetC.id}/drilldown`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(ddC.body.attribution_events.some((e: any) => e.event_type === 'TRANSFERRED')).toBe(true);
  });

  it('2. Insufficient history marks capacity estimate unavailable while showing actual slot capacity; configured assumptions enable transparent estimates', async () => {
    // Use BharatFin (separate org with zero completed interview history) so sample_size = 0 < 5
    const bfToken = await loginViaOtp('EMAIL', 'hr@bharatfin.demo.in');
    const orgId = DEMO_IDS.orgBharatFin;

    const br = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/branches`)
      .set('Authorization', `Bearer ${bfToken}`)
      .send({
        city_id: DEMO_IDS.cityMumbai,
        label: `BF Capacity Branch [${runSuffix}]`,
        address_private: 'BKC Tower 2',
        public_landmark: 'Near BKC Metro',
      })
      .expect(201);
    const branchId = br.body.id;

    const camp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${bfToken}`)
      .send({
        name: `BF Capacity Test [${runSuffix}]`,
        capacity_assumptions: { lookback_days: 60, min_sample_size: 5 },
        targets: [
          { branch_id: branchId, role_id: DEMO_IDS.roleTelecaller, approved_openings: 4, deadline_date: addDaysIso(15) },
        ],
      })
      .expect(201);
    const campaignId = camp.body.campaign.id;

    const job = await createAndPublishCampaignJob(
      bfToken,
      orgId,
      campaignId,
      branchId,
      DEMO_IDS.roleTelecaller,
      `BF Telecaller [${runSuffix}]`,
    );

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interview-slots`)
      .set('Authorization', `Bearer ${bfToken}`)
      .send({
        job_id: job.jobId,
        site_id: job.siteId,
        start_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        end_at: new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString(),
        capacity: 6,
        mode: 'IN_PERSON',
        venue_summary: 'BKC Floor 3',
        landmark: 'BKC',
      })
      .expect(201);

    // With insufficient history: estimate unavailable, actual capacity still shown!
    const ctLow = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${bfToken}`)
      .expect(200);
    const estLow = ctLow.body.targets[0].capacity_estimate;
    expect(estLow.status).toBe('UNAVAILABLE_INSUFFICIENT_HISTORY');
    expect(estLow.estimated_slots_needed).toBeNull();
    expect(estLow.actual_slot_capacity).toEqual({ slot_count: 1, total_capacity: 6, booked_slots: 0, open_slots: 6 });
    expect(estLow.sample_size.min_sample_size_required).toBe(5);
    expect(estLow.date_window.lookback_days).toBe(60);
    expect(estLow.reason_en).toContain('Estimate unavailable');

    // Configure explicit calibrated conversion & attendance assumptions -> estimate becomes AVAILABLE
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${bfToken}`)
      .send({
        capacity_assumptions: {
          lookback_days: 60,
          min_sample_size: 5,
          override_attendance_rate: 0.8,
          override_interview_to_join_rate: 0.5,
        },
      })
      .expect(200);

    const ctCal = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${bfToken}`)
      .expect(200);
    const estCal = ctCal.body.targets[0].capacity_estimate;
    expect(estCal.status).toBe('AVAILABLE');
    // remaining = 4, conv = 0.5 -> 8 completed needed; attendance = 0.8 -> ceil(8 / 0.8) = 10 booked slots needed; actual cap = 6 -> gap = 4
    expect(estCal.estimated_completed_interviews_needed).toBe(8);
    expect(estCal.estimated_slots_needed).toBe(10);
    expect(estCal.slot_capacity_gap).toBe(4);
    expect(estCal.assumptions.source).toBe('CONFIGURED_OVERRIDE');
    expect(estCal.assumptions.attendance_rate).toBe(0.8);
    expect(estCal.assumptions.interview_to_join_rate).toBe(0.5);
  });

  it('3. Configurable SLA reminders deduplicate within cooldown and auto-cancel resolved tasks', async () => {
    const empToken = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const orgId = DEMO_IDS.orgMetroKart;

    const camp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        name: `SLA Dedupe Campaign [${runSuffix}]`,
        sla_config: {
          applicant_review_hours: 1,
          interview_schedule_hours: 1,
          joining_confirm_hours: 1,
          reminder_cooldown_hours: 24,
        },
        targets: [
          // Due in 2 days -> triggers TARGET_DEADLINE_RISK immediately
          { branch_id: DEMO_IDS.branchMetroWhitefield, role_id: DEMO_IDS.roleWarehouse, approved_openings: 3, deadline_date: addDaysIso(2) },
        ],
      })
      .expect(201);
    const campaignId = camp.body.campaign.id;
    const targetId = camp.body.targets[0].id;

    // 1st SLA sync: creates TARGET_DEADLINE_RISK task and sends 1 reminder
    const sync1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/sla/sync`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ send_reminders: true })
      .expect(201);
    expect(sync1.body.created_tasks).toBe(1);
    expect(sync1.body.reminders_sent).toBe(1);
    expect(sync1.body.reminders_deduplicated).toBe(0);

    // 2nd SLA sync immediately after: MUST deduplicate reminder (0 sent, 1 deduplicated, 0 duplicate tasks created!)
    const sync2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/sla/sync`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ send_reminders: true })
      .expect(201);
    expect(sync2.body.created_tasks).toBe(0);
    expect(sync2.body.reminders_sent).toBe(0);
    expect(sync2.body.reminders_deduplicated).toBe(1);

    // Resolve underlying condition by revising deadline out to +30 days -> next SLA sync auto-cancels the open task!
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${targetId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ deadline_date: addDaysIso(30), reason: 'Extended launch timeline by 30 days' })
      .expect(200);

    const sync3 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/sla/sync`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ send_reminders: true })
      .expect(201);
    expect(sync3.body.cancelled_tasks).toBe(1);
    expect(sync3.body.open_tasks_count).toBe(0);

    const queue = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/action-queue?status=CANCELLED`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(queue.body.items.length).toBe(1);
  });

  it('4. Permission enforcement & revocation across org, branch scopes, job assignments, agency grants, and exports', async () => {
    const ownerToken = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const otherOrgToken = await loginViaOtp('EMAIL', 'hr@bharatfin.demo.in');
    const agencyToken = await loginViaOtp('EMAIL', 'agency@talentbridge.demo.in');
    const orgId = DEMO_IDS.orgMetroKart;

    // Create a non-owner RECRUITER inside MetroKart
    const recEmail = `ct_rec_${runSuffix}@demo.kaamsetu.in`;
    const recToken = await loginViaOtp('EMAIL', recEmail, 'Scoped Recruiter');
    const meRec = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${recToken}`)
      .expect(200);
    const recUserId = meRec.body.user.id;
    const recMem = (
      await pool.query(
        `INSERT INTO org_memberships (org_id, user_id, status) VALUES ($1, $2, 'ACTIVE') RETURNING id`,
        [orgId, recUserId],
      )
    ).rows[0];
    await pool.query(
      `INSERT INTO membership_roles (membership_id, role) VALUES ($1, 'RECRUITER')`,
      [recMem.id],
    );

    const camp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: `Permissions Test Campaign [${runSuffix}]`,
        targets: [
          {
            branch_id: DEMO_IDS.branchMetroWhitefield,
            role_id: DEMO_IDS.roleWarehouse,
            approved_openings: 4,
            deadline_date: addDaysIso(14),
            owner_membership_id: recMem.id, // Recruiter owns Whitefield target
          },
          {
            branch_id: DEMO_IDS.branchMetroKoramangala,
            role_id: DEMO_IDS.roleDelivery,
            approved_openings: 3,
            deadline_date: addDaysIso(14), // Owned by org owner, NOT scoped recruiter
          },
        ],
      })
      .expect(201);
    const campaignId = camp.body.campaign.id;
    const whitefieldTarget = camp.body.targets.find((t: any) => t.branch_id === DEMO_IDS.branchMetroWhitefield);
    const koramangalaTarget = camp.body.targets.find((t: any) => t.branch_id === DEMO_IDS.branchMetroKoramangala);

    // 4a. Cross-org access denied on Control Tower, drill-down, action queue & export
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${otherOrgToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/export?format=CSV`)
      .set('Authorization', `Bearer ${otherOrgToken}`)
      .expect(403);

    // 4b. Grant branch scope ONLY for Whitefield to the recruiter
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members/${recMem.id}/branch-scopes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ branch_id: DEMO_IDS.branchMetroWhitefield })
      .expect(201);

    // Recruiter sees ONLY Whitefield target on Control Tower & Export
    const recTower = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(200);
    expect(recTower.body.targets.length).toBe(1);
    expect(recTower.body.targets[0].branch_id).toBe(DEMO_IDS.branchMetroWhitefield);
    expect(recTower.body.scope.branch_restricted).toBe(true);

    const recExport = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/export?format=CSV`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(200);
    expect(recExport.body.record_count).toBe(1);

    // Recruiter denied on Koramangala branch filter, Koramangala drill-down, AND Koramangala export (403 BRANCH_ACCESS_DENIED)
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}?branch_id=${DEMO_IDS.branchMetroKoramangala}`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${koramangalaTarget.id}/drilldown`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/export?format=JSON&branch_id=${DEMO_IDS.branchMetroKoramangala}`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(403);

    // Revoke Whitefield branch scope & move recruiter to Koramangala branch only -> Whitefield drilldown now IMMEDIATELY denied (403)!
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members/${recMem.id}/branch-scopes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ branch_id: DEMO_IDS.branchMetroKoramangala })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${orgId}/members/${recMem.id}/branch-scopes/${DEMO_IDS.branchMetroWhitefield}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${whitefieldTarget.id}/drilldown`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(403);

    // Even with Koramangala branch scope, recruiter does NOT own Koramangala target and has NO job assignment there -> 403 TARGET_ACCESS_DENIED!
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}/targets/${koramangalaTarget.id}/drilldown`)
      .set('Authorization', `Bearer ${recToken}`)
      .expect(403);

    // 4c. Agency grant enforcement & immediate revocation blocking Control Tower + Exports
    const grantRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/agency-grants`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ agency_org_id: DEMO_IDS.orgTalentBridge, scope_json: { bulk_control_tower: true }, expires_days: 30 })
      .expect(201);
    const grantId = grantRes.body.id;

    const agCamp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .send({
        name: `Agency Client Bulk Campaign [${runSuffix}]`,
        agency_grant_id: grantId,
        targets: [
          { branch_id: DEMO_IDS.branchMetroWhitefield, role_id: DEMO_IDS.roleWarehouse, approved_openings: 2, deadline_date: addDaysIso(10) },
        ],
      })
      .expect(201);
    const agCampId = agCamp.body.campaign.id;

    // Accessible while grant is active
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/control-tower/campaigns/${agCampId}`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .expect(200);

    // Client revokes agency grant -> Control Tower screen, action queue, AND export IMMEDIATELY blocked (403 AGENCY_GRANT_INACTIVE)!
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${orgId}/agency-grants/${grantId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const blockedTower = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/control-tower/campaigns/${agCampId}`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .expect(403);
    expect(blockedTower.body.code).toBe('AGENCY_GRANT_INACTIVE');

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/control-tower/campaigns/${agCampId}/export?format=JSON`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .expect(403);
  });
});
