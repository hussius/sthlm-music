-- Apply explicitly once against the app's direct database, after backing up.
-- Separate source observations and scratch schema; live events/schema are unchanged.
CREATE SCHEMA IF NOT EXISTS sthlm_refresh;
CREATE TABLE IF NOT EXISTS sthlm_refresh.observations (
  crawler text NOT NULL,
  source_key text NOT NULL,
  payload jsonb NOT NULL,
  missing_since timestamptz,
  PRIMARY KEY (crawler, source_key)
);
CREATE TABLE IF NOT EXISTS sthlm_refresh.managed (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  missing_since timestamptz,
  managed boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS sthlm_refresh.status (
  singleton boolean PRIMARY KEY CHECK (singleton),
  last_published timestamptz NOT NULL,
  event_count integer NOT NULL,
  partial boolean NOT NULL
);
-- Runtime creates isolated per-run scratch schemas, using this budget trigger.
CREATE OR REPLACE FUNCTION sthlm_refresh.check_budget() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE updated integer;
BEGIN
  EXECUTE format('UPDATE %I.budget SET used=used+1 WHERE singleton AND used<hard_limit', TG_TABLE_SCHEMA);
  GET DIAGNOSTICS updated = ROW_COUNT;
  IF updated = 0 THEN RAISE EXCEPTION 'refresh staging row cap exceeded'; END IF;
  RETURN NEW;
END; $$;
