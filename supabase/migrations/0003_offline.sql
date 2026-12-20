-- TIL POS offline mode: idempotency keys for replayed operations.
-- Adds client_uuid columns + partial unique indexes so a queued action
-- replayed after a timeout can never double-book. Does not modify 0001/0002.

ALTER TABLE shifts ADD COLUMN IF NOT EXISTS client_uuid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shifts_client_uuid
  ON shifts(premises_id, client_uuid) WHERE client_uuid IS NOT NULL;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_uuid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_uuid
  ON orders(premises_id, client_uuid) WHERE client_uuid IS NOT NULL;

ALTER TABLE table_tabs ADD COLUMN IF NOT EXISTS client_uuid TEXT;
ALTER TABLE table_tabs ADD COLUMN IF NOT EXISTS close_uuid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tabs_client_uuid
  ON table_tabs(premises_id, client_uuid) WHERE client_uuid IS NOT NULL;

ALTER TABLE receipt_shares ADD COLUMN IF NOT EXISTS client_uuid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_shares_client_uuid
  ON receipt_shares(premises_id, client_uuid) WHERE client_uuid IS NOT NULL;

-- Offline shift-close / tab-close audit: last sync marker per premises
-- (purely informational for the back office offline banner).
CREATE TABLE IF NOT EXISTS offline_sync_log (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT REFERENCES premises(id),
  user_id     BIGINT,
  kind        TEXT NOT NULL,
  client_uuid TEXT,
  at          TEXT NOT NULL,
  detail      TEXT
);
CREATE INDEX IF NOT EXISTS idx_offline_sync_prem ON offline_sync_log(premises_id, at DESC);
