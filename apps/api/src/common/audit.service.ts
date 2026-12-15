import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from './database.service';

@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  async logAudit(
    params: {
      actorUserId?: string | null;
      orgId?: string | null;
      resourceType: string;
      resourceId: string;
      action: string;
      reason?: string;
      metadata?: Record<string, any>;
      requestId?: string;
    },
    client?: PoolClient,
  ): Promise<void> {
    const runner = client ?? this.db.pool;
    await runner.query(
      `INSERT INTO audit_events (actor_user_id, org_id, resource_type, resource_id, action, reason, metadata_json, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [
        params.actorUserId ?? null,
        params.orgId ?? null,
        params.resourceType,
        params.resourceId,
        params.action,
        params.reason ?? '',
        JSON.stringify(params.metadata ?? {}),
        params.requestId ?? '',
      ],
    );
  }

  async emitOutbox(
    params: {
      aggregateType: string;
      aggregateId: string;
      type: string;
      payload: Record<string, any>;
    },
    client?: PoolClient,
  ): Promise<void> {
    const runner = client ?? this.db.pool;
    await runner.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, type, schema_version, payload)
       VALUES ($1, $2, $3, 1, $4::jsonb)`,
      [params.aggregateType, params.aggregateId, params.type, JSON.stringify(params.payload)],
    );
  }

  private deriveEventGroup(eventType: string): string {
    if (eventType.startsWith('RETENTION_')) return 'RETENTION';
    if (eventType.startsWith('JOINING_')) return 'JOINING';
    if (eventType.startsWith('OFFER_')) return 'OFFERS';
    if (eventType.startsWith('INTERVIEW_')) return 'INTERVIEWS';
    if (eventType.startsWith('SOURCING_')) return 'SOURCING';
    return 'APPLICATIONS';
  }

  async createNotification(
    params: {
      userId: string;
      eventType: string;
      eventGroup?: string;
      channel?: 'IN_APP' | 'EMAIL' | 'SMS' | 'PUSH';
      title: string;
      titleHi?: string;
      body: string;
      bodyHi?: string;
      dedupeKey: string;
      payload?: Record<string, any>;
    },
    client?: PoolClient,
  ): Promise<{ created: boolean; id?: string; skipped_reason?: string }> {
    const runner = client ?? this.db.pool;
    const channel = params.channel || 'IN_APP';
    const eventGroup = params.eventGroup || this.deriveEventGroup(params.eventType);

    // Respect notification_preferences (opt-out check)
    const pref = await runner.query<{ enabled: boolean }>(
      `SELECT enabled FROM notification_preferences
       WHERE user_id = $1 AND event_group = $2 AND channel = $3`,
      [params.userId, eventGroup, channel],
    );
    if (pref.rows[0] && pref.rows[0].enabled === false) {
      return { created: false, skipped_reason: 'NOTIFICATION_PREFERENCE_DISABLED' };
    }

    const inserted = await runner.query<{ id: string }>(
      `INSERT INTO notifications (user_id, event_type, channel, title, title_hi, body, body_hi, payload_json, dedupe_key, state, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'UNREAD', NOW())
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [
        params.userId,
        params.eventType,
        channel,
        params.title,
        params.titleHi ?? params.title,
        params.body,
        params.bodyHi ?? params.body,
        JSON.stringify(params.payload ?? {}),
        params.dedupeKey,
      ],
    );

    if (inserted.rows[0]) {
      return { created: true, id: inserted.rows[0].id };
    }
    return { created: false, skipped_reason: 'DEDUPED' };
  }
}
