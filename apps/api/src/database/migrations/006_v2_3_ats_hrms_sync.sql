-- V2.3 Schema: ATS/HRMS Sync (CSV Pilot Connector + Pending Live Vendor Registry)
-- Strictly additive & idempotent migration reusing applications, offers, joining_cases, and campaign_targets.

-- ============================================================
-- 1. EMPLOYER-APPROVED CONNECTORS & FIELD OWNERSHIP CONFIG
-- ============================================================

CREATE TABLE IF NOT EXISTS org_ats_connectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  connector_type TEXT NOT NULL CHECK (
    connector_type IN ('CSV_HRMS_PILOT', 'DARWINBOX_LIVE', 'ZOHO_RECRUIT_LIVE', 'KEKA_LIVE')
  ),
  mode TEXT NOT NULL CHECK (mode IN ('CSV_IMPORT', 'LIVE_API_PENDING')),
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (
    status IN ('PENDING_APPROVAL', 'APPROVED_ACTIVE', 'PENDING_VENDOR_CREDENTIALS', 'DISABLED')
  ),
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  field_ownership_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, connector_type)
);

CREATE INDEX IF NOT EXISTS idx_org_ats_connectors_org ON org_ats_connectors(org_id, status);

-- ============================================================
-- 2. EXTERNAL-ID MAPPINGS (Reusing Internal Applications, Offers, Joining Cases & Campaign Targets)
-- ============================================================

CREATE TABLE IF NOT EXISTS ats_external_id_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  connector_type TEXT NOT NULL CHECK (
    connector_type IN ('CSV_HRMS_PILOT', 'DARWINBOX_LIVE', 'ZOHO_RECRUIT_LIVE', 'KEKA_LIVE')
  ),
  entity_type TEXT NOT NULL CHECK (
    entity_type IN ('APPLICATION', 'OFFER', 'JOINING_CASE', 'CAMPAIGN_TARGET')
  ),
  external_id TEXT NOT NULL,
  internal_id UUID NOT NULL,
  last_source_updated_at TIMESTAMPTZ,
  last_payload_hash TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, connector_type, entity_type, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ats_ext_mappings_internal
  ON ats_external_id_mappings(org_id, entity_type, internal_id);

-- ============================================================
-- 3. SYNC BATCHES (Preview & Import History)
-- ============================================================

CREATE TABLE IF NOT EXISTS ats_sync_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  connector_id UUID NOT NULL REFERENCES org_ats_connectors(id) ON DELETE RESTRICT,
  connector_type TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('PREVIEW', 'IMPORT')),
  source_filename TEXT NOT NULL DEFAULT 'upload.csv',
  content_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PREVIEWED' CHECK (
    status IN ('PREVIEWED', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')
  ),
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  applied_rows INTEGER NOT NULL DEFAULT 0 CHECK (applied_rows >= 0),
  deduplicated_rows INTEGER NOT NULL DEFAULT 0 CHECK (deduplicated_rows >= 0),
  out_of_order_rows INTEGER NOT NULL DEFAULT 0 CHECK (out_of_order_rows >= 0),
  conflict_rows INTEGER NOT NULL DEFAULT 0 CHECK (conflict_rows >= 0),
  failed_rows INTEGER NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ats_sync_batches_org
  ON ats_sync_batches(org_id, created_at DESC);

-- ============================================================
-- 4. ROW-LEVEL SYNC RECORDS (Replay Dedupe, Out-of-Order, Conflict Review & Retry)
-- ============================================================

CREATE TABLE IF NOT EXISTS ats_sync_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES ats_sync_batches(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  connector_id UUID NOT NULL REFERENCES org_ats_connectors(id) ON DELETE RESTRICT,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  external_id TEXT NOT NULL DEFAULT '',
  idempotency_hash TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'JOINING_CASE' CHECK (
    entity_type IN ('APPLICATION', 'OFFER', 'JOINING_CASE', 'CAMPAIGN_TARGET')
  ),
  internal_entity_id UUID,
  application_id UUID REFERENCES applications(id) ON DELETE RESTRICT,
  joining_case_id UUID REFERENCES joining_cases(id) ON DELETE RESTRICT,
  campaign_target_id UUID REFERENCES campaign_targets(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT,
  job_id UUID REFERENCES jobs(id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL DEFAULT 'JOINING_UPDATE' CHECK (
    action_type IN ('APPLICATION_STAGE', 'OFFER_SYNC', 'JOINING_UPDATE')
  ),
  source_updated_at TIMESTAMPTZ,
  raw_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome TEXT NOT NULL CHECK (
    outcome IN (
      'PREVIEW_READY',
      'APPLIED',
      'DEDUPLICATED_REPLAY',
      'IGNORED_OUT_OF_ORDER',
      'CONFLICT_REVIEW',
      'FAILED',
      'RESOLVED'
    )
  ),
  error_code TEXT,
  error_message TEXT,
  conflict_reason TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  resolved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantee identical replayed payloads for the same external_id are NEVER applied twice
CREATE UNIQUE INDEX IF NOT EXISTS uq_ats_sync_applied_replay
  ON ats_sync_records(org_id, connector_id, external_id, idempotency_hash)
  WHERE outcome = 'APPLIED' AND external_id <> '';

CREATE INDEX IF NOT EXISTS idx_ats_sync_records_batch
  ON ats_sync_records(batch_id, row_number ASC);
CREATE INDEX IF NOT EXISTS idx_ats_sync_records_review
  ON ats_sync_records(org_id, outcome, created_at DESC);
