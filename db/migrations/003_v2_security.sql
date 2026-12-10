-- ============================================================
-- v2.0 — 003: data scope, audit triggers, authentication helpers
-- ============================================================

-- ------------------------------------------------------------
-- 1. Restricted agents (spec 3.3) — enforced inside PostgreSQL.
--    The application sets app.scope_user for an agent when the tenant
--    has restrict_agents switched on. These RESTRICTIVE policies are
--    ANDed with the tenant isolation policies, so a missing filter in
--    application code is harmless. When app.scope_user is empty
--    (owners, managers, back office, viewers, background jobs) they
--    are no-ops.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS customers_agent_scope ON customers;
CREATE POLICY customers_agent_scope ON customers AS RESTRICTIVE
  USING (scope_user() IS NULL OR assigned_user_id = scope_user())
  WITH CHECK (scope_user() IS NULL OR assigned_user_id = scope_user());

DROP POLICY IF EXISTS contracts_agent_scope ON contracts;
CREATE POLICY contracts_agent_scope ON contracts AS RESTRICTIVE
  USING (scope_user() IS NULL
         OR assigned_user_id = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = contracts.customer_id
                       AND cu.assigned_user_id = scope_user()))
  WITH CHECK (scope_user() IS NULL
         OR assigned_user_id = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = contracts.customer_id
                       AND cu.assigned_user_id = scope_user()));

DROP POLICY IF EXISTS documents_agent_scope ON documents;
CREATE POLICY documents_agent_scope ON documents AS RESTRICTIVE
  USING (scope_user() IS NULL
         OR uploaded_by = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = documents.customer_id
                       AND cu.assigned_user_id = scope_user()))
  WITH CHECK (scope_user() IS NULL
         OR uploaded_by = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = documents.customer_id
                       AND cu.assigned_user_id = scope_user()));

DROP POLICY IF EXISTS activities_agent_scope ON activities;
CREATE POLICY activities_agent_scope ON activities AS RESTRICTIVE
  USING (scope_user() IS NULL
         OR user_id = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = activities.customer_id
                       AND cu.assigned_user_id = scope_user()))
  WITH CHECK (scope_user() IS NULL OR user_id = scope_user());

DROP POLICY IF EXISTS inbox_agent_scope ON inbox_messages;
CREATE POLICY inbox_agent_scope ON inbox_messages AS RESTRICTIVE
  USING (scope_user() IS NULL OR assigned_user_id = scope_user() OR sent_by = scope_user())
  WITH CHECK (scope_user() IS NULL OR assigned_user_id = scope_user() OR sent_by = scope_user());

DROP POLICY IF EXISTS tasks_agent_scope ON tasks;
CREATE POLICY tasks_agent_scope ON tasks AS RESTRICTIVE
  USING (scope_user() IS NULL OR user_id = scope_user() OR created_by = scope_user())
  WITH CHECK (scope_user() IS NULL OR user_id = scope_user() OR created_by = scope_user());

DROP POLICY IF EXISTS events_agent_scope ON events;
CREATE POLICY events_agent_scope ON events AS RESTRICTIVE
  USING (scope_user() IS NULL
         OR user_id = scope_user()
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = events.customer_id
                       AND cu.assigned_user_id = scope_user()))
  WITH CHECK (true);

DROP POLICY IF EXISTS suggestions_agent_scope ON suggestions;
CREATE POLICY suggestions_agent_scope ON suggestions AS RESTRICTIVE
  USING (scope_user() IS NULL
         OR EXISTS (SELECT 1 FROM customers cu
                     WHERE cu.id = suggestions.customer_id
                       AND cu.assigned_user_id = scope_user()))
  WITH CHECK (true);

