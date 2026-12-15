import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../common/database.service';
import { AuthUser } from '../../common/auth.guard';
import { buildPublicBrandView } from '../../common/brand.util';

export interface SearchFilters {
  query?: string;
  city?: string;
  locality?: string;
  radius_km?: number;
  role?: string;
  shift?: string;
  employment_type?: string;
  work_mode?: string;
  salary_min_minor?: number;
  salary_period?: string;
  verified_only?: boolean;
  resume_required?: string;
  sort?: 'relevance' | 'freshness' | 'pay' | 'distance';
  limit?: number;
  cursor?: string;
  compact?: boolean;
}

export interface SearchEngineAdapter {
  readonly engineName: string;
  searchJobs(
    filters: SearchFilters,
    user: AuthUser | null,
  ): Promise<{ engine: string; items: any[]; total: number; next_cursor: string | null; has_more: boolean }>;
}

function estimateCommuteMinutes(distanceKm: number | null): number | null {
  if (distanceKm == null) return null;
  // Indian urban average ~18 km/h + 5 min buffer, explicitly labeled as estimate
  return Math.max(5, Math.round((distanceKm / 18) * 60 + 5));
}

@Injectable()
export class DiscoveryService implements SearchEngineAdapter {
  public readonly engineName =
    process.env.SEARCH_ENGINE === 'opensearch' ? 'OPENSEARCH_FALLBACK_POSTGRES' : 'POSTGRES_FTS_TRGM';

  constructor(private readonly db: DatabaseService) {}

