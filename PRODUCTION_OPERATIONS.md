# KaamSetu — Production Operations, Deployment, Rollback & Onboarding Runbook (V2.4)

Applies to: **KaamSetu Job Portal** (`apps/api` NestJS 11 + `apps/web` Next.js 15 + PostgreSQL 16+, Migrations `001`–`006`).

---

## 1. Environment Variables Reference

All secrets MUST be injected via a secret manager (AWS Secrets Manager, GCP Secret Manager, Vault, or Kubernetes Secrets) — never committed to `.env` or source control.

### 1.1 API Server (`apps/api`)

| Variable | Required in Prod | Default (Local Only) | Purpose & Security Rules |
| --- | --- | --- | --- |
| `NODE_ENV` | **Yes** (`production`) | `development` | Enables `Secure` flag on `httpOnly` auth cookies and production optimizations. |
| `DATABASE_URL` | **Yes** | `postgresql://postgres:postgres@127.0.0.1:5432/job_portal` | UTF-8 PostgreSQL 16+ connection URI with TLS (`?sslmode=require` in prod). |
| `API_PORT` | No | `4000` | HTTP port bound by NestJS API. |
| `CORS_ORIGIN` | **Yes** | `http://localhost:3000` | Exact allowed frontend origin(s) for credentialed CORS requests. |
| `JWT_ACCESS_SECRET` | **Yes** | dev placeholder | Minimum 32-byte high-entropy secret for access JWT signing. Rotate via dual-key rollout if compromised. |
| `JWT_REFRESH_SECRET` | **Yes** | dev placeholder | Distinct minimum 32-byte secret for rotating refresh-token family signing. |
| `WALKIN_HMAC_SECRET` | **Yes** | dev placeholder | Minimum 32-byte HMAC secret signing short-lived Walk-in Pass check-in codes (`KS-...`). |
| `PAYMENT_WEBHOOK_SECRET` | **Yes** (if billing live) | `demo-payment-webhook-secret` | Live gateway webhook HMAC secret (Razorpay/Stripe). |
| `ENABLE_DEMO_ADAPTERS` | **Yes** (`false` in prod) | `true` | **MUST be `false` in production** to disable fixed OTP (`123456`), Demo SSO, Demo Hosted Checkout, and local mock adapters. |
| `DEMO_AUTH_OTP_CODE` | No (remove in prod) | `123456` | Used only when `ENABLE_DEMO_ADAPTERS=true`. Ignored when `false`. |
| `SEARCH_ENGINE` | No | `postgres` | `postgres` (FTS + `pg_trgm` + bilingual synonyms) or `opensearch` when OpenSearch cluster is provisioned. |

### 1.2 Web Application (`apps/web`)

| Variable | Required in Prod | Default (Local Only) | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | **Yes** | `http://localhost:4000/api/v1` | Public HTTPS API base URL reachable by user browsers. |
| `INTERNAL_API_URL` | Recommended | Falls back to `NEXT_PUBLIC_API_URL` | Cluster-internal API URL for Next.js SSR fetches (`/jobs/[slug]`, `/companies/[slug]`, `/sitemap.xml`). |
| `NEXT_PUBLIC_SITE_URL` | **Yes** | `http://localhost:3000` | Canonical HTTPS origin for SSR metadata, `JobPosting` JSON-LD, `sitemap.xml`, and `robots.txt`. |

### 1.3 Pending External Provider Variables (Required Before GA Cutover)

These integrations are intentionally marked `PENDING` / `blocked` until live vendor credentials are provisioned:
- **SMS / Email OTP**: `SMS_PROVIDER_API_KEY`, `SMS_DLT_ENTITY_ID`, `SMS_DLT_TEMPLATE_ID`, `SMTP_HOST` / `SES_REGION`
- **Payments (if billing enabled)**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`
- **Masked Telephony**: `TELEPHONY_API_KEY`, `TELEPHONY_VIRTUAL_NUMBER`
- **Object Storage & AV**: `S3_BUCKET`, `S3_REGION`, `CLAMAV_HOST`
- **Live ATS/HRMS Connectors**: `DARWINBOX_API_KEY`, `ZOHO_RECRUIT_CLIENT_ID`, `KEKA_CLIENT_ID` (Pilot uses approved `CSV_HRMS_PILOT`)

---

## 2. Deployment Procedure (Zero-Downtime Additive Release)

All KaamSetu SQL migrations (`001` through `006`) are **strictly additive and idempotent** (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`), tracked in `schema_migrations`.

### Pre-Deployment Gate
1. Confirm CI passes all 4 E2E test suites (`npm test`) and both workspace production builds (`npm run build`).
2. Take an on-demand pre-release database snapshot (see Section 5) and confirm checksum & restoreability.
3. Verify `ENABLE_DEMO_ADAPTERS=false` and production secrets are set in the target environment.

