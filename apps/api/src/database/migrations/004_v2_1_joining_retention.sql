-- V2.1 Schema: Verified Joining, Retention Follow-up & Employer Hiring Outcomes Dashboard
-- Strictly additive migration safe to run on existing databases with live/historical data.

-- ============================================================
-- 1. ADDITIVE EXTENSIONS TO EXISTING TABLES & HISTORICAL BACKFILL
-- ============================================================

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'DIRECT_SEARCH'
    CHECK (source IN ('DIRECT_SEARCH', 'SOURCING_INVITE', 'AGENCY', 'CAMPAIGN', 'REFERRAL')),
  ADD COLUMN IF NOT EXISTS hired_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS hire_verification_provenance TEXT
    CHECK (
      hire_verification_provenance IS NULL OR
      hire_verification_provenance IN ('LEGACY_MANUAL', 'SINGLE_PARTY_EMPLOYER', 'DUAL_CONFIRMED', 'ADMIN_RESOLVED')
    );

-- Preserve historical HIRED records with explicit verification provenance
UPDATE applications
SET hire_verification_provenance = COALESCE(hire_verification_provenance, 'LEGACY_MANUAL'),
    hired_at = COALESCE(hired_at, updated_at)
WHERE status = 'HIRED';

-- Backfill application source from existing agency grants, sourcing invites, and campaigns
UPDATE applications a
SET source = CASE
  WHEN j.agency_grant_id IS NOT NULL THEN 'AGENCY'
  WHEN EXISTS (
    SELECT 1 FROM sourcing_invites si
    WHERE si.candidate_id = a.candidate_id AND si.job_id = a.job_id AND si.status = 'ACCEPTED'
  ) THEN 'SOURCING_INVITE'
  WHEN j.campaign_id IS NOT NULL THEN 'CAMPAIGN'
  ELSE 'DIRECT_SEARCH'
END
FROM jobs j
WHERE j.id = a.job_id
  AND a.source = 'DIRECT_SEARCH'
  AND (
    j.agency_grant_id IS NOT NULL
    OR j.campaign_id IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM sourcing_invites si
      WHERE si.candidate_id = a.candidate_id AND si.job_id = a.job_id AND si.status = 'ACCEPTED'
    )
  );

ALTER TABLE offers
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reporting_instructions TEXT,
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;

UPDATE offers
SET accepted_at = COALESCE(accepted_at, updated_at)
WHERE status = 'ACCEPTED';

-- ============================================================
-- 2. JOINING CASES (One case per accepted offer version)
-- ============================================================

CREATE TABLE IF NOT EXISTS joining_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  offer_id UUID NOT NULL UNIQUE REFERENCES offers(id) ON DELETE RESTRICT,
  offer_version_no INTEGER NOT NULL CHECK (offer_version_no > 0),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  hiring_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  assigned_owner_membership_id UUID REFERENCES org_memberships(id) ON DELETE RESTRICT,
  planned_start_date DATE NOT NULL,
  actual_start_date DATE,
  reporting_instructions TEXT NOT NULL DEFAULT '',
  -- Independent lifecycle state vs confirmation level
  lifecycle_state TEXT NOT NULL DEFAULT 'PLANNED' CHECK (
    lifecycle_state IN (
      'PLANNED',
      'DATE_CHANGE_REQUESTED',
      'JOINED',
      'DID_NOT_START',
      'DISPUTED',
      'WITHDRAWN',
      'CANCELLED'
    )
  ),
  confirmation_level TEXT NOT NULL DEFAULT 'UNCONFIRMED' CHECK (
    confirmation_level IN (
      'UNCONFIRMED',
      'SINGLE_PARTY_CONFIRMED',
      'DUAL_CONFIRMED',
      'CONFLICTING',
      'DISPUTE_RESOLVED_JOINED',
      'DISPUTE_RESOLVED_DID_NOT_START'
    )
  ),
  -- Independent party claims for conflict detection & provenance
  candidate_claim_type TEXT CHECK (
    candidate_claim_type IS NULL OR
    candidate_claim_type IN ('CONFIRMED_STARTED', 'DATE_CHANGE_REQUESTED', 'DID_NOT_START')
  ),
  candidate_claimed_date DATE,
  candidate_claim_at TIMESTAMPTZ,
  candidate_evidence_ref JSONB NOT NULL DEFAULT '[]'::jsonb,
  employer_claim_type TEXT CHECK (
    employer_claim_type IS NULL OR
    employer_claim_type IN ('CONFIRMED_STARTED', 'DATE_CHANGE_REQUESTED', 'DID_NOT_START')
  ),
  employer_claimed_date DATE,
  employer_claim_at TIMESTAMPTZ,
  employer_evidence_ref JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Dispute & authorized resolution provenance
  dispute_reason TEXT,
  dispute_opened_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at TIMESTAMPTZ,
  resolution_reason TEXT,
  verified_joined_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- At most one active joining case per application (and UNIQUE(offer_id) enforces one per accepted offer version)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_joining_case_per_app
  ON joining_cases(application_id)
  WHERE lifecycle_state NOT IN ('CANCELLED', 'WITHDRAWN');

CREATE INDEX IF NOT EXISTS idx_joining_cases_org_queue
  ON joining_cases(org_id, lifecycle_state, confirmation_level, planned_start_date);
