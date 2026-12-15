-- Phase 3 Schema: Enterprise Scale
-- Enterprise SSO Config, Outbound Integration Webhooks & DLQ, ATS Connectors, Per-Tenant Rate Limits

CREATE TABLE IF NOT EXISTS org_sso_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (provider IN ('OIDC', 'SAML', 'DEMO_SSO')),
  issuer_url TEXT NOT NULL,
  client_id TEXT NOT NULL,
  email_domain TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS org_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  target_url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  event_types TEXT[] NOT NULL DEFAULT ARRAY['application.created', 'application.transitioned', 'interview.booked']::TEXT[],
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_org_webhooks_org ON org_webhooks(org_id, enabled);

CREATE TABLE IF NOT EXISTS org_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID NOT NULL REFERENCES org_webhooks(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  signature TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED', 'DLQ')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_http_status INTEGER,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_org_webhook_deliveries_org ON org_webhook_deliveries(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS org_ats_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  format TEXT NOT NULL DEFAULT 'JSON' CHECK (format IN ('JSON', 'CSV')),
  connector_type TEXT NOT NULL DEFAULT 'GENERIC_ATS_DEMO' CHECK (connector_type IN ('GENERIC_ATS_DEMO', 'DARWINBOX_DEMO', 'ZOHO_RECRUIT_DEMO')),
  record_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('QUEUED', 'COMPLETED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
