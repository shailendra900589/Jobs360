-- Phase 1 Core Schema: KaamSetu India-first Hiring Marketplace
-- Source of truth: Job_Portal_Master_Schema.txt v1.0

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Haversine distance in km (works on vanilla PostgreSQL without requiring PostGIS binaries)
CREATE OR REPLACE FUNCTION haversine_km(
  lat1 DOUBLE PRECISION,
  lon1 DOUBLE PRECISION,
  lat2 DOUBLE PRECISION,
  lon2 DOUBLE PRECISION
) RETURNS DOUBLE PRECISION AS $$
  SELECT CASE
    WHEN lat1 IS NULL OR lon1 IS NULL OR lat2 IS NULL OR lon2 IS NULL THEN NULL
    ELSE 6371.0 * 2.0 * ASIN(
      SQRT(
        POWER(SIN(RADIANS(lat2 - lat1) / 2.0), 2) +
        COS(RADIANS(lat1)) * COS(RADIANS(lat2)) *
        POWER(SIN(RADIANS(lon2 - lon1) / 2.0), 2)
      )
    )
  END;
$$ LANGUAGE SQL IMMUTABLE;

-- ============================================================
-- 1. IDENTITY, GEOGRAPHY AND TAXONOMY
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING_DELETION', 'DELETED')),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  platform_role TEXT NOT NULL DEFAULT 'USER' CHECK (platform_role IN ('USER', 'MODERATOR', 'SUPPORT', 'PLATFORM_ADMIN')),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('PHONE', 'EMAIL', 'SSO')),
  normalized_lookup_hash TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  display_masked TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (type, normalized_lookup_hash)
);
CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);

CREATE TABLE IF NOT EXISTS auth_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_type TEXT NOT NULL CHECK (identity_type IN ('PHONE', 'EMAIL')),
  identity_lookup_hash TEXT NOT NULL,
  identity_raw_encrypted TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_challenges_lookup ON auth_challenges(identity_lookup_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  refresh_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS policy_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose TEXT NOT NULL,
  version TEXT NOT NULL,
  text_url TEXT NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (purpose, version)
);

CREATE TABLE IF NOT EXISTS consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('GRANTED', 'WITHDRAWN')),
  policy_version_id UUID NOT NULL REFERENCES policy_versions(id) ON DELETE RESTRICT,
  scope_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_consent_events_user ON consent_events(user_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  request_type TEXT NOT NULL CHECK (request_type IN ('EXPORT', 'DELETE')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'REJECTED')),
  due_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  export_payload_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_user ON privacy_requests(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code TEXT NOT NULL DEFAULT 'IN',
  state_code TEXT NOT NULL,
  name TEXT NOT NULL,
  name_hi TEXT NOT NULL,
  slug TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (country_code, state_code, slug)
);

