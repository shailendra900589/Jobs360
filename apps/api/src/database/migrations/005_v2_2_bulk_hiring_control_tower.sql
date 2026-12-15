-- V2.2 Schema: Bulk Hiring Control Tower
-- Strictly additive & idempotent migration extending campaigns, branches, jobs,
-- interview_slots, offers, and V2.1 joining_cases.

-- ============================================================
-- 1. EXTEND EXISTING CAMPAIGNS TABLE
-- ============================================================

ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS owner_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS hiring_org_id UUID REFERENCES organizations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS agency_grant_id UUID REFERENCES agency_grants(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS sla_config_json JSONB NOT NULL DEFAULT '{
    "applicant_review_hours": 48,
    "interview_schedule_hours": 48,
    "joining_confirm_hours": 24,
    "reminder_cooldown_hours": 24
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS capacity_assumptions_json JSONB NOT NULL DEFAULT '{
    "lookback_days": 90,
    "min_sample_size": 5,
    "override_attendance_rate": null,
    "override_interview_to_join_rate": null
  }'::jsonb;

UPDATE campaigns
SET hiring_org_id = COALESCE(hiring_org_id, org_id)
WHERE hiring_org_id IS NULL;

-- ============================================================
-- 2. ORG BRANCH SCOPES (Fine-grained Branch Permission Scoping)
-- ============================================================
-- When a non-owner org member has rows in org_branch_scopes, their branch access
-- in Control Tower screens, APIs, action queues, and exports is restricted strictly
-- to those active branch_ids. Revoking a row immediately blocks access.

CREATE TABLE IF NOT EXISTS org_branch_scopes (
  membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  granted_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (membership_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_org_branch_scopes_org ON org_branch_scopes(org_id, membership_id);

-- ============================================================
-- 3. VERSIONED CAMPAIGN TARGETS (Per Branch & Role) + REVISION AUDIT TRAIL
-- ============================================================

CREATE TABLE IF NOT EXISTS campaign_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES role_titles(id) ON DELETE RESTRICT,
  owner_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  approved_openings INTEGER NOT NULL CHECK (approved_openings >= 0),
  deadline_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'FILLED', 'CANCELLED')
  ),
  current_version_no INTEGER NOT NULL DEFAULT 1 CHECK (current_version_no > 0),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, branch_id, role_id),
  FOREIGN KEY (campaign_id, org_id) REFERENCES campaigns(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_campaign_targets_org_campaign
  ON campaign_targets(org_id, campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_campaign_targets_branch_role
  ON campaign_targets(branch_id, role_id);
CREATE INDEX IF NOT EXISTS idx_campaign_targets_owner
  ON campaign_targets(owner_membership_id);

CREATE TABLE IF NOT EXISTS campaign_target_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id UUID NOT NULL REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  previous_approved_openings INTEGER,
  new_approved_openings INTEGER NOT NULL CHECK (new_approved_openings >= 0),
  previous_deadline_date DATE,
  new_deadline_date DATE NOT NULL,
  previous_owner_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  new_owner_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (target_id, version_no)
);

CREATE INDEX IF NOT EXISTS idx_campaign_target_revisions_target
  ON campaign_target_revisions(target_id, version_no DESC);

-- ============================================================
-- 4. EXPLICIT 1-TO-1 CAMPAIGN HIRE ATTRIBUTIONS (Zero Double-Counting)
-- ============================================================
-- UNIQUE (joining_case_id) and UNIQUE (application_id) enforce at the database level
-- that a hire/joining case can be credited to AT MOST ONE campaign target.
-- Cross-branch transfers UPDATE the single row in place and append an audit event.

CREATE TABLE IF NOT EXISTS campaign_hire_attributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  joining_case_id UUID NOT NULL UNIQUE REFERENCES joining_cases(id) ON DELETE RESTRICT,
  application_id UUID NOT NULL UNIQUE REFERENCES applications(id) ON DELETE RESTRICT,
  campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  target_id UUID NOT NULL REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES role_titles(id) ON DELETE RESTRICT,
  attribution_status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION' CHECK (
    attribution_status IN (
      'PENDING_CONFIRMATION',
      'VERIFIED_JOINED',
      'DISPUTED',
      'DID_NOT_START',
      'WITHDRAWN',
      'CANCELLED'
    )
  ),
  attributed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  attributed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaign_hire_attr_campaign_target
  ON campaign_hire_attributions(campaign_id, target_id, attribution_status);
CREATE INDEX IF NOT EXISTS idx_campaign_hire_attr_org
  ON campaign_hire_attributions(org_id, campaign_id);

CREATE TABLE IF NOT EXISTS campaign_hire_attribution_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attribution_id UUID NOT NULL REFERENCES campaign_hire_attributions(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('ATTRIBUTED', 'STATUS_SYNCED', 'TRANSFERRED', 'REASSIGNED')
  ),
  from_target_id UUID REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  to_target_id UUID NOT NULL REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  from_branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  to_branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaign_hire_attr_events_attr
  ON campaign_hire_attribution_events(attribution_id, occurred_at ASC);

-- ============================================================
-- 5. CONFIGURABLE SLA ACTION QUEUE & DEDUPLICATED REMINDERS
-- ============================================================

CREATE TABLE IF NOT EXISTS campaign_sla_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  target_id UUID REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  job_id UUID REFERENCES jobs(id) ON DELETE RESTRICT,
  task_type TEXT NOT NULL CHECK (
    task_type IN (
      'APPLICANT_REVIEW_OVERDUE',
      'INTERVIEW_SCHEDULING_OVERDUE',
      'JOINING_CONFIRMATION_OVERDUE',
      'JOINING_DISPUTE_ATTENTION',
      'TARGET_CAPACITY_SHORTFALL',
      'TARGET_DEADLINE_RISK'
    )
  ),
  entity_type TEXT NOT NULL CHECK (
    entity_type IN ('APPLICATION', 'JOINING_CASE', 'CAMPAIGN_TARGET')
  ),
  entity_id UUID NOT NULL,
  assigned_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'CANCELLED')),
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('HIGH', 'MEDIUM', 'LOW')),
  title TEXT NOT NULL,
  title_hi TEXT NOT NULL DEFAULT '',
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reminder_count INTEGER NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  last_reminded_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  resolved_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantee at most one OPEN task per campaign + task_type + entity
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_campaign_sla_task
  ON campaign_sla_tasks(campaign_id, task_type, entity_type, entity_id)
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_campaign_sla_tasks_queue
  ON campaign_sla_tasks(org_id, campaign_id, status, priority, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_campaign_sla_tasks_owner
  ON campaign_sla_tasks(assigned_membership_id, status);
