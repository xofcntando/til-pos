'use strict';

/* ==================================================================== */
/* TIL v4 API                                                           */
/*                                                                      */
/*   Brands      - written by administrators: name, colour, receipt     */
/*                 style and the starter menu a new premises receives.  */
/*   Turnover    - day / week / month / year / custom, per premises or  */
/*                 brand, VAT-aware, with targets and a run-rate.       */
/*   Expenses    - money going out, feeding a profit & loss view.       */
/*   Backup      - administrator-only consistent database download.     */
/*                                                                      */
/* Same isolation rules as v2/v3: managers never see another premises.  */
/* ==================================================================== */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { VERTICAL_KEYS } = require('./verticals');
const { cleanColor, contrastText } = require('./helpers');

const RECEIPT_STYLES = ['bold', 'classic', 'minimal'];
const INVOICE_STYLES = ['modern', 'classic', 'minimal', 'bold', 'elegant'];
const EXPENSE_CATEGORIES = [
  'Stock purchases', 'Wages & salaries', 'Rent', 'Utilities', 'Fuel & transport',
  'Maintenance', 'Marketing', 'Packaging', 'Licences & fees', 'Bank charges', 'Other'
];
const EXPENSE_METHODS = ['cash', 'card', 'mobile', 'transfer'];

/* ------------------------------ date maths ------------------------------ */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
}

function monthStart(iso) { return iso.slice(0, 7) + '-01'; }

