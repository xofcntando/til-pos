-- v12: mobile-money gateway (Paynow: EcoCash / OneMoney / InnBucks / O'mari) and ZIMRA FDMS fiscalisation.

CREATE TABLE IF NOT EXISTS mobile_payments (
  id                BIGSERIAL PRIMARY KEY,
  reference         TEXT UNIQUE NOT NULL,
  premises_id       BIGINT NOT NULL REFERENCES premises(id),
  user_id           BIGINT,
  method            TEXT NOT NULL,
  phone             TEXT,
  amount            DOUBLE PRECISION NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'USD',
  status            TEXT NOT NULL DEFAULT 'created',
  paynow_reference  TEXT,
  poll_url          TEXT,
  auth_code         TEXT,
  auth_expires      TEXT,
  otp_reference     TEXT,
  remote_otp_url    TEXT,
  order_id          BIGINT,
  error             TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_mobpay_premises ON mobile_payments(premises_id, created_at);

CREATE TABLE IF NOT EXISTS fiscal_devices (
  premises_id       BIGINT PRIMARY KEY REFERENCES premises(id),
  device_id         BIGINT,
  serial_no         TEXT,
  model_name        TEXT NOT NULL DEFAULT 'NtandoTill',
  model_version     TEXT NOT NULL DEFAULT '1.0',
  env               TEXT NOT NULL DEFAULT 'sim',      -- sim | test | prod
  taxpayer_name     TEXT,
  taxpayer_tin      TEXT,
  vat_no            TEXT,
  tax_id            INTEGER,                          -- FDMS taxID matching the premises VAT rate
  certificate       TEXT,
  private_key       TEXT,
  config_json       TEXT,
  day_no            INTEGER NOT NULL DEFAULT 0,
  day_status        TEXT NOT NULL DEFAULT 'closed',   -- closed | open
  day_opened        TEXT,
  receipt_counter   INTEGER NOT NULL DEFAULT 0,
  global_no         INTEGER NOT NULL DEFAULT 0,
  last_hash         TEXT,
  registered_at     TEXT,
  updated_at        TEXT
);

CREATE TABLE IF NOT EXISTS fiscal_queue (
  id                BIGSERIAL PRIMARY KEY,
  order_id          BIGINT NOT NULL,
  premises_id       BIGINT NOT NULL REFERENCES premises(id),
  kind              TEXT NOT NULL DEFAULT 'invoice',  -- invoice | credit
  status            TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | failed
  attempts          INTEGER NOT NULL DEFAULT 0,
  receipt_json      TEXT,
  receipt_id        TEXT,
  server_signature  TEXT,
  verification_code TEXT,
  last_error        TEXT,
  created_at        TEXT NOT NULL,
  sent_at           TEXT
);
CREATE INDEX IF NOT EXISTS idx_fiscalq_status ON fiscal_queue(status, premises_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fiscalq_order_kind ON fiscal_queue(order_id, kind);
