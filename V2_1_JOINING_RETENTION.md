# KaamSetu V2.1 — Verified Joining, Retention Follow-up & Employer Hiring Outcomes Dashboard

This document records the architecture audit, schema changes, behavior changes, state machines, API contracts (payloads, permissions, error responses), and verification results for **V2.1**.

---

## 1. Existing Entities & Services Extended

Rather than duplicating core marketplace entities, V2.1 extends the existing Phase 1–3 architecture:

| Existing Entity / Service | Extension Made for V2.1 |
| --- | --- |
| `applications` (`apps/api/src/modules/applications/applications.service.ts`) | Added `source`, `hired_at`, and `hire_verification_provenance` (`LEGACY_MANUAL`, `SINGLE_PARTY_EMPLOYER`, `DUAL_CONFIRMED`, `ADMIN_RESOLVED`). Preserves historical `HIRED` records with `LEGACY_MANUAL` provenance while stamping verified joining hires with `DUAL_CONFIRMED` or `ADMIN_RESOLVED`. |
| `offers` (`apps/api/src/modules/interviews/interviews.service.ts`) | Added `accepted_at`, `reporting_instructions`, and `branch_id`. Revokes older `SENT` versions when a newer offer version is issued; rejects acceptance of superseded versions (`409 OFFER_VERSION_SUPERSEDED`); supports `Idempotency-Key` replay; atomically creates exactly one `joining_cases` row + pre-joining checklist + `CASE_CREATED` event + `joining.case_created` outbox event inside the existing offer-acceptance transaction. |
| `org_job_assignments` & `OrgAccessService` (`apps/api/src/common/org-access.service.ts`) | Added `verifyJobAssignmentOrOwner()` enforcing **both** organization membership **and** assigned-job scoping for non-owner roles (`RECRUITER`, `HIRING_MANAGER`, `AGENCY_RECRUITER`), while `ORG_OWNER` retains org-wide scope. Added CRUD endpoints under `/organizations/:orgId/jobs/:id/assignments`. |
| `notification_preferences`, `notifications`, `outbox_events`, `audit_events` (`apps/api/src/common/audit.service.ts`) | `AuditService.createNotification()` now inspects `notification_preferences(user_id, event_group, channel)` before inserting, respecting user opt-outs (`enabled = FALSE`) and deduplicating via `dedupe_key`. Added `GET/POST /me/notification-preferences`. |
| `contact_grants` (`apps/api/src/modules/joining/joining.service.ts`) | Reused directly to gate candidate phone/email visibility inside the employer joining case detail view (`candidate_contact.visibility = 'GRANTED' | 'REDACTED'`), with every employer view logged in `audit_events`. |
| `branches`, `job_roles`, `hiring_campaigns` | Reused as filter dimensions (`branch_id`, `role_id`, `source`, `hiring_cohort`, `date_from`, `date_to`) in the Employer Hiring Outcomes Dashboard and Joining Queue. |

---

## 2. Schema Changes (`004_v2_1_joining_retention.sql`)

Migration file: `apps/api/src/database/migrations/004_v2_1_joining_retention.sql` (additive & idempotent).

### Altered Tables
- **`applications`**:
  - `source VARCHAR(40) NOT NULL DEFAULT 'DIRECT_SEARCH'` (`DIRECT_SEARCH`, `SOURCING_INVITE`, `AGENCY`, `CAMPAIGN`, `REFERRAL`)
  - `hired_at TIMESTAMPTZ`
  - `hire_verification_provenance VARCHAR(40)` (`LEGACY_MANUAL`, `SINGLE_PARTY_EMPLOYER`, `DUAL_CONFIRMED`, `ADMIN_RESOLVED`)
  - Existing `HIRED` rows are backfilled with `hire_verification_provenance = 'LEGACY_MANUAL'` and `hired_at = COALESCE(hired_at, updated_at)`.
- **`offers`**:
  - `accepted_at TIMESTAMPTZ`
  - `reporting_instructions TEXT`
  - `branch_id UUID REFERENCES branches(id) ON DELETE SET NULL`

