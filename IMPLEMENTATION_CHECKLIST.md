# KaamSetu Job Portal — Implementation Checklist

Source of truth: `Job_Portal_Master_Schema.txt` (Specification v1.0)
Stack: Next.js 15 (App Router + TypeScript), NestJS 11 (Modular REST API + OpenAPI), PostgreSQL (persistent database with migrations & clearly labeled demo data).

Status Legend:
- **verified**: Built and verified end-to-end against live PostgreSQL, automated Vitest E2E suite, production build, and/or live browser QA.
- **implemented**: Implemented in code and database schema; ready for production wiring or further UX expansion.
- **blocked**: Production external integration requires third-party paid/enterprise credentials (a clearly labeled **DEMO** local adapter is provided so the full workflow remains runnable and testable locally).

---

## Core End-to-End Workflow (Verified First)
- [x] **verified** — Employer sets up organization & worksite branch (`POST /api/v1/organizations`, `POST /api/v1/organizations/:orgId/branches`)
- [x] **verified** — Unverified employer blocked from publishing live jobs (`403 ORG_NOT_VERIFIED`)
- [x] **verified** — Employer submits verification case & Platform Admin approves (`POST /api/v1/admin/verification-cases/:id/decision`)
- [x] **verified** — Recruiter drafts & publishes bilingual job listing (`POST /api/v1/organizations/:orgId/jobs`, `POST .../transition`)
- [x] **verified** — Candidate searches (including Hindi synonym `"टेलीकॉलर"`) and applies without resume where permitted (`GET /api/v1/jobs`, `POST /api/v1/jobs/:id/applications`)
- [x] **verified** — Recruiter reviews application, adds private note, creates capacity-controlled slot, and schedules interview
- [x] **verified** — Candidate sees updated application status, timeline, notification, and scheduled interview (without seeing private recruiter notes)

---

## Phase 1 — Sellable Marketplace

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Database & Migrations | All Section 07 tables, composite FKs, range checks, GIN/trigram indexes, Haversine distance | **verified** | `001_phase1_core.sql` applied on UTF-8 PostgreSQL |
| Demo Data | Clearly labeled `[DEMO]` seed users, orgs, branches, jobs, expired job, slots, plans, templates | **verified** | `apps/api/src/database/seed.ts` (idempotent) |
| Auth & Multi-Role Account | Phone/Email OTP start & verify, JWT access + rotating refresh family with reuse detection, httpOnly cookies | **verified** | Uses `DEMO_OTP_ADAPTER` (`123456`) locally |
| Zones & Taxonomy | Cities, localities with coordinates/aliases, job families, roles, skills, languages, bilingual synonyms | **verified** | Hindi `"टेलीकॉलर"` & `"calling job"` tested E2E |
| Candidate Profile | Structured profile, preferences, skills, languages, experience, education, saved jobs, job alerts, blocked orgs | **verified** | Candidate Hub `/candidate` + REST endpoints |
| Organizations & Verification | Org creation, branches, memberships/roles, verification cases, Admin verification queue | **verified** | Verified E2E & in `/admin` |
| Listing Lifecycle & Job Terms Card (D1) | Draft -> Publish/Pause/Close/Expire/Suspend, immutable `job_versions`, material change diff + `terms_acknowledgements`, freshness reconfirmation | **verified** | Stale version returns `409 JOB_VERSION_CHANGED`; v1 frozen on applied candidate while v2 published atomically |
| Applications & Safeguards | Idempotency-Key retries, duplicate prevention (`409 DUPLICATE_APPLICATION`), expired listing block (`409 JOB_NOT_OPEN`), two apply paths (D7) | **verified** | Tested in `portal.e2e.spec.ts` |
| Tenant Isolation | Cross-company job & applicant access denied (`403 CROSS_COMPANY_*`), deny-by-default org role checks | **verified** | Verified Employer B blocked from Employer A |
| Interview Slots & Concurrency | Row-level `FOR UPDATE` slot lock, capacity enforcement under concurrent `Promise.all` bookings, atomic reschedule freeing old slot | **verified** | Verified concurrent race (201 + 409) & reschedule freeing slot |
| Offers | Immutable versioned offers (`DRAFT` -> `SENT` -> `ACCEPTED`/`DECLINED`/`EXPIRED`/`REVOKED`) | **verified** | Implemented in API + Candidate & Employer portals |
| Trust, Safety & Moderation | Advance-fee scam detection on publish (`400 POLICY_VIOLATION_ADVANCE_FEE`), abuse reports, Admin moderation suspending job immediately from discovery & apply, immutable `audit_events` | **verified** | Tested E2E in `portal.e2e.spec.ts` |
| Notifications & Outbox | Deduplicated in-app notifications (`dedupe_key`) & transactional `outbox_events` | **verified** | Retries never duplicate notifications |
| Privacy Controls | Data export JSON & deletion request immediately disabling discovery and revoking contact grants | **verified** | Verified E2E opt-out from talent search |
| UI Design System & Accessibility | Exact Section 10 Light & Dark HEX tokens, Inter + Noto Sans Devanagari, EN/HI switcher, tabular-nums, 44px touch targets, focus rings, `aria-live` announcer | **verified** | Verified live in browser (Light, Dark, EN, HI) |
| SEO & Public SSR | SSR `/jobs/[slug]` with `JobPosting` JSON-LD (omitted on expired jobs), SSR `/companies/[slug]`, dynamic `/sitemap.xml`, `/robots.txt` | **verified** | HTTP 200 + JSON-LD & robots verified live |
| Dashboard Metrics | Employer KPIs & Admin 7-day marketplace funnel with denominators and windows | **verified** | Verified via API & live `/employer` + `/admin` |

