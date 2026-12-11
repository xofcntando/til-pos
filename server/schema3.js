'use strict';

/* ==================================================================== */
/* v2 -> v3 migration                                                   */
/*                                                                      */
/* Purely additive. No table is dropped and no row is deleted, so a     */
/* premises that is already trading keeps every sale it has taken.      */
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
  const from = db.pragma('user_version', { simple: true });
  if (from >= 3) return false;

  const tx = db.transaction(() => {
    /* ---------------------------- premises --------------------------- */
    addColumn(db, 'premises', 'business_type', "TEXT NOT NULL DEFAULT 'fastfood'");
    addColumn(db, 'premises', 'currency', "TEXT NOT NULL DEFAULT 'USD'");
    addColumn(db, 'premises', 'currency_symbol', "TEXT NOT NULL DEFAULT '$'");
    addColumn(db, 'premises', 'tax_rate', 'REAL NOT NULL DEFAULT 15');
    addColumn(db, 'premises', 'tax_inclusive', 'INTEGER NOT NULL DEFAULT 1');
    addColumn(db, 'premises', 'service_charge_rate', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'premises', 'receipt_footer', 'TEXT');
    addColumn(db, 'premises', 'table_count', 'INTEGER NOT NULL DEFAULT 0');
    addColumn(db, 'premises', 'order_types', "TEXT NOT NULL DEFAULT 'dine_in,takeaway,delivery'");
    addColumn(db, 'premises', 'loyalty_rate', 'REAL NOT NULL DEFAULT 1');
    addColumn(db, 'premises', 'manager_note', 'TEXT');

    /* ------------------------------ users ---------------------------- */
    addColumn(db, 'users', 'commission_rate', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'users', 'phone', 'TEXT');

    /* --------------------------- menu_items -------------------------- */
    addColumn(db, 'menu_items', 'sku', 'TEXT');
    addColumn(db, 'menu_items', 'cost', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'menu_items', 'stock_qty', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'menu_items', 'low_stock_at', 'REAL NOT NULL DEFAULT 5');
    addColumn(db, 'menu_items', 'track_stock', 'INTEGER NOT NULL DEFAULT 0');
    addColumn(db, 'menu_items', 'modifiers', 'TEXT');
    addColumn(db, 'menu_items', 'description', 'TEXT');

    /* ----------------------------- orders ---------------------------- */
    addColumn(db, 'orders', 'order_type', "TEXT NOT NULL DEFAULT 'takeaway'");
    addColumn(db, 'orders', 'table_no', 'TEXT');
    addColumn(db, 'orders', 'customer_id', 'INTEGER');
    addColumn(db, 'orders', 'tax_amount', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'service_charge', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'delivery_fee', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'rider', 'TEXT');
    addColumn(db, 'orders', 'refunded', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'promo_code', 'TEXT');
    addColumn(db, 'orders', 'loyalty_earned', 'INTEGER NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'loyalty_redeemed', 'INTEGER NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'cost_total', 'REAL NOT NULL DEFAULT 0');
    addColumn(db, 'orders', 'held', 'INTEGER NOT NULL DEFAULT 0');

    /* ---------------------------- new tables ------------------------- */
    db.exec(`
      CREATE TABLE IF NOT EXISTS order_payments (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        method     TEXT NOT NULL,
        amount     REAL NOT NULL,
        reference  TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customers (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        name        TEXT NOT NULL,
        phone       TEXT,
        email       TEXT,
        points      INTEGER NOT NULL DEFAULT 0,
        visits      INTEGER NOT NULL DEFAULT 0,
        spend       REAL NOT NULL DEFAULT 0,
        notes       TEXT,
        created_at  TEXT NOT NULL,
        last_visit  TEXT
      );

      CREATE TABLE IF NOT EXISTS stock_movements (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id  INTEGER NOT NULL REFERENCES premises(id),
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
        delta        REAL NOT NULL,
        balance      REAL NOT NULL,
        reason       TEXT NOT NULL,
        reference    TEXT,
        user_id      INTEGER,
        at           TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS promotions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        code        TEXT NOT NULL,
        label       TEXT,
        kind        TEXT NOT NULL DEFAULT 'percent',
        value       REAL NOT NULL DEFAULT 0,
        min_spend   REAL NOT NULL DEFAULT 0,
        starts_at   TEXT,
        ends_at     TEXT,
        max_uses    INTEGER NOT NULL DEFAULT 0,
        uses        INTEGER NOT NULL DEFAULT 0,
        active      INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cash_movements (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        shift_id    INTEGER REFERENCES shifts(id),
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        kind        TEXT NOT NULL,
        amount      REAL NOT NULL,
        reason      TEXT,
        user_id     INTEGER,
        at          TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS time_clock (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        user_id     INTEGER NOT NULL REFERENCES users(id),
        clock_in    TEXT NOT NULL,
        clock_out   TEXT,
        biz_date    TEXT NOT NULL,
        minutes     INTEGER
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER REFERENCES premises(id),
        label       TEXT NOT NULL,
        prefix      TEXT NOT NULL,
        key_hash    TEXT NOT NULL,
        active      INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL,
        last_used   TEXT
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER REFERENCES premises(id),
        url         TEXT NOT NULL,
        events      TEXT NOT NULL DEFAULT 'sale',
        secret      TEXT,
        active      INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pay_order     ON order_payments(order_id);
      CREATE INDEX IF NOT EXISTS idx_cust_prem     ON customers(premises_id);
      CREATE INDEX IF NOT EXISTS idx_cust_phone    ON customers(phone);
      CREATE INDEX IF NOT EXISTS idx_stock_item    ON stock_movements(menu_item_id);
      CREATE INDEX IF NOT EXISTS idx_promo_code    ON promotions(code);
      CREATE INDEX IF NOT EXISTS idx_cash_shift    ON cash_movements(shift_id);
      CREATE INDEX IF NOT EXISTS idx_clock_user    ON time_clock(user_id, biz_date);
      CREATE INDEX IF NOT EXISTS idx_orders_type   ON orders(order_type);
    `);

    /* Backfill: existing premises inherit a sensible vertical from brand. */
    const brands = {
      'Chicken Inn': 'fastfood',
      'Chicken Slice': 'fastfood',
      'Pizza Inn': 'fastfood',
      'Creamy Inn': 'fastfood',
      "Baker's Inn": 'bakery'
    };
    const upd = db.prepare('UPDATE premises SET business_type = ? WHERE id = ? AND business_type = ?');
    for (const p of db.prepare('SELECT id, brand, business_type FROM premises').all()) {
      const v = brands[p.brand];
      if (v && p.business_type === 'fastfood') upd.run(v, p.id, 'fastfood');
    }

    /* Existing orders default to a takeaway type so reports stay coherent. */
    db.prepare("UPDATE orders SET order_type = 'takeaway' WHERE order_type IS NULL OR order_type = ''").run();
    /* Existing menu rows keep stock untracked. */
    db.prepare('UPDATE menu_items SET track_stock = 0 WHERE track_stock IS NULL').run();

    db.pragma('user_version = 3');
  });

  tx();
  console.log(`[til] migrated schema v${from} -> v3 (additive, no data dropped)`);
  return true;
}

