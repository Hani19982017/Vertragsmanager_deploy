-- ============================================================
-- v2.0 — 001: enum values and new enum types
-- Runs in its own transaction so that the new values are committed
-- before any later migration uses them.
-- ============================================================

ALTER TYPE user_role_t ADD VALUE IF NOT EXISTS 'manager';
ALTER TYPE user_role_t ADD VALUE IF NOT EXISTS 'backoffice';
ALTER TYPE user_role_t ADD VALUE IF NOT EXISTS 'viewer';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'sector_t') THEN
    CREATE TYPE sector_t AS ENUM ('energy','telecom','insurance');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'source_t') THEN
    CREATE TYPE source_t AS ENUM ('manual','upload','email','api');
  END IF;
END $$;
