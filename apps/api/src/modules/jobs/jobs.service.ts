import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { OrgAccessService } from '../../common/org-access.service';
import { AuthUser } from '../../common/auth.guard';
import { slugify } from '../../common/crypto.util';

const ADVANCE_FEE_REGEX = /(?<!\b(?:no|zero|without|free\s+of)\s+)(registration\s*fee|security\s*deposit|joining\s*fee|pay\s*to\s*apply|advance\s*money)(?!\s*(?:not\s+required|waived|free))/i;

function sanitizeBrandIntro(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 1000);
}

function sanitizeBrandProjectIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 64);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 10) break;
  }
  return out;
}

const ALLOWED_JOB_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['IN_REVIEW', 'PUBLISHED', 'CLOSED'],
  IN_REVIEW: ['PUBLISHED', 'CHANGES_REQUESTED', 'REJECTED'],
  CHANGES_REQUESTED: ['DRAFT', 'IN_REVIEW'],
  PUBLISHED: ['PAUSED', 'FILLED', 'CLOSED', 'EXPIRED', 'SUSPENDED'],
  PAUSED: ['PUBLISHED', 'IN_REVIEW', 'CLOSED'],
  SUSPENDED: ['IN_REVIEW', 'CLOSED'],
};

@Injectable()
export class JobsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
  ) {}

  async listOrgJobs(user: AuthUser, orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, []);
    const items = await this.db.many(
      `SELECT j.*,
              jv.id AS current_version_id, jv.version_no, jv.title, jv.title_hi,
              jv.description, jv.description_hi,
              jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period, jv.pay_basis,
              jv.shift_details, jv.shift_type, jv.weekly_offs, jv.work_mode, jv.employment_type,
              jv.openings, jv.apply_mode, jv.role_id,
              jv.use_company_branding, jv.brand_intro, jv.brand_intro_hi, jv.selected_brand_project_ids,
              ho.display_name AS hiring_org_name,
              (SELECT COUNT(*)::int FROM applications a WHERE a.job_id = j.id) AS applications_count,
              (SELECT COUNT(*)::int FROM applications a WHERE a.job_id = j.id AND a.status IN ('SUBMITTED', 'IN_REVIEW')) AS pending_review_count
       FROM jobs j
       JOIN LATERAL (
         SELECT * FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1
       ) jv ON TRUE
       JOIN organizations ho ON ho.id = j.hiring_org_id
       WHERE j.org_id = $1
       ORDER BY j.created_at DESC`,
      [orgId],
    );
    return { items };
  }

  async createJob(user: AuthUser, orgId: string, body: any) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, [
      'ORG_OWNER',
      'RECRUITER',
      'HIRING_MANAGER',
      'AGENCY_RECRUITER',
    ]);

    if (!body.role_id || !body.title?.trim() || !body.description?.trim()) {
      throw new BadRequestException({
        code: 'JOB_FIELDS_REQUIRED',
        message: 'role_id, title, and description are required.',
      });
    }

    if (
      body.fixed_pay_min_minor != null &&
      body.fixed_pay_max_minor != null &&
      Number(body.fixed_pay_min_minor) > Number(body.fixed_pay_max_minor)
    ) {
      throw new BadRequestException({
        code: 'INVALID_PAY_RANGE',
        message: 'fixed_pay_min_minor must be <= fixed_pay_max_minor.',
      });
    }

    // Check agency grant if posting on behalf of a client
    let hiringOrgId = orgId;
    let agencyGrantId: string | null = null;
    if (body.agency_grant_id) {
      const grant = await this.db.oneOrNull<any>(
        `SELECT * FROM agency_grants
         WHERE id = $1 AND agency_org_id = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [body.agency_grant_id, orgId],
      );
      if (!grant) {
        throw new ForbiddenException({
          code: 'INVALID_AGENCY_GRANT',
          message: 'Active client authorization grant is required to post for a client.',
        });
      }
      hiringOrgId = grant.client_org_id;
      agencyGrantId = grant.id;
    }

    const publicSlug = slugify(body.title);

    return this.db.transaction(async (client) => {
      const job = (
        await client.query(
          `INSERT INTO jobs (org_id, hiring_org_id, agency_grant_id, campaign_id, creator_id, public_slug, status, copied_from_job_id)
           VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT', $7)
           RETURNING *`,
          [
            orgId,
            hiringOrgId,
            agencyGrantId,
            body.campaign_id ?? null,
            user.id,
            publicSlug,
            body.copied_from_job_id ?? null,
          ],
        )
      ).rows[0];

      const title = body.title.trim();
      const titleHi = (body.title_hi || '').trim();
      const desc = body.description.trim();
      const descHi = (body.description_hi || '').trim();
      const useCompanyBranding = Boolean(body.use_company_branding);
      const brandIntro = sanitizeBrandIntro(body.brand_intro);
      const brandIntroHi = sanitizeBrandIntro(body.brand_intro_hi);
      const selectedBrandProjectIds = sanitizeBrandProjectIds(body.selected_brand_project_ids);

      const version = (
        await client.query(
          `INSERT INTO job_versions (
            job_id, version_no, role_id, title, title_hi, description, description_hi,
            work_mode, employment_type, min_exp_months, max_exp_months, min_qualification,
            fixed_pay_min_minor, fixed_pay_max_minor, pay_period, pay_basis, pay_employer_declared,
            currency, incentive_details, shift_details, shift_type, weekly_offs, travel_expectations,
            openings, apply_mode, screening_required,
            use_company_branding, brand_intro, brand_intro_hi, selected_brand_project_ids,
            search_vector
          )
          VALUES (
            $1, 1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14, $15, TRUE,
            'INR', $16, $17, $18, $19, $20,
            $21, $22, $23,
            $24, $25, $26, $27::jsonb,
            to_tsvector('simple', $3 || ' ' || $4 || ' ' || $5 || ' ' || $6)
          )
          RETURNING *`,
          [
            job.id,
            body.role_id,
            title,
            titleHi,
            desc,
            descHi,
            body.work_mode || 'ONSITE',
            body.employment_type || 'FULL_TIME',
            body.min_exp_months ?? 0,
            body.max_exp_months ?? null,
            body.min_qualification ?? null,
            body.fixed_pay_min_minor ?? null,
            body.fixed_pay_max_minor ?? null,
            body.pay_period ?? 'MONTHLY',
            body.pay_basis ?? 'GROSS',
            body.incentive_details ?? null,
            body.shift_details || 'Day Shift (09:30 - 18:30 IST)',
            body.shift_type || 'DAY',
            body.weekly_offs || '1 weekly off',
            body.travel_expectations || 'No field travel required',
            body.openings ?? 1,
            body.apply_mode || 'PROFILE_OR_RESUME',
            Boolean(body.screening_required || (Array.isArray(body.screening_questions) && body.screening_questions.length > 0)),
            useCompanyBranding,
            brandIntro,
            brandIntroHi,
            JSON.stringify(selectedBrandProjectIds),
          ],
        )
      ).rows[0];

      // Attach sites (branches must belong to org or hiringOrg)
      const sites: Array<{ branch_id: string; openings?: number; public_location_override?: string }> =
        Array.isArray(body.sites) ? body.sites : body.branch_id ? [{ branch_id: body.branch_id, openings: body.openings ?? 1 }] : [];

      for (const s of sites) {
        const br = await client.query(
          `SELECT id FROM branches WHERE id = $1 AND org_id IN ($2, $3)`,
          [s.branch_id, orgId, hiringOrgId],
        );
        if (!br.rows[0]) {
          throw new ForbiddenException({
            code: 'INVALID_BRANCH_TENANT',
            message: 'Branch does not belong to the hiring organization.',
          });
        }
        await client.query(
          `INSERT INTO job_sites (job_version_id, branch_id, openings, public_location_override)
           VALUES ($1, $2, $3, $4)`,
          [version.id, s.branch_id, s.openings ?? 1, s.public_location_override ?? null],
        );
      }

      if (Array.isArray(body.skill_ids)) {
        for (const sid of body.skill_ids) {
          await client.query(
            `INSERT INTO job_skills (job_version_id, skill_id, requirement) VALUES ($1, $2, 'REQUIRED') ON CONFLICT DO NOTHING`,
            [version.id, sid],
          );
        }
      }

      if (Array.isArray(body.screening_questions)) {
        for (let i = 0; i < body.screening_questions.length; i++) {
          const q = body.screening_questions[i];
          await client.query(
            `INSERT INTO screening_questions (job_version_id, label, label_hi, kind, options_json, required, position)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
            [
              version.id,
              q.label,
              q.label_hi || '',
              q.kind || 'TEXT',
              q.options ? JSON.stringify(q.options) : null,
              Boolean(q.required),
              i,
            ],
          );
        }
      }

      await client.query(
        `INSERT INTO job_assignments (job_id, membership_id, assignment_role) VALUES ($1, $2, 'RECRUITER') ON CONFLICT DO NOTHING`,
        [job.id, ctx.membershipId],
      );

      await client.query(
        `INSERT INTO job_state_events (job_id, actor_user_id, from_state, to_state, reason_code)
         VALUES ($1, $2, NULL, 'DRAFT', 'JOB_CREATED')`,
        [job.id, user.id],
      );

      await this.audit.logAudit(
        { actorUserId: user.id, orgId, resourceType: 'JOB', resourceId: job.id, action: 'JOB_DRAFT_CREATED' },
        client,
      );

      return { job, version };
    });
  }

  // Updates draft OR publishes an atomic new version on a PUBLISHED job (D1 Job Terms Card material change!)
  async updateDraftOrRevise(user: AuthUser, orgId: string, jobId: string, body: any) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);

    return this.db.transaction(async (client) => {
      const jobRes = await client.query(`SELECT * FROM jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      const job = jobRes.rows[0];
      const latestVerRes = await client.query(
        `SELECT * FROM job_versions WHERE job_id = $1 ORDER BY version_no DESC LIMIT 1`,
        [jobId],
      );
      const prev = latestVerRes.rows[0];

      if (body.expected_lock_version != null && Number(body.expected_lock_version) !== job.lock_version) {
        throw new ConflictException({ code: 'STALE_JOB_WRITE', message: 'Job was updated concurrently. Reload and retry.' });
      }

      const nextTitle = body.title?.trim() ?? prev.title;
      const nextTitleHi = body.title_hi !== undefined ? body.title_hi : prev.title_hi;
      const nextDesc = body.description?.trim() ?? prev.description;
      const nextDescHi = body.description_hi !== undefined ? body.description_hi : prev.description_hi;
      const nextPayMin = body.fixed_pay_min_minor !== undefined ? body.fixed_pay_min_minor : prev.fixed_pay_min_minor;
      const nextPayMax = body.fixed_pay_max_minor !== undefined ? body.fixed_pay_max_minor : prev.fixed_pay_max_minor;
      const nextShift = body.shift_details ?? prev.shift_details;
      const nextShiftType = body.shift_type ?? prev.shift_type;
      const nextWeeklyOffs = body.weekly_offs ?? prev.weekly_offs;
      const nextWorkMode = body.work_mode ?? prev.work_mode;
      const nextOpenings = body.openings ?? prev.openings;
      const nextUseCompanyBranding =
        body.use_company_branding !== undefined ? Boolean(body.use_company_branding) : Boolean(prev.use_company_branding);
      const nextBrandIntro =
        body.brand_intro !== undefined ? sanitizeBrandIntro(body.brand_intro) : (prev.brand_intro ?? '');
      const nextBrandIntroHi =
        body.brand_intro_hi !== undefined ? sanitizeBrandIntro(body.brand_intro_hi) : (prev.brand_intro_hi ?? '');
      const nextSelectedBrandProjectIds =
        body.selected_brand_project_ids !== undefined
          ? sanitizeBrandProjectIds(body.selected_brand_project_ids)
          : sanitizeBrandProjectIds(prev.selected_brand_project_ids);

      if (nextPayMin != null && nextPayMax != null && Number(nextPayMin) > Number(nextPayMax)) {
        throw new BadRequestException({ code: 'INVALID_PAY_RANGE', message: 'Min pay cannot exceed max pay.' });
      }

      // If DRAFT or CHANGES_REQUESTED, mutate draft version in place
      if (job.status === 'DRAFT' || job.status === 'CHANGES_REQUESTED') {
        const updatedVer = (
          await client.query(
            `UPDATE job_versions
             SET title = $2, title_hi = $3, description = $4, description_hi = $5,
                 fixed_pay_min_minor = $6, fixed_pay_max_minor = $7, shift_details = $8, shift_type = $9,
                 weekly_offs = $10, work_mode = $11, openings = $12,
                 use_company_branding = $13, brand_intro = $14, brand_intro_hi = $15,
                 selected_brand_project_ids = $16::jsonb,
                 search_vector = to_tsvector('simple', $2 || ' ' || $3 || ' ' || $4 || ' ' || $5),
                 updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [
              prev.id,
              nextTitle,
              nextTitleHi,
              nextDesc,
              nextDescHi,
              nextPayMin,
              nextPayMax,
              nextShift,
              nextShiftType,
              nextWeeklyOffs,
              nextWorkMode,
              nextOpenings,
              nextUseCompanyBranding,
              nextBrandIntro,
              nextBrandIntroHi,
              JSON.stringify(nextSelectedBrandProjectIds),
            ],
          )
        ).rows[0];

        await client.query(`UPDATE jobs SET lock_version = lock_version + 1, updated_at = NOW() WHERE id = $1`, [jobId]);
        return { job, version: updatedVer, material_changes: [] };
      }

      // If PUBLISHED, create a new immutable job_version atomically & preserve applied versions!
      if (job.status !== 'PUBLISHED') {
        throw new ConflictException({
          code: 'JOB_NOT_EDITABLE',
          message: `Cannot revise job in ${job.status} state.`,
        });
      }

      const changes: string[] = [];
      if (Number(prev.fixed_pay_min_minor) !== Number(nextPayMin) || Number(prev.fixed_pay_max_minor) !== Number(nextPayMax)) {
        changes.push(`Fixed pay changed from ₹${Number(prev.fixed_pay_min_minor) / 100}-₹${Number(prev.fixed_pay_max_minor) / 100} to ₹${Number(nextPayMin) / 100}-₹${Number(nextPayMax) / 100}`);
      }
      if (prev.shift_details !== nextShift) {
        changes.push(`Shift changed from "${prev.shift_details}" to "${nextShift}"`);
      }
      if (prev.weekly_offs !== nextWeeklyOffs) {
        changes.push(`Weekly offs changed from "${prev.weekly_offs}" to "${nextWeeklyOffs}"`);
      }
      if (prev.work_mode !== nextWorkMode) {
        changes.push(`Work mode changed from ${prev.work_mode} to ${nextWorkMode}`);
      }

      const newVersion = (
        await client.query(
          `INSERT INTO job_versions (
            job_id, version_no, role_id, title, title_hi, description, description_hi,
            work_mode, employment_type, min_exp_months, max_exp_months, min_qualification,
            fixed_pay_min_minor, fixed_pay_max_minor, pay_period, pay_basis, pay_employer_declared,
            currency, incentive_details, shift_details, shift_type, weekly_offs, travel_expectations,
            openings, apply_mode, screening_required,
            use_company_branding, brand_intro, brand_intro_hi, selected_brand_project_ids,
            material_change_summary, published_at, search_vector
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12,
            $13, $14, $15, $16, TRUE,
            $17, $18, $19, $20, $21, $22,
            $23, $24, $25,
            $26, $27, $28, $29::jsonb,
            $30, NOW(),
            to_tsvector('simple', $4 || ' ' || $5 || ' ' || $6 || ' ' || $7)
          )
          RETURNING *`,
          [
            jobId,
            prev.version_no + 1,
            prev.role_id,
            nextTitle,
            nextTitleHi,
            nextDesc,
            nextDescHi,
            nextWorkMode,
            body.employment_type ?? prev.employment_type,
            body.min_exp_months ?? prev.min_exp_months,
            body.max_exp_months ?? prev.max_exp_months,
            body.min_qualification ?? prev.min_qualification,
            nextPayMin,
            nextPayMax,
            body.pay_period ?? prev.pay_period,
            body.pay_basis ?? prev.pay_basis,
            prev.currency,
            body.incentive_details !== undefined ? body.incentive_details : prev.incentive_details,
            nextShift,
            nextShiftType,
            nextWeeklyOffs,
            body.travel_expectations ?? prev.travel_expectations,
            nextOpenings,
            body.apply_mode ?? prev.apply_mode,
            prev.screening_required,
            nextUseCompanyBranding,
            nextBrandIntro,
            nextBrandIntroHi,
            JSON.stringify(nextSelectedBrandProjectIds),
            changes.join('; ') || 'Updated listing details',
          ],
        )
      ).rows[0];

      // Copy sites, skills, and screening questions to new version
      await client.query(
        `INSERT INTO job_sites (job_version_id, branch_id, openings, public_location_override)
         SELECT $1, branch_id, openings, public_location_override FROM job_sites WHERE job_version_id = $2`,
        [newVersion.id, prev.id],
      );
      await client.query(
        `INSERT INTO job_skills (job_version_id, skill_id, requirement)
         SELECT $1, skill_id, requirement FROM job_skills WHERE job_version_id = $2`,
        [newVersion.id, prev.id],
      );
      await client.query(
        `INSERT INTO screening_questions (job_version_id, label, label_hi, kind, options_json, required, position)
         SELECT $1, label, label_hi, kind, options_json, required, position FROM screening_questions WHERE job_version_id = $2`,
        [newVersion.id, prev.id],
      );

      // Atomically switch live_version_id
      const updatedJob = (
        await client.query(
          `UPDATE jobs SET live_version_id = $2, lock_version = lock_version + 1, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [jobId, newVersion.id],
        )
      ).rows[0];

      // Notify existing active applicants if material terms changed
      if (changes.length > 0) {
        const applicants = await client.query<{ id: string; candidate_id: string }>(
          `SELECT id, candidate_id FROM applications
           WHERE job_id = $1 AND status NOT IN ('REJECTED', 'WITHDRAWN', 'HIRED', 'DECLINED_OFFER')`,
          [jobId],
        );
        for (const app of applicants.rows) {
          await this.audit.createNotification(
            {
              userId: app.candidate_id,
              eventType: 'JOB_TERMS_UPDATED',
              title: `Job terms updated: ${nextTitle}`,
              titleHi: `जॉब की शर्तें अपडेट हुईं: ${nextTitleHi || nextTitle}`,
              body: `Material changes were made: ${changes.join('; ')}. Please review and acknowledge or withdraw.`,
              bodyHi: `महत्वपूर्ण बदलाव किए गए हैं: ${changes.join('; ')}। कृपया समीक्षा करें।`,
              dedupeKey: `job-terms-change:${app.id}:${newVersion.id}`,
              payload: { application_id: app.id, job_id: jobId, new_version_id: newVersion.id, changes },
            },
            client,
          );
        }
      }

      await this.audit.emitOutbox(
        {
          aggregateType: 'JOB',
          aggregateId: jobId,
          type: 'job.version_published',
          payload: { job_id: jobId, version_id: newVersion.id, version_no: newVersion.version_no, changes },
        },
        client,
      );

      return { job: updatedJob, version: newVersion, material_changes: changes };
    });
  }

  async transitionJob(
    user: AuthUser,
    orgId: string,
    jobId: string,
    body: { to_state: string; reason_code?: string; expires_days?: number },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, [
      'ORG_OWNER',
      'RECRUITER',
      'HIRING_MANAGER',
      'AGENCY_RECRUITER',
    ]);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);

    const toState = body.to_state;
    return this.db.transaction(async (client) => {
      const jobRes = await client.query(`SELECT * FROM jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      const job = jobRes.rows[0];
      const allowed = ALLOWED_JOB_TRANSITIONS[job.status] || [];
      if (!allowed.includes(toState)) {
        throw new ConflictException({
          code: 'INVALID_JOB_TRANSITION',
          message: `Cannot transition job from ${job.status} to ${toState}.`,
        });
      }

      const latestVer = (
        await client.query(`SELECT * FROM job_versions WHERE job_id = $1 ORDER BY version_no DESC LIMIT 1`, [jobId])
      ).rows[0];

      // Prerequisite checks when publishing
      if (toState === 'PUBLISHED') {
        if (ctx.orgStatus !== 'VERIFIED') {
          throw new ForbiddenException({
            code: 'ORG_NOT_VERIFIED',
            message: 'Organization must be verified by an admin before publishing jobs.',
          });
        }
        if (job.agency_grant_id) {
          const activeGrant = (
            await client.query(
              `SELECT id FROM agency_grants
               WHERE id = $1 AND agency_org_id = $2 AND client_org_id = $3
                 AND revoked_at IS NULL AND expires_at > NOW()`,
              [job.agency_grant_id, orgId, job.hiring_org_id],
            )
          ).rows[0];
          if (!activeGrant) {
            throw new ForbiddenException({
              code: 'INVALID_AGENCY_GRANT',
              message: 'Active client authorization grant is required to publish this client listing.',
            });
          }
        }
        // Check scam / advance-fee policy
        const fullText = `${latestVer.title} ${latestVer.description} ${latestVer.title_hi} ${latestVer.description_hi} ${latestVer.brand_intro || ''} ${latestVer.brand_intro_hi || ''}`;
        if (ADVANCE_FEE_REGEX.test(fullText)) {
          throw new BadRequestException({
            code: 'POLICY_VIOLATION_ADVANCE_FEE',
            message: 'Jobs requesting registration, joining, or security fees are strictly prohibited under marketplace policy.',
          });
        }

        const expiresDays = Math.min(Math.max(body.expires_days ?? 30, 1), 90);
        await client.query(
          `UPDATE job_versions SET published_at = COALESCE(published_at, NOW()), updated_at = NOW() WHERE id = $1`,
          [latestVer.id],
        );
        const updated = (
          await client.query(
            `UPDATE jobs
             SET status = 'PUBLISHED',
                 live_version_id = $2,
                 first_published_at = COALESCE(first_published_at, NOW()),
                 expires_at = NOW() + ($3 || ' days')::interval,
                 last_reconfirmed_at = NOW(),
                 lock_version = lock_version + 1,
                 updated_at = NOW()
             WHERE id = $1 RETURNING *`,
            [jobId, latestVer.id, String(expiresDays)],
          )
        ).rows[0];

        await client.query(
          `INSERT INTO job_state_events (job_id, actor_user_id, from_state, to_state, reason_code)
           VALUES ($1, $2, $3, 'PUBLISHED', $4)`,
          [jobId, user.id, job.status, body.reason_code || 'PUBLISHED_BY_EMPLOYER'],
        );

        await this.audit.emitOutbox(
          {
            aggregateType: 'JOB',
            aggregateId: jobId,
            type: 'job.published',
            payload: { job_id: jobId, version_id: latestVer.id, org_id: orgId },
          },
          client,
        );

        await this.audit.logAudit(
          { actorUserId: user.id, orgId, resourceType: 'JOB', resourceId: jobId, action: 'JOB_PUBLISHED' },
          client,
        );

        return updated;
      }

      const updated = (
        await client.query(
          `UPDATE jobs SET status = $2, lock_version = lock_version + 1, updated_at = NOW() WHERE id = $1 RETURNING *`,
          [jobId, toState],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO job_state_events (job_id, actor_user_id, from_state, to_state, reason_code)
         VALUES ($1, $2, $3, $4, $5)`,
        [jobId, user.id, job.status, toState, body.reason_code || 'STATE_CHANGE'],
      );

      await this.audit.logAudit(
        { actorUserId: user.id, orgId, resourceType: 'JOB', resourceId: jobId, action: `JOB_${toState}` },
        client,
      );

      return updated;
    });
  }

  async reconfirmJob(user: AuthUser, orgId: string, jobId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);
    const updated = await this.db.oneOrNull(
      `UPDATE jobs SET last_reconfirmed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = 'PUBLISHED' RETURNING *`,
      [jobId],
    );
    if (!updated) {
      throw new ConflictException({ code: 'JOB_NOT_PUBLISHED', message: 'Only published jobs can be reconfirmed.' });
    }
    return updated;
  }

  async reopenTerminalJob(user: AuthUser, orgId: string, jobId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    const existing = await this.orgAccess.verifyJobBelongsToOrg(jobId, orgId);
    if (!['FILLED', 'CLOSED', 'EXPIRED'].includes(existing.status)) {
      throw new ConflictException({
        code: 'NOT_TERMINAL_JOB',
        message: 'Only FILLED, CLOSED, or EXPIRED jobs require creating a new linked listing.',
      });
    }
    const ver = await this.db.oneOrNull<any>(
      `SELECT * FROM job_versions WHERE job_id = $1 ORDER BY version_no DESC LIMIT 1`,
      [jobId],
    );
    const sites = await this.db.many<{ branch_id: string; openings: number }>(
      `SELECT branch_id, openings FROM job_sites WHERE job_version_id = $1`,
      [ver.id],
    );
    return this.createJob(user, orgId, {
      ...ver,
      sites,
      copied_from_job_id: jobId,
      agency_grant_id: existing.agency_grant_id,
    });
  }
}
