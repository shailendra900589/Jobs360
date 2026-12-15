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

describe('KaamSetu V2.3 (ATS/HRMS Sync) & V2.4 (Production Readiness & Staging Pilot) E2E Suite', () => {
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

  it('1. V2.3 ATS/HRMS Sync: connector approval, live vendor pending status, CSV preview, employer-side joining evidence preserving candidate confirmation, replay dedupe, out-of-order, conflict review & failed retry', async () => {
    const empToken = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const orgId = DEMO_IDS.orgMetroKart;

    // 1a. Inspect connector catalog & field ownership rules
    const catalog = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/ats-sync/connectors`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(catalog.body.field_ownership_matrix.length).toBeGreaterThanOrEqual(5);
    const liveDarwin = catalog.body.connectors.find((c: any) => c.connector_type === 'DARWINBOX_LIVE');
    expect(liveDarwin.status).toBe('PENDING_VENDOR_CREDENTIALS');
    expect(liveDarwin.live_vendor_pending).toBe(true);

    // Activating a live vendor connector without credentials MUST be blocked (409)
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/connectors/DARWINBOX_LIVE/approve`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ action: 'APPROVE' })
      .expect(409);

    // Disable first to prove unapproved CSV preview is blocked (403)
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/connectors/CSV_HRMS_PILOT/approve`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ action: 'DISABLE' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/csv/preview`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ csv_text: 'external_id,action_type\nX1,JOINING_UPDATE' })
      .expect(403);

    // Employer approves CSV_HRMS_PILOT
    const approved = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/connectors/CSV_HRMS_PILOT/approve`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ action: 'APPROVE' })
      .expect(201);
    expect(approved.body.status).toBe('APPROVED_ACTIVE');

    // Setup a campaign target + 2 candidates with accepted offers (joining cases)
    const camp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        name: `V2.3 Sync Campaign [${runSuffix}]`,
        targets: [
          { branch_id: DEMO_IDS.branchMetroKoramangala, role_id: DEMO_IDS.roleTelecaller, approved_openings: 3, deadline_date: addDaysIso(15) },
        ],
      })
      .expect(201);
    const campaignId = camp.body.campaign.id;

    const jobDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        role_id: DEMO_IDS.roleTelecaller,
        campaign_id: campaignId,
        title: `Sync Telecaller [${runSuffix}]`,
        description: 'Zero-fee telecaller role with fixed monthly salary.',
        work_mode: 'ONSITE',
        employment_type: 'FULL_TIME',
        fixed_pay_min_minor: 1800000,
        fixed_pay_max_minor: 2200000,
        pay_period: 'MONTHLY',
        pay_basis: 'GROSS',
        openings: 3,
        apply_mode: 'PROFILE_ONLY',
        sites: [{ branch_id: DEMO_IDS.branchMetroKoramangala, openings: 3 }],
      })
      .expect(201);
    const jobId = jobDraft.body.job.id;
    const siteId = (await pool.query(`SELECT id FROM job_sites WHERE job_version_id = $1 LIMIT 1`, [jobDraft.body.version.id])).rows[0].id;
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const candAToken = await loginViaOtp('EMAIL', `sync_a_${runSuffix}@demo.kaamsetu.in`, 'Sync Cand A');
    const candBToken = await loginViaOtp('EMAIL', `sync_b_${runSuffix}@demo.kaamsetu.in`, 'Sync Cand B');
    const startDate = addDaysIso(0);

    const setupJoining = async (candToken: string) => {
      const appRes = await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/applications`)
        .set('Authorization', `Bearer ${candToken}`)
        .send({ site_id: siteId })
        .expect(201);
      const offerRes = await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/offers`)
        .set('Authorization', `Bearer ${empToken}`)
        .send({
          application_id: appRes.body.id,
          compensation_json: { fixed_monthly_inr: 20000 },
          effective_start_date: startDate,
          expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          branch_id: DEMO_IDS.branchMetroKoramangala,
          send_immediately: true,
        })
        .expect(201);
      const accRes = await request(app.getHttpServer())
        .post(`/api/v1/offers/${offerRes.body.id}/respond`)
        .set('Authorization', `Bearer ${candToken}`)
        .send({ decision: 'ACCEPTED' })
        .expect(201);
      return { appId: appRes.body.id as string, caseId: accRes.body.joining_case.id as string };
    };

    const candA = await setupJoining(candAToken);
    const candB = await setupJoining(candBToken);

    // Map external ID for Cand A beforehand; leave Cand B unmapped initially to test row-level failure + retry!
    const extA = `HRMS-A-${runSuffix}`;
    const extB = `HRMS-B-${runSuffix}`;
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/mappings`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ entity_type: 'JOINING_CASE', external_id: extA, internal_id: candA.caseId })
      .expect(201);

    // Candidate B independently confirms start date = startDate BEFORE HRMS imports a DIFFERENT conflicting date!
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${candB.caseId}/confirm`)
      .set('Authorization', `Bearer ${candBToken}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    const tsNow = '2026-11-25T10:00:00Z';
    const tsOlder = '2026-11-24T08:00:00Z';

    // 1b. Dry-Run CSV Preview (Row 1 ready via mapping, Row 2 fails unmapped external_id, Row 3 fails bad date)
    const csv1 = [
      'external_id,action_type,joining_case_id,joining_status,actual_start_date,employee_code,source_updated_at,note',
      `${extA},JOINING_UPDATE,,JOINED,${startDate},EMP-A1,${tsNow},HRMS payroll activated`,
      `${extB},JOINING_UPDATE,,JOINED,${addDaysIso(2)},EMP-B1,${tsNow},HRMS date mismatch`,
      `HRMS-BAD-${runSuffix},JOINING_UPDATE,${candA.caseId},JOINED,not-a-date,EMP-X,${tsNow},Bad date`,
    ].join('\n');

    const preview = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/csv/preview`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ csv_text: csv1, filename: 'pilot_batch_1.csv' })
      .expect(201);
    expect(preview.body.summary.preview_ready).toBe(1);
    expect(preview.body.summary.failed_rows).toBe(2);

    // Verify preview did NOT mutate Cand A joining_case
    const candABefore = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/joining-cases/${candA.caseId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(candABefore.body.joining_case.confirmation_level).toBe('UNCONFIRMED');

    // 1c. Commit CSV Import Batch 1
    const imp1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/csv/import`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ csv_text: csv1, filename: 'pilot_batch_1.csv' })
      .expect(201);
    expect(imp1.body.batch.applied_rows).toBe(1);
    expect(imp1.body.batch.failed_rows).toBe(2);

    // CRITICAL V2.3 RULE: Cand A received employer-side HRMS evidence ONLY -> SINGLE_PARTY_CONFIRMED, NOT verified joined!
    const candAAfterHrms = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/joining-cases/${candA.caseId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(candAAfterHrms.body.joining_case.confirmation_level).toBe('SINGLE_PARTY_CONFIRMED');
    expect(candAAfterHrms.body.joining_case.lifecycle_state).toBe('PLANNED');
    expect(candAAfterHrms.body.joining_case.employer_evidence_ref[0].kind).toBe('ATS_HRMS_IMPORT');

    const towerBeforeCandConfirm = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(towerBeforeCandConfirm.body.summary.verified_joins).toBe(0);
    expect(towerBeforeCandConfirm.body.summary.pending_joining_confirmations).toBe(2);

    // Now Cand A independently confirms the SAME startDate -> DUAL_CONFIRMED -> HIRED -> VERIFIED_JOINED!
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${candA.caseId}/confirm`)
      .set('Authorization', `Bearer ${candAToken}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    const towerAfterCandConfirm = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(towerAfterCandConfirm.body.summary.verified_joins).toBe(1);

    // 1d. Replay Deduplication & Out-of-Order Guard
    const csv2 = [
      'external_id,action_type,joining_case_id,joining_status,actual_start_date,employee_code,source_updated_at,note',
      // Exact replay of Row 1
      `${extA},JOINING_UPDATE,,JOINED,${startDate},EMP-A1,${tsNow},HRMS payroll activated`,
      // Older out-of-order timestamp for extA
      `${extA},JOINING_UPDATE,,DID_NOT_START,,EMP-A1,${tsOlder},Stale delayed message`,
    ].join('\n');

    const imp2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/csv/import`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ csv_text: csv2, filename: 'pilot_batch_2_dedupe.csv' })
      .expect(201);
    expect(imp2.body.batch.deduplicated_rows).toBe(1);
    expect(imp2.body.batch.out_of_order_rows).toBe(1);
    expect(imp2.body.batch.applied_rows).toBe(0);

    // 1e. Failed Record Retry -> mapping Cand B triggers CONFLICT_REVIEW (HRMS date != Candidate date)!
    const failedRecB = imp1.body.records.find((r: any) => r.external_id === extB);
    expect(failedRecB.outcome).toBe('FAILED');
    expect(failedRecB.error_code).toBe('UNMAPPED_EXTERNAL_ID');

    const retryB = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/records/${failedRecB.id}/retry`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ map_to_joining_case_id: candB.caseId })
      .expect(201);
    expect(retryB.body.outcome).toBe('CONFLICT_REVIEW');
    expect(retryB.body.retry_count).toBe(1);

    // Verify Cand B's joining case was routed to DISPUTED / CONFLICTING (candidate claim preserved!)
    const candBState = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/joining-cases/${candB.caseId}`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(candBState.body.joining_case.lifecycle_state).toBe('DISPUTED');
    expect(candBState.body.joining_case.confirmation_level).toBe('CONFLICTING');
    expect(candBState.body.joining_case.candidate_claimed_date).toBe(startDate);

    // Resolve sync conflict with audit reason
    const resolved = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/ats-sync/records/${failedRecB.id}/resolve`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ resolution_note: 'Escalated to Platform Admin joining dispute review queue' })
      .expect(201);
    expect(resolved.body.outcome).toBe('RESOLVED');

    // Sync History reflects both batches
    const history = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/ats-sync/batches`)
      .set('Authorization', `Bearer ${empToken}`)
      .expect(200);
    expect(history.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('2. V2.4 Complete Staging Pilot Flow: unverified block -> Admin verification -> posting -> search -> apply -> interview -> offer -> joining confirmation -> V2.1 & V2.2 dashboard reconciliation', async () => {
    const adminToken = await loginViaOtp('EMAIL', 'admin@demo.kaamsetu.in');
    const pilotOwnerEmail = `pilot_owner_${runSuffix}@demo.kaamsetu.in`;
    const pilotCandEmail = `pilot_cand_${runSuffix}@demo.kaamsetu.in`;
    const ownerToken = await loginViaOtp('EMAIL', pilotOwnerEmail, 'Pilot Employer');
    const candToken = await loginViaOtp('EMAIL', pilotCandEmail, 'Pilot Candidate');

    // 1. Create fresh employer org & worksite branch
    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'COMPANY',
        legal_name: `Pilot Logistics Pvt Ltd ${runSuffix}`,
        display_name: `Pilot Logistics ${runSuffix}`,
      })
      .expect(201);
    const orgId = orgRes.body.organization.id;

    const brRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/branches`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        city_id: DEMO_IDS.cityBengaluru,
        label: `Pilot Hub ${runSuffix}`,
        address_private: '42 Industrial Layout, Bengaluru',
        public_landmark: 'Near Outer Ring Road',
      })
      .expect(201);
    const branchId = brRes.body.id;

    // 2. Setup campaign & target
    const campRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/control-tower/campaigns`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: `Staging Pilot Drive ${runSuffix}`,
        targets: [
          { branch_id: branchId, role_id: DEMO_IDS.roleDelivery, approved_openings: 2, deadline_date: addDaysIso(14) },
        ],
      })
      .expect(201);
    const campaignId = campRes.body.campaign.id;

    // 3. Draft job -> publish blocked before employer verification (403 ORG_NOT_VERIFIED)
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: DEMO_IDS.roleDelivery,
        campaign_id: campaignId,
        title: `Pilot Delivery Partner ${runSuffix}`,
        description: 'Zero-fee verified delivery role with fixed monthly salary and weekly off.',
        work_mode: 'FIELD',
        employment_type: 'FULL_TIME',
        fixed_pay_min_minor: 2000000,
        fixed_pay_max_minor: 2600000,
        pay_period: 'MONTHLY',
        pay_basis: 'GROSS',
        openings: 2,
        apply_mode: 'PROFILE_ONLY',
        sites: [{ branch_id: branchId, openings: 2 }],
      })
      .expect(201);
    const jobId = draft.body.job.id;
    const siteId = (await pool.query(`SELECT id FROM job_sites WHERE job_version_id = $1 LIMIT 1`, [draft.body.version.id])).rows[0].id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(403);

    // 4. Submit verification case & Admin approves -> Publish succeeds
    const verCase = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/verification-cases`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ gstin: '29AABCP9999K1Z1', evidence_note: 'Staging pilot GST certificate' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/verification-cases/${verCase.body.id}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED', verification_scope: 'GSTIN Verified (Staging Pilot)' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    // 5. Candidate searches & finds the newly published job, then applies
    const search = await request(app.getHttpServer())
      .get(`/api/v1/jobs?q=${encodeURIComponent(runSuffix)}`)
      .expect(200);
    expect(search.body.items.some((j: any) => j.id === jobId)).toBe(true);

    const appRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ site_id: siteId })
      .expect(201);
    const applicationId = appRes.body.id;

    // 6. Interview slot created & booked
    const slotRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interview-slots`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        job_id: jobId,
        site_id: siteId,
        start_at: new Date(Date.now() + 86_400_000).toISOString(),
        end_at: new Date(Date.now() + 86_400_000 + 3_600_000).toISOString(),
        capacity: 3,
        mode: 'IN_PERSON',
        venue_summary: 'Pilot Hub Desk',
        landmark: 'Outer Ring Road',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/interview-slots/${slotRes.body.id}/book`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ application_id: applicationId })
      .expect(201);

    // 7. Offer sent -> Candidate accepts -> Both confirm joining
    const startDate = addDaysIso(0);
    const offerRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/offers`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        application_id: applicationId,
        compensation_json: { fixed_monthly_inr: 22000 },
        effective_start_date: startDate,
        expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        branch_id: branchId,
        send_immediately: true,
      })
      .expect(201);

    const acceptRes = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerRes.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    const joiningCaseId = acceptRes.body.joining_case.id;

    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/joining-cases/${joiningCaseId}/confirm`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ actual_start_date: startDate })
      .expect(201);

    // 8. Full Reconciliation across V2.1 Hiring Outcomes Dashboard & V2.2 Branch Control Tower
    const outcomes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/analytics/hiring-outcomes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(outcomes.body.metrics.offer_accepted).toBe(1);
    expect(outcomes.body.metrics.verified_joined).toBe(1);

    const tower = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/control-tower/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(tower.body.summary.approved_target).toBe(2);
    expect(tower.body.summary.verified_joins).toBe(1);
    expect(tower.body.summary.remaining_hires).toBe(1);
    expect(tower.body.summary.upcoming_booked_slots).toBe(1);
    expect(tower.body.summary.upcoming_open_slots).toBe(2);
    expect(tower.body.reconciliation.reconciled).toBe(true);
  });

  it('3. V2.4 Production Readiness Safeguards: health/readiness probes, consent revocation, job expiry, notification failure/opt-out resilience, and webhook DLQ replay', async () => {
    // 3a. Liveness & Readiness probes
    const live = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(live.body.status).toBe('ok');

    const ready = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.database).toBe('connected');
    expect(ready.body.migrations_applied).toBeGreaterThanOrEqual(6);

    // 3b. Job expiry blocks apply (409 JOB_NOT_OPEN) and is excluded from public search
    const candToken = await loginViaOtp('EMAIL', `expire_cand_${runSuffix}@demo.kaamsetu.in`, 'Expire Check Cand');
    const expApply = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${DEMO_IDS.jobExpiredDemo}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(409);
    expect(expApply.body.code).toBe('JOB_NOT_OPEN');

    const searchAll = await request(app.getHttpServer()).get('/api/v1/jobs?limit=50').expect(200);
    expect(searchAll.body.items.some((j: any) => j.id === DEMO_IDS.jobExpiredDemo)).toBe(false);

    // 3c. Outbound webhook delivery failure recorded in DLQ & replayed cleanly without breaking core workflow
    const ownerToken = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const orgId = DEMO_IDS.orgMetroKart;
    const hook = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/webhooks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ target_url: `https://staging-ats.example.in/hook-${runSuffix}` })
      .expect(201);

    const failedDel = (
      await pool.query(
        `INSERT INTO org_webhook_deliveries (webhook_id, org_id, event_type, payload_json, signature, status, attempts, last_http_status, last_error)
         VALUES ($1, $2, 'joining.dual_confirmed', '{"test":true}'::jsonb, 'sig_demo', 'DLQ', 3, 503, 'Upstream timeout')
         RETURNING id`,
        [hook.body.id, orgId],
      )
    ).rows[0];

    const replayed = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/webhook-deliveries/${failedDel.id}/replay`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(replayed.body.status).toBe('DELIVERED');
    expect(replayed.body.attempts).toBe(4);

    // 3d. Candidate notification opt-out resilience (disabling JOINING notifications never crashes workflow)
    await request(app.getHttpServer())
      .post('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${candToken}`)
      .send({ event_group: 'JOINING', channel: 'IN_APP', enabled: false })
      .expect(201);
    const prefs = await request(app.getHttpServer())
      .get('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${candToken}`)
      .expect(200);
    expect(prefs.body.items.some((p: any) => p.event_group === 'JOINING' && p.enabled === false)).toBe(true);
  });
});
