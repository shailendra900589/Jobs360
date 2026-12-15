import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import crypto from 'node:crypto';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';
import { sha256 } from '../../common/crypto.util';

@ApiTags('Candidate Profile & Resumes')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('me')
export class CandidateController {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private async ensureProfile(userId: string) {
    await this.db.query(
      `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, 'Candidate') ON CONFLICT DO NOTHING`,
      [userId],
    );
    await this.db.query(
      `INSERT INTO candidate_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [userId],
    );
  }

  @Get('candidate-profile')
  async getProfile(@CurrentUser() user: AuthUser) {
    await this.ensureProfile(user.id);
    const [profile, preferences, skills, languages, desiredRoles, experience, education, resumes] =
      await Promise.all([
        this.db.oneOrNull(
          `SELECT cp.*, c.name AS city_name, c.name_hi AS city_name_hi
           FROM candidate_profiles cp
           LEFT JOIN cities c ON c.id = cp.current_city_id
           WHERE cp.user_id = $1`,
          [user.id],
        ),
        this.db.oneOrNull(
          `SELECT p.*, l.name AS start_locality_name, l.name_hi AS start_locality_name_hi
           FROM candidate_preferences p
           LEFT JOIN localities l ON l.id = p.start_locality_id
           WHERE p.user_id = $1`,
          [user.id],
        ),
        this.db.many(
          `SELECT cs.skill_id, cs.months, cs.self_reported, s.label_en, s.label_hi, s.normalized_name
           FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id
           WHERE cs.candidate_id = $1`,
          [user.id],
        ),
        this.db.many(
          `SELECT cl.language_code, cl.proficiency, l.label, l.label_hi
           FROM candidate_languages cl JOIN languages l ON l.code = cl.language_code
           WHERE cl.candidate_id = $1`,
          [user.id],
        ),
        this.db.many(
          `SELECT cdr.role_id, r.slug, r.label_en, r.label_hi
           FROM candidate_desired_roles cdr JOIN role_titles r ON r.id = cdr.role_id
           WHERE cdr.candidate_id = $1`,
          [user.id],
        ),
        this.db.many(
          `SELECT * FROM candidate_experience WHERE candidate_id = $1 ORDER BY start_date DESC`,
          [user.id],
        ),
        this.db.many(
          `SELECT * FROM candidate_education WHERE candidate_id = $1 ORDER BY completion_year DESC NULLS LAST`,
          [user.id],
        ),
        this.db.many(
          `SELECT r.*, f.original_name, f.mime_type, f.size_bytes, f.scan_status
           FROM resumes r LEFT JOIN files f ON f.id = r.file_id
           WHERE r.candidate_id = $1 AND r.archived_at IS NULL
           ORDER BY r.created_at DESC`,
          [user.id],
        ),
      ]);

    return {
      profile,
      preferences,
      skills,
      languages,
      desired_roles: desiredRoles,
      experience,
      education,
      resumes,
    };
  }

  @Patch('candidate-profile')
  async updateProfile(@CurrentUser() user: AuthUser, @Body() body: any) {
    await this.ensureProfile(user.id);
    await this.db.transaction(async (client) => {
      await client.query(
        `UPDATE candidate_profiles
         SET display_name = COALESCE($2, display_name),
             headline = COALESCE($3, headline),
             summary = COALESCE($4, summary),
             years_equivalent_months = COALESCE($5, years_equivalent_months),
             current_city_id = COALESCE($6, current_city_id),
             discoverability = COALESCE($7, discoverability),
             profile_revision = profile_revision + 1,
             updated_at = NOW()
         WHERE user_id = $1`,
        [
          user.id,
          body.display_name ?? null,
          body.headline ?? null,
          body.summary ?? null,
          body.years_equivalent_months ?? null,
          body.current_city_id ?? null,
          body.discoverability ?? null,
        ],
      );

      if (Array.isArray(body.skill_ids)) {
        await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [user.id]);
        for (const sid of body.skill_ids) {
          await client.query(
            `INSERT INTO candidate_skills (candidate_id, skill_id, self_reported) VALUES ($1, $2, TRUE) ON CONFLICT DO NOTHING`,
            [user.id, sid],
          );
        }
      }

      if (Array.isArray(body.desired_role_ids)) {
        await client.query(`DELETE FROM candidate_desired_roles WHERE candidate_id = $1`, [user.id]);
        for (const rid of body.desired_role_ids) {
          await client.query(
            `INSERT INTO candidate_desired_roles (candidate_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [user.id, rid],
          );
        }
      }