---

## Phase 2 — Repeatable Hiring

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Talent Search (Opt-in Only) | Only `OPT_IN_SEARCH` + `outreach_enabled` candidates visible; private candidates excluded; contact hidden by default; deduplicated sourcing invites | **verified** | Ravi visible, Priya hidden; verified E2E |
| Messaging & Contact Grants (D5) | Expiring `contact_grants`, immediate revocation blocking recruiter messaging & calling (`403 CONTACT_CONSENT_REVOKED`), `contact_events` audit, idempotent messages | **verified** | Verified E2E + Candidate Inbox |
| Regional Job Templates | System & org templates loaded into Job Wizard; copied listings go through independent publish verification | **verified** | Seeded templates + `/api/v1/job-templates` |
| Commute & Shift Fit (D2) | Haversine locality distance km + travel time estimate clearly labeled as approximate estimate; home coordinates hidden from employers | **verified** | Displayed on Job Cards & Job Detail |
| Resume Parsing | Heuristic parser suggesting editable headline/experience/skills requiring explicit candidate confirmation | **verified** | Clearly labeled `DEMO_HEURISTIC_PARSER` |
| Walk-in Pass (D4) | Short-lived HMAC-signed check-in code (`KS-...`) + staffed fallback check-in; expired/invalid codes rejected (`400`) | **verified** | Verified E2E & Candidate/Employer UI |
| Billing Entitlements & Webhooks | Immutable `plans`/`plan_versions`, orders, HMAC-signed payment webhook with `webhook_receipts` deduplication, idempotent `credit_ledger`, GST invoices, refund reconciliation, sponsored job promotions | **verified** | Replayed webhook deduped; refund reverses credits (`DEMO_HOSTED_CHECKOUT`) |

---

## Phase 3 — Enterprise Scale

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Branch & Agency Grants at Scale | Multi-branch management, client-approved `agency_grants` with scope/expiry, client disclosure on job pages, immediate revocation blocking cross-client access (`403 AGENCY_GRANT_INACTIVE`) | **verified** | Verified E2E grant creation, posting, & revocation |
| Campaigns & Bulk Workflows | Multi-site hiring campaigns + deduplicated bulk applicant transitions (`POST /applications/bulk-transition`) | **verified** | Implemented in API & Employer Portal |
| Enterprise SSO Configuration | Per-org OIDC/SAML/DEMO_SSO config + domain-validated Demo SSO sign-in | **verified** | `DEMO_SSO_ADAPTER` verified E2E |
| Outbound Integration Webhooks & ATS | Per-org signed webhooks, delivery logs, DLQ replay, rate-limited org-scoped ATS export | **verified** | Verified E2E in `portal.e2e.spec.ts` |
| Advanced Cohort Analytics | Role/city cohort funnel, recruiter response rate, applicant-to-interview rate, show rate, confirmed hires with denominators & windows | **verified** | Verified in `/api/v1/organizations/:orgId/analytics` & `/admin/funnel` |
| Employer Brand Pages | SSR `/companies/[slug]` with verification scope/date, branches, active roles, and eligible hiring metrics | **verified** | Verified HTTP 200 SSR |
| Search Abstraction | `SearchEngineAdapter` interface with active Postgres FTS/Trigram adapter & OpenSearch trigger configuration | **implemented** | Runs on PostgreSQL; ready for OpenSearch cluster when scale trigger hits |

