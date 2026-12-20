'use strict';

/* ==================================================================== */
/* TIL v5 API - smart procurement                                       */
/*                                                                      */
/*   Suppliers        - per premises, with lead time                    */
/*   Reorder engine   - sales velocity (7d weighted over 28d) against   */
/*                      stock, lead time and cover days -> what to buy  */
/*   Purchase orders  - draft -> ordered -> partial/received, printable */
/*   Receiving        - books stock movements, moving-average cost and  */
/*                      (optionally) a "Stock purchases" expense        */
/*                                                                      */
/* Same isolation rules as v2-v4: managers never see another premises.  */
/* ==================================================================== */

const PO_STATES = ['draft', 'ordered', 'partial', 'received', 'cancelled'];
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

module.exports = function register(app, ctx) {
  const { db, requireBackOffice, scopeOf, audit, fail, money, bizDate, nowISO } = ctx;

  /* ------------------------------ scope ------------------------------ */

  /** Scoped users are pinned to their premises; admins pass premises_id. */
  function premisesFor(req, requested) {
    if (scopeOf(req.user) !== null) return Number(req.user.premises_id);
    const n = Number(requested);
    return n > 0 ? n : null;
  }

  function clause(scope, col) {
    return scope === null ? { sql: '1=1', params: [] } : { sql: `${col} = ?`, params: [scope] };
  }

  function mayTouch(req, premisesId) {
    return scopeOf(req.user) === null || Number(premisesId) === Number(req.user.premises_id);
  }

  async function loadPo(req, res) {
    const po = await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(Number(req.params.id));
    if (!po) { fail(res, 404, 'Purchase order not found'); return null; }
    if (!mayTouch(req, po.premises_id)) { fail(res, 403, 'That order belongs to another premises'); return null; }
    return po;
  }

  async function poView(po) {
    const lines = await db.prepare('SELECT * FROM purchase_order_lines WHERE po_id = ? ORDER BY id').all(po.id);
    const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(po.supplier_id);
    const prem = await db.prepare('SELECT code, name, currency_symbol FROM premises WHERE id = ?').get(po.premises_id);
    return {
      ...po,
      supplier_name: supplier ? supplier.name : '-',
      supplier,
      premises_code: prem ? prem.code : '',
      premises_name: prem ? prem.name : '',
      currency_symbol: prem ? prem.currency_symbol : '$',
      lines,
      received_value: r2(lines.reduce((s, l) => s + l.qty_received * l.unit_cost, 0)),
      overdue: !!(po.expected_on && ['ordered', 'partial'].includes(po.status) && po.expected_on < bizDate())
    };
  }

  async function nextPoNo(premisesId) {
    const code = (await db.prepare('SELECT code FROM premises WHERE id = ?').get(premisesId)).code;
    const d = bizDate().replace(/-/g, '');
    let n = (await db.prepare('SELECT COUNT(*) AS c FROM purchase_orders WHERE premises_id = ? AND po_no LIKE ?')
      .get(premisesId, `PO-${code}-${d}-%`)).c + 1;
    let no;
    do { no = `PO-${code}-${d}-${String(n++).padStart(3, '0')}`; }
    while (await db.prepare('SELECT 1 FROM purchase_orders WHERE po_no = ?').get(no));
    return no;
  }

  /* ================================================================== */
  /* Suppliers                                                           */
  /* ================================================================== */

  app.get('/api/procurement/suppliers', requireBackOffice, async (req, res) => {
    const s = clause(premisesFor(req, req.query.premises_id), 's.premises_id');
    const rows = await db.prepare(
      `SELECT s.*, p.code AS premises_code,
         (SELECT COUNT(*) FROM menu_items m WHERE m.supplier_id = s.id AND m.active = 1) AS item_count,
         (SELECT COUNT(*) FROM purchase_orders o WHERE o.supplier_id = s.id) AS po_count,
         (SELECT COALESCE(SUM(l.qty_received * l.unit_cost), 0)
            FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id
            WHERE o.supplier_id = s.id AND o.created_at >= ?) AS spend_90d
       FROM suppliers s JOIN premises p ON p.id = s.premises_id
       WHERE ${s.sql} ORDER BY s.active DESC, s.name`
    ).all(new Date(Date.now() - 90 * 86400000).toISOString(), ...s.params);
    res.json(rows.map((r) => ({ ...r, spend_90d: r2(r.spend_90d) })));
  });

  function readSupplier(b, cur) {
    const name = b.name !== undefined ? String(b.name).trim() : cur.name;
    if (!name) return { error: 'Supplier name is required' };
    const text = (v, c, max) => (v === undefined ? c : (String(v).trim().slice(0, max) || null));
    const lead = b.lead_days !== undefined ? Math.round(Number(b.lead_days)) : cur.lead_days;
    if (!Number.isFinite(lead) || lead < 0 || lead > 60) return { error: 'Lead time must be 0-60 days' };
    return {
      name: name.slice(0, 80),
      contact: text(b.contact, cur.contact, 80),
      phone: text(b.phone, cur.phone, 40),
      email: text(b.email, cur.email, 120),
      notes: text(b.notes, cur.notes, 300),
      lead_days: lead,
      active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active
    };
  }

  app.post('/api/procurement/suppliers', requireBackOffice, async (req, res) => {
    const pid = premisesFor(req, (req.body || {}).premises_id);
    if (!pid) return fail(res, 400, 'Choose a premises');
    const v = readSupplier(req.body || {}, { lead_days: 2, active: 1 });
    if (v.error) return fail(res, 400, v.error);
    const dupe = await db.prepare('SELECT id FROM suppliers WHERE premises_id = ? AND LOWER(name) = LOWER(?)')
      .get(pid, v.name);
    if (dupe) return fail(res, 409, 'That supplier already exists for this premises');
    const id = (await db.prepare(
      `INSERT INTO suppliers (premises_id, name, contact, phone, email, lead_days, notes, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(pid, v.name, v.contact, v.phone, v.email, v.lead_days, v.notes, v.active, nowISO())).lastInsertRowid;
    await audit(req.user, 'SUPPLIER_CREATE', v.name, undefined, pid);
    res.json({ supplier: await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) });
  });

  app.patch('/api/procurement/suppliers/:id', requireBackOffice, async (req, res) => {
    const cur = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(req.params.id));
    if (!cur) return fail(res, 404, 'Supplier not found');
    if (!mayTouch(req, cur.premises_id)) return fail(res, 403, 'That supplier belongs to another premises');
    const v = readSupplier(req.body || {}, cur);
    if (v.error) return fail(res, 400, v.error);
    await db.prepare(
      `UPDATE suppliers SET name=?, contact=?, phone=?, email=?, lead_days=?, notes=?, active=? WHERE id=?`
    ).run(v.name, v.contact, v.phone, v.email, v.lead_days, v.notes, v.active, cur.id);
    await audit(req.user, 'SUPPLIER_UPDATE', v.name, undefined, cur.premises_id);
    res.json({ supplier: await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(cur.id) });
  });

  /** Link an item to a supplier and set how it is bought (pack size). */
  app.patch('/api/procurement/items/:id', requireBackOffice, async (req, res) => {
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id));
    if (!item) return fail(res, 404, 'Item not found');
    if (!mayTouch(req, item.premises_id)) return fail(res, 403, 'That item belongs to another premises');
    const b = req.body || {};
    let supplierId = item.supplier_id;
    if (b.supplier_id !== undefined) {
      if (b.supplier_id === null || b.supplier_id === '') supplierId = null;
      else {
        const s = await db.prepare('SELECT * FROM suppliers WHERE id = ? AND premises_id = ?')
          .get(Number(b.supplier_id), item.premises_id);
        if (!s) return fail(res, 400, 'Supplier not found for this premises');
        supplierId = s.id;
      }
    }
    const pack = b.pack_size !== undefined ? Number(b.pack_size) : item.pack_size;
    if (!(pack > 0) || pack > 100000) return fail(res, 400, 'Pack size must be greater than zero');
    const low = b.low_stock_at !== undefined ? Number(b.low_stock_at) : item.low_stock_at;
    if (!(low >= 0)) return fail(res, 400, 'Low-stock level cannot be negative');
    await db.prepare('UPDATE menu_items SET supplier_id = ?, pack_size = ?, low_stock_at = ?, track_stock = 1 WHERE id = ?')
      .run(supplierId, pack, low, item.id);
    await audit(req.user, 'ITEM_SUPPLIER', `${item.name} supplier=${supplierId || 'none'} pack=${pack}`, undefined, item.premises_id);
    res.json({ item: await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(item.id) });
  });

  /* ================================================================== */
  /* Reorder engine                                                      */
  /* ================================================================== */

  /**
   * Velocity = 60% last-7-day run rate + 40% last-28-day run rate, so a
   * product that has just taken off (or died) is noticed within the week
   * without one bad day swinging the order.
   */
  async function computeSuggestions(scope, { cover }) {
    const s = clause(scope, 'm.premises_id');
    const today = bizDate();
    const d7 = addDays(today, -7);
    const d28 = addDays(today, -28);
    const items = await db.prepare(
      `SELECT m.id, m.premises_id, m.category, m.name, m.sku, m.cost, m.price, m.stock_qty,
              m.low_stock_at, m.supplier_id, m.pack_size, p.code AS premises_code,
              sp.name AS supplier_name, sp.lead_days,
              COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                        WHERE oi.menu_item_id = m.id AND o.status != 'void' AND o.biz_date > ?), 0) AS sold_7,
              COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                        WHERE oi.menu_item_id = m.id AND o.status != 'void' AND o.biz_date > ?), 0) AS sold_28,
              COALESCE((SELECT SUM(l.qty_ordered - l.qty_received)
                        FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id
                        WHERE l.menu_item_id = m.id AND o.status IN ('draft','ordered','partial')), 0) AS on_order
       FROM menu_items m
       JOIN premises p ON p.id = m.premises_id
       LEFT JOIN suppliers sp ON sp.id = m.supplier_id
       WHERE ${s.sql} AND m.track_stock = 1 AND m.active = 1
       ORDER BY m.name`
    ).all(d7, d28, ...s.params);

    const out = [];
    for (const m of items) {
      const v7 = m.sold_7 / 7;
      const v28 = m.sold_28 / 28;
      const velocity = r3(0.6 * v7 + 0.4 * v28);
      const lead = m.supplier_id ? m.lead_days : 2;
      const stock = Number(m.stock_qty);
      const incoming = Number(m.on_order);
      const daysCover = velocity > 0 ? r2(stock / velocity) : null;

      // Aim to hold lead time + cover days of stock, never below the low-stock line.
      const target = Math.max(velocity * (lead + cover), Number(m.low_stock_at) || 0);
      let need = target - stock - incoming;
      if (need > 0) {
        const pack = Number(m.pack_size) > 0 ? Number(m.pack_size) : 1;
        need = Math.ceil(need / pack - 1e-9) * pack;
      } else need = 0;

      let urgency = 'ok';
      if (stock <= 0 && (velocity > 0 || m.low_stock_at > 0)) urgency = 'stockout';
      else if (daysCover !== null && daysCover <= lead) urgency = 'critical';
      else if (stock <= m.low_stock_at || (daysCover !== null && daysCover <= lead + cover / 2)) urgency = 'low';

      if (need <= 0 && urgency === 'ok') continue;
      if (need <= 0 && incoming > 0) continue; // already covered by an open order

      out.push({
        id: m.id, premises_id: m.premises_id, premises_code: m.premises_code,
        name: m.name, category: m.category, sku: m.sku,
        stock, low_stock_at: m.low_stock_at, on_order: incoming,
        velocity, sold_7: m.sold_7, sold_28: m.sold_28,
        trend: v28 > 0 ? r2(((v7 - v28) / v28) * 100) : null,
        days_cover: daysCover, lead_days: lead,
        supplier_id: m.supplier_id, supplier_name: m.supplier_name,
        pack_size: m.pack_size, unit_cost: m.cost,
        suggested_qty: need, est_cost: r2(need * m.cost), urgency
      });
    }
    const rank = { stockout: 0, critical: 1, low: 2, ok: 3 };
    out.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.days_cover ?? 1e9) - (b.days_cover ?? 1e9));
    return out;
  }

  app.get('/api/procurement/suggestions', requireBackOffice, async (req, res) => {
    const scope = premisesFor(req, req.query.premises_id);
    const cover = Math.max(1, Math.min(60, Math.round(Number(req.query.cover) || 7)));
    const rows = await computeSuggestions(scope, { cover });
    res.json({
      cover_days: cover,
      generated_at: nowISO(),
      items: rows,
      totals: {
        items: rows.length,
        stockouts: rows.filter((r) => r.urgency === 'stockout').length,
        critical: rows.filter((r) => r.urgency === 'critical').length,
        est_cost: r2(rows.reduce((t, r) => t + r.est_cost, 0)),
        unassigned: rows.filter((r) => !r.supplier_id && r.suggested_qty > 0).length
      }
    });
  });

  app.get('/api/procurement/summary', requireBackOffice, async (req, res) => {
    const scope = premisesFor(req, req.query.premises_id);
    const s = clause(scope, 'o.premises_id');
    const open = await db.prepare(
      `SELECT o.status, COUNT(*) AS c, COALESCE(SUM(o.total), 0) AS v FROM purchase_orders o
       WHERE ${s.sql} AND o.status IN ('draft','ordered','partial') GROUP BY o.status`
    ).all(...s.params);
    const overdue = (await db.prepare(
      `SELECT COUNT(*) AS c FROM purchase_orders o WHERE ${s.sql}
       AND o.status IN ('ordered','partial') AND o.expected_on IS NOT NULL AND o.expected_on < ?`
    ).get(...s.params, bizDate())).c;
    const spend30 = (await db.prepare(
      `SELECT COALESCE(SUM(l.qty_received * l.unit_cost), 0) AS v
       FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id
       WHERE ${s.sql} AND o.created_at >= ?`
    ).get(...s.params, new Date(Date.now() - 30 * 86400000).toISOString())).v;
    const sug = await computeSuggestions(scope, { cover: 7 });
    const by = (k) => open.find((r) => r.status === k) || { c: 0, v: 0 };
    res.json({
      draft: by('draft').c,
      ordered: by('ordered').c + by('partial').c,
      open_value: r2(open.reduce((t, r) => t + r.v, 0)),
      overdue,
      spend_30d: r2(spend30),
      stockouts: sug.filter((r) => r.urgency === 'stockout').length,
      critical: sug.filter((r) => r.urgency === 'critical').length,
      to_order: sug.filter((r) => r.suggested_qty > 0).length
    });
  });

  /* ================================================================== */
  /* Purchase orders                                                     */
  /* ================================================================== */

  async function cleanLines(rawLines, premisesId, supplierId) {
    if (!Array.isArray(rawLines) || !rawLines.length) return { error: 'Add at least one line' };
    const seen = new Set();
    const lines = [];
    for (const l of rawLines) {
      const item = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?')
        .get(Number(l.menu_item_id), premisesId);
      if (!item) return { error: `Item ${l.menu_item_id} is not on this premises' menu` };
      if (seen.has(item.id)) return { error: `${item.name} appears twice` };
      seen.add(item.id);
      const qty = Number(l.qty);
      if (!(qty > 0) || qty > 1000000) return { error: `Quantity for ${item.name} must be greater than zero` };
      const cost = l.unit_cost !== undefined && l.unit_cost !== '' ? Number(l.unit_cost) : Number(item.cost) || 0;
      if (!(cost >= 0)) return { error: `Cost for ${item.name} cannot be negative` };
      lines.push({ item, qty: r3(qty), cost: money(cost) });
    }
    return { lines };
  }

  async function writeLines(poId, lines) {
    await db.prepare('DELETE FROM purchase_order_lines WHERE po_id = ?').run(poId);
    const ins = db.prepare(
      `INSERT INTO purchase_order_lines (po_id, menu_item_id, name, qty_ordered, unit_cost) VALUES (?,?,?,?,?)`
    );
    let total = 0;
    for (const l of lines) {
      await ins.run(poId, l.item.id, l.item.name, l.qty, l.cost);
      total += l.qty * l.cost;
    }
    await db.prepare('UPDATE purchase_orders SET total = ? WHERE id = ?').run(r2(total), poId);
  }

  async function createPo(req, premisesId, supplier, rawLines, extra = {}) {
    const clean = await cleanLines(rawLines, premisesId, supplier.id);
    if (clean.error) return clean;
    let expected = extra.expected_on && /^\d{4}-\d{2}-\d{2}$/.test(extra.expected_on) ? extra.expected_on : null;
    if (!expected) expected = addDays(bizDate(), supplier.lead_days || 0);
    const id = await db.transaction(async () => {
      const poId = (await db.prepare(
        `INSERT INTO purchase_orders (po_no, premises_id, supplier_id, status, created_by, created_at, expected_on, note)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(await nextPoNo(premisesId), premisesId, supplier.id, 'draft', req.user.id, nowISO(), expected,
        String(extra.note || '').slice(0, 300) || null)).lastInsertRowid;
      await writeLines(poId, clean.lines);
      return poId;
    })();
    return { id };
  }

  app.get('/api/procurement/orders', requireBackOffice, async (req, res) => {
    const s = clause(premisesFor(req, req.query.premises_id), 'o.premises_id');
    const status = PO_STATES.includes(req.query.status) ? req.query.status : null;
    const rows = await db.prepare(
      `SELECT o.*, sp.name AS supplier_name, p.code AS premises_code,
         (SELECT COUNT(*) FROM purchase_order_lines l WHERE l.po_id = o.id) AS line_count
       FROM purchase_orders o JOIN suppliers sp ON sp.id = o.supplier_id JOIN premises p ON p.id = o.premises_id
       WHERE ${s.sql}${status ? ' AND o.status = ?' : ''} ORDER BY o.id DESC LIMIT 200`
    ).all(...s.params, ...(status ? [status] : []));
    const today = bizDate();
    res.json(rows.map((r) => ({
      ...r, overdue: !!(r.expected_on && ['ordered', 'partial'].includes(r.status) && r.expected_on < today)
    })));
  });

  app.get('/api/procurement/orders/:id', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, res);
    if (po) res.json(await poView(po));
  });

  app.post('/api/procurement/orders', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(b.supplier_id));
    if (!supplier) return fail(res, 400, 'Choose a supplier');
    if (!mayTouch(req, supplier.premises_id)) return fail(res, 403, 'That supplier belongs to another premises');
    const r = await createPo(req, supplier.premises_id, supplier, b.lines, b);
    if (r.error) return fail(res, 400, r.error);
    const po = await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(r.id);
    await audit(req.user, 'PO_CREATE', `${po.po_no} ${supplier.name}`, po.total, po.premises_id);
    res.json(await poView(po));
  });

  /** One click: turn the reorder suggestions into one draft PO per supplier. */
  app.post('/api/procurement/orders/auto', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const scope = premisesFor(req, b.premises_id);
    if (scope === null) return fail(res, 400, 'Choose a premises first');
    const cover = Math.max(1, Math.min(60, Math.round(Number(b.cover) || 7)));
    const only = Array.isArray(b.item_ids) && b.item_ids.length ? new Set(b.item_ids.map(Number)) : null;
    const rows = (await computeSuggestions(scope, { cover }))
      .filter((r) => r.suggested_qty > 0 && (!only || only.has(r.id)));

    const groups = new Map();
    const skipped = [];
    for (const r of rows) {
      if (!r.supplier_id) { skipped.push(r.name); continue; }
      if (!groups.has(r.supplier_id)) groups.set(r.supplier_id, []);
      groups.get(r.supplier_id).push({ menu_item_id: r.id, qty: r.suggested_qty, unit_cost: r.unit_cost });
    }
    const created = [];
    for (const [supplierId, lines] of groups) {
      const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
      if (!supplier || !supplier.active) { skipped.push(...lines.map((l) => `item ${l.menu_item_id}`)); continue; }
      const r = await createPo(req, scope, supplier, lines, { note: `Auto-drafted from reorder suggestions (${cover}-day cover)` });
      if (r.error) { skipped.push(`${supplier.name}: ${r.error}`); continue; }
      const po = await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(r.id);
      await audit(req.user, 'PO_CREATE', `${po.po_no} ${supplier.name} (auto)`, po.total, scope);
      created.push({ id: po.id, po_no: po.po_no, supplier: supplier.name, total: po.total, lines: lines.length });
    }
    res.json({ created, skipped });
  });

  app.patch('/api/procurement/orders/:id', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, res);
    if (!po) return;
    if (po.status !== 'draft') return fail(res, 409, 'Only draft orders can be edited');
    const b = req.body || {};
    await db.transaction(async () => {
      if (b.lines !== undefined) {
        const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(po.supplier_id);
        const clean = await cleanLines(b.lines, po.premises_id, supplier.id);
        if (clean.error) throw new Error(clean.error);
        await writeLines(po.id, clean.lines);
      }
      if (b.expected_on !== undefined) {
        const e = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expected_on)) ? b.expected_on : null;
        await db.prepare('UPDATE purchase_orders SET expected_on = ? WHERE id = ?').run(e, po.id);
      }
      if (b.note !== undefined) {
        await db.prepare('UPDATE purchase_orders SET note = ? WHERE id = ?')
          .run(String(b.note).slice(0, 300) || null, po.id);
      }
    })();
    res.json(await poView(await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id)));
  });

  app.post('/api/procurement/orders/:id/send', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, res);
    if (!po) return;
    if (po.status !== 'draft') return fail(res, 409, 'Only draft orders can be sent');
    const n = (await db.prepare('SELECT COUNT(*) AS c FROM purchase_order_lines WHERE po_id = ?').get(po.id)).c;
    if (!n) return fail(res, 400, 'This order has no lines');
    await db.prepare(`UPDATE purchase_orders SET status = 'ordered', ordered_at = ? WHERE id = ?`).run(nowISO(), po.id);
    await audit(req.user, 'PO_ORDERED', po.po_no, po.total, po.premises_id);
    res.json(await poView(await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id)));
  });

  app.post('/api/procurement/orders/:id/cancel', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, res);
    if (!po) return;
    if (!['draft', 'ordered'].includes(po.status)) return fail(res, 409, 'This order can no longer be cancelled');
    await db.prepare(`UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?`).run(po.id);
    await audit(req.user, 'PO_CANCEL', po.po_no, po.total, po.premises_id);
    res.json(await poView(await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id)));
  });

  /**
   * Receive goods. body: { lines: [{ line_id, qty, unit_cost? }], pay?: bool,
   * payment_method?, reference? }. Each received unit becomes a stock
   * movement; item cost becomes the moving average so margins stay honest.
   */
  app.post('/api/procurement/orders/:id/receive', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, res);
    if (!po) return;
    if (!['ordered', 'partial'].includes(po.status)) return fail(res, 409, 'Send the order to the supplier before receiving');
    const b = req.body || {};
    const incoming = Array.isArray(b.lines) ? b.lines : [];
    if (!incoming.length) return fail(res, 400, 'Enter the quantities received');

    const getLine = db.prepare('SELECT * FROM purchase_order_lines WHERE id = ? AND po_id = ?');
    const work = [];
    for (const r of incoming) {
      const line = await getLine.get(Number(r.line_id), po.id);
      if (!line) return fail(res, 400, 'Unknown order line');
      const qty = Number(r.qty);
      if (!(qty >= 0)) return fail(res, 400, `Invalid quantity for ${line.name}`);
      if (qty === 0) continue;
      const cost = r.unit_cost !== undefined && r.unit_cost !== '' ? Number(r.unit_cost) : line.unit_cost;
      if (!(cost >= 0)) return fail(res, 400, `Invalid cost for ${line.name}`);
      work.push({ line, qty: r3(qty), cost: money(cost) });
    }
    if (!work.length) return fail(res, 400, 'Nothing received');

    const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(po.supplier_id);
    let value = 0;
    const result = await db.transaction(async () => {
      for (const w of work) {
        const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(w.line.menu_item_id);
        const stock = Number(item.stock_qty);
        const balance = r3(stock + w.qty);
        const avg = balance > 0
          ? money((Math.max(0, stock) * (Number(item.cost) || 0) + w.qty * w.cost) / (Math.max(0, stock) + w.qty))
          : w.cost;
        await db.prepare('UPDATE menu_items SET stock_qty = ?, cost = ?, track_stock = 1 WHERE id = ?')
          .run(balance, avg, item.id);
        await db.prepare(
          `INSERT INTO stock_movements (premises_id, menu_item_id, delta, balance, reason, reference, user_id, at)
           VALUES (?,?,?,?,?,?,?,?)`
        ).run(po.premises_id, item.id, w.qty, balance, 'purchase', po.po_no, req.user.id, nowISO());
        await db.prepare('UPDATE purchase_order_lines SET qty_received = qty_received + ?, unit_cost = ? WHERE id = ?')
          .run(w.qty, w.cost, w.line.id);
        value += w.qty * w.cost;
      }
      const lines = await db.prepare('SELECT qty_ordered, qty_received, unit_cost FROM purchase_order_lines WHERE po_id = ?')
        .all(po.id);
      const complete = lines.every((l) => l.qty_received + 1e-9 >= l.qty_ordered);
      const total = r2(lines.reduce((t, l) => t + l.qty_ordered * l.unit_cost, 0));
      await db.prepare('UPDATE purchase_orders SET status = ?, received_at = ?, total = ? WHERE id = ?')
        .run(complete ? 'received' : 'partial', nowISO(), total, po.id);

      let expenseId = null;
      if (b.pay && value > 0) {
        const method = ['cash', 'card', 'mobile', 'transfer'].includes(b.payment_method) ? b.payment_method : 'transfer';
        expenseId = (await db.prepare(
          `INSERT INTO expenses (premises_id, biz_date, category, supplier, description, amount,
             payment_method, reference, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`
        ).run(po.premises_id, bizDate(), 'Stock purchases', supplier.name,
          `Goods received on ${po.po_no}`, r2(value), method,
          String(b.reference || '').slice(0, 60) || po.po_no, req.user.id, nowISO())).lastInsertRowid;
        await db.prepare('UPDATE purchase_orders SET paid = paid + 1 WHERE id = ?').run(po.id);
      }
      return { complete, expenseId };
    })();

    await audit(req.user, 'PO_RECEIVE', `${po.po_no} ${result.complete ? 'complete' : 'partial'}`, r2(value), po.premises_id);
    res.json({ ...await poView(await db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id)),
      received_now: r2(value), expense_id: result.expenseId });
  });

  /* ------------------------ printable purchase order ------------------ */

  app.get('/procurement/po/:id', requireBackOffice, async (req, res) => {
    const po = await loadPo(req, { status: () => ({ json: () => res.status(404).send('Not found') }) });
    if (!po) return;
    const v = await poView(po);
    const sym = esc(v.currency_symbol || '$');
    const rows = v.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="n">${l.qty_ordered}</td>
      <td class="n">${sym}${l.unit_cost.toFixed(2)}</td><td class="n">${sym}${(l.qty_ordered * l.unit_cost).toFixed(2)}</td></tr>`).join('');
    const sup = v.supplier || {};
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(v.po_no)}</title>
<link rel="stylesheet" href="/po-print.css"></head><body>
<header><img src="/logo.svg" alt="" width="44" height="44"><div><h1>Purchase order</h1><p>${esc(v.po_no)}</p></div>
<span class="st">${esc(v.status)}</span></header>
<section class="two"><div><h3>Deliver to</h3><p><strong>${esc(v.premises_name)}</strong><br>${esc(v.premises_code)}</p></div>
<div><h3>Supplier</h3><p><strong>${esc(sup.name)}</strong><br>${esc(sup.contact || '')} ${esc(sup.phone || '')}<br>${esc(sup.email || '')}</p></div>
<div><h3>Dates</h3><p>Raised ${esc(String(v.created_at).slice(0, 10))}<br>Expected ${esc(v.expected_on || '-')}</p></div></section>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit cost</th><th class="n">Line total</th></tr></thead>
<tbody>${rows}</tbody><tfoot><tr><td colspan="3">Total</td><td class="n">${sym}${v.total.toFixed(2)}</td></tr></tfoot></table>
${v.note ? `<p class="note">${esc(v.note)}</p>` : ''}
<footer>Ntando Till - Built by NK-Mods x Ntandomods</footer>
<script src="/po-print.js"></script></body></html>`);
  });
};
