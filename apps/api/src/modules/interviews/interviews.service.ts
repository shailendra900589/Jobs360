import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { IdempotencyService } from '../../common/idempotency.service';
import { OrgAccessService } from '../../common/org-access.service';
import { autoAttributeJoiningCaseTx } from '../../common/campaign-attribution.helper';
import { AuthUser } from '../../common/auth.guard';
import { createSignedWalkinToken, verifySignedWalkinToken } from '../../common/crypto.util';

@Injectable()
export class InterviewsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async listOrgSlots(user: AuthUser, orgId: string, jobId?: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER', 'AGENCY_RECRUITER']);
    const items = await this.db.many(
      `SELECT s.*, jv.title AS job_title,
              (SELECT COUNT(*)::int FROM interview_bookings ib
               WHERE ib.slot_id = s.id AND ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED')) AS booked_count,
              (SELECT COALESCE(json_agg(json_build_object(
                'booking_id', ib.id, 'application_id', ib.application_id, 'status', ib.status,
                'checkin_at', ib.checkin_at, 'checkin_method', ib.checkin_method,
                'candidate_name', cp.display_name
              ) ORDER BY ib.created_at ASC), '[]'::json)
               FROM interview_bookings ib
               JOIN applications a ON a.id = ib.application_id
               JOIN candidate_profiles cp ON cp.user_id = a.candidate_id
               WHERE ib.slot_id = s.id) AS bookings
       FROM interview_slots s
       JOIN jobs j ON j.id = s.job_id
       LEFT JOIN job_versions jv ON jv.id = j.live_version_id
       WHERE j.org_id = $1 AND ($2::uuid IS NULL OR s.job_id = $2::uuid)
       ORDER BY s.start_at ASC`,
      [orgId, jobId || null],
    );
    return { items };
  }

  async createSlot(user: AuthUser, orgId: string, body: any) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyJobBelongsToOrg(body.job_id, orgId);

    if (!body.start_at || !body.end_at || new Date(body.end_at) <= new Date(body.start_at)) {
      throw new BadRequestException({ code: 'INVALID_SLOT_TIME', message: 'end_at must be after start_at.' });
    }
    const capacity = Number(body.capacity ?? 1);
    if (capacity < 1) {
      throw new BadRequestException({ code: 'INVALID_CAPACITY', message: 'Capacity must be at least 1.' });
    }

    return this.db.oneOrNull(
      `INSERT INTO interview_slots (
         job_id, site_id, start_at, end_at, timezone, capacity, mode,
         venue_summary, landmark, accessibility_notes, private_instructions, status
       )
       VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $7, $8, $9, $10, $11, 'OPEN')
       RETURNING *`,
      [
        body.job_id,
        body.site_id ?? null,
        body.start_at,
        body.end_at,
        body.timezone || 'Asia/Kolkata',
        capacity,
        body.mode || 'IN_PERSON',
        body.venue_summary || 'Employer Office',
        body.landmark || '',
        body.accessibility_notes || '',
        body.private_instructions || '',
      ],
    );
  }

  // Concurrency-safe locked slot booking (used by both recruiter schedule & candidate self-booking)
  private async bookSlotLocked(
    slotId: string,
    applicationId: string,
    actorUserId: string,
    initialStatus: 'SCHEDULED' | 'CONFIRMED',
    replacesBookingId?: string,
  ) {
    return this.db.transaction(async (client) => {
      // Lock slot row so concurrent bookings serialize cleanly
      const slotRes = await client.query(`SELECT * FROM interview_slots WHERE id = $1 FOR UPDATE`, [slotId]);
      const slot = slotRes.rows[0];
      if (!slot || slot.status !== 'OPEN') {
        throw new ConflictException({ code: 'SLOT_NOT_OPEN', message: 'Interview slot is closed or unavailable.' });
      }

      const appRes = await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [applicationId]);
      const app = appRes.rows[0];
      if (!app || app.job_id !== slot.job_id) {
        throw new BadRequestException({ code: 'APPLICATION_JOB_MISMATCH', message: 'Application does not match this slot job.' });
      }

      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM interview_bookings
         WHERE slot_id = $1 AND status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED')`,
        [slotId],
      );
      if (countRes.rows[0].cnt >= slot.capacity) {
        throw new ConflictException({
          code: 'SLOT_CAPACITY_FULL',
          message: 'This interview slot has reached maximum capacity.',
        });
      }

      const booking = (
        await client.query(
          `INSERT INTO interview_bookings (slot_id, application_id, status, replaces_booking_id)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [slotId, applicationId, initialStatus, replacesBookingId ?? null],
        )
      ).rows[0];

      // Move application to INTERVIEW if still earlier in pipeline
      if (['SUBMITTED', 'IN_REVIEW', 'SHORTLISTED'].includes(app.status)) {
        await client.query(
          `UPDATE applications SET status = 'INTERVIEW', version = version + 1, updated_at = NOW() WHERE id = $1`,
          [applicationId],
        );
        await client.query(
          `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
           VALUES ($1, $2, $3, 'INTERVIEW', 'Interview Stage', 'INTERVIEW_SCHEDULED')`,
          [applicationId, actorUserId, app.status],
        );
      }

      await this.audit.createNotification(
        {
          userId: app.candidate_id,
          eventType: 'INTERVIEW_SCHEDULED',
          title: `Interview scheduled (${slot.mode})`,
          titleHi: `इंटरव्यू निर्धारित हुआ (${slot.mode})`,
          body: `Scheduled for ${new Date(slot.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST at ${slot.venue_summary || 'Venue TBD'}.`,
          bodyHi: `इंटरव्यू समय: ${new Date(slot.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST, स्थान: ${slot.venue_summary || 'स्थान विवरण देखें'}।`,
          dedupeKey: `interview-booked:${booking.id}`,
          payload: { booking_id: booking.id, slot_id: slotId, application_id: applicationId },
        },
        client,
      );

      await this.audit.emitOutbox(
        {
          aggregateType: 'INTERVIEW_BOOKING',
          aggregateId: booking.id,
          type: 'interview.booked',
          payload: { booking_id: booking.id, slot_id: slotId, application_id: applicationId },
        },
        client,
      );

      return { booking, slot };
    });
  }

  async scheduleForApplicant(
    user: AuthUser,
    orgId: string,
    body: { slot_id: string; application_id: string },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'AGENCY_RECRUITER']);
    await this.orgAccess.verifyApplicationBelongsToOrg(body.application_id, orgId);
    return this.bookSlotLocked(body.slot_id, body.application_id, user.id, 'SCHEDULED');
  }

  async candidateBookSlot(user: AuthUser, slotId: string, body: { application_id: string }) {
    const app = await this.db.oneOrNull(
      `SELECT id FROM applications WHERE id = $1 AND candidate_id = $2`,
      [body.application_id, user.id],
    );
    if (!app) {
      throw new ForbiddenException({ code: 'APPLICATION_NOT_OWNED', message: 'Application does not belong to you.' });
    }
    return this.bookSlotLocked(slotId, body.application_id, user.id, 'CONFIRMED');
  }

  async rescheduleBooking(user: AuthUser, bookingId: string, body: { new_slot_id: string }) {
    if (!body.new_slot_id) {
      throw new BadRequestException({ code: 'NEW_SLOT_REQUIRED', message: 'new_slot_id is required.' });
    }

    return this.db.transaction(async (client) => {
      const oldRes = await client.query(
        `SELECT ib.*, a.candidate_id, j.org_id, a.job_id
         FROM interview_bookings ib
         JOIN applications a ON a.id = ib.application_id
         JOIN jobs j ON j.id = a.job_id
         WHERE ib.id = $1 FOR UPDATE`,
        [bookingId],
      );
      const oldBooking = oldRes.rows[0];
      if (!oldBooking) {
        throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Interview booking not found.' });
      }
      if (oldBooking.candidate_id !== user.id) {
        // Check if recruiter in owning org
        const mem = await client.query(
          `SELECT id FROM org_memberships WHERE org_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
          [oldBooking.org_id, user.id],
        );
        if (!mem.rows[0]) {
          throw new ForbiddenException({ code: 'FORBIDDEN_RESCHEDULE', message: 'Not authorized to reschedule this booking.' });
        }
      }
      if (['CANCELLED', 'COMPLETED'].includes(oldBooking.status)) {
        throw new ConflictException({ code: 'BOOKING_CLOSED', message: 'Cannot reschedule a cancelled or completed interview.' });
      }

      // Lock both slots in deterministic UUID order to prevent deadlocks
      const slotIds = [oldBooking.slot_id, body.new_slot_id].sort();
      for (const sid of slotIds) {
        await client.query(`SELECT id FROM interview_slots WHERE id = $1 FOR UPDATE`, [sid]);
      }

      const newSlot = (await client.query(`SELECT * FROM interview_slots WHERE id = $1`, [body.new_slot_id])).rows[0];
      if (!newSlot || newSlot.status !== 'OPEN' || newSlot.job_id !== oldBooking.job_id) {
        throw new ConflictException({ code: 'NEW_SLOT_INVALID', message: 'Target interview slot is not open for this job.' });
      }

      // Cancel old booking first (frees old capacity in same transaction)
      await client.query(
        `UPDATE interview_bookings SET status = 'CANCELLED', cancel_reason = 'RESCHEDULED', updated_at = NOW() WHERE id = $1`,
        [bookingId],
      );

      // Verify capacity on new slot
      const cnt = (
        await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM interview_bookings
           WHERE slot_id = $1 AND status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED')`,
          [body.new_slot_id],
        )
      ).rows[0].cnt;

      if (cnt >= newSlot.capacity) {
        throw new ConflictException({ code: 'SLOT_CAPACITY_FULL', message: 'Replacement slot is already full.' });
      }

      const replacement = (
        await client.query(
          `INSERT INTO interview_bookings (slot_id, application_id, status, replaces_booking_id)
           VALUES ($1, $2, 'CONFIRMED', $3) RETURNING *`,
          [body.new_slot_id, oldBooking.application_id, bookingId],
        )
      ).rows[0];

      await this.audit.createNotification(
        {
          userId: oldBooking.candidate_id,
          eventType: 'INTERVIEW_RESCHEDULED',
          title: 'Interview rescheduled',
          titleHi: 'इंटरव्यू का समय बदला गया',
          body: `Your interview has been moved to ${new Date(newSlot.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
          bodyHi: `आपका इंटरव्यू अब ${new Date(newSlot.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST पर निर्धारित है।`,
          dedupeKey: `interview-resched:${replacement.id}`,
          payload: { old_booking_id: bookingId, new_booking_id: replacement.id },
        },
        client,
      );

      return { cancelled_booking_id: bookingId, new_booking: replacement };
    });
  }

  async cancelBooking(user: AuthUser, bookingId: string, reason?: string) {
    const existing = await this.db.oneOrNull<any>(
      `SELECT ib.*, a.candidate_id, j.org_id
       FROM interview_bookings ib
       JOIN applications a ON a.id = ib.application_id
       JOIN jobs j ON j.id = a.job_id
       WHERE ib.id = $1`,
      [bookingId],
    );
    if (!existing) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
    if (existing.candidate_id !== user.id) {
      await this.orgAccess.requireOrgRole(user, existing.org_id, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    }

    const updated = await this.db.oneOrNull(
      `UPDATE interview_bookings SET status = 'CANCELLED', cancel_reason = $2, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [bookingId, reason || 'CANCELLED_BY_USER'],
    );
    return updated;
  }

  async confirmBooking(user: AuthUser, bookingId: string) {
    const updated = await this.db.oneOrNull(
      `UPDATE interview_bookings ib
       SET status = 'CONFIRMED', updated_at = NOW()
       FROM applications a
       WHERE ib.id = $1 AND a.id = ib.application_id AND a.candidate_id = $2
         AND ib.status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED')
       RETURNING ib.*`,
      [bookingId, user.id],
    );
    if (!updated) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Active booking not found.' });
    return updated;
  }

  // Phase 2: Walk-in Pass short-lived signed check-in code
  async getWalkinPass(user: AuthUser, bookingId: string) {
    const row = await this.db.oneOrNull<any>(
      `SELECT ib.*, s.start_at, s.end_at, s.timezone, s.mode, s.venue_summary, s.landmark,
              s.accessibility_notes, s.private_instructions, a.candidate_id,
              jv.title AS job_title, ho.display_name AS hiring_org_name
       FROM interview_bookings ib
       JOIN interview_slots s ON s.id = ib.slot_id
       JOIN applications a ON a.id = ib.application_id
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN organizations ho ON ho.id = j.hiring_org_id
       WHERE ib.id = $1 AND a.candidate_id = $2`,
      [bookingId, user.id],
    );
    if (!row) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Interview booking not found.' });
    if (['CANCELLED', 'NO_SHOW'].includes(row.status)) {
      throw new ConflictException({ code: 'PASS_INACTIVE', message: 'Cannot generate walk-in pass for cancelled booking.' });
    }

    const ttlSec = 30 * 60; // 30 minute short-lived signed code
    const expEpochSec = Math.floor(Date.now() / 1000) + ttlSec;
    const signedCode = createSignedWalkinToken(bookingId, expEpochSec);

    return {
      booking_id: bookingId,
      status: row.status,
      job_title: row.job_title,
      hiring_org_name: row.hiring_org_name,
      start_at: row.start_at,
      end_at: row.end_at,
      timezone: row.timezone,
      mode: row.mode,
      venue_summary: row.venue_summary,
      landmark: row.landmark,
      accessibility_notes: row.accessibility_notes,
      private_instructions: row.private_instructions,
      signed_checkin_code: signedCode,
      code_expires_at: new Date(expEpochSec * 1000).toISOString(),
      staffed_fallback_supported: true,
    };
  }

  async checkinInterview(
    user: AuthUser,
    orgId: string,
    bookingId: string,
    body: { code?: string; method?: 'SIGNED_CODE' | 'STAFFED_FALLBACK' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER']);
    const booking = await this.db.oneOrNull<any>(
      `SELECT ib.*, j.org_id FROM interview_bookings ib
       JOIN applications a ON a.id = ib.application_id
       JOIN jobs j ON j.id = a.job_id
       WHERE ib.id = $1`,
      [bookingId],
    );
    if (!booking || booking.org_id !== orgId) {
      throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Booking not found for this organization.' });
    }

    const method = body.method === 'STAFFED_FALLBACK' ? 'STAFFED_FALLBACK' : 'SIGNED_CODE';
    if (method === 'SIGNED_CODE') {
      if (!body.code) {
        throw new BadRequestException({ code: 'CHECKIN_CODE_REQUIRED', message: 'Signed check-in code is required.' });
      }
      const check = verifySignedWalkinToken(body.code, bookingId);
      if (!check.valid) {
        throw new BadRequestException({
          code: check.reason || 'INVALID_CHECKIN_CODE',
          message: `Check-in rejected: ${check.reason}. Request a fresh pass or use staffed fallback.`,
        });
      }
    }

    const updated = await this.db.oneOrNull(
      `UPDATE interview_bookings
       SET checkin_at = NOW(), checkin_method = $2, status = 'CONFIRMED', updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [bookingId, method],
    );
    await this.audit.logAudit({
      actorUserId: user.id,
      orgId,
      resourceType: 'INTERVIEW_BOOKING',
      resourceId: bookingId,
      action: `INTERVIEW_CHECKIN_${method}`,
    });
    return updated;
  }

  async markInterviewOutcome(
    user: AuthUser,
    orgId: string,
    bookingId: string,
    body: { status: 'COMPLETED' | 'NO_SHOW' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER']);
    if (!['COMPLETED', 'NO_SHOW'].includes(body.status)) {
      throw new BadRequestException({ code: 'INVALID_OUTCOME', message: 'Status must be COMPLETED or NO_SHOW.' });
    }
    const updated = await this.db.oneOrNull(
      `UPDATE interview_bookings ib
       SET status = $3, updated_at = NOW()
       FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE ib.id = $1 AND a.id = ib.application_id AND j.org_id = $2
       RETURNING ib.*`,
      [bookingId, orgId, body.status],
    );
    if (!updated) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' });
    return updated;
  }

  async submitFeedback(
    user: AuthUser,
    orgId: string,
    bookingId: string,
    body: { ratings_json?: Record<string, number>; recommendation?: string; comments?: string },
  ) {
    const ctx = await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER']);
    const booking = await this.db.oneOrNull<any>(
      `SELECT ib.id, j.org_id FROM interview_bookings ib
       JOIN applications a ON a.id = ib.application_id
       JOIN jobs j ON j.id = a.job_id
       WHERE ib.id = $1`,
      [bookingId],
    );
    if (!booking || booking.org_id !== orgId) {
      throw new ForbiddenException({ code: 'BOOKING_ACCESS_DENIED', message: 'Booking does not belong to this organization.' });
    }

    return this.db.oneOrNull(
      `INSERT INTO interview_feedback (booking_id, membership_id, ratings_json, recommendation, comments)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (booking_id, membership_id) DO UPDATE
       SET ratings_json = $3::jsonb, recommendation = $4, comments = $5, updated_at = NOW()
       RETURNING *`,
      [bookingId, ctx.membershipId, JSON.stringify(body.ratings_json || {}), body.recommendation || 'NEUTRAL', body.comments || ''],
    );
  }

  // OFFERS
  async createOffer(
    user: AuthUser,
    orgId: string,
    body: {
      application_id: string;
      compensation_json: Record<string, any>;
      effective_start_date: string;
      expires_at: string;
      send_immediately?: boolean;
      branch_id?: string | null;
      reporting_instructions?: string;
      checklist_items?: Array<{
        title: string;
        title_hi?: string;
        category?: string;
        required?: boolean;
        owner_party?: 'CANDIDATE' | 'EMPLOYER' | 'BOTH';
      }>;
    },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    const appMeta = await this.orgAccess.verifyApplicationBelongsToOrg(body.application_id, orgId);

    if (body.branch_id) {
      const branchCheck = await this.db.oneOrNull(
        `SELECT id FROM branches WHERE id = $1 AND org_id IN ($2, $3)`,
        [body.branch_id, orgId, appMeta.hiring_org_id],
      );
      if (!branchCheck) {
        throw new ForbiddenException({
          code: 'INVALID_BRANCH_TENANT',
          message: 'Selected branch does not belong to the hiring organization.',
        });
      }
    }

    return this.db.transaction(async (client) => {
      const app = (
        await client.query(`SELECT * FROM applications WHERE id = $1 FOR UPDATE`, [body.application_id])
      ).rows[0];
      const maxVer = (
        await client.query<{ v: number }>(
          `SELECT COALESCE(MAX(version_no), 0)::int AS v FROM offers WHERE application_id = $1`,
          [body.application_id],
        )
      ).rows[0].v;

      const status = body.send_immediately ? 'SENT' : 'DRAFT';

      // If issuing a new SENT offer version, revoke any prior SENT version so only the latest version is actionable
      if (status === 'SENT') {
        await client.query(
          `UPDATE offers SET status = 'REVOKED', updated_at = NOW()
           WHERE application_id = $1 AND status = 'SENT'`,
          [body.application_id],
        );
      }

      const compPayload = {
        ...(body.compensation_json || {}),
        ...(body.reporting_instructions ? { reporting_instructions: body.reporting_instructions } : {}),
        ...(Array.isArray(body.checklist_items) ? { checklist_items: body.checklist_items } : {}),
      };

      const offer = (
        await client.query(
          `INSERT INTO offers (application_id, version_no, status, compensation_json, effective_start_date, expires_at, branch_id, reporting_instructions)
           VALUES ($1, $2, $3, $4::jsonb, $5::date, $6::timestamptz, $7, $8)
           RETURNING *`,
          [
            body.application_id,
            maxVer + 1,
            status,
            JSON.stringify(compPayload),
            body.effective_start_date,
            body.expires_at,
            body.branch_id ?? null,
            body.reporting_instructions ?? null,
          ],
        )
      ).rows[0];

      await client.query(`UPDATE applications SET version = version + 1, status = CASE WHEN $2 = 'SENT' THEN 'OFFERED' ELSE status END, updated_at = NOW() WHERE id = $1`, [
        body.application_id,
        status,
      ]);

      if (status === 'SENT') {
        await client.query(
          `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
           VALUES ($1, $2, $3, 'OFFERED', 'Offer Sent', 'OFFER_ISSUED')`,
          [body.application_id, user.id, app.status],
        );
        await this.audit.createNotification(
          {
            userId: app.candidate_id,
            eventType: 'OFFER_SENT',
            eventGroup: 'OFFERS',
            title: 'You have received a job offer!',
            titleHi: 'आपको जॉब ऑफर प्राप्त हुआ है!',
            body: `Offer v${offer.version_no} is ready for review until ${new Date(offer.expires_at).toLocaleDateString('en-IN')}.`,
            bodyHi: `ऑफर v${offer.version_no} आपकी समीक्षा के लिए उपलब्ध है।`,
            dedupeKey: `offer-sent:${offer.id}`,
            payload: { offer_id: offer.id, application_id: body.application_id },
          },
          client,
        );
      }

      return offer;
    });
  }

  async transitionOffer(
    user: AuthUser,
    orgId: string,
    offerId: string,
    body: { to_state: 'PENDING_APPROVAL' | 'SENT' | 'REVOKED' },
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER']);
    return this.db.transaction(async (client) => {
      const offer = (
        await client.query(
          `SELECT o.*, a.candidate_id, a.status AS app_status, j.org_id
           FROM offers o
           JOIN applications a ON a.id = o.application_id
           JOIN jobs j ON j.id = a.job_id
           WHERE o.id = $1 FOR UPDATE`,
          [offerId],
        )
      ).rows[0];
      if (!offer || offer.org_id !== orgId) {
        throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found.' });
      }
      if (body.to_state === 'SENT') {
        await client.query(
          `UPDATE offers SET status = 'REVOKED', updated_at = NOW()
           WHERE application_id = $1 AND id <> $2 AND status = 'SENT'`,
          [offer.application_id, offerId],
        );
      }
      const updated = (
        await client.query(`UPDATE offers SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [
          offerId,
          body.to_state,
        ])
      ).rows[0];

      if (body.to_state === 'SENT') {
        await client.query(
          `UPDATE applications SET status = 'OFFERED', version = version + 1, updated_at = NOW() WHERE id = $1`,
          [offer.application_id],
        );
        await this.audit.createNotification(
          {
            userId: offer.candidate_id,
            eventType: 'OFFER_SENT',
            eventGroup: 'OFFERS',
            title: 'You have received a job offer!',
            titleHi: 'आपको जॉब ऑफर प्राप्त हुआ है!',
            body: `Offer v${offer.version_no} is ready for your response.`,
            dedupeKey: `offer-sent:${offer.id}`,
            payload: { offer_id: offer.id },
          },
          client,
        );
      }
      return updated;
    });
  }

  async listCandidateOffers(user: AuthUser) {
    const items = await this.db.many(
      `SELECT o.*, jv.title AS job_title, jv.title_hi AS job_title_hi, ho.display_name AS hiring_org_name,
              jc.id AS joining_case_id, jc.lifecycle_state AS joining_lifecycle_state, jc.confirmation_level AS joining_confirmation_level
       FROM offers o
       JOIN applications a ON a.id = o.application_id
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       JOIN organizations ho ON ho.id = j.hiring_org_id
       LEFT JOIN joining_cases jc ON jc.offer_id = o.id
       WHERE a.candidate_id = $1 AND o.status <> 'DRAFT'
       ORDER BY o.created_at DESC`,
      [user.id],
    );
    return { items };
  }

  async respondToOffer(
    user: AuthUser,
    offerId: string,
    body: { decision: 'ACCEPTED' | 'DECLINED' },
    idempotencyKey?: string,
  ) {
    if (!['ACCEPTED', 'DECLINED'].includes(body.decision)) {
      throw new BadRequestException({ code: 'INVALID_OFFER_DECISION', message: 'Decision must be ACCEPTED or DECLINED.' });
    }
    return this.db.transaction(async (client) => {
      // 1. Idempotency check inside transaction
      const idem = await this.idempotency.checkOrLock(
        client,
        user.id,
        `offer-respond:${offerId}`,
        idempotencyKey,
        body,
      );
      if (idem.hit) {
        return idem.response;
      }

      // 2. Lock offer and parent application to serialize concurrent acceptances cleanly
      const offer = (
        await client.query(
          `SELECT o.*, a.candidate_id, a.status AS app_status, a.job_id, a.site_id, a.applied_job_version_id,
                  j.org_id, j.hiring_org_id, j.creator_id, jv.title AS job_title, jv.title_hi AS job_title_hi
           FROM offers o
           JOIN applications a ON a.id = o.application_id
           JOIN jobs j ON j.id = a.job_id
           JOIN job_versions jv ON jv.id = a.applied_job_version_id
           WHERE o.id = $1 AND a.candidate_id = $2
           FOR UPDATE OF o, a`,
          [offerId, user.id],
        )
      ).rows[0];
      if (!offer) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found.' });

      // Ensure this is the current (latest) offer version for the application
      const latestVer = (
        await client.query<{ max_ver: number }>(
          `SELECT COALESCE(MAX(version_no), 0)::int AS max_ver FROM offers WHERE application_id = $1`,
          [offer.application_id],
        )
      ).rows[0].max_ver;
      if (offer.version_no < latestVer) {
        throw new ConflictException({
          code: 'OFFER_VERSION_SUPERSEDED',
          message: 'A newer offer version has been issued. Please respond to the latest offer version.',
        });
      }

      if (offer.status !== 'SENT') {
        throw new ConflictException({ code: 'OFFER_NOT_ACTIONABLE', message: `Offer is in ${offer.status} state.` });
      }
      if (new Date(offer.expires_at).getTime() <= Date.now()) {
        await client.query(`UPDATE offers SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1`, [offerId]);
        throw new ConflictException({ code: 'OFFER_EXPIRED', message: 'Offer has expired.' });
      }

      const updated = (
        await client.query(
          `UPDATE offers
           SET status = $2,
               accepted_at = CASE WHEN $2 = 'ACCEPTED' THEN NOW() ELSE accepted_at END,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [offerId, body.decision],
        )
      ).rows[0];

      const nextAppStatus = body.decision === 'ACCEPTED' ? 'ACCEPTED' : 'DECLINED_OFFER';
      await client.query(
        `UPDATE applications SET status = $2, version = version + 1, updated_at = NOW() WHERE id = $1`,
        [offer.application_id, nextAppStatus],
      );
      await client.query(
        `INSERT INTO application_events (application_id, actor_user_id, from_state, to_state, public_status, reason_code)
         VALUES ($1, $2, $3, $4, $5, 'CANDIDATE_OFFER_RESPONSE')`,
        [
          offer.application_id,
          user.id,
          offer.app_status,
          nextAppStatus,
          body.decision === 'ACCEPTED' ? 'Offer Accepted' : 'Offer Declined',
        ],
      );

      await this.audit.emitOutbox(
        {
          aggregateType: 'OFFER',
          aggregateId: offerId,
          type: `offer.${body.decision.toLowerCase()}`,
          payload: { offer_id: offerId, application_id: offer.application_id, version_no: offer.version_no },
        },
        client,
      );

      // V2.1: On acceptance of current valid offer version, create EXACTLY ONE joining case in the same transaction & outbox
      let joiningCase: any = null;
      if (body.decision === 'ACCEPTED') {
        // Resolve branch: offer.branch_id -> application.site_id branch -> job_sites branch -> org first branch
        const resolvedBranch = (
          await client.query<{ id: string; public_landmark: string }>(
            `SELECT b.id, b.public_landmark
             FROM branches b
             WHERE b.id = COALESCE(
               $1::uuid,
               (SELECT js.branch_id FROM job_sites js WHERE js.id = $2::uuid),
               (SELECT js.branch_id FROM job_sites js WHERE js.job_version_id = $3::uuid LIMIT 1),
               (SELECT br.id FROM branches br WHERE br.org_id IN ($4::uuid, $5::uuid) AND br.active = TRUE ORDER BY br.created_at ASC LIMIT 1)
             )`,
            [offer.branch_id ?? null, offer.site_id ?? null, offer.applied_job_version_id, offer.hiring_org_id, offer.org_id],
          )
        ).rows[0];

        // Resolve assigned owner membership: job_assignments -> creator's org membership
        const resolvedOwner = (
          await client.query<{ membership_id: string; user_id: string }>(
            `SELECT om.id AS membership_id, om.user_id
             FROM org_memberships om
             WHERE om.id = COALESCE(
               (SELECT ja.membership_id FROM job_assignments ja WHERE ja.job_id = $1 AND ja.assignment_role IN ('RECRUITER', 'HIRING_MANAGER') LIMIT 1),
               (SELECT om2.id FROM org_memberships om2 WHERE om2.org_id = $2 AND om2.user_id = $3 AND om2.status = 'ACTIVE' LIMIT 1)
             )`,
            [offer.job_id, offer.org_id, offer.creator_id],
          )
        ).rows[0];

        const reportingInstructions =
          offer.reporting_instructions ||
          offer.compensation_json?.reporting_instructions ||
          (resolvedBranch?.public_landmark
            ? `Report to HR Desk (${resolvedBranch.public_landmark}) on your planned start date.`
            : 'Report to the worksite HR desk on your planned start date.');

        const insertedCase = (
          await client.query(
            `INSERT INTO joining_cases (
               application_id, offer_id, offer_version_no, org_id, hiring_org_id, job_id, candidate_id,
               branch_id, assigned_owner_membership_id, planned_start_date, reporting_instructions,
               lifecycle_state, confirmation_level
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11, 'PLANNED', 'UNCONFIRMED')
             ON CONFLICT (offer_id) DO NOTHING
             RETURNING *`,
            [
              offer.application_id,
              offerId,
              offer.version_no,
              offer.org_id,
              offer.hiring_org_id,
              offer.job_id,
              offer.candidate_id,
              resolvedBranch?.id ?? null,
              resolvedOwner?.membership_id ?? null,
              offer.effective_start_date,
              reportingInstructions,
            ],
          )
        ).rows[0];

        if (insertedCase) {
          joiningCase = insertedCase;

          // V2.2: Attribute joining case to at most ONE explicit campaign target (idempotent, zero double-counting)
          await autoAttributeJoiningCaseTx(client, joiningCase, user.id);

          // Create optional pre-joining checklist items (custom from offer or non-intrusive default items)
          const rawChecklist = Array.isArray(offer.compensation_json?.checklist_items) && offer.compensation_json.checklist_items.length > 0
            ? offer.compensation_json.checklist_items
            : [
                {
                  title: 'Review planned start date & reporting location',
                  title_hi: 'निर्धारित जॉइनिंग तिथि और रिपोर्टिंग स्थान की पुष्टि करें',
                  category: 'REPORTING',
                  required: true,
                  owner_party: 'CANDIDATE',
                },
                {
                  title: 'Confirm shift schedule & first-day point of contact',
                  title_hi: 'शिफ्ट समय और पहले दिन के संपर्क व्यक्ति की जानकारी देखें',
                  category: 'ORIENTATION',
                  required: false,
                  owner_party: 'BOTH',
                },
              ];

          for (let i = 0; i < rawChecklist.length; i++) {
            const item = rawChecklist[i];
            await client.query(
              `INSERT INTO joining_checklist_items (joining_case_id, title, title_hi, category, required, owner_party, position)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                joiningCase.id,
                item.title,
                item.title_hi || '',
                ['PRE_JOINING', 'REPORTING', 'EQUIPMENT', 'ORIENTATION', 'OTHER'].includes(item.category)
                  ? item.category
                  : 'PRE_JOINING',
                Boolean(item.required),
                ['CANDIDATE', 'EMPLOYER', 'BOTH'].includes(item.owner_party) ? item.owner_party : 'CANDIDATE',
                i,
              ],
            );
          }

          await client.query(
            `INSERT INTO joining_events (
               joining_case_id, actor_user_id, actor_party, event_type,
               from_lifecycle_state, to_lifecycle_state, from_confirmation_level, to_confirmation_level,
               proposed_date, reason, evidence_refs_json
             )
             VALUES ($1, $2, 'CANDIDATE', 'CASE_CREATED', NULL, 'PLANNED', NULL, 'UNCONFIRMED', $3::date, 'Offer accepted by candidate', $4::jsonb)`,
            [
              joiningCase.id,
              user.id,
              offer.effective_start_date,
              JSON.stringify([{ kind: 'OFFER_ACCEPTANCE', offer_id: offerId, version_no: offer.version_no }]),
            ],
          );

          await this.audit.emitOutbox(
            {
              aggregateType: 'JOINING_CASE',
              aggregateId: joiningCase.id,
              type: 'joining.case_created',
              payload: {
                joining_case_id: joiningCase.id,
                offer_id: offerId,
                offer_version_no: offer.version_no,
                application_id: offer.application_id,
                org_id: offer.org_id,
                planned_start_date: joiningCase.planned_start_date,
              },
            },
            client,
          );

          await this.audit.createNotification(
            {
              userId: offer.candidate_id,
              eventType: 'JOINING_PLAN_CREATED',
              eventGroup: 'JOINING',
              title: `Joining Plan ready: ${offer.job_title}`,
              titleHi: `जॉइनिंग प्लान तैयार है: ${offer.job_title_hi || offer.job_title}`,
              body: `Planned start date: ${String(joiningCase.planned_start_date).slice(0, 10)}. Review your reporting location and checklist.`,
              bodyHi: `निर्धारित जॉइनिंग तिथि: ${String(joiningCase.planned_start_date).slice(0, 10)}। अपनी रिपोर्टिंग जानकारी और चेकलिस्ट देखें।`,
              dedupeKey: `joining-created:cand:${joiningCase.id}`,
              payload: { joining_case_id: joiningCase.id, offer_id: offerId },
            },
            client,
          );

          if (resolvedOwner?.user_id) {
            await this.audit.createNotification(
              {
                userId: resolvedOwner.user_id,
                eventType: 'JOINING_PLAN_CREATED',
                eventGroup: 'JOINING',
                title: `Offer accepted — Joining case opened (${offer.job_title})`,
                titleHi: `ऑफर स्वीकृत — जॉइनिंग केस शुरू हुआ (${offer.job_title_hi || offer.job_title})`,
                body: `Candidate accepted Offer v${offer.version_no}. Planned start: ${String(joiningCase.planned_start_date).slice(0, 10)}.`,
                bodyHi: `उम्मीदवार ने ऑफर v${offer.version_no} स्वीकार किया। निर्धारित जॉइनिंग: ${String(joiningCase.planned_start_date).slice(0, 10)}।`,
                dedupeKey: `joining-created:emp:${joiningCase.id}`,
                payload: { joining_case_id: joiningCase.id, offer_id: offerId },
              },
              client,
            );
          }
        } else {
          joiningCase = (
            await client.query(`SELECT * FROM joining_cases WHERE offer_id = $1`, [offerId])
          ).rows[0];
        }
      }

      const response = { ...updated, joining_case: joiningCase };
      await this.idempotency.save(
        client,
        user.id,
        `offer-respond:${offerId}`,
        idempotencyKey,
        idem.requestHash,
        offerId,
        response,
        201,
      );
      return response;
    });
  }
}