CREATE TABLE IF NOT EXISTS localities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id UUID NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  name_hi TEXT NOT NULL,
  slug TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (city_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_localities_city ON localities(city_id);
CREATE INDEX IF NOT EXISTS idx_localities_coords ON localities(latitude, longitude);

CREATE TABLE IF NOT EXISTS job_families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID REFERENCES job_families(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  label_key TEXT NOT NULL,
  label_en TEXT NOT NULL,
  label_hi TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS role_titles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES job_families(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  label_key TEXT NOT NULL,
  label_en TEXT NOT NULL,
  label_hi TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_role_titles_family ON role_titles(family_id);

CREATE TABLE IF NOT EXISTS skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_name TEXT NOT NULL UNIQUE,
  label_key TEXT NOT NULL,
  label_en TEXT NOT NULL,
  label_hi TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS taxonomy_synonyms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('ROLE', 'SKILL', 'FAMILY', 'LOCALITY')),
  entity_id UUID NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('en', 'hi', 'hinglish')),
  term TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_taxonomy_synonyms_term_trgm ON taxonomy_synonyms USING GIN (term gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_taxonomy_synonyms_entity ON taxonomy_synonyms(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS languages (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  label_hi TEXT NOT NULL
);

-- ============================================================
-- 2. FILES & CANDIDATE
-- ============================================================

CREATE TABLE IF NOT EXISTS files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  org_id UUID,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL DEFAULT 'file',
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  scan_status TEXT NOT NULL DEFAULT 'CLEAN_DEMO' CHECK (scan_status IN ('PENDING', 'CLEAN', 'CLEAN_DEMO', 'QUARANTINED')),
  retention_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS candidate_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL,
  headline TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  years_equivalent_months INTEGER NOT NULL DEFAULT 0 CHECK (years_equivalent_months >= 0),
  current_city_id UUID REFERENCES cities(id) ON DELETE RESTRICT,
  discoverability TEXT NOT NULL DEFAULT 'PRIVATE' CHECK (discoverability IN ('PRIVATE', 'OPT_IN_SEARCH', 'APPLIED_ONLY')),
  profile_revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS candidate_preferences (
  user_id UUID PRIMARY KEY REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  start_locality_id UUID REFERENCES localities(id) ON DELETE RESTRICT,
  max_commute_minutes INTEGER CHECK (max_commute_minutes IS NULL OR max_commute_minutes > 0),
  salary_floor_minor BIGINT CHECK (salary_floor_minor IS NULL OR salary_floor_minor >= 0),
  salary_period TEXT CHECK (salary_period IS NULL OR salary_period IN ('MONTHLY', 'ANNUAL', 'DAILY', 'HOURLY')),
  availability_date DATE,
  shift_preferences TEXT[] NOT NULL DEFAULT ARRAY['DAY']::TEXT[],
  work_modes TEXT[] NOT NULL DEFAULT ARRAY['ONSITE']::TEXT[],
  employment_types TEXT[] NOT NULL DEFAULT ARRAY['FULL_TIME']::TEXT[],
  outreach_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  outreach_window TEXT NOT NULL DEFAULT '09:00-19:00 IST',
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS candidate_desired_roles (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES role_titles(id) ON DELETE RESTRICT,
  PRIMARY KEY (candidate_id, role_id)
);

CREATE TABLE IF NOT EXISTS candidate_preferred_cities (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  city_id UUID NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  PRIMARY KEY (candidate_id, city_id)
);

CREATE TABLE IF NOT EXISTS candidate_skills (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
  months INTEGER CHECK (months IS NULL OR months >= 0),
  self_reported BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (candidate_id, skill_id)
);

CREATE TABLE IF NOT EXISTS candidate_languages (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  language_code TEXT NOT NULL REFERENCES languages(code) ON DELETE RESTRICT,
  proficiency TEXT NOT NULL CHECK (proficiency IN ('BASIC', 'CONVERSATIONAL', 'FLUENT', 'NATIVE')),
  PRIMARY KEY (candidate_id, language_code)
);

CREATE TABLE IF NOT EXISTS candidate_experience (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  employer_text TEXT NOT NULL,
  role_text TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS candidate_education (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  level TEXT NOT NULL,
  institution TEXT NOT NULL,
  qualification TEXT NOT NULL,
  completion_year INTEGER CHECK (completion_year IS NULL OR (completion_year >= 1950 AND completion_year <= 2100)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS candidate_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  type TEXT NOT NULL,
  issuer TEXT NOT NULL,
  issued_at DATE NOT NULL,
  expires_at DATE,
  artifact_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (verification_status IN ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resumes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  file_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('UPLOADED', 'BUILDER')),
  raw_text TEXT,
  parsed_fields_json JSONB,
  parsed_confirmed_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_resumes_candidate ON resumes(candidate_id, archived_at);

-- ============================================================
-- 3. EMPLOYER, ORGANIZATIONS & VERIFICATION
-- ============================================================

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('COMPANY', 'AGENCY')),
  legal_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (status IN ('UNVERIFIED', 'UNDER_REVIEW', 'VERIFIED', 'NEEDS_INFO', 'REJECTED', 'EXPIRED', 'REVOKED')),
  verification_scope TEXT,
  verified_at TIMESTAMPTZ,
  verification_expires_at TIMESTAMPTZ,
  overview TEXT NOT NULL DEFAULT '',
  overview_hi TEXT NOT NULL DEFAULT '',
  website TEXT,
  logo_file_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blocked_orgs (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (candidate_id, org_id)
);

CREATE TABLE IF NOT EXISTS org_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('INVITED', 'ACTIVE', 'SUSPENDED', 'REMOVED')),
  invited_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, user_id),
  UNIQUE (id, org_id)
);
CREATE INDEX IF NOT EXISTS idx_org_memberships_user ON org_memberships(user_id, status);

CREATE TABLE IF NOT EXISTS membership_roles (
  membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER', 'AGENCY_RECRUITER', 'BILLING_MANAGER')),
  PRIMARY KEY (membership_id, role)
);

CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  city_id UUID NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  locality_id UUID REFERENCES localities(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  address_private TEXT NOT NULL,
  public_landmark TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, org_id)
);
CREATE INDEX IF NOT EXISTS idx_branches_org ON branches(org_id, active);
CREATE INDEX IF NOT EXISTS idx_branches_city_loc ON branches(city_id, locality_id);

CREATE TABLE IF NOT EXISTS agency_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  client_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  scope_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  approved_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (agency_org_id <> client_org_id)
);
CREATE INDEX IF NOT EXISTS idx_agency_grants_agency ON agency_grants(agency_org_id, client_org_id);

CREATE TABLE IF NOT EXISTS verification_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('GSTIN_CIN', 'DOMAIN_CONTROL', 'MANUAL_REVIEW', 'APPEAL')),
  status TEXT NOT NULL DEFAULT 'UNDER_REVIEW' CHECK (status IN ('UNDER_REVIEW', 'VERIFIED', 'NEEDS_INFO', 'REJECTED', 'EXPIRED', 'REVOKED')),
  submitted_notes TEXT NOT NULL DEFAULT '',
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  reason_code TEXT,
  reviewer_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_verification_cases_org ON verification_cases(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verification_cases_status ON verification_cases(status, created_at ASC);

CREATE TABLE IF NOT EXISTS verification_documents (
  case_id UUID NOT NULL REFERENCES verification_cases(id) ON DELETE RESTRICT,
  file_id UUID NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  document_type TEXT NOT NULL,
  PRIMARY KEY (case_id, file_id)
);

CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  UNIQUE (id, org_id)
);

