-- TIL POS initial Postgres schema (translated from SQLite schema v6).
-- Column names match the former SQLite schema; 0/1 integer flags are kept
-- as INTEGER because the application compares them numerically.

-- ------------------------------------------------------------------
-- Brands (v4) and premises
-- ------------------------------------------------------------------
CREATE TABLE brands (
  id             BIGSERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  business_type  TEXT NOT NULL DEFAULT 'fastfood',
  color          TEXT NOT NULL DEFAULT '#ff7a18',
  tagline        TEXT,
  receipt_style  TEXT NOT NULL DEFAULT 'bold',
  receipt_footer TEXT,
  active         INTEGER NOT NULL DEFAULT 1,
  created_by     BIGINT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT,
  logo           TEXT
);
CREATE UNIQUE INDEX idx_brands_name_nocase ON brands (LOWER(name));

CREATE TABLE brand_items (
  id        BIGSERIAL PRIMARY KEY,
  brand_id  BIGINT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  category  TEXT NOT NULL,
  name      TEXT NOT NULL,
  price     DOUBLE PRECISION NOT NULL,
  cost      DOUBLE PRECISION NOT NULL DEFAULT 0,
  sort      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_brand_items_brand ON brand_items(brand_id);

CREATE TABLE premises (
  id                   BIGSERIAL PRIMARY KEY,
  code                 TEXT UNIQUE NOT NULL,
  name                 TEXT NOT NULL,
  brand                TEXT NOT NULL,
  city                 TEXT,
  address              TEXT,
  phone                TEXT,
  active               INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL,
  business_type        TEXT NOT NULL DEFAULT 'fastfood',
  currency             TEXT NOT NULL DEFAULT 'USD',
  currency_symbol      TEXT NOT NULL DEFAULT '$',
  tax_rate             DOUBLE PRECISION NOT NULL DEFAULT 15,
  tax_inclusive        INTEGER NOT NULL DEFAULT 1,
  service_charge_rate  DOUBLE PRECISION NOT NULL DEFAULT 0,
  receipt_footer       TEXT,
  table_count          INTEGER NOT NULL DEFAULT 0,
  order_types          TEXT NOT NULL DEFAULT 'dine_in,takeaway,delivery',
  loyalty_rate         DOUBLE PRECISION NOT NULL DEFAULT 1,
  manager_note         TEXT,
  brand_id             BIGINT REFERENCES brands(id),
  fiscal_prefix        TEXT,
  fiscal_start_month   INTEGER NOT NULL DEFAULT 1,
  receipt_channel      TEXT NOT NULL DEFAULT 'none',
  risk_threshold       INTEGER NOT NULL DEFAULT 60,
  tax_number           TEXT
);

CREATE TABLE users (
  id              BIGSERIAL PRIMARY KEY,
  username        TEXT UNIQUE NOT NULL,
  full_name       TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'operator',
  premises_id     BIGINT REFERENCES premises(id),
  secret_hash     TEXT NOT NULL,
  salt            TEXT NOT NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  theme           TEXT NOT NULL DEFAULT 'midnight',
  created_at      TEXT NOT NULL,
  commission_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  phone           TEXT
);
CREATE INDEX idx_users_premises ON users(premises_id);

CREATE TABLE sessions (
  token      TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE suppliers (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  name        TEXT NOT NULL,
  contact     TEXT,
  phone       TEXT,
  email       TEXT,
  lead_days   INTEGER NOT NULL DEFAULT 2,
  notes       TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_suppliers_prem ON suppliers(premises_id);

CREATE TABLE menu_items (
  id            BIGSERIAL PRIMARY KEY,
  premises_id   BIGINT NOT NULL REFERENCES premises(id),
  category      TEXT NOT NULL,
  name          TEXT NOT NULL,
  price         DOUBLE PRECISION NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0,
  sku           TEXT,
  cost          DOUBLE PRECISION NOT NULL DEFAULT 0,
  stock_qty     DOUBLE PRECISION NOT NULL DEFAULT 0,
  low_stock_at  DOUBLE PRECISION NOT NULL DEFAULT 5,
  track_stock   INTEGER NOT NULL DEFAULT 0,
  modifiers     TEXT,
  description   TEXT,
  supplier_id   BIGINT REFERENCES suppliers(id),
  pack_size     DOUBLE PRECISION NOT NULL DEFAULT 1,
  is_component  INTEGER NOT NULL DEFAULT 0,
  sold_out_date TEXT
);
CREATE INDEX idx_menu_premises ON menu_items(premises_id);

CREATE TABLE shifts (
  id              BIGSERIAL PRIMARY KEY,
  premises_id     BIGINT NOT NULL REFERENCES premises(id),
  operator_id     BIGINT NOT NULL REFERENCES users(id),
  opened_at       TEXT NOT NULL,
  closed_at       TEXT,
  biz_date        TEXT NOT NULL,
  opening_float   DOUBLE PRECISION NOT NULL DEFAULT 0,
  counted_cash    DOUBLE PRECISION,
  expected_cash   DOUBLE PRECISION,
  variance        DOUBLE PRECISION,
  status          TEXT NOT NULL DEFAULT 'open',
  notes           TEXT,
  counts_json     TEXT,
  mobile_expected DOUBLE PRECISION,
  mobile_counted  DOUBLE PRECISION,
  mobile_variance DOUBLE PRECISION,
  closed_by       BIGINT,
  blind_counted   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_shifts_bizdate ON shifts(biz_date);

CREATE TABLE orders (
  id             BIGSERIAL PRIMARY KEY,
  ref            TEXT UNIQUE NOT NULL,
  invoice_token  TEXT UNIQUE NOT NULL,
  premises_id    BIGINT NOT NULL REFERENCES premises(id),
  shift_id       BIGINT REFERENCES shifts(id),
  operator_id    BIGINT NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL,
  biz_date       TEXT NOT NULL,
  biz_hour       INTEGER NOT NULL DEFAULT 0,
  subtotal       DOUBLE PRECISION NOT NULL,
  discount       DOUBLE PRECISION NOT NULL DEFAULT 0,
  total          DOUBLE PRECISION NOT NULL,
  payment_method TEXT NOT NULL,
  tendered       DOUBLE PRECISION,
  change_due     DOUBLE PRECISION,
  status         TEXT NOT NULL DEFAULT 'paid',
  kitchen_status TEXT NOT NULL DEFAULT 'new',
  note           TEXT,
  order_type     TEXT NOT NULL DEFAULT 'takeaway',
  table_no       TEXT,
  customer_id    BIGINT,
  tax_amount     DOUBLE PRECISION NOT NULL DEFAULT 0,
  service_charge DOUBLE PRECISION NOT NULL DEFAULT 0,
  delivery_fee   DOUBLE PRECISION NOT NULL DEFAULT 0,
  rider          TEXT,
  refunded       DOUBLE PRECISION NOT NULL DEFAULT 0,
  promo_code     TEXT,
  loyalty_earned INTEGER NOT NULL DEFAULT 0,
  loyalty_redeemed INTEGER NOT NULL DEFAULT 0,
  cost_total     DOUBLE PRECISION NOT NULL DEFAULT 0,
  held           INTEGER NOT NULL DEFAULT 0,
  client_id      TEXT,
  offline_at     TEXT,
  synced_at      TEXT,
  fiscal_no      TEXT,
  fiscal_year    INTEGER,
  price_rule_id  BIGINT,
  price_saving   DOUBLE PRECISION NOT NULL DEFAULT 0
);
CREATE INDEX idx_orders_bizdate ON orders(biz_date);
CREATE INDEX idx_orders_premises ON orders(premises_id);
CREATE INDEX idx_orders_shift ON orders(shift_id);
CREATE INDEX idx_orders_token ON orders(invoice_token);
CREATE INDEX idx_orders_kitchen ON orders(kitchen_status);
CREATE INDEX idx_orders_type ON orders(order_type);
CREATE UNIQUE INDEX idx_orders_client ON orders(premises_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX idx_orders_fiscal ON orders(premises_id, fiscal_year, fiscal_no);

CREATE TABLE order_items (
  id           BIGSERIAL PRIMARY KEY,
  order_id     BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id BIGINT,
  name         TEXT NOT NULL,
  unit_price   DOUBLE PRECISION NOT NULL,
  qty          INTEGER NOT NULL,
  line_total   DOUBLE PRECISION NOT NULL
);
CREATE INDEX idx_items_order ON order_items(order_id);

CREATE TABLE order_payments (
  id          BIGSERIAL PRIMARY KEY,
  order_id    BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  method      TEXT NOT NULL,
  amount      DOUBLE PRECISION NOT NULL,
  reference   TEXT,
  created_at  TEXT NOT NULL,
  currency    TEXT DEFAULT 'USD',
  orig_amount DOUBLE PRECISION,
  rate        DOUBLE PRECISION DEFAULT 1
);
CREATE INDEX idx_pay_order ON order_payments(order_id);

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  at          TEXT NOT NULL,
  user_id     BIGINT,
  username    TEXT,
  premises_id BIGINT,
  action      TEXT NOT NULL,
  detail      TEXT,
  amount      DOUBLE PRECISION,
  seq         BIGINT,
  prev_hash   TEXT,
  hash        TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_audit_seq ON audit_log(seq);

CREATE TABLE customers (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  name        TEXT NOT NULL,
  phone       TEXT,
  email       TEXT,
  points      INTEGER NOT NULL DEFAULT 0,
  visits      INTEGER NOT NULL DEFAULT 0,
  spend       DOUBLE PRECISION NOT NULL DEFAULT 0,
  notes       TEXT,
  created_at  TEXT NOT NULL,
  last_visit  TEXT
);
CREATE INDEX idx_cust_prem ON customers(premises_id);
CREATE INDEX idx_cust_phone ON customers(phone);

CREATE TABLE stock_movements (
  id           BIGSERIAL PRIMARY KEY,
  premises_id  BIGINT NOT NULL REFERENCES premises(id),
  menu_item_id BIGINT NOT NULL REFERENCES menu_items(id),
  delta        DOUBLE PRECISION NOT NULL,
  balance      DOUBLE PRECISION NOT NULL,
  reason       TEXT NOT NULL,
  reference    TEXT,
  user_id      BIGINT,
  at           TEXT NOT NULL
);
CREATE INDEX idx_stock_item ON stock_movements(menu_item_id);

CREATE TABLE promotions (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  code        TEXT NOT NULL,
  label       TEXT,
  kind        TEXT NOT NULL DEFAULT 'percent',
  value       DOUBLE PRECISION NOT NULL DEFAULT 0,
  min_spend   DOUBLE PRECISION NOT NULL DEFAULT 0,
  starts_at   TEXT,
  ends_at     TEXT,
  max_uses    INTEGER NOT NULL DEFAULT 0,
  uses        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_promo_code ON promotions(code);

CREATE TABLE cash_movements (
  id          BIGSERIAL PRIMARY KEY,
  shift_id    BIGINT REFERENCES shifts(id),
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  kind        TEXT NOT NULL,
  amount      DOUBLE PRECISION NOT NULL,
  reason      TEXT,
  user_id     BIGINT,
  at          TEXT NOT NULL
);
CREATE INDEX idx_cash_shift ON cash_movements(shift_id);

CREATE TABLE time_clock (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  clock_in    TEXT NOT NULL,
  clock_out   TEXT,
  biz_date    TEXT NOT NULL,
  minutes     INTEGER
);
CREATE INDEX idx_clock_user ON time_clock(user_id, biz_date);

CREATE TABLE api_keys (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT REFERENCES premises(id),
  label       TEXT NOT NULL,
  prefix      TEXT NOT NULL,
  key_hash    TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  last_used   TEXT
);

CREATE TABLE webhooks (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT REFERENCES premises(id),
  url         TEXT NOT NULL,
  events      TEXT NOT NULL DEFAULT 'sale',
  secret      TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);

CREATE TABLE cash_ups (
  id            BIGSERIAL PRIMARY KEY,
  shift_id      BIGINT REFERENCES shifts(id),
  premises_id   BIGINT NOT NULL REFERENCES premises(id),
  user_id       BIGINT,
  biz_date      TEXT NOT NULL,
  opened_at     TEXT,
  closed_at     TEXT,
  opening_float DOUBLE PRECISION NOT NULL DEFAULT 0,
  gross         DOUBLE PRECISION NOT NULL DEFAULT 0,
  refunds       DOUBLE PRECISION NOT NULL DEFAULT 0,
  net           DOUBLE PRECISION NOT NULL DEFAULT 0,
  tax           DOUBLE PRECISION NOT NULL DEFAULT 0,
  service       DOUBLE PRECISION NOT NULL DEFAULT 0,
  discounts     DOUBLE PRECISION NOT NULL DEFAULT 0,
  cash_sales    DOUBLE PRECISION NOT NULL DEFAULT 0,
  card_sales    DOUBLE PRECISION NOT NULL DEFAULT 0,
  mobile_sales  DOUBLE PRECISION NOT NULL DEFAULT 0,
  other_sales   DOUBLE PRECISION NOT NULL DEFAULT 0,
  cash_in       DOUBLE PRECISION NOT NULL DEFAULT 0,
  cash_out      DOUBLE PRECISION NOT NULL DEFAULT 0,
  expected      DOUBLE PRECISION NOT NULL DEFAULT 0,
  counted       DOUBLE PRECISION NOT NULL DEFAULT 0,
  variance      DOUBLE PRECISION NOT NULL DEFAULT 0,
  order_count   INTEGER NOT NULL DEFAULT 0,
  average       DOUBLE PRECISION NOT NULL DEFAULT 0,
  denominations TEXT,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'balanced',
  at            TEXT NOT NULL
);
CREATE INDEX idx_cashups_premises ON cash_ups(premises_id, biz_date);
CREATE INDEX idx_cashups_shift ON cash_ups(shift_id);

CREATE TABLE expenses (
  id             BIGSERIAL PRIMARY KEY,
  premises_id    BIGINT NOT NULL REFERENCES premises(id),
  biz_date       TEXT NOT NULL,
  category       TEXT NOT NULL,
  supplier       TEXT,
  description    TEXT,
  amount         DOUBLE PRECISION NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  reference      TEXT,
  created_by     BIGINT,
  created_at     TEXT NOT NULL,
  voided         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_expenses_prem_date ON expenses(premises_id, biz_date);

CREATE TABLE turnover_targets (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  month       TEXT NOT NULL,
  amount      DOUBLE PRECISION NOT NULL,
  updated_by  BIGINT,
  updated_at  TEXT NOT NULL,
  UNIQUE (premises_id, month)
);

CREATE TABLE purchase_orders (
  id          BIGSERIAL PRIMARY KEY,
  po_no       TEXT UNIQUE NOT NULL,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  supplier_id BIGINT NOT NULL REFERENCES suppliers(id),
  status      TEXT NOT NULL DEFAULT 'draft',
  created_by  BIGINT,
  created_at  TEXT NOT NULL,
  ordered_at  TEXT,
  expected_on TEXT,
  received_at TEXT,
  total       DOUBLE PRECISION NOT NULL DEFAULT 0,
  paid        INTEGER NOT NULL DEFAULT 0,
  note        TEXT
);
CREATE INDEX idx_po_prem ON purchase_orders(premises_id, status);

CREATE TABLE purchase_order_lines (
  id           BIGSERIAL PRIMARY KEY,
  po_id        BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  menu_item_id BIGINT NOT NULL REFERENCES menu_items(id),
  name         TEXT NOT NULL,
  qty_ordered  DOUBLE PRECISION NOT NULL,
  qty_received DOUBLE PRECISION NOT NULL DEFAULT 0,
  unit_cost    DOUBLE PRECISION NOT NULL DEFAULT 0
);
CREATE INDEX idx_pol_po ON purchase_order_lines(po_id);

CREATE TABLE recipes (
  id           BIGSERIAL PRIMARY KEY,
  premises_id  BIGINT NOT NULL REFERENCES premises(id),
  menu_item_id BIGINT NOT NULL REFERENCES menu_items(id),
  name         TEXT NOT NULL,
  yield_qty    DOUBLE PRECISION NOT NULL DEFAULT 1,
  wastage_pct  DOUBLE PRECISION NOT NULL DEFAULT 0,
  notes        TEXT,
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_recipes_prem ON recipes(premises_id, active);
CREATE UNIQUE INDEX idx_recipes_item ON recipes(premises_id, menu_item_id);

CREATE TABLE recipe_lines (
  id                BIGSERIAL PRIMARY KEY,
  recipe_id         BIGINT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  component_item_id BIGINT NOT NULL REFERENCES menu_items(id),
  name              TEXT NOT NULL,
  qty               DOUBLE PRECISION NOT NULL DEFAULT 1,
  unit              TEXT
);
CREATE INDEX idx_recipe_lines ON recipe_lines(recipe_id);

CREATE TABLE stock_counts (
  id             BIGSERIAL PRIMARY KEY,
  count_no       TEXT UNIQUE NOT NULL,
  premises_id    BIGINT NOT NULL REFERENCES premises(id),
  counted_by     BIGINT REFERENCES users(id),
  counted_name   TEXT,
  at             TEXT NOT NULL,
  biz_date       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'posted',
  lines_counted  INTEGER NOT NULL DEFAULT 0,
  value_expected DOUBLE PRECISION NOT NULL DEFAULT 0,
  value_counted  DOUBLE PRECISION NOT NULL DEFAULT 0,
  value_variance DOUBLE PRECISION NOT NULL DEFAULT 0,
  notes          TEXT
);
CREATE INDEX idx_counts_prem ON stock_counts(premises_id, biz_date);

CREATE TABLE stock_count_lines (
  id           BIGSERIAL PRIMARY KEY,
  count_id     BIGINT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  menu_item_id BIGINT NOT NULL REFERENCES menu_items(id),
  name         TEXT NOT NULL,
  expected_qty DOUBLE PRECISION NOT NULL DEFAULT 0,
  counted_qty  DOUBLE PRECISION NOT NULL DEFAULT 0,
  unit_cost    DOUBLE PRECISION NOT NULL DEFAULT 0,
  variance_qty DOUBLE PRECISION NOT NULL DEFAULT 0,
  variance_val DOUBLE PRECISION NOT NULL DEFAULT 0
);
CREATE INDEX idx_count_lines ON stock_count_lines(count_id);

CREATE TABLE price_rules (
  id           BIGSERIAL PRIMARY KEY,
  premises_id  BIGINT NOT NULL REFERENCES premises(id),
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'daypart',
  scope        TEXT NOT NULL DEFAULT 'all',
  category     TEXT,
  menu_item_id BIGINT,
  days_mask    INTEGER NOT NULL DEFAULT 127,
  start_min    INTEGER NOT NULL DEFAULT 0,
  end_min      INTEGER NOT NULL DEFAULT 1439,
  adjust_kind  TEXT NOT NULL DEFAULT 'percent_off',
  adjust_value DOUBLE PRECISION NOT NULL DEFAULT 0,
  min_qty      INTEGER NOT NULL DEFAULT 1,
  min_spend    DOUBLE PRECISION NOT NULL DEFAULT 0,
  priority     INTEGER NOT NULL DEFAULT 100,
  stackable    INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  starts_at    TEXT,
  ends_at      TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_price_rules_prem ON price_rules(premises_id, active);

CREATE TABLE devices (
  id           BIGSERIAL PRIMARY KEY,
  premises_id  BIGINT NOT NULL REFERENCES premises(id),
  device_key   TEXT UNIQUE NOT NULL,
  label        TEXT,
  kind         TEXT NOT NULL DEFAULT 'till',
  app_version  TEXT,
  platform     TEXT,
  user_agent   TEXT,
  last_user_id BIGINT,
  last_seen    TEXT,
  first_seen   TEXT NOT NULL,
  ip           TEXT,
  active       INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_devices_prem ON devices(premises_id, active);

CREATE TABLE risk_events (
  id           BIGSERIAL PRIMARY KEY,
  at           TEXT NOT NULL,
  premises_id  BIGINT REFERENCES premises(id),
  user_id      BIGINT,
  username     TEXT,
  shift_id     BIGINT,
  rule         TEXT NOT NULL,
  severity     TEXT NOT NULL DEFAULT 'medium',
  score        INTEGER NOT NULL DEFAULT 0,
  detail       TEXT,
  amount       DOUBLE PRECISION,
  evidence     TEXT,
  dedupe_key   TEXT UNIQUE,
  status       TEXT NOT NULL DEFAULT 'open',
  reviewed_by  BIGINT,
  reviewed_at  TEXT,
  note         TEXT
);
CREATE INDEX idx_risk_prem ON risk_events(premises_id, at);
CREATE INDEX idx_risk_status ON risk_events(status, severity);

CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  at          TEXT NOT NULL,
  premises_id BIGINT REFERENCES premises(id),
  channel     TEXT NOT NULL DEFAULT 'whatsapp',
  to_addr     TEXT,
  subject     TEXT,
  body        TEXT,
  kind        TEXT NOT NULL DEFAULT 'receipt',
  order_id    BIGINT,
  status      TEXT NOT NULL DEFAULT 'queued',
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  sent_at     TEXT,
  created_by  BIGINT
);
CREATE INDEX idx_notif_status ON notifications(status, at);

CREATE TABLE audit_seals (
  id         BIGSERIAL PRIMARY KEY,
  at         TEXT NOT NULL,
  seq        BIGINT NOT NULL,
  hash       TEXT NOT NULL,
  rows       INTEGER NOT NULL DEFAULT 0,
  note       TEXT,
  by_user_id BIGINT,
  by_name    TEXT
);

CREATE TABLE forecast_cache (
  id          BIGSERIAL PRIMARY KEY,
  premises_id BIGINT NOT NULL REFERENCES premises(id),
  kind        TEXT NOT NULL,
  made_on     TEXT NOT NULL,
  horizon     INTEGER NOT NULL,
  payload     TEXT NOT NULL,
  mape        DOUBLE PRECISION,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_forecast_key ON forecast_cache(premises_id, kind, made_on, horizon);

-- ------------------------------------------------------------------
-- Ad-hoc tables that were created at boot in index.js / ops.js
-- ------------------------------------------------------------------
CREATE TABLE fx_rates (
  currency   TEXT PRIMARY KEY,
  rate       DOUBLE PRECISION NOT NULL,
  updated_at TEXT,
  updated_by TEXT
);

CREATE TABLE ops_log (
  k TEXT PRIMARY KEY,
  v TEXT
);
