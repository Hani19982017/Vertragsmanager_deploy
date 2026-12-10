-- ============================================================
-- v2.0 — 002: schema additions
-- Additive only: new columns are nullable or carry defaults, new tables
-- are created if missing. Nothing is renamed or dropped, so the previous
-- release keeps working against this schema (safe rollback).
-- ============================================================

-- ---------- helper: the restricted-agent scope (see 003) ----------
CREATE OR REPLACE FUNCTION scope_user() RETURNS uuid AS $$
  SELECT nullif(current_setting('app.scope_user', true), '')::uuid
$$ LANGUAGE sql STABLE;

-- ---------- tenants ----------
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS require_2fa            boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS session_hours          integer NOT NULL DEFAULT 168;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS inbox_retention_months integer NOT NULL DEFAULT 24;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS log_retention_months   integer NOT NULL DEFAULT 24;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS digest_hour            integer NOT NULL DEFAULT 7;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS escalation_days        integer[] NOT NULL DEFAULT ARRAY[90,45,14];
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS letterhead             text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS website                text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo_document_id       uuid;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ip_allowlist           text[] NOT NULL DEFAULT '{}';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS amounts_enabled        boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS avv_accepted_at        timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS avv_accepted_by        uuid;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS onboarding_done        boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS flag_threshold         integer NOT NULL DEFAULT 50;

-- ---------- users ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone           text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signature       text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS density         text NOT NULL DEFAULT 'comfortable';
ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_at  timestamptz;

-- ---------- customers ----------
ALTER TABLE customers ADD COLUMN IF NOT EXISTS salutation      text;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date      date;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS iban_last4      text;   -- never the full IBAN
ALTER TABLE customers ADD COLUMN IF NOT EXISTS dormant_since   date;   -- computed nightly
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_contact_at timestamptz;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_into     uuid REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS deactivated_at  timestamptz;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS deactivated_by  uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_iban4_ck') THEN
    ALTER TABLE customers ADD CONSTRAINT customers_iban4_ck
      CHECK (iban_last4 IS NULL OR iban_last4 ~ '^[0-9A-Z]{4}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS customers_contact_idx ON customers (tenant_id, last_contact_at);
CREATE INDEX IF NOT EXISTS customers_active_idx  ON customers (tenant_id, is_active);

-- ---------- contracts ----------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'contracts' AND column_name = 'sector') THEN
    ALTER TABLE contracts ADD COLUMN sector sector_t GENERATED ALWAYS AS (
      CASE service_type
        WHEN 'electricity' THEN 'energy'::sector_t
        WHEN 'gas'         THEN 'energy'::sector_t
        WHEN 'internet'    THEN 'telecom'::sector_t
        WHEN 'mobile'      THEN 'telecom'::sector_t
        WHEN 'other'       THEN NULL
        ELSE 'insurance'::sector_t
      END) STORED;
  END IF;
END $$;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS tariff_code    text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS meter_number   text;   -- Zählernummer
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS policy_number  text;   -- Versicherungsscheinnummer
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS external_id    text;   -- id at the provider, for API sync
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS source         source_t NOT NULL DEFAULT 'manual';
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS archived_at    timestamptz;  -- hidden, never deleted
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS archived_by    uuid;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS archive_reason text;
CREATE INDEX IF NOT EXISTS contracts_sector_idx   ON contracts (tenant_id, sector, cancel_deadline);
CREATE INDEX IF NOT EXISTS contracts_archived_idx ON contracts (tenant_id, archived_at);