-- ============================================================
-- 4. JOBS & VERSIONING
-- ============================================================

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  hiring_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  agency_grant_id UUID REFERENCES agency_grants(id) ON DELETE RESTRICT,
  campaign_id UUID,
  creator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  public_slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'REJECTED',
    'PUBLISHED', 'PAUSED', 'FILLED', 'CLOSED', 'EXPIRED', 'SUSPENDED'
  )),
  live_version_id UUID,
  copied_from_job_id UUID REFERENCES jobs(id) ON DELETE RESTRICT,
  first_published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  last_reconfirmed_at TIMESTAMPTZ,
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at IS NULL OR first_published_at IS NULL OR expires_at > first_published_at),
  FOREIGN KEY (campaign_id, org_id) REFERENCES campaigns(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS job_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  role_id UUID NOT NULL REFERENCES role_titles(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  title_hi TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  description_hi TEXT NOT NULL DEFAULT '',
  work_mode TEXT NOT NULL CHECK (work_mode IN ('ONSITE', 'HYBRID', 'REMOTE', 'FIELD')),
  employment_type TEXT NOT NULL CHECK (employment_type IN ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'APPRENTICESHIP', 'INTERNSHIP')),
  min_exp_months INTEGER NOT NULL DEFAULT 0 CHECK (min_exp_months >= 0),
  max_exp_months INTEGER CHECK (max_exp_months IS NULL OR max_exp_months >= min_exp_months),
  min_qualification TEXT,
  fixed_pay_min_minor BIGINT CHECK (fixed_pay_min_minor IS NULL OR fixed_pay_min_minor >= 0),
  fixed_pay_max_minor BIGINT CHECK (fixed_pay_max_minor IS NULL OR (fixed_pay_min_minor IS NULL OR fixed_pay_max_minor >= fixed_pay_min_minor)),
  pay_period TEXT CHECK (pay_period IS NULL OR pay_period IN ('MONTHLY', 'ANNUAL', 'DAILY', 'HOURLY')),
  pay_basis TEXT NOT NULL DEFAULT 'GROSS' CHECK (pay_basis IN ('GROSS', 'TAKE_HOME_ESTIMATE', 'UNSPECIFIED')),
  pay_employer_declared BOOLEAN NOT NULL DEFAULT TRUE,
  currency TEXT NOT NULL DEFAULT 'INR',
  incentive_details TEXT,
  shift_details TEXT NOT NULL DEFAULT 'Day Shift (09:30 - 18:30)',
  shift_type TEXT NOT NULL DEFAULT 'DAY' CHECK (shift_type IN ('DAY', 'NIGHT', 'ROTATIONAL', 'FLEXIBLE')),
  weekly_offs TEXT NOT NULL DEFAULT '1 weekly off (Sunday)',
  travel_expectations TEXT NOT NULL DEFAULT 'No travel required',
  openings INTEGER NOT NULL DEFAULT 1 CHECK (openings > 0),
  apply_mode TEXT NOT NULL DEFAULT 'PROFILE_OR_RESUME' CHECK (apply_mode IN ('PROFILE_ONLY', 'PROFILE_OR_RESUME', 'RESUME_REQUIRED')),
  screening_required BOOLEAN NOT NULL DEFAULT FALSE,
  material_change_summary TEXT,
  search_vector TSVECTOR,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, version_no),
  UNIQUE (id, job_id)
);

