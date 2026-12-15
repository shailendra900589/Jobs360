# KaamSetu — V2.3 (ATS/HRMS Sync) & V2.4 (Production Readiness & Employer Pilot) Release Report

**Date**: November 21, 2026  
**Scope**: Audit & verification of V2.1 + V2.2, implementation of V2.3 (ATS/HRMS Sync Pilot Connector), and execution of V2.4 (Production Readiness, Staging Pilot E2E, Backup/Restore Drill & Operational Runbooks).  
**Codebase**: `apps/api` (NestJS 11, PostgreSQL migrations `001`–`006`), `apps/web` (Next.js 15), `scripts/backup-restore-verify.mjs`.

---

## 1. Executive Verdict — Launch Readiness Status

| Environment / Milestone | Status | Decision & Gate |
| --- | --- | --- |
| **Staging & Controlled Employer Pilot (CSV ATS Sync Mode)** | **READY** | All 18/18 automated E2E tests pass across Phases 1–3, V2.1, V2.2, V2.3, and V2.4; production builds succeed with zero errors; live backup & restore verified with 100% row-count parity across 14 tables. |
| **Public Production GA Launch** | **NOT YET MARKED LAUNCH-READY (HOLD)** | Core application logic, database integrity, permissions, privacy, and operational runbooks pass. Public launch remains gated on: **(1)** provisioning live external credentials (`ENABLE_DEMO_ADAPTERS=false` with live SMS/Email OTP, payment gateway if billing enabled, object storage/AV, masked telephony), **(2)** live vendor API credentials for Darwinbox/Zoho/Keka if real-time ATS sync is required, and **(3)** completing a live employer pilot sign-off in staging/prod-like infra. |

---

## 2. Pre-Audit Verification: V2.1 & V2.2 Dependencies

Before building V2.3 and evaluating V2.4, both upstream subsystems were audited and verified against live PostgreSQL:

- **V2.1 Verified Joining, Retention Follow-up & Hiring Outcomes (`004_v2_1_joining_retention.sql`)**: **PASSED (5/5 E2E tests)**
  - Confirmed existing-data migration idempotency (`LEGACY_MANUAL` provenance preserved; pre-existing `ACCEPTED` offers backfilled once).
  - Confirmed single-party confirmation never inflates `Verified Joined`; dual confirmation transitions to `HIRED` (`DUAL_CONFIRMED`) and schedules Day 7 / Day 30 retention check-ins.
  - Confirmed conflicting claims route to `DISPUTED` with Admin-only reasoned resolution, unanswered check-ins remain `UNKNOWN`, and org + assigned-job scoping is enforced.
- **V2.2 Bulk Hiring Control Tower (`005_v2_2_bulk_hiring_control_tower.sql`)**: **PASSED (4/4 E2E tests)**
  - Confirmed 3-branch campaign reconciliation (`reconciled: true`), versioned target revisions (`v1 -> v2`), 1-to-1 hire attribution (`UNIQUE(joining_case_id)` & `UNIQUE(application_id)`), zero double-counting on duplicate events or cross-branch transfers, honest `UNAVAILABLE_INSUFFICIENT_HISTORY` capacity states, SLA reminder deduplication + auto-cancellation, and full org/branch/agency/job scoping across UI, APIs, and exports.

No failing dependencies were found in V2.1 or V2.2; metrics are trustworthy and directly reused by V2.3.

---

## 3. V2.3 — ATS/HRMS Sync Implementation & Verification

Because no live third-party ATS/HRMS vendor credentials or API endpoints exist in this environment, V2.3 implements the **employer-approved `CSV_HRMS_PILOT` connector** with full dry-run preview, external-ID mapping, replay deduplication, out-of-order protection, conflict review queue, and failed-record retry — while keeping live vendor connectors (`DARWINBOX_LIVE`, `ZOHO_RECRUIT_LIVE`, `KEKA_LIVE`) explicitly marked `PENDING_VENDOR_CREDENTIALS` (rejecting live activation attempts with `409 LIVE_VENDOR_CREDENTIALS_PENDING`).

### 3.1 Field Ownership Matrix (System of Record)

