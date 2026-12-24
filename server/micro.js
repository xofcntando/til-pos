'use strict';

/* ==================================================================== */
/* Ntando Till x Ladybug Micro machine API (X-API-Key)                 */
/*                                                                      */
/*   Read-only endpoints for the Ladybug Micro bot integration:         */
/*     GET /api/v1/summary?date=          today's sales summary          */
/*     GET /api/v1/top-sellers?date=&limit=                               */
/*     GET /api/v1/low-stock              low stock / reorder list       */
/*     GET /api/v1/turnover?period=day|week|month                        */
/*     GET /api/v1/pnl?period=day|week|month                             */
/*     GET /api/v1/shifts?date=           open shifts / cash-up status  */
/*     GET /api/v1/orders/find?ref=       order + public receipt link    */
/*     POST /api/micro/test-alert         admin-only test alert          */
/*                                                                      */
/* Auth: X-API-Key header (same key created under /api/admin/api-keys). */
/* A key bound to a premises is scoped to that premises; an unbound key */
/* (premises_id NULL) sees the whole group.                             */
/* ==================================================================== */

const crypto = require('crypto');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const pctChange = (cur, prev) => (prev ? r2(((cur - prev) / Math.abs(prev)) * 100) : null);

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
function weekStart(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}
function resolvePeriod(q, today) {
  const period = ['day', 'week', 'month', 'year'].includes(q.period) ? q.period : 'day';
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
  } else {
    from = monthStart(anchor);
    to = monthEnd(anchor);
    prevFrom = addMonths(from, -1);
    prevTo = monthEnd(prevFrom);
  }
  return { period, from, to, prevFrom, prevTo };
}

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
    orders: Number(r.orders) || 0,
    gross: r2(r.gross),
    refunds: r2(r.refunds),
    net_receipts: netReceipts,
    vat,
    turnover: exVat,
    discounts: r2(r.discounts),
    service: r2(r.service),
    delivery: r2(r.delivery),
    cost: r2(r.cost),
    gross_profit: r2(exVat - r.cost),
    avg_ticket: r.orders ? r2(netReceipts / r.orders) : 0,
    voids: voids ? Number(voids.n) || 0 : 0,
    voided_value: voids ? r2(voids.amount) : 0,
  };
}