-- Composite FK ensuring live_version_id belongs to the same job
ALTER TABLE jobs
  DROP CONSTRAINT IF EXISTS fk_jobs_live_version_composite;
ALTER TABLE jobs
  ADD CONSTRAINT fk_jobs_live_version_composite
  FOREIGN KEY (live_version_id, id) REFERENCES job_versions(id, job_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_jobs_status_expires ON jobs(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_jobs_org_status ON jobs(org_id, status);
CREATE INDEX IF NOT EXISTS idx_jobs_hiring_org_status ON jobs(hiring_org_id, status);
CREATE INDEX IF NOT EXISTS idx_job_versions_search_vec ON job_versions USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_job_versions_title_trgm ON job_versions USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_job_versions_title_hi_trgm ON job_versions USING GIN (title_hi gin_trgm_ops);

CREATE TABLE IF NOT EXISTS job_sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_version_id UUID NOT NULL REFERENCES job_versions(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  openings INTEGER NOT NULL DEFAULT 1 CHECK (openings > 0),
  public_location_override TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_version_id, branch_id),
  UNIQUE (id, job_version_id)
);
CREATE INDEX IF NOT EXISTS idx_job_sites_branch ON job_sites(branch_id);

CREATE TABLE IF NOT EXISTS job_skills (
  job_version_id UUID NOT NULL REFERENCES job_versions(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
  requirement TEXT NOT NULL DEFAULT 'REQUIRED' CHECK (requirement IN ('REQUIRED', 'PREFERRED')),
  PRIMARY KEY (job_version_id, skill_id)
);

CREATE TABLE IF NOT EXISTS job_language_requirements (
  job_version_id UUID NOT NULL REFERENCES job_versions(id) ON DELETE CASCADE,
  language_code TEXT NOT NULL REFERENCES languages(code) ON DELETE RESTRICT,
  proficiency TEXT NOT NULL CHECK (proficiency IN ('BASIC', 'CONVERSATIONAL', 'FLUENT', 'NATIVE')),
  PRIMARY KEY (job_version_id, language_code)
);

CREATE TABLE IF NOT EXISTS screening_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_version_id UUID NOT NULL REFERENCES job_versions(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  label_hi TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('TEXT', 'YES_NO', 'SINGLE_CHOICE', 'NUMBER')),
  options_json JSONB,
  required BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL CHECK (position >= 0),
  UNIQUE (job_version_id, position),
  UNIQUE (id, job_version_id)
);

CREATE TABLE IF NOT EXISTS job_assignments (
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE CASCADE,
  assignment_role TEXT NOT NULL CHECK (assignment_role IN ('RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER')),
  PRIMARY KEY (job_id, membership_id, assignment_role)
);

CREATE TABLE IF NOT EXISTS job_state_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  from_state TEXT,
  to_state TEXT NOT NULL,
  reason_code TEXT NOT NULL DEFAULT 'STATE_CHANGE',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_state_events_job ON job_state_events(job_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS saved_jobs (
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (candidate_id, job_id)
);

CREATE TABLE IF NOT EXISTS saved_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  org_id UUID REFERENCES organizations(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL CHECK (purpose IN ('CANDIDATE_JOB_ALERT', 'RECRUITER_TALENT_SEARCH')),
  name TEXT NOT NULL DEFAULT 'Saved search',
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  frequency TEXT NOT NULL DEFAULT 'DAILY' CHECK (frequency IN ('INSTANT', 'DAILY', 'WEEKLY', 'MANUAL')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 5. APPLICATIONS, INTERVIEWS & OFFERS
-- ============================================================

CREATE TABLE IF NOT EXISTS applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  applied_job_version_id UUID NOT NULL,
  site_id UUID,
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  resume_id UUID REFERENCES resumes(id) ON DELETE RESTRICT,
  profile_snapshot_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN (
    'SUBMITTED', 'IN_REVIEW', 'SHORTLISTED', 'INTERVIEW',
    'OFFERED', 'ACCEPTED', 'HIRED', 'REJECTED', 'WITHDRAWN', 'DECLINED_OFFER'
  )),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, candidate_id),
  UNIQUE (id, job_id),
  UNIQUE (id, applied_job_version_id),
  FOREIGN KEY (applied_job_version_id, job_id) REFERENCES job_versions(id, job_id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id, applied_job_version_id) REFERENCES job_sites(id, job_version_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_applications_job_status_sub ON applications(job_id, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_candidate_sub ON applications(candidate_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS application_answers (
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  applied_job_version_id UUID NOT NULL,
  question_id UUID NOT NULL,
  answer_json JSONB NOT NULL,
  PRIMARY KEY (application_id, question_id),
  FOREIGN KEY (application_id, applied_job_version_id) REFERENCES applications(id, applied_job_version_id) ON DELETE RESTRICT,
  FOREIGN KEY (question_id, applied_job_version_id) REFERENCES screening_questions(id, job_version_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS application_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  from_state TEXT,
  to_state TEXT NOT NULL,
  public_status TEXT NOT NULL,
  reason_code TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_application_events_app ON application_events(application_id, occurred_at ASC);

CREATE TABLE IF NOT EXISTS terms_acknowledgements (
  application_id UUID NOT NULL,
  job_id UUID NOT NULL,
  job_version_id UUID NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ACKNOWLEDGED_CONTINUE', 'WITHDRAWN_ON_CHANGE')),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (application_id, job_version_id),
  FOREIGN KEY (application_id, job_id) REFERENCES applications(id, job_id) ON DELETE RESTRICT,
  FOREIGN KEY (job_version_id, job_id) REFERENCES job_versions(id, job_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS recruiter_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  author_membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'ORG_INTERNAL' CHECK (visibility IN ('ORG_INTERNAL', 'HIRING_TEAM')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recruiter_notes_app ON recruiter_notes(application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS interview_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  site_id UUID REFERENCES job_sites(id) ON DELETE RESTRICT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  capacity INTEGER NOT NULL DEFAULT 1 CHECK (capacity > 0),
  mode TEXT NOT NULL CHECK (mode IN ('IN_PERSON', 'WALK_IN', 'VIDEO', 'PHONE')),
  venue_summary TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  accessibility_notes TEXT NOT NULL DEFAULT '',
  private_instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_at > start_at)
);
CREATE INDEX IF NOT EXISTS idx_interview_slots_job ON interview_slots(job_id, start_at ASC);

CREATE TABLE IF NOT EXISTS interview_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id UUID NOT NULL REFERENCES interview_slots(id) ON DELETE RESTRICT,
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED')),
  replaces_booking_id UUID REFERENCES interview_bookings(id) ON DELETE RESTRICT,
  checkin_at TIMESTAMPTZ,
  checkin_method TEXT CHECK (checkin_method IS NULL OR checkin_method IN ('SIGNED_CODE', 'STAFFED_FALLBACK')),
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One active booking per application & slot
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_booking_app_slot
  ON interview_bookings(application_id, slot_id)
  WHERE status IN ('REQUESTED', 'SCHEDULED', 'CONFIRMED');
CREATE INDEX IF NOT EXISTS idx_interview_bookings_slot_status ON interview_bookings(slot_id, status);
CREATE INDEX IF NOT EXISTS idx_interview_bookings_app ON interview_bookings(application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS interview_panel (
  booking_id UUID NOT NULL REFERENCES interview_bookings(id) ON DELETE CASCADE,
  membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE RESTRICT,
  PRIMARY KEY (booking_id, membership_id)
);

CREATE TABLE IF NOT EXISTS interview_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES interview_bookings(id) ON DELETE RESTRICT,
  membership_id UUID NOT NULL REFERENCES org_memberships(id) ON DELETE RESTRICT,
  ratings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  recommendation TEXT NOT NULL DEFAULT 'NEUTRAL' CHECK (recommendation IN ('STRONG_HIRE', 'HIRE', 'NEUTRAL', 'NO_HIRE')),
  comments TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, membership_id)
);

CREATE TABLE IF NOT EXISTS offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED')),
  compensation_json JSONB NOT NULL,
  effective_start_date DATE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  file_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (application_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_offers_app ON offers(application_id, version_no DESC);

-- ============================================================
-- 6. NOTIFICATIONS, SAFETY, AUDIT, OUTBOX & IDEMPOTENCY
-- ============================================================

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_group TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('IN_APP', 'EMAIL', 'SMS', 'PUSH')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  quiet_hours TEXT,
  PRIMARY KEY (user_id, event_group, channel)
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'EMAIL', 'SMS', 'PUSH')),
  template_version TEXT NOT NULL DEFAULT 'v1',
  title TEXT NOT NULL,
  title_hi TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  body_hi TEXT NOT NULL DEFAULT '',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'UNREAD' CHECK (state IN ('UNREAD', 'READ', 'SENT', 'FAILED')),
  sent_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK (target_type IN ('JOB', 'ORGANIZATION', 'CONVERSATION', 'MESSAGE', 'USER')),
  target_id UUID NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('ADVANCE_FEE_SCAM', 'IMPERSONATION', 'DUPLICATE_SPAM', 'MISLEADING_PAY', 'HARASSMENT', 'OTHER')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED_ACTIONED', 'DISMISSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at ASC);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID REFERENCES reports(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL,
  target_id UUID NOT NULL,
  staff_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('SUSPEND_JOB', 'REVOKE_ORG', 'WARN', 'DISMISS', 'REINSTATE')),
  reason_code TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  assignee_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  org_id UUID REFERENCES organizations(id) ON DELETE RESTRICT,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_id TEXT NOT NULL DEFAULT '',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_events_org_time ON audit_events(org_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_time ON audit_events(occurred_at DESC);

CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_unprocessed ON outbox_events(occurred_at ASC) WHERE processed_at IS NULL;

CREATE TABLE IF NOT EXISTS idempotency_records (
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 201,
  result_ref TEXT,
  response_json JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (actor_id, operation, key)
);
