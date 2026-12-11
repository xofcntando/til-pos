'use strict';

/* ==================================================================== */
/* v4 -> v5 migration                                                   */
/*                                                                      */
/* Additive and idempotent. Adds:                                       */
/*   - suppliers, purchase_orders, purchase_order_lines  (procurement)  */
/*   - menu_items.supplier_id / pack_size                               */
/*   - orders.client_id / offline_at / synced_at   (offline-first till) */
/*   - brands.logo                                  (brand logo image)  */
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
      CREATE TABLE IF NOT EXISTS suppliers (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id  INTEGER NOT NULL REFERENCES premises(id),
        name         TEXT NOT NULL,
        contact      TEXT,
        phone        TEXT,
        email        TEXT,
        lead_days    INTEGER NOT NULL DEFAULT 2,
        notes        TEXT,
        active       INTEGER NOT NULL DEFAULT 1,
        created_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        po_no         TEXT UNIQUE NOT NULL,
        premises_id   INTEGER NOT NULL REFERENCES premises(id),
        supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
        status        TEXT NOT NULL DEFAULT 'draft',  -- draft | ordered | partial | received | cancelled
        created_by    INTEGER,
        created_at    TEXT NOT NULL,
        ordered_at    TEXT,
        expected_on   TEXT,
        received_at   TEXT,
        total         REAL NOT NULL DEFAULT 0,
        paid          INTEGER NOT NULL DEFAULT 0,
        note          TEXT
      );

      CREATE TABLE IF NOT EXISTS purchase_order_lines (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        po_id         INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id),
        name          TEXT NOT NULL,
        qty_ordered   REAL NOT NULL,
        qty_received  REAL NOT NULL DEFAULT 0,
        unit_cost     REAL NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_suppliers_prem ON suppliers(premises_id);
      CREATE INDEX IF NOT EXISTS idx_po_prem ON purchase_orders(premises_id, status);
      CREATE INDEX IF NOT EXISTS idx_pol_po ON purchase_order_lines(po_id);
    `);

    addColumn(db, 'menu_items', 'supplier_id', 'INTEGER REFERENCES suppliers(id)');
    addColumn(db, 'menu_items', 'pack_size', 'REAL NOT NULL DEFAULT 1');

    addColumn(db, 'orders', 'client_id', 'TEXT');
    addColumn(db, 'orders', 'offline_at', 'TEXT');
    addColumn(db, 'orders', 'synced_at', 'TEXT');
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client
             ON orders(premises_id, client_id) WHERE client_id IS NOT NULL`);

    addColumn(db, 'brands', 'logo', 'TEXT');
  })();
}

module.exports = { migrate };