function monthEnd(iso) {
  const d = new Date(iso.slice(0, 7) + '-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

function addMonths(iso, n) {
  const d = new Date(iso.slice(0, 7) + '-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `iso`. */
function weekStart(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}

/**
 * Resolve a period request into { from, to, prevFrom, prevTo, label }.
 * period: day | week | month | year | custom
 */
function resolvePeriod(q, today) {
  const period = ['day', 'week', 'month', 'year', 'custom'].includes(q.period) ? q.period : 'month';
  const anchor = ISO.test(q.date || '') ? q.date : today;
  let from;
  let to;
  let prevFrom;
  let prevTo;

  if (period === 'day') {
    from = to = anchor;
    prevFrom = prevTo = addDays(anchor, -1);
  } else if (period === 'week') {
    from = weekStart(anchor);
    to = addDays(from, 6);
    prevFrom = addDays(from, -7);
    prevTo = addDays(from, -1);
  } else if (period === 'year') {
    from = anchor.slice(0, 4) + '-01-01';
    to = anchor.slice(0, 4) + '-12-31';
    const py = String(Number(anchor.slice(0, 4)) - 1);
    prevFrom = py + '-01-01';
    prevTo = py + '-12-31';
  } else if (period === 'custom' && ISO.test(q.from || '') && ISO.test(q.to || '')) {
    from = q.from;
    to = q.to;
    if (to < from) [from, to] = [to, from];
    const span = daysBetween(from, to) + 1;
    prevTo = addDays(from, -1);
    prevFrom = addDays(prevTo, -(span - 1));
  } else {
    from = monthStart(anchor);
    to = monthEnd(anchor);
    prevFrom = addMonths(from, -1);
    prevTo = monthEnd(prevFrom);
  }
  return { period: period === 'custom' && !ISO.test(q.from || '') ? 'month' : period, from, to, prevFrom, prevTo };
}

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const pctChange = (cur, prev) => (prev ? r2(((cur - prev) / Math.abs(prev)) * 100) : null);

module.exports = function register(app, ctx) {
  const {
    db, requireAuth, requireBackOffice, requireAdmin, scopeOf, audit, fail, money, bizDate, nowISO
  } = ctx;

  /* ================================================================ */
  /* BRANDS                                                            */
  /* ================================================================ */

  async function brandView(b) {
    return {
      ...b,
      text_color: contrastText(b.color),
      premises_count: (await db.prepare('SELECT COUNT(*) AS c FROM premises WHERE brand_id = ?').get(b.id)).c,
      item_count: (await db.prepare('SELECT COUNT(*) AS c FROM brand_items WHERE brand_id = ?').get(b.id)).c
    };
  }

  // Public: what the login screen shows. Only active brands that have a live premises.
  app.get('/api/brands', async (req, res) => {
    const rows = await db.prepare(
      `SELECT b.id, b.name, b.color, b.tagline, b.logo FROM brands b
       WHERE b.active = 1 AND EXISTS (SELECT 1 FROM premises p WHERE p.brand_id = b.id AND p.active = 1)
       ORDER BY b.name`).all();
    res.json(rows);
  });

  app.get('/api/manage/brands', requireBackOffice, async (req, res) => {
    const all = req.query.all === '1' && req.user.role === 'admin';
    const rows = await db.prepare(`SELECT * FROM brands ${all ? '' : 'WHERE active = 1'} ORDER BY name`).all();
    res.json(await Promise.all(rows.map((b) => brandView(b))));
  });

  function readBrandBody(b, existing) {
    const name = b.name !== undefined ? String(b.name).trim() : existing.name;
    if (!name) return { error: 'Brand name is required' };
    if (name.length > 60) return { error: 'Brand name is too long (60 characters max)' };
    const vt = b.business_type !== undefined ? String(b.business_type) : existing.business_type;
    if (!VERTICAL_KEYS.includes(vt)) return { error: 'Choose a valid business type' };
    const style = b.receipt_style !== undefined ? String(b.receipt_style) : existing.receipt_style;
    if (!RECEIPT_STYLES.includes(style)) return { error: 'Receipt style must be bold, classic or minimal' };
    const istyle = b.invoice_style !== undefined ? String(b.invoice_style) : (existing.invoice_style || 'modern');
    if (!INVOICE_STYLES.includes(istyle)) return { error: 'Invoice style must be modern, classic, minimal, bold or elegant' };
    const text = (v, cur, max) => (v === undefined ? cur : (String(v).trim().slice(0, max) || null));
    // Logo: a small image sent as a data URI (png / jpeg / webp / svg). '' clears it.
    let logo = existing.logo || null;
    if (b.logo !== undefined) {
      if (!b.logo) logo = null;
      else if (typeof b.logo === 'string' && b.logo.length <= 180000
        && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(b.logo)) logo = b.logo;
      else return { error: 'Logo must be a PNG, JPEG, WebP or SVG image under about 130 KB' };
    }
    return {
      logo,
      name,
      business_type: vt,
      color: b.color !== undefined ? cleanColor(b.color, existing.color) : existing.color,
      tagline: text(b.tagline, existing.tagline, 80),
      receipt_style: style,
      invoice_style: istyle,
      receipt_footer: text(b.receipt_footer, existing.receipt_footer, 300),
      active: b.active !== undefined ? (b.active ? 1 : 0) : existing.active
    };
  }

  const BLANK_BRAND = {
    name: '', business_type: 'fastfood', color: '#ff7a18', tagline: null,
    receipt_style: 'bold', invoice_style: 'modern', receipt_footer: null, active: 1
  };

  app.post('/api/manage/brands', requireAdmin, async (req, res) => {
    const v = readBrandBody(req.body || {}, BLANK_BRAND);
    if (v.error) return fail(res, 400, v.error);
    if (await db.prepare('SELECT id FROM brands WHERE LOWER(name) = LOWER(?)').get(v.name)) {
      return fail(res, 409, 'A brand with that name already exists');
    }
    const id = (await db.prepare(
      `INSERT INTO brands (name, business_type, color, tagline, receipt_style, receipt_footer,
        active, created_by, created_at, logo, invoice_style) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(v.name, v.business_type, v.color, v.tagline, v.receipt_style, v.receipt_footer,
      v.active, req.user.id, nowISO(), v.logo, v.invoice_style)).lastInsertRowid;

    // Optional starter menu written together with the brand.
    if (Array.isArray(req.body.items) && req.body.items.length) {
      await insertItems(id, req.body.items);
    }
    await audit(req.user, 'BRAND_CREATE', v.name, undefined, null);
    res.json({ brand: await brandView(await db.prepare('SELECT * FROM brands WHERE id = ?').get(id)) });
  });

  app.patch('/api/manage/brands/:id', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const cur = await db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
    if (!cur) return fail(res, 404, 'Brand not found');
    const v = readBrandBody(req.body || {}, cur);
    if (v.error) return fail(res, 400, v.error);
    const dupe = await db.prepare('SELECT id FROM brands WHERE LOWER(name) = LOWER(?) AND id != ?').get(v.name, id);
    if (dupe) return fail(res, 409, 'A brand with that name already exists');

    await db.transaction(async () => {
      await db.prepare(
        `UPDATE brands SET name=?, business_type=?, color=?, tagline=?, receipt_style=?,
          receipt_footer=?, active=?, updated_at=?, logo=?, invoice_style=? WHERE id=?`
      ).run(v.name, v.business_type, v.color, v.tagline, v.receipt_style, v.receipt_footer,
        v.active, nowISO(), v.logo, v.invoice_style, id);
      // premises.brand is a denormalised label kept in step with the brand row.
      await db.prepare('UPDATE premises SET brand = ? WHERE brand_id = ?').run(v.name, id);
    })();
    await audit(req.user, 'BRAND_UPDATE', v.name === cur.name ? v.name : `${cur.name} -> ${v.name}`, undefined, null);
    res.json({ brand: await brandView(await db.prepare('SELECT * FROM brands WHERE id = ?').get(id)) });
  });

  app.delete('/api/manage/brands/:id', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const cur = await db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
    if (!cur) return fail(res, 404, 'Brand not found');
    const used = (await db.prepare('SELECT COUNT(*) AS c FROM premises WHERE brand_id = ?').get(id)).c;
    if (used > 0) {
      return fail(res, 409, `${used} premises still use this brand. Move them to another brand, or deactivate it instead.`);
    }
    await db.prepare('DELETE FROM brands WHERE id = ?').run(id);
    await audit(req.user, 'BRAND_DELETE', cur.name, undefined, null);
    res.json({ ok: true });
  });

  /* ---------------------------- brand menu --------------------------- */

  function cleanItem(r) {
    const category = String(r.category || '').trim().slice(0, 40);
    const name = String(r.name || '').trim().slice(0, 80);
    const price = Number(r.price);
    const cost = r.cost === undefined || r.cost === '' || r.cost === null ? 0 : Number(r.cost);
    if (!category || !name) return { error: 'Category and item name are required' };
    if (!Number.isFinite(price) || price < 0) return { error: `Invalid price for "${name}"` };
    if (!Number.isFinite(cost) || cost < 0) return { error: `Invalid cost for "${name}"` };
    return { category, name, price: money(price), cost: money(cost) };
  }

  async function insertItems(brandId, items) {
    const clean = items.map(cleanItem);
    const bad = clean.find((c) => c.error);
    if (bad) throw Object.assign(new Error(bad.error), { status: 400 });
    let sort = (await db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM brand_items WHERE brand_id = ?').get(brandId)).m;
    const ins = db.prepare(
      'INSERT INTO brand_items (brand_id, category, name, price, cost, sort) VALUES (?,?,?,?,?,?)');
    await db.transaction(async () => {
      for (const c of clean) {
        await ins.run(brandId, c.category, c.name, c.price, c.cost, ++sort);
      }
    })();
    return clean.length;
  }

  app.get('/api/manage/brands/:id/items', requireBackOffice, async (req, res) => {
    const id = Number(req.params.id);
    if (!await db.prepare('SELECT id FROM brands WHERE id = ?').get(id)) return fail(res, 404, 'Brand not found');
    res.json(await db.prepare('SELECT * FROM brand_items WHERE brand_id = ? ORDER BY category, sort, id').all(id));
  });

  app.post('/api/manage/brands/:id/items', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const brand = await db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
    if (!brand) return fail(res, 404, 'Brand not found');
    const list = Array.isArray(req.body && req.body.items) ? req.body.items : [req.body];
    try {
      const n = await insertItems(id, list);
      await audit(req.user, 'BRAND_MENU_ADD', `${brand.name}: ${n} item(s)`, undefined, null);
      res.json({ added: n });
    } catch (e) {
      fail(res, e.status || 500, e.message);
    }
  });

  app.patch('/api/manage/brands/:id/items/:itemId', requireAdmin, async (req, res) => {
    const it = await db.prepare('SELECT * FROM brand_items WHERE id = ? AND brand_id = ?')
      .get(Number(req.params.itemId), Number(req.params.id));
    if (!it) return fail(res, 404, 'Item not found');
    const merged = { ...it, ...(req.body || {}) };
    const c = cleanItem(merged);
    if (c.error) return fail(res, 400, c.error);
    await db.prepare('UPDATE brand_items SET category=?, name=?, price=?, cost=? WHERE id=?')
      .run(c.category, c.name, c.price, c.cost, it.id);
    res.json({ item: await db.prepare('SELECT * FROM brand_items WHERE id = ?').get(it.id) });
  });

  app.delete('/api/manage/brands/:id/items/:itemId', requireAdmin, async (req, res) => {
    const info = await db.prepare('DELETE FROM brand_items WHERE id = ? AND brand_id = ?')
      .run(Number(req.params.itemId), Number(req.params.id));
    if (!info.changes) return fail(res, 404, 'Item not found');
    res.json({ ok: true });
  });

  /** Copy any brand menu items a premises is missing onto its till menu. Never overwrites. */
  app.post('/api/manage/brands/:id/sync', requireAdmin, async (req, res) => {
    const brand = await db.prepare('SELECT * FROM brands WHERE id = ?').get(Number(req.params.id));
    if (!brand) return fail(res, 404, 'Brand not found');
    const targets = req.body && req.body.premises_id
      ? await db.prepare('SELECT * FROM premises WHERE id = ? AND brand_id = ?').all(Number(req.body.premises_id), brand.id)
      : await db.prepare('SELECT * FROM premises WHERE brand_id = ?').all(brand.id);
    if (!targets.length) return fail(res, 404, 'No matching premises use this brand');

    const items = await db.prepare('SELECT * FROM brand_items WHERE brand_id = ? ORDER BY sort, id').all(brand.id);
    const exists = db.prepare(
      'SELECT id FROM menu_items WHERE premises_id = ? AND LOWER(category) = LOWER(?) AND LOWER(name) = LOWER(?)');
    const ins = db.prepare(
      'INSERT INTO menu_items (premises_id, category, name, price, cost, sort) VALUES (?,?,?,?,?,?)');
    let added = 0;
    await db.transaction(async () => {
      for (const p of targets) {
        let sort = (await db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM menu_items WHERE premises_id = ?').get(p.id)).m;
        for (const it of items) {
          if (await exists.get(p.id, it.category, it.name)) continue;
          await ins.run(p.id, it.category, it.name, it.price, it.cost, ++sort);
          added++;
        }
      }
    })();
    await audit(req.user, 'BRAND_MENU_SYNC', `${brand.name}: ${added} item(s) to ${targets.length} premises`, undefined, null);
    res.json({ added, premises: targets.length });
  });

  /* ================================================================ */
  /* TURNOVER                                                          */
  /* ================================================================ */

  /** Which premises ids a request may look at. */
  async function premisesScope(req) {
    const user = req.user;
    if (user.role !== 'admin') return [Number(user.premises_id)];
    const q = req.query;
    if (Number(q.premises_id) > 0) return [Number(q.premises_id)];
    if (Number(q.brand_id) > 0) {
      return (await db.prepare('SELECT id FROM premises WHERE brand_id = ?').all(Number(q.brand_id))).map((r) => r.id);
    }
    return (await db.prepare('SELECT id FROM premises').all()).map((r) => r.id);
  }

  const inList = (ids) => (ids.length ? ids.map(() => '?').join(',') : 'NULL');
  const currencyBreakdown = async (ids, from, to) => {
    if (!ids.length) return [];
    try {
      return await db.prepare(
        `SELECT op.method, COALESCE(op.currency,'USD') AS currency, COUNT(*) AS n,
                COALESCE(SUM(op.orig_amount), SUM(op.amount)) AS orig, SUM(op.amount) AS usd
         FROM order_payments op JOIN orders o ON o.id = op.order_id
         WHERE o.premises_id IN (${inList(ids)}) AND o.biz_date BETWEEN ? AND ? AND o.status != 'void'
         GROUP BY op.method, COALESCE(op.currency,'USD') ORDER BY usd DESC`).all(...ids, from, to);
    } catch (e) { return []; }
  };

  /* Orders that count toward turnover: everything except voids.        */
  /* Refunds are netted off; VAT is netted off in proportion.           */
  const SUMS = `
    COUNT(*) AS orders,
    COALESCE(SUM(total), 0) AS gross,
    COALESCE(SUM(refunded), 0) AS refunds,
    COALESCE(SUM(discount), 0) AS discounts,
    COALESCE(SUM(service_charge), 0) AS service,
    COALESCE(SUM(delivery_fee), 0) AS delivery,
    COALESCE(SUM(tax_amount), 0) AS tax,
    COALESCE(SUM(CASE WHEN total > 0 THEN tax_amount * refunded / total ELSE 0 END), 0) AS tax_refunded,
    COALESCE(SUM(cost_total), 0) AS cost`;

  function shape(r, voids) {
    const netReceipts = r2(r.gross - r.refunds);
    const vat = r2(r.tax - r.tax_refunded);
    const exVat = r2(netReceipts - vat);
    return {
      orders: r.orders,
      gross: r2(r.gross),
      refunds: r2(r.refunds),
      net_receipts: netReceipts,            // turnover including VAT, after refunds
      vat,
      turnover: exVat,                      // headline: turnover excluding VAT, after refunds
      discounts: r2(r.discounts),
      service: r2(r.service),
      delivery: r2(r.delivery),
      cost: r2(r.cost),
      gross_profit: r2(exVat - r.cost),
      avg_ticket: r.orders ? r2(netReceipts / r.orders) : 0,
      voids: voids ? voids.n : 0,
      voided_value: voids ? r2(voids.amount) : 0
    };
  }

  async function totals(ids, from, to) {
    if (!ids.length) return shape({ orders: 0, gross: 0, refunds: 0, discounts: 0, service: 0, delivery: 0, tax: 0, tax_refunded: 0, cost: 0 });
    const row = await db.prepare(
      `SELECT ${SUMS} FROM orders WHERE premises_id IN (${inList(ids)})
       AND biz_date BETWEEN ? AND ? AND status != 'void'`).get(...ids, from, to);
    const v = await db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM orders
       WHERE premises_id IN (${inList(ids)}) AND biz_date BETWEEN ? AND ? AND status = 'void'`).get(...ids, from, to);
    return shape(row, v);
  }

  async function targetFor(ids, from, to) {
    if (!ids.length) return 0;
    const m1 = from.slice(0, 7);
    const m2 = to.slice(0, 7);
    return r2((await db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS a FROM turnover_targets
       WHERE premises_id IN (${inList(ids)}) AND month BETWEEN ? AND ?`).get(...ids, m1, m2)).a);
  }

  app.get('/api/turnover', requireBackOffice, async (req, res) => {
    const today = bizDate();
    const pr = resolvePeriod(req.query, today);
    const ids = await premisesScope(req);

    const current = await totals(ids, pr.from, pr.to);
    const previous = await totals(ids, pr.prevFrom, pr.prevTo);

    const spanDays = daysBetween(pr.from, pr.to) + 1;
    const byMonth = req.query.group === 'month' || (req.query.group !== 'day' && spanDays > 62);
    const bucket = byMonth ? 'substr(biz_date,1,7)' : 'biz_date';

    const rows = ids.length ? await db.prepare(
      `SELECT ${bucket} AS bucket, ${SUMS} FROM orders
       WHERE premises_id IN (${inList(ids)}) AND biz_date BETWEEN ? AND ? AND status != 'void'
       GROUP BY bucket ORDER BY bucket`).all(...ids, pr.from, pr.to) : [];
    const have = new Map(rows.map((r) => [r.bucket, shape(r)]));
    const series = [];
    if (byMonth) {
      for (let m = monthStart(pr.from); m <= pr.to; m = addMonths(m, 1)) {
        const k = m.slice(0, 7);
        series.push({ bucket: k, ...(have.get(k) || shape({ orders: 0, gross: 0, refunds: 0, discounts: 0, service: 0, delivery: 0, tax: 0, tax_refunded: 0, cost: 0 })) });
      }
    } else {
      for (let d = pr.from; d <= pr.to; d = addDays(d, 1)) {
        series.push({ bucket: d, ...(have.get(d) || shape({ orders: 0, gross: 0, refunds: 0, discounts: 0, service: 0, delivery: 0, tax: 0, tax_refunded: 0, cost: 0 })) });
      }
    }

    // Per premises, with the monthly target where one is set.
    const byPremises = ids.length ? await Promise.all((await db.prepare(
      `SELECT p.id, p.code, p.name, p.brand, p.currency_symbol, ${SUMS.replace(/\b(total|refunded|discount|service_charge|delivery_fee|tax_amount|cost_total)\b/g, 'o.$1')}
       FROM premises p LEFT JOIN orders o ON o.premises_id = p.id AND o.biz_date BETWEEN ? AND ? AND o.status != 'void'
       WHERE p.id IN (${inList(ids)}) GROUP BY p.id ORDER BY p.name`).all(pr.from, pr.to, ...ids))
      .map(async (r) => {
        const t = shape({ ...r, orders: r.orders || 0 });
        const target = await targetFor([r.id], pr.from, pr.to);
        return { id: r.id, code: r.code, name: r.name, brand: r.brand, ...t,
          target, target_pct: target ? r2((t.turnover / target) * 100) : null,
          share: current.turnover ? r2((t.turnover / current.turnover) * 100) : 0 };
      })) : [];

    // Per brand (administrators see the whole group split by brand).
    const brandMap = new Map();
    for (const p of byPremises) {
      const k = p.brand || '-';
      const b = brandMap.get(k) || { brand: k, premises: 0, orders: 0, turnover: 0, net_receipts: 0, vat: 0 };
      b.premises += 1; b.orders += p.orders; b.turnover = r2(b.turnover + p.turnover);
      b.net_receipts = r2(b.net_receipts + p.net_receipts); b.vat = r2(b.vat + p.vat);
      brandMap.set(k, b);
    }
    const byBrand = [...brandMap.values()].sort((a, b) => b.turnover - a.turnover);

    const mix = async (col) => ids.length ? await db.prepare(
      `SELECT ${col} AS label, COUNT(*) AS orders, COALESCE(SUM(total - refunded),0) AS amount FROM orders
       WHERE premises_id IN (${inList(ids)}) AND biz_date BETWEEN ? AND ? AND status != 'void'
       GROUP BY ${col} ORDER BY amount DESC`).all(...ids, pr.from, pr.to) : [];

    // Run-rate for a period that is still running.
    let projection = null;
    if (today >= pr.from && today <= pr.to && spanDays > 1) {
      const elapsed = daysBetween(pr.from, today) + 1;
      projection = {
        elapsed_days: elapsed,
        total_days: spanDays,
        daily_average: r2(current.turnover / elapsed),
        projected_turnover: r2((current.turnover / elapsed) * spanDays)
      };
    }

    const target = await targetFor(ids, pr.from, pr.to);
    const sym = ids.length === 1
      ? (await db.prepare('SELECT currency_symbol FROM premises WHERE id = ?').get(ids[0]) || {}).currency_symbol || '$'
      : '$';

    res.json({
      currencies: await currencyBreakdown(ids, pr.from, pr.to),
      period: pr.period, from: pr.from, to: pr.to,
      previous: { from: pr.prevFrom, to: pr.prevTo, ...previous },
      current,
      change: {
        turnover: pctChange(current.turnover, previous.turnover),
        orders: pctChange(current.orders, previous.orders),
        avg_ticket: pctChange(current.avg_ticket, previous.avg_ticket)
      },
      target: { amount: target, pct: target ? r2((current.turnover / target) * 100) : null },
      projection,
      granularity: byMonth ? 'month' : 'day',
      series,
      by_premises: byPremises,
      by_brand: byBrand,
      by_payment: await mix('payment_method'),
      by_order_type: await mix('order_type'),
      scope: req.user.role === 'admin' ? (ids.length === 1 ? 'premises' : 'group') : 'premises',
      currency_symbol: sym,
      today
    });
  });

  app.get('/api/turnover/export.csv', requireBackOffice, async (req, res) => {
    const pr = resolvePeriod(req.query, bizDate());
    const ids = await premisesScope(req);
    const rows = ids.length ? await db.prepare(
      `SELECT o.biz_date, p.code, p.name, p.brand, ${SUMS.replace(/\b(total|refunded|discount|service_charge|delivery_fee|tax_amount|cost_total)\b/g, 'o.$1')}
       FROM orders o JOIN premises p ON p.id = o.premises_id
       WHERE o.premises_id IN (${inList(ids)}) AND o.biz_date BETWEEN ? AND ? AND o.status != 'void'
       GROUP BY o.biz_date, p.id ORDER BY o.biz_date, p.name`).all(...ids, pr.from, pr.to) : [];
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const out = ['Date,Code,Premises,Brand,Orders,Gross,Refunds,Net receipts,VAT,Turnover ex VAT,Discounts,Cost of sales'];
    for (const r of rows) {
      const s = shape(r);
      out.push([r.biz_date, q(r.code), q(r.name), q(r.brand), s.orders, s.gross.toFixed(2),
        s.refunds.toFixed(2), s.net_receipts.toFixed(2), s.vat.toFixed(2), s.turnover.toFixed(2),
        s.discounts.toFixed(2), s.cost.toFixed(2)].join(','));
    }
    await audit(req.user, 'TURNOVER_EXPORT', `${pr.from}..${pr.to}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="til-turnover-${pr.from}_${pr.to}.csv"`);
    res.send(out.join('\n'));
  });

  /* ------------------------------ targets ---------------------------- */

  app.get('/api/turnover/targets', requireBackOffice, async (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : bizDate().slice(0, 7);
    const ids = await premisesScope(req);
    const rows = ids.length ? await db.prepare(
      `SELECT p.id AS premises_id, p.code, p.name, COALESCE(t.amount, 0) AS amount
       FROM premises p LEFT JOIN turnover_targets t ON t.premises_id = p.id AND t.month = ?
       WHERE p.id IN (${inList(ids)}) ORDER BY p.name`).all(month, ...ids) : [];
    res.json({ month, targets: rows });
  });

  app.put('/api/turnover/targets', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const pid = Number(b.premises_id);
    const month = String(b.month || '');
    const amount = Number(b.amount);
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 400, 'Month must look like 2026-12');
    if (!Number.isFinite(amount) || amount < 0) return fail(res, 400, 'Target must be zero or more');
    if (req.user.role !== 'admin' && Number(req.user.premises_id) !== pid) {
      return fail(res, 403, 'You can only set targets for your own premises');
    }
    if (!await db.prepare('SELECT id FROM premises WHERE id = ?').get(pid)) return fail(res, 404, 'Premises not found');
    if (amount === 0) {
      await db.prepare('DELETE FROM turnover_targets WHERE premises_id = ? AND month = ?').run(pid, month);
    } else {
      await db.prepare(
        `INSERT INTO turnover_targets (premises_id, month, amount, updated_by, updated_at)
         VALUES (?,?,?,?,?)
         ON CONFLICT (premises_id, month) DO UPDATE SET amount = excluded.amount,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).run(pid, month, money(amount), req.user.id, nowISO());
    }
    await audit(req.user, 'TARGET_SET', `${month} target ${money(amount).toFixed(2)}`, money(amount), pid);
    res.json({ ok: true });
  });

  /* ================================================================ */
  /* EXPENSES + PROFIT & LOSS                                          */
  /* ================================================================ */

  app.get('/api/expenses/meta', requireBackOffice, (req, res) => {
    res.json({ categories: EXPENSE_CATEGORIES, methods: EXPENSE_METHODS });
  });

  app.get('/api/expenses', requireBackOffice, async (req, res) => {
    const pr = resolvePeriod(req.query, bizDate());
    const ids = await premisesScope(req);
    const rows = ids.length ? await db.prepare(
      `SELECT e.*, p.code AS premises_code, p.name AS premises_name, u.full_name AS by_name
       FROM expenses e JOIN premises p ON p.id = e.premises_id LEFT JOIN users u ON u.id = e.created_by
       WHERE e.premises_id IN (${inList(ids)}) AND e.biz_date BETWEEN ? AND ? AND e.voided = 0
       ORDER BY e.biz_date DESC, e.id DESC LIMIT 1000`).all(...ids, pr.from, pr.to) : [];
    const byCategory = {};
    rows.forEach((r) => { byCategory[r.category] = r2((byCategory[r.category] || 0) + r.amount); });
    res.json({
      from: pr.from, to: pr.to, expenses: rows,
      total: r2(rows.reduce((s, r) => s + r.amount, 0)),
      by_category: Object.entries(byCategory).map(([label, amount]) => ({ label, amount }))
        .sort((a, b) => b.amount - a.amount)
    });
  });

  async function readExpense(b, user, existing) {
    const merged = { ...(existing || {}), ...b };
    const amount = Number(merged.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { error: 'Amount must be greater than zero' };
    const category = String(merged.category || '').trim().slice(0, 40);
    if (!category) return { error: 'Choose a category' };
    const date = ISO.test(merged.biz_date || '') ? merged.biz_date : bizDate();
    if (date > addDays(bizDate(), 1)) return { error: 'Expense date cannot be in the future' };
    const pid = user.role === 'admin' ? Number(merged.premises_id) : Number(user.premises_id);
    if (!pid || !await db.prepare('SELECT id FROM premises WHERE id = ?').get(pid)) return { error: 'Choose a premises' };
    return {
      premises_id: pid, biz_date: date, category,
      supplier: String(merged.supplier || '').trim().slice(0, 80) || null,
      description: String(merged.description || '').trim().slice(0, 200) || null,
      amount: money(amount),
      payment_method: EXPENSE_METHODS.includes(merged.payment_method) ? merged.payment_method : 'cash',
      reference: String(merged.reference || '').trim().slice(0, 60) || null
    };
  }

  app.post('/api/expenses', requireBackOffice, async (req, res) => {
    const v = await readExpense(req.body || {}, req.user);
    if (v.error) return fail(res, 400, v.error);
    const id = (await db.prepare(
      `INSERT INTO expenses (premises_id, biz_date, category, supplier, description, amount,
        payment_method, reference, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(v.premises_id, v.biz_date, v.category, v.supplier, v.description, v.amount,
      v.payment_method, v.reference, req.user.id, nowISO())).lastInsertRowid;
    await audit(req.user, 'EXPENSE_ADD', `${v.category} ${v.amount.toFixed(2)}${v.supplier ? ' - ' + v.supplier : ''}`, v.amount, v.premises_id);
    res.json({ expense: await db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) });
  });

  async function loadOwned(req, res) {
    const e = await db.prepare('SELECT * FROM expenses WHERE id = ? AND voided = 0').get(Number(req.params.id));
    if (!e) { fail(res, 404, 'Expense not found'); return null; }
    if (scopeOf(req.user) !== null && Number(e.premises_id) !== Number(req.user.premises_id)) {
      fail(res, 403, 'That expense belongs to another premises');
      return null;
    }
    return e;
  }

  app.patch('/api/expenses/:id', requireBackOffice, async (req, res) => {
    const e = await loadOwned(req, res);
    if (!e) return;
    const v = await readExpense(req.body || {}, req.user, e);
    if (v.error) return fail(res, 400, v.error);
    await db.prepare(
      `UPDATE expenses SET premises_id=?, biz_date=?, category=?, supplier=?, description=?, amount=?,
        payment_method=?, reference=? WHERE id=?`
    ).run(v.premises_id, v.biz_date, v.category, v.supplier, v.description, v.amount,
      v.payment_method, v.reference, e.id);
    await audit(req.user, 'EXPENSE_EDIT', `#${e.id} ${v.category} ${v.amount.toFixed(2)}`, v.amount, v.premises_id);
    res.json({ expense: await db.prepare('SELECT * FROM expenses WHERE id = ?').get(e.id) });
  });

  // Soft delete: the row stays for the audit trail but stops counting.
  app.delete('/api/expenses/:id', requireBackOffice, async (req, res) => {
    const e = await loadOwned(req, res);
    if (!e) return;
    await db.prepare('UPDATE expenses SET voided = 1 WHERE id = ?').run(e.id);
    await audit(req.user, 'EXPENSE_VOID', `#${e.id} ${e.category} ${Number(e.amount).toFixed(2)}`, e.amount, e.premises_id);
    res.json({ ok: true });
  });

  app.get('/api/profit-loss', requireBackOffice, async (req, res) => {
    const pr = resolvePeriod(req.query, bizDate());
    const ids = await premisesScope(req);
    const t = await totals(ids, pr.from, pr.to);
    const prev = await totals(ids, pr.prevFrom, pr.prevTo);
    const exp = async (from, to) => ids.length ? (await db.prepare(
      `SELECT COALESCE(SUM(amount),0) AS a FROM expenses
       WHERE premises_id IN (${inList(ids)}) AND biz_date BETWEEN ? AND ? AND voided = 0`).get(...ids, from, to)).a : 0;
    const expenses = r2(await exp(pr.from, pr.to));
    const prevExpenses = r2(await exp(pr.prevFrom, pr.prevTo));
    const byCategory = ids.length ? await db.prepare(
      `SELECT category AS label, SUM(amount) AS amount FROM expenses
       WHERE premises_id IN (${inList(ids)}) AND biz_date BETWEEN ? AND ? AND voided = 0
       GROUP BY category ORDER BY amount DESC`).all(...ids, pr.from, pr.to) : [];

    const profit = r2(t.gross_profit - expenses);
    const prevProfit = r2(prev.gross_profit - prevExpenses);
    res.json({
      currencies: await currencyBreakdown(await premisesScope(req), pr.from, pr.to),
      period: pr.period, from: pr.from, to: pr.to,
      turnover: t.turnover, cost_of_sales: t.cost, gross_profit: t.gross_profit,
      gross_margin_pct: t.turnover ? r2((t.gross_profit / t.turnover) * 100) : 0,
      expenses, net_profit: profit,
      net_margin_pct: t.turnover ? r2((profit / t.turnover) * 100) : 0,
      previous: { turnover: prev.turnover, expenses: prevExpenses, net_profit: prevProfit },
      change: { turnover: pctChange(t.turnover, prev.turnover), net_profit: pctChange(profit, prevProfit) },
      expenses_by_category: byCategory.map((r) => ({ label: r.label, amount: r2(r.amount) })),
      note: t.cost === 0 && t.turnover > 0
        ? 'No item costs are set, so cost of sales is zero. Add costs to menu items for a true gross margin.' : null
    });
  });

  /* ================================================================ */
  /* BACKUP (administrator only)                                       */
  /* ================================================================ */

  app.get('/api/admin/backup', requireAdmin, async (req, res) => {
    const file = path.join(os.tmpdir(), `til-backup-${Date.now()}.json`);
    try {
      await db.backup(file);
      await audit(req.user, 'BACKUP_DOWNLOAD', 'Database snapshot downloaded');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="til-backup-${bizDate()}.json"`);
      res.sendFile(file, () => fs.unlink(file, () => {}));
    } catch (e) {
      fs.unlink(file, () => {});
      fail(res, 500, 'Backup failed: ' + e.message);
    }
  });
};

module.exports.resolvePeriod = resolvePeriod;