| Field / Capability | System of Record | Sync Rule Enforced in Code (`AtsSyncService`) |
| --- | --- | --- |
| Candidate profile, PII & contact consent grants | **KaamSetu** | Never overwritten by ATS/HRMS imports. |
| Candidate-side joining confirmation & retention claim | **KaamSetu** | Candidate always confirms independently; imports cannot forge candidate confirmation. |
| `Verified Joined` (`DUAL_CONFIRMED`) & V2.2 target credit | **KaamSetu** | Computed strictly by V2.1 dual-confirmation rules; ATS cannot force `HIRED` directly (`CONFLICT_REVIEW`). |
| Frozen `job_versions` & acknowledged offer terms | **KaamSetu** | Immutable audit history; never mutated by imports. |
| Approved V2.2 campaign target counts | **KaamSetu** | Versioned in KaamSetu; ATS maps via `campaign_target_id` attribution only. |
| External ATS/HRMS IDs & employee codes | **ATS / HRMS** | Stored in `ats_external_id_mappings` per `(org_id, connector_id, entity_type, external_id)`. |
| Non-terminal application stage updates (`UNDER_REVIEW`..`OFFERED`, `REJECTED`) | **ATS / HRMS (Mapped)** | Applied if event timestamp ≥ `last_external_event_at`; older events ignored as `IGNORED_OUT_OF_ORDER`. |
| Employer-side joining evidence (`JOINING_EVIDENCE` / `JOINED`) | **ATS / HRMS (Employer Evidence)** | Recorded with `source = 'ATS_HRMS_IMPORT'`. Sets `SINGLE_PARTY_CONFIRMED` if candidate hasn't confirmed; upgrades to `DUAL_CONFIRMED` + `HIRED` + V2.2 attribution only when candidate independently confirmed matching start date; routes mismatched dates to `CONFLICT_REVIEW` + V2.1 `DISPUTED`. |

### 3.2 V2.3 Verification Results (All Passed)
- **Additive Migration `006_v2_3_ats_hrms_sync.sql`**: Applied cleanly via `npm run db:migrate`; creates `org_ats_connectors`, `ats_external_id_mappings`, `ats_sync_batches`, and `ats_sync_records` with partial unique index `uq_ats_sync_applied_replay`.
- **Employer Approval Gate**: Unapproved `CSV_HRMS_PILOT` rejects CSV preview/import (`403 CONNECTOR_NOT_APPROVED`); `ORG_OWNER` approval activates connector.
- **Dry-Run Preview**: Validates every row without writing mutations, returning row-level `WILL_APPLY`, `DEDUPLICATED_REPLAY`, `IGNORED_OUT_OF_ORDER`, `CONFLICT_REVIEW`, or `INVALID` errors.
- **Employer-Side Joining Evidence Preserving Candidate Confirmation**:
  - Imported `JOINING_EVIDENCE` on an unconfirmed case marks `employer_confirmed_at` and keeps `confirmation_level = 'SINGLE_PARTY_CONFIRMED'` (verified join count stays `0`).
  - Once candidate independently confirms the matching date, case becomes `DUAL_CONFIRMED` + `HIRED`, retention check-ins are scheduled, and V2.2 Control Tower attributes the hire.
  - Importing `JOINING_EVIDENCE` with a conflicting start date routes the sync record to `CONFLICT_REVIEW` and marks the V2.1 joining case `DISPUTED`.
  - Attempting direct `HIRED` stage override via CSV is blocked and routed to `CONFLICT_REVIEW` (`DIRECT_HIRED_OVERRIDE_BLOCKED`).
- **Replay Deduplication & Out-of-Order Protection**: Re-importing identical `(external_id, idempotency_hash)` returns `DEDUPLICATED_REPLAY` with zero duplicate events; older `event_timestamp` returns `IGNORED_OUT_OF_ORDER`.
- **Failed-Record Retry & Conflict Review Queue**: Recruiter fixes missing external-ID mapping and clicks Retry (`POST /records/:recordId/retry`) → previously `FAILED` row succeeds (`APPLIED`). Authorized recruiter resolves conflict records (`POST /records/:recordId/resolve`) with mandatory audit note.
- **Permission Isolation**: Cross-org requests return `403`; unassigned recruiters receive `403 JOB_ASSIGNMENT_REQUIRED`.
- **Bilingual Recruiter UI**: `EmployerAtsSyncPanel.tsx` integrated into `/employer` → **Integrations** tab with connector approval, field ownership table, dry-run preview & commit workbench, external-ID mapper, sync history, and conflict/retry queue.

