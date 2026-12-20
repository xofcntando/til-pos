'use strict';
/* Demo login - exactly ONE account, for trying the till without touching real data.
 *
 *   Till sign-in:  premises "Demo Store", staff "Demo Operator", PIN 1234
 *
 * It lives in its own brand + premises (code DEMO) so it never mixes with real
 * stores. Created once, only if missing. Turn it off with DEMO_LOGIN=off, and
 * deactivate/delete the DEMO premises + "demo" user before going live.
 * Override the PIN with DEMO_PIN. */

const { makeSalt, hashSecret, nowISO } = require('./helpers');
const { getVertical } = require('./verticals');

async function ensureDemo(db) {
  if (String(process.env.DEMO_LOGIN || 'on').toLowerCase() === 'off') return;
  if (await db.prepare("SELECT 1 FROM users WHERE username = 'demo'").get()) return;

  const pin = String(process.env.DEMO_PIN || '1234');
  const vertical = getVertical('fastfood');
  const now = nowISO();

  await db.transaction(async () => {
    let brand = await db.prepare("SELECT id, name FROM brands WHERE name = 'Demo Store'").get();
    if (!brand) {
      const r = await db.prepare(
        `INSERT INTO brands (name, business_type, color, tagline, created_at)
         VALUES ('Demo Store','fastfood','#ff7a18','Try the till - demo data only',?)`
      ).run(now);
      brand = { id: r.lastInsertRowid, name: 'Demo Store' };
    }

    let prem = await db.prepare("SELECT id FROM premises WHERE code = 'DEMO'").get();
    if (!prem) {
      const r = await db.prepare(
        `INSERT INTO premises (code, name, brand, city, active, created_at, business_type, currency,
          currency_symbol, tax_rate, tax_inclusive, service_charge_rate, table_count, order_types,
          loyalty_rate, brand_id)
         VALUES ('DEMO','Demo Store',?,?,1,?,'fastfood','USD','$',?,?,?,?,?,1,?)`
      ).run(brand.name, 'Demo', now, vertical.tax_rate, vertical.tax_inclusive ? 1 : 0,
        vertical.service_charge_rate, vertical.table_count, vertical.order_types.join(','), brand.id);
      prem = { id: r.lastInsertRowid };

      const ins = db.prepare(
        `INSERT INTO menu_items (premises_id, category, name, price, sort, sku, cost, stock_qty, low_stock_at, track_stock)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      );
      for (let i = 0; i < vertical.items.length; i++) {
        const row = vertical.items[i];
        const meta = row.length >= 6;
        await ins.run(prem.id, row[0], row[1], row[2], i, meta ? row[5] : null, meta ? row[3] : 0, 0, 5, 0);
      }
    }

    const salt = makeSalt();
    await db.prepare(
      `INSERT INTO users (username, full_name, role, premises_id, secret_hash, salt, active, theme, created_at)
       VALUES ('demo','Demo Operator','operator',?,?,?,1,'midnight',?)`
    ).run(prem.id, hashSecret(pin, salt), salt, now);
  })();

  console.log('[til] demo login ready: Demo Store / Demo Operator / PIN ' + pin + ' (DEMO_LOGIN=off to disable)');
}

module.exports = { ensureDemo };
