# KaamSetu V2.2 — Bulk Hiring Control Tower

This document describes the architecture, schema additions, single-source attribution & reconciliation guarantees, interview-capacity estimation model, configurable SLA reminders, permission boundaries, API contracts, and verification results for **V2.2: Bulk Hiring Control Tower**.

---

## 1. Dependency Check: Offer-to-Verified-Joining Workflow (V2.1)

Before implementing V2.2, the V2.1 offer-to-verified-joining workflow was verified in full (`004_v2_1_joining_retention.sql`, `JoiningModule`, and `apps/api/test/v2_1_joining_retention.e2e.spec.ts` passing 5/5 tests). V2.2 reuses V2.1's verified-joining rules as the **single source of truth**:
- **Verified Join**: `joining_cases.lifecycle_state = 'JOINED' AND confirmation_level IN ('DUAL_CONFIRMED', 'DISPUTE_RESOLVED_JOINED')`.
- **Pending Joining Confirmation**: `joining_cases.lifecycle_state IN ('PLANNED', 'DATE_CHANGE_REQUESTED')` (including `UNCONFIRMED` and `SINGLE_PARTY_CONFIRMED`). Never counted in `verified_joins`.
- **Disputed**: `joining_cases.lifecycle_state = 'DISPUTED' OR confirmation_level = 'CONFLICTING'`. Displayed separately.

---

## 2. Schema Extensions (`005_v2_2_bulk_hiring_control_tower.sql`)

Migration file: `apps/api/src/database/migrations/005_v2_2_bulk_hiring_control_tower.sql` (strictly additive & idempotent).

Reuses existing `campaigns`, `branches`, `role_titles`, `jobs`, `job_versions`, `job_sites`, `applications`, `interview_slots`, `interview_bookings`, `offers`, `joining_cases`, `org_memberships`, `job_assignments`, `agency_grants`, `notifications`, `outbox_events`, and `audit_events`.

### Tables Added / Extended
1. **`campaigns` (extended)**:
   - `description`, `owner_membership_id`, `hiring_org_id`, `agency_grant_id`, `sla_config_json`, `capacity_assumptions_json`.
2. **`org_branch_scopes`**:
   - Primary key `(membership_id, branch_id)` per `org_id`. When a non-owner member has rows here, all Control Tower screens, drill-downs, action queues, transfers, and exports are strictly restricted to those branches. Revoking a row blocks access immediately (`403 BRANCH_ACCESS_DENIED`).
3. **`campaign_targets` & `campaign_target_revisions`**:
   - One versioned target per `(campaign_id, branch_id, role_id)` storing `approved_openings`, `deadline_date`, `owner_membership_id`, `status` (`DRAFT | ACTIVE | PAUSED | FILLED | CANCELLED`), and `current_version_no`.
   - Every creation (`v1`) and revision (`v2+`, requiring mandatory `reason >= 3 chars`) appends an immutable row to `campaign_target_revisions` capturing before/after values, actor, reason, and timestamp.
4. **`campaign_hire_attributions` & `campaign_hire_attribution_events`**:
   - Enforces **`UNIQUE (joining_case_id)`** and **`UNIQUE (application_id)`** at the database level so every hire/joining case is credited to **at most one** campaign target.
   - Auto-attributed atomically inside `InterviewsService.respondToOffer` when a candidate accepts an offer on a campaign job, and synchronized atomically inside `JoiningService` on every confirmation, discrepancy, withdrawal, or dispute resolution via `apps/api/src/common/campaign-attribution.helper.ts`.
   - Cross-branch transfers lock and `UPDATE` the single attribution row in place (also aligning `joining_cases.branch_id`) and append a `TRANSFERRED` audit event — guaranteeing zero double-counting across retries, repeated confirmations, or transfers.
5. **`campaign_sla_tasks`**:
   - Partial unique index `uq_open_campaign_sla_task` on `(campaign_id, task_type, entity_type, entity_id) WHERE status = 'OPEN'` prevents duplicate open tasks.
   - Tracks `APPLICANT_REVIEW_OVERDUE`, `INTERVIEW_SCHEDULING_OVERDUE`, `JOINING_CONFIRMATION_OVERDUE`, `JOINING_DISPUTE_ATTENTION`, `TARGET_CAPACITY_SHORTFALL`, and `TARGET_DEADLINE_RISK`.
   - Deduplicates reminders per configurable `reminder_cooldown_hours` via `notifications.dedupe_key` and `last_reminded_at`, respects `notification_preferences`, and automatically cancels/resolves open tasks when the underlying condition is resolved.

---

## 3. Optional Interview-Capacity Estimates & Transparency

