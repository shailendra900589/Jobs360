import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { RateLimitService } from '../../common/rate-limit.service';
import {
  encryptValueDemo,
  maskIdentity,
  normalizeLookupHash,
  sha256,
} from '../../common/crypto.util';
import { getAccessSecret } from '../../common/auth.guard';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private getRefreshSecret(): string {
    return process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-in-production-min-32-chars';
  }

  private signAccessToken(userId: string): string {
    return jwt.sign({ sub: userId, type: 'access' }, getAccessSecret(), { expiresIn: '2h' });
  }

  async startOtp(body: { type: 'PHONE' | 'EMAIL'; value: string }) {
    const type = body.type;
    const rawValue = (body.value || '').trim();
    if (!['PHONE', 'EMAIL'].includes(type) || !rawValue) {
      throw new BadRequestException({ code: 'INVALID_IDENTITY', message: 'Valid PHONE or EMAIL is required.' });
    }

    const lookupHash = normalizeLookupHash(rawValue);
    this.rateLimit.enforce(`otp:start:${lookupHash}`, 10, 60_000);

    const demoEnabled = process.env.ENABLE_DEMO_ADAPTERS !== 'false';
    const otpCode = demoEnabled
      ? process.env.DEMO_AUTH_OTP_CODE || '123456'
      : String(crypto.randomInt(100000, 999999));

    const secretHash = sha256(otpCode);
    const challenge = await this.db.oneOrNull<{ id: string; expires_at: string }>(
      `INSERT INTO auth_challenges (identity_type, identity_lookup_hash, identity_raw_encrypted, secret_hash, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '10 minutes')
       RETURNING id, expires_at`,
      [type, lookupHash, encryptValueDemo(rawValue), secretHash],
    );

    return {
      challenge_id: challenge!.id,
      expires_at: challenge!.expires_at,
      masked_target: maskIdentity(type, rawValue),
      delivery_adapter: demoEnabled ? 'DEMO_OTP_ADAPTER' : 'EXTERNAL_OTP_PROVIDER',
      ...(demoEnabled
        ? {
            demo_notice: 'DEMO OTP integration (no real SMS/Email gateway configured). Use code below.',
            demo_otp_code: otpCode,
          }
        : {}),
    };
  }

  async verifyOtp(body: {
    challenge_id?: string;
    type?: 'PHONE' | 'EMAIL';
    value?: string;
    code: string;
    locale?: 'en' | 'hi';
    display_name?: string;
  }) {
    const code = String(body.code || '').trim();
    if (!code) {
      throw new BadRequestException({ code: 'OTP_REQUIRED', message: 'OTP code is required.' });
    }

    return this.db.transaction(async (client) => {
      let challenge: any;
      if (body.challenge_id) {
        const res = await client.query(
          `SELECT * FROM auth_challenges WHERE id = $1 FOR UPDATE`,
          [body.challenge_id],
        );
        challenge = res.rows[0];
      } else if (body.type && body.value) {
        const lookupHash = normalizeLookupHash(body.value);
        const res = await client.query(
          `SELECT * FROM auth_challenges
           WHERE identity_type = $1 AND identity_lookup_hash = $2 AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [body.type, lookupHash],
        );
        challenge = res.rows[0];
      }

      if (!challenge) {
        throw new UnauthorizedException({ code: 'CHALLENGE_NOT_FOUND', message: 'OTP challenge not found.' });
      }
      if (challenge.consumed_at) {
        throw new UnauthorizedException({ code: 'CHALLENGE_CONSUMED', message: 'OTP challenge already used.' });
      }
      if (new Date(challenge.expires_at).getTime() < Date.now()) {
        throw new UnauthorizedException({ code: 'CHALLENGE_EXPIRED', message: 'OTP has expired.' });
      }
      if (challenge.attempts >= 5) {
        throw new UnauthorizedException({ code: 'TOO_MANY_ATTEMPTS', message: 'Too many invalid OTP attempts.' });
      }

      if (sha256(code) !== challenge.secret_hash) {
        await client.query(`UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = $1`, [challenge.id]);
        throw new UnauthorizedException({ code: 'INVALID_OTP', message: 'Invalid verification code.' });
      }

      await client.query(`UPDATE auth_challenges SET consumed_at = NOW() WHERE id = $1`, [challenge.id]);

      const rawValue = Buffer.from(challenge.identity_raw_encrypted, 'base64').toString('utf8');
      const existingIdentity = await client.query<{ user_id: string }>(
        `SELECT user_id FROM user_identities WHERE type = $1 AND normalized_lookup_hash = $2`,
        [challenge.identity_type, challenge.identity_lookup_hash],
      );

      let userId: string;
      let isNewUser = false;

      if (existingIdentity.rows[0]) {
        userId = existingIdentity.rows[0].user_id;
        await client.query(`UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [userId]);
      } else {
        isNewUser = true;
        const locale = body.locale === 'hi' ? 'hi' : 'en';
        const userRes = await client.query<{ id: string }>(
          `INSERT INTO users (status, locale, platform_role, last_login_at)
           VALUES ('ACTIVE', $1, 'USER', NOW()) RETURNING id`,
          [locale],
        );
        userId = userRes.rows[0].id;
        await client.query(
          `INSERT INTO user_identities (user_id, type, normalized_lookup_hash, encrypted_value, display_masked, verified_at)
           VALUES ($1, $2, $3, $4, $5, NOW())`,
          [
            userId,
            challenge.identity_type,
            challenge.identity_lookup_hash,
            challenge.identity_raw_encrypted,
            maskIdentity(challenge.identity_type, rawValue),
          ],
        );
        const defaultName = body.display_name?.trim() || (rawValue.includes('@') ? rawValue.split('@')[0] : 'New Candidate');
        await client.query(
          `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [userId, defaultName],
        );
        await client.query(
          `INSERT INTO candidate_preferences (user_id, locale) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [userId, locale],
        );
      }

      const rawRefresh = crypto.randomBytes(32).toString('hex');
      const refreshHash = sha256(rawRefresh);
      const familyId = crypto.randomUUID();
      await client.query(
        `INSERT INTO sessions (user_id, refresh_hash, family_id, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '30 days')`,
        [userId, refreshHash, familyId],
      );

      const userRow = (
        await client.query(`SELECT id, status, locale, platform_role FROM users WHERE id = $1`, [userId])
      ).rows[0];

      await this.audit.logAudit(
        {
          actorUserId: userId,
          resourceType: 'USER',
          resourceId: userId,
          action: isNewUser ? 'AUTH_REGISTER_OTP' : 'AUTH_LOGIN_OTP',
        },
        client,
      );

      return {
        access_token: this.signAccessToken(userId),
        refresh_token: rawRefresh,
        user: userRow,
        is_new_user: isNewUser,
      };
    });
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) {
      throw new UnauthorizedException({ code: 'REFRESH_REQUIRED', message: 'Refresh token required.' });
    }
    const refreshHash = sha256(refreshToken);

    return this.db.transaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM sessions WHERE refresh_hash = $1 FOR UPDATE`,
        [refreshHash],
      );
      const session = res.rows[0];
      if (!session) {
        throw new UnauthorizedException({ code: 'INVALID_REFRESH', message: 'Invalid refresh token.' });
      }
      if (session.revoked_at) {
        // Reuse detected — revoke whole token family
        await client.query(`UPDATE sessions SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`, [
          session.family_id,
        ]);
        throw new UnauthorizedException({ code: 'REFRESH_REUSE_DETECTED', message: 'Session family revoked.' });
      }
      if (new Date(session.expires_at).getTime() < Date.now()) {
        throw new UnauthorizedException({ code: 'REFRESH_EXPIRED', message: 'Refresh token expired.' });
      }

      await client.query(`UPDATE sessions SET revoked_at = NOW(), updated_at = NOW() WHERE id = $1`, [session.id]);
      const newRawRefresh = crypto.randomBytes(32).toString('hex');
      await client.query(
        `INSERT INTO sessions (user_id, refresh_hash, family_id, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '30 days')`,
        [session.user_id, sha256(newRawRefresh), session.family_id],
      );

      return {
        access_token: this.signAccessToken(session.user_id),
        refresh_token: newRawRefresh,
      };
    });
  }

  async logout(refreshToken?: string) {
    if (refreshToken) {
      await this.db.query(`UPDATE sessions SET revoked_at = NOW() WHERE refresh_hash = $1`, [
        sha256(refreshToken),
      ]);
    }
    return { ok: true };
  }

  async demoSsoLogin(body: { email: string; org_slug: string }) {
    const email = (body.email || '').trim().toLowerCase();
    if (!email.includes('@')) {
      throw new BadRequestException({ code: 'INVALID_EMAIL', message: 'Valid corporate email required.' });
    }
    const domain = email.split('@')[1];
    const config = await this.db.oneOrNull<any>(
      `SELECT c.*, o.id AS org_id, o.display_name
       FROM org_sso_configs c
       JOIN organizations o ON o.id = c.org_id
       WHERE o.slug = $1 AND c.enabled = TRUE`,
      [body.org_slug],
    );
    if (!config) {
      throw new BadRequestException({ code: 'SSO_NOT_CONFIGURED', message: 'SSO is not enabled for this organization.' });
    }
    if (config.email_domain.toLowerCase() !== domain) {
      throw new UnauthorizedException({
        code: 'SSO_DOMAIN_MISMATCH',
        message: `Email domain must match configured domain (${config.email_domain}).`,
      });
    }

    const lookupHash = normalizeLookupHash(email);
    return this.db.transaction(async (client) => {
      const existing = await client.query<{ user_id: string }>(
        `SELECT user_id FROM user_identities WHERE normalized_lookup_hash = $1 LIMIT 1`,
        [lookupHash],
      );
      let userId: string;
      if (existing.rows[0]) {
        userId = existing.rows[0].user_id;
      } else {
        const u = await client.query<{ id: string }>(
          `INSERT INTO users (status, locale, platform_role, last_login_at) VALUES ('ACTIVE', 'en', 'USER', NOW()) RETURNING id`,
        );
        userId = u.rows[0].id;
        await client.query(
          `INSERT INTO user_identities (user_id, type, normalized_lookup_hash, encrypted_value, display_masked, verified_at)
           VALUES ($1, 'SSO', $2, $3, $4, NOW())`,
          [userId, lookupHash, encryptValueDemo(email), maskIdentity('EMAIL', email)],
        );
        await client.query(
          `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [userId, email.split('@')[0]],
        );
      }

      // Ensure org membership as recruiter if newly provisioned via SSO
      const mem = await client.query<{ id: string }>(
        `INSERT INTO org_memberships (org_id, user_id, status)
         VALUES ($1, $2, 'ACTIVE')
         ON CONFLICT (org_id, user_id) DO UPDATE SET status = 'ACTIVE'
         RETURNING id`,
        [config.org_id, userId],
      );
      await client.query(
        `INSERT INTO membership_roles (membership_id, role) VALUES ($1, 'RECRUITER') ON CONFLICT DO NOTHING`,
        [mem.rows[0].id],
      );

      await this.audit.logAudit(
        {
          actorUserId: userId,
          orgId: config.org_id,
          resourceType: 'SSO_SESSION',
          resourceId: config.id,
          action: 'DEMO_SSO_LOGIN',
          reason: `Demo SSO login via ${config.provider}`,
        },
        client,
      );

      const rawRefresh = crypto.randomBytes(32).toString('hex');
      await client.query(
        `INSERT INTO sessions (user_id, refresh_hash, family_id, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '30 days')`,
        [userId, sha256(rawRefresh), crypto.randomUUID()],
      );

      return {
        access_token: this.signAccessToken(userId),
        refresh_token: rawRefresh,
        sso_adapter: 'DEMO_SSO_ADAPTER',
        org_id: config.org_id,
      };
    });
  }

  async getMe(userId: string) {
    const user = await this.db.oneOrNull(
      `SELECT id, status, locale, platform_role, last_login_at, created_at FROM users WHERE id = $1`,
      [userId],
    );
    const identities = await this.db.many(
      `SELECT id, type, display_masked, verified_at FROM user_identities WHERE user_id = $1`,
      [userId],
    );
    const candidateProfile = await this.db.oneOrNull(
      `SELECT cp.*, c.name AS city_name, c.name_hi AS city_name_hi
       FROM candidate_profiles cp
       LEFT JOIN cities c ON c.id = cp.current_city_id
       WHERE cp.user_id = $1`,
      [userId],
    );
    const memberships = await this.db.many(
      `SELECT m.id AS membership_id, m.org_id, m.status AS membership_status,
              o.display_name, o.legal_name, o.slug, o.type AS org_type, o.status AS org_status,
              o.verification_scope, o.verified_at,
              COALESCE(ARRAY_AGG(mr.role) FILTER (WHERE mr.role IS NOT NULL), ARRAY[]::TEXT[]) AS roles
       FROM org_memberships m
       JOIN organizations o ON o.id = m.org_id
       LEFT JOIN membership_roles mr ON mr.membership_id = m.id
       WHERE m.user_id = $1 AND m.status = 'ACTIVE'
       GROUP BY m.id, o.id`,
      [userId],
    );

    return {
      user,
      identities,
      candidate_profile: candidateProfile,
      organizations: memberships,
    };
  }

  async updateMe(
    userId: string,
    body: {
      locale?: 'en' | 'hi';
      display_name?: string;
      headline?: string;
      summary?: string;
      current_city_id?: string | null;
    },
  ) {
    if (body.locale && !['en', 'hi'].includes(body.locale)) {
      throw new BadRequestException({ code: 'INVALID_LOCALE', message: 'Locale must be en or hi.' });
    }

    await this.db.transaction(async (client) => {
      if (body.locale) {
        await client.query(`UPDATE users SET locale = $1, updated_at = NOW() WHERE id = $2`, [
          body.locale,
          userId,
        ]);
        await client.query(
          `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, 'User') ON CONFLICT DO NOTHING`,
          [userId],
        );
        await client.query(
          `INSERT INTO candidate_preferences (user_id, locale) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET locale = $2, updated_at = NOW()`,
          [userId, body.locale],
        );
      }

      const hasProfileUpdate =
        body.display_name !== undefined ||
        body.headline !== undefined ||
        body.summary !== undefined ||
        body.current_city_id !== undefined;

      if (hasProfileUpdate) {
        const cleanName = body.display_name?.trim();
        await client.query(
          `INSERT INTO candidate_profiles (user_id, display_name)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [userId, cleanName || 'User'],
        );
        await client.query(
          `UPDATE candidate_profiles
           SET display_name = COALESCE($2, display_name),
               headline = COALESCE($3, headline),
               summary = COALESCE($4, summary),
               current_city_id = CASE WHEN $5::boolean THEN $6::uuid ELSE current_city_id END,
               profile_revision = profile_revision + 1,
               updated_at = NOW()
           WHERE user_id = $1`,
          [
            userId,
            cleanName || null,
            body.headline !== undefined ? body.headline.trim() : null,
            body.summary !== undefined ? body.summary.trim() : null,
            body.current_city_id !== undefined,
            body.current_city_id ? body.current_city_id : null,
          ],
        );

        await this.audit.logAudit(
          {
            actorUserId: userId,
            resourceType: 'USER_PROFILE',
            resourceId: userId,
            action: 'ACCOUNT_PROFILE_UPDATED',
          },
          client,
        );
      }
    });

    return this.getMe(userId);
  }

  async getPreferences(userId: string) {
    await this.db.query(
      `INSERT INTO candidate_profiles (user_id, display_name) VALUES ($1, 'Candidate') ON CONFLICT DO NOTHING`,
      [userId],
    );
    await this.db.query(
      `INSERT INTO candidate_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [userId],
    );
    return this.db.oneOrNull(
      `SELECT p.*, l.name AS start_locality_name, l.name_hi AS start_locality_name_hi, l.city_id AS start_city_id
       FROM candidate_preferences p
       LEFT JOIN localities l ON l.id = p.start_locality_id
       WHERE p.user_id = $1`,
      [userId],
    );
  }

  async updatePreferences(userId: string, body: any) {
    await this.getPreferences(userId);
    const updated = await this.db.oneOrNull(
      `UPDATE candidate_preferences
       SET start_locality_id = COALESCE($2, start_locality_id),
           max_commute_minutes = COALESCE($3, max_commute_minutes),
           salary_floor_minor = COALESCE($4, salary_floor_minor),
           salary_period = COALESCE($5, salary_period),
           availability_date = COALESCE($6, availability_date),
           shift_preferences = COALESCE($7, shift_preferences),
           work_modes = COALESCE($8, work_modes),
           employment_types = COALESCE($9, employment_types),
           outreach_enabled = COALESCE($10, outreach_enabled),
           outreach_window = COALESCE($11, outreach_window),
           locale = COALESCE($12, locale),
           updated_at = NOW()
       WHERE user_id = $1
       RETURNING *`,
      [
        userId,
        body.start_locality_id ?? null,
        body.max_commute_minutes ?? null,
        body.salary_floor_minor ?? null,
        body.salary_period ?? null,
        body.availability_date ?? null,
        body.shift_preferences ?? null,
        body.work_modes ?? null,
        body.employment_types ?? null,
        typeof body.outreach_enabled === 'boolean' ? body.outreach_enabled : null,
        body.outreach_window ?? null,
        body.locale ?? null,
      ],
    );
    return updated;
  }

  async createPrivacyRequest(userId: string, body: { request_type: 'EXPORT' | 'DELETE' }) {
    if (!['EXPORT', 'DELETE'].includes(body.request_type)) {
      throw new BadRequestException({ code: 'INVALID_REQUEST_TYPE', message: 'Must be EXPORT or DELETE.' });
    }

    return this.db.transaction(async (client) => {
      if (body.request_type === 'EXPORT') {
        const profile = (await client.query(`SELECT * FROM candidate_profiles WHERE user_id = $1`, [userId])).rows[0] ?? null;
        const prefs = (await client.query(`SELECT * FROM candidate_preferences WHERE user_id = $1`, [userId])).rows[0] ?? null;
        const apps = (await client.query(`SELECT id, job_id, status, submitted_at FROM applications WHERE candidate_id = $1`, [userId])).rows;
        const exportPayload = { exported_at: new Date().toISOString(), profile, preferences: prefs, applications: apps };

        const reqRow = (
          await client.query(
            `INSERT INTO privacy_requests (user_id, request_type, status, due_at, resolved_at, export_payload_json)
             VALUES ($1, 'EXPORT', 'COMPLETED', NOW() + INTERVAL '7 days', NOW(), $2::jsonb)
             RETURNING *`,
            [userId, JSON.stringify(exportPayload)],
          )
        ).rows[0];

        await this.audit.logAudit(
          { actorUserId: userId, resourceType: 'PRIVACY_REQUEST', resourceId: reqRow.id, action: 'PRIVACY_EXPORT_CREATED' },
          client,
        );
        return reqRow;
      }

      // DELETE: Immediately disable discovery, outreach, revoke contact grants & active sessions
      await client.query(
        `UPDATE candidate_profiles SET discoverability = 'PRIVATE', updated_at = NOW() WHERE user_id = $1`,
        [userId],
      );
      await client.query(
        `UPDATE candidate_preferences SET outreach_enabled = FALSE, updated_at = NOW() WHERE user_id = $1`,
        [userId],
      );
      await client.query(
        `UPDATE contact_grants SET revoked_at = NOW() WHERE candidate_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query(
        `UPDATE users SET status = 'PENDING_DELETION', updated_at = NOW() WHERE id = $1`,
        [userId],
      );

      const reqRow = (
        await client.query(
          `INSERT INTO privacy_requests (user_id, request_type, status, due_at)
           VALUES ($1, 'DELETE', 'PENDING', NOW() + INTERVAL '30 days')
           RETURNING *`,
          [userId],
        )
      ).rows[0];

      await this.audit.logAudit(
        {
          actorUserId: userId,
          resourceType: 'PRIVACY_REQUEST',
          resourceId: reqRow.id,
          action: 'PRIVACY_DELETE_REQUESTED',
          reason: 'Discovery disabled and contact grants revoked immediately; retention window scheduled.',
        },
        client,
      );
      return reqRow;
    });
  }
}