-- ------------------------------------------------------------
-- 2. Audit — every state change is logged server-side.
--    When no tenant is set (pre-auth helpers) nothing is logged, because
--    audit_log itself is protected by row level security.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_write(p_tenant uuid, p_table text, p_record uuid,
                                       p_field text, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF current_tenant() IS NULL OR current_tenant() <> p_tenant THEN RETURN; END IF;
  INSERT INTO audit_log (tenant_id, user_id, table_name, record_id, field_name, old_value, new_value)
  VALUES (p_tenant, nullif(current_setting('app.user_id', true), '')::uuid,
          p_table, p_record, p_field, p_old, p_new);
END $$;

-- Contracts: dates, notice period, every status, hiding and restoring
CREATE OR REPLACE FUNCTION audit_contract_changes() RETURNS trigger AS $$
BEGIN
  IF current_tenant() IS NULL THEN RETURN NEW; END IF;
  IF NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'end_date',OLD.end_date::text,NEW.end_date::text);
  END IF;
  IF NEW.start_date IS DISTINCT FROM OLD.start_date THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'start_date',OLD.start_date::text,NEW.start_date::text);
  END IF;
  IF NEW.signed_date IS DISTINCT FROM OLD.signed_date THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'signed_date',OLD.signed_date::text,NEW.signed_date::text);
  END IF;
  IF NEW.notice_period_days IS DISTINCT FROM OLD.notice_period_days THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'notice_period_days',
                        OLD.notice_period_days::text,NEW.notice_period_days::text);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'status',OLD.status::text,NEW.status::text);
  END IF;
  IF NEW.submission_status IS DISTINCT FROM OLD.submission_status THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'submission_status',
                        OLD.submission_status::text,NEW.submission_status::text);
  END IF;
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'archived',
                        (OLD.archived_at IS NOT NULL)::text,(NEW.archived_at IS NOT NULL)::text);
  END IF;
  IF NEW.assigned_user_id IS DISTINCT FROM OLD.assigned_user_id THEN
    PERFORM audit_write(OLD.tenant_id,'contracts',OLD.id,'assigned_user_id',
                        OLD.assigned_user_id::text,NEW.assigned_user_id::text);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- Customers: activation and assignment
CREATE OR REPLACE FUNCTION audit_customer_changes() RETURNS trigger AS $$
BEGIN
  IF current_tenant() IS NULL THEN RETURN NEW; END IF;
  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    PERFORM audit_write(OLD.tenant_id,'customers',OLD.id,'is_active',OLD.is_active::text,NEW.is_active::text);
  END IF;
  IF NEW.assigned_user_id IS DISTINCT FROM OLD.assigned_user_id THEN
    PERFORM audit_write(OLD.tenant_id,'customers',OLD.id,'assigned_user_id',
                        OLD.assigned_user_id::text,NEW.assigned_user_id::text);
  END IF;
  IF NEW.marketing_consent IS DISTINCT FROM OLD.marketing_consent THEN
    PERFORM audit_write(OLD.tenant_id,'customers',OLD.id,'marketing_consent',
                        OLD.marketing_consent::text,NEW.marketing_consent::text);
  END IF;
  IF NEW.merged_into IS DISTINCT FROM OLD.merged_into THEN
    PERFORM audit_write(OLD.tenant_id,'customers',OLD.id,'merged_into',
                        OLD.merged_into::text,NEW.merged_into::text);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS customers_audit ON customers;
CREATE TRIGGER customers_audit AFTER UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION audit_customer_changes();

-- Users: role and status (permission changes, deactivation)
CREATE OR REPLACE FUNCTION audit_user_changes() RETURNS trigger AS $$
BEGIN
  IF current_tenant() IS NULL THEN RETURN NEW; END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM audit_write(OLD.tenant_id,'users',OLD.id,'role',OLD.role::text,NEW.role::text);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM audit_write(OLD.tenant_id,'users',OLD.id,'status',OLD.status::text,NEW.status::text);
  END IF;
  IF NEW.totp_enabled IS DISTINCT FROM OLD.totp_enabled THEN
    PERFORM audit_write(OLD.tenant_id,'users',OLD.id,'totp_enabled',OLD.totp_enabled::text,NEW.totp_enabled::text);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS users_audit ON users;
CREATE TRIGGER users_audit AFTER UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION audit_user_changes();

-- Per-user permission overrides
CREATE OR REPLACE FUNCTION audit_permission_changes() RETURNS trigger AS $$
BEGIN
  IF current_tenant() IS NULL THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM audit_write(OLD.tenant_id,'user_permissions',OLD.user_id,'permission:'||OLD.permission,
                        OLD.granted::text,'default');
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM audit_write(NEW.tenant_id,'user_permissions',NEW.user_id,'permission:'||NEW.permission,
                        'default',NEW.granted::text);
  ELSIF NEW.granted IS DISTINCT FROM OLD.granted THEN
    PERFORM audit_write(NEW.tenant_id,'user_permissions',NEW.user_id,'permission:'||NEW.permission,
                        OLD.granted::text,NEW.granted::text);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS user_permissions_audit ON user_permissions;