      if (Array.isArray(body.languages)) {
        await client.query(`DELETE FROM candidate_languages WHERE candidate_id = $1`, [user.id]);
        for (const lang of body.languages) {
          if (lang?.code && lang?.proficiency) {
            await client.query(
              `INSERT INTO candidate_languages (candidate_id, language_code, proficiency) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
              [user.id, lang.code, lang.proficiency],
            );
          }
        }
      }

      if (Array.isArray(body.experience)) {
        await client.query(`DELETE FROM candidate_experience WHERE candidate_id = $1`, [user.id]);
        for (const exp of body.experience) {
          if (exp?.employer_text && exp?.role_text && exp?.start_date) {
            await client.query(
              `INSERT INTO candidate_experience (candidate_id, employer_text, role_text, start_date, end_date, summary)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [user.id, exp.employer_text, exp.role_text, exp.start_date, exp.end_date ?? null, exp.summary ?? ''],
            );
          }
        }
      }

      if (Array.isArray(body.education)) {
        await client.query(`DELETE FROM candidate_education WHERE candidate_id = $1`, [user.id]);
        for (const edu of body.education) {
          if (edu?.level && edu?.institution && edu?.qualification) {
            await client.query(
              `INSERT INTO candidate_education (candidate_id, level, institution, qualification, completion_year)
               VALUES ($1, $2, $3, $4, $5)`,
              [user.id, edu.level, edu.institution, edu.qualification, edu.completion_year ?? null],
            );
          }
        }
      }