  async searchJobs(filters: SearchFilters, user: AuthUser | null) {
    const queryTerm = (filters.query || '').trim();
    const limit = Math.min(Math.max(Number(filters.limit) || 30, 1), 100);

    // Load candidate context for Fit Explanation & Commute estimate if signed in
    let candidateCtx: {
      startLat: number | null;
      startLng: number | null;
      startLocalityName: string | null;
      maxCommuteMinutes: number | null;
      salaryFloorMinor: number | null;
      salaryPeriod: string | null;
      shiftPrefs: string[];
      skillIds: Set<string>;
      blockedOrgIds: string[];
    } | null = null;

    if (user) {
      const [pref, skills, blocked] = await Promise.all([
        this.db.oneOrNull<any>(
          `SELECT p.*, l.latitude AS start_lat, l.longitude AS start_lng, l.name AS start_locality_name
           FROM candidate_preferences p
           LEFT JOIN localities l ON l.id = p.start_locality_id
           WHERE p.user_id = $1`,
          [user.id],
        ),
        this.db.many<{ skill_id: string }>(`SELECT skill_id FROM candidate_skills WHERE candidate_id = $1`, [user.id]),
        this.db.many<{ org_id: string }>(`SELECT org_id FROM blocked_orgs WHERE candidate_id = $1`, [user.id]),
      ]);
      candidateCtx = {
        startLat: pref?.start_lat ?? null,
        startLng: pref?.start_lng ?? null,
        startLocalityName: pref?.start_locality_name ?? null,
        maxCommuteMinutes: pref?.max_commute_minutes ?? null,
        salaryFloorMinor: pref?.salary_floor_minor ? Number(pref.salary_floor_minor) : null,
        salaryPeriod: pref?.salary_period ?? null,
        shiftPrefs: pref?.shift_preferences || [],
        skillIds: new Set(skills.map((s) => s.skill_id)),
        blockedOrgIds: blocked.map((b) => b.org_id),
      };
    }

    // Resolve origin locality coordinates if explicitly filtered by locality
    let refLat: number | null = candidateCtx?.startLat ?? null;
    let refLng: number | null = candidateCtx?.startLng ?? null;
    let refLocalityName: string | null = candidateCtx?.startLocalityName ?? null;
    if (filters.locality) {
      const loc = await this.db.oneOrNull<any>(
        `SELECT id, name, latitude, longitude FROM localities
         WHERE slug = $1 OR id::text = $1 OR name ILIKE $2 LIMIT 1`,
        [filters.locality, `%${filters.locality}%`],
      );
      if (loc) {
        refLat = loc.latitude;
        refLng = loc.longitude;
        refLocalityName = loc.name;
      }
    }

    // Resolve bilingual synonyms matching query term
    let matchedRoleIds: string[] = [];
    if (queryTerm) {
      const synRows = await this.db.many<{ entity_id: string }>(
        `SELECT DISTINCT entity_id FROM taxonomy_synonyms
         WHERE entity_type = 'ROLE' AND (term ILIKE $1 OR similarity(term, $2) > 0.25)
         UNION
         SELECT id FROM role_titles
         WHERE label_en ILIKE $1 OR label_hi ILIKE $1 OR slug ILIKE $1`,
        [`%${queryTerm}%`, queryTerm],
      );
      matchedRoleIds = synRows.map((r) => r.entity_id);
    }

    const params: any[] = [];
    const where: string[] = [
      `j.status = 'PUBLISHED'`,
      `(j.expires_at IS NULL OR j.expires_at > NOW())`,
      `j.live_version_id IS NOT NULL`,
    ];

    if (candidateCtx && candidateCtx.blockedOrgIds.length > 0) {
      params.push(candidateCtx.blockedOrgIds);
      where.push(`NOT (j.hiring_org_id = ANY($${params.length}::uuid[]))`);
    }

    if (queryTerm) {
      params.push(`%${queryTerm}%`);
      const pLike = params.length;
      if (matchedRoleIds.length > 0) {
        params.push(matchedRoleIds);
        const pRoles = params.length;
        where.push(
          `(jv.title ILIKE $${pLike} OR jv.title_hi ILIKE $${pLike} OR jv.description ILIKE $${pLike} OR jv.description_hi ILIKE $${pLike} OR ho.display_name ILIKE $${pLike} OR jv.role_id = ANY($${pRoles}::uuid[]))`,
        );
      } else {
        where.push(
          `(jv.title ILIKE $${pLike} OR jv.title_hi ILIKE $${pLike} OR jv.description ILIKE $${pLike} OR jv.description_hi ILIKE $${pLike} OR ho.display_name ILIKE $${pLike})`,
        );
      }
    }

    if (filters.city) {
      params.push(filters.city);
      where.push(
        `EXISTS (SELECT 1 FROM job_sites js JOIN branches b ON b.id = js.branch_id JOIN cities c ON c.id = b.city_id WHERE js.job_version_id = jv.id AND (c.slug = $${params.length} OR c.id::text = $${params.length} OR c.name ILIKE $${params.length}))`,
      );
    }

    if (filters.role) {
      params.push(filters.role);
      where.push(`(rt.slug = $${params.length} OR rt.id::text = $${params.length})`);
    }

    if (filters.shift) {
      params.push(filters.shift);
      where.push(`jv.shift_type = $${params.length}`);
    }

    if (filters.employment_type) {
      params.push(filters.employment_type);
      where.push(`jv.employment_type = $${params.length}`);
    }

    if (filters.work_mode) {
      params.push(filters.work_mode);
      where.push(`jv.work_mode = $${params.length}`);
    }

    if (filters.salary_min_minor != null && !Number.isNaN(Number(filters.salary_min_minor))) {
      params.push(Number(filters.salary_min_minor));
      where.push(`COALESCE(jv.fixed_pay_max_minor, jv.fixed_pay_min_minor, 0) >= $${params.length}`);
    }

    if (filters.salary_period) {
      params.push(filters.salary_period);
      where.push(`jv.pay_period = $${params.length}`);
    }

    if (filters.verified_only) {
      where.push(`ho.status = 'VERIFIED'`);
    }

    if (filters.resume_required === 'false') {
      where.push(`jv.apply_mode IN ('PROFILE_ONLY', 'PROFILE_OR_RESUME')`);
    } else if (filters.resume_required === 'true') {
      where.push(`jv.apply_mode = 'RESUME_REQUIRED'`);
    }

    params.push(refLat);
    const pLat = params.length;
    params.push(refLng);
    const pLng = params.length;

    const sql = `
      SELECT
        j.id, j.public_slug, j.status, j.org_id, j.hiring_org_id, j.agency_grant_id,
        j.live_version_id, j.first_published_at, j.expires_at, j.last_reconfirmed_at,
        jv.version_no, jv.role_id, jv.title, jv.title_hi, jv.description, jv.description_hi,
        jv.work_mode, jv.employment_type, jv.min_exp_months, jv.max_exp_months, jv.min_qualification,
        jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period, jv.pay_basis, jv.pay_employer_declared,
        jv.currency, jv.incentive_details, jv.shift_details, jv.shift_type, jv.weekly_offs,
        jv.travel_expectations, jv.openings, jv.apply_mode, jv.screening_required,
        rt.slug AS role_slug, rt.label_en AS role_label_en, rt.label_hi AS role_label_hi,
        ho.display_name AS hiring_org_name, ho.slug AS hiring_org_slug, ho.status AS hiring_org_status,
        ho.verification_scope AS hiring_org_verification_scope, ho.verified_at AS hiring_org_verified_at,
        po.display_name AS posting_org_name, po.type AS posting_org_type,
        EXISTS (
          SELECT 1 FROM promotions pr
          WHERE pr.job_id = j.id AND pr.status = 'ACTIVE' AND pr.starts_at <= NOW() AND pr.ends_at > NOW()
        ) AS is_sponsored,
        (
          SELECT json_agg(json_build_object(
            'site_id', js.id,
            'branch_id', b.id,
            'label', b.label,
            'public_landmark', COALESCE(js.public_location_override, b.public_landmark),
            'city_name', c.name,
            'city_name_hi', c.name_hi,
            'city_slug', c.slug,
            'locality_name', l.name,
            'locality_name_hi', l.name_hi,
            'locality_slug', l.slug,
            'distance_km', ROUND(CAST(haversine_km($${pLat}::double precision, $${pLng}::double precision, b.latitude, b.longitude) AS numeric), 1)
          ))
          FROM job_sites js
          JOIN branches b ON b.id = js.branch_id
          JOIN cities c ON c.id = b.city_id
          LEFT JOIN localities l ON l.id = b.locality_id
          WHERE js.job_version_id = jv.id
        ) AS sites,
        (
          SELECT COALESCE(ARRAY_AGG(sk.skill_id), ARRAY[]::uuid[])
          FROM job_skills sk WHERE sk.job_version_id = jv.id
        ) AS skill_ids,
        (
          SELECT MIN(haversine_km($${pLat}::double precision, $${pLng}::double precision, b.latitude, b.longitude))
          FROM job_sites js JOIN branches b ON b.id = js.branch_id
          WHERE js.job_version_id = jv.id
        ) AS min_distance_km
      FROM jobs j
      JOIN job_versions jv ON jv.id = j.live_version_id
      JOIN role_titles rt ON rt.id = jv.role_id
      JOIN organizations ho ON ho.id = j.hiring_org_id
      JOIN organizations po ON po.id = j.org_id
      WHERE ${where.join(' AND ')}
      ORDER BY j.first_published_at DESC
      LIMIT ${limit}
    `;

    let rows = await this.db.many<any>(sql, params);

    // Apply radius_km filter if reference coordinates exist
    if (filters.radius_km && refLat != null && refLng != null) {
      const maxKm = Number(filters.radius_km);
      rows = rows.filter((r) => r.min_distance_km == null || Number(r.min_distance_km) <= maxKm);
    }

    // Score & attach Commute/Shift Fit (D2) and Job Fit Explanation (D6)
    const enriched = rows.map((row) => {
      const distKm = row.min_distance_km != null ? Math.round(Number(row.min_distance_km) * 10) / 10 : null;
      const estMins = estimateCommuteMinutes(distKm);

      const reasons: string[] = [];
      const missingFacts: string[] = [];
      let weightedSum = 0;
      let weightTotal = 0;

      // Relevance (35%)
      if (queryTerm) {
        weightTotal += 35;
        const textMatch =
          row.title.toLowerCase().includes(queryTerm.toLowerCase()) ||
          row.title_hi.includes(queryTerm) ||
          matchedRoleIds.includes(row.role_id);
        weightedSum += textMatch ? 35 : 20;
        if (textMatch) reasons.push(`Matches search "${queryTerm}"`);
      }

      // Skills (20%)
      const jobSkills: string[] = row.skill_ids || [];
      if (candidateCtx && jobSkills.length > 0) {
        weightTotal += 20;
        const matched = jobSkills.filter((id) => candidateCtx!.skillIds.has(id)).length;
        const ratio = matched / jobSkills.length;
        weightedSum += 20 * ratio;
        if (matched > 0) reasons.push(`${matched}/${jobSkills.length} listed skills match your profile`);
        else missingFacts.push('None of the listed skills are on your profile yet');
      } else if (!candidateCtx) {
        missingFacts.push('Sign in and add skills to see personalized skill match');
      }

      // Locality / Commute (15%)
      if (distKm != null) {
        weightTotal += 15;
        const maxMins = candidateCtx?.maxCommuteMinutes ?? 45;
        const commuteFit = estMins! <= maxMins;
        weightedSum += commuteFit ? 15 : Math.max(4, 15 - (estMins! - maxMins) * 0.25);
        reasons.push(
          commuteFit
            ? `~${distKm} km (~${estMins} min estimate) from ${refLocalityName || 'your locality'}`
            : `~${distKm} km (~${estMins} min estimate, above your ${maxMins} min preference)`,
        );
      } else {
        missingFacts.push('Select your starting locality for commute distance estimate');
      }

      // Pay overlap (10%)
      if (row.fixed_pay_max_minor != null && candidateCtx?.salaryFloorMinor != null && row.pay_period === candidateCtx.salaryPeriod) {
        weightTotal += 10;
        const meetsFloor = Number(row.fixed_pay_max_minor) >= candidateCtx.salaryFloorMinor;
        weightedSum += meetsFloor ? 10 : 3;
        if (meetsFloor) reasons.push('Fixed pay range meets your minimum salary preference');
      }

      // Shift fit (10%)
      if (candidateCtx && candidateCtx.shiftPrefs.length > 0) {
        weightTotal += 10;
        const shiftMatch = candidateCtx.shiftPrefs.includes(row.shift_type);
        weightedSum += shiftMatch ? 10 : 3;
        if (shiftMatch) reasons.push(`${row.shift_type} shift matches your availability`);
      }

      // Freshness (10%)
      weightTotal += 10;
      const reconfirmAgeDays = row.last_reconfirmed_at
        ? (Date.now() - new Date(row.last_reconfirmed_at).getTime()) / (1000 * 3600 * 24)
        : 30;
      const freshScore = reconfirmAgeDays <= 7 ? 10 : reconfirmAgeDays <= 14 ? 7 : 4;
      weightedSum += freshScore;
      if (reconfirmAgeDays <= 7) reasons.push('Employer reconfirmed vacancy recently');

      const fitScore = weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 100) : 70;

      return {
        ...row,
        posted_by_agency: row.org_id !== row.hiring_org_id,
        commute_fit: {
          distance_km: distKm,
          estimated_minutes: estMins,
          from_locality: refLocalityName,
          estimate_label: 'Locality distance estimate (approximate; optional directions provider not configured)',
          shift_matches_preference: candidateCtx ? candidateCtx.shiftPrefs.includes(row.shift_type) : null,
        },
        fit_explanation: {
          score_pct: fitScore,
          reasons,
          missing_facts: missingFacts,
        },
      };
    });

