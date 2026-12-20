'use strict';

/* ==================================================================== */
/* TIL v6 API - "2027 readiness"                                        */
/*                                                                      */
/*   Live            - SSE firehose for the back office, kitchen + till */
/*   Forecasting     - weekday-seasonal demand + revenue, backtested    */
/*   Prep lists      - forecast exploded through the recipe book        */
/*   Risk            - fraud / anomaly detector with review workflow    */
/*   Recipes         - bill of materials per menu item                  */
/*   Variance        - theoretical vs actual usage (shrinkage control)  */
/*   Stock counts    - blind physical counts with variance              */
/*   Compliance      - audit hash-chain verification + fiscal sequence  */
/*   Devices         - till registry, heartbeat, online/offline         */
/*   Price rules     - daypart / happy-hour / member pricing            */
/*   Notifications   - outbound receipt + digest outbox                 */
/*                                                                      */
/* Same isolation rules as v2-v5: a manager is pinned to their own      */
/* premises by the server, never by the interface.                      */
/* ==================================================================== */

const crypto = require('crypto');
const chain = require('./chain');
const forecast = require('./forecast');
const risk = require('./risk');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const num = (v, d) => {
  if (v === undefined || v === null || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DAY_MS = 86400000;
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}
function dayDiff(a, b) {
  return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / DAY_MS);
}