CREATE INDEX IF NOT EXISTS idx_joining_cases_candidate
  ON joining_cases(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_joining_cases_job
  ON joining_cases(job_id);
CREATE INDEX IF NOT EXISTS idx_joining_cases_branch
  ON joining_cases(branch_id);
CREATE INDEX IF NOT EXISTS idx_joining_cases_owner
  ON joining_cases(assigned_owner_membership_id);

-- ============================================================
-- 3. JOINING EVENTS (Append-only history with actor, timestamp & evidence)
-- ============================================================

CREATE TABLE IF NOT EXISTS joining_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  joining_case_id UUID NOT NULL REFERENCES joining_cases(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_party TEXT NOT NULL CHECK (actor_party IN ('CANDIDATE', 'EMPLOYER', 'ADMIN', 'SYSTEM')),
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'CASE_CREATED',
      'PLAN_UPDATED',
      'CHECKLIST_UPDATED',
      'PARTY_CONFIRMED_JOINING',
      'DATE_CHANGE_PROPOSED',
      'DATE_CHANGE_ACCEPTED',
      'DID_NOT_START_REPORTED',
      'DISCREPANCY_FLAGGED',
      'ROUTED_TO_REVIEW',
      'DISPUTE_RESOLVED',
      'CASE_WITHDRAWN',
      'RETENTION_SCHEDULED'
    )
  ),
  from_lifecycle_state TEXT,
  to_lifecycle_state TEXT NOT NULL,
  from_confirmation_level TEXT,
  to_confirmation_level TEXT NOT NULL,
  proposed_date DATE,
  reason TEXT NOT NULL DEFAULT '',
  evidence_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_joining_events_case
  ON joining_events(joining_case_id, occurred_at ASC);

-- ============================================================
-- 4. JOINING CHECKLIST ITEMS (Optional pre-joining checklist)
-- ============================================================

CREATE TABLE IF NOT EXISTS joining_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  joining_case_id UUID NOT NULL REFERENCES joining_cases(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  title_hi TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'PRE_JOINING'
    CHECK (category IN ('PRE_JOINING', 'REPORTING', 'EQUIPMENT', 'ORIENTATION', 'OTHER')),
  required BOOLEAN NOT NULL DEFAULT FALSE,
  owner_party TEXT NOT NULL DEFAULT 'CANDIDATE'
    CHECK (owner_party IN ('CANDIDATE', 'EMPLOYER', 'BOTH')),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'COMPLETED', 'WAIVED')),
  completed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  completed_at TIMESTAMPTZ,
  evidence_file_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_joining_checklist_case
  ON joining_checklist_items(joining_case_id, position ASC);

-- ============================================================
-- 5. RETENTION CHECK-INS (One per case and Day 7 / Day 30 milestone)
-- ============================================================

CREATE TABLE IF NOT EXISTS retention_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  joining_case_id UUID NOT NULL REFERENCES joining_cases(id) ON DELETE RESTRICT,
  milestone_day INTEGER NOT NULL CHECK (milestone_day IN (7, 30)),
  scheduled_for DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'UNKNOWN'
    CHECK (status IN ('ACTIVE', 'LEFT', 'UNKNOWN', 'DISPUTED')),
  response_state TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (response_state IN ('PENDING', 'RESPONDED', 'UNANSWERED_OVERDUE', 'CANCELLED')),
  source TEXT CHECK (
    source IS NULL OR
    source IN ('CANDIDATE_SELF', 'EMPLOYER_REPORT', 'DUAL_CONFIRMED', 'ADMIN_VERIFIED', 'SYSTEM_UNANSWERED')
  ),
  candidate_status TEXT CHECK (candidate_status IS NULL OR candidate_status IN ('ACTIVE', 'LEFT')),
  candidate_responded_at TIMESTAMPTZ,
  candidate_notes TEXT NOT NULL DEFAULT '',
  employer_status TEXT CHECK (employer_status IS NULL OR employer_status IN ('ACTIVE', 'LEFT')),
  employer_responded_at TIMESTAMPTZ,
  employer_notes TEXT NOT NULL DEFAULT '',
  evidence_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  recorded_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (joining_case_id, milestone_day)
);

CREATE INDEX IF NOT EXISTS idx_retention_checkins_schedule
  ON retention_checkins(scheduled_for, response_state, status);
CREATE INDEX IF NOT EXISTS idx_retention_checkins_case
  ON retention_checkins(joining_case_id, milestone_day);

-- ============================================================
-- 6. BACKFILL JOINING CASES FOR PRE-EXISTING ACCEPTED OFFERS
-- ============================================================

INSERT INTO joining_cases (
  application_id,
  offer_id,
  offer_version_no,
  org_id,
  hiring_org_id,
  job_id,
  candidate_id,
  branch_id,
  assigned_owner_membership_id,
  planned_start_date,
  reporting_instructions,
  lifecycle_state,
  confirmation_level
)
SELECT
  o.application_id,
  o.id,
  o.version_no,
  j.org_id,
  j.hiring_org_id,
  a.job_id,
  a.candidate_id,
  COALESCE(
    o.branch_id,
    (SELECT js.branch_id FROM job_sites js WHERE js.id = a.site_id),
    (SELECT js.branch_id FROM job_sites js WHERE js.job_version_id = a.applied_job_version_id LIMIT 1)
  ),
  COALESCE(
    (SELECT ja.membership_id FROM job_assignments ja WHERE ja.job_id = j.id LIMIT 1),
    (SELECT om.id FROM org_memberships om WHERE om.org_id = j.org_id AND om.user_id = j.creator_id AND om.status = 'ACTIVE' LIMIT 1)
  ),
  o.effective_start_date,
  COALESCE(o.reporting_instructions, o.compensation_json->>'reporting_instructions', 'Report to HR Desk at worksite branch.'),
  'PLANNED',
  'UNCONFIRMED'
FROM offers o
JOIN applications a ON a.id = o.application_id
JOIN jobs j ON j.id = a.job_id
WHERE o.status = 'ACCEPTED'
ON CONFLICT (offer_id) DO NOTHING;