### New Tables
1. **`joining_cases`**:
   - **Uniqueness invariants**:
     - `UNIQUE (offer_id)` — enforces **exactly one** joining case per accepted offer version.
     - Partial unique index `uq_active_joining_case_per_app` on `(application_id) WHERE lifecycle_state NOT IN ('CANCELLED', 'WITHDRAWN')`.
   - **Independent Lifecycle vs Confirmation axes**:
     - `lifecycle_state`: `PLANNED | DATE_CHANGE_REQUESTED | JOINED | DID_NOT_START | DISPUTED | WITHDRAWN | CANCELLED`
     - `confirmation_level`: `UNCONFIRMED | SINGLE_PARTY_CONFIRMED | DUAL_CONFIRMED | CONFLICTING | DISPUTE_RESOLVED_JOINED | DISPUTE_RESOLVED_DID_NOT_START`
   - Stores employer-confirmed `planned_start_date`, `reporting_instructions`, `branch_id`, `assigned_owner_membership_id`, `actual_start_date`, independent `candidate_claim_*` and `employer_claim_*` columns + JSONB evidence references, dispute metadata (`dispute_reason`, `dispute_resolved_by`, `dispute_resolution_reason`, `dispute_resolved_at`), and optimistic concurrency `version`.
   - Idempotently backfills any pre-existing `ACCEPTED` offers (`ON CONFLICT (offer_id) DO NOTHING`).
2. **`joining_events`**:
   - Append-only audit trail recording `event_type`, `actor_user_id`, `actor_party` (`CANDIDATE | EMPLOYER | ADMIN | SYSTEM`), `from_lifecycle_state`, `to_lifecycle_state`, `from_confirmation_level`, `to_confirmation_level`, `proposed_date`, `reason`, `evidence_refs_json`, `idempotency_key`, and `created_at`.
3. **`joining_checklist_items`**:
   - Optional pre-joining checklist items per case (`title_en`, `title_hi`, `category`, `is_required`, `owner_party`, `status`, `completed_by_user_id`, `completed_at`, `evidence_ref`).
4. **`retention_checkins`**:
   - **Uniqueness invariant**: `UNIQUE (joining_case_id, milestone_day)` where `milestone_day IN (7, 30)`.
   - `due_date`, `window_end_date`, `status` (`ACTIVE | LEFT | UNKNOWN | DISPUTED`), `response_state` (`PENDING | RESPONDED | UNANSWERED_OVERDUE | CANCELLED`), `source`, independent candidate & employer responses + timestamps + evidence JSONB, `reminder_sent_at`, `reminder_count`, `version`.

---

## 3. Behavior & State Mapping Rules

### Joining Confirmation -> `HIRED` Mapping & Historical Provenance
- **Single-party confirmation** sets `confirmation_level = 'SINGLE_PARTY_CONFIRMED'` while `lifecycle_state` remains `PLANNED` (or `DATE_CHANGE_REQUESTED`). It **does NOT** transition the application to `HIRED`, does **NOT** count in `Verified Joined`, and does **NOT** schedule retention check-ins.
- **Dual confirmation** (both candidate and employer confirm `JOINED` with matching actual start date) sets:
  - `confirmation_level = 'DUAL_CONFIRMED'`, `lifecycle_state = 'JOINED'`, `actual_start_date = agreed_date`
  - `applications.status = 'HIRED'`, `applications.hired_at = NOW()`, `applications.hire_verification_provenance = 'DUAL_CONFIRMED'`
  - Schedules **Day 7** (`actual_start_date + 7 days`, 7-day response window) and **Day 30** (`actual_start_date + 30 days`, 10-day response window) `retention_checkins` idempotently (`ON CONFLICT (joining_case_id, milestone_day) DO UPDATE`).
