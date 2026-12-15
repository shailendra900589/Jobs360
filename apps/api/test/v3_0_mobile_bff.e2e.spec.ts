import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../dist/app.module';
import { DEMO_IDS } from '../dist/database/seed';

describe('KaamSetu V3.0 — Mobile BFF, Cursor Pagination & ETag E2E Suite', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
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

  it('1. Bootstrap is compact, grants recruiter mode strictly by server roles, and blocks non-members on recruiter/overview', async () => {
    const candAuth = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');
    const candBoot = await request(app.getHttpServer())
      .get('/api/v1/mobile/bootstrap')
      .set('Authorization', `Bearer ${candAuth.access_token}`)
      .expect(200);

    expect(candBoot.body.allowed_modes).toEqual(['CANDIDATE']);
    expect(candBoot.body.selected_org_id).toBeNull();
    expect(candBoot.body.organizations).toEqual([]);
    expect(candBoot.body.profile_summary.user_id).toBeTruthy();
    expect(candBoot.body.counts).toHaveProperty('unread_notifications');
    expect(candBoot.body.feature_flags.live_ats_vendors_pending).toContain('DARWINBOX_LIVE');

    // Candidate cannot read recruiter overview for MetroKart -> 403
    await request(app.getHttpServer())
      .get(`/api/v1/mobile/recruiter/overview?org_id=${DEMO_IDS.orgMetroKart}`)
      .set('Authorization', `Bearer ${candAuth.access_token}`)
      .expect(403);

    // Employer gets both CANDIDATE and RECRUITER modes and scoped overview
    const empAuth = await loginViaOtp('EMAIL', 'employer@demo.kaamsetu.in');
    const empBoot = await request(app.getHttpServer())
      .get('/api/v1/mobile/bootstrap')
      .set('Authorization', `Bearer ${empAuth.access_token}`)
      .expect(200);

    expect(empBoot.body.allowed_modes).toEqual(['CANDIDATE', 'RECRUITER']);
    expect(empBoot.body.selected_org_id).toBe(DEMO_IDS.orgMetroKart);

    const overview = await request(app.getHttpServer())
      .get(`/api/v1/mobile/recruiter/overview?org_id=${DEMO_IDS.orgMetroKart}`)
      .set('Authorization', `Bearer ${empAuth.access_token}`)
      .expect(200);

    expect(overview.body.organization.id).toBe(DEMO_IDS.orgMetroKart);
    expect(overview.body.metrics).toHaveProperty('approved_target');
    expect(overview.body.metrics).toHaveProperty('pending_joining');
    expect(overview.body.metrics).toHaveProperty('verified_joins');
    expect(overview.body.web_handoffs.live_ats_vendors.mode).toBe('BLOCKED');
    expect(overview.body.web_handoffs.billing_setup.mode).toBe('WEB_HANDOFF');
    expect(overview.body.web_handoffs.platform_moderation.allowed).toBe(false);

    // Employer 1 blocked from Employer 2 overview (tenant isolation)
    await request(app.getHttpServer())
      .get(`/api/v1/mobile/recruiter/overview?org_id=${DEMO_IDS.orgBharatFin}`)
      .set('Authorization', `Bearer ${empAuth.access_token}`)
      .expect(403);
  });

  it('2. Candidate home & mobile job detail (by UUID & slug) never leak private employer notes; cursor pagination & ETag 304 work', async () => {
    const candAuth = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');

    // Candidate home
    const home = await request(app.getHttpServer())
      .get('/api/v1/mobile/candidate/home')
      .set('Authorization', `Bearer ${candAuth.access_token}`)
      .expect(200);
    expect(Array.isArray(home.body.recommended_jobs)).toBe(true);
    expect(Array.isArray(home.body.saved_job_ids)).toBe(true);
    expect(home.body.action_cards).toHaveProperty('pending_offers');

    // Job detail by UUID (deep link)
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/mobile/jobs/${DEMO_IDS.jobTelecaller}/detail`)
      .set('Authorization', `Bearer ${candAuth.access_token}`)
      .expect(200);
    expect(detail.body.job.id).toBe(DEMO_IDS.jobTelecaller);
    expect(detail.body).toHaveProperty('is_saved');
    expect(detail.body).toHaveProperty('candidate_resumes');
    expect(JSON.stringify(detail.body)).not.toContain('ORG_INTERNAL');
    expect(JSON.stringify(detail.body)).not.toContain('recruiter_notes');

    // Cursor pagination + compact DTOs on /jobs
    const page1 = await request(app.getHttpServer())
      .get('/api/v1/jobs?limit=2&compact=true')
      .expect(200);
    expect(page1.body.items.length).toBeLessThanOrEqual(2);
    expect(page1.body).toHaveProperty('next_cursor');
    expect(page1.body).toHaveProperty('has_more');
    if (page1.body.has_more && page1.body.next_cursor) {
      const page2 = await request(app.getHttpServer())
        .get(`/api/v1/jobs?limit=2&compact=true&cursor=${encodeURIComponent(page1.body.next_cursor)}`)
        .expect(200);
      expect(page2.body.items.length).toBeGreaterThan(0);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
    }

    // ETag conditional caching on taxonomy/roles and taxonomy/cities
    const rolesRes = await request(app.getHttpServer()).get('/api/v1/taxonomy/roles').expect(200);
    const etag = rolesRes.headers['etag'];
    expect(etag).toBeTruthy();
    await request(app.getHttpServer())
      .get('/api/v1/taxonomy/roles')
      .set('If-None-Match', etag)
      .expect(304);

    const citiesRes = await request(app.getHttpServer()).get('/api/v1/taxonomy/cities').expect(200);
    const citiesEtag = citiesRes.headers['etag'];
    expect(citiesEtag).toBeTruthy();
    await request(app.getHttpServer())
      .get('/api/v1/taxonomy/cities')
      .set('If-None-Match', citiesEtag)
      .expect(304);
  });

  it('4. Universal profile editing for all roles + Professional Resume generation & preview', async () => {
    const employerAuth = await loginViaOtp('EMAIL', 'hr@bharatretail.demo.in');
    const candidateAuth = await loginViaOtp('EMAIL', 'ravi@demo.kaamsetu.in');
    const employerToken = employerAuth.access_token;
    const candidateToken = candidateAuth.access_token;

    const taxonomyRes = await request(app.getHttpServer()).get('/api/v1/taxonomy/roles').expect(200);
    const citiesRes = await request(app.getHttpServer()).get('/api/v1/taxonomy/cities').expect(200);
    const firstCity = citiesRes.body.cities[0];
    const firstSkill = taxonomyRes.body.skills[0];
    const firstRole = taxonomyRes.body.roles[0];
    const firstLang = taxonomyRes.body.languages[0];

    // Employer/Recruiter updates their own personal profile via PATCH /me
    const empPatch = await request(app.getHttpServer())
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${employerToken}`)
      .send({
        display_name: 'Neha HR Lead',
        headline: 'Head of Talent Acquisition',
        summary: 'Scaling regional branch hiring across India.',
        current_city_id: firstCity.id,
        locale: 'en',
      })
      .expect(200);
    expect(empPatch.body.candidate_profile.display_name).toBe('Neha HR Lead');
    expect(empPatch.body.candidate_profile.headline).toBe('Head of Talent Acquisition');

    // Candidate updates full structured details
    await request(app.getHttpServer())
      .patch('/api/v1/me/candidate-profile')
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({
        display_name: 'Aarav Verma',
        headline: 'Customer Support & CRM Specialist',
        summary: '3+ years resolving customer queries in Hindi & English with 96% CSAT.',
        years_equivalent_months: 36,
        current_city_id: firstCity.id,
        skill_ids: [firstSkill.id],
        desired_role_ids: [firstRole.id],
        languages: [{ code: firstLang.code, proficiency: 'FLUENT' }],
        experience: [
          {
            employer_text: 'BharatCare BPO Pvt Ltd',
            role_text: 'Senior Support Executive',
            start_date: '2023-04-01',
            end_date: '2026-03-31',
            summary: 'Handled 70+ daily calls and mentored 6 new hires.',
          },
        ],
        education: [
          {
            level: 'Graduate',
            institution: 'Delhi University',
            qualification: 'B.Com',
            completion_year: 2022,
          },
        ],
      })
      .expect(200);

    // Generate Professional Resume from candidate details
    const genRes = await request(app.getHttpServer())
      .post('/api/v1/me/resumes/generate-professional')
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({
        label: 'Aarav Verma Professional CV 2026',
        template: 'MODERN_EMERALD',
      })
      .expect(201);

    expect(genRes.body.resume.source_type).toBe('BUILDER');
    expect(genRes.body.structured_resume.template).toBe('MODERN_EMERALD');
    expect(genRes.body.structured_resume.candidate.display_name).toBe('Aarav Verma');
    expect(genRes.body.structured_resume.experience).toHaveLength(1);
    expect(genRes.body.structured_resume.education).toHaveLength(1);
    expect(genRes.body.ats_text).toContain('AARAV VERMA');
    expect(genRes.body.ats_text).toContain('BharatCare BPO Pvt Ltd');

    // Preview saved resume
    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/me/resumes/${genRes.body.resume.id}/preview`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(200);
    expect(previewRes.body.structured_resume.candidate.headline).toBe('Customer Support & CRM Specialist');
    expect(previewRes.body.ats_text).toContain('Delhi University');
  });
});
