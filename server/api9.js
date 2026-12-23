'use strict';
/* v11 controls: cash variance tracker, low-stock list, daily owner summary.
 * Read-only except POST /api/backoffice/daily-summary/queue, which writes to the
 * notification outbox (nothing is sent automatically; a person taps the WhatsApp link). */

module.exports = function register(app, ctx) {
  const { db, requireBackOffice, scopeOf, fail, bizDate, nowISO } = ctx;
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const ymdMinus = (to, days) => {
    const d = new Date(to + 'T12:00:00'); d.setDate(d.getDate() - (days - 1));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const scoped = (user, col, params) => {
    const sc = scopeOf(user);
    if (sc === null) return '';
    params.push(sc);
    return ` AND ${col} = ?`;
  };

  /* ---------------- 1. Cash variance tracker ---------------- */
  app.get('/api/backoffice/cash-variance', requireBackOffice, async (req, res) => {
    const days = Math.min(180, Math.max(1, Number(req.query.days) || 30));
    const to = String(req.query.to || bizDate());
    const from = ymdMinus(to, days);
    const p = [from, to];
    const f = scoped(req.user, 's.premises_id', p);
    const rows = await db.prepare(
      `SELECT s.id, s.biz_date, s.opened_at, s.closed_at, s.operator_id, u.full_name, pr.name AS premises,
              COALESCE(s.variance,0) AS variance, COALESCE(s.mobile_variance,0) AS mobile_variance,
              s.expected_cash, s.counted_cash, s.notes
       FROM shifts s JOIN users u ON u.id = s.operator_id LEFT JOIN premises pr ON pr.id = s.premises_id
       WHERE s.closed_at IS NOT NULL AND s.biz_date BETWEEN ? AND ?${f}
       ORDER BY s.closed_at DESC`
    ).all(...p);
    const by = new Map();
    for (const r of rows) {
      const v = Number(r.variance);
      const o = by.get(r.operator_id) || { id: r.operator_id, name: r.full_name, premises: r.premises, shifts: 0, net: 0, short_total: 0, over_total: 0, short_count: 0, over_count: 0, worst: 0 };
      o.shifts += 1; o.net += v;
      if (v < -0.5) { o.short_count += 1; o.short_total += v; }
      if (v > 0.5) { o.over_count += 1; o.over_total += v; }
      if (v < o.worst) o.worst = v;
      by.set(r.operator_id, o);
    }
    const staff = [...by.values()].map((o) => {
      const flags = [];
      if (o.short_count >= 3) flags.push('Repeat shortages');
      if (o.net < -20) flags.push('Net shortfall');
      if (o.shifts >= 4 && o.short_count / o.shifts > 0.5) flags.push('Short most shifts');
      return { ...o, net: r2(o.net), short_total: r2(o.short_total), over_total: r2(o.over_total), worst: r2(o.worst), avg: r2(o.net / o.shifts), flags };
    }).sort((a, b) => a.net - b.net);
    const total = r2(rows.reduce((a, r) => a + Number(r.variance), 0));
    res.json({
      from, to, days, total_variance: total, shifts: rows.length, staff,
      recent: rows.slice(0, 25).map((r) => ({ id: r.id, biz_date: r.biz_date, name: r.full_name, premises: r.premises, variance: r2(r.variance), mobile_variance: r2(r.mobile_variance), expected: r.expected_cash, counted: r.counted_cash, notes: r.notes }))
    });
  });

  /* ---------------- 2. Low stock ---------------- */
  async function lowStock(user) {
    const p = [];
    const f = scoped(user, 'm.premises_id', p);
    return await db.prepare(
      `SELECT m.id, m.name, m.category, m.stock_qty, m.low_stock_at, pr.name AS premises
       FROM menu_items m LEFT JOIN premises pr ON pr.id = m.premises_id
       WHERE m.track_stock = 1 AND m.active = 1 AND m.stock_qty <= m.low_stock_at${f}
       ORDER BY (m.stock_qty - m.low_stock_at), m.name LIMIT 300`
    ).all(...p);
  }
  app.get('/api/backoffice/low-stock', requireBackOffice, async (req, res) => {
    const items = (await lowStock(req.user)).map((i) => ({
      ...i, stock_qty: Number(i.stock_qty), low_stock_at: Number(i.low_stock_at),
      status: Number(i.stock_qty) <= 0 ? 'out' : 'low',
      suggested_order: Math.max(1, Math.ceil(Number(i.low_stock_at) * 2 - Number(i.stock_qty)))
    }));
    res.json({ out: items.filter((i) => i.status === 'out').length, low: items.filter((i) => i.status === 'low').length, items });
  });

  /* ---------------- 3. Daily owner summary ---------------- */
  async function buildSummary(user, date) {
    const sc = scopeOf(user);
    const prem = await db.prepare(
      `SELECT id, name, currency_symbol FROM premises WHERE active = 1${sc === null ? '' : ' AND id = ?'} ORDER BY name`
    ).all(...(sc === null ? [] : [sc]));
    const stores = [];
    for (const pr of prem) {
      const t = await db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END),0) AS orders,
                COALESCE(SUM(CASE WHEN status='paid' THEN total ELSE 0 END),0) AS sales,
                COALESCE(SUM(CASE WHEN status='void' THEN 1 ELSE 0 END),0) AS voids,
                COALESCE(SUM(CASE WHEN status='paid' THEN refunded ELSE 0 END),0) AS refunds,
                COALESCE(SUM(CASE WHEN status='paid' THEN discount ELSE 0 END),0) AS discounts
         FROM orders WHERE premises_id = ? AND biz_date = ?`).get(pr.id, date);
      const cv = await db.prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(variance),0) AS v FROM shifts WHERE premises_id = ? AND biz_date = ? AND closed_at IS NOT NULL`
      ).get(pr.id, date);
      const top = await db.prepare(
        `SELECT oi.name, SUM(oi.qty) AS qty FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE o.premises_id = ? AND o.biz_date = ? AND o.status = 'paid' GROUP BY oi.name ORDER BY qty DESC LIMIT 3`).all(pr.id, date);
      const low = await db.prepare(
        `SELECT COUNT(*) AS c FROM menu_items WHERE premises_id = ? AND track_stock = 1 AND active = 1 AND stock_qty <= low_stock_at`).get(pr.id);
      const sym = pr.currency_symbol || '$';
      const m = (n) => sym + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const orders = Number(t.orders), sales = Number(t.sales);
      const s = {
        premises_id: pr.id, name: pr.name, date, orders, sales: r2(sales), avg_ticket: r2(orders ? sales / orders : 0),
        voids: Number(t.voids), refunds: r2(t.refunds), discounts: r2(t.discounts),
        shifts_closed: Number(cv.n), cash_variance: r2(cv.v), low_stock: Number(low.c),
        top: top.map((x) => ({ name: x.name, qty: Number(x.qty) }))
      };
      s.text = [
        `${pr.name} - ${date}`,
        `Sales ${m(sales)} (${orders} orders, avg ${m(s.avg_ticket)})`,
        `Voids ${s.voids} | Refunds ${m(s.refunds)} | Discounts ${m(s.discounts)}`,
        s.shifts_closed ? `Cash variance ${s.cash_variance >= 0 ? '+' : ''}${m(s.cash_variance)} over ${s.shifts_closed} shift(s)` : 'No shifts closed yet',
        s.top.length ? 'Top: ' + s.top.map((x) => `${x.name} x${x.qty}`).join(', ') : '',
        s.low_stock ? `Low/out of stock: ${s.low_stock} item(s)` : ''
      ].filter(Boolean).join('\n');
      stores.push(s);
    }
    return { date, stores, text: stores.map((s) => s.text).join('\n\n') };
  }
  app.get('/api/backoffice/daily-summary', requireBackOffice, async (req, res) => {
    res.json(await buildSummary(req.user, String(req.query.date || bizDate())));
  });
  app.post('/api/backoffice/daily-summary/queue', requireBackOffice, async (req, res) => {
    const to = String((req.body && req.body.to) || '').replace(/[^\d+]/g, '').slice(0, 20);
    if (to.length < 7) return fail(res, 400, 'Enter a phone number with country code');
    const sum = await buildSummary(req.user, String((req.body && req.body.date) || bizDate()));
    if (!sum.stores.length) return fail(res, 404, 'No premises in scope');
    const info = await db.prepare(
      `INSERT INTO notifications (at, premises_id, channel, to_addr, subject, body, kind, status, created_by)
       VALUES (?,?,?,?,?,?,?, 'queued', ?)`
    ).run(nowISO(), sum.stores.length === 1 ? sum.stores[0].premises_id : null, 'whatsapp', to, 'Daily summary ' + sum.date, sum.text.slice(0, 4000), 'daily_summary', req.user.id);
    res.json({ queued: true, id: info.lastInsertRowid, wa_url: 'https://wa.me/' + to.replace('+', '') + '?text=' + encodeURIComponent(sum.text) });
  });
};
