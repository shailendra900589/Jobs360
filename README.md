# KaamSetu (कामसेतु) — India-First Hiring Marketplace

Full-stack implementation of `Job_Portal_Master_Schema.txt` using **Next.js 15**, **NestJS 11**, and **PostgreSQL**, covering **Phase 1 (Sellable Marketplace)**, **Phase 2 (Repeatable Hiring)**, and **Phase 3 (Enterprise Scale)**.

## Key Features
- **Job Terms Card (D1)**: Employer-declared fixed pay range (INR, tabular numerals), pay basis, separate incentives, shift hours, weekly offs, openings, travel expectations, immutable `job_versions`, and visible before/after material change notices with candidate acknowledgement.
- **Bilingual English & Hindi (`en` / `hi`) + Light/Dark Palette**: Exact WCAG 2.2 AA design tokens from Section 10, `Inter` + `Noto Sans Devanagari`, bilingual synonym search (e.g. `"टेलीकॉलर"`, `"telecaller"`, `"calling job"`), keyboard focus rings, and screen-reader status announcements.
- **Commute & Shift Fit (D2) + Job Fit Explanation (D6)**: Locality distance & travel-time estimates (with precise home coordinates kept private from employers) and explainable match reasons + missing facts.
- **Strict Tenant Isolation & Safeguards**: Deny-by-default org role checks, cross-company isolation, agency grant scoping & immediate revocation, duplicate application prevention + `Idempotency-Key`, stale version `409 JOB_VERSION_CHANGED`, expired/suspended listing `409 JOB_NOT_OPEN`, and advance-fee scam rejection.
- **Interviews, Concurrency & Walk-in Pass (D4)**: Row-locked capacity-controlled slots, atomic reschedule freeing original capacity, and short-lived HMAC-signed check-in codes with staffed fallback.
- **Opt-In Talent Search, Consent-Based Contact (D5) & Billing**: Private-by-default candidates, immediate contact revocation, HMAC-signed payment webhooks with `webhook_receipts` deduplication, idempotent credit ledger, GST invoices, and refund reconciliation.
- **Enterprise Phase 3**: Multi-branch & agency grants, campaigns, bulk transitions, Enterprise SSO config (`DEMO_SSO`), outbound webhooks with replay, org-scoped ATS exports, cohort funnel analytics, and SSR Employer Brand pages.
- **V2.1 Verified Joining, Retention Follow-up & Hiring Outcomes**: Atomic offer-acceptance joining case creation, independent single/dual party confirmation vs lifecycle state, reasoned Admin dispute resolution, Day 7 & Day 30 retention check-ins with unanswered coverage reporting and notification preference enforcement, org + assigned-job recruiter scoping, Candidate Joining Plan, Recruiter Joining Queue, and Employer Hiring Outcomes Dashboard with published metric definitions and denominators (see `V2_1_JOINING_RETENTION.md`).
- **V2.2 Bulk Hiring Control Tower**: Versioned branch-by-role campaign targets with revision audit trail, explicit 1-to-1 hire attribution from V2.1 verified-joining rules (preventing duplicate credit on retries, repeated confirmations, or cross-branch transfers), branch-by-role progress table, drill-down & reconciliation checks, optional interview-capacity estimates with transparent sample size/assumptions (and graceful unavailable state on insufficient history), deduplicated SLA reminders with auto-cancellation, and full org/branch/agency/job permission enforcement on screens, APIs, and exports (see `V2_2_BULK_HIRING_CONTROL_TOWER.md`).
- **V2.3 ATS/HRMS Sync (Pilot CSV Connector)**: Employer-approved `CSV_HRMS_PILOT` connector with explicit KaamSetu vs ATS/HRMS field ownership, external-ID mapping, dry-run preview with row-level errors, replay deduplication, out-of-order event rejection, employer-side joining evidence preserving candidate confirmation and V2.1/V2.2 verified-join rules, conflict review queue, failed-record retry, and recruiter UI (`/employer` → Integrations). Live vendor connectors (`DARWINBOX_LIVE`, `ZOHO_RECRUIT_LIVE`, `KEKA_LIVE`) stay transparently marked `PENDING_VENDOR_CREDENTIALS` until live API access is provisioned.
- **V2.4 Production Readiness & Employer Pilot**: Health & readiness probes (`/api/v1/health`, `/api/v1/health/ready`), automated backup & restore verification (`npm run db:verify-backup`), full staging pilot E2E verification, operational runbook (`PRODUCTION_OPERATIONS.md`), and transparent release readiness report (`V2_3_V2_4_RELEASE_REPORT.md`).

---

## Local Setup & Running the Project

### Prerequisites
- **Node.js 20+** (verified on Node v22.23.3)
- **PostgreSQL 16+** — Either:
  - **Option A (Zero external install — Recommended locally)**: Use the included persistent embedded PostgreSQL runner (`npm run db:start`), which stores real PostgreSQL data in `.pgdata/`.
  - **Option B (Docker)**: `docker compose up -d`
  - **Option C (Existing PostgreSQL)**: Point `DATABASE_URL` in `.env` to your UTF-8 PostgreSQL database.

### 1. Install Dependencies & Configure Environment
```bash
npm install
copy .env.example .env
```

*(Note: If npm blocks install scripts on first install, run `node node_modules/@embedded-postgres/windows-x64/scripts/hydrate-symlinks.js` and `node node_modules/esbuild/install.js`.)*

