import 'dotenv/config';
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { AppModule } from '../dist/app.module';
import { ApiExceptionFilter } from '../dist/common/http-exception.filter';
import { DEMO_IDS } from '../dist/database/seed';
import { hmacSha256, createSignedWalkinToken } from '../dist/common/crypto.util';

describe('KaamSetu Job Portal — Full E2E Acceptance Suite (Phases 1, 2 & 3)', () => {
  let app: INestApplication;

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

  const runSuffix = crypto.randomBytes(4).toString('hex');

  it('Phase 1 Core Workflow: Org setup -> Admin verifies -> Recruiter posts job -> Candidate bilingual search & apply -> Recruiter reviews & schedules interview -> Candidate sees update', async () => {
    const adminToken = await loginViaOtp('EMAIL', 'admin@demo.kaamsetu.in');
    const newEmployerToken = await loginViaOtp('EMAIL', `owner-${runSuffix}@testorg.in`, 'Test Employer Owner');
    const candidateToken = await loginViaOtp('PHONE', `+9191${Math.floor(10000000 + Math.random() * 89999999)}`, 'Asha Verma');

    // 1. Employer sets up organization & branch
    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({
        type: 'COMPANY',
        legal_name: `Suraksha Care Logistics Pvt Ltd ${runSuffix}`,
        display_name: `Suraksha Care ${runSuffix}`,
      })
      .expect(201);
    const orgId = orgRes.body.organization.id;
    expect(orgRes.body.organization.status).toBe('UNVERIFIED');

    const branchRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/branches`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({
        city_id: DEMO_IDS.cityBengaluru,
        locality_id: DEMO_IDS.locKoramangala,
        label: 'Koramangala Center',
        address_private: '42 Inner Ring Road, Koramangala',
        public_landmark: 'Near Koramangala Water Tank',
      })
      .expect(201);
    const branchId = branchRes.body.id;

    // 2. Recruiter creates draft job
    const draftRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({
        role_id: DEMO_IDS.roleTelecaller,
        title: `Hindi Voice Telecaller ${runSuffix}`,
        title_hi: `हिंदी वॉयस टेलीकॉलर ${runSuffix}`,
        description: 'Fixed monthly pay with zero joining fees.',
        description_hi: 'फिक्स्ड मासिक वेतन, कोई जॉइनिंग फीस नहीं।',
        work_mode: 'ONSITE',
        employment_type: 'FULL_TIME',
        fixed_pay_min_minor: 1900000,
        fixed_pay_max_minor: 2500000,
        pay_period: 'MONTHLY',
        pay_basis: 'TAKE_HOME_ESTIMATE',
        shift_details: 'Day Shift 10:00 - 19:00 IST',
        shift_type: 'DAY',
        weekly_offs: 'Sunday off',
        openings: 4,
        apply_mode: 'PROFILE_OR_RESUME',
        branch_id: branchId,
      })
      .expect(201);
    const jobId = draftRes.body.job.id;
    const v1Id = draftRes.body.version.id;

    // Publishing before admin verification MUST be blocked
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(403);

    // 3. Employer submits verification case & Admin approves it
    const vcRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/verification-cases`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ type: 'GSTIN_CIN', submitted_notes: 'GSTIN doc uploaded (demo)', evidence_json: { gstin: '29DEMO1234F1Z5' } })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/verification-cases/${vcRes.body.id}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED', verification_scope: 'GSTIN Verified (Test)' })
      .expect(201);

    // 4. Now Recruiter publishes the job!
    const pubRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${jobId}/transition`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);
    expect(pubRes.body.status).toBe('PUBLISHED');

    // 5. Candidate searches using Hindi synonym "टेलीकॉलर" and finds the listing
    const searchRes = await request(app.getHttpServer())
      .get('/api/v1/jobs')
      .query({ query: 'टेलीकॉलर', city: 'bengaluru' })
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(200);
    expect(searchRes.body.items.some((j: any) => j.id === jobId)).toBe(true);

    // 6. Candidate applies WITHOUT a resume (allowed by PROFILE_OR_RESUME) with Idempotency-Key
    const idemKey = `apply-${runSuffix}`;
    const apply1 = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ job_version_id: v1Id, resume_id: null, answers: [] })
      .expect(201);
    const appId = apply1.body.id;

    // Retry with same Idempotency-Key returns same application (no duplicate!)
    const applyRetry = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ job_version_id: v1Id, resume_id: null, answers: [] })
      .expect(201);
    expect(applyRetry.body.id).toBe(appId);

    // Separate client apply without same key returns 409 DUPLICATE_APPLICATION
    const dupRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({ job_version_id: v1Id, resume_id: null, answers: [] })
      .expect(409);
    expect(dupRes.body.code).toBe('DUPLICATE_APPLICATION');

    // 7. Recruiter reviews application (SHORTLISTED) + adds private note + creates slot & schedules interview
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/applications/${appId}/transition`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ to_state: 'SHORTLISTED', reason_code: 'STRONG_COMMUNICATION' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/applications/${appId}/notes`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ body: 'Private HR note: Good Hindi fluency.' })
      .expect(201);

    const slotStart = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    const slotEnd = new Date(Date.now() + 50 * 3600 * 1000).toISOString();
    const slotRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interview-slots`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({
        job_id: jobId,
        start_at: slotStart,
        end_at: slotEnd,
        capacity: 1,
        mode: 'WALK_IN',
        venue_summary: 'Koramangala Center 2nd Floor',
        landmark: 'Near Water Tank',
      })
      .expect(201);
    const slotId = slotRes.body.id;

    const schedRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interviews/schedule`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ slot_id: slotId, application_id: appId })
      .expect(201);
    const bookingId = schedRes.body.booking.id;

    // 8. Candidate sees updated status, interview, and notification (and NEVER sees private HR notes)
    const candDetail = await request(app.getHttpServer())
      .get(`/api/v1/me/applications/${appId}`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(200);
    expect(candDetail.body.application.status).toBe('INTERVIEW');
    expect(candDetail.body.interviews.length).toBe(1);
    expect(candDetail.body.interviews[0].id).toBe(bookingId);
    expect(candDetail.body.notes).toBeUndefined();

    // 9. Material job-term update creates v2 while preserving candidate's v1 & prompts acknowledgement
    const reviseRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/jobs/${jobId}/draft`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ fixed_pay_min_minor: 2100000, fixed_pay_max_minor: 2700000 })
      .expect(200);
    const v2Id = reviseRes.body.version.id;
    expect(reviseRes.body.version.version_no).toBe(2);
    expect(reviseRes.body.material_changes.length).toBeGreaterThan(0);

    // Another candidate applying with stale v1Id MUST get 409 JOB_VERSION_CHANGED
    const cand2Token = await loginViaOtp('PHONE', `+9192${Math.floor(10000000 + Math.random() * 89999999)}`, 'Suresh Rao');
    const staleRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${cand2Token}`)
      .send({ job_version_id: v1Id, resume_id: null, answers: [] })
      .expect(409);
    expect(staleRes.body.code).toBe('JOB_VERSION_CHANGED');

    // Original candidate still sees applied v1 vs live v2 and records acknowledgement separately
    const afterUpdate = await request(app.getHttpServer())
      .get(`/api/v1/me/applications/${appId}`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(200);
    expect(afterUpdate.body.applied_version.id).toBe(v1Id);
    expect(afterUpdate.body.live_version.id).toBe(v2Id);
    expect(afterUpdate.body.terms_diff_pending).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/v1/me/applications/${appId}/terms-response`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({ job_version_id: v2Id, decision: 'ACKNOWLEDGED_CONTINUE' })
      .expect(201);

    // 10. Walk-in Pass check-in: expired/wrong code fails, valid signed code succeeds!
    const passRes = await request(app.getHttpServer())
      .get(`/api/v1/interviews/${bookingId}/walkin-pass`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(200);

    // Expired code rejected
    const expiredCode = createSignedWalkinToken(bookingId, Math.floor(Date.now() / 1000) - 60);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interviews/${bookingId}/checkin`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ code: expiredCode, method: 'SIGNED_CODE' })
      .expect(400);

    // Valid code accepted
    const checkinRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interviews/${bookingId}/checkin`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({ code: passRes.body.signed_checkin_code, method: 'SIGNED_CODE' })
      .expect(201);
    expect(checkinRes.body.checkin_at).toBeTruthy();

    // 11. Slot capacity under concurrency + reschedule freeing old slot!
    const cand2App = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${jobId}/applications`)
      .set('Authorization', `Bearer ${cand2Token}`)
      .send({ job_version_id: v2Id })
      .expect(201);

    // Slot 1 is full (capacity=1), so cand2 cannot book Slot 1 yet
    await request(app.getHttpServer())
      .post(`/api/v1/interview-slots/${slotId}/book`)
      .set('Authorization', `Bearer ${cand2Token}`)
      .send({ application_id: cand2App.body.id })
      .expect(409);

    // Create Slot 2 and reschedule cand1 from Slot 1 -> Slot 2
    const slot2Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/interview-slots`)
      .set('Authorization', `Bearer ${newEmployerToken}`)
      .send({
        job_id: jobId,
        start_at: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
        end_at: new Date(Date.now() + 74 * 3600 * 1000).toISOString(),
        capacity: 1,
        mode: 'WALK_IN',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/interviews/${bookingId}/reschedule`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({ new_slot_id: slot2Res.body.id })
      .expect(201);

    // Now Slot 1 capacity is freed — cand2 books Slot 1 cleanly!
    await request(app.getHttpServer())
      .post(`/api/v1/interview-slots/${slotId}/book`)
      .set('Authorization', `Bearer ${cand2Token}`)
      .send({ application_id: cand2App.body.id })
      .expect(201);
  });

  it('Expired listings block apply and stay excluded from discovery', async () => {
    const candidateToken = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');

    const searchRes = await request(app.getHttpServer()).get('/api/v1/jobs').expect(200);
    expect(searchRes.body.items.some((j: any) => j.id === DEMO_IDS.jobExpiredDemo)).toBe(false);

    const applyExpired = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${DEMO_IDS.jobExpiredDemo}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({ job_version_id: DEMO_IDS.jobVerExpiredDemo })
      .expect(409);
    expect(applyExpired.body.code).toBe('JOB_NOT_OPEN');
  });

  it('Cross-company access restrictions prevent Employer B from accessing Employer A jobs or applicants', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const emp2Token = await loginViaOtp('EMAIL', 'hr@bharatfin.demo.in');

    // Employer 2 (BharatFin) tries to read MetroKart org jobs -> 403
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp2Token}`)
      .expect(403);

    // Employer 2 tries to access MetroKart job applicants using BharatFin orgId -> 403
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgBharatFin}/jobs/${DEMO_IDS.jobTelecaller}/applications`)
      .set('Authorization', `Bearer ${emp2Token}`)
      .expect(403);

    // Employer 1 CAN read MetroKart jobs -> 200
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
  });

  it('Phase 2: Opt-in talent search, contact grant revocation blocks messaging/calling, and payment webhook dedupe + refund reconciliation', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const raviToken = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');

    // Talent search returns Ravi (OPT_IN_SEARCH) and NEVER returns Priya (PRIVATE)
    const talentRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/talent`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(talentRes.body.items.some((c: any) => c.candidate_id === DEMO_IDS.candidate1User)).toBe(true);
    expect(talentRes.body.items.some((c: any) => c.candidate_id === DEMO_IDS.candidate2User)).toBe(false);

    // Candidate grants masked-call consent, recruiter initiates demo call, candidate revokes -> next call denied!
    const grantRes = await request(app.getHttpServer())
      .post('/api/v1/me/contact-grants')
      .set('Authorization', `Bearer ${raviToken}`)
      .send({ org_id: DEMO_IDS.orgMetroKart, channel: 'MASKED_CALL_DEMO', expires_days: 7 })
      .expect(201);
    const grantId = grantRes.body.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/contact-grants/${grantId}/call-demo`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/v1/me/contact-grants/${grantId}`)
      .set('Authorization', `Bearer ${raviToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/contact-grants/${grantId}/call-demo`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(403);

    // Billing: Create order, send signed capture webhook TWICE (deduped!), then send refund webhook (reconciles credits!)
    const beforeBilling = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/billing-summary`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    const initialJobCredits =
      beforeBilling.body.credits.find((c: any) => c.credit_type === 'JOB_POST')?.balance || 0;

    const orderRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/orders`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ type: 'CREDIT_TOPUP', credit_quantity: 5 })
      .expect(201);
    const providerOrderId = orderRes.body.order.provider_order_id;
    const providerPaymentId = `pay_test_${runSuffix}`;

    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET || 'demo-payment-webhook-secret';
    const capturePayload = {
      event_id: `evt_cap_${runSuffix}`,
      event_type: 'payment.captured',
      provider_order_id: providerOrderId,
      provider_payment_id: providerPaymentId,
      amount_minor: Number(orderRes.body.order.amount_minor),
    };
    const capSig = hmacSha256(webhookSecret, JSON.stringify(capturePayload));

    // 1st delivery grants +5 credits
    const cap1 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payment/demo-gateway')
      .set('x-webhook-signature', capSig)
      .send(capturePayload)
      .expect(201);
    expect(cap1.body.deduped).toBe(false);

    // 2nd replayed delivery MUST be deduped
    const cap2 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payment/demo-gateway')
      .set('x-webhook-signature', capSig)
      .send(capturePayload)
      .expect(201);
    expect(cap2.body.deduped).toBe(true);

    const afterCap = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/billing-summary`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    const creditsAfterCap =
      afterCap.body.credits.find((c: any) => c.credit_type === 'JOB_POST')?.balance || 0;
    expect(creditsAfterCap).toBe(initialJobCredits + 5);

    // Refund reconciles credits back to initial balance
    const refundPayload = {
      event_id: `evt_ref_${runSuffix}`,
      event_type: 'payment.refunded',
      provider_payment_id: providerPaymentId,
      provider_refund_id: `ref_test_${runSuffix}`,
      amount_minor: Number(orderRes.body.order.amount_minor),
    };
    const refSig = hmacSha256(webhookSecret, JSON.stringify(refundPayload));
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/payment/demo-gateway')
      .set('x-webhook-signature', refSig)
      .send(refundPayload)
      .expect(201);

    const afterRefund = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/billing-summary`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    const creditsAfterRefund =
      afterRefund.body.credits.find((c: any) => c.credit_type === 'JOB_POST')?.balance || 0;
    expect(creditsAfterRefund).toBe(initialJobCredits);
  });

  it('Phase 3: Enterprise SSO config, outbound webhooks, ATS export, and moderation suspension removes job from discovery', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const adminToken = await loginViaOtp('EMAIL', 'admin@demo.kaamsetu.in');

    // Configure Demo SSO for MetroKart
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/sso-config`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        provider: 'DEMO_SSO',
        issuer_url: 'https://sso.metrokart.example.in',
        client_id: 'kaamsetu-demo-client',
        email_domain: 'metrokart.example.in',
        enabled: true,
      })
      .expect(200);

    // Login via Demo SSO
    const ssoLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/sso/demo-login')
      .send({ email: `recruiter-${runSuffix}@metrokart.example.in`, org_slug: 'metrokart-logistics-demo' })
      .expect(201);
    expect(ssoLogin.body.access_token).toBeTruthy();

    // Register outbound webhook + run ATS export
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/webhooks`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ target_url: 'https://ats.metrokart.example.in/webhook' })
      .expect(201);

    const atsExport = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/ats-exports`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ connector_type: 'ZOHO_RECRUIT_DEMO', format: 'JSON' })
      .expect(201);
    expect(atsExport.body.export.status).toBe('COMPLETED');

    // Moderation suspension: create throwaway job, publish, report, admin suspends -> disappears from search & blocks apply!
    const draft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        role_id: DEMO_IDS.roleWarehouse,
        title: `Moderation Test Job ${runSuffix}`,
        description: 'Warehouse role for moderation test.',
        branch_id: DEMO_IDS.branchMetroWhitefield,
      })
      .expect(201);
    const modJobId = draft.body.job.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${modJobId}/transition`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const candToken = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');
    const report = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${candToken}`)
      .send({ target_type: 'JOB', target_id: modJobId, reason_code: 'MISLEADING_PAY', details: 'Testing suspension' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/reports/${report.body.id}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'SUSPEND_JOB', notes: 'Suspended during verification test' })
      .expect(201);

    // Suspended job must disappear from search and return 409 on direct apply
    const searchAfter = await request(app.getHttpServer()).get('/api/v1/jobs').expect(200);
    expect(searchAfter.body.items.some((j: any) => j.id === modJobId)).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/v1/jobs/${modJobId}/applications`)
      .set('Authorization', `Bearer ${candToken}`)
      .send({})
      .expect(409);

    // Analytics funnel returns metrics with denominator & window
    const analytics = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/analytics`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(analytics.body.window_days).toBe(30);
    expect(analytics.body.rates.recruiter_response_rate).toBeDefined();
  });

  it('Concurrency slot lock, advance-fee policy block, agency grant revocation, and privacy deletion opt-out', async () => {
    const emp1Token = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const agencyToken = await loginViaOtp('EMAIL', 'agency@talentbridge.demo.in');

    // 1. Advance-fee scam listing is rejected on publish
    const scamDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        role_id: DEMO_IDS.roleDelivery,
        title: `Fast Hiring Delivery ${runSuffix}`,
        description: 'Pay registration fee of Rs 500 before interview.',
        branch_id: DEMO_IDS.branchMetroKoramangala,
      })
      .expect(201);

    const scamPub = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/jobs/${scamDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(400);
    expect(scamPub.body.code).toBe('POLICY_VIOLATION_ADVANCE_FEE');

    // 2. Concurrent booking race on a capacity-1 slot allows ONLY 1 winner
    const slotRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/interview-slots`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({
        job_id: DEMO_IDS.jobWarehouse,
        start_at: new Date(Date.now() + 96 * 3600 * 1000).toISOString(),
        end_at: new Date(Date.now() + 98 * 3600 * 1000).toISOString(),
        capacity: 1,
        mode: 'IN_PERSON',
      })
      .expect(201);

    const cAToken = await loginViaOtp('PHONE', `+9193${Math.floor(10000000 + Math.random() * 89999999)}`, 'Concurrent A');
    const cBToken = await loginViaOtp('PHONE', `+9194${Math.floor(10000000 + Math.random() * 89999999)}`, 'Concurrent B');

    const appA = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${DEMO_IDS.jobWarehouse}/applications`)
      .set('Authorization', `Bearer ${cAToken}`)
      .send({})
      .expect(201);
    const appB = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${DEMO_IDS.jobWarehouse}/applications`)
      .set('Authorization', `Bearer ${cBToken}`)
      .send({})
      .expect(201);

    const [bookA, bookB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/interview-slots/${slotRes.body.id}/book`)
        .set('Authorization', `Bearer ${cAToken}`)
        .send({ application_id: appA.body.id }),
      request(app.getHttpServer())
        .post(`/api/v1/interview-slots/${slotRes.body.id}/book`)
        .set('Authorization', `Bearer ${cBToken}`)
        .send({ application_id: appB.body.id }),
    ]);
    const statuses = [bookA.status, bookB.status].sort();
    expect(statuses).toEqual([201, 409]);

    // 3. Agency grant creation, posting with hiring_org disclosure, and revocation blocking access
    const grantRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/agency-grants`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .send({ agency_org_id: DEMO_IDS.orgTalentBridge, expires_days: 30 })
      .expect(201);

    const agencyJob = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/jobs`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .send({
        role_id: DEMO_IDS.roleTelecaller,
        title: `Agency Telecaller for MetroKart ${runSuffix}`,
        description: 'Transparent client disclosure.',
        agency_grant_id: grantRes.body.id,
        branch_id: DEMO_IDS.branchMetroKoramangala,
      })
      .expect(201);
    expect(agencyJob.body.job.hiring_org_id).toBe(DEMO_IDS.orgMetroKart);

    // Client revokes grant -> agency immediately loses access to that client job's applications!
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/agency-grants/${grantRes.body.id}`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgTalentBridge}/jobs/${agencyJob.body.job.id}/applications`)
      .set('Authorization', `Bearer ${agencyToken}`)
      .expect(403);

    // 4. Privacy deletion immediately removes candidate from talent search discovery
    const delCandToken = await loginViaOtp('PHONE', `+9195${Math.floor(10000000 + Math.random() * 89999999)}`, `OptOut Cand ${runSuffix}`);
    await request(app.getHttpServer())
      .patch('/api/v1/me/candidate-profile')
      .set('Authorization', `Bearer ${delCandToken}`)
      .send({ discoverability: 'OPT_IN_SEARCH', current_city_id: DEMO_IDS.cityBengaluru })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${delCandToken}`)
      .send({ outreach_enabled: true })
      .expect(200);

    const meDel = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${delCandToken}`)
      .expect(200);
    const delUserId = meDel.body.user.id;

    const beforeDelSearch = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/talent`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(beforeDelSearch.body.items.some((c: any) => c.candidate_id === delUserId)).toBe(true);

    await request(app.getHttpServer())
      .post('/api/v1/me/privacy-requests')
      .set('Authorization', `Bearer ${delCandToken}`)
      .send({ request_type: 'DELETE' })
      .expect(201);

    const afterDelSearch = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${DEMO_IDS.orgMetroKart}/talent`)
      .set('Authorization', `Bearer ${emp1Token}`)
      .expect(200);
    expect(afterDelSearch.body.items.some((c: any) => c.candidate_id === delUserId)).toBe(false);
  });
});
