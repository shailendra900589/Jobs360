import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { AppModule } from '../dist/app.module';

describe('KaamSetu — Branded Job Descriptions & Brand Studio E2E Suite', () => {
  let app: INestApplication;
  let pool: Pool;
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  // Shared isolated entities created strictly for this run (no DB reset/reseed)
  let adminToken = '';
  let roleId = '';
  let cityId = '';
  let localityId = '';

  let ownerToken = '';
  let recruiterToken = '';
  let otherOwnerToken = '';
  let agencyOwnerToken = '';
  let candidateToken = '';

  let orgId = '';
  let orgSlug = '';
  let orgBranchId = '';

  let otherOrgId = '';
  let otherOrgBranchId = '';

  let agencyOrgId = '';
  let agencyOrgSlug = '';
  let agencyGrantId = '';

  let brandedJobId = '';
  let brandedJobSlug = '';
  let brandedJobVersionId = '';
  let legacyJobId = '';
  let legacyJobSlug = '';
  let agencyClientJobSlug = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    await app.init();

    pool = new Pool({
      connectionString:
        process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal',
    });

    // Discover existing taxonomy IDs (read-only)
    const [rolesRes, citiesRes] = await Promise.all([
      request(app.getHttpServer()).get('/api/v1/taxonomy/roles').expect(200),
      request(app.getHttpServer()).get('/api/v1/taxonomy/cities').expect(200),
    ]);
    roleId = rolesRes.body.roles[0].id;
    cityId = citiesRes.body.cities[0].id;
    localityId = citiesRes.body.cities[0].localities?.[0]?.id;

    // Sign in existing demo platform admin (only to verify freshly created test orgs)
    const adminAuth = await loginViaOtp('EMAIL', 'admin@demo.kaamsetu.in');
    adminToken = adminAuth.access_token;

    // Create fresh isolated users for this test suite
    const ownerAuth = await loginViaOtp('EMAIL', `brand-owner-${runId}@test.kaamsetu.in`, 'Brand Owner');
    ownerToken = ownerAuth.access_token;

    const recruiterAuth = await loginViaOtp('EMAIL', `brand-recruiter-${runId}@test.kaamsetu.in`, 'Brand Recruiter');
    recruiterToken = recruiterAuth.access_token;

    const otherAuth = await loginViaOtp('EMAIL', `other-owner-${runId}@test.kaamsetu.in`, 'Other Owner');
    otherOwnerToken = otherAuth.access_token;

    const agencyAuth = await loginViaOtp('EMAIL', `agency-owner-${runId}@test.kaamsetu.in`, 'Agency Owner');
    agencyOwnerToken = agencyAuth.access_token;

    const candAuth = await loginViaOtp('EMAIL', `brand-cand-${runId}@test.kaamsetu.in`, 'Brand Candidate');
    candidateToken = candAuth.access_token;

    // Create primary company + branch + verify via admin
    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'COMPANY',
        legal_name: `Kaveri Precision Works Pvt Ltd ${runId}`,
        display_name: `Kaveri Works ${runId}`,
        overview: 'Initial overview',
      })
      .expect(201);
    orgId = orgRes.body.organization.id;
    orgSlug = orgRes.body.organization.slug;

    // Add non-owner RECRUITER to primary company
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: `brand-recruiter-${runId}@test.kaamsetu.in`,
        roles: ['RECRUITER'],
      })
      .expect(201);

    const branchRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/branches`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        city_id: cityId,
        locality_id: localityId,
        label: 'Peenya Plant 1',
        address_private: 'Plot 42, Peenya Industrial Estate',
        public_landmark: 'Near Peenya Metro Station',
      })
      .expect(201);
    orgBranchId = branchRes.body.id;

    await verifyOrg(ownerToken, orgId);

    // Create second distinct company + branch + verify
    const otherOrgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({
        type: 'COMPANY',
        legal_name: `Narmada Retail Logistics Pvt Ltd ${runId}`,
        display_name: `Narmada Retail ${runId}`,
      })
      .expect(201);
    otherOrgId = otherOrgRes.body.organization.id;

    const otherBranchRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${otherOrgId}/branches`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({
        city_id: cityId,
        locality_id: localityId,
        label: 'South Hub',
        address_private: 'Plot 7, Outer Ring Road',
        public_landmark: 'Near Silk Board Flyover',
      })
      .expect(201);
    otherOrgBranchId = otherBranchRes.body.id;

    await verifyOrg(otherOwnerToken, otherOrgId);

    // Create staffing agency + verify
    const agencyRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({
        type: 'AGENCY',
        legal_name: `Setu Talent Partners LLP ${runId}`,
        display_name: `Setu Partners ${runId}`,
      })
      .expect(201);
    agencyOrgId = agencyRes.body.organization.id;
    agencyOrgSlug = agencyRes.body.organization.slug;
    await verifyOrg(agencyOwnerToken, agencyOrgId);
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (app) await app.close();
  });

  async function loginViaOtp(type: 'EMAIL' | 'PHONE', value: string, displayName?: string) {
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
    return verify.body as { access_token: string; refresh_token: string; user: any };
  }

  async function verifyOrg(token: string, targetOrgId: string) {
    const vc = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${targetOrgId}/verification-cases`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'GSTIN_CIN', submitted_notes: 'E2E brand test verification' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/verification-cases/${vc.body.id}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED', verification_scope: 'GSTIN Verified' })
      .expect(201);
  }

  it('1. Rejects invalid non-HTTPS, private-host, and unsupported video URLs without proxying', async () => {
    // Reject HTTP image URL
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ logo_url: 'http://cdn.example.in/logo.png' })
      .expect(400);

    // Reject localhost / SSRF-style private host
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ cover_image_url: 'https://127.0.0.1/internal.png' })
      .expect(400);

    // Reject javascript: URI
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ logo_url: 'javascript:alert(1)' })
      .expect(400);

    // Reject unsupported video provider
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ video_url: 'https://example.in/custom-video.mp4' })
      .expect(400);
  });

  it('2. Keeps brand drafts strictly private from public routes and non-owner members until published', async () => {
    const draftPayload = {
      logo_url: 'https://cdn.kaamsetu.example/kaveri-logo.png',
      logo_alt: 'Kaveri Works official emblem',
      cover_image_url: 'https://cdn.kaamsetu.example/kaveri-floor.jpg',
      cover_image_alt: 'Kaveri precision assembly hall',
      overview: 'SECRET DRAFT OVERVIEW v1 — must stay private until publish.',
      overview_hi: 'गुप्त ड्राफ्ट विवरण v1',
      culture_highlights: [
        { id: 'cult-1', title: 'Safety First', description: 'Zero-accident daily floor briefing.' },
      ],
      projects: [
        {
          id: 'proj-solar',
          title: 'Solar Switchgear Line',
          description: 'High-efficiency grid switchgear built in Bengaluru.',
          image_url: 'https://cdn.kaamsetu.example/proj-solar.jpg',
          image_alt: 'Solar switchgear testing bay',
        },
        {
          id: 'proj-metro',
          title: 'Metro Relay Panels',
          description: 'Control panels for urban rail stations.',
          image_url: '',
          image_alt: '',
        },
      ],
      benefits: ['PF & ESIC from Day 1', 'Subsidised hot canteen meals'],
      growth_opportunities: ['Certified Shift Lead pathway in 12 months'],
      video_url: 'https://youtu.be/dQw4w9WgXcQ',
      video_title: 'Inside Kaveri Works',
    };

    const saveRes = await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(draftPayload)
      .expect(200);

    expect(saveRes.body.published).toBeNull();
    expect(saveRes.body.published_version).toBe(0);
    expect(saveRes.body.has_unpublished_changes).toBe(true);
    expect(saveRes.body.draft.overview).toContain('SECRET DRAFT OVERVIEW');

    // Public company endpoint must NOT leak draft
    const publicBefore = await request(app.getHttpServer())
      .get(`/api/v1/companies/${orgSlug}`)
      .expect(200);
    expect(publicBefore.body.published_brand).toBeNull();
    expect(JSON.stringify(publicBefore.body)).not.toContain('SECRET DRAFT OVERVIEW');

    // Non-owner RECRUITER in same org cannot view private draft or save/publish
    const recBrand = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/brand`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .expect(200);
    expect(recBrand.body.can_edit).toBe(false);
    expect(recBrand.body.draft).toBeNull();
    expect(recBrand.body.published).toBeNull();

    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .send({ overview: 'Recruiter hijack attempt' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .send({})
      .expect(403);

    // Cross-organization owner is rejected with 403 across all brand endpoints
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/brand`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ overview: 'Cross-org attack' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({})
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/hiring-brand`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .expect(403);
  });

  it('3. End-to-end Brand publish -> Branded JD -> live brand edit preserves job terms -> Candidate apply', async () => {
    // Publish Brand v1 from saved draft
    const pub1 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    expect(pub1.body.published_version).toBe(1);
    expect(pub1.body.published_at).toBeTruthy();
    expect(pub1.body.has_unpublished_changes).toBe(false);
    expect(pub1.body.published.video.provider).toBe('youtube');
    expect(pub1.body.published.video.embed_url).toContain('autoplay=0');

    // Public /companies/:slug now exposes published_brand v1
    const companyPub = await request(app.getHttpServer())
      .get(`/api/v1/companies/${orgSlug}`)
      .expect(200);
    expect(companyPub.body.published_brand.published_version).toBe(1);
    expect(companyPub.body.published_brand.projects).toHaveLength(2);
    expect(companyPub.body.published_brand.logo_url).toBe('https://cdn.kaamsetu.example/kaveri-logo.png');

    // Recruiter can read published hiring-brand for job authoring
    const hiringBrand = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/hiring-brand`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .expect(200);
    expect(hiringBrand.body.can_manage_brand).toBe(false);
    expect(hiringBrand.body.published_brand.published_version).toBe(1);

    // Create opted-in Branded JD selecting ONLY proj-solar + job-specific intro
    const draftJob = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: roleId,
        title: `Assembly Line Technician ${runId}`,
        title_hi: 'असेंबली लाइन तकनीशियन',
        description: 'Assemble and test precision switchgear units in day shift.',
        fixed_pay_min_minor: 2200000,
        fixed_pay_max_minor: 2800000,
        pay_period: 'MONTHLY',
        pay_basis: 'TAKE_HOME_ESTIMATE',
        shift_details: 'Day Shift 08:30 - 17:30 IST',
        apply_mode: 'PROFILE_OR_RESUME',
        branch_id: orgBranchId,
        openings: 4,
        use_company_branding: true,
        brand_intro: 'Join our Peenya assembly team building clean-energy switchgear.',
        brand_intro_hi: 'पीन्या असेंबली टीम से जुड़ें।',
        selected_brand_project_ids: ['proj-solar'],
      })
      .expect(201);

    brandedJobId = draftJob.body.job.id;
    brandedJobSlug = draftJob.body.job.public_slug;
    brandedJobVersionId = draftJob.body.version.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${brandedJobId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    // Public /jobs/:slug exposes published brand filtered to proj-solar
    const jobPublic1 = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${brandedJobSlug}`)
      .expect(200);

    expect(jobPublic1.body.job.use_company_branding).toBe(true);
    expect(jobPublic1.body.job.brand_intro).toContain('Peenya assembly team');
    expect(jobPublic1.body.job.hiring_org_logo_url).toBe('https://cdn.kaamsetu.example/kaveri-logo.png');
    expect(jobPublic1.body.company_brand.published_version).toBe(1);
    expect(jobPublic1.body.company_brand.projects.map((p: any) => p.id)).toEqual(['proj-solar']);

    // Save a private v2 draft -> public job must STILL show v1 (not draft!)
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        ...pub1.body.draft,
        overview: 'UNPUBLISHED V2 DRAFT — PRIVATE',
      })
      .expect(200);

    const jobWhileDraft = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${brandedJobSlug}`)
      .expect(200);
    expect(jobWhileDraft.body.company_brand.overview).not.toContain('UNPUBLISHED V2 DRAFT');

    // Publish Brand v2 -> public job updates brand view, but live job terms & version_id/version_no remain untouched!
    const pub2 = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        ...pub1.body.draft,
        overview: 'Published v2 overview — ISO 9001 certified plant.',
      })
      .expect(201);
    expect(pub2.body.published_version).toBe(2);

    const jobPublic2 = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${brandedJobSlug}`)
      .expect(200);
    expect(jobPublic2.body.company_brand.published_version).toBe(2);
    expect(jobPublic2.body.company_brand.overview).toContain('ISO 9001 certified plant');
    // Authoritative job terms must NOT have changed!
    expect(jobPublic2.body.job.version_id).toBe(brandedJobVersionId);
    expect(jobPublic2.body.job.version_no).toBe(1);
    expect(Number(jobPublic2.body.job.fixed_pay_min_minor)).toBe(2200000);
    expect(Number(jobPublic2.body.job.fixed_pay_max_minor)).toBe(2800000);
    expect(jobPublic2.body.job.shift_details).toBe('Day Shift 08:30 - 17:30 IST');

    // Candidate applies to Branded JD using authoritative job_version_id -> succeeds!
    const applyRes = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${brandedJobId}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .set('Idempotency-Key', `apply-branded-${runId}`)
      .send({ job_version_id: brandedJobVersionId })
      .expect(201);
    expect(applyRes.body.job_version_id).toBe(brandedJobVersionId);
    expect(applyRes.body.status).toBe('SUBMITTED');
  });

  it('4. Legacy / unbranded listings default to opt-out, omit company_brand, and still accept applications', async () => {
    const legacyDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: roleId,
        title: `Warehouse Storekeeper Legacy ${runId}`,
        description: 'Manage inbound stock ledger and dispatch receipts.',
        fixed_pay_min_minor: 1800000,
        fixed_pay_max_minor: 2100000,
        branch_id: orgBranchId,
        openings: 2,
      })
      .expect(201);

    legacyJobId = legacyDraft.body.job.id;
    legacyJobSlug = legacyDraft.body.job.public_slug;
    expect(legacyDraft.body.version.use_company_branding).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${legacyJobId}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    const legacyPublic = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${legacyJobSlug}`)
      .expect(200);
    expect(legacyPublic.body.job.use_company_branding).toBe(false);
    expect(legacyPublic.body.company_brand).toBeNull();

    // Candidate can still apply seamlessly
    const legacyApply = await request(app.getHttpServer())
      .post(`/api/v1/jobs/${legacyJobId}/applications`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .set('Idempotency-Key', `apply-legacy-${runId}`)
      .send({ job_version_id: legacyDraft.body.version.id })
      .expect(201);
    expect(legacyApply.body.status).toBe('SUBMITTED');
  });

  it('5. Enforces agency own-brand autonomy, blocks client-brand editing, and ties client brand display to active hiring grant', async () => {
    // Agency can manage and publish its OWN agency brand
    const agencyPub = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${agencyOrgId}/brand/publish`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({
        overview: 'Setu Partners — verified regional hiring agency.',
        benefits: ['Zero candidate fees'],
      })
      .expect(201);
    expect(agencyPub.body.published_version).toBe(1);

    const agencyCompany = await request(app.getHttpServer())
      .get(`/api/v1/companies/${agencyOrgSlug}`)
      .expect(200);
    expect(agencyCompany.body.published_brand.overview).toContain('Setu Partners');

    // Client creates active agency grant for Setu Partners
    const grantRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/agency-grants`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ agency_org_id: agencyOrgId, expires_days: 30 })
      .expect(201);
    agencyGrantId = grantRes.body.id;

    // Even WITH an active grant, agency CANNOT edit or publish client brand -> 403!
    await request(app.getHttpServer())
      .put(`/api/v1/organizations/${orgId}/brand/draft`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({ overview: 'Unauthorized agency edit of client brand' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({ overview: 'Unauthorized agency publish of client brand' })
      .expect(403);

    // Agency CAN view client published brand via hiring-brand with active grant (read-only)
    const clientBrandLookup = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${agencyOrgId}/hiring-brand?agency_grant_id=${agencyGrantId}`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .expect(200);
    expect(clientBrandLookup.body.is_client_brand).toBe(true);
    expect(clientBrandLookup.body.can_manage_brand).toBe(false);
    expect(clientBrandLookup.body.hiring_org_id).toBe(orgId);
    expect(clientBrandLookup.body.published_brand.overview).toContain('ISO 9001 certified plant');

    // Agency publishes a Branded JD on behalf of client
    const agencyJobDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${agencyOrgId}/jobs`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({
        role_id: roleId,
        agency_grant_id: agencyGrantId,
        title: `Quality Inspector Agency Posted ${runId}`,
        description: 'Inspect finished switchgear lots for client.',
        fixed_pay_min_minor: 2000000,
        fixed_pay_max_minor: 2500000,
        branch_id: orgBranchId,
        openings: 3,
        use_company_branding: true,
        brand_intro: 'Recruiting on behalf of Kaveri Works.',
      })
      .expect(201);
    agencyClientJobSlug = agencyJobDraft.body.job.public_slug;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${agencyOrgId}/jobs/${agencyJobDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    // While grant is active, public JD shows client brand + explicit agency attribution
    const pubWhileActive = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${agencyClientJobSlug}`)
      .expect(200);
    expect(pubWhileActive.body.job.posted_by_agency).toBe(true);
    expect(pubWhileActive.body.job.hiring_org_id).toBe(orgId);
    expect(pubWhileActive.body.company_brand.overview).toContain('ISO 9001 certified plant');

    // Client revokes agency grant -> hiring-brand lookup fails (403) and client brand is no longer shown!
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${orgId}/agency-grants/${agencyGrantId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${agencyOrgId}/hiring-brand?agency_grant_id=${agencyGrantId}`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .expect(403);

    const pubAfterRevoke = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${agencyClientJobSlug}`)
      .expect(200);
    expect(pubAfterRevoke.body.company_brand).toBeNull();
    expect(pubAfterRevoke.body.job.hiring_org_logo_url).toBeNull();
  });

  it('6. Related jobs strictly include only eligible open roles from the same hiring company', async () => {
    // Create CLOSED, PAUSED, and EXPIRED jobs on the same company
    const closedDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: roleId,
        title: `Closed Role ${runId}`,
        description: 'Should not appear in related jobs.',
        branch_id: orgBranchId,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${closedDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'CLOSED' })
      .expect(201);

    const pausedDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: roleId,
        title: `Paused Role ${runId}`,
        description: 'Should not appear in related jobs.',
        branch_id: orgBranchId,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${pausedDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${pausedDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PAUSED' })
      .expect(201);

    const expiredDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        role_id: roleId,
        title: `Expired Role ${runId}`,
        description: 'Published then expired.',
        branch_id: orgBranchId,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/jobs/${expiredDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);
    await pool.query(
      `UPDATE jobs SET first_published_at = NOW() - INTERVAL '31 days', expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [expiredDraft.body.job.id],
    );

    // Also create a PUBLISHED job on a DIFFERENT verified company (must NOT appear!)
    const otherJobDraft = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${otherOrgId}/jobs`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({
        role_id: roleId,
        title: `Other Company Active Role ${runId}`,
        description: 'Belongs to another hiring company.',
        branch_id: otherOrgBranchId,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${otherOrgId}/jobs/${otherJobDraft.body.job.id}/transition`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ to_state: 'PUBLISHED' })
      .expect(201);

    // Fetch brandedJobSlug -> related_jobs should contain ONLY legacyJobId!
    // Excludes: current job (brandedJobId), closed, paused, expired, revoked-grant agency job, and other company's job!
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${brandedJobSlug}`)
      .expect(200);

    const relatedIds = (detail.body.related_jobs || []).map((r: any) => r.id);
    expect(relatedIds).toContain(legacyJobId);
    expect(relatedIds).not.toContain(brandedJobId);
    expect(relatedIds).not.toContain(closedDraft.body.job.id);
    expect(relatedIds).not.toContain(pausedDraft.body.job.id);
    expect(relatedIds).not.toContain(expiredDraft.body.job.id);
    expect(relatedIds).not.toContain(otherJobDraft.body.job.id);
    // Revoked agency grant job must also be excluded
    const relatedSlugs = (detail.body.related_jobs || []).map((r: any) => r.public_slug);
    expect(relatedSlugs).not.toContain(agencyClientJobSlug);
    expect(relatedIds).toHaveLength(1);
  });

  it('7. File upload auto-converts PNG/JPEG to WebP with SEO filename & alt, works alongside HTTPS URLs, and enforces RBAC & format security', async () => {
    // Generate a real 900x900 PNG logo and a real 1800x1000 JPEG project photo
    const pngLogoBuffer = await sharp({
      create: { width: 900, height: 900, channels: 4, background: { r: 31, g: 61, b: 53, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const jpegProjectBuffer = await sharp({
      create: { width: 1800, height: 1000, channels: 3, background: { r: 181, g: 84, b: 45 } },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    // Non-owner recruiter & cross-org owner & agency cannot upload to orgId
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .field('asset_kind', 'logo')
      .attach('file', pngLogoBuffer, { filename: 'logo.png', contentType: 'image/png' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .field('asset_kind', 'logo')
      .attach('file', pngLogoBuffer, { filename: 'logo.png', contentType: 'image/png' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${agencyOwnerToken}`)
      .field('asset_kind', 'logo')
      .attach('file', pngLogoBuffer, { filename: 'logo.png', contentType: 'image/png' })
      .expect(403);

    // SVG / script-capable payloads must be rejected
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('asset_kind', 'logo')
      .attach('file', svgPayload, { filename: 'bad.svg', contentType: 'image/svg+xml' })
      .expect(400);

    // Path traversal on public media route must return 404
    await request(app.getHttpServer())
      .get('/api/v1/media/brand/..%2Fpackage.json')
      .expect(404);

    // Upload PNG logo as ORG_OWNER -> auto-resized <= 512x512, auto-converted to WebP, SEO slugged filename & SEO alt
    const logoUpload = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('asset_kind', 'logo')
      .attach('file', pngLogoBuffer, { filename: 'IMG_9999 Raw Logo.PNG', contentType: 'image/png' })
      .expect(201);

    expect(logoUpload.body.format).toBe('webp');
    expect(logoUpload.body.mime_type).toBe('image/webp');
    expect(logoUpload.body.width).toBeLessThanOrEqual(512);
    expect(logoUpload.body.height).toBeLessThanOrEqual(512);
    expect(logoUpload.body.filename).toMatch(/^kaveri-.*official-logo-[a-f0-9]{8}\.webp$/);
    expect(logoUpload.body.url).toBe(`/api/v1/media/brand/${logoUpload.body.filename}`);
    expect(logoUpload.body.seo_alt).toContain('Kaveri');

    // Public GET serves actual WebP binary with immutable cache headers
    const servedLogo = await request(app.getHttpServer())
      .get(logoUpload.body.url)
      .buffer(true)
      .expect(200);
    expect(servedLogo.headers['content-type']).toContain('image/webp');
    expect(servedLogo.headers['cache-control']).toContain('immutable');
    expect(servedLogo.body.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(servedLogo.body.subarray(8, 12).toString('ascii')).toBe('WEBP');

    // Upload JPEG project photo with seo_label -> resized <= 1200x800, SEO filename includes project keywords
    const projUpload = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/upload`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .field('asset_kind', 'project')
      .field('seo_label', 'Koramangala Cold Chain Hub')
      .attach('file', jpegProjectBuffer, { filename: 'DSC001.JPG', contentType: 'image/jpeg' })
      .expect(201);

    expect(projUpload.body.format).toBe('webp');
    expect(projUpload.body.width).toBeLessThanOrEqual(1200);
    expect(projUpload.body.filename).toContain('koramangala-cold-chain-hub');
    expect(projUpload.body.filename.endsWith('.webp')).toBe(true);
    expect(projUpload.body.seo_alt).toContain('Koramangala Cold Chain Hub');

    // Publish brand mixing BOTH uploaded SEO WebP files AND an external public HTTPS cover URL!
    const mixedPublish = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/brand/publish`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        logo_url: logoUpload.body.url,
        logo_alt: '', // left blank intentionally to verify automatic SEO alt generation
        cover_image_url: 'https://cdn.kaamsetu.example/kaveri-external-cover.webp',
        cover_image_alt: '', // left blank intentionally to verify automatic SEO alt generation
        overview: 'Kaveri Precision with uploaded WebP media and external HTTPS cover URL.',
        projects: [
          {
            title: 'Koramangala Cold Chain Hub',
            description: 'Automated temperature-controlled warehouse.',
            image_url: projUpload.body.url,
            image_alt: '',
          },
        ],
      })
      .expect(201);

    expect(mixedPublish.body.published.logo_url).toBe(logoUpload.body.url);
    expect(mixedPublish.body.published.logo_alt).toContain('Kaveri');
    expect(mixedPublish.body.published.cover_image_url).toBe('https://cdn.kaamsetu.example/kaveri-external-cover.webp');
    expect(mixedPublish.body.published.cover_image_alt).toContain('Kaveri');
    expect(mixedPublish.body.published.projects[0].image_url).toBe(projUpload.body.url);
    expect(mixedPublish.body.published.projects[0].image_alt).toContain('Koramangala Cold Chain Hub');

    // Verify public /jobs/:slug and /companies/:slug expose both uploaded WebP & HTTPS URL cleanly
    const pubJob = await request(app.getHttpServer())
      .get(`/api/v1/jobs/${brandedJobSlug}`)
      .expect(200);
    expect(pubJob.body.job.hiring_org_logo_url).toBe(logoUpload.body.url);
    expect(pubJob.body.company_brand.logo_url).toBe(logoUpload.body.url);
    expect(pubJob.body.company_brand.cover_image_url).toBe('https://cdn.kaamsetu.example/kaveri-external-cover.webp');
  });
});