### 2. Start PostgreSQL (Terminal 1)
```bash
npm run db:start
```
Wait until you see:
`[db:start] PostgreSQL is READY at postgresql://postgres:****@127.0.0.1:5432/job_portal`

### 3. Run Database Migrations & Seed Clearly Labeled Demo Data (Terminal 2)
```bash
npm run db:migrate
npm run db:seed
```

### 4. Start the NestJS API & Next.js Web App
In Terminal 2 (API on `http://localhost:4000/api/v1`, OpenAPI docs on `http://localhost:4000/api/docs`):
```bash
npm run dev:api
```
In Terminal 3 (Web UI on `http://localhost:3000`):
```bash
npm run dev:web
```

Or build & run production bundles:
```bash
npm run build
npm --workspace=apps/api run start
npm --workspace=apps/web run start
```

### 5. Run Full Automated E2E Tests (against real PostgreSQL)
```bash
npm test
```

---

## Clearly Labeled Demo Accounts (Local Testing)

All local OTP sign-ins use the clearly labeled **`DEMO_OTP_ADAPTER`** with default code **`123456`** (also available via one-click quick login buttons on `http://localhost:3000/login`):

| Role / Persona | Email | Phone | Notes |
| --- | --- | --- | --- |
| **Platform Admin [DEMO]** | `admin@demo.kaamsetu.in` | `+919000000001` | Access `/admin` (verification queue, moderation, audit log, funnel) |
| **Verified Employer 1** | `employer@demo.kaamsetu.in` | `+919000000002` | Owns **MetroKart Logistics [DEMO]** (VERIFIED, 2 branches) |
| **Verified Employer 2** | `hr@bharatfin.demo.in` | `+919000000003` | Owns **BharatFin Advisory [DEMO]** (separate tenant for isolation tests) |
| **Pending Employer 3** | `founder@freshbites.demo.in` | `+919000000004` | Owns **FreshBites Kitchens [DEMO]** (`UNDER_REVIEW` — approve in `/admin`) |
| **Staffing Agency** | `agency@talentbridge.demo.in` | `+919000000005` | Owns **TalentBridge Staffing [DEMO]** (active client grant for MetroKart) |
| **Candidate 1 (Opt-in, Hindi)** | `ravi@demo.kaamsetu.in` | `+919876543210` | **Ravi Kumar [DEMO]** — visible in opt-in talent search |
| **Candidate 2 (Private, Tech)** | `priya@demo.kaamsetu.in` | `+919876543211` | **Priya Sharma [DEMO]** — hidden from talent search (`PRIVATE`) |

---

## Architecture & Project Structure
- `apps/api/` — NestJS 11 modular REST API (`/api/v1`) with OpenAPI Swagger (`/api/docs`), health/readiness probes (`/api/v1/health`, `/api/v1/health/ready`), SQL migrations (`src/database/migrations/001..006`), demo seed (`src/database/seed.ts`), and Vitest + Supertest E2E suites (`test/portal.e2e.spec.ts`, `test/v2_1_joining_retention.e2e.spec.ts`, `test/v2_2_control_tower.e2e.spec.ts`, `test/v2_3_v2_4_sync_and_readiness.e2e.spec.ts`).
- `apps/web/` — Next.js 15 App Router frontend (`/` Home, `/jobs` Search & Compare, `/jobs/[slug]` SSR Terms Card + `JobPosting` JSON-LD, `/companies/[slug]` SSR Brand Page, `/login`, `/candidate`, `/employer`, `/admin`, `/sitemap.xml`, `/robots.txt`).
- `scripts/local-postgres.mjs` — Local persistent UTF-8 PostgreSQL runner.
- `scripts/backup-restore-verify.mjs` — Live PostgreSQL backup & isolated restore verification script (`npm run db:verify-backup`).
- `V2_1_JOINING_RETENTION.md` — V2.1 schema, state machine, API payloads/permissions/errors, and verification report.
- `V2_2_BULK_HIRING_CONTROL_TOWER.md` — V2.2 Bulk Hiring Control Tower architecture, reconciliation, capacity estimation, SLA queue, and verification report.
- `PRODUCTION_OPERATIONS.md` — V2.4 deployment, zero-downtime rollback, environment variables, monitoring/alerting, backup/restore, and recruiter onboarding runbook.
- `V2_3_V2_4_RELEASE_REPORT.md` — V2.3 & V2.4 transparent release report (passed, demo-only, pending live credentials / pilot blockers, and launch readiness status).
- `IMPLEMENTATION_CHECKLIST.md` — Full Phase 1–3, V2.1, V2.2, V2.3 & V2.4 implementation & verification tracker including external production credential dependencies.

## Job search indexing

Set `NEXT_PUBLIC_SITE_URL` to the deployed HTTPS origin in the web and worker environments. The sitemap uses the current published-job feed, independently of marketplace pagination. Local URLs, sample jobs, and closed jobs are excluded from indexing.

For automatic notifications, run `npm run search:sync -- --watch` as one supervised production process. Set `INTERNAL_API_URL` to the production API and keep `SEARCH_SYNC_STATE_FILE` on a persistent volume. Set `INDEXNOW_KEY` in both the web app and worker to enable IndexNow. For Google, enable the Indexing API, verify the site in Search Console, grant the service account ownership, and set `GOOGLE_INDEXING_SERVICE_ACCOUNT_FILE` on the worker. Keep the credentials outside the repository. Use `npm run search:sync -- --dry-run` to check eligible counts without sending notifications. Submit the public sitemap in the relevant webmaster consoles for ongoing discovery. Search engines decide when and whether to index each URL.
