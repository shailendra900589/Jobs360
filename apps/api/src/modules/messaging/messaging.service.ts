import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import crypto from 'node:crypto';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { OrgAccessService } from '../../common/org-access.service';
import { RateLimitService } from '../../common/rate-limit.service';
import { AuthUser } from '../../common/auth.guard';

@Injectable()
export class MessagingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
  ) {}

  // Phase 2: Opt-in Talent Search (contact hidden by default, zero private coordinates, honors blocked_orgs & discoverability)
  async searchTalent(
    user: AuthUser,
    orgId: string,
    filters: { role?: string; skill?: string; city?: string; availability?: string },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    if (ctx.orgStatus !== 'VERIFIED') {
      throw new ForbiddenException({
        code: 'ORG_NOT_VERIFIED',
        message: 'Only verified organizations can search opted-in talent.',
      });
    }

    const params: any[] = [orgId];
    const where: string[] = [
      `u.status = 'ACTIVE'`,
      `cp.discoverability = 'OPT_IN_SEARCH'`,
      `COALESCE(pref.outreach_enabled, FALSE) = TRUE`,
      `NOT EXISTS (SELECT 1 FROM blocked_orgs bo WHERE bo.candidate_id = cp.user_id AND bo.org_id = $1)`,
    ];

    if (filters.city) {
      params.push(filters.city);
      where.push(`(c.slug = $${params.length} OR c.id::text = $${params.length} OR c.name ILIKE $${params.length})`);
    }
    if (filters.role) {
      params.push(filters.role);
      where.push(
        `EXISTS (SELECT 1 FROM candidate_desired_roles cdr JOIN role_titles rt ON rt.id = cdr.role_id WHERE cdr.candidate_id = cp.user_id AND (rt.slug = $${params.length} OR rt.id::text = $${params.length}))`,
      );
    }
    if (filters.skill) {
      params.push(`%${filters.skill}%`);
      where.push(
        `EXISTS (SELECT 1 FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id WHERE cs.candidate_id = cp.user_id AND (s.normalized_name ILIKE $${params.length} OR s.label_en ILIKE $${params.length}))`,
      );
    }

    const items = await this.db.many(
      `SELECT cp.user_id AS candidate_id, cp.display_name, cp.headline, cp.summary,
              cp.years_equivalent_months, c.name AS city_name, c.name_hi AS city_name_hi,
              pref.shift_preferences, pref.work_modes, pref.outreach_window, pref.availability_date,
              (SELECT COALESCE(json_agg(json_build_object('id', s.id, 'label_en', s.label_en, 'label_hi', s.label_hi)), '[]'::json)
               FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id WHERE cs.candidate_id = cp.user_id) AS skills,
              (SELECT COALESCE(json_agg(json_build_object('id', r.id, 'label_en', r.label_en, 'label_hi', r.label_hi)), '[]'::json)
               FROM candidate_desired_roles cdr JOIN role_titles r ON r.id = cdr.role_id WHERE cdr.candidate_id = cp.user_id) AS desired_roles
       FROM candidate_profiles cp
       JOIN users u ON u.id = cp.user_id
       LEFT JOIN candidate_preferences pref ON pref.user_id = cp.user_id
       LEFT JOIN cities c ON c.id = cp.current_city_id
       WHERE ${where.join(' AND ')}
       ORDER BY cp.updated_at DESC
       LIMIT 30`,
      params,
    );

    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'TALENT_SEARCH',
      resourceId: orgId,
      action: 'TALENT_SEARCH_EXECUTED',
      metadata: { result_count: items.length, filters },
    });

    return {
      items: items.map((c) => ({
        ...c,
        contact_status: 'HIDDEN_UNTIL_CONSENT',
      })),
    };
  }

  async sendSourcingInvite(
    user: AuthUser,
    orgId: string,
    body: { candidate_id: string; job_id: string; message?: string },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyJobBelongsToOrg(body.job_id, orgId);
    this.rateLimit.enforce(`invite:${orgId}`, 30, 60_000);

    // Check candidate opted-in and not blocked
    const cand = await this.db.oneOrNull<any>(
      `SELECT cp.user_id, cp.discoverability, COALESCE(pref.outreach_enabled, FALSE) AS outreach_enabled,
              EXISTS(SELECT 1 FROM blocked_orgs bo WHERE bo.candidate_id = cp.user_id AND bo.org_id = $2) AS is_blocked
       FROM candidate_profiles cp
       LEFT JOIN candidate_preferences pref ON pref.user_id = cp.user_id
       WHERE cp.user_id = $1`,
      [body.candidate_id, orgId],
    );
    if (!cand || cand.discoverability !== 'OPT_IN_SEARCH' || !cand.outreach_enabled || cand.is_blocked) {
      throw new ForbiddenException({
        code: 'CANDIDATE_NOT_REACHABLE',
        message: 'Candidate has not opted into recruiter outreach or has blocked this organization.',
      });
    }

    return this.db.transaction(async (client) => {
      try {
        const invite = (
          await client.query(
            `INSERT INTO sourcing_invites (org_id, recruiter_id, candidate_id, job_id, message, status, expires_at)
             VALUES ($1, $2, $3, $4, $5, 'PENDING', NOW() + INTERVAL '14 days')
             RETURNING *`,
            [orgId, user.id, body.candidate_id, body.job_id, body.message || 'We think your profile is a great fit for this role.'],
          )
        ).rows[0];

        await this.audit.createNotification(
          {
            userId: body.candidate_id,
            eventType: 'SOURCING_INVITE_RECEIVED',
            title: 'New recruiter job invitation',
            titleHi: 'रिक्रूटर की ओर से नया जॉब आमंत्रण',
            body: body.message || 'A verified employer invited you to review an opening.',
            dedupeKey: `invite:${invite.id}`,
            payload: { invite_id: invite.id, job_id: body.job_id, org_id: orgId },
          },
          client,
        );
        return invite;
      } catch (err: any) {
        if (err?.code === '23505') {
          throw new ConflictException({
            code: 'DUPLICATE_ACTIVE_INVITE',
            message: 'An active invitation already exists for this candidate and job.',
          });
        }
        throw err;
      }
    });
  }

  async listCandidateInvites(user: AuthUser) {
    const items = await this.db.many(
      `SELECT si.*, o.display_name AS org_name, o.slug AS org_slug, o.status AS org_status,
              j.public_slug AS job_slug, jv.title AS job_title, jv.title_hi AS job_title_hi,
              jv.fixed_pay_min_minor, jv.fixed_pay_max_minor, jv.pay_period
       FROM sourcing_invites si
       JOIN organizations o ON o.id = si.org_id
       JOIN jobs j ON j.id = si.job_id
       LEFT JOIN job_versions jv ON jv.id = j.live_version_id
       WHERE si.candidate_id = $1
       ORDER BY si.created_at DESC`,
      [user.id],
    );
    return { items };
  }

  async respondToInvite(user: AuthUser, inviteId: string, body: { decision: 'ACCEPTED' | 'DECLINED' }) {
    if (!['ACCEPTED', 'DECLINED'].includes(body.decision)) {
      throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Must be ACCEPTED or DECLINED.' });
    }

    return this.db.transaction(async (client) => {
      const inv = (
        await client.query(`SELECT * FROM sourcing_invites WHERE id = $1 AND candidate_id = $2 FOR UPDATE`, [
          inviteId,
          user.id,
        ])
      ).rows[0];
      if (!inv) throw new NotFoundException({ code: 'INVITE_NOT_FOUND', message: 'Invite not found.' });
      if (inv.status !== 'PENDING') {
        throw new ConflictException({ code: 'INVITE_ALREADY_RESPONDED', message: `Invite is already ${inv.status}.` });
      }

      const updated = (
        await client.query(`UPDATE sourcing_invites SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [
          inviteId,
          body.decision,
        ])
      ).rows[0];

      let conversation: any = null;
      let contactGrant: any = null;
      if (body.decision === 'ACCEPTED') {
        contactGrant = (
          await client.query(
            `INSERT INTO contact_grants (candidate_id, org_id, sourcing_invite_id, channel, expires_at)
             VALUES ($1, $2, $3, 'PLATFORM_CHAT', NOW() + INTERVAL '14 days')
             RETURNING *`,
            [user.id, inv.org_id, inviteId],
          )
        ).rows[0];
        await client.query(
          `INSERT INTO contact_events (grant_id, actor_user_id, event_type) VALUES ($1, $2, 'GRANT_ISSUED')`,
          [contactGrant.id, user.id],
        );

        conversation = (
          await client.query(
            `INSERT INTO conversations (org_id, sourcing_invite_id) VALUES ($1, $2) RETURNING *`,
            [inv.org_id, inviteId],
          )
        ).rows[0];
        await client.query(
          `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING`,
          [conversation.id, user.id, inv.recruiter_id],
        );
      }

      return { invite: updated, contact_grant: contactGrant, conversation };
    });
  }

  // Candidate-controlled contact grants (D5)
  async listContactGrants(user: AuthUser) {
    const items = await this.db.many(
      `SELECT cg.*, o.display_name AS org_name
       FROM contact_grants cg JOIN organizations o ON o.id = cg.org_id
       WHERE cg.candidate_id = $1
       ORDER BY cg.created_at DESC`,
      [user.id],
    );
    return { items };
  }

  async createContactGrant(
    user: AuthUser,
    body: {
      org_id: string;
      application_id?: string;
      sourcing_invite_id?: string;
      channel?: 'PLATFORM_CHAT' | 'MASKED_CALL_DEMO';
      expires_days?: number;
    },
  ) {
    const channel = body.channel === 'MASKED_CALL_DEMO' ? 'MASKED_CALL_DEMO' : 'PLATFORM_CHAT';
    const days = Math.min(Math.max(body.expires_days || 14, 1), 60);

    return this.db.transaction(async (client) => {
      const grant = (
        await client.query(
          `INSERT INTO contact_grants (candidate_id, org_id, application_id, sourcing_invite_id, channel, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' days')::interval)
           RETURNING *`,
          [user.id, body.org_id, body.application_id ?? null, body.sourcing_invite_id ?? null, channel, String(days)],
        )
      ).rows[0];

      await client.query(
        `INSERT INTO contact_events (grant_id, actor_user_id, event_type) VALUES ($1, $2, 'GRANT_ISSUED')`,
        [grant.id, user.id],
      );
      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: body.org_id,
          resourceType: 'CONTACT_GRANT',
          resourceId: grant.id,
          action: `CONTACT_GRANTED_${channel}`,
        },
        client,
      );
      return grant;
    });
  }

  async revokeContactGrant(user: AuthUser, grantId: string) {
    return this.db.transaction(async (client) => {
      const grant = (
        await client.query(
          `UPDATE contact_grants SET revoked_at = NOW()
           WHERE id = $1 AND candidate_id = $2 AND revoked_at IS NULL
           RETURNING *`,
          [grantId, user.id],
        )
      ).rows[0];
      if (!grant) {
        throw new NotFoundException({ code: 'GRANT_NOT_FOUND', message: 'Active contact grant not found.' });
      }
      await client.query(
        `INSERT INTO contact_events (grant_id, actor_user_id, event_type) VALUES ($1, $2, 'GRANT_REVOKED')`,
        [grant.id, user.id],
      );
      await this.audit.logAudit(
        {
          actorUserId: user.id,
          orgId: grant.org_id,
          resourceType: 'CONTACT_GRANT',
          resourceId: grant.id,
          action: 'CONTACT_GRANT_REVOKED',
        },
        client,
      );
      return { revoked: true, grant };
    });
  }

  // Clearly labeled DEMO masked-call adapter (checks live unrevoked grant!)
  async initiateDemoMaskedCall(user: AuthUser, orgId: string, grantId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    const grant = await this.db.oneOrNull<any>(
      `SELECT * FROM contact_grants WHERE id = $1 AND org_id = $2`,
      [grantId, orgId],
    );
    if (!grant) {
      throw new NotFoundException({ code: 'GRANT_NOT_FOUND', message: 'Contact grant not found.' });
    }
    if (grant.revoked_at || new Date(grant.expires_at).getTime() <= Date.now()) {
      await this.db.query(
        `INSERT INTO contact_events (grant_id, actor_user_id, event_type) VALUES ($1, $2, 'ACCESS_DENIED')`,
        [grantId, user.id],
      );
      throw new ForbiddenException({
        code: 'CONTACT_CONSENT_REVOKED',
        message: 'Candidate has revoked or expired contact consent. Calling is blocked.',
      });
    }

    const providerRef = `DEMO-CALL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    await this.db.query(
      `INSERT INTO contact_events (grant_id, actor_user_id, event_type, provider_ref)
       VALUES ($1, $2, 'MASKED_CALL_INITIATED_DEMO', $3)`,
      [grantId, user.id, providerRef],
    );

    return {
      adapter: 'DEMO_MASKED_TELEPHONY',
      demo_notice: 'Demo masked call bridged (real Exotel/Knowlarity/Twilio credentials required for live PSTN calls).',
      masked_bridge_number: '+91-80-4000-DEMO',
      provider_ref: providerRef,
      disclosure: 'Candidate real phone number remains hidden; call logged in audit trail.',
    };
  }

  // Conversations & Idempotent Messages
  async listConversations(user: AuthUser) {
    const items = await this.db.many(
      `SELECT c.*, o.display_name AS org_name,
              a.job_id AS app_job_id, a.candidate_id AS app_candidate_id,
              si.candidate_id AS invite_candidate_id,
              (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.sent_at DESC LIMIT 1) AS last_message,
              (SELECT sent_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.sent_at DESC LIMIT 1) AS last_message_at
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
       JOIN organizations o ON o.id = c.org_id
       LEFT JOIN applications a ON a.id = c.application_id
       LEFT JOIN sourcing_invites si ON si.id = c.sourcing_invite_id
       ORDER BY COALESCE((SELECT sent_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.sent_at DESC LIMIT 1), c.created_at) DESC`,
      [user.id],
    );
    return { items };
  }

  async ensureApplicationConversation(user: AuthUser, body: { application_id: string }) {
    const app = await this.db.oneOrNull<any>(
      `SELECT a.id, a.candidate_id, j.org_id, j.creator_id
       FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE a.id = $1`,
      [body.application_id],
    );
    if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });

    const isCandidate = app.candidate_id === user.id;
    if (!isCandidate) {
      await this.orgAccess.requireOrgRole(user, app.org_id, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    }

    return this.db.transaction(async (client) => {
      let convo = (
        await client.query(`SELECT * FROM conversations WHERE application_id = $1`, [app.id])
      ).rows[0];
      if (!convo) {
        convo = (
          await client.query(
            `INSERT INTO conversations (org_id, application_id) VALUES ($1, $2) RETURNING *`,
            [app.org_id, app.id],
          )
        ).rows[0];
      }
      await client.query(
        `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3), ($1, $4) ON CONFLICT DO NOTHING`,
        [convo.id, app.candidate_id, app.creator_id, user.id],
      );

      // Ensure an active platform chat contact grant exists unless candidate explicitly revoked/blocked
      const existingGrant = (
        await client.query(
          `SELECT id FROM contact_grants WHERE candidate_id = $1 AND org_id = $2 AND application_id = $3`,
          [app.candidate_id, app.org_id, app.id],
        )
      ).rows[0];
      if (!existingGrant) {
        await client.query(
          `INSERT INTO contact_grants (candidate_id, org_id, application_id, channel, expires_at)
           VALUES ($1, $2, $3, 'PLATFORM_CHAT', NOW() + INTERVAL '30 days')`,
          [app.candidate_id, app.org_id, app.id],
        );
      }

      return convo;
    });
  }

  async listMessages(user: AuthUser, conversationId: string) {
    const member = await this.db.oneOrNull(
      `SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, user.id],
    );
    if (!member) {
      throw new ForbiddenException({ code: 'CONVERSATION_ACCESS_DENIED', message: 'You are not a member of this conversation.' });
    }
    const items = await this.db.many(
      `SELECT m.*, COALESCE(cp.display_name, 'User') AS sender_name
       FROM messages m
       LEFT JOIN candidate_profiles cp ON cp.user_id = m.sender_user_id
       WHERE m.conversation_id = $1
       ORDER BY m.sent_at ASC`,
      [conversationId],
    );
    return { items };
  }

  async sendMessage(
    user: AuthUser,
    conversationId: string,
    body: { body: string; client_message_id?: string },
  ) {
    if (!body.body?.trim()) {
      throw new BadRequestException({ code: 'MESSAGE_EMPTY', message: 'Message body is required.' });
    }
    this.rateLimit.enforce(`msg:${user.id}`, 40, 60_000);

    const convo = await this.db.oneOrNull<any>(
      `SELECT c.*, a.candidate_id AS app_candidate_id, si.candidate_id AS invite_candidate_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $2
       LEFT JOIN applications a ON a.id = c.application_id
       LEFT JOIN sourcing_invites si ON si.id = c.sourcing_invite_id
       WHERE c.id = $1`,
      [conversationId, user.id],
    );
    if (!convo) {
      throw new ForbiddenException({ code: 'CONVERSATION_ACCESS_DENIED', message: 'Not a member of this conversation.' });
    }

    const candidateId = convo.app_candidate_id || convo.invite_candidate_id;
    // If sender is NOT the candidate (i.e. recruiter), strictly verify candidate has NOT revoked consent or blocked org!
    if (candidateId && user.id !== candidateId) {
      const blocked = await this.db.oneOrNull(
        `SELECT 1 FROM blocked_orgs WHERE candidate_id = $1 AND org_id = $2`,
        [candidateId, convo.org_id],
      );
      if (blocked) {
        throw new ForbiddenException({ code: 'ORG_BLOCKED_BY_CANDIDATE', message: 'Candidate has blocked this organization.' });
      }
      const activeGrant = await this.db.oneOrNull(
        `SELECT id FROM contact_grants
         WHERE candidate_id = $1 AND org_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
         LIMIT 1`,
        [candidateId, convo.org_id],
      );
      if (!activeGrant) {
        throw new ForbiddenException({
          code: 'CONTACT_CONSENT_REVOKED',
          message: 'Candidate has revoked or expired contact consent for this organization.',
        });
      }
    }

    const clientMsgId = body.client_message_id || crypto.randomUUID();
    const msg = await this.db.oneOrNull(
      `INSERT INTO messages (conversation_id, sender_user_id, client_message_id, body)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (conversation_id, sender_user_id, client_message_id) DO UPDATE SET body = messages.body
       RETURNING *`,
      [conversationId, user.id, clientMsgId, body.body.trim()],
    );
    return msg;
  }
}
