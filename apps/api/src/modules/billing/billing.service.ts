import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import crypto from 'node:crypto';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { OrgAccessService } from '../../common/org-access.service';
import { IdempotencyService } from '../../common/idempotency.service';
import { AuthUser } from '../../common/auth.guard';
import { hmacSha256, safeCompareHex } from '../../common/crypto.util';

@Injectable()
export class BillingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly orgAccess: OrgAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  getWebhookSecret(): string {
    return process.env.PAYMENT_WEBHOOK_SECRET || 'demo-payment-webhook-secret';
  }

  async listPlans() {
    const plans = await this.db.many(
      `SELECT p.id, p.code, p.label, p.label_hi, p.status,
              pv.id AS plan_version_id, pv.version, pv.price_minor, pv.currency, pv.interval, pv.entitlements_json
       FROM plans p
       JOIN LATERAL (
         SELECT * FROM plan_versions WHERE plan_id = p.id ORDER BY version DESC LIMIT 1
       ) pv ON TRUE
       WHERE p.status = 'ACTIVE'
       ORDER BY pv.price_minor ASC`,
    );
    return { items: plans };
  }

  async createOrder(
    user: AuthUser,
    orgId: string,
    body: {
      type: 'PLAN_SUBSCRIPTION' | 'CREDIT_TOPUP' | 'JOB_PROMOTION';
      plan_version_id?: string;
      target_job_id?: string;
      credit_quantity?: number;
      promotion_days?: number;
    },
    idempotencyKey?: string,
  ) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'BILLING_MANAGER']);

    return this.db.transaction(async (client) => {
      const idem = await this.idempotency.checkOrLock(client, user.id, `order:${orgId}`, idempotencyKey, body);
      if (idem.hit) return idem.response;

      let amountMinor = 0;
      let metadata: Record<string, any> = {};

      if (body.type === 'PLAN_SUBSCRIPTION') {
        const pv = (
          await client.query(`SELECT * FROM plan_versions WHERE id = $1`, [body.plan_version_id])
        ).rows[0];
        if (!pv) throw new BadRequestException({ code: 'PLAN_VERSION_NOT_FOUND', message: 'Valid plan_version_id required.' });
        amountMinor = Number(pv.price_minor);
        metadata = { plan_version_id: pv.id, entitlements: pv.entitlements_json, interval: pv.interval };
      } else if (body.type === 'CREDIT_TOPUP') {
        const qty = Math.min(Math.max(Number(body.credit_quantity || 10), 1), 500);
        amountMinor = qty * 19900; // ₹199 per sourcing/job credit bundle (demo pricing)
        metadata = { credit_type: 'JOB_POST', credit_quantity: qty };
      } else if (body.type === 'JOB_PROMOTION') {
        if (!body.target_job_id) {
          throw new BadRequestException({ code: 'TARGET_JOB_REQUIRED', message: 'target_job_id is required for promotion.' });
        }
        await this.orgAccess.verifyJobBelongsToOrg(body.target_job_id, orgId);
        const days = Math.min(Math.max(Number(body.promotion_days || 7), 1), 30);
        amountMinor = days * 49900; // ₹499/day demo pricing
        metadata = { target_job_id: body.target_job_id, promotion_days: days };
      } else {
        throw new BadRequestException({ code: 'INVALID_ORDER_TYPE', message: 'Invalid order type.' });
      }

      const providerOrderId = `demo_ord_${crypto.randomBytes(6).toString('hex')}`;
      const order = (
        await client.query(
          `INSERT INTO orders (org_id, type, plan_version_id, target_job_id, amount_minor, currency, status, provider_order_id, metadata_json)
           VALUES ($1, $2, $3, $4, $5, 'INR', 'CREATED', $6, $7::jsonb)
           RETURNING *`,
          [
            orgId,
            body.type,
            body.plan_version_id ?? null,
            body.target_job_id ?? null,
            amountMinor,
            providerOrderId,
            JSON.stringify(metadata),
          ],
        )
      ).rows[0];

      const response = {
        order,
        gateway_adapter: 'DEMO_HOSTED_CHECKOUT',
        demo_notice: 'Demo payment gateway (no real money charged; configure Razorpay/Stripe credentials for production).',
      };

      await this.idempotency.save(client, user.id, `order:${orgId}`, idempotencyKey, idem.requestHash, order.id, response, 201);
      return response;
    });
  }

  // Signed webhook handler with webhook_receipts deduplication!
  async handlePaymentWebhook(
    provider: string,
    signatureHeader: string | undefined,
    payload: {
      event_id: string;
      event_type: 'payment.captured' | 'payment.refunded';
      provider_order_id?: string;
      provider_payment_id: string;
      provider_refund_id?: string;
      amount_minor: number;
    },
  ) {
    if (!payload.event_id || !payload.event_type || !payload.provider_payment_id) {
      throw new BadRequestException({ code: 'INVALID_WEBHOOK_PAYLOAD', message: 'Missing required webhook fields.' });
    }

    const expectedSig = hmacSha256(this.getWebhookSecret(), JSON.stringify(payload));
    if (!signatureHeader || !safeCompareHex(signatureHeader, expectedSig)) {
      throw new UnauthorizedException({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Payment webhook HMAC signature verification failed.',
      });
    }

    return this.db.transaction(async (client) => {
      // 1. Dedupe via webhook_receipts BEFORE applying any side effects!
      const receiptInsert = await client.query(
        `INSERT INTO webhook_receipts (source, external_event_id, processing_state, payload_json)
         VALUES ($1, $2, 'PROCESSED', $3::jsonb)
         ON CONFLICT (source, external_event_id) DO NOTHING
         RETURNING id`,
        [provider, payload.event_id, JSON.stringify(payload)],
      );

      if (receiptInsert.rowCount === 0) {
        return { deduped: true, event_id: payload.event_id, status: 'ALREADY_PROCESSED' };
      }

      if (payload.event_type === 'payment.captured') {
        const order = (
          await client.query(`SELECT * FROM orders WHERE provider_order_id = $1 FOR UPDATE`, [
            payload.provider_order_id,
          ])
        ).rows[0];
        if (!order) {
          throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found for webhook.' });
        }
        if (order.status === 'PAID') {
          return { deduped: true, event_id: payload.event_id, order_id: order.id };
        }

        const payment = (
          await client.query(
            `INSERT INTO payments (order_id, provider_payment_id, amount_minor, currency, state, captured_at)
             VALUES ($1, $2, $3, $4, 'CAPTURED', NOW())
             ON CONFLICT (provider_payment_id) DO NOTHING
             RETURNING *`,
            [order.id, payload.provider_payment_id, payload.amount_minor, order.currency],
          )
        ).rows[0];

        await client.query(`UPDATE orders SET status = 'PAID', updated_at = NOW() WHERE id = $1`, [order.id]);

        // Issue immutable GST invoice
        const gstMinor = Math.round(Number(order.amount_minor) * 0.18);
        const subtotalMinor = Number(order.amount_minor) - gstMinor;
        const invoiceNumber = `INV-KS-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const invoice = (
          await client.query(
            `INSERT INTO invoices (order_id, invoice_number, breakdown_json)
             VALUES ($1, $2, $3::jsonb) RETURNING *`,
            [
              order.id,
              invoiceNumber,
              JSON.stringify({
                subtotal_minor: subtotalMinor,
                gst_18_minor: gstMinor,
                total_minor: Number(order.amount_minor),
                currency: order.currency,
                order_type: order.type,
              }),
            ],
          )
        ).rows[0];

        // Grant entitlements atomically with idempotency_key on credit_ledger!
        const meta = order.metadata_json || {};
        if (order.type === 'PLAN_SUBSCRIPTION' && order.plan_version_id) {
          const intervalDays = meta.interval === 'ANNUAL' ? 365 : 30;
          await client.query(
            `INSERT INTO subscriptions (org_id, plan_version_id, state, starts_at, ends_at, provider_ref)
             VALUES ($1, $2, 'ACTIVE', NOW(), NOW() + ($3 || ' days')::interval, $4)`,
            [order.org_id, order.plan_version_id, String(intervalDays), payload.provider_payment_id],
          );
          const ent = meta.entitlements || {};
          if (ent.active_jobs) {
            await client.query(
              `INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key)
               VALUES ($1, 'JOB_POST', $2, 'ORDER', $3, $4)
               ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
              [order.org_id, Number(ent.active_jobs), order.id, `order-job-credits:${order.id}`],
            );
          }
          if (ent.sourcing_invites) {
            await client.query(
              `INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key)
               VALUES ($1, 'SOURCING_INVITE', $2, 'ORDER', $3, $4)
               ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
              [order.org_id, Number(ent.sourcing_invites), order.id, `order-src-credits:${order.id}`],
            );
          }
        } else if (order.type === 'CREDIT_TOPUP') {
          await client.query(
            `INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key)
             VALUES ($1, 'JOB_POST', $2, 'ORDER', $3, $4)
             ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
            [order.org_id, Number(meta.credit_quantity || 10), order.id, `order-topup:${order.id}`],
          );
        } else if (order.type === 'JOB_PROMOTION' && order.target_job_id) {
          const days = Number(meta.promotion_days || 7);
          await client.query(
            `INSERT INTO promotions (job_id, order_id, starts_at, ends_at, status)
             VALUES ($1, $2, NOW(), NOW() + ($3 || ' days')::interval, 'ACTIVE')`,
            [order.target_job_id, order.id, String(days)],
          );
        }

        await this.audit.logAudit(
          {
            orgId: order.org_id,
            resourceType: 'ORDER',
            resourceId: order.id,
            action: 'PAYMENT_CAPTURED_WEBHOOK',
            metadata: { invoice_number: invoiceNumber, provider_payment_id: payload.provider_payment_id },
          },
          client,
        );

        return { deduped: false, event_id: payload.event_id, order_id: order.id, payment, invoice };
      }

      // Refund reconciliation
      if (payload.event_type === 'payment.refunded') {
        const payment = (
          await client.query(`SELECT * FROM payments WHERE provider_payment_id = $1 FOR UPDATE`, [
            payload.provider_payment_id,
          ])
        ).rows[0];
        if (!payment) {
          throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Original payment not found for refund.' });
        }
        const order = (await client.query(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [payment.order_id])).rows[0];
        const refundRef = payload.provider_refund_id || `ref_${crypto.randomBytes(6).toString('hex')}`;

        const refund = (
          await client.query(
            `INSERT INTO refunds (payment_id, provider_ref, amount_minor, state, reason)
             VALUES ($1, $2, $3, 'PROCESSED', 'Webhook refund reconciliation')
             ON CONFLICT (provider_ref) DO NOTHING
             RETURNING *`,
            [payment.id, refundRef, payload.amount_minor],
          )
        ).rows[0];

        await client.query(`UPDATE payments SET state = 'REFUNDED' WHERE id = $1`, [payment.id]);
        await client.query(`UPDATE orders SET status = 'REFUNDED', updated_at = NOW() WHERE id = $1`, [order.id]);

        // Reconcile entitlements: cancel subscription/promotion & reverse credits granted by this order
        await client.query(
          `UPDATE subscriptions SET state = 'CANCELLED', updated_at = NOW() WHERE provider_ref = $1`,
          [payload.provider_payment_id],
        );
        await client.query(`UPDATE promotions SET status = 'CANCELLED' WHERE order_id = $1`, [order.id]);

        const grantedCredits = await client.query(
          `SELECT credit_type, delta FROM credit_ledger WHERE org_id = $1 AND source_type = 'ORDER' AND source_id = $2`,
          [order.org_id, order.id],
        );
        for (const row of grantedCredits.rows) {
          await client.query(
            `INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key)
             VALUES ($1, $2, $3, 'REFUND', $4, $5)
             ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
            [order.org_id, row.credit_type, -Math.abs(row.delta), order.id, `refund-reversal:${order.id}:${row.credit_type}`],
          );
        }

        await this.audit.logAudit(
          {
            orgId: order.org_id,
            resourceType: 'ORDER',
            resourceId: order.id,
            action: 'PAYMENT_REFUNDED_RECONCILED',
            metadata: { refund_ref: refundRef, amount_minor: payload.amount_minor },
          },
          client,
        );

        return { deduped: false, event_id: payload.event_id, refund, order_status: 'REFUNDED' };
      }

      throw new BadRequestException({ code: 'UNSUPPORTED_WEBHOOK_EVENT', message: 'Unsupported payment event.' });
    });
  }

  async demoCaptureOrder(user: AuthUser, orgId: string, orderId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'BILLING_MANAGER']);
    const order = await this.db.oneOrNull<any>(`SELECT * FROM orders WHERE id = $1 AND org_id = $2`, [orderId, orgId]);
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });

    const payload = {
      event_id: `demo_evt_cap_${order.id}`,
      event_type: 'payment.captured' as const,
      provider_order_id: order.provider_order_id,
      provider_payment_id: `demo_pay_${order.id.slice(0, 8)}`,
      amount_minor: Number(order.amount_minor),
    };
    const sig = hmacSha256(this.getWebhookSecret(), JSON.stringify(payload));
    return this.handlePaymentWebhook('demo-gateway', sig, payload);
  }

  async getBillingSummary(user: AuthUser, orgId: string) {
    await this.orgAccess.requireOrgRole(user, orgId, ['ORG_OWNER', 'BILLING_MANAGER']);
    const [subscriptions, credits, orders, invoices, promotions] = await Promise.all([
      this.db.many(
        `SELECT s.*, p.code, p.label, pv.price_minor, pv.interval, pv.entitlements_json
         FROM subscriptions s
         JOIN plan_versions pv ON pv.id = s.plan_version_id
         JOIN plans p ON p.id = pv.plan_id
         WHERE s.org_id = $1 ORDER BY s.created_at DESC`,
        [orgId],
      ),
      this.db.many(
        `SELECT credit_type, COALESCE(SUM(delta), 0)::int AS balance
         FROM credit_ledger WHERE org_id = $1 GROUP BY credit_type`,
        [orgId],
      ),
      this.db.many(`SELECT * FROM orders WHERE org_id = $1 ORDER BY created_at DESC LIMIT 20`, [orgId]),
      this.db.many(
        `SELECT i.*, o.type AS order_type, o.status AS order_status
         FROM invoices i JOIN orders o ON o.id = i.order_id
         WHERE o.org_id = $1 ORDER BY i.issued_at DESC LIMIT 20`,
        [orgId],
      ),
      this.db.many(
        `SELECT pr.*, jv.title AS job_title
         FROM promotions pr
         JOIN jobs j ON j.id = pr.job_id
         LEFT JOIN job_versions jv ON jv.id = j.live_version_id
         WHERE j.org_id = $1 ORDER BY pr.created_at DESC LIMIT 20`,
        [orgId],
      ),
    ]);
    return { subscriptions, credits, orders, invoices, promotions };
  }
}
