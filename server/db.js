'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { makeSalt, hashSecret, nowISO } = require('./helpers');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'til.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/* ------------------------------------------------------------------ */
/* Schema versioning — v2 rebuilds the database (no real data exists   */
/* yet, and v1 shipped demo premises that must not survive).           */
/* ------------------------------------------------------------------ */

const SCHEMA_VERSION = 6;
const REBUILD_BELOW = 2; // v1 shipped demo premises that must not survive
const currentVersion = db.pragma('user_version', { simple: true });

if (currentVersion < REBUILD_BELOW) {
  db.exec(`
    DROP TABLE IF EXISTS order_payments;
    DROP TABLE IF EXISTS order_items;
    DROP TABLE IF EXISTS orders;
    DROP TABLE IF EXISTS shifts;
    DROP TABLE IF EXISTS menu_items;
    DROP TABLE IF EXISTS sessions;
    DROP TABLE IF EXISTS audit_log;
    DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS premises;
  `);
  if (currentVersion > 0) {
    console.log(`[til] rebuilding database (v${currentVersion} -> v${REBUILD_BELOW})`);
  }
  db.pragma(`user_version = ${REBUILD_BELOW}`);
}

db.exec(`
CREATE TABLE IF NOT EXISTS premises (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  brand       TEXT NOT NULL,
  city        TEXT,
  address     TEXT,
  phone       TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT UNIQUE NOT NULL,
  full_name   TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'operator',   -- admin | manager | operator | kitchen
  premises_id INTEGER REFERENCES premises(id),    -- NULL only for admin
  secret_hash TEXT NOT NULL,
  salt        TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  theme       TEXT NOT NULL DEFAULT 'midnight',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  premises_id INTEGER NOT NULL REFERENCES premises(id),
  category    TEXT NOT NULL,
  name        TEXT NOT NULL,
  price       REAL NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  premises_id   INTEGER NOT NULL REFERENCES premises(id),
  operator_id   INTEGER NOT NULL REFERENCES users(id),
  opened_at     TEXT NOT NULL,
  closed_at     TEXT,
  biz_date      TEXT NOT NULL,
  opening_float REAL NOT NULL DEFAULT 0,
  counted_cash  REAL,
  expected_cash REAL,
  variance      REAL,
  status        TEXT NOT NULL DEFAULT 'open',
  notes         TEXT
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ref            TEXT UNIQUE NOT NULL,
  invoice_token  TEXT UNIQUE NOT NULL,
  premises_id    INTEGER NOT NULL REFERENCES premises(id),
  shift_id       INTEGER REFERENCES shifts(id),
  operator_id    INTEGER NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL,
  biz_date       TEXT NOT NULL,
  biz_hour       INTEGER NOT NULL DEFAULT 0,
  subtotal       REAL NOT NULL,
  discount       REAL NOT NULL DEFAULT 0,
  total          REAL NOT NULL,
  payment_method TEXT NOT NULL,
  tendered       REAL,
  change_due     REAL,
  status         TEXT NOT NULL DEFAULT 'paid',
  kitchen_status TEXT NOT NULL DEFAULT 'new',   -- new | preparing | ready | served
  note           TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER,
  name         TEXT NOT NULL,
  unit_price   REAL NOT NULL,
  qty          INTEGER NOT NULL,
  line_total   REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  user_id     INTEGER,
  username    TEXT,
  premises_id INTEGER,
  action      TEXT NOT NULL,
  detail      TEXT,
  amount      REAL
);

CREATE INDEX IF NOT EXISTS idx_orders_bizdate   ON orders(biz_date);
CREATE INDEX IF NOT EXISTS idx_orders_premises  ON orders(premises_id);
CREATE INDEX IF NOT EXISTS idx_orders_shift     ON orders(shift_id);
CREATE INDEX IF NOT EXISTS idx_orders_token     ON orders(invoice_token);
CREATE INDEX IF NOT EXISTS idx_orders_kitchen   ON orders(kitchen_status);
CREATE INDEX IF NOT EXISTS idx_items_order      ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_shifts_bizdate   ON shifts(biz_date);
CREATE INDEX IF NOT EXISTS idx_audit_at         ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_users_premises   ON users(premises_id);
CREATE INDEX IF NOT EXISTS idx_menu_premises    ON menu_items(premises_id);
`);

/* ------------------------------------------------------------------ */
/* Brand menu templates — applied when a premises is created.          */
/* These are templates, not premises: nothing is seeded automatically. */
/* ------------------------------------------------------------------ */