CREATE TRIGGER user_permissions_audit AFTER INSERT OR UPDATE OR DELETE ON user_permissions
  FOR EACH ROW EXECUTE FUNCTION audit_permission_changes();

-- Last contact is maintained by the database, from the contact log
CREATE OR REPLACE FUNCTION touch_last_contact() RETURNS trigger AS $$
BEGIN
  UPDATE customers
     SET last_contact_at = greatest(coalesce(last_contact_at, NEW.created_at), NEW.created_at),
         dormant_since = NULL
   WHERE id = NEW.customer_id;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS activities_last_contact ON activities;
CREATE TRIGGER activities_last_contact AFTER INSERT ON activities
  FOR EACH ROW EXECUTE FUNCTION touch_last_contact();

DROP TRIGGER IF EXISTS templates_touch ON templates;
CREATE TRIGGER templates_touch BEFORE UPDATE ON templates
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
DROP TRIGGER IF EXISTS integrations_touch ON integrations;
CREATE TRIGGER integrations_touch BEFORE UPDATE ON integrations
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ------------------------------------------------------------
-- 3. Authentication helpers (pre-auth, SECURITY DEFINER, minimum data)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth_load_session_v2(p_user_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, name text, email citext,
               role user_role_t, status user_status_t, locale text,
               session_version integer, totp_enabled boolean, density text,
               company_name text, plan plan_t, tenant_status tenant_status_t,
               max_customers integer, max_seats integer, restrict_agents boolean,
               trial_ends_at timestamptz, default_lead_days integer,
               require_2fa boolean, session_hours integer, onboarding_done boolean,
               ip_allowlist text[], current_period_end timestamptz, amounts_enabled boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.tenant_id, u.name, u.email, u.role, u.status, u.locale,
         u.session_version, u.totp_enabled, u.density,
         t.company_name, t.plan, t.status, t.max_customers, t.max_seats,
         t.restrict_agents, t.trial_ends_at, t.default_lead_days,
         t.require_2fa, t.session_hours, t.onboarding_done, t.ip_allowlist,
         t.current_period_end, t.amounts_enabled
    FROM users u JOIN tenants t ON t.id = u.tenant_id
   WHERE u.id = p_user_id
$$;

-- Login attempts land in the tenant's access log (failed logins are a team signal)
CREATE OR REPLACE FUNCTION auth_log_login(p_tenant uuid, p_user uuid, p_action text, p_ip text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text := current_setting('app.tenant_id', true);
BEGIN
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  INSERT INTO access_log (tenant_id, user_id, action, row_count, ip_address)
  VALUES (p_tenant, p_user, left(p_action, 40), NULL,
          CASE WHEN p_ip ~ '^[0-9a-fA-F:.]+$' THEN p_ip::inet ELSE NULL END);
  PERFORM set_config('app.tenant_id', coalesce(prev, ''), true);
END $$;

-- ------------------------------------------------------------
-- 4. Backfills. RLS is forced even for the table owner, so it is lifted
--    for the duration of this transaction only and restored right after.
-- ------------------------------------------------------------
ALTER TABLE customers  NO FORCE ROW LEVEL SECURITY;
ALTER TABLE activities NO FORCE ROW LEVEL SECURITY;
ALTER TABLE consent_log NO FORCE ROW LEVEL SECURITY;

UPDATE customers cu
   SET last_contact_at = x.last_at
  FROM (SELECT customer_id, max(created_at) AS last_at FROM activities GROUP BY customer_id) x
 WHERE x.customer_id = cu.id AND cu.last_contact_at IS NULL;

INSERT INTO consent_log (tenant_id, customer_id, consent, source, created_at)
SELECT cu.tenant_id, cu.id, true, coalesce(cu.consent_source, 'bestand'), coalesce(cu.consent_at, cu.created_at)
  FROM customers cu
 WHERE cu.marketing_consent
   AND NOT EXISTS (SELECT 1 FROM consent_log l WHERE l.customer_id = cu.id);

ALTER TABLE customers  FORCE ROW LEVEL SECURITY;
ALTER TABLE activities FORCE ROW LEVEL SECURITY;
ALTER TABLE consent_log FORCE ROW LEVEL SECURITY;
