'use strict';

/* ==================================================================== */
/* v5 -> v6 migration  ("2027 readiness")                               */
/*                                                                      */
/* Additive and idempotent. Adds:                                       */
/*   recipes / recipe_lines      - bill of materials per menu item      */
/*   stock_counts / _lines       - blind physical counts + variance     */
/*   price_rules                 - daypart / happy-hour / member pricing*/
/*   devices                     - till registry + heartbeat            */
/*   risk_events                 - fraud & anomaly findings             */
/*   notifications               - outbound receipt / digest outbox     */
/*   audit_seals                 - signed checkpoints of the audit chain*/
/*   forecast_cache              - memoised demand model output         */
/*   orders.fiscal_no / fiscal_year / price_saving / price_rule_id      */
/*   audit_log.prev_hash / hash / seq    - tamper-evident chain         */
/*   menu_items.is_component     - non-sellable recipe ingredient       */
/*   premises.fiscal_prefix / fiscal_start_month / receipt_channel      */
/* ==================================================================== */

function columns(db, table) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  } catch (e) {
    return [];
  }
}

function addColumn(db, table, name, definition) {
  const cols = columns(db, table);
  if (!cols.length || cols.includes(name)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  return true;
}

function migrate(db) {
  db.transaction(() => {
    db.exec(`
      /* ---------------- recipes / bill of materials ---------------- */

      CREATE TABLE IF NOT EXISTS recipes (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id  INTEGER NOT NULL REFERENCES premises(id),
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
        name         TEXT NOT NULL,
        yield_qty    REAL NOT NULL DEFAULT 1,
        wastage_pct  REAL NOT NULL DEFAULT 0,
        notes        TEXT,
        active       INTEGER NOT NULL DEFAULT 1,
        created_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recipe_lines (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        recipe_id         INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        component_item_id INTEGER NOT NULL REFERENCES menu_items(id),
        name              TEXT NOT NULL,
        qty               REAL NOT NULL DEFAULT 1,
        unit              TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_recipes_prem ON recipes(premises_id, active);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_item ON recipes(premises_id, menu_item_id);
      CREATE INDEX IF NOT EXISTS idx_recipe_lines ON recipe_lines(recipe_id);

      /* ---------------- physical stock counts ---------------------- */

      CREATE TABLE IF NOT EXISTS stock_counts (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        count_no       TEXT UNIQUE NOT NULL,
        premises_id    INTEGER NOT NULL REFERENCES premises(id),
        counted_by     INTEGER REFERENCES users(id),
        counted_name   TEXT,
        at             TEXT NOT NULL,
        biz_date       TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'posted',   -- draft | posted | void
        lines_counted  INTEGER NOT NULL DEFAULT 0,
        value_expected REAL NOT NULL DEFAULT 0,
        value_counted  REAL NOT NULL DEFAULT 0,
        value_variance REAL NOT NULL DEFAULT 0,
        notes          TEXT
      );

      CREATE TABLE IF NOT EXISTS stock_count_lines (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        count_id     INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
        name         TEXT NOT NULL,
        expected_qty REAL NOT NULL DEFAULT 0,
        counted_qty  REAL NOT NULL DEFAULT 0,
        unit_cost    REAL NOT NULL DEFAULT 0,
        variance_qty REAL NOT NULL DEFAULT 0,
        variance_val REAL NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_counts_prem ON stock_counts(premises_id, biz_date);
      CREATE INDEX IF NOT EXISTS idx_count_lines ON stock_count_lines(count_id);

      /* ---------------- dynamic price rules ------------------------ */

      CREATE TABLE IF NOT EXISTS price_rules (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id  INTEGER NOT NULL REFERENCES premises(id),
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL DEFAULT 'daypart', -- daypart | happy_hour | weekday | member
        scope        TEXT NOT NULL DEFAULT 'all',     -- all | category | item
        category     TEXT,
        menu_item_id INTEGER,
        days_mask    INTEGER NOT NULL DEFAULT 127,    -- bit0=Mon .. bit6=Sun
        start_min    INTEGER NOT NULL DEFAULT 0,
        end_min      INTEGER NOT NULL DEFAULT 1439,
        adjust_kind  TEXT NOT NULL DEFAULT 'percent_off', -- percent_off | amount_off | fixed
        adjust_value REAL NOT NULL DEFAULT 0,
        min_qty      INTEGER NOT NULL DEFAULT 1,
        min_spend    REAL NOT NULL DEFAULT 0,
        priority     INTEGER NOT NULL DEFAULT 100,
        stackable    INTEGER NOT NULL DEFAULT 0,
        active       INTEGER NOT NULL DEFAULT 1,
        starts_at    TEXT,
        ends_at      TEXT,
        created_at   TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_price_rules_prem ON price_rules(premises_id, active);

      /* ---------------- till / device registry --------------------- */

      CREATE TABLE IF NOT EXISTS devices (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id  INTEGER NOT NULL REFERENCES premises(id),
        device_key   TEXT UNIQUE NOT NULL,
        label        TEXT,
        kind         TEXT NOT NULL DEFAULT 'till',   -- till | kitchen | backoffice
        app_version  TEXT,
        platform     TEXT,
        user_agent   TEXT,
        last_user_id INTEGER,
        last_seen    TEXT,
        first_seen   TEXT NOT NULL,
        ip           TEXT,
        active       INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_devices_prem ON devices(premises_id, active);

      /* ---------------- risk / anomaly findings -------------------- */

      CREATE TABLE IF NOT EXISTS risk_events (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        at           TEXT NOT NULL,
        premises_id  INTEGER REFERENCES premises(id),
        user_id      INTEGER,
        username     TEXT,
        shift_id     INTEGER,
        rule         TEXT NOT NULL,
        severity     TEXT NOT NULL DEFAULT 'medium',  -- low | medium | high | critical
        score        INTEGER NOT NULL DEFAULT 0,
        detail       TEXT,
        amount       REAL,
        evidence     TEXT,
        dedupe_key   TEXT UNIQUE,
        status       TEXT NOT NULL DEFAULT 'open',    -- open | reviewed | dismissed
        reviewed_by  INTEGER,
        reviewed_at  TEXT,
        note         TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_risk_prem ON risk_events(premises_id, at);
      CREATE INDEX IF NOT EXISTS idx_risk_status ON risk_events(status, severity);

      /* ---------------- outbound notification outbox --------------- */

      CREATE TABLE IF NOT EXISTS notifications (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        at          TEXT NOT NULL,
        premises_id INTEGER REFERENCES premises(id),
        channel     TEXT NOT NULL DEFAULT 'whatsapp', -- whatsapp | sms | email | webhook
        to_addr     TEXT,
        subject     TEXT,
        body        TEXT,
        kind        TEXT NOT NULL DEFAULT 'receipt',  -- receipt | digest | alert | report
        order_id    INTEGER,
        status      TEXT NOT NULL DEFAULT 'queued',   -- queued | sent | failed | cancelled
        attempts    INTEGER NOT NULL DEFAULT 0,
        last_error  TEXT,
        sent_at     TEXT,
        created_by  INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_notif_status ON notifications(status, at);

      /* ---------------- audit chain seals -------------------------- */

      CREATE TABLE IF NOT EXISTS audit_seals (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        at         TEXT NOT NULL,
        seq        INTEGER NOT NULL,
        hash       TEXT NOT NULL,
        rows       INTEGER NOT NULL DEFAULT 0,
        note       TEXT,
        by_user_id INTEGER,
        by_name    TEXT
      );

      /* ---------------- forecast memo ------------------------------ */

      CREATE TABLE IF NOT EXISTS forecast_cache (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        kind        TEXT NOT NULL,          -- demand | revenue
        made_on     TEXT NOT NULL,
        horizon     INTEGER NOT NULL,
        payload     TEXT NOT NULL,
        mape        REAL,
        created_at  TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_key
        ON forecast_cache(premises_id, kind, made_on, horizon);
    `);

    /* ------------------------- column additions ---------------------- */

    addColumn(db, 'menu_items', 'is_component', 'INTEGER NOT NULL DEFAULT 0');

    addColumn(db, 'orders', 'fiscal_no', 'TEXT');
    addColumn(db, 'orders', 'fiscal_year', 'INTEGER');
    addColumn(db, 'orders', 'price_rule_id', 'INTEGER');
    addColumn(db, 'orders', 'price_saving', 'REAL NOT NULL DEFAULT 0');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_orders_fiscal ON orders(premises_id, fiscal_year, fiscal_no)`);

    addColumn(db, 'premises', 'fiscal_prefix', 'TEXT');
    addColumn(db, 'premises', 'fiscal_start_month', 'INTEGER NOT NULL DEFAULT 1');
    addColumn(db, 'premises', 'receipt_channel', "TEXT NOT NULL DEFAULT 'none'");
    addColumn(db, 'premises', 'risk_threshold', 'INTEGER NOT NULL DEFAULT 60');

    addColumn(db, 'audit_log', 'seq', 'INTEGER');
    addColumn(db, 'audit_log', 'prev_hash', 'TEXT');
    addColumn(db, 'audit_log', 'hash', 'TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_audit_seq ON audit_log(seq)`);

    addColumn(db, 'shifts', 'closed_by', 'INTEGER');
    addColumn(db, 'shifts', 'blind_counted', 'INTEGER NOT NULL DEFAULT 0');
  })();
}

module.exports = { migrate, addColumn, columns };