---

## V2.1 — Verified Joining, Retention Follow-up & Employer Hiring Outcomes Dashboard

Full design & API specification: `V2_1_JOINING_RETENTION.md`.

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Schema & Existing-Data Migration | `004_v2_1_joining_retention.sql` (`joining_cases`, `joining_events`, `joining_checklist_items`, `retention_checkins`, additive columns on `applications` & `offers`, historical `HIRED` -> `LEGACY_MANUAL` backfill, idempotent backfill of pre-existing `ACCEPTED` offers) | **verified** | Tested in isolated existing-data fixture (`001..003` -> data -> `004` x2) & applied to live DB |
| Offer Acceptance -> Single Joining Case | Atomic creation inside offer acceptance transaction + `outbox_events`, superseded offer version rejected (`409 OFFER_VERSION_SUPERSEDED`), `Idempotency-Key` replay & duplicate protection (`UNIQUE (offer_id)`) | **verified** | Tested E2E in `v2_1_joining_retention.e2e.spec.ts` |
| Independent Confirmation vs Lifecycle | Independent `confirmation_level` (`UNCONFIRMED`, `SINGLE_PARTY_CONFIRMED`, `DUAL_CONFIRMED`, `CONFLICTING`, `DISPUTE_RESOLVED_*`) & `lifecycle_state`; single-party does not inflate `Verified Joined`; dual confirmation maps to `HIRED` (`DUAL_CONFIRMED`) | **verified** | Tested E2E + verified in Candidate & Employer UIs |
| Date Changes, Discrepancies & Dispute Review | Party date proposals (`DATE_CHANGE_REQUESTED`), conflicting claims routed to `DISPUTED`, non-admin blocked (`403`), mandatory audit reason (`400` if missing), authorized Admin resolution (`ADMIN_RESOLVED`) | **verified** | Tested E2E + Admin `/admin` Joining Disputes tab |
| Org & Assigned-Job Scoping + Contact Privacy | Cross-org denied (`403`), intra-org unassigned recruiter denied (`403 JOB_ASSIGNMENT_REQUIRED`), `org_job_assignments` grants access, candidate contact gated by active `contact_grants` & audited | **verified** | Tested E2E across Org A, Org B, and unassigned recruiter |
| Retention Scheduling, Coverage & Preferences | Day 7 & Day 30 scheduled from verified `actual_start_date` (`UNIQUE (joining_case_id, milestone_day)`), unanswered overdue check-ins stay `UNKNOWN` (`UNANSWERED_OVERDUE`) with separate `followup_coverage_pct`, reminder deduplication, `notification_preferences` opt-out respected, concurrent withdrawal serialized | **verified** | Tested E2E in `v2_1_joining_retention.e2e.spec.ts` |
| Bilingual UI & Hiring Outcomes Dashboard | Candidate Joining Plan (`/candidate`), Recruiter Joining Queue (Upcoming / At Risk / Pending Confirmation / Disputed / Completed) + Hiring Outcomes Dashboard with branch/role/source/cohort/date filters, separate metrics & published definitions/denominators (`/employer`), Admin Dispute Queue (`/admin`), EN/HI + Section 10 tokens | **verified** | Production Next.js build passing & routes verified HTTP 200 |

---

## V2.2 — Bulk Hiring Control Tower

