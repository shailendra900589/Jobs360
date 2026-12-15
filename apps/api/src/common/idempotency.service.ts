import { ConflictException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { hashJsonPayload } from './crypto.util';

@Injectable()
export class IdempotencyService {
  async checkOrLock(
    client: PoolClient,
    actorId: string,
    operation: string,
    key: string | undefined,
    payload: unknown,
  ): Promise<{ hit: true; response: any; statusCode: number } | { hit: false; requestHash: string }> {
    if (!key) {
      return { hit: false, requestHash: hashJsonPayload(payload) };
    }
    const requestHash = hashJsonPayload(payload);
    const existing = await client.query<{
      request_hash: string;
      response_json: any;
      status_code: number;
    }>(
      `SELECT request_hash, response_json, status_code
       FROM idempotency_records
       WHERE actor_id = $1 AND operation = $2 AND key = $3 AND expires_at > NOW()`,
      [actorId, operation, key],
    );

    if (existing.rows[0]) {
      if (existing.rows[0].request_hash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
          message: 'Idempotency-Key was previously used with a different request payload.',
        });
      }
      return {
        hit: true,
        response: existing.rows[0].response_json,
        statusCode: existing.rows[0].status_code,
      };
    }

    return { hit: false, requestHash };
  }

  async save(
    client: PoolClient,
    actorId: string,
    operation: string,
    key: string | undefined,
    requestHash: string,
    resultRef: string,
    responseJson: unknown,
    statusCode = 201,
  ): Promise<void> {
    if (!key) return;
    await client.query(
      `INSERT INTO idempotency_records (actor_id, operation, key, request_hash, status_code, result_ref, response_json, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW() + INTERVAL '24 hours')
       ON CONFLICT (actor_id, operation, key) DO NOTHING`,
      [actorId, operation, key, requestHash, statusCode, resultRef, JSON.stringify(responseJson)],
    );
  }
}