    // Sort
    const sort = filters.sort || 'relevance';
    enriched.sort((a, b) => {
      if (sort === 'freshness') {
        return new Date(b.last_reconfirmed_at || b.first_published_at).getTime() -
          new Date(a.last_reconfirmed_at || a.first_published_at).getTime();
      }
      if (sort === 'pay') {
        return Number(b.fixed_pay_max_minor || 0) - Number(a.fixed_pay_max_minor || 0);
      }
      if (sort === 'distance') {
        return (a.commute_fit.distance_km ?? 9999) - (b.commute_fit.distance_km ?? 9999);
      }
      // Sponsored listings still clearly labeled and prioritized gently only among relevant matches
      return (b.fit_explanation.score_pct + (b.is_sponsored ? 5 : 0)) - (a.fit_explanation.score_pct + (a.is_sponsored ? 5 : 0));
    });

    // Decode optional cursor pagination
    let offset = 0;
    if (filters.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(filters.cursor, 'base64url').toString('utf8'));
        if (typeof decoded?.offset === 'number' && decoded.offset >= 0) {
          offset = Math.floor(decoded.offset);
        }
      } catch {
        offset = 0;
      }
    }

    const total = enriched.length;
    const pageSlice = enriched.slice(offset, offset + limit);
    const hasMore = offset + limit < total;
    const nextCursor = hasMore
      ? Buffer.from(JSON.stringify({ offset: offset + limit })).toString('base64url')
      : null;

    const finalItems = filters.compact
      ? pageSlice.map((item) => ({
          id: item.id,
          public_slug: item.public_slug,
          version_id: item.version_id,
          version_no: item.version_no,
          status: item.status,
          title: item.title,
          title_hi: item.title_hi,
          role_slug: item.role_slug,
          role_label_en: item.role_label_en,
          role_label_hi: item.role_label_hi,
          hiring_org_id: item.hiring_org_id,
          hiring_org_name: item.hiring_org_name,
          hiring_org_slug: item.hiring_org_slug,
          hiring_org_status: item.hiring_org_status,
          posted_by_agency: item.posted_by_agency,
          posting_org_name: item.posting_org_name,
          fixed_pay_min_minor: item.fixed_pay_min_minor,
          fixed_pay_max_minor: item.fixed_pay_max_minor,
          pay_period: item.pay_period,
          pay_basis: item.pay_basis,
          pay_employer_declared: item.pay_employer_declared,
          incentive_details: item.incentive_details,
          shift_type: item.shift_type,
          shift_details: item.shift_details,
          weekly_offs: item.weekly_offs,
          work_mode: item.work_mode,
          employment_type: item.employment_type,
          apply_mode: item.apply_mode,
          openings: item.openings,
          is_sponsored: item.is_sponsored,
          first_published_at: item.first_published_at,
          last_reconfirmed_at: item.last_reconfirmed_at,
          expires_at: item.expires_at,
          primary_site: item.primary_site,
          commute_fit: item.commute_fit,
          fit_explanation: item.fit_explanation,
        }))
      : pageSlice;

    return {
      engine: this.engineName,
      total,
      has_more: hasMore,
      next_cursor: nextCursor,
      items: finalItems,
    };
  }

  async getJobByIdOrSlug(idOrSlug: string, user: AuthUser | null) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
    if (isUuid) {
      const row = await this.db.oneOrNull<{ public_slug: string }>(
        `SELECT public_slug FROM jobs WHERE id = $1`,
        [idOrSlug],
      );
      if (!row) {
        throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job listing not found or unavailable.' });
      }
      return this.getJobBySlug(row.public_slug, user);
    }
    return this.getJobBySlug(idOrSlug, user);
  }

  private isIndexableJob(job: {
    title: string;
    title_hi?: string;
    hiring_org_name: string;
    hiring_org_legal_name: string;
    posting_org_name: string;
    public_slug: string;
    demo_brand?: boolean;
  }) {
    return !job.demo_brand &&
      !/(?:^|-)demo(?:-|$)/i.test(job.public_slug) &&
      ![job.title, job.title_hi, job.hiring_org_name, job.hiring_org_legal_name, job.posting_org_name]
        .some((value) => /(?:\[demo\]|\(demo\))\s*$/i.test(value ?? ''));
  }

  async getIndexableJobs() {
    const rows = await this.db.many<any>(
      `SELECT j.public_slug, v.title, v.title_hi, h.display_name AS hiring_org_name,
              h.legal_name AS hiring_org_legal_name, p.display_name AS posting_org_name,
              h.slug AS hiring_org_slug,
              COALESCE(b.published_json->>'is_demo_brand', 'false') = 'true' AS demo_brand,
              GREATEST(j.updated_at, v.updated_at, h.updated_at,
                CASE WHEN v.use_company_branding THEN b.published_at END) AS last_modified
       FROM jobs j
       JOIN job_versions v ON v.id = j.live_version_id
       JOIN organizations h ON h.id = j.hiring_org_id
       JOIN organizations p ON p.id = j.org_id
       LEFT JOIN organization_brands b ON b.org_id = h.id
       WHERE j.status = 'PUBLISHED'
         AND j.first_published_at IS NOT NULL
         AND (j.expires_at IS NULL OR j.expires_at > NOW())
         AND (v.work_mode = 'REMOTE' OR EXISTS (
           SELECT 1 FROM job_sites s WHERE s.job_version_id = v.id
         ))
       ORDER BY j.public_slug`,
    );
    return {
      items: rows.filter((job) => this.isIndexableJob(job)).map((job) => ({
        slug: job.public_slug,
        company_slug: job.hiring_org_slug,
        last_modified: job.last_modified,
      })),
    };
  }

  async getJobBySlug(slug: string, user: AuthUser | null) {
    const job = await this.db.oneOrNull<any>(
      `SELECT
         j.*,
         jv.id AS version_id, jv.version_no, jv.role_id, jv.title, jv.title_hi,
         jv.description, jv.description_hi, jv.work_mode, jv.employment_type,
         jv.min_exp_months, jv.max_exp_months, jv.min_qualification,
         jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period, jv.pay_basis,
         jv.pay_employer_declared, jv.currency, jv.incentive_details, jv.shift_details,
         jv.shift_type, jv.weekly_offs, jv.travel_expectations, jv.openings,
         jv.apply_mode, jv.screening_required, jv.published_at,
         jv.use_company_branding, jv.brand_intro, jv.brand_intro_hi, jv.selected_brand_project_ids,
         rt.slug AS role_slug, rt.label_en AS role_label_en, rt.label_hi AS role_label_hi,
         ho.display_name AS hiring_org_name, ho.legal_name AS hiring_org_legal_name,
         ho.slug AS hiring_org_slug, ho.status AS hiring_org_status,
         ho.verification_scope AS hiring_org_verification_scope, ho.verified_at AS hiring_org_verified_at,
         ho.overview AS hiring_org_overview, ho.overview_hi AS hiring_org_overview_hi,
         po.display_name AS posting_org_name, po.type AS posting_org_type,
         ob.published_json AS brand_published_json,
         ob.published_version AS brand_published_version,
         ob.published_at AS brand_published_at,
         (
           j.agency_grant_id IS NULL
           OR (ag.id IS NOT NULL AND ag.revoked_at IS NULL AND ag.expires_at > NOW())
         ) AS agency_grant_active
       FROM jobs j
       JOIN job_versions jv ON jv.id = COALESCE(j.live_version_id, (SELECT id FROM job_versions WHERE job_id = j.id ORDER BY version_no DESC LIMIT 1))
       JOIN role_titles rt ON rt.id = jv.role_id
       JOIN organizations ho ON ho.id = j.hiring_org_id
       JOIN organizations po ON po.id = j.org_id
       LEFT JOIN organization_brands ob ON ob.org_id = j.hiring_org_id
       LEFT JOIN agency_grants ag ON ag.id = j.agency_grant_id
       WHERE j.public_slug = $1`,
      [slug],
    );

    if (!job || job.status === 'SUSPENDED' || job.status === 'DRAFT' || job.status === 'REJECTED') {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job listing not found or unavailable.' });
    }

    const [sites, skills, screeningQuestions, existingApp, openSlots, relatedJobs] = await Promise.all([
      this.db.many(
        `SELECT js.id AS site_id, js.openings, b.id AS branch_id, b.label,
                COALESCE(js.public_location_override, b.public_landmark) AS public_landmark,
                b.latitude, b.longitude,
                c.name AS city_name, c.name_hi AS city_name_hi, c.slug AS city_slug,
                l.name AS locality_name, l.name_hi AS locality_name_hi, l.slug AS locality_slug
         FROM job_sites js
         JOIN branches b ON b.id = js.branch_id
         JOIN cities c ON c.id = b.city_id
         LEFT JOIN localities l ON l.id = b.locality_id
         WHERE js.job_version_id = $1`,
        [job.version_id],
      ),
      this.db.many(
        `SELECT s.id, s.normalized_name, s.label_en, s.label_hi, js.requirement
         FROM job_skills js JOIN skills s ON s.id = js.skill_id
         WHERE js.job_version_id = $1`,
        [job.version_id],
      ),
      this.db.many(
        `SELECT id, label, label_hi, kind, options_json, required, position
         FROM screening_questions WHERE job_version_id = $1 ORDER BY position ASC`,
        [job.version_id],
      ),
      user
        ? this.db.oneOrNull(
            `SELECT id, status, applied_job_version_id, submitted_at FROM applications WHERE job_id = $1 AND candidate_id = $2`,
            [job.id, user.id],
          )
        : Promise.resolve(null),
      this.db.many(
        `SELECT s.id, s.start_at, s.end_at, s.timezone, s.capacity, s.mode, s.venue_summary, s.landmark, s.accessibility_notes, s.status,
                (SELECT COUNT(*)::int FROM interview_bookings ib WHERE ib.slot_id = s.id AND ib.status IN ('REQUESTED','SCHEDULED','CONFIRMED')) AS booked_count
         FROM interview_slots s
         WHERE s.job_id = $1 AND s.status = 'OPEN' AND s.start_at > NOW()
         ORDER BY s.start_at ASC`,
        [job.id],
      ),
      this.db.many(
        `SELECT j.id, j.public_slug, jv.title, jv.title_hi,
                jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period,
                jv.work_mode, jv.shift_type, jv.shift_details, jv.openings,
                ho.display_name AS hiring_org_name,
                (
                  SELECT c.name
                  FROM job_sites js
                  JOIN branches b ON b.id = js.branch_id
                  JOIN cities c ON c.id = b.city_id
                  WHERE js.job_version_id = jv.id
                  LIMIT 1
                ) AS primary_city,
                (
                  SELECT l.name
                  FROM job_sites js
                  JOIN branches b ON b.id = js.branch_id
                  LEFT JOIN localities l ON l.id = b.locality_id
                  WHERE js.job_version_id = jv.id
                  LIMIT 1
                ) AS primary_locality
         FROM jobs j
         JOIN job_versions jv ON jv.id = j.live_version_id
         JOIN organizations ho ON ho.id = j.hiring_org_id
         WHERE j.hiring_org_id = $2
           AND j.id <> $1
           AND j.status = 'PUBLISHED'
           AND j.live_version_id IS NOT NULL
           AND (j.expires_at IS NULL OR j.expires_at > NOW())
           AND ho.status = 'VERIFIED'
           AND (
             j.agency_grant_id IS NULL
             OR EXISTS (
               SELECT 1 FROM agency_grants ag
               WHERE ag.id = j.agency_grant_id
                 AND ag.revoked_at IS NULL
                 AND ag.expires_at > NOW()
             )
           )
         ORDER BY j.first_published_at DESC
         LIMIT 4`,
        [job.id, job.hiring_org_id],
      ),
    ]);

    const isExpired = job.expires_at ? new Date(job.expires_at).getTime() <= Date.now() : false;
    const isOpenForApply = job.status === 'PUBLISHED' && !isExpired;
    const agencyGrantActive = Boolean(job.agency_grant_active);

    const brandMeta = {
      published_version: job.brand_published_version,
      published_at: job.brand_published_at,
    };
    const publishedBrandForOrg =
      agencyGrantActive && job.brand_published_json
        ? buildPublicBrandView(job.brand_published_json, brandMeta)
        : null;
    const selectedIds = Array.isArray(job.selected_brand_project_ids) ? job.selected_brand_project_ids : [];
    const companyBrand =
      job.use_company_branding && agencyGrantActive && job.brand_published_json
        ? buildPublicBrandView(job.brand_published_json, brandMeta, selectedIds)
        : null;

    // Strip raw internal brand join columns before returning explicit public fields
    const {
      brand_published_json: _rawBrandJson,
      brand_published_version: _rawBrandVer,
      brand_published_at: _rawBrandAt,
      agency_grant_active: _rawGrantActive,
      ...publicJobFields
    } = job;

    // Optional commute estimate for signed-in candidate
    let commuteFit: any = null;
    if (user && sites.length > 0 && sites[0].latitude != null) {
      const pref = await this.db.oneOrNull<any>(
        `SELECT p.max_commute_minutes, p.shift_preferences, l.name AS locality_name,
                haversine_km(l.latitude, l.longitude, $2, $3) AS dist_km
         FROM candidate_preferences p
         LEFT JOIN localities l ON l.id = p.start_locality_id
         WHERE p.user_id = $1`,
        [user.id, sites[0].latitude, sites[0].longitude],
      );
      if (pref?.dist_km != null) {
        const dKm = Math.round(Number(pref.dist_km) * 10) / 10;
        commuteFit = {
          distance_km: dKm,
          estimated_minutes: estimateCommuteMinutes(dKm),
          from_locality: pref.locality_name,
          max_commute_minutes: pref.max_commute_minutes,
          shift_matches_preference: (pref.shift_preferences || []).includes(job.shift_type),
          estimate_label: 'Locality distance estimate',
        };
      }
    }

    return {
      job: {
        ...publicJobFields,
        use_company_branding: Boolean(job.use_company_branding),
        brand_intro: job.brand_intro || '',
        brand_intro_hi: job.brand_intro_hi || '',
        selected_brand_project_ids: selectedIds,
        hiring_org_logo_url: publishedBrandForOrg?.logo_url || null,
        posted_by_agency: job.org_id !== job.hiring_org_id,
        is_expired: isExpired,
        search_indexable: isOpenForApply && Boolean(job.first_published_at) &&
          (job.work_mode === 'REMOTE' || sites.length > 0) &&
          this.isIndexableJob({ ...job, demo_brand: job.brand_published_json?.is_demo_brand === true }),
        can_apply: isOpenForApply && !existingApp,
      },
      company_brand: companyBrand,
      sites,
      skills,
      screening_questions: screeningQuestions,
      my_application: existingApp,
      upcoming_interview_slots: openSlots,
      commute_fit: commuteFit,
      related_jobs: relatedJobs,
    };
  }
}