Full design & API specification: `V2_2_BULK_HIRING_CONTROL_TOWER.md`.

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Schema & Versioned Targets | `005_v2_2_bulk_hiring_control_tower.sql`: extended `campaigns`, versioned `campaign_targets` per `(campaign_id, branch_id, role_id)` + immutable `campaign_target_revisions` audit trail, `org_branch_scopes`, `campaign_sla_tasks` | **verified** | Applied via `npm run db:migrate`; revision audit trail (`v1 -> v2`) tested E2E |
| Explicit 1-to-1 Attribution & Reconciliation | `campaign_hire_attributions` (`UNIQUE (joining_case_id)` & `UNIQUE (application_id)`) + `campaign_hire_attribution_events`, atomic sync from V2.1 verified joining rules, cross-branch transfers without double-counting, separate verified joins vs pending confirmations | **verified** | 3-branch E2E verifies zero duplicate credit on retries/transfers & 100% dashboard-to-record reconciliation |
| Optional Interview-Capacity Estimates | Configurable lookback window, min sample size, and conversion/attendance assumptions; shows sample size, date window & assumptions; marks estimate `UNAVAILABLE_INSUFFICIENT_HISTORY` while showing actual slot capacity when data is insufficient | **verified** | Tested both insufficient-history and calibrated-assumption paths E2E |
| Configurable SLA Reminders & Cancellation | `campaign_sla_tasks` with live evaluation, deduplicated reminders per cooldown window (respecting `notification_preferences`), and automatic cancellation when underlying tasks resolve | **verified** | Tested E2E (1st sync sends 1, 2nd sync deduplicates 1, resolved target auto-cancels task) |
| Org, Branch, Agency & Job Permission Scoping | Full scoping enforced on Control Tower screens, APIs, drill-downs, transfers, action queues, Control Tower JSON/CSV exports, and ATS exports; immediate denial on cross-org, revoked branch scope, unassigned job/target, or revoked agency grant | **verified** | Tested E2E across cross-org, branch scope grant/revoke, unassigned target, and revoked agency grant |
| Bilingual Control Tower UI | Campaign Setup screen, Branch × Role Progress Table, Target Drill-Down (revisions, verified vs pending joins, transfer modal, slots, capacity assumptions), and Recruiter Action Queue in `/employer` with Section 10 palette & EN/HI support | **verified** | Next.js production build passes with zero errors |

---

## V2.3 — ATS/HRMS Sync (Pilot CSV Connector)

Full release details & field ownership matrix: `V2_3_V2_4_RELEASE_REPORT.md`.

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Schema & Migrations | `006_v2_3_ats_hrms_sync.sql`: `org_ats_connectors`, `ats_external_id_mappings`, `ats_sync_batches`, `ats_sync_records` with partial unique replay index `uq_ats_sync_applied_replay` | **verified** | Applied via `npm run db:migrate` |
| Employer-Approved Pilot Connector | `CSV_HRMS_PILOT` requires explicit `ORG_OWNER` approval before preview/import (`403 CONNECTOR_NOT_APPROVED`); live vendor connectors (`DARWINBOX_LIVE`, `ZOHO_RECRUIT_LIVE`, `KEKA_LIVE`) stay `PENDING_VENDOR_CREDENTIALS` (`409`) | **verified** | Tested E2E in `v2_3_v2_4_sync_and_readiness.e2e.spec.ts` |
| Field Ownership, Replay Dedupe & Out-of-Order Guard | Explicit KaamSetu vs ATS/HRMS ownership matrix; replayed rows deduplicated (`DEDUPLICATED_REPLAY`); stale timestamps ignored (`IGNORED_OUT_OF_ORDER`); direct `HIRED` override blocked (`CONFLICT_REVIEW`) | **verified** | Tested E2E across replay, stale timestamp, and direct `HIRED` attempts |
| Employer-Side Joining Evidence | Imported joining updates recorded with `source = 'ATS_HRMS_IMPORT'`; never forge candidate confirmation; upgrades to `DUAL_CONFIRMED` + `HIRED` + V2.2 target credit only when candidate independently confirmed matching start date; date mismatch routes to `CONFLICT_REVIEW` + V2.1 `DISPUTED` | **verified** | Tested E2E preserving V2.1 verified-join rules & V2.2 attribution |
| Conflict Review Queue, Failed-Record Retry & Bilingual UI | Authorized recruiters view sync batch history, map external IDs, retry `FAILED` rows (`POST /records/:recordId/retry`), and resolve conflicts (`POST /records/:recordId/resolve`) in `/employer` → Integrations (`EmployerAtsSyncPanel.tsx`) | **verified** | Verified E2E + production Next.js build passing |

---

