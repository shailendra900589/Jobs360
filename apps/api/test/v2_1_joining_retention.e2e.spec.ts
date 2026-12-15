import 'dotenv/config';
import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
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

describe('KaamSetu V2.1 — Verified Joining, Retention Follow-up & Hiring Outcomes E2E Suite', () => {
  let app: INestApplication;
  const runSuffix = crypto.randomBytes(4).toString('hex');
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal';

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
  });

  it('1. Migration against existing-data fixture preserves historical HIRED provenance and backfills pre-existing ACCEPTED offers idempotently', async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const schemaName = `v21_fixture_${runSuffix}`;
    const migrationsDir = path.resolve(__dirname, '../src/database/migrations');

    const client = await pool.connect();
    try {
      await client.query(`CREATE SCHEMA ${schemaName}`);
      await client.query(`SET search_path TO ${schemaName}, public`);

      // Apply pre-V2.1 migrations (001, 002, 003)
      for (const file of ['001_phase1_core.sql', '002_phase2_repeatable_hiring.sql', '003_phase3_enterprise.sql']) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        await client.query(sql);
      }

      // Populate existing-data fixture: 1 city, 1 org, 1 branch, 1 role, 1 job, 2 candidates
      // Candidate 1: historical HIRED application (pre-V2.1)
      // Candidate 2: pre-existing ACCEPTED offer (pre-V2.1)
      const uEmp = crypto.randomUUID();
      const uCandHired = crypto.randomUUID();
      const uCandAccepted = crypto.randomUUID();
      const cityId = crypto.randomUUID();
      const famId = crypto.randomUUID();
      const roleId = crypto.randomUUID();
      const orgId = crypto.randomUUID();
      const branchId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      const jobVerId = crypto.randomUUID();
      const appHiredId = crypto.randomUUID();
      const appAcceptedId = crypto.randomUUID();
      const offerAcceptedId = crypto.randomUUID();

      await client.query(`INSERT INTO users (id) VALUES ($1), ($2), ($3)`, [uEmp, uCandHired, uCandAccepted]);
      await client.query(`INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, 'Legacy Hired'), ($2, 'Pre-V21 Accepted')`, [uCandHired, uCandAccepted]);
      await client.query(`INSERT INTO cities (id, state_code, name, name_hi, slug) VALUES ($1, 'KA', 'Bengaluru', 'बेंगलुरु', 'bengaluru')`, [cityId]);
      await client.query(`INSERT INTO job_families (id, slug, label_key, label_en, label_hi) VALUES ($1, 'ops', 'fam.ops', 'Ops', 'ऑप्स')`, [famId]);
      await client.query(`INSERT INTO role_titles (id, family_id, slug, label_key, label_en, label_hi) VALUES ($1, $2, 'telecaller', 'role.tc', 'Telecaller', 'टेलीकॉलर')`, [roleId, famId]);
      await client.query(`INSERT INTO organizations (id, type, legal_name, display_name, slug, status) VALUES ($1, 'COMPANY', 'Fixture Co', 'Fixture Co', 'fixture-co', 'VERIFIED')`, [orgId]);
      await client.query(`INSERT INTO org_memberships (org_id, user_id, status) VALUES ($1, $2, 'ACTIVE')`, [orgId, uEmp]);
      await client.query(`INSERT INTO branches (id, org_id, city_id, label, address_private, public_landmark) VALUES ($1, $2, $3, 'Main Branch', '123 Road', 'Main Landmark')`, [branchId, orgId, cityId]);
      await client.query(`INSERT INTO jobs (id, org_id, hiring_org_id, creator_id, public_slug, status) VALUES ($1, $2, $2, $3, 'fixture-job', 'PUBLISHED')`, [jobId, orgId, uEmp]);
      await client.query(`INSERT INTO job_versions (id, job_id, version_no, role_id, title, description, work_mode, employment_type) VALUES ($1, $2, 1, $3, 'Fixture Role', 'Desc', 'ONSITE', 'FULL_TIME')`, [jobVerId, jobId, roleId]);
      await client.query(`UPDATE jobs SET live_version_id = $1 WHERE id = $2`, [jobVerId, jobId]);
      await client.query(`INSERT INTO job_sites (job_version_id, branch_id, openings) VALUES ($1, $2, 2)`, [jobVerId, branchId]);

      await client.query(
        `INSERT INTO applications (id, job_id, applied_job_version_id, candidate_id, profile_snapshot_json, status)
         VALUES ($1, $2, $3, $4, '{}'::jsonb, 'HIRED'),
                ($5, $2, $3, $6, '{}'::jsonb, 'ACCEPTED')`,
        [appHiredId, jobId, jobVerId, uCandHired, appAcceptedId, uCandAccepted],
      );
      await client.query(
        `INSERT INTO offers (id, application_id, version_no, status, compensation_json, effective_start_date, expires_at)
         VALUES ($1, $2, 1, 'ACCEPTED', '{"fixed_monthly_inr":20000}'::jsonb, '2026-12-01', NOW() + INTERVAL '7 days')`,
        [offerAcceptedId, appAcceptedId],
      );

      // Apply V2.1 migration 004 on existing-data fixture TWICE (verifying idempotency!)
      const mig004 = fs.readFileSync(path.join(migrationsDir, '004_v2_1_joining_retention.sql'), 'utf8');
      await client.query(mig004);
      await client.query(mig004);

      const hiredRow = (await client.query(`SELECT status, hire_verification_provenance, hired_at FROM applications WHERE id = $1`, [appHiredId])).rows[0];
      expect(hiredRow.status).toBe('HIRED');
      expect(hiredRow.hire_verification_provenance).toBe('LEGACY_MANUAL');
      expect(hiredRow.hired_at).toBeTruthy();

      const cases = (await client.query(`SELECT * FROM joining_cases WHERE offer_id = $1`, [offerAcceptedId])).rows;
      expect(cases.length).toBe(1);
      expect(cases[0].lifecycle_state).toBe('PLANNED');
      expect(cases[0].confirmation_level).toBe('UNCONFIRMED');
      expect(cases[0].branch_id).toBe(branchId);
    } finally {
      await client.query(`SET search_path TO public`);
      await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
      client.release();
      await pool.end();
    }
  });

  it('2. End-to-End V2.1 Flow: Employer sends offer -> Candidate accepts (deduped) -> Both confirm joining -> Dashboard updates -> Day 7 check-in recorded', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const candToken = await loginViaOtp('PHONE', `+9196${Math.floor(10000000 + Math.random() * 89999999)}`, `Meera Nair ${runSuffix}`);

    // Create dedicated fresh job on MetroKart so dashboard assertions are deterministic
    const jobDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        role_id: DEMO_IDS.roleTelecaller,
        title: `V2.1 Verified Joining Telecaller ${runSuffix}`,
        title_hi: `सत्यापित जॉइनिंग टेलीकॉलर ${runSuffix}`,
        description: 'Transparent role with verified joining and Day 7/30 follow-up.',
        fixed_pay_min_minor: 2000000,
        fixed_pay_max_minor: 2500000,
        apply_mode: 'PROFILE_OR_RESUME',
        branch_id: DEMO_IDS.branchMetroKoramangala,
      })
      .expect(201);
    const jobId = jobDraft.body.job.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const applyRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(201);
    const appId = applyRes.body.id;

    // Issue Offer v1, then supersede with Offer v2 (v1 should become REVOKED and un-acceptable)
    const offerV1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/offers`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        application_id: appId,
        compensation_json: { fixed_monthly_inr: 20000 },
        effective_start_date: '2026-11-25',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        send_immediately: true,
      })
      .expect(201);

    const offerV2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/offers`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        application_id: appId,
        compensation_json: { fixed_monthly_inr: 22500 },
        effective_start_date: '2026-11-25',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        branch_id: DEMO_IDS.branchMetroKoramangala,
        reporting_instructions: 'Report at Koramangala Hub 3rd floor reception at 9:30 AM.',
        checklist_items: [
          { title: 'Confirm shift timing', required: true, owner_party: 'CANDIDATE' },
        ],
        send_immediately: true,
      })
      .expect(201);
    expect(offerV2.body.version_no).toBe(2);

    // Accepting superseded v1 MUST fail with 409
    await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerV1.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(409);

    // Accept Offer v2 with Idempotency-Key + duplicate replay AND concurrent duplicate acceptance
    const acceptKey = `accept-v2-${runSuffix}`;
    const accept1 = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerV2.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .set('Idempotency-Key', acceptKey)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    const caseId = accept1.body.joining_case.id;
    expect(caseId).toBeTruthy();
    expect(accept1.body.joining_case.lifecycle_state).toBe('PLANNED');
    expect(accept1.body.joining_case.confirmation_level).toBe('UNCONFIRMED');

    // Replay with same Idempotency-Key returns EXACT same joining_case without creating a duplicate!
    const acceptReplay = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerV2.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .set('Idempotency-Key', acceptKey)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    expect(acceptReplay.body.joining_case.id).toBe(caseId);

    // Separate duplicate acceptance without key gets 409 OFFER_NOT_ACTIONABLE
    await request(app.getHttpServer())
      .post(`/api/v1/offers/${offerV2.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(409);

    // Check candidate Joining Plan detail + complete checklist item
    const candPlan = await request(app.getHttpServer())
      .get(`/api/v1/me/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${candToken}`)
      .expect(200);
    expect(candPlan.body.checklist.length).toBe(1);
    await request(app.getHttpServer())
      .patch(`/api/v1/me/joining-cases/${caseId}/checklist/${candPlan.body.checklist[0].id}`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ status: 'COMPLETED', notes: 'Confirmed 9:30 AM shift' })
      .expect(200);

    // Snapshot dashboard before dual-confirm: single-party confirmation must NOT inflate Verified Joined!
    const beforeDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ branch_id: DEMO_IDS.branchMetroKoramangala, role_id: DEMO_IDS.roleTelecaller })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    const verifiedBefore = beforeDash.body.metrics.verified_joined;

    // Candidate confirms joining independently -> SINGLE_PARTY_CONFIRMED, lifecycle remains PLANNED
    const candConfirm = await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${candToken}`)
      .set('Idempotency-Key', `cand-confirm-${runSuffix}`)
      .send({
        actual_start_date: '2026-11-25',
        evidence_refs: [{ kind: 'INDUCTION_BADGE', note: 'Checked in at reception' }],
      })
      .expect(201);
    expect(candConfirm.body.joining_case.confirmation_level).toBe('SINGLE_PARTY_CONFIRMED');
    expect(candConfirm.body.joining_case.lifecycle_state).toBe('PLANNED');

    const midDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ branch_id: DEMO_IDS.branchMetroKoramangala, role_id: DEMO_IDS.roleTelecaller })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(midDash.body.metrics.verified_joined).toBe(verifiedBefore);
    expect(midDash.body.metrics.single_party_confirmed_pending).toBeGreaterThanOrEqual(1);

    // Employer confirms joining with SAME actual_start_date -> DUAL_CONFIRMED + JOINED + HIRED + Day 7 & Day 30 scheduled!
    const empConfirm = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        actual_start_date: '2026-11-25',
        evidence_refs: [{ kind: 'ATTENDANCE_LOG', ref_id: 'ATT-2026-1125' }],
      })
      .expect(201);
    expect(empConfirm.body.joining_case.confirmation_level).toBe('DUAL_CONFIRMED');
    expect(empConfirm.body.joining_case.lifecycle_state).toBe('JOINED');
    expect(empConfirm.body.joining_case.actual_start_date).toBe('2026-11-25');
    expect(empConfirm.body.retention_checkins.length).toBe(2);
    expect(empConfirm.body.retention_checkins[0].milestone_day).toBe(7);
    expect(empConfirm.body.retention_checkins[0].scheduled_for).toBe('2026-12-02');
    expect(empConfirm.body.retention_checkins[1].milestone_day).toBe(30);
    expect(empConfirm.body.retention_checkins[1].scheduled_for).toBe('2026-12-25');

    // Verify application was promoted to HIRED with provenance = DUAL_CONFIRMED
    const caseDetail = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(caseDetail.body.joining_case.application_status).toBe('HIRED');
    expect(caseDetail.body.joining_case.hire_verification_provenance).toBe('DUAL_CONFIRMED');
    // Contact stays hidden behind scoped consent!
    expect(caseDetail.body.joining_case.candidate_contact.consent_status).toBe('HIDDEN_UNTIL_CONSENT');
    expect(caseDetail.body.joining_case.candidate_contact.display_masked).toBeNull();

    // Dashboard updates: verified_joined incremented by 1; Day 7 check-in starts as UNKNOWN
    const afterJoinDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ branch_id: DEMO_IDS.branchMetroKoramangala, role_id: DEMO_IDS.roleTelecaller })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(afterJoinDash.body.metrics.verified_joined).toBe(verifiedBefore + 1);
    const day7ActiveBefore = afterJoinDash.body.metrics.day7_retention.active_count;

    // Record Day 7 check-in (both candidate & employer -> DUAL_CONFIRMED ACTIVE)
    const day7Id = empConfirm.body.retention_checkins[0].id;
    await request(app.getHttpServer())
      .post(`/api/v1/me/retention-checkins/${day7Id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ status: 'ACTIVE', notes: 'Working smoothly in Day shift' })
      .expect(201);

    const empDay7 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/retention-checkins/${day7Id}/respond`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ status: 'ACTIVE', notes: 'Payroll week 1 attendance verified' })
      .expect(201);
    expect(empDay7.body.status).toBe('ACTIVE');
    expect(empDay7.body.source).toBe('DUAL_CONFIRMED');

    const finalDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ branch_id: DEMO_IDS.branchMetroKoramangala, role_id: DEMO_IDS.roleTelecaller })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(finalDash.body.metrics.day7_retention.active_count).toBe(day7ActiveBefore + 1);
    expect(finalDash.body.metric_definitions.length).toBeGreaterThanOrEqual(4);
  });

  it('3. Conflicting confirmations route to DISPUTED review and require authorized, reasoned admin resolution', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const adminToken = await loginViaOtp('EMAIL', 'admin@demo.kaamsetu.in');
    const candToken = await loginViaOtp('PHONE', `+9197${Math.floor(10000000 + Math.random() * 89999999)}`, `Dispute Cand ${runSuffix}`);

    const applyRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${DEMO_IDS.jobWarehouse}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/offers`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        application_id: applyRes.body.id,
        compensation_json: { fixed_monthly_inr: 18500 },
        effective_start_date: '2026-11-26',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        send_immediately: true,
      })
      .expect(201);

    const acc = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offer.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    const caseId = acc.body.joining_case.id;

    // Candidate confirms 2026-11-26, Employer confirms conflicting date 2026-11-29!
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ actual_start_date: '2026-11-26' })
      .expect(201);

    const conflictRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ actual_start_date: '2026-11-29' })
      .expect(201);
    expect(conflictRes.body.joining_case.lifecycle_state).toBe('DISPUTED');
    expect(conflictRes.body.joining_case.confirmation_level).toBe('CONFLICTING');

    // Non-admin (employer or candidate) CANNOT resolve dispute -> 403
    await request(app.getHttpServer())
      .post(`/api/v1/admin/joining-cases/${caseId}/resolve`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ resolution: 'CONFIRMED_JOINED', actual_start_date: '2026-11-26', reason: 'Trying unauthorized resolve' })
      .expect(403);

    // Admin without reason -> 400
    await request(app.getHttpServer())
      .post(`/api/v1/admin/joining-cases/${caseId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolution: 'CONFIRMED_JOINED', actual_start_date: '2026-11-26', reason: '' })
      .expect(400);

    // Authorized Admin resolves with audit reason -> DISPUTE_RESOLVED_JOINED + retention scheduled!
    const resolved = await request(app.getHttpServer())
      .post(`/api/v1/admin/joining-cases/${caseId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        resolution: 'CONFIRMED_JOINED',
        actual_start_date: '2026-11-27',
        reason: 'Verified biometric muster roll showing induction on 2026-11-27',
        evidence_refs: [{ kind: 'MUSTER_ROLL', ref_id: 'MR-2026-1127' }],
      })
      .expect(201);
    expect(resolved.body.joining_case.lifecycle_state).toBe('JOINED');
    expect(resolved.body.joining_case.confirmation_level).toBe('DISPUTE_RESOLVED_JOINED');
    expect(resolved.body.retention_checkins.length).toBe(2);
    expect(resolved.body.retention_checkins[0].scheduled_for).toBe('2026-12-04');
  });

  it('4. Date change agreement, cross-org denial, intra-org unassigned recruiter scoping, and concurrent withdrawal safety', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const emp2Token = await loginViaOtp('EMAIL', 'hr@bharatfin.demo.in');
    const candToken = await loginViaOtp('PHONE', `+9198${Math.floor(10000000 + Math.random() * 89999999)}`, `DateChange Cand ${runSuffix}`);

    // Create a second recruiter inside MetroKart (NOT ORG_OWNER, NOT assigned to this job yet)
    const unassignedEmail = `recruiter-unassigned-${runSuffix}@metrokart.demo.in`;
    const unassignedToken = await loginViaOtp('EMAIL', unassignedEmail, 'Unassigned Recruiter');
    const addedMem = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/members`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ email: unassignedEmail, roles: ['RECRUITER'] })
      .expect(201);
    const recruiterMembershipId = addedMem.body.membership.id;

    // Create job owned by Org Owner (unassigned recruiter is NOT assigned to it)
    const scopedJob = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        role_id: DEMO_IDS.roleWarehouse,
        title: `Scoped Access Job ${runSuffix}`,
        description: 'Testing strict org + job assignment scoping.',
        branch_id: DEMO_IDS.branchMetroWhitefield,
      })
      .expect(201);
    const jobId = scopedJob.body.job.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const appRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/offers`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        application_id: appRes.body.id,
        compensation_json: { fixed_monthly_inr: 19000 },
        effective_start_date: '2026-12-01',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        send_immediately: true,
      })
      .expect(201);

    const acc = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offer.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    const caseId = acc.body.joining_case.id;

    // Cross-organization access MUST be denied (403)
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases`)
      .set('Authorization', `Bearer ${emp2Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgBharatFin}/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${emp2Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .set('Authorization', `Bearer ${emp2Token}`)
      .expect(403);

    // Intra-org unassigned recruiter MUST be denied access to this unassigned job's joining case (403 JOB_ASSIGNMENT_REQUIRED)
    const deniedRecruiter = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${unassignedToken}`)
      .expect(403);
    expect(deniedRecruiter.body.code).toBe('JOB_ASSIGNMENT_REQUIRED');

    // Assign recruiter to the job -> now access is granted (200)!
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${jobId}/assignments`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ membership_id: recruiterMembershipId, assignment_role: 'RECRUITER' })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${unassignedToken}`)
      .expect(200);

    // Date change workflow: Candidate proposes 2026-12-08 -> DATE_CHANGE_REQUESTED (at_risk bucket!) -> Employer accepts same date -> PLANNED on 2026-12-08
    const prop1 = await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${caseId}/propose-date`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ proposed_start_date: '2026-12-08', reason: 'Notice period ends on Dec 7' })
      .expect(201);
    expect(prop1.body.joining_case.lifecycle_state).toBe('DATE_CHANGE_REQUESTED');
    expect(prop1.body.accepted).toBe(false);

    const queueAtRisk = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases`)
      .query({ bucket: 'at_risk' })
      .set('Authorization', `Bearer ${unassignedToken}`)
      .expect(200);
    expect(queueAtRisk.body.items.some((c: any) => c.id === caseId)).toBe(true);

    const prop2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}/propose-date`)
      .set('Authorization', `Bearer ${unassignedToken}`)
      .send({ proposed_start_date: '2026-12-08', reason: 'Approved revised joining date' })
      .expect(201);
    expect(prop2.body.accepted).toBe(true);
    expect(prop2.body.joining_case.lifecycle_state).toBe('PLANNED');
    expect(prop2.body.joining_case.planned_start_date).toBe('2026-12-08');

    // Concurrent withdrawal vs employer confirmation serializes cleanly under FOR UPDATE!
    const [wRes, cRes] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/me/joining-cases/${caseId}/withdraw`)
        .set('Authorization', `Bearer ${candToken}`)
        .send({ reason: 'Accepted another opportunity' }),
      request(app.getHttpServer())
        .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}/confirm`)
        .set('Authorization', `Bearer ${unassignedToken}`)
        .send({ actual_start_date: '2026-12-08' }),
    ]);
    // Either withdrawal won first (201 + 409) or confirm ran first then withdrawal succeeded (201 + 201 leaving final state WITHDRAWN)
    expect([201, 409]).toContain(wRes.status);
    expect([201, 409]).toContain(cRes.status);
    const finalCase = await request(app.getHttpServer())
      .get(`/api/v1/me/joining-cases/${caseId}`)
      .set('Authorization', `Bearer ${candToken}`)
      .expect(200);
    expect(finalCase.body.joining_case.lifecycle_state).toBe('WITHDRAWN');
  });

  it('5. Retention unanswered follow-ups stay UNKNOWN (never inflating retention), reminders deduplicate & respect notification preferences, and conflicting check-ins become DISPUTED', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const candToken = await loginViaOtp('PHONE', `+9199${Math.floor(10000000 + Math.random() * 89999999)}`, `Retention Cand ${runSuffix}`);

    // Candidate opts OUT of RETENTION notifications in notification_preferences!
    await request(app.getHttpServer())
      .post('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${candToken}`)
      .send({ event_group: 'RETENTION', channel: 'IN_APP', enabled: false })
      .expect(201);

    // Create dedicated campaign cohort so dashboard metrics for this cohort are 100% isolated
    const camp = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/campaigns`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ name: `V2.1 Retention Cohort ${runSuffix}` })
      .expect(201);
    const campaignId = camp.body.id;

    const jobRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        role_id: DEMO_IDS.roleDelivery,
        campaign_id: campaignId,
        title: `Cohort Retention Delivery ${runSuffix}`,
        description: 'Testing retention follow-up coverage and preference opt-out.',
        branch_id: DEMO_IDS.branchMetroKoramangala,
      })
      .expect(201);
    const jobId = jobRes.body.job.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const appRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/offers`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        application_id: appRes.body.id,
        compensation_json: { fixed_monthly_inr: 21000 },
        effective_start_date: '2026-10-01',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        send_immediately: true,
      })
      .expect(201);

    const acc = await request(app.getHttpServer())
      .post(`/api/v1/offers/${offer.body.id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ decision: 'ACCEPTED' })
      .expect(201);
    const caseId = acc.body.joining_case.id;

    // Dual confirm joining on 2026-10-01 -> Day 7 (2026-10-08) & Day 30 (2026-10-31) are now BOTH overdue!
    await request(app.getHttpServer())
      .post(`/api/v1/me/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ actual_start_date: '2026-10-01' })
      .expect(201);
    const dual = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/joining-cases/${caseId}/confirm`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ actual_start_date: '2026-10-01' })
      .expect(201);
    const day7Id = dual.body.retention_checkins[0].id;
    const day30Id = dual.body.retention_checkins[1].id;

    // Trigger reminder sweep (as_of_date = 2026-11-05):
    // - Marks unanswered overdue check-ins as UNANSWERED_OVERDUE (status=UNKNOWN)
    // - Respects candidate's RETENTION opt-out (reminders_skipped_by_preference >= 2!)
    const rem1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/retention-checkins/send-reminders`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ as_of_date: '2026-11-05' })
      .expect(201);
    expect(rem1.body.marked_unanswered_unknown).toBeGreaterThanOrEqual(2);
    expect(rem1.body.reminders_skipped_by_preference).toBeGreaterThanOrEqual(2);

    // Verify candidate received ZERO retention reminder notifications!
    const candNotifs = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${candToken}`)
      .expect(200);
    expect(candNotifs.body.items.some((n: any) => n.event_type.startsWith('RETENTION_'))).toBe(false);

    // Run reminder sweep a SECOND time -> employer reminders MUST be deduped (0 new reminders sent for those check-ins!)
    const rem2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/retention-checkins/send-reminders`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ as_of_date: '2026-11-05' })
      .expect(201);
    expect(rem2.body.reminders_deduped).toBeGreaterThanOrEqual(2);

    // Check Outcomes Dashboard filtered to this campaign cohort:
    // offer_accepted=1, verified_joined=1, day30 active=0 (UNKNOWN never inflates retention!), coverage=0%!
    const cohortDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ hiring_cohort: campaignId, source: 'CAMPAIGN' })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(cohortDash.body.metrics.offer_accepted).toBe(1);
    expect(cohortDash.body.metrics.verified_joined).toBe(1);
    expect(cohortDash.body.metrics.day7_retention.active_count).toBe(0);
    expect(cohortDash.body.metrics.day7_retention.unknown_count).toBe(1);
    expect(cohortDash.body.metrics.day7_retention.followup_coverage_pct).toBe(0);
    expect(cohortDash.body.metrics.day30_retained.active_count).toBe(0);
    expect(cohortDash.body.metrics.day30_retained.unknown_count).toBe(1);
    expect(cohortDash.body.metrics.day30_retained.followup_coverage_pct).toBe(0);

    // Conflicting Day 30 check-in: Candidate reports LEFT while Employer reports ACTIVE -> DISPUTED!
    await request(app.getHttpServer())
      .post(`/api/v1/me/retention-checkins/${day30Id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ status: 'LEFT', notes: 'Left on Day 25' })
      .expect(201);
    const conflictDay30 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/retention-checkins/${day30Id}/respond`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ status: 'ACTIVE', notes: 'Still on roster' })
      .expect(201);
    expect(conflictDay30.body.status).toBe('DISPUTED');

    // Day 7 recorded as ACTIVE -> coverage becomes 100%, Day 30 disputed is NOT counted as ACTIVE
    await request(app.getHttpServer())
      .post(`/api/v1/me/retention-checkins/${day7Id}/respond`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({ status: 'ACTIVE' })
      .expect(201);

    const afterResponsesDash = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics/hiring-outcomes`)
      .query({ hiring_cohort: campaignId })
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(afterResponsesDash.body.metrics.day7_retention.active_count).toBe(1);
    expect(afterResponsesDash.body.metrics.day7_retention.followup_coverage_pct).toBe(100);
    expect(afterResponsesDash.body.metrics.day30_retained.active_count).toBe(0);
    expect(afterResponsesDash.body.metrics.day30_retained.disputed_count).toBe(1);
    expect(afterResponsesDash.body.metrics.day30_retained.followup_coverage_pct).toBe(100);
  });
});