      // If candidate switches discoverability to PRIVATE, immediately disable search & audit
      if (body.discoverability === 'PRIVATE') {
        await this.audit.logAudit(
          {
            actorUserId: user.id,
            resourceType: 'CANDIDATE_PROFILE',
            resourceId: user.id,
            action: 'DISCOVERY_OPT_OUT',
          },
          client,
        );
      }
    });

    return this.getProfile(user);
  }

  @Post('resumes')
  async createResume(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      label: string;
      source_type?: 'UPLOADED' | 'BUILDER';
      raw_text?: string;
      file_name?: string;
      mime_type?: string;
    },
  ) {
    await this.ensureProfile(user.id);
    if (!body.label?.trim()) {
      throw new BadRequestException({ code: 'LABEL_REQUIRED', message: 'Resume label is required.' });
    }
    const rawText = body.raw_text || '';
    const sourceType = body.source_type === 'BUILDER' ? 'BUILDER' : 'UPLOADED';
    return this.db.transaction(async (client) => {
      const objectKey = `private/resumes/${user.id}/${crypto.randomUUID()}.txt`;
      const fileRes = await client.query(
        `INSERT INTO files (owner_user_id, object_key, original_name, mime_type, size_bytes, sha256, scan_status, retention_until)
         VALUES ($1, $2, $3, $4, $5, $6, 'CLEAN_DEMO', NOW() + INTERVAL '365 days')
         RETURNING id, object_key, scan_status`,
        [
          user.id,
          objectKey,
          body.file_name || `${body.label}.pdf`,
          body.mime_type || 'application/pdf',
          Buffer.byteLength(rawText, 'utf8'),
          sha256(rawText || objectKey),
        ],
      );

      const resumeRes = await client.query(
        `INSERT INTO resumes (candidate_id, file_id, label, source_type, raw_text, version)
         VALUES ($1, $2, $3, $4, $5, 1)
         RETURNING *`,
        [user.id, fileRes.rows[0].id, body.label.trim(), sourceType, rawText],
      );
      return {
        ...resumeRes.rows[0],
        scan_status: fileRes.rows[0].scan_status,
        storage_note: 'Private file reference stored with DEMO_SCANNER (external S3/ClamAV required for production).',
      };
    });
  }

  /**
   * Generates a complete, ATS-friendly & structured Professional Resume from the candidate's
   * profile, skills, languages, desired roles, work experience, and education — and stores it
   * as an official BUILDER resume ready for job applications and PDF/print export.
   */
  @Post('resumes/generate-professional')
  async generateProfessionalResume(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      label?: string;
      template?: 'MODERN_EMERALD' | 'EXECUTIVE_CLASSIC' | 'ATS_COMPACT';
      career_objective?: string;
      phone_display?: string;
      email_display?: string;
    },
  ) {
    const full = await this.getProfile(user);
    const identities = await this.db.many<{ type: string; display_masked: string }>(
      `SELECT type, display_masked FROM user_identities WHERE user_id = $1`,
      [user.id],
    );

    const profile = full.profile || {};
    const prefs = full.preferences || {};
    const displayName = String(profile.display_name || 'Candidate').trim();
    const headline = String(profile.headline || 'Job Seeker').trim();
    const summary = String(body.career_objective?.trim() || profile.summary || '').trim();
    const city = profile.city_name ? String(profile.city_name) : '';
    const locality = prefs.start_locality_name ? String(prefs.start_locality_name) : '';
    const locationLine = [locality, city].filter(Boolean).join(', ') || 'India';
    const months = Number(profile.years_equivalent_months || 0);
    const expLabel =
      months >= 12
        ? `${(months / 12).toFixed(months % 12 === 0 ? 0 : 1)} years`
        : months > 0
          ? `${months} months`
          : 'Fresher / Entry Level';

    const maskedPhone =
      body.phone_display?.trim() ||
      identities.find((i) => i.type === 'PHONE')?.display_masked ||
      '';
    const maskedEmail =
      body.email_display?.trim() ||
      identities.find((i) => i.type === 'EMAIL' || i.type === 'SSO')?.display_masked ||
      '';

    const template = ['MODERN_EMERALD', 'EXECUTIVE_CLASSIC', 'ATS_COMPACT'].includes(String(body.template))
      ? (body.template as 'MODERN_EMERALD' | 'EXECUTIVE_CLASSIC' | 'ATS_COMPACT')
      : 'MODERN_EMERALD';

    const skillList = (full.skills || []).map((s: any) => s.label_en).filter(Boolean);
    const roleList = (full.desired_roles || []).map((r: any) => r.label_en).filter(Boolean);
    const langList = (full.languages || []).map((l: any) => `${l.label} (${l.proficiency})`).filter(Boolean);
    const expList = (full.experience || []).map((e: any) => ({
      employer: e.employer_text,
      role: e.role_text,
      start_date: String(e.start_date || '').slice(0, 10),
      end_date: e.end_date ? String(e.end_date).slice(0, 10) : 'Present',
      summary: e.summary || '',
    }));
    const eduList = (full.education || []).map((e: any) => ({
      level: e.level,
      institution: e.institution,
      qualification: e.qualification,
      completion_year: e.completion_year,
    }));

    // Build crisp ATS-friendly plain text resume
    const lines: string[] = [
      displayName.toUpperCase(),
      headline,
      [locationLine, maskedPhone, maskedEmail].filter(Boolean).join(' | '),
      '',
      'PROFESSIONAL SUMMARY',
      summary ||
        `Motivated professional (${expLabel}) seeking ${roleList.length ? roleList.join(', ') : 'opportunities'} in ${locationLine}.`,
      '',
    ];

    if (skillList.length > 0) {
      lines.push('CORE SKILLS', skillList.join(' • '), '');
    }

    if (expList.length > 0) {
      lines.push('WORK EXPERIENCE');
      for (const e of expList) {
        lines.push(`${e.role} — ${e.employer} (${e.start_date} to ${e.end_date})`);
        if (e.summary) lines.push(`  • ${e.summary}`);
      }
      lines.push('');
    }

    if (eduList.length > 0) {
      lines.push('EDUCATION');
      for (const ed of eduList) {
        lines.push(
          `${ed.qualification} (${ed.level}) — ${ed.institution}${ed.completion_year ? ` (${ed.completion_year})` : ''}`,
        );
      }
      lines.push('');
    }

    if (langList.length > 0) {
      lines.push('LANGUAGES', langList.join(' • '), '');
    }

    if (roleList.length > 0 || (prefs.work_modes || []).length > 0) {
      lines.push(
        'WORK PREFERENCES',
        [
          roleList.length ? `Target Roles: ${roleList.join(', ')}` : null,
          (prefs.work_modes || []).length ? `Work Modes: ${prefs.work_modes.join(', ')}` : null,
          (prefs.shift_preferences || []).length ? `Shifts: ${prefs.shift_preferences.join(', ')}` : null,
        ]
          .filter(Boolean)
          .join(' | '),
      );
    }

    const atsText = lines.join('\n').trim();
    const label = body.label?.trim() || `Professional Resume — ${displayName} (${new Date().getFullYear()})`;

    const structuredResume = {
      template,
      generated_at: new Date().toISOString(),
      candidate: {
        display_name: displayName,
        headline,
        location: locationLine,
        experience_label: expLabel,
        summary:
          summary ||
          `Motivated professional (${expLabel}) seeking ${roleList.length ? roleList.join(', ') : 'opportunities'} in ${locationLine}.`,
      },
      contact: {
        phone: maskedPhone,
        email: maskedEmail,
      },
      skills: skillList,
      desired_roles: roleList,
      languages: langList,
      experience: expList,
      education: eduList,
      preferences: {
        work_modes: prefs.work_modes || [],
        shift_preferences: prefs.shift_preferences || [],
        salary_floor_minor: prefs.salary_floor_minor ?? null,
        salary_period: prefs.salary_period ?? null,
      },
    };

    const resumeRecord = await this.db.transaction(async (client) => {
      const objectKey = `private/resumes/${user.id}/builder-${crypto.randomUUID()}.txt`;
      const fileRes = await client.query(
        `INSERT INTO files (owner_user_id, object_key, original_name, mime_type, size_bytes, sha256, scan_status, retention_until)
         VALUES ($1, $2, $3, 'text/plain', $4, $5, 'CLEAN_DEMO', NOW() + INTERVAL '365 days')
         RETURNING id, object_key, scan_status`,
        [
          user.id,
          objectKey,
          `${label.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`,
          Buffer.byteLength(atsText, 'utf8'),
          sha256(atsText),
        ],
      );

      const resRow = await client.query(
        `INSERT INTO resumes (candidate_id, file_id, label, source_type, raw_text, parsed_fields_json, parsed_confirmed_at, version)
         VALUES ($1, $2, $3, 'BUILDER', $4, $5::jsonb, NOW(), 1)
         RETURNING *`,
        [user.id, fileRes.rows[0].id, label, atsText, JSON.stringify(structuredResume)],
      );

      await this.audit.logAudit(
        {
          actorUserId: user.id,
          resourceType: 'RESUME',
          resourceId: resRow.rows[0].id,
          action: 'PROFESSIONAL_RESUME_GENERATED',
          reason: `Template: ${template}`,
        },
        client,
      );

      return { ...resRow.rows[0], scan_status: fileRes.rows[0].scan_status };
    });

    return {
      resume: resumeRecord,
      structured_resume: structuredResume,
      ats_text: atsText,
    };
  }

  @Get('resumes/:id/preview')
  async previewResume(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const resume = await this.db.oneOrNull<any>(
      `SELECT r.*, f.original_name, f.mime_type, f.size_bytes, f.scan_status
       FROM resumes r LEFT JOIN files f ON f.id = r.file_id
       WHERE r.id = $1 AND r.candidate_id = $2 AND r.archived_at IS NULL`,
      [id, user.id],
    );
    if (!resume) {
      throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Resume not found.' });
    }
    return {
      resume,
      structured_resume: resume.parsed_fields_json || null,
      ats_text: resume.raw_text || '',
    };
  }

  // Phase 2: Demo heuristic resume parser (returns editable suggestions requiring explicit confirmation)
  @Post('resumes/:id/parse')
  async parseResumeDemo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const resume = await this.db.oneOrNull<any>(
      `SELECT * FROM resumes WHERE id = $1 AND candidate_id = $2 AND archived_at IS NULL`,
      [id, user.id],
    );
    if (!resume) {
      throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Resume not found.' });
    }

    const text = String(resume.raw_text || resume.label || '').toLowerCase();
    const allSkills = await this.db.many<{ id: string; normalized_name: string; label_en: string }>(
      `SELECT id, normalized_name, label_en FROM skills WHERE active = TRUE`,
    );

    const keywordMap: Record<string, string[]> = {
      'hindi-communication': ['hindi', 'हिंदी', 'telecaller', 'customer'],
      'english-communication': ['english', 'communication', 'support'],
      'crm-calling': ['crm', 'calling', 'telecaller', 'outbound', 'bpo'],
      'two-wheeler-dl': ['delivery', 'bike', 'two wheeler', 'license', 'driving'],
      'inventory-picking': ['warehouse', 'inventory', 'packing', 'barcode', 'picking'],
      'typescript-nextjs': ['typescript', 'next.js', 'nextjs', 'react', 'frontend', 'fullstack'],
      'postgresql-nestjs': ['postgres', 'postgresql', 'nestjs', 'node', 'backend', 'sql'],
    };

    const suggestedSkills = allSkills.filter((s) =>
      (keywordMap[s.normalized_name] || [s.label_en.toLowerCase()]).some((kw) => text.includes(kw)),
    );

    const yearsMatch = text.match(/(\d+)\s*(\+)?\s*(years?|yrs?)/i);
    const suggestedMonths = yearsMatch ? Number(yearsMatch[1]) * 12 : 12;

    const parsed = {
      parser_adapter: 'DEMO_HEURISTIC_PARSER',
      requires_candidate_confirmation: true,
      suggested_headline: suggestedSkills.length
        ? `Experienced in ${suggestedSkills.map((s) => s.label_en).slice(0, 3).join(', ')}`
        : 'Motivated Candidate',
      suggested_experience_months: suggestedMonths,
      suggested_skills: suggestedSkills,
    };

    await this.db.query(
      `UPDATE resumes SET parsed_fields_json = $1::jsonb, updated_at = NOW() WHERE id = $2`,
      [JSON.stringify(parsed), id],
    );

    return parsed;
  }

  @Post('resumes/:id/confirm-parsed')
  async confirmParsedResume(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { headline?: string; years_equivalent_months?: number; skill_ids?: string[] },
  ) {
    const resume = await this.db.oneOrNull(
      `SELECT id FROM resumes WHERE id = $1 AND candidate_id = $2 AND archived_at IS NULL`,
      [id, user.id],
    );
    if (!resume) {
      throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Resume not found.' });
    }
    await this.db.query(`UPDATE resumes SET parsed_confirmed_at = NOW(), updated_at = NOW() WHERE id = $1`, [id]);
    return this.updateProfile(user, {
      headline: body.headline,
      years_equivalent_months: body.years_equivalent_months,
      skill_ids: body.skill_ids,
    });
  }

  @Patch('resumes/:id')
  async updateResume(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { label?: string; raw_text?: string }) {
    const updated = await this.db.oneOrNull(
      `UPDATE resumes
       SET label = COALESCE($3, label),
           raw_text = COALESCE($4, raw_text),
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND candidate_id = $2 AND archived_at IS NULL
       RETURNING *`,
      [id, user.id, body.label ?? null, body.raw_text ?? null],
    );
    if (!updated) throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Resume not found.' });
    return updated;
  }

  @Delete('resumes/:id')
  async deleteResume(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.db.query(
      `UPDATE resumes SET archived_at = NOW(), updated_at = NOW() WHERE id = $1 AND candidate_id = $2 AND archived_at IS NULL`,
      [id, user.id],
    );
    if (!res.rowCount) throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Resume not found.' });
    return { archived: true };
  }

  // Saved Jobs
  @Get('saved-jobs')
  async listSavedJobs(@CurrentUser() user: AuthUser) {
    await this.ensureProfile(user.id);
    const items = await this.db.many(
      `SELECT sj.saved_at, j.id, j.public_slug, j.status, j.expires_at,
              jv.title, jv.title_hi, jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period, jv.pay_basis,
              jv.shift_details, jv.work_mode, jv.employment_type,
              o.display_name AS org_name, o.status AS org_status
       FROM saved_jobs sj
       JOIN jobs j ON j.id = sj.job_id
       JOIN job_versions jv ON jv.id = j.live_version_id
       JOIN organizations o ON o.id = j.hiring_org_id
       WHERE sj.candidate_id = $1
       ORDER BY sj.saved_at DESC`,
      [user.id],
    );
    return { items };
  }

  @Put('saved-jobs/:jobId')
  async saveJob(@CurrentUser() user: AuthUser, @Param('jobId') jobId: string) {
    await this.ensureProfile(user.id);
    await this.db.query(
      `INSERT INTO saved_jobs (candidate_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user.id, jobId],
    );
    return { saved: true, job_id: jobId };
  }

  @Delete('saved-jobs/:jobId')
  async unsaveJob(@CurrentUser() user: AuthUser, @Param('jobId') jobId: string) {
    await this.db.query(`DELETE FROM saved_jobs WHERE candidate_id = $1 AND job_id = $2`, [user.id, jobId]);
    return { saved: false, job_id: jobId };
  }

  // Job Alerts (saved_searches)
  @Get('job-alerts')
  async listJobAlerts(@CurrentUser() user: AuthUser) {
    const items = await this.db.many(
      `SELECT * FROM saved_searches WHERE owner_user_id = $1 AND purpose = 'CANDIDATE_JOB_ALERT' ORDER BY created_at DESC`,
      [user.id],
    );
    return { items };
  }

  @Post('job-alerts')
  async createJobAlert(
    @CurrentUser() user: AuthUser,
    @Body() body: { name?: string; filters_json: Record<string, any>; frequency?: 'INSTANT' | 'DAILY' | 'WEEKLY' },
  ) {
    return this.db.oneOrNull(
      `INSERT INTO saved_searches (owner_user_id, purpose, name, filters_json, frequency, enabled)
       VALUES ($1, 'CANDIDATE_JOB_ALERT', $2, $3::jsonb, $4, TRUE)
       RETURNING *`,
      [user.id, body.name || 'My Job Alert', JSON.stringify(body.filters_json || {}), body.frequency || 'DAILY'],
    );
  }

  @Patch('job-alerts/:id')
  async updateJobAlert(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: any) {
    const updated = await this.db.oneOrNull(
      `UPDATE saved_searches
       SET name = COALESCE($3, name),
           filters_json = COALESCE($4::jsonb, filters_json),
           frequency = COALESCE($5, frequency),
           enabled = COALESCE($6, enabled),
           updated_at = NOW()
       WHERE id = $1 AND owner_user_id = $2 AND purpose = 'CANDIDATE_JOB_ALERT'
       RETURNING *`,
      [
        id,
        user.id,
        body.name ?? null,
        body.filters_json ? JSON.stringify(body.filters_json) : null,
        body.frequency ?? null,
        typeof body.enabled === 'boolean' ? body.enabled : null,
      ],
    );
    if (!updated) throw new NotFoundException({ code: 'ALERT_NOT_FOUND', message: 'Job alert not found.' });
    return updated;
  }

  @Delete('job-alerts/:id')
  async deleteJobAlert(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.db.query(
      `DELETE FROM saved_searches WHERE id = $1 AND owner_user_id = $2 AND purpose = 'CANDIDATE_JOB_ALERT'`,
      [id, user.id],
    );
    return { deleted: true };
  }

  // Blocked Orgs
  @Get('blocked-orgs')
  async listBlockedOrgs(@CurrentUser() user: AuthUser) {
    const items = await this.db.many(
      `SELECT b.org_id, b.created_at, o.display_name, o.slug
       FROM blocked_orgs b JOIN organizations o ON o.id = b.org_id
       WHERE b.candidate_id = $1 ORDER BY b.created_at DESC`,
      [user.id],
    );
    return { items };
  }

  @Put('blocked-orgs/:orgId')
  async blockOrg(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.ensureProfile(user.id);
    await this.db.query(
      `INSERT INTO blocked_orgs (candidate_id, org_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user.id, orgId],
    );
    // Also revoke any active contact grants with this org
    await this.db.query(
      `UPDATE contact_grants SET revoked_at = NOW() WHERE candidate_id = $1 AND org_id = $2 AND revoked_at IS NULL`,
      [user.id, orgId],
    );
    return { blocked: true, org_id: orgId };
  }

  @Delete('blocked-orgs/:orgId')
  async unblockOrg(@CurrentUser() user: AuthUser, @Param('orgId') orgId: string) {
    await this.db.query(`DELETE FROM blocked_orgs WHERE candidate_id = $1 AND org_id = $2`, [user.id, orgId]);
    return { blocked: false, org_id: orgId };
  }
}
