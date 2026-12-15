-- Phase 2 Schema: Repeatable Hiring
-- Talent Sourcing, Candidate-Controlled Contact, Messaging, Job Templates, Walk-in Passes, Billing & Promotions

CREATE TABLE IF NOT EXISTS sourcing_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  recruiter_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- At most one active invitation per candidate/job
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_sourcing_invite
  ON sourcing_invites(candidate_id, job_id)
  WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_sourcing_invites_candidate ON sourcing_invites(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sourcing_invites_org ON sourcing_invites(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS contact_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidate_profiles(user_id) ON DELETE RESTRICT,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  application_id UUID REFERENCES applications(id) ON DELETE RESTRICT,
  sourcing_invite_id UUID REFERENCES sourcing_invites(id) ON DELETE RESTRICT,
  channel TEXT NOT NULL CHECK (channel IN ('PLATFORM_CHAT', 'MASKED_CALL_DEMO')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > issued_at)
);
CREATE INDEX IF NOT EXISTS idx_contact_grants_lookup ON contact_grants(candidate_id, org_id, expires_at);

CREATE TABLE IF NOT EXISTS contact_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id UUID NOT NULL REFERENCES contact_grants(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('GRANT_ISSUED', 'GRANT_REVOKED', 'CHAT_STARTED', 'MASKED_CALL_INITIATED_DEMO', 'ACCESS_DENIED')),
  provider_ref TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_events_grant ON contact_events(grant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  application_id UUID UNIQUE REFERENCES applications(id) ON DELETE RESTRICT,
  sourcing_invite_id UUID UNIQUE REFERENCES sourcing_invites(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (application_id IS NOT NULL AND sourcing_invite_id IS NULL) OR
    (application_id IS NULL AND sourcing_invite_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  last_read_at TIMESTAMPTZ,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_message_id TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_id UUID REFERENCES files(id) ON DELETE RESTRICT,
  moderation_state TEXT NOT NULL DEFAULT 'VISIBLE' CHECK (moderation_state IN ('VISIBLE', 'FLAGGED', 'REDACTED')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (conversation_id, sender_user_id, client_message_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_convo ON messages(conversation_id, sent_at ASC);

CREATE TABLE IF NOT EXISTS job_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES role_titles(id) ON DELETE RESTRICT,
  city_id UUID REFERENCES cities(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  name_hi TEXT NOT NULL DEFAULT '',
  template_json JSONB NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- BILLING, ENTITLEMENTS, CREDITS & PROMOTIONS
-- ============================================================

CREATE TABLE IF NOT EXISTS plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  label_hi TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  interval TEXT NOT NULL CHECK (interval IN ('MONTHLY', 'QUARTERLY', 'ANNUAL', 'ONE_TIME')),
  entitlements_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, version)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  plan_version_id UUID NOT NULL REFERENCES plan_versions(id) ON DELETE RESTRICT,
  state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  provider_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_org ON subscriptions(org_id, state);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('PLAN_SUBSCRIPTION', 'CREDIT_TOPUP', 'JOB_PROMOTION')),
  plan_version_id UUID REFERENCES plan_versions(id) ON DELETE RESTRICT,
  target_job_id UUID REFERENCES jobs(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'PAID', 'FAILED', 'REFUNDED', 'CANCELLED')),
  provider_order_id TEXT UNIQUE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_orders_org ON orders(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  provider_payment_id TEXT NOT NULL UNIQUE,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  state TEXT NOT NULL CHECK (state IN ('AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED')),
  captured_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  provider_ref TEXT NOT NULL UNIQUE,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  state TEXT NOT NULL DEFAULT 'PROCESSED' CHECK (state IN ('PENDING', 'PROCESSED', 'FAILED')),
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL UNIQUE,
  breakdown_json JSONB NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  file_id UUID REFERENCES files(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  credit_type TEXT NOT NULL CHECK (credit_type IN ('JOB_POST', 'SOURCING_INVITE', 'PROMOTION_DAY')),
  delta INTEGER NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_org ON credit_ledger(org_id, credit_type);

CREATE TABLE IF NOT EXISTS promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('SCHEDULED', 'ACTIVE', 'ENDED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_promotions_job ON promotions(job_id, status, ends_at);

CREATE TABLE IF NOT EXISTS webhook_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processing_state TEXT NOT NULL DEFAULT 'PROCESSED' CHECK (processing_state IN ('RECEIVED', 'PROCESSED', 'FAILED')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (source, external_event_id)
);