const MENU_TEMPLATES = {
  'Chicken Inn': [
    ['Chicken', '2 Piece Chicken & Chips', 5.00],
    ['Chicken', '3 Piece Chicken & Chips', 6.50],
    ['Chicken', '1/4 Chicken & Chips', 4.00],
    ['Chicken', 'Family Bucket (9 pc)', 18.00],
    ['Chicken', '6 Piece Wings', 5.50],
    ['Burgers', 'Chicken Burger', 3.00],
    ['Burgers', 'Chicken Wrap', 3.50],
    ['Burgers', 'Cheese Burger', 3.50],
    ['Sides', 'Chips — Regular', 1.50],
    ['Sides', 'Chips — Large', 2.00],
    ['Sides', 'Coleslaw', 1.00],
    ['Sides', 'Sadza & Gravy', 2.00],
    ['Drinks', 'Soft Drink 500ml', 1.00],
    ['Drinks', 'Bottled Water 500ml', 0.50],
    ['Drinks', 'Ice Cream Cone', 1.00]
  ],
  'Chicken Slice': [
    ['Chicken', 'Chicken Slice Burger', 2.50],
    ['Chicken', 'Double Slice Burger', 4.00],
    ['Chicken', 'Slice & Chips', 3.50],
    ['Chicken', '6 Piece Wings', 5.00],
    ['Chicken', 'Chicken Popcorn', 3.00],
    ['Sides', 'Chips — Regular', 1.50],
    ['Sides', 'Chips — Large', 2.00],
    ['Sides', 'Coleslaw', 1.00],
    ['Drinks', 'Soft Drink 500ml', 1.00],
    ['Drinks', 'Milkshake', 2.50],
    ['Drinks', 'Bottled Water 500ml', 0.50]
  ],
  'Pizza Inn': [
    ['Pizza', 'Medium Margherita', 6.00],
    ['Pizza', 'Medium BBQ Chicken', 8.00],
    ['Pizza', 'Medium Beef & Mushroom', 8.50],
    ['Pizza', 'Large Supreme', 12.00],
    ['Pizza', 'Large Chicken & Pineapple', 11.50],
    ['Sides', 'Garlic Bread', 2.50],
    ['Sides', 'Chicken Wings 6 pc', 5.00],
    ['Drinks', 'Soft Drink 1L', 1.50],
    ['Drinks', 'Bottled Water 500ml', 0.50]
  ],
  'Creamy Inn': [
    ['Ice Cream', 'Single Scoop', 1.50],
    ['Ice Cream', 'Double Scoop', 2.50],
    ['Ice Cream', 'Sundae', 3.00],
    ['Ice Cream', 'Waffle Cone', 2.00],
    ['Drinks', 'Milkshake', 2.50],
    ['Drinks', 'Soft Drink 500ml', 1.00]
  ],
  "Baker's Inn": [
    ['Bakery', 'White Loaf', 1.20],
    ['Bakery', 'Brown Loaf', 1.50],
    ['Bakery', 'Pie', 1.00],
    ['Bakery', 'Doughnut', 0.80],
    ['Bakery', 'Scone', 0.60],
    ['Drinks', 'Bottled Water 500ml', 0.50]
  ]
};

const BRANDS = Object.keys(MENU_TEMPLATES);

/* ------------------------------------------------------------------ */
/* Seed: the one and only administrator. No premises, no demo stores.  */
/* ------------------------------------------------------------------ */

function seed() {
  const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
  if (admins > 0) return;

  const username = process.env.ADMIN_USER || 'Ntando';
  const secret = process.env.ADMIN_PASS || 'mods';
  const salt = makeSalt();

  db.prepare(
    `INSERT INTO users (username, full_name, role, premises_id, secret_hash, salt, active, theme, created_at)
     VALUES (?,?,?,?,?,?,1,'midnight',?)`
  ).run(username, 'Ntando', 'admin', null, hashSecret(secret, salt), salt, nowISO());

  console.log(`[til] created administrator "${username}"`);
}

seed();

/* v2 -> v3 is additive: new columns and new tables, nothing dropped. */
require('./schema3').migrate(db);
require('./schema3').ensure(db);

/* v3 -> v4 is additive too: brands, expenses and turnover targets. */
require('./schema4').migrate(db, {
  MENU_TEMPLATES,
  BRAND_VERTICAL: require('./verticals').BRAND_VERTICAL,
  nowISO
});

/* v4 -> v5 is additive: procurement, offline sync keys and brand logos. */
require('./schema5').migrate(db);

/* v5 -> v6 is additive: recipes, counts, price rules, devices, risk,
   notification outbox, fiscal numbering and the audit hash chain. */
require('./schema6').migrate(db);

/* Rows written before v6 have no chain hash. Chain them now, in id order,
   so /api/compliance/audit-verify can vouch for the whole history. */
try {
  const chained = require('./chain').backfill(db);
  if (chained) console.log(`[til] audit chain backfilled for ${chained} existing row(s)`);
} catch (e) {
  console.error('[til] audit chain backfill failed:', e.message);
}

/* One demo login (Demo Store / Demo Operator / PIN 1234). DEMO_LOGIN=off disables it. */
try { require('./demo').ensureDemo(db); } catch (e) { console.error('[til] demo login failed:', e.message); }

module.exports = { db, DB_PATH, MENU_TEMPLATES, BRANDS, SCHEMA_VERSION };
