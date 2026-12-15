-- ============================================================
-- 007_branded_job_descriptions.sql
-- Forward-only migration for Employer Brand Studio & Branded Job Descriptions.
-- Safe defaults ensure legacy/unbranded listings remain unchanged.
-- ============================================================

CREATE TABLE IF NOT EXISTS organization_brands (
  org_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE RESTRICT,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  draft_updated_at TIMESTAMPTZ,
  draft_updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  published_json JSONB,
  published_version INTEGER NOT NULL DEFAULT 0 CHECK (published_version >= 0),
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_organization_brands_published_at
  ON organization_brands (published_at DESC)
  WHERE published_json IS NOT NULL;

ALTER TABLE job_versions
  ADD COLUMN IF NOT EXISTS use_company_branding BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS brand_intro TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS brand_intro_hi TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS selected_brand_project_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_job_versions_selected_brand_project_ids_array'
  ) THEN
    ALTER TABLE job_versions
      ADD CONSTRAINT chk_job_versions_selected_brand_project_ids_array
      CHECK (jsonb_typeof(selected_brand_project_ids) = 'array');
  END IF;
END $$;