### Release Steps
```bash
# 1. Install locked dependencies & build both workspaces
npm ci
npm run build

# 2. Apply pending additive SQL migrations (safe while previous app version is live)
npm run db:migrate

# 3. Verify migration count via DB or readiness endpoint
# Expected latest migration: 006_v2_3_ats_hrms_sync.sql

# 4. Roll out API pods/containers (`apps/api`)
# Wait for GET /api/v1/health/ready -> HTTP 200 {"status":"ready","database":"connected"}

# 5. Roll out Web pods/containers (`apps/web`)
# Smoke-test HTTP 200 on /, /jobs, /employer, /candidate, /admin, /sitemap.xml, /robots.txt
```

### Post-Deployment Smoke Checks
1. `GET /api/v1/health` returns `200 {"status":"ok"}`.
2. `GET /api/v1/health/ready` returns `200` with `database: "connected"`, `migrations_applied >= 6`, `demo_adapters_enabled: false` (in production).
3. `GET /api/v1/jobs` returns published, non-expired listings only.
4. Confirm SSR `JobPosting` JSON-LD renders on an active `/jobs/<slug>` page.

---

## 3. Rollback Procedure

### 3.1 Application Rollback (Fastest — < 2 minutes)
Because migrations `001`–`006` are additive (no destructive column drops or renames):
1. Redeploy the previous container image / build artifact for `apps/api` and `apps/web`.
2. Verify `GET /api/v1/health/ready` returns `200`.
3. **Do NOT drop additive tables or columns** created by newer migrations during an emergency rollback; existing V1/V2.1/V2.2 queries continue operating safely against the schema.

### 3.2 Connector / Feature Containment (Zero-Restart Mitigation)
- **Pause an employer's ATS/HRMS CSV connector**: `ORG_OWNER` or `PLATFORM_ADMIN` disables the connector in `org_ats_connectors` (`status = 'PAUSED'`) to immediately stop further CSV imports while preserving audit logs and review queue records.
- **Stop outbound webhooks**: Disable the failing endpoint via `/api/v1/organizations/:orgId/webhooks`; failed deliveries remain safely in `org_webhook_deliveries` for later DLQ replay.
- **Suspend a policy-violating job or org**: Platform Admin uses `/admin` moderation action to immediately remove listings from public search and block new applications (`409 JOB_NOT_OPEN`).

### 3.3 Database Point-in-Time Restore (Catastrophic Data Loss Only)
1. Put API & Web in maintenance mode (stop incoming writes).
2. Restore the latest verified `pg_dump` or managed PostgreSQL PITR snapshot to a clean target database.
3. Run `npm run db:migrate` to confirm schema alignment.
4. Run row-count sanity checks across critical tables (`organizations`, `jobs`, `applications`, `offers`, `joining_cases`, `campaign_hire_attributions`, `audit_events`).
5. Point `DATABASE_URL` to the restored instance and resume traffic.

---

## 4. Monitoring, Health Probes & Alerting

### 4.1 Built-in Health & Readiness Endpoints
- **Liveness Probe**: `GET /api/v1/health`
  - Returns `200` when the NestJS process is responsive. Use for container `livenessProbe` (interval: 15s, timeout: 3s).
- **Readiness Probe**: `GET /api/v1/health/ready`
  - Executes live `SELECT 1`, verifies `schema_migrations` count & latest applied file, and reports operational queue metrics:
    - `outbox_pending_events` (`outbox_events` where `status = 'PENDING'`)
    - `webhook_failed_or_dlq` (`org_webhook_deliveries` where `status IN ('FAILED', 'DEAD_LETTER')`)
  - Returns `503` if PostgreSQL is unreachable so load balancers drain traffic immediately.

### 4.2 Recommended Alert Thresholds

| Metric / Signal | Source | Warning | Critical | Action |
| --- | --- | --- | --- | --- |
| Readiness probe failure | `GET /api/v1/health/ready` | 1 pod failing | > 1 pod or > 60s | Inspect DB connectivity, connection pool saturation, or recent deploy. |
| API 5xx error rate | Reverse proxy / APM | > 0.5% over 5m | > 2% over 5m | Check structured NestJS error logs and rollback if correlated with deploy. |
| API p95 latency | Reverse proxy / APM | > 400ms | > 1000ms | Inspect slow SQL queries (`pg_stat_statements`) & search indexes. |
| Outbox lag | `outbox_pending_events` | > 100 pending > 5m | > 1000 pending > 10m | Check outbox consumer worker health. |
| Webhook DLQ buildup | `webhook_failed_or_dlq` | > 10 failed | > 50 failed | Inspect target endpoint status; notify org admin; replay via `/replay`. |
| ATS sync conflicts / failures | `ats_sync_records` (`CONFLICT_REVIEW`, `FAILED`) | > 5% of batch | > 20% of batch | Review CSV header/external-ID mappings and resolve in `/employer` Integrations tab. |
| Unresolved joining disputes | `joining_cases` (`lifecycle_state = 'DISPUTED'`) | > 5 open > 48h | > 15 open > 48h | Platform Admin triage in `/admin` Joining Disputes queue. |
| Database disk / connections | PostgreSQL telemetry | > 75% capacity | > 90% capacity | Scale storage / tune PgBouncer pool size. |

---