---

## 4. V2.4 — Production Readiness & Staging Pilot Verification

### 4.1 Complete Staging Hiring Flow E2E (`Test 2` in `v2_3_v2_4_sync_and_readiness.e2e.spec.ts`)
Executed cleanly end-to-end against live PostgreSQL:
1. New organization + branch creation (`POST /organizations`, `POST /branches`).
2. Unverified employer blocked from publishing (`403 ORG_NOT_VERIFIED`).
3. Verification case submission + Platform Admin approval (`VERIFIED`).
4. Job creation, V2.2 campaign + branch target creation, and job publish (`PUBLISHED`).
5. Candidate searches public discovery (`GET /jobs?q=...`), finds listing, and applies.
6. Recruiter creates capacity-controlled interview slot; candidate books slot.
7. Recruiter sends formal offer; candidate accepts (atomic V2.1 joining case created).
8. Candidate and employer independently confirm joining (`DUAL_CONFIRMED` → `HIRED`).
9. Full reconciliation verified:
   - V2.1 Hiring Outcomes Dashboard: `offer_accepted = 1`, `verified_joined = 1`.
   - V2.2 Branch Control Tower: `approved_target = 2`, `verified_joins = 1`, `remaining_hires = 1`, `upcoming_booked_slots = 1`, `upcoming_open_slots = 2`, `reconciled = true`.

### 4.2 Production Readiness Safeguards Verified

| Check Area | Verification Method | Result |
| --- | --- | --- |
| **Tenant & Branch Permissions** | Cross-org access, branch-scope grant/revoke, unassigned recruiter job scoping, and agency grant revocation tested across `portal`, `v2_1`, `v2_2`, and `v2_3_v2_4` E2E suites | **PASS** |
| **Candidate Consent & Data Access** | Private candidate hidden from talent search; contact consent revocation immediately blocks messaging & calling (`403 CONTACT_CONSENT_REVOKED`); privacy deletion request opts candidate out of discovery immediately | **PASS** |
| **Job Expiry** | Expired job excluded from public `GET /jobs`, blocks apply (`409 JOB_NOT_OPEN`), and omits `JobPosting` JSON-LD on SSR page | **PASS** |
| **Duplicate Events & Concurrency** | `Idempotency-Key` deduplication on applications & offers; `webhook_receipts` deduplication on payment webhooks; `uq_ats_sync_applied_replay` on CSV imports; `FOR UPDATE` row lock on concurrent slot booking race (`201` + `409`) | **PASS** |
| **Notification & Webhook Failure Resilience** | `notification_preferences` opt-out respected (`IN_APP` disabled suppresses delivery cleanly without throwing); failed outbound webhooks logged in `org_webhook_deliveries` and replayed via `/replay` DLQ endpoint | **PASS** |
| **Billing & Credit Ledger** | HMAC-signed checkout webhook -> idempotent credit grant -> GST invoice -> replayed webhook deduped -> refund credit reversal tested in `portal.e2e.spec.ts` (Note: runs on `DEMO_HOSTED_CHECKOUT` locally) | **PASS (Demo Gateway)** |
| **Health & Readiness Probes** | `GET /api/v1/health` (`200 ok`) and `GET /api/v1/health/ready` (`200 ready`, DB connected, `migrations_applied: 6`, outbox & webhook queue metrics) | **PASS** |
| **Live Backup & Restore Drill** | Executed `npm run db:verify-backup` against live PostgreSQL: dumped `1,785.4 KB` (`sha256=798515bb9015d986...`), restored into fresh isolated DB `job_portal_restore_verify_*`, verified **100% exact row-count parity across all 14 critical tables**, dropped temp DB cleanly | **PASS** |
| **Automated Test Suites** | `npm test` — **4/4 test files, 18/18 tests passed** (`portal`, `v2_1_joining_retention`, `v2_2_control_tower`, `v2_3_v2_4_sync_and_readiness`) | **PASS** |
| **Production Workspace Builds** | `npm run build` — `@kaamsetu/api` (`nest build`) and `@kaamsetu/web` (`next build` + TypeScript & ESLint checks) succeeded with exit code 0 | **PASS** |
| **Operational Documentation** | Created `PRODUCTION_OPERATIONS.md` covering deployment, zero-downtime rollback, env vars, monitoring/alerts, backup/restore, and recruiter onboarding | **PASS** |