-- ---------- documents ----------
ALTER TABLE documents ADD COLUMN IF NOT EXISTS version_of       uuid REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS version          integer NOT NULL DEFAULT 1;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS archived_at      timestamptz;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_type         text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS inbox_message_id uuid;
CREATE INDEX IF NOT EXISTS documents_customer_idx ON documents (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS documents_version_idx  ON documents (tenant_id, version_of);

-- ---------- providers ----------
ALTER TABLE providers ADD COLUMN IF NOT EXISTS sector        sector_t;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS bipro_id      text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS api_adapter   text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS logo_url      text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS contact_email text;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS domains       text[] NOT NULL DEFAULT '{}';

-- ---------- inbox ----------
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS folder           text NOT NULL DEFAULT 'inbox';
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS message_id       text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS in_reply_to      text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS thread_key       text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS to_email         text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS cc               text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS snippet          text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS is_read          boolean NOT NULL DEFAULT false;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS is_starred       boolean NOT NULL DEFAULT false;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS assigned_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS internal_note    text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS classification   text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS contract_id      uuid REFERENCES contracts(id) ON DELETE SET NULL;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS provider_name    text;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS attachments      jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS sent_by          uuid;
CREATE INDEX IF NOT EXISTS inbox_thread_idx ON inbox_messages (tenant_id, thread_key);
CREATE INDEX IF NOT EXISTS inbox_folder_idx ON inbox_messages (tenant_id, folder, received_at DESC);

ALTER TABLE mail_accounts ALTER COLUMN secret_enc DROP NOT NULL;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS provider          text NOT NULL DEFAULT 'imap';
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS oauth_refresh_enc bytea;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS oauth_access_enc  bytea;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS oauth_expires_at  timestamptz;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS last_error        text;
ALTER TABLE mail_accounts ADD COLUMN IF NOT EXISTS user_id           uuid;

ALTER TABLE sender_addresses ADD COLUMN IF NOT EXISTS signature text;
ALTER TABLE sender_addresses ADD COLUMN IF NOT EXISTS user_id   uuid REFERENCES users(id) ON DELETE SET NULL;

-- ---------- campaigns ----------
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS paused_reason  text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS opt_out_count  integer NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS excluded_count integer NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS subject        text;

-- ============================================================
-- NEW TABLES (section 6 of the specification)
-- ============================================================

CREATE TABLE IF NOT EXISTS roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE,   -- NULL = system role
  name        text NOT NULL,
  is_system   boolean NOT NULL DEFAULT false,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS roles_name_idx
  ON roles (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

CREATE TABLE IF NOT EXISTS user_permissions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission text NOT NULL,
  granted    boolean NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission)
);

CREATE TABLE IF NOT EXISTS tags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  colour     text NOT NULL DEFAULT 'blue',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS customer_tags (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  tag_id      uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, tag_id)
);
CREATE INDEX IF NOT EXISTS customer_tags_tag_idx ON customer_tags (tenant_id, tag_id);

CREATE TABLE IF NOT EXISTS tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE CASCADE,
  contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  title       text NOT NULL,
  note        text,
  due_date    date,
  done_at     timestamptz,
  done_by     uuid,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_open_idx ON tasks (tenant_id, done_at, due_date);