module.exports = function register(app, ctx) {
  const { db, requireAdmin, fail, money, bizDate, nowISO } = ctx;

  async function apiKeyAuth(req, res, next) {
    try {
      const raw = String(req.headers['x-api-key'] || '').trim();
      if (!raw) return fail(res, 401, 'X-API-Key header required');
      const hash = crypto.createHash('sha256').update(raw).digest('hex');
      const key = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(hash);
      if (!key) return fail(res, 401, 'Invalid API key');
      await db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(nowISO(), key.id);
      req.tilKey = key;
      req.tilScope = key.premises_id === null ? null : Number(key.premises_id);
      next();
    } catch (e) { next(e); }
  }

  const scopeClause = (scope, col) => (scope === null
    ? { sql: '1=1', params: [] }
    : { sql: `${col} = ?`, params: [scope] });

  async function periodTotals(scope, from, to) {
    const s = scopeClause(scope, 'premises_id');
    const row = await db.prepare(
      `SELECT ${SUMS} FROM orders WHERE ${s.sql} AND biz_date BETWEEN ? AND ? AND status != 'void'`
    ).get(...s.params, from, to);
    const v = await db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM orders
       WHERE ${s.sql} AND biz_date BETWEEN ? AND ? AND status = 'void'`
    ).get(...s.params, from, to);
    return shape(row, v);
  }

  /* ------------------------------ summary --------------------------- */

  app.get('/api/v1/summary', apiKeyAuth, async (req, res) => {
    const date = ISO.test(String(req.query.date || '')) ? String(req.query.date) : bizDate();
    const scope = req.tilScope;
    const s = scopeClause(scope, 'o.premises_id');
    const totals = await db.prepare(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS gross,
              COALESCE(AVG(o.total),0) AS avg_ticket, COALESCE(SUM(o.discount),0) AS discounts
       FROM orders o WHERE o.biz_date = ? AND o.status = 'paid' AND ${s.sql}`
    ).get(date, ...s.params);
    const byMethod = await db.prepare(
      `SELECT o.payment_method, COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS sales
       FROM orders o WHERE o.biz_date = ? AND o.status = 'paid' AND ${s.sql}
       GROUP BY o.payment_method ORDER BY sales DESC`
    ).all(date, ...s.params);
    const topItems = await db.prepare(
      `SELECT oi.name, COALESCE(SUM(oi.qty),0) AS qty, COALESCE(SUM(oi.line_total),0) AS sales
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.biz_date = ? AND o.status = 'paid' AND ${s.sql}
       GROUP BY oi.name ORDER BY qty DESC LIMIT 5`
    ).all(date, ...s.params);
    res.json({
      date,
      scope: scope === null ? 'group' : scope,
      totals: {
        orders: Number(totals.orders) || 0,
        gross: r2(totals.gross),
        avg_ticket: r2(totals.avg_ticket),
        discounts: r2(totals.discounts),
      },
      by_method: byMethod.map((m) => ({ payment_method: m.payment_method, orders: Number(m.orders) || 0, sales: r2(m.sales) })),
      top_items: topItems.map((i) => ({ name: i.name, qty: Number(i.qty) || 0, sales: r2(i.sales) })),
    });
  });

  app.get('/api/v1/top-sellers', apiKeyAuth, async (req, res) => {
    const date = ISO.test(String(req.query.date || '')) ? String(req.query.date) : bizDate();
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit, 10) || 5));
    const s = scopeClause(req.tilScope, 'o.premises_id');
    const rows = await db.prepare(
      `SELECT oi.name, COALESCE(SUM(oi.qty),0) AS qty, COALESCE(SUM(oi.line_total),0) AS sales
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.biz_date = ? AND o.status = 'paid' AND ${s.sql}
       GROUP BY oi.name ORDER BY qty DESC LIMIT ?`
    ).all(date, ...s.params, limit);
    res.json({ date, items: rows.map((i) => ({ name: i.name, qty: Number(i.qty) || 0, sales: r2(i.sales) })) });
  });

  /* ------------------------------ low stock ------------------------- */

  app.get('/api/v1/low-stock', apiKeyAuth, async (req, res) => {
    const s = scopeClause(req.tilScope, 'premises_id');
    const rows = await db.prepare(
      `SELECT id, premises_id, name, sku, stock_qty, low_stock_at
       FROM menu_items WHERE ${s.sql} AND active = 1 AND track_stock = 1
       ORDER BY stock_qty ASC, name`
    ).all(...s.params);
    const items = rows
      .filter((r) => Number(r.stock_qty) <= Math.max(0, Number(r.low_stock_at) || 0) || Number(r.stock_qty) <= 0)
      .map((r) => {
        const threshold = Math.max(1, Number(r.low_stock_at) || 0);
        const stock = Number(r.stock_qty) || 0;
        return {
          id: r.id, premises_id: r.premises_id, name: r.name, sku: r.sku,
          stock_qty: stock, low_stock_at: threshold,
          suggested_qty: Math.max(1, Math.ceil(threshold * 2 - stock)),
        };
      });
    res.json({ count: items.length, items });
  });

  /* ------------------------------ turnover -------------------------- */

  app.get('/api/v1/turnover', apiKeyAuth, async (req, res) => {
    const pr = resolvePeriod(req.query, bizDate());
    const scope = req.tilScope;
    const current = await periodTotals(scope, pr.from, pr.to);
    const previous = await periodTotals(scope, pr.prevFrom, pr.prevTo);
    res.json({
      period: pr.period,
      from: pr.from,
      to: pr.to,
      current,
      previous,
      change: {
        turnover: pctChange(current.turnover, previous.turnover),
        orders: pctChange(current.orders, previous.orders),
        avg_ticket: pctChange(current.avg_ticket, previous.avg_ticket),
      },
      scope: scope === null ? 'group' : scope,
    });
  });

  /* ------------------------------ P&L ------------------------------- */

  app.get('/api/v1/pnl', apiKeyAuth, async (req, res) => {
    const pr = resolvePeriod(req.query, bizDate());
    const scope = req.tilScope;
    const cur = await periodTotals(scope, pr.from, pr.to);
    const prev = await periodTotals(scope, pr.prevFrom, pr.prevTo);
    const s = scopeClause(scope, 'premises_id');
    const exp = async (from, to) => {
      try {
        const row = await db.prepare(
          `SELECT COALESCE(SUM(amount),0) AS a FROM expenses
           WHERE ${s.sql} AND biz_date BETWEEN ? AND ? AND voided = 0`
        ).get(...s.params, from, to);
        return r2(row.a);
      } catch (_) { return 0; }
    };
    const expenses = await exp(pr.from, pr.to);
    const prevExpenses = await exp(pr.prevFrom, pr.prevTo);
    const netProfit = r2(cur.gross_profit - expenses);
    const prevProfit = r2(prev.gross_profit - prevExpenses);
    res.json({
      period: pr.period,
      from: pr.from,
      to: pr.to,
      turnover: cur.turnover,
      cost_of_sales: cur.cost,
      gross_profit: cur.gross_profit,
      gross_margin_pct: cur.turnover ? r2((cur.gross_profit / cur.turnover) * 100) : 0,
      expenses,
      net_profit: netProfit,
      net_margin_pct: cur.turnover ? r2((netProfit / cur.turnover) * 100) : 0,
      previous: { turnover: prev.turnover, expenses: prevExpenses, net_profit: prevProfit },
      change: { turnover: pctChange(cur.turnover, prev.turnover), net_profit: pctChange(netProfit, prevProfit) },
      scope: scope === null ? 'group' : scope,
    });
  });

  /* ------------------------------ shifts ---------------------------- */

  app.get('/api/v1/shifts', apiKeyAuth, async (req, res) => {
    const date = ISO.test(String(req.query.date || '')) ? String(req.query.date) : bizDate();
    const s = scopeClause(req.tilScope, 's.premises_id');
    const rows = await db.prepare(
      `SELECT s.id, s.premises_id, s.status, s.opened_at, s.closed_at, s.biz_date,
              s.opening_float, s.counted_cash, s.expected_cash, s.variance,
              s.mobile_expected, s.mobile_counted, s.mobile_variance,
              p.name AS premises, u.full_name AS operator
       FROM shifts s
       JOIN premises p ON p.id = s.premises_id
       JOIN users u ON u.id = s.operator_id
       WHERE s.biz_date = ? AND ${s.sql}
       ORDER BY s.id DESC LIMIT 100`
    ).all(date, ...s.params);
    const shifts = rows.map((r) => ({
      id: r.id, premises_id: r.premises_id, premises: r.premises, operator: r.operator,
      status: r.status, opened_at: r.opened_at, closed_at: r.closed_at, biz_date: r.biz_date,
      opening_float: r2(r.opening_float), counted_cash: r.counted_cash == null ? null : r2(r.counted_cash),
      expected_cash: r.expected_cash == null ? null : r2(r.expected_cash),
      variance: r.variance == null ? null : r2(r.variance),
      mobile_variance: r.mobile_variance == null ? null : r2(r.mobile_variance),
    }));
    res.json({ date, count: shifts.length, open: shifts.filter((x) => x.status === 'open').length, shifts });
  });

  /* ------------------------------ find order ------------------------ */

  app.get('/api/v1/orders/find', apiKeyAuth, async (req, res) => {
    const ref = String(req.query.ref || '').trim();
    if (!ref) return fail(res, 400, 'ref is required');
    const scope = req.tilScope;
    const s = scopeClause(scope, 'o.premises_id');
    let order = await db.prepare(
      `SELECT o.*, p.name AS premises_name, p.code AS premises_code
       FROM orders o JOIN premises p ON p.id = o.premises_id
       WHERE o.ref = ? AND ${s.sql}`
    ).get(ref, ...s.params);
    if (!order && /^\d+$/.test(ref)) {
      order = await db.prepare(
        `SELECT o.*, p.name AS premises_name, p.code AS premises_code
         FROM orders o JOIN premises p ON p.id = o.premises_id
         WHERE o.id = ? AND ${s.sql}`
      ).get(Number(ref), ...s.params);
    }
    if (!order) order = await db.prepare(
      `SELECT o.*, p.name AS premises_name, p.code AS premises_code
       FROM orders o JOIN premises p ON p.id = o.premises_id
       WHERE o.invoice_token = ? AND ${s.sql}`
    ).get(ref, ...s.params);
    if (!order) return fail(res, 404, 'Order not found');
    const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(order.id);
    const base = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('x-forwarded-host') || req.get('host')}`;
    const shareUrl = `${base}/r/${encodeURIComponent(order.invoice_token)}`;
    res.json({
      order,
      items,
      share_url: shareUrl,
      receipt_url: shareUrl,
      invoice_url: `${base}/invoice/${encodeURIComponent(order.invoice_token)}`,
    });
  });

  /* ------------------------------ test alert ------------------------ */

  app.post('/api/micro/test-alert', requireAdmin, async (req, res) => {
    try {
      const microAlerts = require('./micro-alerts');
      const b = req.body || {};
      const type = ['daily-summary', 'low-stock', 'large-sale', 'shift-closed'].includes(b.type) ? b.type : 'daily-summary';
      const text = String(b.text || 'Test alert from Ntando Till to Ladybug Micro.').slice(0, 2000);
      const result = await microAlerts.postAlert(type, text, b.chatJid);
      res.json({ ok: !!result.ok, configured: microAlerts.enabled(), result });
    } catch (e) {
      fail(res, 500, e.message);
    }
  });
};

module.exports.resolvePeriod = resolvePeriod;
