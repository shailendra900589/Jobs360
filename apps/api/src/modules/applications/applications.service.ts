import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { IdempotencyService } from '../../common/idempotency.service';
import { OrgAccessService } from '../../common/org-access.service';
import { AuthUser } from '../../common/auth.guard';
import { hmacSha256 } from '../../common/crypto.util';

const PUBLIC_STATUS_MAP: Record<string, string> = {
  SUBMITTED: 'Application Received',
  IN_REVIEW: 'Under Employer Review',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview Stage',
  OFFERED: 'Offer Sent',
  ACCEPTED: 'Offer Accepted',
  HIRED: 'Hired / Start Confirmed',
  REJECTED: 'Not Selected',
  WITHDRAWN: 'Withdrawn by Candidate',
  DECLINED_OFFER: 'Offer Declined',
};

const OPEN_PRE_HIRE_STATES = ['SUBMITTED', 'IN_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFERED', 'ACCEPTED'];

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  private async enqueueOrgWebhooks(client: any, orgId: string, eventType: string, payload: Record<string, any>) {
    const hooks = await client.query(
      `SELECT id, signing_secret FROM org_webhooks WHERE org_id = $1 AND enabled = TRUE AND $2 = ANY(event_types)`,
      [orgId, eventType],
    );
    for (const h of hooks.rows) {
      const sig = hmacSha256(h.signing_secret, JSON.stringify(payload));
      await client.query(
        `INSERT INTO org_webhook_deliveries (webhook_id, org_id, event_type, payload_json, signature, status, attempts)
         VALUES ($1, $2, $3, $4::jsonb, $5, 'DELIVERED', 1)`,
        [h.id, orgId, eventType, JSON.stringify(payload), sig],
      );
    }
  }

  async applyToJob(
    user: AuthUser,
    jobId: string,
    body: {
      job_version_id?: string;
      site_id?: string | null;
      resume_id?: string | null;
      answers?: Array<{ question_id: string; answer: any }>;
    },
    idempotencyKey?: string,
  ) {
    return this.db.transaction(async (client) => {
      // 1. Check idempotency record first
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `apply:${jobId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) {
        return idem.response;
      }

      // 2. Ensure candidate profile exists
      await client.query(
        `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, 'Candidate') ON CONFLICT DO NOTHING`,
        [user.id],
      );

      // 3. Re-check live job visibility, status, and expiry inside transaction
      const jobRes = await client.query(
        `SELECT j.*, jv.id AS live_ver_id, jv.title, jv.title_hi, jv.apply_mode, jv.screening_required, jv.version_no
         FROM jobs j
         LEFT JOIN job_versions jv ON jv.id = j.live_version_id
         WHERE j.id = $1
         FOR SHARE OF j`,
        [jobId],
      );
      const job = jobRes.rows[0];
      if (!job) {
        throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job not found.' });
      }

      const isExpired = job.expires_at && new Date(job.expires_at).getTime() <= Date.now();
      if (job.status !== 'PUBLISHED' || isExpired || !job.live_version_id) {
        throw new ConflictException({
          code: 'JOB_NOT_OPEN',
          message: 'This job is closed, suspended, filled, or expired and is no longer accepting applications.',
        });
      }

      // 4. Stale job version check (Section 08: 409 JOB_VERSION_CHANGED)
      if (body.job_version_id && body.job_version_id !== job.live_version_id) {
        throw new ConflictException({
          code: 'JOB_VERSION_CHANGED',
          message: 'The job terms have been updated since you opened this listing. Please review the latest terms before applying.',
          latest_job_version_id: job.live_version_id,
          latest_version_no: job.version_no,
        });
      }

      // 5. Duplicate application check across clients
      const dup = await client.query(
        `SELECT id, status, applied_job_version_id, submitted_at FROM applications WHERE job_id = $1 AND candidate_id = $2`,
        [jobId, user.id],
      );
      if (dup.rows[0]) {
        throw new ConflictException({
          code: 'DUPLICATE_APPLICATION',
          message: 'You have already applied to this job listing.',
          existing_application_id: dup.rows[0].id,
        });
      }

      // 6. Check resume requirement based on D7 two apply paths
      if (job.apply_mode === 'RESUME_REQUIRED' && !body.resume_id) {
        throw new UnprocessableEntityException({
          code: 'RESUME_REQUIRED',
          message: 'This professional role requires attaching a resume.',
        });
      }

      if (body.resume_id) {
        const resCheck = await client.query(
          `SELECT id FROM resumes WHERE id = $1 AND candidate_id = $2 AND archived_at IS NULL`,
          [body.resume_id, user.id],
        );
        if (!resCheck.rows[0]) {
          throw new BadRequestException({ code: 'INVALID_RESUME', message: 'Resume does not belong to you.' });
        }
      }

      // 7. Validate site_id if provided (or default to first site of live version)
      let resolvedSiteId: string | null = body.site_id ?? null;
      if (resolvedSiteId) {
        const siteCheck = await client.query(
          `SELECT id FROM job_sites WHERE id = $1 AND job_version_id = $2`,
          [resolvedSiteId, job.live_version_id],
        );
        if (!siteCheck.rows[0]) {
          throw new BadRequestException({ code: 'INVALID_SITE', message: 'Selected worksite is not valid for this job version.' });
        }
      } else {
        const firstSite = await client.query(
          `SELECT id FROM job_sites WHERE job_version_id = $1 LIMIT 1`,
          [job.live_version_id],
        );
        resolvedSiteId = firstSite.rows[0]?.id ?? null;
      }

      // 8. Validate required screening questions
      const questions = (
        await client.query(`SELECT id, required FROM screening_questions WHERE job_version_id = $1`, [job.live_version_id])
      ).rows;
      const answerMap = new Map<string, any>();
      for (const ans of body.answers || []) {
        answerMap.set(ans.question_id, ans.answer);
      }
      for (const q of questions) {
        if (q.required && (!answerMap.has(q.id) || answerMap.get(q.id) === '' || answerMap.get(q.id) == null)) {
          throw new UnprocessableEntityException({
            code: 'SCREENING_ANSWER_REQUIRED',
            message: 'Please answer all required screening questions.',
          });
        }
      }

      // 9. Snapshot candidate profile (excluding precise home coordinates)
      const profileSnap = (
        await client.query(
          `SELECT cp.display_name, cp.headline, cp.summary, cp.years_equivalent_months, c.name AS city_name,
                  (SELECT COALESCE(json_agg(s.label_en), '[]'::json)
                   FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id WHERE cs.candidate_id = cp.user_id) AS skills
           FROM candidate_profiles cp
           LEFT JOIN cities c ON c.id = cp.current_city_id
           WHERE cp.user_id = $1`,
          [user.id],
        )
      ).rows[0];

      // 10. Determine application source & create application + answers + timeline event + notification + outbox atomically
      let appSource: 'DIRECT_SEARCH' | 'SOURCING_INVITE' | 'AGENCY' | 'CAMPAIGN' | 'REFERRAL' = 'DIRECT_SEARCH';
      if (job.agency_grant_id) {
        appSource = 'AGENCY';
      } else {
        const inviteCheck = await client.query(
          `SELECT id FROM sourcing_invites WHERE candidate_id = $1 AND job_id = $2 AND status = 'ACCEPTED' LIMIT 1`,
          [user.id, jobId],
        );
        if (inviteCheck.rows[0]) {
          appSource = 'SOURCING_INVITE';
        } else if (job.campaign_id) {
          appSource = 'CAMPAIGN';
        }
      }

      const app = (
        await client.query(
          `INSERT INTO applications (job_id, applied_job_version_id, site_id, candidate_id, resume_id, profile_snapshot_json, status, source)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'SUBMITTED', $7)
           RETURNING id, job_id, applied_job_version_id, site_id, status, source, submitted_at, version`,
          [
            jobId,
            job.live_version_id,
            resolvedSiteId,
            user.id,
            body.resume_id ?? null,
            JSON.stringify(profileSnap || {}),
            appSource,
          ],
        )
      ).rows[0];

      for (const [qId, ansVal] of answerMap.entries()) {
        if (questions.some((q: any) => q.id === qId)) {
          await client.query(
            `INSERT INTO application_answers (application_id, applied_job_version_id, question_id, answer_json)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [app.id, job.live_version_id, qId, JSON.stringify({ value: ansVal })],
          );
        }
      }

      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, NULL, 'SUBMITTED', $3, 'CANDIDATE_APPLIED')`,
        [app.id, user.id, PUBLIC_STATUS_MAP.SUBMITTED],
      );

      // Deduplicated candidate confirmation notification
      await this.audit.createNotification(
        {
          userId: user.id,
          eventType: 'APPLICATION_SUBMITTED',
          title: `Application submitted: ${job.title}`,
          titleHi: `आवेदन जमा हुआ: ${job.title_hi || job.title}`,
          body: 'Your application was received and your job terms version has been saved.',
          bodyHi: 'आपका आवेदन प्राप्त हो गया है और जॉब की शर्तें सुरक्षित कर ली गई हैं।',
          dedupeKey: `app-submitted:${app.id}`,
          payload: { application_id: app.id, job_id: jobId },
        },
        client,
      );

      // Notify job creator (recruiter)
      await this.audit.createNotification(
        {
          userId: job.creator_id,
          eventType: 'NEW_APPLICANT',
          title: `New applicant for ${job.title}`,
          titleHi: `${job.title_hi || job.title} के लिए नया आवेदक`,
          body: `${profileSnap?.display_name || 'A candidate'} applied for your job posting.`,
          bodyHi: `${profileSnap?.display_name || 'एक उम्मीदवार'} ने आपकी जॉब के लिए आवेदन किया है।`,
          dedupeKey: `new-applicant:${app.id}`,
          payload: { application_id: app.id, job_id: jobId },
        },
        client,
      );

      await this.audit.emitOutbox(
        {
          aggregateType: 'APPLICATION',
          aggregateId: app.id,
          type: 'application.created',
          payload: { application_id: app.id, job_id: jobId, candidate_id: user.id, org_id: job.org_id },
        },
        client,
      );

      await this.enqueueOrgWebhooks(client, job.org_id, 'application.created', {
        application_id: app.id,
        job_id: jobId,
        status: 'SUBMITTED',
        submitted_at: app.submitted_at,
      });

      const response = {
        id: app.id,
        status: app.status,
        job_id: app.job_id,
        job_version_id: app.applied_job_version_id,
        site_id: app.site_id,
        submitted_at: app.submitted_at,
      };

      await this.idempotency.save(
        client,
        user.id,
        `apply:${jobId}`,
        idempotencyKey,
        idem.requestHash,
        app.id,
        response,
        201,
      );

      return response;
    });
  }

  async listCandidateApplications(user: AuthUser) {
    const items = await this.db.many(
      `SELECT a.id, a.job_id, a.applied_job_version_id, a.status, a.submitted_at, a.updated_at,
              j.public_slug, j.status AS job_status, j.live_version_id,
              av.version_no AS applied_version_no, av.title, av.title_hi,
              av.fixed_pay_min_minor AS applied_pay_min, av.fixed_pay_max_minor AS applied_pay_max,
              av.pay_period, av.shift_details AS applied_shift,
              lv.version_no AS live_version_no, lv.fixed_pay_min_minor AS live_pay_min,
              lv.fixed_pay_max_minor AS live_pay_max, lv.shift_details AS live_shift,
              lv.material_change_summary,
              (j.live_version_id IS NOT NULL AND j.live_version_id <> a.applied_job_version_id) AS has_terms_update,
              EXISTS (SELECT 1 FROM terms_acknowledgements ta WHERE ta.application_id = a.id AND ta.job_version_id = j.live_version_id) AS terms_acknowledged,
              ho.display_name AS hiring_org_name, ho.slug AS hiring_org_slug,
              (
                SELECT json_agg(json_build_object(
                  'id', ib.id, 'slot_id', ib.slot_id, 'status', ib.status,
                  'start_at', s.start_at, 'end_at', s.end_at, 'mode', s.mode,
                  'venue_summary', s.venue_summary, 'landmark', s.landmark,
                  'private_instructions', s.private_instructions, 'checkin_at', ib.checkin_at
                ) ORDER BY ib.created_at DESC)
                FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id
                WHERE ib.application_id = a.id
              ) AS interviews,
              (
                SELECT json_agg(json_build_object(
                  'id', o.id, 'version_no', o.version_no, 'status', o.status,
                  'compensation_json', o.compensation_json, 'effective_start_date', o.effective_start_date,
                  'expires_at', o.expires_at
                ) ORDER BY o.version_no DESC)
                FROM offers o WHERE o.application_id = a.id
              ) AS offers
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions av ON av.id = a.applied_job_version_id
       LEFT JOIN job_versions lv ON lv.id = j.live_version_id
       JOIN organizations ho ON ho.id = j.hiring_org_id
       WHERE a.candidate_id = $1
       ORDER BY a.submitted_at DESC`,
      [user.id],
    );
    return {
      items: items.map((item) => ({
        ...item,
        public_status: PUBLIC_STATUS_MAP[item.status] || item.status,
      })),
    };
  }

  async getCandidateApplicationDetail(user: AuthUser, applicationId: string) {
    const app = await this.db.oneOrNull<any>(
      `SELECT a.*, j.public_slug, j.live_version_id, j.status AS job_status,
              ho.display_name AS hiring_org_name, ho.slug AS hiring_org_slug
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN organizations ho ON ho.id = j.hiring_org_id
       WHERE a.id = $1 AND a.candidate_id = $2`,
      [applicationId, user.id],
    );
    if (!app) {
      throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });
    }

    const [appliedVersion, liveVersion, timeline, acknowledgements, interviews, offers] = await Promise.all([
      this.db.oneOrNull(`SELECT * FROM job_versions WHERE id = $1`, [app.applied_job_version_id]),
      app.live_version_id
        ? this.db.oneOrNull(`SELECT * FROM job_versions WHERE id = $1`, [app.live_version_id])
        : Promise.resolve(null),
      this.db.many(
        `SELECT id, from_state, to_state, public_status, reason_code, occurred_at
         FROM application_events WHERE application_id = $1 ORDER BY occurred_at ASC`,
        [applicationId],
      ),
      this.db.many(`SELECT * FROM terms_acknowledgements WHERE application_id = $1 ORDER BY decided_at DESC`, [applicationId]),
      this.db.many(
        `SELECT ib.*, s.start_at, s.end_at, s.timezone, s.mode, s.venue_summary, s.landmark, s.accessibility_notes, s.private_instructions
         FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id
         WHERE ib.application_id = $1 ORDER BY ib.created_at DESC`,
        [applicationId],
      ),
      this.db.many(`SELECT * FROM offers WHERE application_id = $1 ORDER BY version_no DESC`, [applicationId]),
    ]);

    return {
      application: {
        ...app,
        public_status: PUBLIC_STATUS_MAP[app.status] || app.status,
      },
      applied_version: appliedVersion,
      live_version: liveVersion,
      terms_diff_pending:
        liveVersion &&
        liveVersion.id !== appliedVersion.id &&
        !acknowledgements.some((ack) => ack.job_version_id === liveVersion.id),
      timeline,
      acknowledgements,
      interviews,
      offers,
    };
  }

  async withdrawApplication(user: AuthUser, applicationId: string, reasonCode = 'CANDIDATE_WITHDREW') {
    return this.db.transaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM applications WHERE id = $1 AND candidate_id = $2 FOR UPDATE`,
        [applicationId, user.id],
      );
      const app = res.rows[0];
      if (!app) {
        throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });
      }
      if (!OPEN_PRE_HIRE_STATES.includes(app.status)) {
        throw new ConflictException({
          code: 'CANNOT_WITHDRAW',
          message: `Cannot withdraw application in ${app.status} state.`,
        });
      }

      const updated = (
        await client.query(
          `UPDATE applications SET status = 'WITHDRAWN', version = version + 1, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [applicationId],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, $3, 'WITHDRAWN', $4, $5)`,
        [applicationId, user.id, app.status, PUBLIC_STATUS_MAP.WITHDRAWN, reasonCode],
      );

      return updated;
    });
  }

  async respondToTermsChange(
    user: AuthUser,
    applicationId: string,
    body: { job_version_id: string; decision: 'ACKNOWLEDGED_CONTINUE' | 'WITHDRAWN_ON_CHANGE' },
  ) {
    if (!['ACKNOWLEDGED_CONTINUE', 'WITHDRAWN_ON_CHANGE'].includes(body.decision)) {
      throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Invalid terms acknowledgement decision.' });
    }
    return this.db.transaction(async (client) => {
      const app = (
        await client.query(`SELECT * FROM applications WHERE id = $1 AND candidate_id = $2 FOR UPDATE`, [
          applicationId,
          user.id,
        ])
      ).rows[0];
      if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });

      const ack = (
        await client.query(
          `INSERT INTO terms_acknowledgements (application_id, job_id, job_version_id, decision)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (application_id, job_version_id) DO UPDATE SET decision = $4, decided_at = NOW()
           RETURNING *`,
          [applicationId, app.job_id, body.job_version_id, body.decision],
        )
      ).rows[0];

      if (body.decision === 'WITHDRAWN_ON_CHANGE' && OPEN_PRE_HIRE_STATES.includes(app.status)) {
        await client.query(
          `UPDATE applications SET status = 'WITHDRAWN', version = version + 1, updated_at = NOW() WHERE id = $1`,
          [applicationId],
        );
        await client.query(
          `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
           VALUES ($1, $2, $3, 'WITHDRAWN', $4, 'WITHDRAWN_ON_TERMS_CHANGE')`,
          [applicationId, user.id, app.status, PUBLIC_STATUS_MAP.WITHDRAWN],
        );
      }

      return { acknowledgement: ack };
    });
  }

  // Recruiter views (STRICT TENANT ISOLATION)
  async listJobApplications(user: AuthUser, orgId: string, jobId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);

    const items = await this.db.many(
      `SELECT a.id, a.job_id, a.applied_job_version_id, a.candidate_id, a.resume_id, a.profile_snapshot_json,
              a.status, a.source, a.hired_at, a.hire_verification_provenance, a.submitted_at, a.version, a.updated_at,
              jv.title AS job_title, jv.version_no AS applied_version_no,
              cp.display_name AS candidate_name, cp.headline AS candidate_headline,
              (SELECT json_agg(json_build_object('id', rn.id, 'body', rn.body, 'created_at', rn.created_at) ORDER BY rn.created_at DESC)
               FROM recruiter_notes rn WHERE rn.application_id = a.id) AS notes,
              (SELECT json_agg(json_build_object('id', ib.id, 'slot_id', ib.slot_id, 'status', ib.status, 'start_at', s.start_at, 'mode', s.mode, 'checkin_at', ib.checkin_at) ORDER BY ib.created_at DESC)
               FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id WHERE ib.application_id = a.id) AS interviews,
              (SELECT json_agg(json_build_object('id', o.id, 'version_no', o.version_no, 'status', o.status, 'compensation_json', o.compensation_json) ORDER BY o.version_no DESC)
               FROM offers o WHERE o.application_id = a.id) AS offers
       FROM applications a
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
       WHERE a.job_id = $1
       ORDER BY a.submitted_at DESC`,
      [jobId],
    );
    return { items };
  }

  async listOrgApplications(user: AuthUser, orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER', 'AGENCY_RECRUITER']);
    const items = await this.db.many(
      `SELECT a.id, a.job_id, a.applied_job_version_id, a.candidate_id, a.resume_id, a.profile_snapshot_json,
              a.status, a.source, a.hired_at, a.hire_verification_provenance, a.submitted_at, a.version, a.updated_at,
              jv.title AS job_title, jv.version_no AS applied_version_no,
              cp.display_name AS candidate_name, cp.headline AS candidate_headline,
              (SELECT json_agg(json_build_object('id', rn.id, 'body', rn.body, 'created_at', rn.created_at) ORDER BY rn.created_at DESC)
               FROM recruiter_notes rn WHERE rn.application_id = a.id) AS notes,
              (SELECT json_agg(json_build_object('id', ib.id, 'slot_id', ib.slot_id, 'status', ib.status, 'start_at', s.start_at, 'mode', s.mode, 'checkin_at', ib.checkin_at) ORDER BY ib.created_at DESC)
               FROM interview_bookings ib JOIN interview_slots s ON s.id = ib.slot_id WHERE ib.application_id = a.id) AS interviews
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
       WHERE j.org_id = $1
       ORDER BY a.submitted_at DESC`,
      [orgId],
    );
    return { items };
  }

  async transitionApplication(
    user: AuthUser,
    orgId: string,
    applicationId: string,
    body: { to_state: string; reason_code?: string; expected_version?: number },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyApplicationBelongsToOrg(applicationId, orgId);

    const validTargets = ['IN_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFERED', 'ACCEPTED', 'HIRED', 'REJECTED'];
    if (!validTargets.includes(body.to_state)) {
      throw new BadRequestException({ code: 'INVALID_APP_STATE', message: 'Invalid target application state.' });
    }

    return this.db.transaction(async (client) => {
      const appRes = await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [applicationId]);
      const app = appRes.rows[0];

      if (body.expected_version != null && Number(body.expected_version) !== app.version) {
        throw new ConflictException({ code: 'STALE_APPLICATION_VERSION', message: 'Application was modified concurrently.' });
      }
      if (['WITHDRAWN', 'HIRED', 'REJECTED'].includes(app.status)) {
        throw new ConflictException({
          code: 'TERMINAL_APPLICATION_STATE',
          message: `Cannot transition application out of ${app.status}.`,
        });
      }

      const updated = (
        await client.query(
          `UPDATE applications
           SET status = $2,
               hired_at = CASE WHEN $2 = 'HIRED' THEN COALESCE(hired_at, NOW()) ELSE hired_at END,
               hire_verification_provenance = CASE WHEN $2 = 'HIRED' THEN COALESCE(hire_verification_provenance, 'LEGACY_MANUAL') ELSE hire_verification_provenance END,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [applicationId, body.to_state],
        )
      ).rows[0];

      const publicStatus = PUBLIC_STATUS_MAP[body.to_state] || body.to_state;
      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [applicationId, user.id, app.status, body.to_state, publicStatus, body.reason_code || 'RECRUITER_DECISION'],
      );

      const jobVer = (await client.query(`SELECT title, title_hi FROM job_versions WHERE id = $1`, [app.applied_job_version_id])).rows[0];

      await this.audit.createNotification(
        {
          userId: app.candidate_id,
          eventType: 'APPLICATION_STATUS_UPDATED',
          title: `Update on ${jobVer?.title || 'your application'}: ${publicStatus}`,
          titleHi: `${jobVer?.title_hi || jobVer?.title || 'आपके आवेदन'} पर अपडेट: ${publicStatus}`,
          body: `Your application status moved to "${publicStatus}".`,
          bodyHi: `आपके आवेदन की स्थिति अब "${publicStatus}" है।`,
          dedupeKey: `app-status:${applicationId}:${updated.version}`,
          payload: { application_id: applicationId, to_state: body.to_state, public_status: publicStatus },
        },
        client,
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId,
          resourceType: 'APPLICATION',
          resourceId: applicationId,
          action: `APPLICATION_TO_${body.to_state}`,
          reason: body.reason_code || 'Human recruiter decision',
        },
        client,
      );

      await this.enqueueOrgWebhooks(client, orgId, 'application.transitioned', {
        application_id: applicationId,
        from_state: app.status,
        to_state: body.to_state,
      });

      return { ...updated, public_status: publicStatus };
    });
  }

  // Phase 3: Deduped bulk transition
  async bulkTransitionApplications(
    user: AuthUser,
    orgId: string,
    body: { application_ids: string[]; to_state: string; reason_code?: string },
  ) {
    const uniqueIds = Array.from(new Set(body.application_ids || []));
    if (uniqueIds.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_BULK_SELECTION', message: 'Provide at least one application_id.' });
    }
    const results: Array<{ id: string; ok: boolean; status?: string; error?: string }> = [];
    for (const appId of uniqueIds) {
      try {
        const updated = await this.transitionApplication(user, orgId, appId, {
          to_state: body.to_state,
          reason_code: body.reason_code || 'BULK_ACTION',
        });
        results.push({ id: appId, ok: true, status: updated.status });
      } catch (err: any) {
        results.push({ id: appId, ok: false, error: err?.response?.code || err?.message || 'FAILED' });
      }
    }
    return { processed: uniqueIds.length, results };
  }

  async addRecruiterNote(
    user: AuthUser,
    orgId: string,
    applicationId: string,
    body: { body: string; visibility?: 'ORG_INTERNAL' | 'HIRING_TEAM' },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyApplicationBelongsToOrg(applicationId, orgId);
    if (!body.body?.trim()) {
      throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'Note body is required.' });
    }
    return this.db.oneOrNull(
      `INSERT INTO recruiter_notes (application_id, author_membership_id, body, visibility)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [applicationId, ctx.membershipId, body.body.trim(), body.visibility || 'ORG_INTERNAL'],
    );
  }
}
