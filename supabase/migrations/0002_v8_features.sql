-- TIL POS v8 features: customer accounts, table tabs/split bills, digital receipts.
-- All new tables and columns live in this migration; 0001_init.sql is unchanged.

-- ------------------------------------------------------------------
-- 1. Customer accounts: store credit / account balance, credit sales
--    and a customer ledger.
--    balance > 0 = store credit available to the customer.
--    balance < 0 = amount owed by the customer (credit sale / pay later).
-- ------------------------------------------------------------------
ALTER TABLE customers ADD COLUMN IF NOT EXISTS balance DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_limit DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS customer_ledger (
  id            BIGSERIAL PRIMARY KEY,
  premises_id   BIGINT NOT NULL REFERENCES premises(id),
  customer_id   BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  at            TEXT NOT NULL,
  kind          TEXT NOT NULL,
  amount        DOUBLE PRECISION NOT NULL DEFAULT 0,
  balance_after DOUBLE PRECISION NOT NULL DEFAULT 0,
  points_delta  INTEGER NOT NULL DEFAULT 0,
  points_after  INTEGER NOT NULL DEFAULT 0,
  reference     TEXT,
  order_id      BIGINT,
  user_id       BIGINT,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_cust_ledger_cust ON customer_ledger(customer_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_cust_ledger_prem ON customer_ledger(premises_id, at DESC);

-- ------------------------------------------------------------------
-- 2. Table tabs and split bills (restaurant service)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS table_tabs (
  id              BIGSERIAL PRIMARY KEY,
  tab_no          TEXT UNIQUE NOT NULL,
  premises_id     BIGINT NOT NULL REFERENCES premises(id),
  table_no        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open',
  guests          INTEGER NOT NULL DEFAULT 1,
  note            TEXT,
  opened_by       BIGINT,
  opened_at       TEXT NOT NULL,
  closed_by       BIGINT,
  closed_at       TEXT,
  subtotal        DOUBLE PRECISION NOT NULL DEFAULT 0,
  service_charge  DOUBLE PRECISION NOT NULL DEFAULT 0,
  tax_amount      DOUBLE PRECISION NOT NULL DEFAULT 0,
  tip             DOUBLE PRECISION NOT NULL DEFAULT 0,
  total           DOUBLE PRECISION NOT NULL DEFAULT 0,
  paid            DOUBLE PRECISION NOT NULL DEFAULT 0,
  closed_order_id BIGINT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_table_tabs_prem ON table_tabs(premises_id, status, id DESC);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS tab_id BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_orders_tab ON orders(tab_id);

ALTER TABLE order_payments ADD COLUMN IF NOT EXISTS tab_id BIGINT;

-- ------------------------------------------------------------------
-- 3. Digital receipts: share log for public receipt links
--    (the public token itself is the existing orders.invoice_token)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS receipt_shares (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  order_id    BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL DEFAULT 'link',
  recipient   TEXT,
  token       TEXT NOT NULL,
  created_by  BIGINT,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipt_shares_order ON receipt_shares(order_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_receipt_shares_prem ON receipt_shares(premises_id, at DESC);
