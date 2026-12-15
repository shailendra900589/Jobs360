import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal';
const SEED_ORG_IDS = [
  '40000000-0000-4000-8000-000000000001', // MetroKart Logistics [DEMO]
  '40000000-0000-4000-8000-000000000002', // FreshBites Kitchens [DEMO]
  '40000000-0000-4000-8000-000000000003', // TalentBridge Staffing [DEMO]
  '40000000-0000-4000-8000-000000000004', // BharatFin Advisory [DEMO]
];
const REAL_KORAMANGALA_BRANCH_ID = '41000000-0000-4000-8000-000000000001';

async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Re-link our showcase Branded JD (if any) from any synthetic CT Branch to MetroKart's real Koramangala Hub
    const relinked = await client.query(
      `UPDATE job_sites js
       SET branch_id = $1
       FROM job_versions jv, jobs j, branches b
       WHERE js.job_version_id = jv.id
         AND jv.job_id = j.id
         AND js.branch_id = b.id
         AND j.hiring_org_id = '40000000-0000-4000-8000-000000000001'
         AND jv.title = 'Hub Operations Lead — Branded Showcase'
         AND (b.label LIKE 'CT Branch%' OR b.label ~ '\\[[0-9a-f]{6,8}\\]$')`,
      [REAL_KORAMANGALA_BRANCH_ID],
    );

    // 2. Identify synthetic E2E test organizations (never touching the 4 core demo orgs)
    const testOrgRes = await client.query(
      `SELECT id, slug FROM organizations
       WHERE id <> ALL($1::uuid[])
         AND (
           display_name LIKE 'Suraksha Care %'
           OR display_name LIKE 'Pilot Logistics %'
           OR display_name LIKE 'Kaveri Works %'
           OR display_name LIKE 'Narmada Retail %'
           OR display_name LIKE 'Setu Partners %'
           OR display_name ~ '\\[[0-9a-f]{6,8}\\]$'
           OR display_name ~ '\\s[0-9a-f]{8}$'
         )`,
      [SEED_ORG_IDS],
    );
    const testOrgIds = testOrgRes.rows.map((r) => r.id);

    // 3. Identify synthetic E2E test branches
    const testBranchRes = await client.query(
      `SELECT id FROM branches
       WHERE org_id = ANY($1::uuid[])
          OR label LIKE 'CT Branch%'
          OR label LIKE 'BF Capacity Branch%'
          OR label ~ '\\[[0-9a-f]{6,8}\\]$'
          OR label ~ '\\s[0-9a-f]{8}$'`,
      [testOrgIds],
    );
    const testBranchIds = testBranchRes.rows.map((r) => r.id);

    // 4. Identify synthetic E2E test jobs (belonging to test orgs or matching E2E test title patterns)
    const testJobRes = await client.query(
      `SELECT DISTINCT j.id
       FROM jobs j
       LEFT JOIN job_versions jv ON jv.job_id = j.id
       WHERE j.org_id = ANY($1::uuid[])
          OR j.hiring_org_id = ANY($1::uuid[])
          OR jv.title ~ '\\[[0-9a-f]{6,8}\\]$'
          OR jv.title ~ '\\s[0-9a-f]{8}$'
          OR jv.title LIKE 'Moderation Test Job%'
          OR jv.title LIKE 'Fast Hiring Delivery%'
          OR jv.title LIKE 'Agency Telecaller for MetroKart%'
          OR jv.title LIKE 'Mobile V3 Pilot Role%'
          OR jv.title LIKE 'V2.1 Verified Joining Telecaller%'
          OR jv.title LIKE 'Scoped Access Job%'
          OR jv.title LIKE 'Cohort Retention Delivery%'
          OR jv.title LIKE 'Sync Telecaller%'
          OR jv.title LIKE 'BF Telecaller%'`,
      [testOrgIds],
    );
    const testJobIds = testJobRes.rows.map((r) => r.id);

    // 5. Identify synthetic E2E test campaigns
    const testCampaignRes = await client.query(
      `SELECT id FROM campaigns
       WHERE org_id = ANY($1::uuid[])
          OR hiring_org_id = ANY($1::uuid[])
          OR name ~ '\\[[0-9a-f]{6,8}\\]$'
          OR name ~ '\\s[0-9a-f]{8}$'
          OR name LIKE 'V2.1 Retention Cohort %'
          OR name LIKE '3-Branch Bulk Drive%'
          OR name LIKE 'BF Capacity Test%'
          OR name LIKE 'SLA Dedupe Campaign%'
          OR name LIKE 'Permissions Test Campaign%'
          OR name LIKE 'Agency Client Bulk Campaign%'`,
      [testOrgIds],
    );
    const testCampaignIds = testCampaignRes.rows.map((r) => r.id);

    // Helper: delete from table only if it exists
    const existingTables = new Set(
      (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).rows.map(
        (r) => r.table_name,
      ),
    );
    const execIfTable = async (table, sql, params) => {
      if (!existingTables.has(table)) return;
      await client.query(sql, params);
    };

    // 6. Clean dependent rows in strict FK-safe order
    // Applications & joining/interviews/offers tied to test jobs/orgs/branches/campaigns
    const testAppRes = await client.query(
      `SELECT id FROM applications WHERE job_id = ANY($1::uuid[])`,
      [testJobIds],
    );
    const testAppIds = testAppRes.rows.map((r) => r.id);

    const testJoiningRes = existingTables.has('joining_cases')
      ? await client.query(
          `SELECT id FROM joining_cases
           WHERE org_id = ANY($1::uuid[])
              OR hiring_org_id = ANY($1::uuid[])
              OR job_id = ANY($2::uuid[])
              OR branch_id = ANY($3::uuid[])
              OR application_id = ANY($4::uuid[])`,
          [testOrgIds, testJobIds, testBranchIds, testAppIds],
        )
      : { rows: [] };
    const testJoiningIds = testJoiningRes.rows.map((r) => r.id);

    await execIfTable(
      'ats_sync_records',
      `DELETE FROM ats_sync_records
       WHERE org_id = ANY($1::uuid[]) OR job_id = ANY($2::uuid[]) OR branch_id = ANY($3::uuid[])
          OR batch_id IN (SELECT id FROM ats_sync_batches WHERE org_id = ANY($1::uuid[]) OR source_filename LIKE '%test%' OR source_filename LIKE '%sync%')`,
      [testOrgIds, testJobIds, testBranchIds],
    );
    await execIfTable(
      'ats_sync_batches',
      `DELETE FROM ats_sync_batches WHERE org_id = ANY($1::uuid[]) OR id NOT IN (SELECT DISTINCT batch_id FROM ats_sync_records WHERE batch_id IS NOT NULL)`,
      [testOrgIds],
    );
    await execIfTable(
      'ats_external_id_mappings',
      `DELETE FROM ats_external_id_mappings WHERE org_id = ANY($1::uuid[]) OR external_id ~ '[0-9a-f]{8}'`,
      [testOrgIds],
    );
    await execIfTable(
      'org_ats_connectors',
      `DELETE FROM org_ats_connectors WHERE org_id = ANY($1::uuid[])`,
      [testOrgIds],
    );
    await execIfTable('org_ats_exports', `DELETE FROM org_ats_exports WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);

    await execIfTable(
      'campaign_hire_attribution_events',
      `DELETE FROM campaign_hire_attribution_events
       WHERE from_branch_id = ANY($1::uuid[]) OR to_branch_id = ANY($1::uuid[])
          OR attribution_id IN (
            SELECT id FROM campaign_hire_attributions
            WHERE org_id = ANY($2::uuid[]) OR branch_id = ANY($1::uuid[]) OR campaign_id = ANY($3::uuid[]) OR joining_case_id = ANY($4::uuid[])
          )`,
      [testBranchIds, testOrgIds, testCampaignIds, testJoiningIds],
    );
    await execIfTable(
      'campaign_hire_attributions',
      `DELETE FROM campaign_hire_attributions
       WHERE org_id = ANY($1::uuid[]) OR branch_id = ANY($2::uuid[]) OR campaign_id = ANY($3::uuid[]) OR joining_case_id = ANY($4::uuid[])`,
      [testOrgIds, testBranchIds, testCampaignIds, testJoiningIds],
    );
    await execIfTable(
      'campaign_sla_tasks',
      `DELETE FROM campaign_sla_tasks
       WHERE org_id = ANY($1::uuid[]) OR branch_id = ANY($2::uuid[]) OR job_id = ANY($3::uuid[]) OR campaign_id = ANY($4::uuid[])`,
      [testOrgIds, testBranchIds, testJobIds, testCampaignIds],
    );
    await execIfTable(
      'campaign_target_revisions',
      `DELETE FROM campaign_target_revisions
       WHERE target_id IN (SELECT id FROM campaign_targets WHERE org_id = ANY($1::uuid[]) OR branch_id = ANY($2::uuid[]) OR campaign_id = ANY($3::uuid[]))`,
      [testOrgIds, testBranchIds, testCampaignIds],
    );
    await execIfTable(
      'campaign_targets',
      `DELETE FROM campaign_targets WHERE org_id = ANY($1::uuid[]) OR branch_id = ANY($2::uuid[]) OR campaign_id = ANY($3::uuid[])`,
      [testOrgIds, testBranchIds, testCampaignIds],
    );

    await execIfTable(
      'retention_checkins',
      `DELETE FROM retention_checkins WHERE joining_case_id = ANY($1::uuid[])`,
      [testJoiningIds],
    );
    await execIfTable(
      'joining_checklist_items',
      `DELETE FROM joining_checklist_items WHERE joining_case_id = ANY($1::uuid[])`,
      [testJoiningIds],
    );
    await execIfTable(
      'joining_events',
      `DELETE FROM joining_events WHERE joining_case_id = ANY($1::uuid[])`,
      [testJoiningIds],
    );
    await execIfTable(
      'joining_cases',
      `DELETE FROM joining_cases WHERE id = ANY($1::uuid[])`,
      [testJoiningIds],
    );

    await execIfTable(
      'interview_feedback',
      `DELETE FROM interview_feedback WHERE booking_id IN (SELECT id FROM interview_bookings WHERE application_id = ANY($1::uuid[]) OR slot_id IN (SELECT id FROM interview_slots WHERE job_id = ANY($2::uuid[])))`,
      [testAppIds, testJobIds],
    );
    await execIfTable(
      'interview_panel',
      `DELETE FROM interview_panel WHERE booking_id IN (SELECT id FROM interview_bookings WHERE application_id = ANY($1::uuid[]) OR slot_id IN (SELECT id FROM interview_slots WHERE job_id = ANY($2::uuid[])))`,
      [testAppIds, testJobIds],
    );
    await execIfTable(
      'interview_bookings',
      `UPDATE interview_bookings SET replaces_booking_id = NULL WHERE application_id = ANY($1::uuid[]) OR slot_id IN (SELECT id FROM interview_slots WHERE job_id = ANY($2::uuid[]))`,
      [testAppIds, testJobIds],
    );
    await execIfTable(
      'interview_bookings',
      `DELETE FROM interview_bookings WHERE application_id = ANY($1::uuid[]) OR slot_id IN (SELECT id FROM interview_slots WHERE job_id = ANY($2::uuid[]))`,
      [testAppIds, testJobIds],
    );
    await execIfTable(
      'offers',
      `DELETE FROM offers WHERE application_id = ANY($1::uuid[]) OR branch_id = ANY($2::uuid[])`,
      [testAppIds, testBranchIds],
    );
    await execIfTable(
      'application_answers',
      `DELETE FROM application_answers WHERE application_id = ANY($1::uuid[])`,
      [testAppIds],
    );
    await execIfTable(
      'contact_grants',
      `DELETE FROM contact_grants WHERE application_id = ANY($1::uuid[]) OR org_id = ANY($2::uuid[])`,
      [testAppIds, testOrgIds],
    );
    await execIfTable(
      'application_events',
      `DELETE FROM application_events WHERE application_id = ANY($1::uuid[])`,
      [testAppIds],
    );
    await execIfTable(
      'recruiter_notes',
      `DELETE FROM recruiter_notes WHERE application_id = ANY($1::uuid[])`,
      [testAppIds],
    );
    await execIfTable(
      'messages',
      `DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE org_id = ANY($1::uuid[]) OR application_id = ANY($2::uuid[]))`,
      [testOrgIds, testAppIds],
    );
    await execIfTable(
      'conversations',
      `DELETE FROM conversations WHERE org_id = ANY($1::uuid[]) OR application_id = ANY($2::uuid[])`,
      [testOrgIds, testAppIds],
    );
    await execIfTable(
      'terms_acknowledgements',
      `DELETE FROM terms_acknowledgements WHERE job_id = ANY($1::uuid[])`,
      [testJobIds],
    );
    await execIfTable('applications', `DELETE FROM applications WHERE id = ANY($1::uuid[])`, [testAppIds]);
    await execIfTable('interview_slots', `DELETE FROM interview_slots WHERE job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable('job_state_events', `DELETE FROM job_state_events WHERE job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable('saved_jobs', `DELETE FROM saved_jobs WHERE job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable('sourcing_invites', `DELETE FROM sourcing_invites WHERE job_id = ANY($1::uuid[]) OR org_id = ANY($2::uuid[])`, [testJobIds, testOrgIds]);
    await execIfTable('promotions', `DELETE FROM promotions WHERE job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable('orders', `DELETE FROM orders WHERE target_job_id = ANY($1::uuid[]) OR org_id = ANY($2::uuid[])`, [testJobIds, testOrgIds]);

    // Clear live_version_id & copied_from_job_id before deleting job_versions/jobs
    await client.query(`UPDATE jobs SET live_version_id = NULL WHERE id = ANY($1::uuid[])`, [testJobIds]);
    await client.query(`UPDATE jobs SET copied_from_job_id = NULL WHERE copied_from_job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable(
      'job_sites',
      `DELETE FROM job_sites
       WHERE branch_id = ANY($1::uuid[])
          OR job_version_id IN (SELECT id FROM job_versions WHERE job_id = ANY($2::uuid[]))`,
      [testBranchIds, testJobIds],
    );
    await execIfTable('job_versions', `DELETE FROM job_versions WHERE job_id = ANY($1::uuid[])`, [testJobIds]);
    await execIfTable('jobs', `DELETE FROM jobs WHERE id = ANY($1::uuid[])`, [testJobIds]);
    await client.query(`UPDATE jobs SET campaign_id = NULL WHERE campaign_id = ANY($1::uuid[])`, [testCampaignIds]);
    await execIfTable('campaigns', `DELETE FROM campaigns WHERE id = ANY($1::uuid[])`, [testCampaignIds]);

    await execIfTable('org_branch_scopes', `DELETE FROM org_branch_scopes WHERE branch_id = ANY($1::uuid[]) OR org_id = ANY($2::uuid[])`, [testBranchIds, testOrgIds]);
    await execIfTable('branches', `DELETE FROM branches WHERE id = ANY($1::uuid[])`, [testBranchIds]);

    // Org-level tables for synthetic test orgs
    await execIfTable('organization_brands', `DELETE FROM organization_brands WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('agency_grants', `DELETE FROM agency_grants WHERE client_org_id = ANY($1::uuid[]) OR agency_org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('verification_cases', `DELETE FROM verification_cases WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('org_webhook_deliveries', `DELETE FROM org_webhook_deliveries WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('org_webhooks', `DELETE FROM org_webhooks WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('org_sso_configs', `DELETE FROM org_sso_configs WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('credit_ledger', `DELETE FROM credit_ledger WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('subscriptions', `DELETE FROM subscriptions WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('saved_searches', `DELETE FROM saved_searches WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('job_templates', `DELETE FROM job_templates WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('contact_grants', `DELETE FROM contact_grants WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('blocked_orgs', `DELETE FROM blocked_orgs WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('audit_events', `DELETE FROM audit_events WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('membership_roles', `DELETE FROM membership_roles WHERE membership_id IN (SELECT id FROM org_memberships WHERE org_id = ANY($1::uuid[]))`, [testOrgIds]);
    await execIfTable('org_memberships', `DELETE FROM org_memberships WHERE org_id = ANY($1::uuid[])`, [testOrgIds]);
    await execIfTable('organizations', `DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [testOrgIds]);

    await client.query('COMMIT');

    // Clean synthetic kaveri-works test uploads from apps/api/uploads/brand
    const uploadsDir = path.resolve(process.cwd(), 'apps', 'api', 'uploads', 'brand');
    let removedFiles = 0;
    if (fs.existsSync(uploadsDir)) {
      for (const file of fs.readdirSync(uploadsDir)) {
        if (/^(kaveri-works-|narmada-retail-|setu-partners-|suraksha-care-|pilot-logistics-)/i.test(file)) {
          fs.unlinkSync(path.join(uploadsDir, file));
          removedFiles++;
        }
      }
    }

    console.log('Cleanup complete:', {
      relinkedShowcaseSites: relinked.rowCount,
      removedTestOrgs: testOrgIds.length,
      removedTestBranches: testBranchIds.length,
      removedTestJobs: testJobIds.length,
      removedTestCampaigns: testCampaignIds.length,
      removedTestUploadFiles: removedFiles,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