- **Conflicting claims or dates** (e.g., one party confirms `JOINED` and the other reports `DID_NOT_START`, or both confirm `JOINED` with different start dates, or either flags a discrepancy) immediately route the case to `lifecycle_state = 'DISPUTED'` and `confirmation_level = 'CONFLICTING'` and notify Platform Admins (`joining.dispute_opened`).
- **Authorized dispute resolution** (`PLATFORM_ADMIN` or `MODERATOR` only, mandatory `reason >= 5 chars`):
  - `CONFIRMED_JOINED`: sets `confirmation_level = 'DISPUTE_RESOLVED_JOINED'`, `lifecycle_state = 'JOINED'`, transitions `applications.status = 'HIRED'` with `hire_verification_provenance = 'ADMIN_RESOLVED'`, and schedules Day 7 & Day 30 check-ins.
  - `CONFIRMED_DID_NOT_START`: sets `confirmation_level = 'DISPUTE_RESOLVED_DID_NOT_START'`, `lifecycle_state = 'DID_NOT_START'`, and cancels any pending retention check-ins.
- **Legacy manual hires**: Pre-existing `HIRED` rows (or direct manual `HIRED` transitions) carry `hire_verification_provenance = 'LEGACY_MANUAL'` and are displayed separately from `Verified Joined` so historical records are preserved without distorting verified joining metrics.

### Retention Follow-up & Coverage Integrity
- Check-ins start as `status = 'UNKNOWN'`, `response_state = 'PENDING'`.
- When `window_end_date < CURRENT_DATE` and `response_state = 'PENDING'`, overdue check-ins transition to `response_state = 'UNANSWERED_OVERDUE'` while keeping `status = 'UNKNOWN'`.
- Unanswered check-ins are **never** counted as `ACTIVE`. Dashboard analytics publish:
  - `retained_of_due_pct = active / due_total` (conservative denominator including unanswered)
  - `retained_of_responded_pct = active / responded_total` (only answered check-ins)
  - `followup_coverage_pct = responded_total / due_total` (reported separately alongside every retention metric)
- Reminders are deduplicated via `notifications.dedupe_key` (`ret-rem:{checkinId}:{party}:{date}`) and respect `notification_preferences(event_group='RETENTION_REMINDERS', channel='IN_APP')`.

---

## 4. API Reference (Payloads, Permissions & Error Responses)

All endpoints live under `/api/v1` and are published in OpenAPI at `/api/docs`.

### A. Offer Acceptance & Job Assignments (Extended Existing Endpoints)
| Method & Path | Permission | Request Payload / Headers | Errors |
| --- | --- | --- | --- |
| `POST /organizations/:orgId/applications/:id/offers` | Org member (`ORG_OWNER`, `RECRUITER`, `HIRING_MANAGER`, `AGENCY_RECRUITER`) | `{ fixed_pay_min, fixed_pay_max, pay_basis, joining_date, expiry_at, reporting_instructions?, branch_id?, checklist_items?: [{ title_en, title_hi?, category?, is_required?, owner_party? }], status?: 'DRAFT' \| 'SENT' }` | `403`, `404` |
| `POST /me/offers/:id/respond` | Authenticated Candidate owning application | Header `Idempotency-Key` (optional); Body `{ decision: 'ACCEPTED' \| 'DECLINED' }` | `400 INVALID_DECISION`, `403`, `404`, `409 OFFER_VERSION_SUPERSEDED`, `409 OFFER_EXPIRED`, `409 OFFER_ALREADY_RESPONDED` |
| `GET/POST /organizations/:orgId/jobs/:id/assignments` | Org member (write: `ORG_OWNER`, `HIRING_MANAGER`, `RECRUITER`) | `POST { membership_id }` | `403`, `404` |
| `DELETE /organizations/:orgId/jobs/:id/assignments/:membershipId` | Org member (`ORG_OWNER`, `HIRING_MANAGER`, `RECRUITER`) | — | `403`, `404` |
| `GET/POST /me/notification-preferences` | Authenticated User | `POST { event_group, channel?: 'IN_APP' \| 'EMAIL' \| 'SMS' \| 'WHATSAPP', enabled: boolean }` | `400` |

### B. Candidate Joining & Retention Endpoints
Permission: Authenticated Candidate owning the `joining_cases.candidate_user_id`.

