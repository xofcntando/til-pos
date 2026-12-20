'use strict';

/* ==================================================================== */
/* TIL database bootstrap (Supabase Postgres)                           */
/*                                                                      */
/* Connection + async compatibility shim live in server/pgdb.js.        */
/* SQL schema lives in supabase/migrations/ and is applied idempotently  */
/* on boot (tracked in schema_migrations).                              */
/* ==================================================================== */

const { makePool, makeDb, runMigrations } = require('./pgdb');
const { makeSalt, hashSecret, nowISO } = require('./helpers');

const SCHEMA_VERSION = 6;

const pool = makePool();
const db = makeDb(pool);

/* ------------------------------------------------------------------ */
/* Brand menu templates — applied when a brand/premises is created.     */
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

const DEFAULT_COLORS = {
  'Chicken Inn': '#e4002b',
  'Chicken Slice': '#f5a300',
  'Pizza Inn': '#c8102e',
  'Creamy Inn': '#2f9bd8',
  "Baker's Inn": '#8a5a2b'
};

/* ------------------------------------------------------------------ */
/* Seed: the one and only administrator. No premises, no demo stores.  */
/* ------------------------------------------------------------------ */

async function seed() {
  const admins = (await db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get()).c;
  if (Number(admins) > 0) return;

  const username = process.env.ADMIN_USER || 'Ntando';
  const secret = process.env.ADMIN_PASS || 'mods';
  const salt = makeSalt();

  await db.prepare(
    `INSERT INTO users (username, full_name, role, premises_id, secret_hash, salt, active, theme, created_at)
     VALUES (?,?,?,?,?,?,1,'midnight',?)`
  ).run(username, 'Ntando', 'admin', null, hashSecret(secret, salt), salt, nowISO());

  console.log(`[til] created administrator "${username}"`);
}

/* Former schema4 seed: the five original brands become editable rows once,
   and any legacy premises.brand text gets a matching brand row. */
async function ensureBrands() {
  const { BRAND_VERTICAL } = require('./verticals');
  const count = Number((await db.prepare('SELECT COUNT(*) AS c FROM brands').get()).c);
  if (count === 0) {
    for (const [name, rows] of Object.entries(MENU_TEMPLATES)) {
      const info = await db.prepare(
        `INSERT INTO brands (name, business_type, color, tagline, created_at)
         VALUES (?,?,?,?,?)`
      ).run(name, BRAND_VERTICAL[name] || 'fastfood', DEFAULT_COLORS[name] || '#ff7a18', null, nowISO());
      const brandId = info.lastInsertRowid;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        await db.prepare(
          `INSERT INTO brand_items (brand_id, category, name, price, cost, sort)
           VALUES (?,?,?,?,0,?)`
        ).run(brandId, r[0], r[1], r[2], i);
      }
    }
  }

  const missing = await db.prepare(
    'SELECT DISTINCT brand, business_type FROM premises WHERE brand_id IS NULL'
  ).all();
  for (const p of missing) {
    if (!p.brand) continue;
    await db.prepare(
      `INSERT INTO brands (name, business_type, color, created_at) VALUES (?,?,?,?)
       ON CONFLICT DO NOTHING`
    ).run(p.brand, p.business_type || 'fastfood', '#ff7a18', nowISO());
  }
  await db.prepare(
    `UPDATE premises SET brand_id = (SELECT b.id FROM brands b WHERE LOWER(b.name) = LOWER(premises.brand))
     WHERE brand_id IS NULL`
  ).run();
}

async function seedFxRates() {
  await db.prepare(
    "INSERT INTO fx_rates (currency, rate, updated_at, updated_by) VALUES ('ZIG', 30, ?, 'default') ON CONFLICT (currency) DO NOTHING"
  ).run(nowISO());
  await db.prepare(
    "INSERT INTO fx_rates (currency, rate, updated_at, updated_by) VALUES ('ZAR', ?, ?, 'default') ON CONFLICT (currency) DO NOTHING"
  ).run(100 / 5.8, nowISO());
}

async function initDB() {
  const ran = await runMigrations(pool);
  if (ran.length) console.log(`[til] database ready (applied ${ran.length} migration(s))`);

  await seed();
  await ensureBrands();
  await seedFxRates();

  /* Rows written before v6 have no chain hash. Chain them now, in id order,
     so /api/compliance/audit-verify can vouch for the whole history. */
  try {
    const chained = await require('./chain').backfill(db);
    if (chained) console.log(`[til] audit chain backfilled for ${chained} existing row(s)`);
  } catch (e) {
    console.error('[til] audit chain backfill failed:', e.message);
  }

  /* One demo login (Demo Store / Demo Operator / PIN 1234). DEMO_LOGIN=off disables it. */
  try { await require('./demo').ensureDemo(db); } catch (e) { console.error('[til] demo login failed:', e.message); }
}

module.exports = { db, pool, initDB, MENU_TEMPLATES, BRANDS, SCHEMA_VERSION };