CREATE TABLE IF NOT EXISTS notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (tenant_id, user_id, read_at, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_idx
  ON notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  language   text NOT NULL DEFAULT 'de',
  name       text NOT NULL,
  channel    text NOT NULL DEFAULT 'letter',
  subject    text,
  body       text NOT NULL,
  variables  text[] NOT NULL DEFAULT '{}',
  is_active  boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS templates_kind_idx ON templates (tenant_id, kind, language);

CREATE TABLE IF NOT EXISTS integrations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind            text NOT NULL,
  name            text,
  status          text NOT NULL DEFAULT 'disconnected',
  sandbox         boolean NOT NULL DEFAULT true,
  credentials_enc bytea,
  config          jsonb NOT NULL DEFAULT '{}'::jsonb,
  webhook_secret  text,
  last_sync_at    timestamptz,
  last_error      text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration_id uuid NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  trigger        text NOT NULL DEFAULT 'manual',
  status         text NOT NULL DEFAULT 'queued',   -- queued | running | ok | retry | failed
  attempt        integer NOT NULL DEFAULT 0,
  items_in       integer NOT NULL DEFAULT 0,
  items_created  integer NOT NULL DEFAULT 0,
  error_text     text,
  started_at     timestamptz,
  finished_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_runs_idx ON sync_runs (tenant_id, integration_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration_id uuid REFERENCES integrations(id) ON DELETE SET NULL,
  source         text NOT NULL,
  headers        jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload        jsonb,
  raw_body       text,
  signature_ok   boolean NOT NULL DEFAULT false,
  processed_at   timestamptz,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_events_idx ON webhook_events (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS commission_statements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_id  uuid REFERENCES providers(id) ON DELETE SET NULL,
  period       text,
  file_id      uuid REFERENCES documents(id) ON DELETE SET NULL,
  total_count  integer,
  total_amount numeric(12,2),           -- optional, off by default
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Team activity / customer timeline. No foreign keys: survives everything.
CREATE TABLE IF NOT EXISTS events (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  user_id     uuid,
  customer_id uuid,
  contract_id uuid,
  kind        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_tenant_idx   ON events (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS events_customer_idx ON events (tenant_id, customer_id, created_at DESC);

-- Everything that arrives automatically is a suggestion until a human confirms
CREATE TABLE IF NOT EXISTS suggestions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source           text NOT NULL,              -- email | api | upload
  kind             text NOT NULL,              -- confirmation | rejection | price_increase | cancellation | contract | document
  title            text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  customer_id      uuid REFERENCES customers(id) ON DELETE SET NULL,
  contract_id      uuid REFERENCES contracts(id) ON DELETE SET NULL,
  document_id      uuid REFERENCES documents(id) ON DELETE SET NULL,
  inbox_message_id uuid REFERENCES inbox_messages(id) ON DELETE SET NULL,
  integration_id   uuid,
  status           text NOT NULL DEFAULT 'open',   -- open | confirmed | ignored
  decided_by       uuid,
  decided_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS suggestions_idx ON suggestions (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS consent_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  consent     boolean NOT NULL,
  source      text,
  user_id     uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_log_idx ON consent_log (tenant_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS kpi_snapshots (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day       date NOT NULL,
  metrics   jsonb NOT NULL,
  PRIMARY KEY (tenant_id, day)
);

CREATE TABLE IF NOT EXISTS saved_filters (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  scope      text NOT NULL DEFAULT 'customers',
  filter     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Global, tenant-less bookkeeping for scheduled jobs and the work queue.
-- Holds only ids and timestamps, never personal data.
CREATE TABLE IF NOT EXISTS job_runs (
  id          bigserial PRIMARY KEY,
  job         text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok          boolean,
  info        jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS job_runs_idx ON job_runs (job, started_at DESC);

CREATE TABLE IF NOT EXISTS job_queue (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  kind        text NOT NULL,
  ref_id      uuid,
  run_at      timestamptz NOT NULL DEFAULT now(),
  attempts    integer NOT NULL DEFAULT 0,
  locked_at   timestamptz,
  done_at     timestamptz,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_queue_due_idx ON job_queue (run_at) WHERE done_at IS NULL;

-- ============================================================
-- ROW LEVEL SECURITY for every new tenant table
-- ============================================================
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'user_permissions','tags','customer_tags','tasks','notifications','templates',
    'integrations','sync_runs','webhook_events','commission_statements','events',
    'suggestions','consent_log','kpi_snapshots','saved_filters'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = tbl || '_tenant_isolation') THEN
      EXECUTE format($f$
        CREATE POLICY %1$I_tenant_isolation ON %1$I
        USING (tenant_id = current_tenant())
        WITH CHECK (tenant_id = current_tenant())
      $f$, tbl);
    END IF;
  END LOOP;
END $$;

-- roles: system roles (tenant_id NULL) are readable by every tenant
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS roles_tenant_isolation ON roles;
CREATE POLICY roles_tenant_isolation ON roles
  USING (tenant_id = current_tenant() OR tenant_id IS NULL)
  WITH CHECK (tenant_id = current_tenant() OR tenant_id IS NULL);

-- ============================================================
-- VIEWS — archived contracts and "other" never count for cross-selling
-- ============================================================
DROP VIEW IF EXISTS v_cross_sell;
CREATE VIEW v_cross_sell AS
SELECT cu.tenant_id, cu.id AS customer_id, s.service
FROM customers cu
CROSS JOIN unnest(enum_range(NULL::service_t)) AS s(service)
WHERE s.service <> 'other'
  AND NOT EXISTS (
    SELECT 1 FROM contracts c
     WHERE c.customer_id = cu.id
       AND c.service_type = s.service
       AND c.archived_at IS NULL
       AND c.status NOT IN ('lost','cancelled_early')
  );
