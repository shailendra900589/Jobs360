import { PoolClient } from 'pg';

export type CampaignAttributionStatus =
  | 'PENDING_CONFIRMATION'
  | 'VERIFIED_JOINED'
  | 'DISPUTED'
  | 'DID_NOT_START'
  | 'WITHDRAWN'
  | 'CANCELLED';

/**
 * Single source of truth mapping V2.1 joining_cases state -> V2.2 campaign attribution status.
 * Confirmed joins require verified joining (DUAL_CONFIRMED or DISPUTE_RESOLVED_JOINED).
 * Single-party confirmations remain strictly PENDING_CONFIRMATION.
 */
export function deriveCampaignAttributionStatus(
  lifecycleState: string,
  confirmationLevel: string,
): CampaignAttributionStatus {
  if (
    lifecycleState === 'JOINED' &&
    ['DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED'].includes(confirmationLevel)
  ) {
    return 'VERIFIED_JOINED';
  }
  if (lifecycleState === 'DISPUTED' || confirmationLevel === 'CONFLICTING') {
    return 'DISPUTED';
  }
  if (lifecycleState === 'DID_NOT_START') {
    return 'DID_NOT_START';
  }
  if (lifecycleState === 'WITHDRAWN') {
    return 'WITHDRAWN';
  }
  if (lifecycleState === 'CANCELLED') {
    return 'CANCELLED';
  }
  return 'PENDING_CONFIRMATION';
}

/**
 * Atomically attributes a newly created joining_case to at most ONE explicit campaign target
 * matching (job.campaign_id, joining_case.branch_id, applied_job_version.role_id).
 * Idempotent under retries or duplicate acceptance events via UNIQUE (joining_case_id) & UNIQUE (application_id).
 */
export async function autoAttributeJoiningCaseTx(
  client: PoolClient,
  joiningCase: {
    id: string;
    application_id: string;
    org_id: string;
    job_id: string;
    branch_id: string | null;
    lifecycle_state: string;
    confirmation_level: string;
  },
  actorUserId: string | null,
) {
  const existing = (
    await client.query(
      `SELECT * FROM campaign_hire_attributions WHERE joining_case_id = $1 OR application_id = $2`,
      [joiningCase.id, joiningCase.application_id],
    )
  ).rows[0];
  if (existing) return existing;

  const ctx = (
    await client.query(
      `SELECT j.campaign_id, j.org_id, jv.role_id,
              COALESCE($2::uuid, (SELECT js.branch_id FROM job_sites js WHERE js.id = a.site_id)) AS resolved_branch_id
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       JOIN job_versions jv ON jv.id = a.applied_job_version_id
       WHERE a.id = $1`,
      [joiningCase.application_id, joiningCase.branch_id],
    )
  ).rows[0];

  if (!ctx?.campaign_id || !ctx.resolved_branch_id || !ctx.role_id) {
    return null;
  }

  const target = (
    await client.query(
      `SELECT * FROM campaign_targets
       WHERE campaign_id = $1 AND org_id = $2 AND branch_id = $3 AND role_id = $4
         AND status != 'CANCELLED'
       LIMIT 1`,
      [ctx.campaign_id, ctx.org_id, ctx.resolved_branch_id, ctx.role_id],
    )
  ).rows[0];

  if (!target) {
    return null;
  }

  const status = deriveCampaignAttributionStatus(
    joiningCase.lifecycle_state,
    joiningCase.confirmation_level,
  );
  const isVerified = status === 'VERIFIED_JOINED';

  const inserted = (
    await client.query(
      `INSERT INTO campaign_hire_attributions (
         joining_case_id, application_id, campaign_id, target_id, org_id,
         branch_id, role_id, attribution_status, attributed_by, verified_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10 THEN NOW() ELSE NULL END)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        joiningCase.id,
        joiningCase.application_id,
        ctx.campaign_id,
        target.id,
        ctx.org_id,
        target.branch_id,
        target.role_id,
        status,
        actorUserId,
        isVerified,
      ],
    )
  ).rows[0];

  if (inserted) {
    await client.query(
      `INSERT INTO campaign_hire_attribution_events (
         attribution_id, event_type, from_target_id, to_target_id,
         from_branch_id, to_branch_id, from_status, to_status, reason, actor_user_id
       )
       VALUES ($1, 'ATTRIBUTED', NULL, $2, NULL, $3, NULL, $4, 'Auto-attributed on offer acceptance', $5)`,
      [inserted.id, target.id, target.branch_id, status, actorUserId],
    );
  }

  return inserted || null;
}

/**
 * Synchronizes an existing campaign_hire_attributions record with V2.1 joining_case state.
 * Never creates duplicate credit on repeated confirmations, retries, or transfers.
 * Also resolves/cancels open joining SLA tasks once the joining case is resolved.
 */
export async function syncCampaignAttributionTx(
  client: PoolClient,
  joiningCase: {
    id: string;
    application_id: string;
    org_id: string;
    job_id: string;
    branch_id: string | null;
    lifecycle_state: string;
    confirmation_level: string;
  },
  actorUserId: string | null,
  reason: string,
) {
  let attr = (
    await client.query(
      `SELECT * FROM campaign_hire_attributions WHERE joining_case_id = $1 FOR UPDATE`,
      [joiningCase.id],
    )
  ).rows[0];

  if (!attr) {
    attr = await autoAttributeJoiningCaseTx(client, joiningCase, actorUserId);
    if (!attr) return null;
  }

  const nextStatus = deriveCampaignAttributionStatus(
    joiningCase.lifecycle_state,
    joiningCase.confirmation_level,
  );

  if (attr.attribution_status !== nextStatus) {
    const isVerified = nextStatus === 'VERIFIED_JOINED';
    const updated = (
      await client.query(
        `UPDATE campaign_hire_attributions
         SET attribution_status = $2,
             verified_at = CASE WHEN $3 THEN COALESCE(verified_at, NOW()) ELSE NULL END,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [attr.id, nextStatus, isVerified],
      )
    ).rows[0];

    await client.query(
      `INSERT INTO campaign_hire_attribution_events (
         attribution_id, event_type, from_target_id, to_target_id,
         from_branch_id, to_branch_id, from_status, to_status, reason, actor_user_id
       )
       VALUES ($1, 'STATUS_SYNCED', $2, $2, $3, $3, $4, $5, $6, $7)`,
      [attr.id, attr.target_id, attr.branch_id, attr.attribution_status, nextStatus, reason, actorUserId],
    );
    attr = updated;
  }

  // Auto-resolve/cancel open SLA tasks for this joining case when no longer pending
  if (['VERIFIED_JOINED', 'DID_NOT_START', 'WITHDRAWN', 'CANCELLED'].includes(nextStatus)) {
    await client.query(
      `UPDATE campaign_sla_tasks
       SET status = CASE WHEN $2 = 'VERIFIED_JOINED' THEN 'RESOLVED' ELSE 'CANCELLED' END,
           resolved_at = NOW(),
           resolved_by = $3,
           resolved_reason = $4,
           updated_at = NOW()
       WHERE entity_type = 'JOINING_CASE' AND entity_id = $1 AND status = 'OPEN'`,
      [joiningCase.id, nextStatus, actorUserId, `Joining case transitioned to ${nextStatus}`],
    );
  }

  return attr;
}