| Method & Path | Request Payload | Behavior & Response | Errors |
| --- | --- | --- | --- |
| `GET /me/joining-cases` | — | Lists candidate's joining cases with branch, checklist, and Day 7/30 check-ins | `401` |
| `GET /me/joining-cases/:id` | — | Returns full case detail, checklist, `retention_checkins`, and append-only `events` | `403 JOINING_ACCESS_DENIED`, `404 JOINING_CASE_NOT_FOUND` |
| `POST /me/joining-cases/:id/confirm` | `{ actual_start_date?, note?, evidence_refs?: [{ type, ref, label? }] }` | Records candidate `JOINED` claim; transitions to `DUAL_CONFIRMED` if employer agrees, or `DISPUTED` on conflict | `409 JOINING_CASE_TERMINAL` |
| `POST /me/joining-cases/:id/propose-date` | `{ proposed_date: 'YYYY-MM-DD', reason?, evidence_refs? }` | Proposes revised start date; auto-updates `planned_start_date` if both parties agree on same date | `400 INVALID_DATE`, `409 JOINING_CASE_TERMINAL` |
| `POST /me/joining-cases/:id/report-did-not-start` | `{ reason?, evidence_refs? }` | Records candidate `DID_NOT_START` claim; disputes if employer claimed `JOINED` | `409 JOINING_CASE_TERMINAL` |
| `POST /me/joining-cases/:id/flag-discrepancy` | `{ reason (min 3 chars), evidence_refs? }` | Routes case to `DISPUTED` / `CONFLICTING` for admin review | `400 REASON_REQUIRED`, `409 JOINING_CASE_TERMINAL` |
| `POST /me/joining-cases/:id/withdraw` | `{ reason? }` | Safely withdraws pre-joining case (`WITHDRAWN`) under `FOR UPDATE` row lock; cancels pending check-ins | `409 CANNOT_WITHDRAW_AFTER_JOINED`, `409 JOINING_CASE_TERMINAL` |
| `PATCH /me/joining-cases/:id/checklist/:itemId` | `{ status: 'PENDING' \| 'COMPLETED' \| 'WAIVED', evidence_ref? }` | Updates checklist item status & actor timestamp | `400`, `403`, `404` |
| `POST /me/retention-checkins/:id/respond` | `{ status: 'ACTIVE' \| 'LEFT', note?, evidence_refs? }` | Records candidate Day 7/30 response; flags `DISPUTED` if conflicting with employer | `400 INVALID_RETENTION_STATUS`, `409 RETENTION_CHECKIN_CANCELLED` |

### C. Employer / Recruiter Joining Queue, Case Actions & Outcomes Dashboard
Permission: Active org member (`ORG_OWNER`, `RECRUITER`, `HIRING_MANAGER`, `AGENCY_RECRUITER`). **Scoping**: `ORG_OWNER` has org-wide scope; all other roles are strictly scoped to jobs where they are assigned via `org_job_assignments`, are `jobs.creator_id`, or are `joining_cases.assigned_owner_membership_id`. Unauthorized cross-org access returns `403 ORG_MEMBERSHIP_REQUIRED`; intra-org unassigned job access returns `403 JOB_ASSIGNMENT_REQUIRED`.