## 5. Backup & Restore Verification Procedure

### 5.1 Production Backup Policy
- **Automated Daily Snapshots**: Encrypted `pg_dump --format=custom` (or managed RDS/Cloud SQL automated snapshots) retained for 30 days.
- **Continuous WAL Archiving**: Point-in-time recovery (PITR) window of at least 7 days.
- **Weekly Automated Restore Drill**: Restore the latest snapshot into an isolated staging/temp database and verify table row counts and checksum integrity.

### 5.2 Automated Verification Script (Included in Repo)
Run the repository's real backup & restore verification script at any time against the configured `DATABASE_URL`:

```bash
npm run db:verify-backup
```

What `scripts/backup-restore-verify.mjs` performs:
1. Exports a consistent backup of the live PostgreSQL database (uses native `pg_dump`/`psql` automatically when installed, or full logical SQL/JSON export with SHA-256 checksum when running with slim embedded Postgres).
2. Provisions a fresh temporary PostgreSQL database (`job_portal_restore_verify_<timestamp>`).
3. Restores schema & all table rows into the isolated database.
4. Verifies exact row-count equality across all 14 critical tables (`schema_migrations`, `organizations`, `branches`, `jobs`, `applications`, `offers`, `joining_cases`, `retention_checkins`, `campaigns`, `campaign_targets`, `campaign_hire_attributions`, `org_ats_connectors`, `ats_sync_batches`, `audit_events`).
5. Drops the temporary verification database cleanly and outputs a structured verification summary.

---

## 6. Employer Pilot & Recruiter Onboarding Checklist

Follow this step-by-step sequence when onboarding a pilot employer onto KaamSetu:

### Step 1 — Organization Verification (Platform Admin + Employer Owner)
- [ ] Employer `ORG_OWNER` signs in and creates the Organization profile with legal name, GSTIN/CIN, and primary worksite Branches (`/employer` → Branches).
- [ ] Employer submits Verification Case (`POST /api/v1/organizations/:orgId/verification-cases`) with GSTIN/business proof.
- [ ] Platform Admin reviews evidence in `/admin` → Verification Queue and marks organization `VERIFIED` (recording verification scope & timestamp).
- [ ] Confirm employer can now transition jobs from `DRAFT` → `PUBLISHED`.

### Step 2 — Team Roles, Branch Scopes & Job Assignments
- [ ] Add team members with least-privilege roles (`ORG_OWNER`, `HR_MANAGER`, `RECRUITER`, `INTERVIEWER`, `BILLING_ADMIN`).
- [ ] For multi-branch hiring, configure `org_branch_scopes` so regional recruiters only view and act on their assigned branches.
- [ ] Assign recruiters explicitly to specific jobs (`org_job_assignments`) where per-job access boundaries are required.
- [ ] If using staffing agencies, create time-bounded `agency_grants` with explicit branch/role scope (client name is automatically disclosed to candidates on job pages).

### Step 3 — Job Terms Card & Bulk Campaign Setup
- [ ] Create bilingual (EN + HI) job listings with accurate fixed pay range, pay basis, separate incentives, shift hours, weekly offs, and work-mode disclosures. Never include candidate advance-fee language (blocked automatically).
- [ ] For multi-branch hiring drives, create a Campaign in `/employer` → **Control Tower** and set approved `branch × role` headcount targets with target dates.
- [ ] Create capacity-controlled interview slots (`WALK_IN` / `IN_PERSON` / `PHONE` / `VIDEO`) ahead of publishing.

### Step 4 — Verified Joining & Retention Workflow (V2.1)
- [ ] Issue formal offers via KaamSetu (`POST /offers`) so candidate acceptance atomically opens a `joining_case`.
- [ ] Train recruiters that **single-party employer confirmation does NOT inflate `Verified Joined`** — both employer and candidate confirm actual joining (`DUAL_CONFIRMED`) to count as a verified join and credit the V2.2 Control Tower target.
- [ ] Monitor `/employer` → **Verified Joining** queue daily for Upcoming, At Risk, Pending Confirmation, and Disputed cases.
- [ ] Record Day 7 and Day 30 retention check-ins; escalate any conflicting start-date claims to Platform Admin dispute review.

### Step 5 — Optional ATS/HRMS Sync Pilot (V2.3)
- [ ] `ORG_OWNER` explicitly approves `CSV_HRMS_PILOT` in `/employer` → **Integrations**.
- [ ] Map external HRMS/ATS IDs to KaamSetu `application_id` / `offer_id` / `joining_case_id` / `campaign_target_id` (or include them in CSV columns).
- [ ] Always run **Dry-Run Preview** before committing a CSV batch to verify row-level outcomes (`WILL_APPLY`, `DEDUPLICATED_REPLAY`, `IGNORED_OUT_OF_ORDER`, `CONFLICT_REVIEW`, `INVALID`).
- [ ] Review any `CONFLICT_REVIEW` or `FAILED` rows in the **Conflict Review & Retry Queue** — never overwrite candidate-owned joining claims without candidate confirmation or Admin dispute resolution.