/* ------------------------------------------------------------------ */
/* ensure() — idempotent, runs on every boot.                          */
/*                                                                     */
/* migrate() is one-shot (guarded by user_version). Anything added to   */
/* the schema after v3 shipped must live here instead, so existing      */
/* databases pick it up without a version bump.                        */
/* ------------------------------------------------------------------ */

function ensure(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cash_ups (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_id      INTEGER REFERENCES shifts(id),
      premises_id   INTEGER NOT NULL REFERENCES premises(id),
      user_id       INTEGER,
      biz_date      TEXT NOT NULL,
      opened_at     TEXT,
      closed_at     TEXT,
      opening_float REAL NOT NULL DEFAULT 0,
      gross         REAL NOT NULL DEFAULT 0,
      refunds       REAL NOT NULL DEFAULT 0,
      net           REAL NOT NULL DEFAULT 0,
      tax           REAL NOT NULL DEFAULT 0,
      service       REAL NOT NULL DEFAULT 0,
      discounts     REAL NOT NULL DEFAULT 0,
      cash_sales    REAL NOT NULL DEFAULT 0,
      card_sales    REAL NOT NULL DEFAULT 0,
      mobile_sales  REAL NOT NULL DEFAULT 0,
      other_sales   REAL NOT NULL DEFAULT 0,
      cash_in       REAL NOT NULL DEFAULT 0,
      cash_out      REAL NOT NULL DEFAULT 0,
      expected      REAL NOT NULL DEFAULT 0,
      counted       REAL NOT NULL DEFAULT 0,
      variance      REAL NOT NULL DEFAULT 0,
      order_count   INTEGER NOT NULL DEFAULT 0,
      average       REAL NOT NULL DEFAULT 0,
      denominations TEXT,
      note          TEXT,
      status        TEXT NOT NULL DEFAULT 'balanced',
      at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cashups_premises ON cash_ups(premises_id, biz_date);
    CREATE INDEX IF NOT EXISTS idx_cashups_shift ON cash_ups(shift_id);
  `);
}

module.exports = { migrate, ensure };