- Configurable per campaign (`lookback_days` 14–365, `min_sample_size` 3–500, optional calibrated `override_attendance_rate` / `override_interview_to_join_rate`).
- Computes historical attendance (`COMPLETED / (COMPLETED + NO_SHOW)`) and interview-to-verified-join conversion (`verified_joined / COMPLETED`) over `[as_of_date - lookback_days, as_of_date]`.
- **Insufficient history rule**: When `completed_or_noshow < min_sample_size` OR `completed < min_sample_size` OR conversion `<= 0` (without explicit calibrated overrides):
  - Returns `status = 'UNAVAILABLE_INSUFFICIENT_HISTORY'` with `estimated_slots_needed = null`, always displays **actual slot capacity** (`total_capacity`, `booked_slots`, `open_slots`), and publishes `sample_size`, `date_window`, and EN/HI explanation.
- **When available**: Returns `estimated_completed_interviews_needed`, `estimated_slots_needed`, `slot_capacity_gap`, `projected_verified_joins`, `sample_size`, `date_window`, and explicit `assumptions` (`attendance_rate`, `interview_to_join_rate`, `source`).

---

## 4. API Reference (`/api/v1/organizations/:orgId/...`)

| Method & Path | Purpose | Permission Scope |
| --- | --- | --- |
| `GET/POST/DELETE .../members/:membershipId/branch-scopes[/:branchId]` | Manage per-member branch scopes | `ORG_OWNER` (read: `ORG_OWNER`, `HIRING_MANAGER`) |
| `POST .../control-tower/campaigns` | Create campaign with SLA/capacity config & initial versioned targets (`v1`) | Org member (`ORG_OWNER`, `RECRUITER`, `HIRING_MANAGER`, `AGENCY_RECRUITER`); validates active `agency_grant_id` & branch scope |
| `PATCH .../control-tower/campaigns/:campaignId` | Update campaign status, SLA thresholds, or capacity assumptions | Scoped campaign write access |
| `POST .../control-tower/campaigns/:campaignId/targets` | Add a branch × role target (`v1`) | Scoped campaign write + branch scope |
| `PATCH .../control-tower/campaigns/:campaignId/targets/:targetId` | Revise target (`v2+`, mandatory audit `reason`) | Scoped campaign write + branch + target/job scope |
| `GET .../control-tower/campaigns/:campaignId/targets/:targetId/revisions` | Target revision audit history | Scoped campaign read + branch + target/job scope |
| `GET .../control-tower/campaigns/:campaignId` | Branch × Role Progress Table, grand totals, reconciliation check & optional capacity estimates | Org + active agency grant + branch scope + target/job scope |
| `GET .../control-tower/campaigns/:campaignId/targets/:targetId/drilldown` | Exact underlying verified joins, pending confirmations, slots, jobs, revisions, transfer events & reconciliation checks | Org + active agency grant + branch scope + target/job scope |
| `POST .../control-tower/campaigns/:campaignId/attributions` | Explicitly attribute an unattributed campaign joining case (`409 HIRE_ALREADY_ATTRIBUTED` if already credited) | Scoped campaign write + branch + target scope |
| `POST .../control-tower/campaigns/:campaignId/attributions/:attributionId/transfer` | Cross-branch transfer updating the single attribution row atomically without double-counting | Scoped campaign write + **both** source & destination branch/target scope |
| `POST .../control-tower/campaigns/:campaignId/sla/sync` | Evaluate live SLAs, auto-cancel resolved tasks, send deduplicated reminders | Scoped campaign write |
| `GET .../control-tower/campaigns/:campaignId/action-queue` | Scoped recruiter SLA action queue | Org + agency + branch + owner/job scope |
| `POST .../control-tower/campaigns/:campaignId/action-queue/:taskId/resolve` | Manually resolve/cancel a scoped action queue task | Org + agency + branch + owner/job scope |
| `GET .../control-tower/campaigns/:campaignId/export?format=JSON\|CSV` | Audited, permission-scoped Control Tower export | Identical org + agency + branch + target/job scope as UI |

*(Existing `POST /organizations/:orgId/ats-exports` was also upgraded to enforce org, active agency grant, branch scope, and assigned job permissions.)*

---

## 5. Verification Summary

- **Migrations**: `005_v2_2_bulk_hiring_control_tower.sql` applied cleanly via `npm run db:migrate`.
- **Production Builds (`npm run build`)**: Both `@kaamsetu/api` and `@kaamsetu/web` compiled with zero errors.
- **Automated Vitest E2E Suites (`npm test`)**: **15 / 15 tests passed** (`portal.e2e.spec.ts` 6/6, `v2_1_joining_retention.e2e.spec.ts` 5/5, `v2_2_control_tower.e2e.spec.ts` 4/4), including a full 3-branch campaign E2E reconciling every dashboard grand total and branch row to its exact underlying records.
- **External Credential Blockers**: Outbound SMS/WhatsApp/Email delivery for SLA reminders remains backed by in-app notifications (`notification_preferences` + `dedupe_key` + `outbox_events`) pending production messaging provider credentials (MSG91 / Twilio / Meta WhatsApp / AWS SES).
