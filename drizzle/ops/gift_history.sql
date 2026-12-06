-- Keep gift events independent of operational rows and their cascading deletes.
-- Apply as the database owner. The schema is not part of the app or Data API.
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(945226007);
CREATE SCHEMA IF NOT EXISTS registry_audit;
REVOKE ALL ON SCHEMA registry_audit FROM PUBLIC;

CREATE TABLE IF NOT EXISTS registry_audit.gift_history (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_updated_at timestamp,
  event_kind text NOT NULL CHECK (event_kind IN
    ('existing_snapshot','claim_created','status_changed','claim_cancelled','item_removed','list_removed')),
  claim_id text NOT NULL,
  item_id text NOT NULL,
  item_title text NOT NULL,
  list_id text NOT NULL,
  list_title text NOT NULL,
  group_id text,
  recipient_id text NOT NULL,
  buyer_id text,
  previous_status text CHECK (previous_status IN ('reserved','purchased')),
  new_status text CHECK (new_status IN ('reserved','purchased'))
);
REVOKE ALL ON registry_audit.gift_history FROM PUBLIC;
CREATE INDEX IF NOT EXISTS gift_history_claim_idx ON registry_audit.gift_history (claim_id, event_id DESC);
CREATE INDEX IF NOT EXISTS gift_history_buyer_idx ON registry_audit.gift_history (buyer_id, event_id DESC);
CREATE INDEX IF NOT EXISTS gift_history_item_idx ON registry_audit.gift_history (item_id, event_id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS gift_history_snapshot_once ON registry_audit.gift_history (claim_id)
  WHERE event_kind = 'existing_snapshot';

CREATE OR REPLACE FUNCTION registry_audit.deny_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Gift history is append-only' USING ERRCODE = '55000';
END
$$;
DROP TRIGGER IF EXISTS gift_history_append_only ON registry_audit.gift_history;
CREATE TRIGGER gift_history_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON registry_audit.gift_history
  FOR EACH STATEMENT EXECUTE FUNCTION registry_audit.deny_history_mutation();

-- SECURITY DEFINER allows the operational trigger to append without granting
-- application roles direct access to the audit table.
CREATE OR REPLACE FUNCTION registry_audit.record_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c public.claims%ROWTYPE;
  snapshot registry_audit.gift_history%ROWTYPE;
  prior registry_audit.gift_history%ROWTYPE;
  kind text;
  old_state text;
  new_state text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.state IS NOT DISTINCT FROM NEW.state THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    c := OLD;
    old_state := OLD.state;
  ELSE
    c := NEW;
    new_state := NEW.state;
    IF TG_OP = 'UPDATE' THEN old_state := OLD.state; END IF;
  END IF;

  SELECT i.title, l.id, l.title, l.organization_id,
    l.owner_user_id
  INTO snapshot.item_title, snapshot.list_id, snapshot.list_title, snapshot.group_id,
    snapshot.recipient_id
  FROM public.items i JOIN public.lists l ON l.id = i.list_id
  WHERE i.id = c.item_id;

  SELECT * INTO prior FROM registry_audit.gift_history
    WHERE claim_id = c.id ORDER BY event_id DESC LIMIT 1;

  IF TG_OP = 'DELETE' THEN
    IF snapshot.list_id IS NOT NULL THEN
      kind := 'claim_cancelled';
    ELSIF EXISTS (SELECT 1 FROM public.lists WHERE id = prior.list_id) THEN
      kind := 'item_removed';
    ELSE
      kind := 'list_removed';
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    kind := 'claim_created';
  ELSE
    kind := 'status_changed';
  END IF;

  INSERT INTO registry_audit.gift_history (
    source_updated_at, event_kind, claim_id, item_id, item_title, list_id,
    list_title, group_id, recipient_id, buyer_id,
    previous_status, new_status
  ) VALUES (
    c.updated_at, kind, c.id, c.item_id, COALESCE(snapshot.item_title, prior.item_title),
    COALESCE(snapshot.list_id, prior.list_id), COALESCE(snapshot.list_title, prior.list_title),
    CASE WHEN snapshot.list_id IS NULL THEN prior.group_id ELSE snapshot.group_id END,
    COALESCE(snapshot.recipient_id, prior.recipient_id),
    COALESCE(c.buyer_user_id, prior.buyer_id),
    old_state, new_state
  );
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION registry_audit.record_claim() FROM PUBLIC;

-- Hold claim writes while installing the trigger and capturing the baseline.
-- DDL/backfill are transactional: an event is never committed without its change.
DROP TRIGGER IF EXISTS registry_gift_history ON public.claims;
CREATE TRIGGER registry_gift_history
  AFTER INSERT OR UPDATE OF state OR DELETE ON public.claims
  FOR EACH ROW EXECUTE FUNCTION registry_audit.record_claim();

INSERT INTO registry_audit.gift_history (
  source_updated_at, event_kind, claim_id, item_id, item_title, list_id,
  list_title, group_id, recipient_id, buyer_id,
  new_status
)
SELECT c.updated_at, 'existing_snapshot', c.id, i.id, i.title, l.id,
  l.title, l.organization_id, l.owner_user_id, c.buyer_user_id, c.state
FROM public.claims c
JOIN public.items i ON i.id = c.item_id
JOIN public.lists l ON l.id = i.list_id
WHERE NOT EXISTS (SELECT 1 FROM registry_audit.gift_history h WHERE h.claim_id = c.id)
ON CONFLICT DO NOTHING;
COMMIT;