module.exports = function register(app, ctx) {
  const {
    db, requireAuth, requireRole, requireBackOffice, requireAdmin,
    scopeOf, audit, fail, money, bizDate, nowISO, events, TZ
  } = ctx;

  /* ================================================================== */
  /* Shared helpers                                                     */
  /* ================================================================== */

  /** Scoped users are pinned to their premises; admins pass premises_id. */
  function premisesFor(req, requested) {
    if (scopeOf(req.user) !== null) return Number(req.user.premises_id);
    const n = Number(requested);
    return n > 0 ? n : null;
  }

  function mayTouch(req, premisesId) {
    return scopeOf(req.user) === null || Number(premisesId) === Number(req.user.premises_id);
  }

  function clause(scope, col) {
    return scope === null ? { sql: '1=1', params: [] } : { sql: `${col} = ?`, params: [scope] };
  }

  const pidNum = (v) => Number(v);

  async function premisesRow(id) {
    return await db.prepare('SELECT * FROM premises WHERE id = ?').get(Number(id));
  }

  /** Local weekday + minutes-past-midnight in the business timezone. */
  function localClock(d) {
    const when = d || new Date();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit'
    }).formatToParts(when).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
    const wd = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    return {
      day: wd[parts.weekday] == null ? 0 : wd[parts.weekday],
      minutes: (parseInt(parts.hour, 10) % 24) * 60 + parseInt(parts.minute, 10)
    };
  }

  /* ================================================================== */
  /* 1. Live - Server-Sent Events                                       */
  /* ================================================================== */

  app.get('/api/live/stream', requireAuth, (req, res) => {
    const topics = String(req.query.topics || '').split(',').map((t) => t.trim()).filter(Boolean);
    events.subscribe(req, res, req.user, topics);
  });

  app.get('/api/live/recent', requireAuth, (req, res) => {
    res.json({
      events: events.recent(req.query.limit || 40, req.user),
      hub: events.stats()
    });
  });

  app.get('/api/live/stats', requireBackOffice, (req, res) => {
    res.json(events.stats());
  });

  /* ================================================================== */
  /* 2. Forecasting                                                     */
  /* ================================================================== */

  app.get('/api/forecast/demand', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const out = await forecast.demandForecast(db, pidNum(pid), {
      horizon: req.query.days,
      lookback: req.query.lookback,
      today: bizDate()
    });
    res.json(out);
  });

  app.get('/api/forecast/revenue', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    res.json(await forecast.revenueForecast(db, pidNum(pid), {
      horizon: req.query.days,
      lookback: req.query.lookback,
      today: bizDate()
    }));
  });

  app.get('/api/forecast/prep-list', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    res.json(await forecast.prepList(db, pidNum(pid), {
      date: req.query.date || null,
      today: bizDate()
    }));
  });

  /* Group-level roll-up: every premises the caller may see. */
  app.get('/api/forecast/group', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const rows = scope === null
      ? await db.prepare('SELECT id, code, name, brand FROM premises WHERE active = 1 ORDER BY name').all()
      : await db.prepare('SELECT id, code, name, brand FROM premises WHERE id = ?').all(scope);

    const horizon = Math.max(1, Math.min(30, num(req.query.days, 7)));
    const out = [];
    for (const p of rows) {
      const f = await forecast.revenueForecast(db, p.id, { horizon, lookback: 84, today: bizDate() });
      out.push({
        premises_id: p.id, code: p.code, name: p.name, brand: p.brand,
        projected_total: f.projected_total,
        projected_orders: f.projected_orders,
        projected_avg_ticket: f.projected_avg_ticket,
        confidence: f.confidence,
        wape: f.accuracy ? f.accuracy.wape : null,
        days: f.days
      });
    }
    res.json({
      horizon_days: horizon,
      generated_for: bizDate(),
      group_projected_total: r2(out.reduce((s, o) => s + o.projected_total, 0)),
      premises: out.sort((a, b) => b.projected_total - a.projected_total)
    });
  });

  /* ================================================================== */
  /* 3. Risk / anomaly detection                                        */
  /* ================================================================== */

  async function scanOne(premisesId, days, persist) {
    const result = await risk.scan(db, premisesId, { days, today: bizDate() });
    if (persist) {
      const inserted = await risk.persist(db, premisesId, result.events, nowISO());
      result.inserted = inserted.length;
      for (const e of inserted) {
        events.emit('risk', {
          rule: e.rule, severity: e.severity, score: e.score,
          detail: e.detail, username: e.username
        }, { premises_id: premisesId, actor: e.username, amount: e.amount });
      }
    }
    return result;
  }

  app.get('/api/risk/overview', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const days = Math.max(1, Math.min(180, num(req.query.days, 30)));
    const live = await scanOne(pidNum(pid), days, false);

    const open = await db.prepare(
      `SELECT * FROM risk_events WHERE premises_id = ? AND status = 'open'
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
                            WHEN 'medium' THEN 2 ELSE 3 END, score DESC LIMIT 200`
    ).all(pidNum(pid));

    const history = await db.prepare(
      `SELECT status, COUNT(*) AS n FROM risk_events WHERE premises_id = ?
       GROUP BY status`
    ).all(pidNum(pid));

    res.json({
      ...live,
      open_findings: open,
      history: history.reduce((a, h) => { a[h.status] = h.n; return a; }, {}),
      threshold: (await premisesRow(pidNum(pid)) || {}).risk_threshold || 60
    });
  });

  app.post('/api/risk/scan', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.body && req.body.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const days = Math.max(1, Math.min(180, num(req.body && req.body.days, 30)));
    const result = await scanOne(pidNum(pid), days, true);
    await audit(req.user, 'RISK_SCAN',
      `${result.events.length} finding(s) over ${days} day(s), ${result.inserted} new`,
      result.summary.value_at_risk, pidNum(pid));
    res.json(result);
  });

  app.get('/api/risk/events', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'premises_id');
    const status = String(req.query.status || '').trim();
    const extra = status ? ' AND status = ?' : '';
    const params = status ? [...s.params, status] : s.params;
    res.json(await db.prepare(
      `SELECT * FROM risk_events WHERE ${s.sql}${extra} ORDER BY at DESC, score DESC LIMIT 300`
    ).all(...params));
  });

  app.patch('/api/risk/events/:id', requireBackOffice, async (req, res) => {
    const ev = await db.prepare('SELECT * FROM risk_events WHERE id = ?').get(Number(req.params.id));
    if (!ev) return fail(res, 404, 'Finding not found');
    if (!mayTouch(req, ev.premises_id)) return fail(res, 403, 'That finding belongs to another premises');
    const status = String((req.body && req.body.status) || '').trim();
    if (!['open', 'reviewed', 'dismissed'].includes(status)) return fail(res, 400, 'status must be open, reviewed or dismissed');
    await db.prepare('UPDATE risk_events SET status = ?, reviewed_by = ?, reviewed_at = ?, note = ? WHERE id = ?')
      .run(status, req.user.id, nowISO(), String((req.body && req.body.note) || '').slice(0, 300) || null, ev.id);
    await audit(req.user, 'RISK_REVIEW', `${ev.rule} #${ev.id} \u2192 ${status}`, ev.amount, ev.premises_id);
    res.json(await db.prepare('SELECT * FROM risk_events WHERE id = ?').get(ev.id));
  });

  /* ================================================================== */
  /* 4. Recipes (bill of materials)                                     */
  /* ================================================================== */

  async function recipeView(rec) {
    const lines = await db.prepare(
      `SELECT rl.*, m.price AS component_price, m.stock_qty, m.cost AS component_cost
       FROM recipe_lines rl LEFT JOIN menu_items m ON m.id = rl.component_item_id
       WHERE rl.recipe_id = ? ORDER BY rl.id`
    ).all(rec.id);
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(rec.menu_item_id);
    const yieldQty = Number(rec.yield_qty) || 1;
    const batchCost = r2(lines.reduce(
      (s, l) => s + (Number(l.qty) || 0) * (Number(l.component_cost) || 0), 0));
    const perUnitCost = r2(batchCost / yieldQty);
    const price = item ? Number(item.price) || 0 : 0;
    const margin = r2(price - perUnitCost);
    return {
      ...rec,
      item_name: item ? item.name : '-',
      category: item ? item.category : '',
      price,
      lines,
      batch_cost: batchCost,
      component_cost: perUnitCost,
      margin,
      margin_pct: price > 0 ? r2((margin / price) * 100) : 0,
      food_cost_pct: price > 0 ? r2((perUnitCost / price) * 100) : 0
    };
  }

  app.get('/api/recipes', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'r.premises_id');
    const rows = await db.prepare(
      `SELECT r.* FROM recipes r WHERE ${s.sql} ORDER BY r.name`
    ).all(...s.params);
    res.json(await Promise.all(rows.map((r) => recipeView(r))));
  });

  app.post('/api/recipes', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const pid = premisesFor(req, b.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?')
      .get(Number(b.menu_item_id), pidNum(pid));
    if (!item) return fail(res, 400, 'Pick a menu item from this premises');

    const dupe = await db.prepare('SELECT id FROM recipes WHERE premises_id = ? AND menu_item_id = ?')
      .get(pidNum(pid), item.id);
    if (dupe) return fail(res, 409, `${item.name} already has a recipe - edit it instead`);

    const lines = Array.isArray(b.lines) ? b.lines : [];
    if (!lines.length) return fail(res, 400, 'A recipe needs at least one component');

    const info = await db.prepare(
      `INSERT INTO recipes (premises_id, menu_item_id, name, yield_qty, wastage_pct, notes, active, created_at)
       VALUES (?,?,?,?,?,?,1,?)`
    ).run(pidNum(pid), item.id,
      String(b.name || item.name).slice(0, 80),
      Math.max(0.0001, num(b.yield_qty, 1)),
      Math.max(0, Math.min(50, num(b.wastage_pct, 0))),
      String(b.notes || '').slice(0, 300) || null, nowISO());

    const insLine = db.prepare(
      'INSERT INTO recipe_lines (recipe_id, component_item_id, name, qty, unit) VALUES (?,?,?,?,?)'
    );
    const tx = db.transaction(async () => {
      for (const l of lines) {
        const comp = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?')
          .get(Number(l.component_item_id), pidNum(pid));
        if (!comp) continue;
        const qty = Number(l.qty);
        if (!(qty > 0)) continue;
        await insLine.run(info.lastInsertRowid, comp.id, comp.name, r3(qty),
          String(l.unit || 'unit').slice(0, 16));
      }
    });
    await tx();

    await audit(req.user, 'RECIPE_CREATE', `${item.name} recipe with ${lines.length} component(s)`,
      undefined, pidNum(pid));
    res.status(201).json(await recipeView(await db.prepare('SELECT * FROM recipes WHERE id = ?').get(info.lastInsertRowid)));
  });

  app.patch('/api/recipes/:id', requireBackOffice, async (req, res) => {
    const rec = await db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(req.params.id));
    if (!rec) return fail(res, 404, 'Recipe not found');
    if (!mayTouch(req, rec.premises_id)) return fail(res, 403, 'That recipe belongs to another premises');
    const b = req.body || {};

    if (b.name !== undefined) await db.prepare('UPDATE recipes SET name = ? WHERE id = ?')
      .run(String(b.name).slice(0, 120), rec.id);
    if (b.yield_qty !== undefined) await db.prepare('UPDATE recipes SET yield_qty = ? WHERE id = ?')
      .run(Math.max(0.0001, num(b.yield_qty, 1)), rec.id);
    if (b.wastage_pct !== undefined) await db.prepare('UPDATE recipes SET wastage_pct = ? WHERE id = ?')
      .run(Math.max(0, Math.min(50, num(b.wastage_pct, 0))), rec.id);
    if (b.notes !== undefined) await db.prepare('UPDATE recipes SET notes = ? WHERE id = ?')
      .run(String(b.notes || '').slice(0, 300) || null, rec.id);
    if (b.active !== undefined) await db.prepare('UPDATE recipes SET active = ? WHERE id = ?')
      .run(b.active ? 1 : 0, rec.id);

    if (Array.isArray(b.lines)) {
      const tx = db.transaction(async () => {
        await db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(rec.id);
        const insLine = db.prepare(
          'INSERT INTO recipe_lines (recipe_id, component_item_id, name, qty, unit) VALUES (?,?,?,?,?)'
        );
        for (const l of b.lines) {
          const comp = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?')
            .get(Number(l.component_item_id), rec.premises_id);
          if (!comp) continue;
          const qty = Number(l.qty);
          if (!(qty > 0)) continue;
          await insLine.run(rec.id, comp.id, comp.name, r3(qty), String(l.unit || 'unit').slice(0, 16));
        }
      });
      await tx();
    }

    await audit(req.user, 'RECIPE_UPDATE', `recipe #${rec.id} updated`, undefined, rec.premises_id);
    res.json(await recipeView(await db.prepare('SELECT * FROM recipes WHERE id = ?').get(rec.id)));
  });

  app.delete('/api/recipes/:id', requireBackOffice, async (req, res) => {
    const rec = await db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(req.params.id));
    if (!rec) return fail(res, 404, 'Recipe not found');
    if (!mayTouch(req, rec.premises_id)) return fail(res, 403, 'That recipe belongs to another premises');
    await db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(rec.id);
    await db.prepare('DELETE FROM recipes WHERE id = ?').run(rec.id);
    await audit(req.user, 'RECIPE_DELETE', `recipe #${rec.id} deleted`, undefined, rec.premises_id);
    res.json({ ok: true });
  });

  /* ================================================================== */
  /* 5. Variance - theoretical vs actual usage                          */
  /* ================================================================== */

  app.get('/api/variance', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const to = String(req.query.to || bizDate()).slice(0, 10);
    const from = String(req.query.from || addDays(to, -29)).slice(0, 10);
    if (dayDiff(from, to) < 0) return fail(res, 400, 'from must be before to');

    const prem = await premisesRow(pidNum(pid));
    const p = pidNum(pid);

    /* Theoretical usage: what the recipe book says the sales consumed. */
    const recipes = await db.prepare('SELECT * FROM recipes WHERE premises_id = ? AND active = 1').all(p);
    const recipeByItem = new Map(recipes.map((r) => [Number(r.menu_item_id), r]));
    const linesByRecipe = new Map();
    for (const r of recipes) {
      linesByRecipe.set(r.id, await db.prepare('SELECT * FROM recipe_lines WHERE recipe_id = ?').all(r.id));
    }

    const sold = await db.prepare(
      `SELECT oi.menu_item_id, SUM(oi.qty) AS qty
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ?
         AND o.status IN ('paid','part_refunded')
       GROUP BY oi.menu_item_id`
    ).all(p, from, to);

    const theoretical = new Map();
    let soldWithoutRecipesCount = 0;
    for (const s of sold) {
      const rec = recipeByItem.get(Number(s.menu_item_id));
      if (!rec) { continue; }
      const yieldQty = Number(rec.yield_qty) || 1;
      const waste = 1 + (Number(rec.wastage_pct) || 0) / 100;
      for (const l of linesByRecipe.get(rec.id) || []) {
        const key = Number(l.component_item_id);
        const cur = theoretical.get(key) || { qty: 0, name: l.name };
        cur.qty += (Number(s.qty) / yieldQty) * Number(l.qty) * waste;
        theoretical.set(key, cur);
      }
    }
    const soldWithout = await db.prepare(
      `SELECT COUNT(DISTINCT oi.menu_item_id) AS n FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ? AND o.status IN ('paid','part_refunded')
         AND oi.menu_item_id NOT IN (
           SELECT menu_item_id FROM recipes WHERE premises_id = ? AND active = 1
         )`
    ).get(p, from, to, p);
    soldWithoutRecipesCount = Number(soldWithout.n) || 0;

    /* Actual usage: counts if we have two, otherwise movement-based. */
    const counts = await db.prepare(
      `SELECT * FROM stock_counts WHERE premises_id = ? AND status = 'posted'
         AND biz_date BETWEEN ? AND ? ORDER BY at`
    ).all(p, from, to);

    const purchases = await db.prepare(
      `SELECT menu_item_id, SUM(delta) AS qty FROM stock_movements
       WHERE premises_id = ? AND substr(at,1,10) BETWEEN ? AND ?
         AND reason IN ('purchase','restock') AND delta > 0
       GROUP BY menu_item_id`
    ).all(p, from, to);
    const purchaseByItem = new Map(purchases.map((x) => [Number(x.menu_item_id), Number(x.qty)]));

    const waste = await db.prepare(
      `SELECT menu_item_id, SUM(ABS(delta)) AS qty FROM stock_movements
       WHERE premises_id = ? AND substr(at,1,10) BETWEEN ? AND ?
         AND reason IN ('waste','spoilage','breakage')
       GROUP BY menu_item_id`
    ).all(p, from, to);
    const wasteByItem = new Map(waste.map((x) => [Number(x.menu_item_id), Number(x.qty)]));

    let basis = 'movements';
    const countedMap = new Map();
    if (counts.length >= 2) {
      basis = 'counts';
      const first = counts[0];
      const last = counts[counts.length - 1];
      const firstLines = await db.prepare('SELECT * FROM stock_count_lines WHERE count_id = ?').all(first.id);
      const lastLines = await db.prepare('SELECT * FROM stock_count_lines WHERE count_id = ?').all(last.id);
      const lastMap = new Map(lastLines.map((l) => [Number(l.menu_item_id), Number(l.counted_qty)]));
      for (const l of firstLines) {
        const key = Number(l.menu_item_id);
        const opening = Number(l.counted_qty);
        const closing = lastMap.has(key) ? lastMap.get(key) : opening;
        countedMap.set(key, { opening, closing, name: l.name, unit_cost: Number(l.unit_cost) || 0 });
      }
    }

    const menu = await db.prepare('SELECT id, name, cost, stock_qty FROM menu_items WHERE premises_id = ?').all(p);
    const byId = new Map(menu.map((m) => [Number(m.id), m]));

    const rows = [];
    const keys = new Set([...theoretical.keys(), ...countedMap.keys(), ...wasteByItem.keys()]);
    for (const key of keys) {
      const m = byId.get(key) || {};
      const th = theoretical.get(key) || { qty: 0 };
      let actual = 0;
      let opening = null;
      let closing = null;
      if (basis === 'counts' && countedMap.has(key)) {
        const c = countedMap.get(key);
        opening = c.opening;
        closing = c.closing;
        actual = c.opening + (purchaseByItem.get(key) || 0) - c.closing;
      } else {
        // No counts: actual = theoretical + recorded waste (the only known loss)
        actual = th.qty + (wasteByItem.get(key) || 0);
      }
      const variance = actual - th.qty;
      const unitCost = Number(m.cost) || 0;
      rows.push({
        menu_item_id: key,
        name: th.name || m.name || `Item ${key}`,
        theoretical_qty: r3(th.qty),
        actual_qty: r3(actual),
        variance_qty: r3(variance),
        variance_pct: th.qty > 0 ? r2((variance / th.qty) * 100) : null,
        unit_cost: unitCost,
        variance_value: r2(variance * unitCost),
        waste_qty: r3(wasteByItem.get(key) || 0),
        purchased_qty: r3(purchaseByItem.get(key) || 0),
        opening_qty: opening,
        closing_qty: closing,
        on_hand: r3(Number(m.stock_qty) || 0),
        flag: th.qty > 0 && Math.abs(variance / th.qty) > 0.05 ? 'watch' : 'ok'
      });
    }

    rows.sort((a, b) => Math.abs(b.variance_value) - Math.abs(a.variance_value));

    res.json({
      premises_id: p,
      premises_name: prem ? prem.name : '',
      currency_symbol: prem ? prem.currency_symbol : '$',
      from, to,
      basis,
      basis_note: basis === 'counts'
        ? 'Actual usage = opening count + purchases - closing count. This is the real number.'
        : 'Fewer than two posted counts in the period, so actual usage falls back to theoretical plus recorded waste. Post two counts for true shrinkage.',
      counts_in_period: counts.length,
      items_sold_without_recipe: soldWithoutRecipesCount,
      totals: {
        theoretical_value: r2(rows.reduce((s, x) => s + x.theoretical_qty * x.unit_cost, 0)),
        actual_value: r2(rows.reduce((s, x) => s + x.actual_qty * x.unit_cost, 0)),
        variance_value: r2(rows.reduce((s, x) => s + x.variance_value, 0)),
        waste_value: r2(rows.reduce((s, x) => s + x.waste_qty * x.unit_cost, 0)),
        watched: rows.filter((x) => x.flag === 'watch').length
      },
      rows
    });
  });

  /* ================================================================== */
  /* 6. Stock counts                                                    */
  /* ================================================================== */

  async function countView(c) {
    const lines = await db.prepare('SELECT * FROM stock_count_lines WHERE count_id = ? ORDER BY variance_val').all(c.id);
    return { ...c, lines };
  }

  app.get('/api/stock-counts', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'premises_id');
    const rows = await db.prepare(
      `SELECT * FROM stock_counts WHERE ${s.sql} ORDER BY at DESC LIMIT 100`
    ).all(...s.params);
    res.json(rows);
  });

  app.get('/api/stock-counts/:id', requireBackOffice, async (req, res) => {
    const c = await db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(Number(req.params.id));
    if (!c) return fail(res, 404, 'Count not found');
    if (!mayTouch(req, c.premises_id)) return fail(res, 403, 'That count belongs to another premises');
    res.json(await countView(c));
  });

  app.post('/api/stock-counts', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const pid = premisesFor(req, b.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const p = pidNum(pid);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, 400, 'Count at least one item');

    const prem = await premisesRow(p);
    const code = prem ? prem.code : 'ST';
    const d = bizDate().replace(/-/g, '');
    let n = (await db.prepare('SELECT COUNT(*) AS c FROM stock_counts WHERE premises_id = ? AND count_no LIKE ?')
      .get(p, `CNT-${code}-${d}-%`)).c + 1;
    let countNo;
    do { countNo = `CNT-${code}-${d}-${String(n++).padStart(3, '0')}`; }
    while (await db.prepare('SELECT 1 FROM stock_counts WHERE count_no = ?').get(countNo));

    const insLine = db.prepare(
      `INSERT INTO stock_count_lines (count_id, menu_item_id, name, expected_qty, counted_qty, unit_cost, variance_qty, variance_val)
       VALUES (?,?,?,?,?,?,?,?)`
    );
    const insMove = db.prepare(
      `INSERT INTO stock_movements (premises_id, menu_item_id, delta, balance, reason, reference, user_id, at)
       VALUES (?,?,?,?,?,?,?,?)`
    );

    let valueExpected = 0;
    let valueCounted = 0;
    let counted = 0;

    const tx = db.transaction(async () => {
      const info = await db.prepare(
        `INSERT INTO stock_counts (count_no, premises_id, counted_by, counted_name, at, biz_date,
           status, lines_counted, value_expected, value_counted, value_variance, notes)
         VALUES (?,?,?,?,?,?, 'posted', 0, 0, 0, 0, ?)`
      ).run(countNo, p, req.user.id, req.user.full_name || req.user.username,
        nowISO(), bizDate(), String(b.notes || '').slice(0, 300) || null);
      const countId = info.lastInsertRowid;

      for (const it of items) {
        const item = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?')
          .get(Number(it.menu_item_id), p);
        if (!item) continue;
        const expected = Number(item.stock_qty) || 0;
        const countedQty = Math.max(0, num(it.counted_qty, expected));
        const cost = Number(item.cost) || 0;
        const vq = r3(countedQty - expected);
        const vv = r2(vq * cost);
        await insLine.run(countId, item.id, item.name, r3(expected), r3(countedQty), cost, vq, vv);
        valueExpected += expected * cost;
        valueCounted += countedQty * cost;
        counted += 1;

        if (Math.abs(vq) > 1e-9) {
          await db.prepare('UPDATE menu_items SET stock_qty = ?, track_stock = 1 WHERE id = ?')
            .run(r3(countedQty), item.id);
          await insMove.run(p, item.id, vq, r3(countedQty), 'count', countNo, req.user.id, nowISO());
        }
      }

      await db.prepare(
        `UPDATE stock_counts SET lines_counted = ?, value_expected = ?, value_counted = ?, value_variance = ?
         WHERE id = ?`
      ).run(counted, r2(valueExpected), r2(valueCounted), r2(valueCounted - valueExpected), countId);

      return countId;
    });

    const countId = await tx();
    const variance = r2(valueCounted - valueExpected);
    await audit(req.user, 'STOCK_COUNT',
      `${countNo} ${counted} item(s), value variance ${variance.toFixed(2)}`,
      variance, p);
    events.emit('stock', {
      count_no: countNo, lines: counted, value_variance: r2(valueCounted - valueExpected)
    }, { premises_id: p, actor: req.user.username, amount: r2(valueCounted - valueExpected) });

    res.status(201).json(await countView(await db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(countId)));
  });

  /* ================================================================== */
  /* 7. Compliance - audit chain + fiscal sequence                      */
  /* ================================================================== */

  app.get('/api/compliance/audit-verify', requireBackOffice, async (req, res) => {
    const v = await chain.verify(db);
    if (scopeOf(req.user) !== null) {
      // Managers see integrity status but not the group-wide row count detail.
      res.json({
        ok: v.ok, checked_at: v.checked_at, algorithm: v.algorithm,
        head: v.head, sealed: v.sealed, sealed_matches_head: v.sealed_matches_head,
        first_break: v.first_break, scope: 'premises'
      });
      return;
    }
    res.json(v);
  });

  app.post('/api/compliance/seal', requireAdmin, async (req, res) => {
    const note = String((req.body && req.body.note) || '').slice(0, 200) || null;
    /* The seal row itself is audited first, so the signed checkpoint sits on
       the true head of the chain rather than one row behind it. */
    await audit(req.user, 'AUDIT_SEAL', 'audit chain sealed by administrator', undefined, null);
    const seal = await chain.seal(db, req.user, note);
    if (!seal) return fail(res, 409, 'Nothing to seal yet');
    res.status(201).json(seal);
  });

  app.get('/api/compliance/fiscal', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const rows = scope === null
      ? await db.prepare('SELECT id, code, name, fiscal_prefix, fiscal_start_month FROM premises ORDER BY name').all()
      : await db.prepare('SELECT id, code, name, fiscal_prefix, fiscal_start_month FROM premises WHERE id = ?').all(scope);

    const out = await Promise.all(rows.map(async (p) => {
      const orders = await db.prepare(
        `SELECT fiscal_year, fiscal_no, biz_date, total FROM orders
         WHERE premises_id = ? AND fiscal_no IS NOT NULL ORDER BY fiscal_no`
      ).all(p.id);

      const byYear = new Map();
      for (const o of orders) {
        const y = Number(o.fiscal_year);
        const cur = byYear.get(y) || { year: y, issued: 0, gaps: [], first: null, last: null, value: 0 };
        cur.issued += 1;
        cur.value += Number(o.total) || 0;
        const tail = parseInt(String(o.fiscal_no).split('-').pop(), 10);
        if (cur.first == null || tail < cur.first) cur.first = tail;
        if (cur.last == null || tail > cur.last) cur.last = tail;
        byYear.set(y, cur);
      }

      const years = [...byYear.values()].map((y) => {
        const expected = y.last - y.first + 1;
        const gaps = expected - y.issued;
        return {
          ...y,
          value: r2(y.value),
          missing: Math.max(0, gaps),
          gapless: gaps === 0,
          next: (y.last || 0) + 1
        };
      }).sort((a, b) => b.year - a.year);

      const unnumbered = (await db.prepare(
        'SELECT COUNT(*) AS n FROM orders WHERE premises_id = ? AND fiscal_no IS NULL'
      ).get(p.id)).n;

      return {
        premises_id: p.id,
        code: p.code,
        name: p.name,
        prefix: p.fiscal_prefix || p.code,
        fiscal_start_month: p.fiscal_start_month || 1,
        years,
        unnumbered,
        compliant: years.every((y) => y.gapless) && unnumbered === 0
      };
    }));

    res.json({
      checked_at: nowISO(),
      note: 'Fiscal numbers are issued inside the sale transaction, per premises per fiscal year, with no gaps.',
      premises: out
    });
  });

  app.get('/api/compliance/summary', requireBackOffice, async (req, res) => {
    const v = await chain.verify(db);
    const scope = scopeOf(req.user);
    const s = clause(scope, 'premises_id');
    const riskOpen = (await db.prepare(
      `SELECT COUNT(*) AS n FROM risk_events WHERE ${s.sql} AND status = 'open'`
    ).get(...s.params)).n;
    const devices = await db.prepare(
      `SELECT COUNT(*) AS n FROM devices WHERE ${s.sql} AND active = 1`
    ).all(...s.params);
    const online = await db.prepare(
      `SELECT COUNT(*) AS n FROM devices WHERE ${s.sql} AND active = 1 AND last_seen > ?`
    ).all(...s.params, new Date(Date.now() - 5 * 60000).toISOString());

    res.json({
      audit_chain: {
        ok: v.ok, chained: v.chained, legacy: v.legacy,
        head: v.head, sealed: v.sealed, sealed_matches_head: v.sealed_matches_head,
        first_break: v.first_break
      },
      open_risk_findings: riskOpen,
      devices: { registered: devices.length ? devices[0].n : 0, online: online.length ? online[0].n : 0 },
      version: 6,
      checked_at: nowISO()
    });
  });

  /* ================================================================== */
  /* 8. Devices                                                         */
  /* ================================================================== */

  app.post('/api/devices/heartbeat', requireAuth, async (req, res) => {
    const b = req.body || {};
    const key = String(b.device_key || '').trim();
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return fail(res, 400, 'device_key must be 8-64 url-safe characters');
    const pid = req.user.premises_id || premisesFor(req, b.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');

    const existing = await db.prepare('SELECT * FROM devices WHERE device_key = ?').get(key);
    if (existing) {
      await db.prepare(
        `UPDATE devices SET last_seen = ?, app_version = ?, platform = ?, user_agent = ?,
           last_user_id = ?, premises_id = ? WHERE id = ?`
      ).run(nowISO(), String(b.app_version || '').slice(0, 20) || null,
        String(b.platform || '').slice(0, 40) || null,
        String(req.headers['user-agent'] || '').slice(0, 200) || null,
        req.user.id, Number(pid), existing.id);
      return res.json(await db.prepare('SELECT * FROM devices WHERE id = ?').get(existing.id));
    }

    const info = await db.prepare(
      `INSERT INTO devices (premises_id, device_key, label, kind, app_version, platform,
         user_agent, last_user_id, last_seen, first_seen, ip, active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`
    ).run(Number(pid), key,
      String(b.label || '').slice(0, 60) || 'Unnamed till',
      ['till', 'kitchen', 'backoffice'].includes(b.kind) ? b.kind : 'till',
      String(b.app_version || '').slice(0, 20) || null,
      String(b.platform || '').slice(0, 40) || null,
      String(req.headers['user-agent'] || '').slice(0, 200) || null,
      req.user.id, nowISO(), nowISO(),
      String(req.ip || '').slice(0, 45) || null);

    const row = await db.prepare('SELECT * FROM devices WHERE id = ?').get(info.lastInsertRowid);
    await audit(req.user, 'DEVICE_REGISTER', `${row.label} (${row.kind}) registered`, undefined, Number(pid));
    events.emit('device', { device_key: key, label: row.label, kind: row.kind, event: 'registered' },
      { premises_id: Number(pid), actor: req.user.username });
    res.status(201).json(row);
  });

  app.get('/api/devices', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'd.premises_id');
    const rows = await db.prepare(
      `SELECT d.*, p.name AS premises_name, p.code AS premises_code, u.full_name AS last_user
       FROM devices d
       LEFT JOIN premises p ON p.id = d.premises_id
       LEFT JOIN users u ON u.id = d.last_user_id
       WHERE ${s.sql} ORDER BY d.last_seen DESC`
    ).all(...s.params);

    const cutoff = new Date(Date.now() - 5 * 60000).toISOString();
    res.json(rows.map((d) => ({
      ...d,
      online: !!(d.last_seen && d.last_seen > cutoff),
      stale_minutes: d.last_seen ? Math.round((Date.now() - new Date(d.last_seen).getTime()) / 60000) : null
    })));
  });

  app.patch('/api/devices/:id', requireBackOffice, async (req, res) => {
    const d = await db.prepare('SELECT * FROM devices WHERE id = ?').get(Number(req.params.id));
    if (!d) return fail(res, 404, 'Device not found');
    if (!mayTouch(req, d.premises_id)) return fail(res, 403, 'That device belongs to another premises');
    const b = req.body || {};
    if (b.label !== undefined) await db.prepare('UPDATE devices SET label = ? WHERE id = ?')
      .run(String(b.label).slice(0, 60) || d.label, d.id);
    if (b.active !== undefined) await db.prepare('UPDATE devices SET active = ? WHERE id = ?')
      .run(b.active ? 1 : 0, d.id);
    await audit(req.user, 'DEVICE_UPDATE', `device #${d.id} updated`, undefined, d.premises_id);
    res.json(await db.prepare('SELECT * FROM devices WHERE id = ?').get(d.id));
  });

  /* ================================================================== */
  /* 9. Dynamic price rules                                             */
  /* ================================================================== */

  const ADJUST_KINDS = ['percent_off', 'amount_off', 'fixed'];
  const RULE_KINDS = ['daypart', 'happy_hour', 'weekday', 'member'];

  async function ruleView(r) {
    return {
      ...r,
      days: [0, 1, 2, 3, 4, 5, 6].filter((d) => (Number(r.days_mask) >> d) & 1),
      window: `${pad(Math.floor(r.start_min / 60))}:${pad(r.start_min % 60)}-${pad(Math.floor(r.end_min / 60))}:${pad(r.end_min % 60)}`,
      item_name: r.menu_item_id
        ? (await db.prepare('SELECT name FROM menu_items WHERE id = ?').get(r.menu_item_id) || {}).name || null
        : null
    };
  }
  function pad(n) { return String(n).padStart(2, '0'); }

  function ruleMatches(r, clock, qty, lineTotal, spend) {
    if (!Number(r.active)) return false;
    if (!((Number(r.days_mask) >> clock.day) & 1)) return false;

    const start = Number(r.start_min) || 0;
    const end = Number(r.end_min) == null ? 1439 : Number(r.end_min);
    const inWindow = start <= end
      ? clock.minutes >= start && clock.minutes <= end
      : clock.minutes >= start || clock.minutes <= end; // overnight window
    if (!inWindow) return false;

    if (qty < (Number(r.min_qty) || 1)) return false;
    if (Number(r.min_spend) > 0 && lineTotal < Number(r.min_spend)) return false;

    const today = bizDate();
    if (r.starts_at && today < String(r.starts_at).slice(0, 10)) return false;
    if (r.ends_at && today > String(r.ends_at).slice(0, 10)) return false;
    return true;
  }

  function savingFor(r, price, qty) {
    const v = Number(r.adjust_value) || 0;
    let perUnit = 0;
    if (r.adjust_kind === 'percent_off') perUnit = price * v / 100;
    else if (r.adjust_kind === 'amount_off') perUnit = v;
    else if (r.adjust_kind === 'fixed') perUnit = Math.max(0, price - v);
    perUnit = Math.max(0, Math.min(price, perUnit));
    return r2(perUnit * qty);
  }

  /**
   * Resolve the best price rules for a basket.
   * @param {number} premisesId
   * @param {Array<{menu_item_id:number, category?:string, price:number, qty:number}>} lines
   * @param {Date} [when]
   */
  async function priceAdjustment(premisesIdValue, lines, when) {
    const clock = localClock(when);
    const rules = await db.prepare(
      'SELECT * FROM price_rules WHERE premises_id = ? AND active = 1 ORDER BY priority ASC, id ASC'
    ).all(Number(premisesIdValue));
    if (!rules.length) return { discount: 0, rules: [], price_rule_id: null, lines: [] };

    const basketTotal = lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
    const applied = new Map(); // rule id -> saving
    const perLine = [];
    let totalSaving = 0;
    let stackableUsed = false;

    for (const l of lines) {
      const price = Number(l.price) || 0;
      const qty = Number(l.qty) || 0;
      if (!price || !qty) continue;
      const lineTotal = price * qty;

      const candidates = rules.filter((r) => {
        if (r.scope === 'item') return Number(r.menu_item_id) === Number(l.menu_item_id);
        if (r.scope === 'category') return String(r.category || '') === String(l.category || '');
        return true;
      }).filter((r) => ruleMatches(r, clock, qty, lineTotal, basketTotal));

      if (!candidates.length) continue;

      // Non-stackable rules: only the single best one applies to the line.
      let best = null;
      let bestSaving = 0;
      for (const r of candidates) {
        const s = savingFor(r, price, qty);
        if (s > bestSaving) { bestSaving = s; best = r; }
      }
      if (!best) continue;

      if (!Number(best.stackable) && stackableUsed) {
        // Already used a non-stackable rule on another line - skip.
        continue;
      }
      if (!Number(best.stackable)) stackableUsed = true;

      totalSaving += bestSaving;
      applied.set(best.id, r2((applied.get(best.id) || 0) + bestSaving));
      perLine.push({
        menu_item_id: l.menu_item_id,
        base_price: r2(price),
        qty,
        saving: bestSaving,
        rule_id: best.id,
        rule_name: best.name
      });
    }

    const ruleList = [...applied.entries()].map(([id, saving]) => {
      const r = rules.find((x) => Number(x.id) === Number(id));
      return { id: Number(id), name: r ? r.name : `Rule ${id}`, kind: r ? r.kind : '', saving };
    }).sort((a, b) => b.saving - a.saving);

    return {
      discount: r2(Math.min(basketTotal, totalSaving)),
      rules: ruleList,
      price_rule_id: ruleList.length ? ruleList[0].id : null,
      lines: perLine,
      clock
    };
  }

  app.get('/api/price-rules', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'premises_id');
    res.json(await Promise.all((await db.prepare(
      `SELECT * FROM price_rules WHERE ${s.sql} ORDER BY priority, id`
    ).all(...s.params)).map((r) => ruleView(r))));
  });

  app.post('/api/price-rules', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const pid = premisesFor(req, b.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const name = String(b.name || '').trim();
    if (!name) return fail(res, 400, 'Give the rule a name');
    if (!ADJUST_KINDS.includes(b.adjust_kind)) return fail(res, 400, 'adjust_kind must be percent_off, amount_off or fixed');
    const value = num(b.adjust_value, 0);
    if (!(value > 0)) return fail(res, 400, 'adjust_value must be greater than zero');

    const info = await db.prepare(
      `INSERT INTO price_rules (premises_id, name, kind, scope, category, menu_item_id, days_mask,
         start_min, end_min, adjust_kind, adjust_value, min_qty, min_spend, priority, stackable,
         active, starts_at, ends_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(Number(pid), name.slice(0, 80),
      RULE_KINDS.includes(b.kind) ? b.kind : 'daypart',
      ['all', 'category', 'item'].includes(b.scope) ? b.scope : 'all',
      b.scope === 'category' ? String(b.category || '').slice(0, 40) || null : null,
      b.scope === 'item' ? Number(b.menu_item_id) || null : null,
      Number.isFinite(Number(b.days_mask)) ? Number(b.days_mask) : 127,
      Math.max(0, Math.min(1439, num(b.start_min, 0))),
      Math.max(0, Math.min(1439, num(b.end_min, 1439))),
      b.adjust_kind, r2(value),
      Math.max(1, num(b.min_qty, 1)), Math.max(0, num(b.min_spend, 0)),
      num(b.priority, 100), b.stackable ? 1 : 0,
      b.active === false ? 0 : 1,
      b.starts_at ? String(b.starts_at).slice(0, 10) : null,
      b.ends_at ? String(b.ends_at).slice(0, 10) : null,
      nowISO());

    await audit(req.user, 'PRICE_RULE_CREATE', `${name} (${b.adjust_kind} ${value})`, undefined, Number(pid));
    events.emit('price', { rule: name, kind: b.kind || 'daypart' }, { premises_id: Number(pid), actor: req.user.username });
    res.status(201).json(await ruleView(await db.prepare('SELECT * FROM price_rules WHERE id = ?').get(info.lastInsertRowid)));
  });

  app.patch('/api/price-rules/:id', requireBackOffice, async (req, res) => {
    const r = await db.prepare('SELECT * FROM price_rules WHERE id = ?').get(Number(req.params.id));
    if (!r) return fail(res, 404, 'Rule not found');
    if (!mayTouch(req, r.premises_id)) return fail(res, 403, 'That rule belongs to another premises');
    const b = req.body || {};
    const sets = [];
    const params = [];
    const map = {
      name: (v) => String(v).slice(0, 80),
      kind: (v) => (RULE_KINDS.includes(v) ? v : r.kind),
      scope: (v) => (['all', 'category', 'item'].includes(v) ? v : r.scope),
      category: (v) => String(v || '').slice(0, 40) || null,
      menu_item_id: (v) => Number(v) || null,
      days_mask: (v) => Math.max(0, Math.min(127, Number(v) || 0)),
      start_min: (v) => Math.max(0, Math.min(1439, Number(v) || 0)),
      end_min: (v) => Math.max(0, Math.min(1439, Number(v) || 0)),
      adjust_kind: (v) => (ADJUST_KINDS.includes(v) ? v : r.adjust_kind),
      adjust_value: (v) => r2(Math.max(0, Number(v) || 0)),
      min_qty: (v) => Math.max(1, Number(v) || 1),
      min_spend: (v) => Math.max(0, Number(v) || 0),
      priority: (v) => Number(v) || 100,
      stackable: (v) => (v ? 1 : 0),
      active: (v) => (v ? 1 : 0),
      starts_at: (v) => (v ? String(v).slice(0, 10) : null),
      ends_at: (v) => (v ? String(v).slice(0, 10) : null)
    };
    for (const [k, fn] of Object.entries(map)) {
      if (b[k] === undefined) continue;
      sets.push(`${k} = ?`);
      params.push(fn(b[k]));
    }
    if (!sets.length) return fail(res, 400, 'Nothing to update');
    params.push(r.id);
    await db.prepare(`UPDATE price_rules SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    await audit(req.user, 'PRICE_RULE_UPDATE', `rule #${r.id} updated`, undefined, r.premises_id);
    res.json(await ruleView(await db.prepare('SELECT * FROM price_rules WHERE id = ?').get(r.id)));
  });

  app.delete('/api/price-rules/:id', requireBackOffice, async (req, res) => {
    const r = await db.prepare('SELECT * FROM price_rules WHERE id = ?').get(Number(req.params.id));
    if (!r) return fail(res, 404, 'Rule not found');
    if (!mayTouch(req, r.premises_id)) return fail(res, 403, 'That rule belongs to another premises');
    await db.prepare('DELETE FROM price_rules WHERE id = ?').run(r.id);
    await audit(req.user, 'PRICE_RULE_DELETE', `rule #${r.id} deleted`, undefined, r.premises_id);
    res.json({ ok: true });
  });

  /** Live preview: what would a basket cost right now? */
  app.get('/api/price-rules/resolve', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const p = pidNum(pid);
    const menu = await db.prepare('SELECT id, name, category, price FROM menu_items WHERE premises_id = ? AND active = 1').all(p);
    const lines = menu.map((m) => ({ menu_item_id: m.id, category: m.category, price: m.price, qty: 1 }));
    const adj = await priceAdjustment(p, lines, new Date());
    const byRule = new Map(adj.lines.map((l) => [l.rule_id, l]));
    res.json({
      premises_id: p,
      clock: adj.clock,
      active_rules: adj.rules,
      total_if_one_of_each: adj.discount,
      menu: menu.map((m) => {
        const hit = adj.lines.find((l) => Number(l.menu_item_id) === Number(m.id));
        return {
          ...m,
          effective_price: hit ? r2(m.price - hit.saving) : m.price,
          rule: hit ? hit.rule_name : null,
          saving: hit ? hit.saving : 0
        };
      })
    });
  });

  /* ================================================================== */
  /* 10. Notification outbox                                            */
  /* ================================================================== */

  async function enqueue(pid, payload) {
    const info = await db.prepare(
      `INSERT INTO notifications (at, premises_id, channel, to_addr, subject, body, kind, order_id, status, created_by)
       VALUES (?,?,?,?,?,?,?,?, 'queued', ?)`
    ).run(nowISO(), pid, payload.channel || 'whatsapp',
      String(payload.to || '').slice(0, 120) || null,
      String(payload.subject || '').slice(0, 160) || null,
      String(payload.body || '').slice(0, 4000) || null,
      payload.kind || 'receipt',
      payload.order_id || null,
      payload.created_by || null);
    return info.lastInsertRowid;
  }

  app.get('/api/notifications', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const s = clause(scope, 'premises_id');
    const status = String(req.query.status || '').trim();
    const extra = status ? ' AND status = ?' : '';
    const params = status ? [...s.params, status] : s.params;
    res.json(await db.prepare(
      `SELECT * FROM notifications WHERE ${s.sql}${extra} ORDER BY at DESC LIMIT 200`
    ).all(...params));
  });

  app.post('/api/notifications/:id/sent', requireBackOffice, async (req, res) => {
    const n = await db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(req.params.id));
    if (!n) return fail(res, 404, 'Notification not found');
    if (!mayTouch(req, n.premises_id)) return fail(res, 403, 'That message belongs to another premises');
    await db.prepare("UPDATE notifications SET status = 'sent', sent_at = ?, attempts = attempts + 1 WHERE id = ?")
      .run(nowISO(), n.id);
    res.json(await db.prepare('SELECT * FROM notifications WHERE id = ?').get(n.id));
  });

  app.post('/api/notifications/:id/retry', requireBackOffice, async (req, res) => {
    const n = await db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(req.params.id));
    if (!n) return fail(res, 404, 'Notification not found');
    if (!mayTouch(req, n.premises_id)) return fail(res, 403, 'That message belongs to another premises');
    await db.prepare("UPDATE notifications SET status = 'queued', last_error = NULL, attempts = attempts + 1 WHERE id = ?")
      .run(n.id);
    res.json(await db.prepare('SELECT * FROM notifications WHERE id = ?').get(n.id));
  });

  app.post('/api/notifications/digest', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.body && req.body.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const p = pidNum(pid);
    const prem = await premisesRow(p);
    const day = bizDate();
    const s = await db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total, COALESCE(SUM(discount),0) AS disc,
              COALESCE(AVG(total),0) AS avg
       FROM orders WHERE premises_id = ? AND biz_date = ? AND status IN ('paid','part_refunded')`
    ).get(p, day);
    const body = [
      `${prem ? prem.name : 'Premises'} \u2014 ${day}`,
      `Sales: ${r2(s.total).toFixed(2)} across ${s.n} order(s)`,
      `Average ticket: ${r2(s.avg).toFixed(2)}`,
      `Discounts: ${r2(s.disc).toFixed(2)}`,
      `Generated by Ntando Till`
    ].join('\n');
    const id = await enqueue(p, {
      channel: String((req.body && req.body.channel) || (prem && prem.receipt_channel) || 'email'),
      to: String((req.body && req.body.to) || '') || null,
      subject: `Daily digest ${day}`, body, kind: 'digest', created_by: req.user.id
    });
    res.status(201).json(await db.prepare('SELECT * FROM notifications WHERE id = ?').get(id));
  });

  /* ================================================================== */
  /* 11. Hooks used by the checkout in api3                             */
  /* ================================================================== */

  function fiscalYearFor(bizDateStr, startMonth) {
    const y = Number(String(bizDateStr).slice(0, 4));
    const m = Number(String(bizDateStr).slice(5, 7));
    const sm = Math.max(1, Math.min(12, Number(startMonth) || 1));
    return m >= sm ? y : y - 1;
  }

  /** Issue the next gapless fiscal number for this premises + fiscal year. */
  async function assignFiscal(orderId) {
    const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
    if (!order || order.fiscal_no) return order ? order.fiscal_no : null;
    const prem = await premisesRow(order.premises_id);
    if (!prem) return null;

    const year = fiscalYearFor(order.biz_date, prem.fiscal_start_month);
    const prefix = prem.fiscal_prefix || prem.code;
    const last = await db.prepare(
      `SELECT fiscal_no FROM orders WHERE premises_id = ? AND fiscal_year = ?
         AND fiscal_no IS NOT NULL ORDER BY id DESC LIMIT 1`
    ).get(prem.id, year);

    let next = 1;
    if (last && last.fiscal_no) {
      const tail = parseInt(String(last.fiscal_no).split('-').pop(), 10);
      if (Number.isFinite(tail)) next = tail + 1;
    }
    let fiscalNo;
    do {
      fiscalNo = `${prefix}-${year}-${String(next++).padStart(6, '0')}`;
    } while (await db.prepare('SELECT 1 FROM orders WHERE premises_id = ? AND fiscal_no = ?').get(prem.id, fiscalNo));

    await db.prepare('UPDATE orders SET fiscal_no = ?, fiscal_year = ? WHERE id = ?').run(fiscalNo, year, order.id);
    return fiscalNo;
  }

  function receiptText(order, items, prem) {
    const sym = (prem && prem.currency_symbol) || '$';
    const lines = items.map((i) =>
      `${i.qty} x ${i.name}  ${sym}${r2(i.line_total).toFixed(2)}`);
    return [
      prem ? prem.name : 'Ntando Till',
      `Receipt ${order.fiscal_no || order.ref}`,
      `Ref ${order.ref}  ${String(order.created_at).slice(0, 16).replace('T', ' ')}`,
      '---',
      ...lines,
      '---',
      `Total ${sym}${r2(order.total).toFixed(2)}`,
      `Paid by ${order.payment_method}`,
      prem && prem.receipt_footer ? prem.receipt_footer : 'Thank you',
      `/invoice/${order.invoice_token}`
    ].join('\n');
  }

  /**
   * Called by the checkout once the sale is committed.
   * Numbers the sale, publishes it to the live hub, queues the digital
   * receipt and records any dynamic-pricing saving.
   */
  async function afterSale(info) {
    const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(info.orderId));
    if (!order) return null;
    const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
    const prem = await premisesRow(order.premises_id);

    const fiscalNo = await assignFiscal(order.id);

    if (info.pricing && info.pricing.discount > 0) {
      await db.prepare('UPDATE orders SET price_rule_id = ?, price_saving = ? WHERE id = ?')
        .run(info.pricing.price_rule_id || null, r2(info.pricing.discount), order.id);
    }

    events.emit('sale', {
      order_id: order.id,
      ref: order.ref,
      fiscal_no: fiscalNo,
      total: order.total,
      method: order.payment_method,
      items: items.length,
      order_type: order.order_type,
      operator: info.user ? info.user.full_name || info.user.username : null
    }, { premises_id: order.premises_id, actor: info.user ? info.user.username : null, amount: order.total, ref: order.ref });

    /* Digital receipt: only when the store has opted into a channel and we
       have somewhere to send it. Nothing is dispatched from here - the
       outbox is drained by the store's gateway, so a dead phone number can
       never fail a sale. */
    if (prem && prem.receipt_channel && prem.receipt_channel !== 'none' && order.customer_id) {
      const cust = await db.prepare('SELECT * FROM customers WHERE id = ?').get(order.customer_id);
      const to = prem.receipt_channel === 'email'
        ? (cust && cust.email) : (cust && cust.phone);
      if (to) {
        await enqueue(order.premises_id, {
          channel: prem.receipt_channel,
          to,
          subject: `Your receipt ${fiscalNo || order.ref}`,
          body: receiptText(order, items, prem),
          kind: 'receipt',
          order_id: order.id,
          created_by: info.user ? info.user.id : null
        });
      }
    }

    return { fiscal_no: fiscalNo };
  }

  /* Expose the hooks for api3 and other modules. */
  app.locals.til6 = {
    afterSale,
    assignFiscal,
    priceAdjustment,
    enqueue,
    receiptText,
    fiscalYearFor,
    localClock,
    forecast,
    risk,
    chain,
    events
  };

  /* ================================================================== */
  /* 12. Store-level intelligence roll-up for the dashboard             */
  /* ================================================================== */

  app.get('/api/intelligence/overview', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, req.query.premises_id);
    if (!pid) return fail(res, 400, 'premises_id required');
    const p = pidNum(pid);
    const prem = await premisesRow(p);

    const rev = await forecast.revenueForecast(db, p, { horizon: 7, lookback: 84, today: bizDate() });
    const demand = await forecast.demandForecast(db, p, { horizon: 7, lookback: 84, today: bizDate() });
    const riskResult = await risk.scan(db, p, { days: 30, today: bizDate() });

    const tomorrow = rev.days[0] || null;
    const recipeCount = (await db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE premises_id = ? AND active = 1').get(p)).n;
    const openFindings = (await db.prepare(
      "SELECT COUNT(*) AS n FROM risk_events WHERE premises_id = ? AND status = 'open'"
    ).get(p)).n;
    const devices = (await db.prepare('SELECT COUNT(*) AS n FROM devices WHERE premises_id = ? AND active = 1').get(p)).n;
    const online = (await db.prepare(
      'SELECT COUNT(*) AS n FROM devices WHERE premises_id = ? AND active = 1 AND last_seen > ?'
    ).get(p, new Date(Date.now() - 5 * 60000).toISOString())).n;

    res.json({
      premises_id: p,
      premises_name: prem ? prem.name : '',
      currency_symbol: prem ? prem.currency_symbol : '$',
      generated_for: bizDate(),
      tomorrow: tomorrow ? {
        date: tomorrow.date,
        revenue: tomorrow.revenue,
        orders: tomorrow.orders,
        avg_ticket: tomorrow.avg_ticket,
        low: tomorrow.low,
        high: tomorrow.high
      } : null,
      week_projected: rev.projected_total,
      forecast_confidence: rev.confidence,
      forecast_wape: rev.accuracy ? rev.accuracy.wape : null,
      top_movers: demand.items.slice(0, 5).map((i) => ({
        name: i.name, forecast_total: i.forecast_total, trend: i.trend
      })),
      risk: {
        store_score: riskResult.operators.length ? riskResult.operators[0].score : 0,
        findings: riskResult.events.length,
        critical: riskResult.summary.critical,
        high: riskResult.summary.high,
        open_findings: openFindings,
        value_at_risk: riskResult.summary.value_at_risk,
        threshold: (prem && prem.risk_threshold) || 60
      },
      recipes: recipeCount,
      devices: { registered: devices, online },
      live_clients: events.stats().clients
    });
  });

  /* ================================================================== */
  /* 13. Health / version                                               */
  /* ================================================================== */

  app.get('/api/v6/status', requireBackOffice, async (req, res) => {
    res.json({
      version: 6,
      release: '2027 readiness',
      modules: {
        live_sse: true,
        forecasting: true,
        risk_engine: true,
        recipes: true,
        variance: true,
        stock_counts: true,
        audit_chain: true,
        fiscal_numbering: true,
        devices: true,
        price_rules: true,
        notifications: true
      },
      counts: {
        recipes: (await db.prepare('SELECT COUNT(*) AS n FROM recipes').get()).n,
        stock_counts: (await db.prepare('SELECT COUNT(*) AS n FROM stock_counts').get()).n,
        price_rules: (await db.prepare('SELECT COUNT(*) AS n FROM price_rules').get()).n,
        devices: (await db.prepare('SELECT COUNT(*) AS n FROM devices').get()).n,
        risk_events: (await db.prepare('SELECT COUNT(*) AS n FROM risk_events').get()).n,
        notifications: (await db.prepare('SELECT COUNT(*) AS n FROM notifications').get()).n,
        audit_rows: (await db.prepare('SELECT COUNT(*) AS n FROM audit_log').get()).n
      },
      live: events.stats(),
      at: nowISO()
    });
  });
};
