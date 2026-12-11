'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { makeSalt, hashSecret, nowISO, bizDate } = require('./helpers');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'til.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS premises (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  brand       TEXT NOT NULL,
  city        TEXT,
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT UNIQUE NOT NULL,
  full_name   TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'operator',   -- operator | manager | admin
  premises_id INTEGER REFERENCES premises(id),
  secret_hash TEXT NOT NULL,
  salt        TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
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
  status        TEXT NOT NULL DEFAULT 'open',      -- open | closed
  notes         TEXT
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ref            TEXT UNIQUE NOT NULL,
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
  status         TEXT NOT NULL DEFAULT 'paid',     -- paid | void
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

CREATE INDEX IF NOT EXISTS idx_orders_bizdate  ON orders(biz_date);
CREATE INDEX IF NOT EXISTS idx_orders_premises ON orders(premises_id);
CREATE INDEX IF NOT EXISTS idx_orders_shift    ON orders(shift_id);
CREATE INDEX IF NOT EXISTS idx_items_order     ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_shifts_bizdate  ON shifts(biz_date);
CREATE INDEX IF NOT EXISTS idx_audit_at        ON audit_log(at);
`);

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */

const PREMISES = [
  { code: 'CI-HRE',  name: 'Chicken Inn — Harare CBD',     brand: 'Chicken Inn',  city: 'Harare' },
  { code: 'CI-BUL',  name: 'Chicken Inn — Bulawayo Centre', brand: 'Chicken Inn',  city: 'Bulawayo' },
  { code: 'CS-AVD',  name: 'Chicken Slice — Avondale',      brand: 'Chicken Slice', city: 'Harare' },
  { code: 'PI-BOR',  name: 'Pizza Inn — Borrowdale',        brand: 'Pizza Inn',    city: 'Harare' },
  { code: 'CR-WGT',  name: 'Creamy Inn — Westgate',         brand: 'Creamy Inn',   city: 'Harare' },
  { code: 'BI-MUT',  name: "Baker's Inn — Mutare",          brand: "Baker's Inn",  city: 'Mutare' }
];

const MENUS = {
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

const USERS = [
  { username: 'admin',   full_name: 'Group Administrator', role: 'admin',   premises: null,     secret: 'Admin@123' },
  { username: 'manager', full_name: 'Group Operations Manager', role: 'manager', premises: null,  secret: 'Manager@123' },
  { username: 'ci01',    full_name: 'Tendai Moyo',   role: 'operator', premises: 'CI-HRE', secret: '1234' },
  { username: 'ci02',    full_name: 'Rudo Chikafu',  role: 'operator', premises: 'CI-HRE', secret: '2345' },
  { username: 'ci03',    full_name: 'Sipho Ndlovu',  role: 'operator', premises: 'CI-BUL', secret: '7890' },
  { username: 'cs01',    full_name: 'Nyasha Banda',  role: 'operator', premises: 'CS-AVD', secret: '3456' },
  { username: 'pi01',    full_name: 'Farai Mutasa',  role: 'operator', premises: 'PI-BOR', secret: '4567' },
  { username: 'cr01',    full_name: 'Tanaka Zhou',   role: 'operator', premises: 'CR-WGT', secret: '5678' },
  { username: 'bi01',    full_name: 'Chipo Marufu',  role: 'operator', premises: 'BI-MUT', secret: '6789' }
];

function seed() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM premises').get().c;
  if (count > 0) return;

  const insertPremises = db.prepare(
    'INSERT INTO premises (code, name, brand, city) VALUES (?, ?, ?, ?)'
  );
  const insertMenu = db.prepare(
    'INSERT INTO menu_items (premises_id, category, name, price, sort) VALUES (?, ?, ?, ?, ?)'
  );
  const insertUser = db.prepare(
    'INSERT INTO users (username, full_name, role, premises_id, secret_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const tx = db.transaction(() => {
    const idByCode = {};
    for (const p of PREMISES) {
      const info = insertPremises.run(p.code, p.name, p.brand, p.city);
      idByCode[p.code] = info.lastInsertRowid;
      const menu = MENUS[p.brand] || [];
      menu.forEach((row, i) => {
        insertMenu.run(info.lastInsertRowid, row[0], row[1], row[2], i);
      });
    }
    for (const u of USERS) {
      const salt = makeSalt();
      insertUser.run(
        u.username, u.full_name, u.role,
        u.premises ? idByCode[u.premises] : null,
        hashSecret(u.secret, salt), salt, nowISO()
      );
    }
  });
  tx();
  console.log('[til] seeded premises, menus and users');
}

seed();

module.exports = { db, DB_PATH };