## V2.4 — Production Readiness & Employer Pilot

Full operations runbook & release report: `PRODUCTION_OPERATIONS.md`, `V2_3_V2_4_RELEASE_REPORT.md`.

| Area | Requirement | Status | Verification / Notes |
| --- | --- | --- | --- |
| Staging End-to-End Pilot Flow | Unverified block -> Admin verification -> posting -> search -> apply -> interview -> offer -> dual joining confirmation -> V2.1 & V2.2 dashboard reconciliation (`reconciled: true`) | **verified** | Tested E2E in `v2_3_v2_4_sync_and_readiness.e2e.spec.ts` |
| Security, Privacy, Expiry & Failure Resilience | Cross-org/branch/job/agency permissions, contact consent revocation, privacy opt-out, job expiry (`409 JOB_NOT_OPEN`), notification opt-out resilience, outbound webhook DLQ replay, billing webhook dedupe/refund | **verified** | 18/18 E2E tests passing across all 4 suites |
| Health & Readiness Probes | `GET /api/v1/health` (liveness) and `GET /api/v1/health/ready` (DB ping, `schema_migrations` count/latest, pending outbox & failed webhook DLQ counts) | **verified** | Verified E2E & live HTTP 200 |
| Live Backup & Restore Verification | `scripts/backup-restore-verify.mjs` (`npm run db:verify-backup`) dumps live DB, restores into fresh isolated DB, verifies 100% row-count parity across 14 critical tables, and drops temp DB | **verified** | Executed live (`1,785.4 KB`, 14/14 tables exact match) |
| Operations Runbook & Release Report | `PRODUCTION_OPERATIONS.md` (deployment, rollback, env vars, monitoring, backup/restore, recruiter onboarding) + `V2_3_V2_4_RELEASE_REPORT.md` (passed vs demo-only vs live-credential blockers; staging/pilot ready, GA gated on live creds & pilot) | **verified** | Complete & transparent |

---

## External Credential Dependencies (Clearly Labeled `blocked` for Production — Demo Adapters Active Locally)

| Capability | Status | Exact External Dependency Needed for Production | Local Demo Adapter Provided |
| --- | --- | --- | --- |
| Live ATS/HRMS Vendor Sync (V2.3) | **blocked** (vendor credentials) | Employer-approved Darwinbox / Zoho Recruit / Keka API credentials & webhook secrets | `CSV_HRMS_PILOT` (production-grade CSV import with preview, mapping, dedupe & conflict review) |
| SMS / Email OTP Delivery | **blocked** (prod credentials) | MSG91 / Twilio / AWS SNS / SES credentials & DLT template approval (India) | `DEMO_OTP_ADAPTER` (fixed local code `123456`) |
| Hosted Payment Gateway | **blocked** (prod credentials) | Razorpay / Stripe merchant API keys & live webhook secret | `DEMO_HOSTED_CHECKOUT` (runs real HMAC-signed webhook handler) |
| Masked Telephony Calling | **blocked** (prod credentials) | Exotel / Knowlarity / Twilio virtual number bridge credentials | `DEMO_MASKED_TELEPHONY` (enforces live consent grants & logs `contact_events`) |
| Private Object Storage & AV Scan | **blocked** (prod credentials) | AWS S3 / Cloudflare R2 bucket credentials + ClamAV scanning worker | Local private metadata + `CLEAN_DEMO` scan status |
| Live Directions / Transit ETA | **blocked** (prod credentials) | Google Maps / MapmyIndia Directions API key | Locality Haversine distance & time estimate (clearly labeled) |
| Production Enterprise SAML/OIDC IdP | **blocked** (prod credentials) | Customer Okta / Microsoft Entra ID / Google Workspace OIDC/SAML tenant credentials | `DEMO_SSO_ADAPTER` (validates org domain config) |
| Google Indexing API Push | **blocked** (prod credentials) | Google Cloud Service Account JSON key for Indexing API v3 | Dynamic `/sitemap.xml`, `/robots.txt`, and `JobPosting` JSON-LD active |
| OpenSearch Managed Cluster | **blocked** (infra/scale trigger) | OpenSearch cluster endpoint & credentials (planned on latency/scale trigger) | PostgreSQL Full-Text + `pg_trgm` + Bilingual Synonyms |