| Method & Path | Request Payload / Query | Behavior & Response | Errors |
| --- | --- | --- | --- |
| `GET /organizations/:orgId/joining-cases` | `?branch_id&role_id&source&hiring_cohort&date_from&date_to&group` | Returns `counts`, `grouped: { upcoming, at_risk, pending_confirmation, disputed, completed }`, and `items` (all contact-redacted in list view) | `403` |
| `GET /organizations/:orgId/joining-cases/:id` | — | Audited scoped detail view returning checklist, `retention_checkins`, `events`, and consent-gated `candidate_contact` | `403 JOB_ASSIGNMENT_REQUIRED`, `404` |
| `PATCH /organizations/:orgId/joining-cases/:id/plan` | `{ planned_start_date?, reporting_instructions?, branch_id?, assigned_owner_membership_id?, add_checklist_items? }` | Updates joining plan & logs `PLAN_UPDATED` event | `403`, `404`, `409` |
| `POST /organizations/:orgId/joining-cases/:id/confirm` | `{ actual_start_date?, note?, evidence_refs? }` | Records employer `JOINED` claim; completes dual confirmation or flags conflict | `403`, `409` |
| `POST /organizations/:orgId/joining-cases/:id/propose-date` | `{ proposed_date, reason?, evidence_refs? }` | Proposes revised start date | `400`, `403`, `409` |
| `POST /organizations/:orgId/joining-cases/:id/report-did-not-start` | `{ reason?, evidence_refs? }` | Records employer `DID_NOT_START` claim | `403`, `409` |
| `POST /organizations/:orgId/joining-cases/:id/flag-discrepancy` | `{ reason, evidence_refs? }` | Routes case to `DISPUTED` | `400`, `403`, `409` |
| `PATCH /organizations/:orgId/joining-cases/:id/checklist/:itemId` | `{ status, evidence_ref? }` | Updates checklist item | `400`, `403`, `404` |
| `POST /organizations/:orgId/retention-checkins/:id/respond` | `{ status: 'ACTIVE' \| 'LEFT', note?, evidence_refs? }` | Records employer Day 7/30 response | `400`, `403`, `409` |
| `POST /organizations/:orgId/retention-checkins/send-reminders` | — | Marks overdue check-ins `UNANSWERED_OVERDUE` (`UNKNOWN`) and dispatches deduplicated, preference-respecting reminders | `403` |
| `GET /organizations/:orgId/analytics/hiring-outcomes` | `?branch_id&role_id&source&hiring_cohort&date_from&date_to` | Returns `summary` (separate `offer_accepted`, `verified_joined`, `single_party_confirmed_pending`, `disputed_cases`, `did_not_start`, `legacy_manual_hires`, `day7_retention`, `day30_retained`), `metric_definitions` (EN/HI definitions & denominators), `breakdowns`, and `filter_options` | `403` |

### D. Admin Dispute Review Endpoints
Permission: `AdminGuard` (`PLATFORM_ADMIN` or `MODERATOR` role required; all other users receive `403`).

| Method & Path | Request Payload | Behavior & Response | Errors |
| --- | --- | --- | --- |
| `GET /admin/joining-cases` | `?lifecycle_state` (defaults to `DISPUTED`) | Lists joining cases for dispute review | `403` |
| `GET /admin/joining-cases/:id` | — | Full case detail + events + check-ins | `403`, `404` |
| `POST /admin/joining-cases/:id/resolve` | `{ outcome: 'CONFIRMED_JOINED' \| 'CONFIRMED_DID_NOT_START', actual_start_date?, reason (min 5 chars), evidence_refs? }` | Reasoned audit resolution; updates `joining_cases`, `applications` (`HIRED` with `ADMIN_RESOLVED` if joined), `retention_checkins`, `audit_events`, and `outbox_events` | `400 AUDIT_REASON_REQUIRED`, `400 INVALID_OUTCOME`, `403`, `404` |
| `POST /admin/retention-checkins/:id/resolve` | `{ status: 'ACTIVE' \| 'LEFT' \| 'UNKNOWN', reason (min 5 chars), evidence_refs? }` | Reasoned admin resolution for disputed retention check-ins | `400`, `403`, `404` |

---

## 5. Verification Summary

- **Existing-Data Fixture Migration**: Verified in an isolated temporary PostgreSQL schema by applying `001`–`003`, inserting a pre-existing `HIRED` application and pre-existing `ACCEPTED` offer, running `004_v2_1_joining_retention.sql` twice idempotently, and verifying `LEGACY_MANUAL` provenance preservation and backfilled joining case uniqueness.
- **Automated Vitest E2E Suite (`npm test`)**: **11 / 11 tests passing** (`portal.e2e.spec.ts` 6/6 + `v2_1_joining_retention.e2e.spec.ts` 5/5).
- **Production Builds (`npm run build`)**: Both `@kaamsetu/api` and `@kaamsetu/web` compile with zero errors.
- **Credential-Dependent Production Adapters (Locally Demo-Backed)**: Outbound SMS/WhatsApp/Email delivery for joining/retention reminders requires MSG91/Twilio/Meta WhatsApp/SES production credentials; in-app notifications, `notification_preferences`, deduplication, and `outbox_events` run live against PostgreSQL.