---

## 5. Transparent Classification: Passed vs. Demo-Only vs. Pending Live Credentials / Pilot

### 5.1 What Passed (Production-Ready Code, Schema & Verified Behavior)
- Complete relational PostgreSQL schema (`001`–`006`) with composite FKs, constraints, partial unique indexes, and transactional `outbox_events` / `audit_events`.
- Core marketplace lifecycle: org verification, immutable `job_versions`, bilingual EN/HI discovery & synonym search, commute estimates, two-path apply, concurrency-safe interviews, Walk-in HMAC pass, offers, moderation, and SEO SSR.
- V2.1 Verified Joining, Retention Follow-up & Hiring Outcomes Dashboard.
- V2.2 Bulk Hiring Control Tower (3-branch targets, revisions, 1-to-1 attribution, reconciliation, capacity estimates, SLA reminders, scoped exports).
- V2.3 Employer-approved `CSV_HRMS_PILOT` sync engine, field ownership guardrails, dry-run preview, external-ID mapping, replay dedupe, out-of-order guard, conflict review queue, failed-record retry, and recruiter UI.
- V2.4 Health/readiness probes, backup/restore verification script, and `PRODUCTION_OPERATIONS.md`.

### 5.2 What Is Currently Demo-Only (Local Adapters Active When `ENABLE_DEMO_ADAPTERS=true`)
- `DEMO_OTP_ADAPTER`: Fixed local OTP (`123456`) for phone/email login.
- `DEMO_HOSTED_CHECKOUT`: Simulated hosted payment checkout triggering the real HMAC-signed payment webhook pipeline.
- `DEMO_MASKED_TELEPHONY`: Simulated masked call bridge enforcing real `contact_grants` and recording `contact_events`.
- `DEMO_SSO_ADAPTER`: Simulated OIDC/SAML sign-in validating per-org SSO domain configuration.
- `DEMO_HEURISTIC_PARSER`: Local heuristic resume parser (requires explicit candidate confirmation).
- Local resume metadata storage with `CLEAN_DEMO` antivirus scan marker.
- Locality Haversine distance/time estimate (clearly labeled approximate; no live routing API).
- `CSV_HRMS_PILOT` operates on employer-uploaded CSV files rather than automated vendor API polling/webhooks.

### 5.3 What Still Requires Live Credentials or an Employer Pilot Before GA Launch
1. **Live OTP & Notification Delivery**: MSG91/Twilio SMS with India DLT template approval + SES/SMTP email provider (`ENABLE_DEMO_ADAPTERS=false`).
2. **Live Payment Gateway (if billing enabled at launch)**: Razorpay or Stripe live merchant keys & webhook secret + GST invoicing legal sign-off.
3. **Private Object Storage & Antivirus Scanning**: S3/R2 bucket with private signed URLs and live ClamAV scanning worker for candidate resumes/verification docs.
4. **Live Masked Telephony (if voice calling enabled at launch)**: Exotel / Knowlarity / Twilio virtual number credentials.
5. **Live Enterprise SSO IdP Testing (if enterprise SSO enabled at launch)**: Real Okta / Entra ID / Google Workspace tenant handshake.
6. **Live ATS/HRMS Vendor API Credentials (V2.3 Phase 2)**: Employer-provisioned API credentials & webhook secrets for `DARWINBOX_LIVE`, `ZOHO_RECRUIT_LIVE`, or `KEKA_LIVE` (currently marked `PENDING_VENDOR_CREDENTIALS`).
7. **Managed Production Infrastructure & Live Employer Pilot**: Managed PostgreSQL with automated WAL/PITR backups, TLS termination, external APM/log alerting wired to `/api/v1/health/ready`, and sign-off from at least one live pilot employer completing a real hiring cohort end-to-end.
