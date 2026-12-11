'use strict';

/* ==================================================================== */
/* v3 -> v4 migration                                                   */
/*                                                                      */
/* Additive and idempotent. Adds:                                       */
/*   - brands + brand_items    (administrator-written brands & menus)   */
/*   - premises.brand_id       (premises point at a brand row)          */
/*   - expenses                (money going out, for profit & loss)     */
/*   - turnover_targets        (monthly turnover goal per premises)     */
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

const DEFAULT_COLORS = {
  'Chicken Inn': '#e4002b',
  'Chicken Slice': '#f5a300',
  'Pizza Inn': '#c8102e',
  'Creamy Inn': '#2f9bd8',
  "Baker's Inn": '#8a5a2b'
};

function migrate(db, { MENU_TEMPLATES, BRAND_VERTICAL, nowISO }) {
  const tx = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS brands (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        name           TEXT NOT NULL UNIQUE COLLATE NOCASE,
        business_type  TEXT NOT NULL DEFAULT 'fastfood',
        color          TEXT NOT NULL DEFAULT '#ff7a18',
        tagline        TEXT,
        receipt_style  TEXT NOT NULL DEFAULT 'bold',   -- bold | classic | minimal
        receipt_footer TEXT,
        active         INTEGER NOT NULL DEFAULT 1,
        created_by     INTEGER,
        created_at     TEXT NOT NULL,
        updated_at     TEXT
      );

      CREATE TABLE IF NOT EXISTS brand_items (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        brand_id  INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
        category  TEXT NOT NULL,
        name      TEXT NOT NULL,
        price     REAL NOT NULL,
        cost      REAL NOT NULL DEFAULT 0,
        sort      INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id    INTEGER NOT NULL REFERENCES premises(id),
        biz_date       TEXT NOT NULL,
        category       TEXT NOT NULL,
        supplier       TEXT,
        description    TEXT,
        amount         REAL NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        reference      TEXT,
        created_by     INTEGER,
        created_at     TEXT NOT NULL,
        voided         INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS turnover_targets (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        premises_id INTEGER NOT NULL REFERENCES premises(id),
        month       TEXT NOT NULL,            -- YYYY-MM
        amount      REAL NOT NULL,
        updated_by  INTEGER,
        updated_at  TEXT NOT NULL,
        UNIQUE (premises_id, month)
      );

      CREATE INDEX IF NOT EXISTS idx_brand_items_brand ON brand_items(brand_id);
      CREATE INDEX IF NOT EXISTS idx_expenses_prem_date ON expenses(premises_id, biz_date);
    `);

    addColumn(db, 'premises', 'brand_id', 'INTEGER REFERENCES brands(id)');

    /* The five original brands become ordinary rows the admin can edit or
       delete. Seeded once, only when no brand has ever been written. */
    const count = db.prepare('SELECT COUNT(*) AS c FROM brands').get().c;
    const seeded = db.pragma('user_version', { simple: true }) >= 4;
    if (count === 0 && !seeded) {
      const insB = db.prepare(
        `INSERT INTO brands (name, business_type, color, tagline, created_at)
         VALUES (?,?,?,?,?)`);
      const insI = db.prepare(
        `INSERT INTO brand_items (brand_id, category, name, price, cost, sort)
         VALUES (?,?,?,?,0,?)`);
      for (const [name, rows] of Object.entries(MENU_TEMPLATES)) {
        const id = insB.run(name, BRAND_VERTICAL[name] || 'fastfood',
          DEFAULT_COLORS[name] || '#ff7a18', null, nowISO()).lastInsertRowid;
        rows.forEach((r, i) => insI.run(id, r[0], r[1], r[2], i));
      }
    }

    /* Any premises whose brand text has no brand row gets one, so nothing
       created before v4 is orphaned. */
    const insMissing = db.prepare(
      `INSERT OR IGNORE INTO brands (name, business_type, color, created_at) VALUES (?,?,?,?)`);
    for (const p of db.prepare(
      'SELECT DISTINCT brand, business_type FROM premises WHERE brand_id IS NULL').all()) {
      if (p.brand) insMissing.run(p.brand, p.business_type || 'fastfood', '#ff7a18', nowISO());
    }
    db.prepare(
      `UPDATE premises SET brand_id = (SELECT b.id FROM brands b WHERE b.name = premises.brand COLLATE NOCASE)
       WHERE brand_id IS NULL`).run();

    if (db.pragma('user_version', { simple: true }) < 4) db.pragma('user_version = 4');
  });
  tx();
}

module.exports = { migrate };
