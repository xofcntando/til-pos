'use strict';

/* ==================================================================== */
/* TIL v8 API                                                           */
/*                                                                      */
/*   Customer accounts - ledger, store credit, credit sales, points     */
/*   Table tabs        - open a tab, add orders, split bills, tips      */
/*   Digital receipts  - public share link, QR, WhatsApp / SMS share    */
/*                                                                      */
/* Same premises isolation rules as v2-v6: a manager/operator is pinned */
/* to their own premises by the server.                                 */
/* ==================================================================== */

const { qrSvg } = require('./invoice');

module.exports = function register(app, ctx) {
  const {
    db, requireAuth, requireRole, requireBackOffice,
    scopeOf, audit, fail, money, uid, bizDate, bizHour, nowISO, events
  } = ctx;

  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = (v, d) => {
    if (v === undefined || v === null || v === '') return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };

  function mayTouch(user, premisesId) {
    return scopeOf(user) === null || Number(user.premises_id) === Number(premisesId);
  }

  async function premisesRow(id) {
    return await db.prepare('SELECT * FROM premises WHERE id = ?').get(Number(id));
  }

  async function brandTheme(premisesId) {
    const r = await db.prepare(
      `SELECT p.brand AS premises_brand, b.id, b.name, b.color, b.tagline, b.receipt_style,
              b.receipt_footer, b.logo
       FROM premises p LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ?`
    ).get(premisesId);
    if (!r) return null;
    return {
      id: r.id || null, name: r.name || r.premises_brand, color: r.color || '#ff7a18',
      tagline: r.tagline || null, receipt_style: r.receipt_style || 'bold',
      receipt_footer: r.receipt_footer || null, logo: r.logo || null
    };
  }

  /* ================================================================== */
  /* 1. Customer accounts (ledger, store credit, credit sales)          */
  /* ================================================================== */

  app.get('/api/customers/accounts/summary', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const params = [];
    let where = '1=1';
    if (scope !== null) { where += ' AND premises_id = ?'; params.push(scope); }
    const row = await db.prepare(
      `SELECT COUNT(*) AS customers,
              COALESCE(SUM(CASE WHEN balance > 0 THEN balance ELSE 0 END),0) AS store_credit,
              COALESCE(SUM(CASE WHEN balance < 0 THEN -balance ELSE 0 END),0) AS credit_owed,
              COALESCE(SUM(points),0) AS points,
              COALESCE(SUM(CASE WHEN balance < 0 THEN 1 ELSE 0 END),0) AS credit_customers
       FROM customers WHERE ${where}`
    ).get(...params);
    res.json(row);
  });

  /* ================================================================== */
  /* 2. Table tabs and split bills                                       */
  /* ================================================================== */

  async function openShiftFor(user, premisesId) {
    let shift = await db.prepare(
      `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    ).get(user.id);
    if (!shift) {
      shift = await db.prepare(
        `SELECT * FROM shifts WHERE premises_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
      ).get(premisesId);
    }
    return shift || null;
  }

  async function tabOrders(tabId) {
    const orders = await db.prepare(
      `SELECT * FROM orders WHERE tab_id = ? ORDER BY id ASC`
    ).all(tabId);
    for (const o of orders) {
      o.items = await db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
    }
    return orders;
  }

  async function tabPayments(tabId, orderIds) {
    if (!orderIds.length) return [];
    const marks = orderIds.map(() => '?').join(',');
    return await db.prepare(
      `SELECT * FROM order_payments WHERE order_id IN (${marks}) ORDER BY id`
    ).all(...orderIds);
  }

  async function tabDetail(tab) {
    const orders = await tabOrders(tab.id);
    const orderIds = orders.map((o) => o.id);
    const payments = await tabPayments(tab.id, orderIds);
    const tip = r2(Number(tab.tip) || 0);
    const storedTotal = r2(Number(tab.total) || 0);
    const closed = tab.status === 'closed' && storedTotal > 0;
    const baseTotal = closed ? r2(storedTotal - tip)
      : r2(orders.reduce((s, o) => s + Number(o.total || 0) - Number(o.tip || 0), 0));
    const paid = r2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
    return {
      tab: {
        ...tab,
        subtotal: closed ? r2(Number(tab.subtotal) || 0) : r2(orders.reduce((s, o) => s + Number(o.subtotal || 0), 0)),
        service_charge: closed ? r2(Number(tab.service_charge) || 0) : r2(orders.reduce((s, o) => s + Number(o.service_charge || 0), 0)),
        tax_amount: closed ? r2(Number(tab.tax_amount) || 0) : r2(orders.reduce((s, o) => s + Number(o.tax_amount || 0), 0)),
        total: closed ? storedTotal : r2(baseTotal + tip),
        paid
      },
      orders, payments,
      totals: {
        base: baseTotal, tip, total: r2(baseTotal + tip), paid,
        due: r2(Math.max(0, baseTotal + tip - paid)),
        orders: orders.length,
        items: orders.reduce((s, o) => s + o.items.reduce((a, i) => a + Number(i.qty || 0), 0), 0)
      }
    };
  }

  async function scopedTab(req, res) {
    const tab = await db.prepare('SELECT * FROM table_tabs WHERE id = ?').get(Number(req.params.id));
    if (!tab) { fail(res, 404, 'Tab not found'); return null; }
    if (!mayTouch(req.user, tab.premises_id)) {
      fail(res, 403, 'That tab belongs to another premises'); return null;
    }
    return tab;
  }

  app.get('/api/tables/tabs', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const scope = scopeOf(req.user);
    const pid = scope !== null ? Number(scope) : Number(req.query.premises_id) || null;
    const status = String(req.query.status || 'open');
    const params = [];
    let where = '1=1';
    if (pid) { where += ' AND t.premises_id = ?'; params.push(pid); }
    if (status && status !== 'all') { where += ' AND t.status = ?'; params.push(status); }
    const tabs = await db.prepare(
      `SELECT t.*, p.name AS premises_name, p.code AS premises_code,
              u.full_name AS opened_by_name,
              (SELECT COUNT(*) FROM orders o WHERE o.tab_id = t.id) AS orders_count
       FROM table_tabs t
       JOIN premises p ON p.id = t.premises_id
       LEFT JOIN users u ON u.id = t.opened_by
       WHERE ${where} ORDER BY t.id DESC LIMIT 100`
    ).all(...params);
    res.json(tabs);
  });

  app.post('/api/tables/tabs', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const b = req.body || {};
    const pid = scopeOf(req.user) !== null
      ? Number(req.user.premises_id)
      : (Number(b.premises_id) || Number(req.user.premises_id));
    if (!pid) return fail(res, 400, 'premises_id required');
    const prem = await premisesRow(pid);
    if (!prem) return fail(res, 404, 'Premises not found');
    const tableNo = String(b.table_no || '').trim().slice(0, 12);
    if (!tableNo) return fail(res, 400, 'table_no is required');
    const rawUuid = String(b.client_uuid || '');
    const clientUuid = /^[A-Za-z0-9_-]{8,64}$/.test(rawUuid) ? rawUuid : null;
    if (clientUuid) {
      const dup = await db.prepare('SELECT * FROM table_tabs WHERE premises_id = ? AND client_uuid = ?')
        .get(pid, clientUuid);
      if (dup) return res.json({ ...(await tabDetail(dup)), duplicate: true });
    }
    const guests = Math.max(1, Math.min(99, parseInt(b.guests, 10) || 1));
    const day = bizDate().replace(/-/g, '');
    let n = Number((await db.prepare('SELECT COUNT(*) AS c FROM table_tabs WHERE premises_id = ?').get(pid)).c) + 1;
    let tabNo;
    do {
      tabNo = `${prem.code}-T${day}-${String(n++).padStart(3, '0')}`;
    } while (await db.prepare('SELECT 1 FROM table_tabs WHERE tab_no = ?').get(tabNo));
    const info = await db.prepare(
      `INSERT INTO table_tabs (tab_no, premises_id, table_no, status, guests, note, opened_by, opened_at, created_at, client_uuid)
       VALUES (?,?,?,'open',?,?,?,?,?,?)`
    ).run(tabNo, pid, tableNo, guests, String(b.note || '').slice(0, 200) || null,
      req.user.id, nowISO(), nowISO(), clientUuid);
    const tab = await db.prepare('SELECT * FROM table_tabs WHERE id = ?').get(info.lastInsertRowid);
    await audit(req.user, 'TAB_OPEN', `${tabNo} table ${tableNo} (${guests} guest${guests === 1 ? '' : 's'})`, undefined, pid);
    events.emit('table', { tab_id: tab.id, tab_no: tab.tab_no, table_no: tab.table_no, event: 'open' },
      { premises_id: pid, actor: req.user.username, ref: tab.tab_no });
    res.status(201).json(await tabDetail(tab));
  });

  app.get('/api/tables/tabs/:id', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const tab = await scopedTab(req, res);
    if (!tab) return;
    res.json(await tabDetail(tab));
  });

  app.post('/api/tables/tabs/:id/orders', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const tab = await scopedTab(req, res);
    if (!tab) return;
    const b = req.body || {};
    const rawUuid = String(b.client_uuid || b.client_id || '');
    const clientUuid = /^[A-Za-z0-9_-]{8,64}$/.test(rawUuid) ? rawUuid : null;
    if (clientUuid) {
      const dup = await db.prepare(
        'SELECT id FROM orders WHERE tab_id = ? AND (client_uuid = ? OR client_id = ?)'
      ).get(tab.id, clientUuid, clientUuid);
      if (dup) return res.json({ ...(await tabDetail(tab)), duplicate: true });
    }
    if (tab.status !== 'open') return fail(res, 409, 'That tab is already closed');
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, 400, 'Add at least one item to the tab');

    const premises = await premisesRow(tab.premises_id);
    if (!premises || !premises.active) return fail(res, 403, 'This premises is disabled');
    const shift = await openShiftFor(req.user, tab.premises_id);
    if (!shift) return fail(res, 409, 'Open a shift before adding orders to a tab');

    const lines = [];
    let subtotal = 0;
    let costTotal = 0;
    for (const it of items) {
      const menu = await db.prepare(
        'SELECT * FROM menu_items WHERE id = ? AND premises_id = ? AND active = 1'
      ).get(Number(it.id), tab.premises_id);
      if (!menu) return fail(res, 400, `Item ${it.id} is not on this premises' menu`);
      if (menu.sold_out_date === bizDate()) return fail(res, 409, `${menu.name} is sold out`);
      const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
      const lineTotal = money(menu.price * qty);
      subtotal = money(subtotal + lineTotal);
      costTotal = money(costTotal + (Number(menu.cost) || 0) * qty);
      lines.push({ menu, qty, lineTotal });
    }
    let discount = money(Math.max(0, Number(b.discount) || 0));
    if (discount > subtotal) discount = subtotal;
    const net = money(subtotal - discount);
    const serviceCharge = money(net * (Number(premises.service_charge_rate) || 0) / 100);
    const base = money(net + serviceCharge);
    const rate = Number(premises.tax_rate) || 0;
    let taxAmount, total;
    if (premises.tax_inclusive) {
      taxAmount = rate > 0 ? money(base * rate / (100 + rate)) : 0;
      total = base;
    } else {
      taxAmount = money(base * rate / 100);
      total = money(base + taxAmount);
    }

    const day = bizDate().replace(/-/g, '');
    let ref;
    let seq = Number((await db.prepare(
      'SELECT COUNT(*) AS c FROM orders WHERE premises_id = ? AND biz_date = ?'
    ).get(tab.premises_id, bizDate())).c) + 1;
    do {
      ref = `${premises.code}-${day}-${String(seq++).padStart(4, '0')}`;
    } while (await db.prepare('SELECT 1 FROM orders WHERE ref = ?').get(ref));

    const invoiceToken = uid(16);
    const tx = db.transaction(async () => {
      const info = await db.prepare(
        `INSERT INTO orders (ref, invoice_token, premises_id, shift_id, operator_id, created_at,
          biz_date, biz_hour, subtotal, discount, total, payment_method, tendered, change_due,
          status, kitchen_status, note, order_type, table_no, tax_amount, service_charge,
          cost_total, tab_id, client_uuid, client_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,0,'tab','new',?,'dine_in',?,?,?,?,?,?,?)`
      ).run(ref, invoiceToken, tab.premises_id, shift.id, req.user.id, nowISO(),
        bizDate(), bizHour(), subtotal, discount, total, 'unpaid',
        String(b.note || '').slice(0, 300) || null,
        tab.table_no, taxAmount, serviceCharge, costTotal, tab.id, clientUuid, clientUuid);
      const orderId = info.lastInsertRowid;
      const insItem = db.prepare(
        `INSERT INTO order_items (order_id, menu_item_id, name, unit_price, qty, line_total)
         VALUES (?,?,?,?,?,?)`
      );
      const insMove = db.prepare(
        `INSERT INTO stock_movements (premises_id, menu_item_id, delta, balance, reason, reference, user_id, at)
         VALUES (?,?,?,?,?,?,?,?)`
      );
      for (const l of lines) {
        await insItem.run(orderId, l.menu.id, l.menu.name, l.menu.price, l.qty, l.lineTotal);
        if (l.menu.track_stock) {
          const balance = money(Math.max(0, Number(l.menu.stock_qty) - l.qty));
          await db.prepare('UPDATE menu_items SET stock_qty = ? WHERE id = ?').run(balance, l.menu.id);
          await insMove.run(tab.premises_id, l.menu.id, -l.qty, balance, 'sale', ref, req.user.id, nowISO());
        }
      }
      return orderId;
    });
    const orderId = await tx();
    const detail = await tabDetail(tab);
    await db.prepare(
      `UPDATE table_tabs SET subtotal = ?, service_charge = ?, tax_amount = ?, total = ? WHERE id = ?`
    ).run(detail.tab.subtotal, detail.tab.service_charge, detail.tab.tax_amount, detail.totals.total, tab.id);
    await audit(req.user, 'TAB_ORDER', `${tab.tab_no} table ${tab.table_no} +${ref} ${total.toFixed(2)}`, total, tab.premises_id);
    events.emit('kitchen', {
      order_id: orderId, ref, status: 'new', table_no: tab.table_no, tab_no: tab.tab_no
    }, { premises_id: tab.premises_id, actor: req.user.username, ref });
    res.status(201).json(await tabDetail(await db.prepare('SELECT * FROM table_tabs WHERE id = ?').get(tab.id)));
  });

  app.post('/api/tables/tabs/:id/close', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const tab = await scopedTab(req, res);
    if (!tab) return;
    const b = req.body || {};
    const rawUuid = String(b.client_uuid || b.close_uuid || '');
    const closeUuid = /^[A-Za-z0-9_-]{8,64}$/.test(rawUuid) ? rawUuid : null;
    if (tab.status === 'closed') {
      return res.json({ ...(await tabDetail(tab)), duplicate: true });
    }
    const orders = await tabOrders(tab.id);
    if (!orders.length) return fail(res, 409, 'This tab has no orders yet');

    const tip = money(Math.max(0, Number(b.tip) || 0));
    const baseTotal = r2(orders.reduce((s, o) => s + Number(o.total || 0) - Number(o.tip || 0), 0));
    const due = r2(baseTotal + tip);

    let payments;
    if (Array.isArray(b.payments) && b.payments.length) {
      const fxRows = await db.prepare('SELECT currency, rate FROM fx_rates').all();
      const fxRate = (c) => { const r = fxRows.find((x) => x.currency === c); return r && r.rate > 0 ? Number(r.rate) : null; };
      payments = [];
      for (const p of b.payments) {
        const cc = String(p.currency || 'USD').toUpperCase();
        const entered = Math.max(0, Number(p.amount) || 0);
        let rate = 1;
        if (cc !== 'USD') {
          rate = fxRate(cc);
          if (!rate) return fail(res, 400, `No exchange rate set for ${cc}`);
        }
        const method = ['cash', 'card', 'mobile', 'voucher', 'transfer', 'innbucks', 'ecocash', 'onemoney'].includes(p.method)
          ? p.method : 'cash';
        payments.push({
          method, amount: money(entered / rate), currency: cc === 'USD' ? 'USD' : cc,
          orig_amount: money(entered), rate, reference: String(p.reference || '').slice(0, 60) || null
        });
      }
    } else {
      payments = [{ method: 'cash', amount: due, currency: 'USD', orig_amount: due, rate: 1, reference: null }];
    }

    const paid = r2(payments.reduce((s, p) => s + Number(p.amount), 0));
    if (paid + 0.005 < due) {
      return fail(res, 400, `Payments total ${paid.toFixed(2)} but the tab is ${due.toFixed(2)}`);
    }
    const cashPaid = r2(payments.filter((p) => p.method === 'cash').reduce((s, p) => s + Number(p.amount), 0));
    const change = r2(Math.max(0, paid - due));
    if (change > cashPaid + 0.005) return fail(res, 400, 'Change cannot exceed the cash tendered');

    let changeLeft = change;
    for (let i = payments.length - 1; i >= 0; i--) {
      if (payments[i].method !== 'cash' || payments[i].currency !== 'USD' || changeLeft <= 0) continue;
      const take = Math.min(changeLeft, payments[i].amount);
      payments[i].amount = money(payments[i].amount - take);
      payments[i].orig_amount = payments[i].amount;
      changeLeft = money(changeLeft - take);
    }
    if (changeLeft > 0) {
      payments.push({ method: 'cash', amount: -changeLeft, currency: 'USD', orig_amount: -changeLeft, rate: 1, reference: 'change' });
    }

    const first = orders[0];
    const tx = db.transaction(async () => {
      for (const o of orders) {
        await db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(o.id);
      }
      const tenders = payments.filter((p) => Number(p.amount) > 0);
      const payMethod = tenders.length > 1 ? 'split' : (tenders[0] ? tenders[0].method : 'cash');
      await db.prepare('UPDATE orders SET tip = ?, total = ?, tendered = ?, change_due = ?, payment_method = ? WHERE id = ?')
        .run(tip, due, cashPaid, change, payMethod, first.id);
      const insPay = db.prepare(
        `INSERT INTO order_payments (order_id, method, amount, reference, created_at, currency, orig_amount, rate, tab_id)
         VALUES (?,?,?,?,?,?,?,?,?)`
      );
      for (const p of payments) {
        await insPay.run(first.id, p.method, p.amount, p.reference, nowISO(),
          p.currency || 'USD', p.orig_amount, p.rate || 1, tab.id);
      }
      await db.prepare(
        `UPDATE table_tabs SET status = 'closed', closed_at = ?, closed_by = ?, tip = ?, total = ?,
           paid = ?, closed_order_id = ?, close_uuid = ? WHERE id = ?`
      ).run(nowISO(), req.user.id, tip, due, paid, first.id, closeUuid, tab.id);
    });
    await tx();
    const closed = await db.prepare('SELECT * FROM table_tabs WHERE id = ?').get(tab.id);
    const detail = await tabDetail(closed);
    await audit(req.user, 'TAB_CLOSE',
      `${tab.tab_no} table ${tab.table_no} total ${due.toFixed(2)} tip ${tip.toFixed(2)} (${payments.filter((p) => p.amount > 0).map((p) => p.method).join(' + ')})`,
      due, tab.premises_id);
    events.emit('sale', {
      ref: first.ref, tab_no: tab.tab_no, table_no: tab.table_no,
      total: due, tip, method: payments.length > 1 ? 'split' : payments[0].method,
      items: detail.totals.items, order_type: 'dine_in'
    }, { premises_id: tab.premises_id, actor: req.user.username, amount: due, ref: first.ref });
    res.json(detail);
  });

  /* ================================================================== */
  /* 3. Digital receipts                                                 */
  /* ================================================================== */

  function baseUrl(req) {
    return `${req.get('x-forwarded-proto') || req.protocol}://${req.get('x-forwarded-host') || req.get('host')}`;
  }

  async function receiptPayload(req, order) {
    const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(order.id);
    const premises = await premisesRow(order.premises_id);
    const operator = await db.prepare('SELECT full_name FROM users WHERE id = ?').get(order.operator_id);
    const payments = await db.prepare('SELECT * FROM order_payments WHERE order_id = ? ORDER BY id').all(order.id);
    let customer = null;
    if (order.customer_id) {
      customer = await db.prepare(
        'SELECT id, name, phone, email, points, balance, credit_limit FROM customers WHERE id = ?'
      ).get(order.customer_id);
    }
    const brand = await brandTheme(order.premises_id);
    const shareUrl = `${baseUrl(req)}/r/${encodeURIComponent(order.invoice_token)}`;
    const invoiceUrl = `${baseUrl(req)}/invoice/${encodeURIComponent(order.invoice_token)}`;
    const sym = (premises && premises.currency_symbol) || '$';
    const m = (n) => sym + (Number(n) || 0).toFixed(2);
    const text = `${premises ? premises.name : 'Ntando Till'} - Receipt ${order.fiscal_no || order.ref} - ${m(order.total)}\n${shareUrl}`;
    return {
      order: { ...order, tip: Number(order.tip || 0) },
      items, premises, operator, payments, customer, brand,
      share_url: shareUrl,
      invoice_url: invoiceUrl,
      qr_svg: qrSvg(shareUrl),
      share_text: text,
      whatsapp_url: 'https://wa.me/?text=' + encodeURIComponent(text),
      sms_url: 'sms:?body=' + encodeURIComponent(text)
    };
  }

  async function scopedOrder(req, res) {
    const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
    if (!order) { fail(res, 404, 'Order not found'); return null; }
    if (!mayTouch(req.user, order.premises_id)) {
      fail(res, 403, 'That order belongs to another premises'); return null;
    }
    return order;
  }

  app.get('/api/receipts/recent', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const params = [];
    let where = '1=1';
    if (scope !== null) { where += ' AND o.premises_id = ?'; params.push(scope); }
    const rows = await db.prepare(
      `SELECT o.id, o.ref, o.invoice_token, o.created_at, o.total, o.tip, o.table_no,
              o.order_type, o.payment_method, o.status, o.customer_id,
              p.name AS premises_name, c.name AS customer_name,
              (SELECT COUNT(*) FROM receipt_shares rs WHERE rs.order_id = o.id) AS shares
       FROM orders o
       JOIN premises p ON p.id = o.premises_id
       LEFT JOIN customers c ON c.id = o.customer_id
       WHERE ${where} ORDER BY o.id DESC LIMIT 100`
    ).all(...params);
    res.json(rows);
  });

  app.get('/api/receipts/shares', requireBackOffice, async (req, res) => {
    const scope = scopeOf(req.user);
    const params = [];
    let where = '1=1';
    if (scope !== null) { where += ' AND rs.premises_id = ?'; params.push(scope); }
    const rows = await db.prepare(
      `SELECT rs.*, o.ref, o.total, u.full_name AS by_name
       FROM receipt_shares rs
       JOIN orders o ON o.id = rs.order_id
       LEFT JOIN users u ON u.id = rs.created_by
       WHERE ${where} ORDER BY rs.id DESC LIMIT 100`
    ).all(...params);
    res.json(rows);
  });

  app.get('/api/receipts/:token', async (req, res) => {
    const order = await db.prepare('SELECT * FROM orders WHERE invoice_token = ?').get(String(req.params.token || ''));
    if (!order) return fail(res, 404, 'Receipt not found');
    res.json(await receiptPayload(req, order));
  });

  app.get('/api/orders/:id/receipt', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const order = await scopedOrder(req, res);
    if (!order) return;
    res.json(await receiptPayload(req, order));
  });

  app.post('/api/orders/:id/receipt/share', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const order = await scopedOrder(req, res);
    if (!order) return;
    const b = req.body || {};
    const rawUuid = String(b.client_uuid || '');
    const clientUuid = /^[A-Za-z0-9_-]{8,64}$/.test(rawUuid) ? rawUuid : null;
    const payload = await receiptPayload(req, order);
    if (clientUuid) {
      const dup = await db.prepare(
        'SELECT * FROM receipt_shares WHERE premises_id = ? AND client_uuid = ?'
      ).get(order.premises_id, clientUuid);
      if (dup) {
        return res.json({ share: dup, notification_id: null, duplicate: true, ...payload });
      }
    }
    const channel = ['whatsapp', 'sms', 'email', 'copy', 'link'].includes(b.channel) ? b.channel : 'link';
    const recipient = String(b.recipient || '').trim().slice(0, 120) || null;
    const info = await db.prepare(
      `INSERT INTO receipt_shares (premises_id, order_id, channel, recipient, token, created_by, at, client_uuid)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(order.premises_id, order.id, channel, recipient, order.invoice_token, req.user.id, nowISO(), clientUuid);
    let notificationId = null;
    if (recipient && ['whatsapp', 'sms', 'email'].includes(channel)) {
      const n = await db.prepare(
        `INSERT INTO notifications (at, premises_id, channel, to_addr, subject, body, kind, order_id, status, created_by)
         VALUES (?,?,?,?,?,?,'receipt',?,'queued',?)`
      ).run(nowISO(), order.premises_id, channel, recipient,
        `Your receipt ${order.fiscal_no || order.ref}`, payload.share_text, order.id, req.user.id);
      notificationId = n.lastInsertRowid;
    }
    await audit(req.user, 'RECEIPT_SHARE', `${order.ref} shared via ${channel}${recipient ? ' to ' + recipient : ''}`, undefined, order.premises_id);
    res.status(201).json({
      share: await db.prepare('SELECT * FROM receipt_shares WHERE id = ?').get(info.lastInsertRowid),
      notification_id: notificationId,
      ...payload
    });
  });

  /* ================================================================== */
  /* 4. Status                                                           */
  /* ================================================================== */

  app.get('/api/v8/status', requireAuth, async (req, res) => {
    res.json({
      version: 8,
      release: '2027 POS market',
      modules: {
        customer_accounts: true,
        customer_ledger: true,
        store_credit: true,
        credit_sales: true,
        table_tabs: true,
        split_bills: true,
        tips: true,
        digital_receipts: true,
        receipt_qr: true,
        whatsapp_sms_share: true
      },
      counts: {
        customers_with_credit: (await db.prepare('SELECT COUNT(*) AS n FROM customers WHERE credit_limit > 0').get()).n,
        open_tabs: (await db.prepare("SELECT COUNT(*) AS n FROM table_tabs WHERE status = 'open'").get()).n,
        receipt_shares: (await db.prepare('SELECT COUNT(*) AS n FROM receipt_shares').get()).n,
        ledger_rows: (await db.prepare('SELECT COUNT(*) AS n FROM customer_ledger').get()).n
      },
      at: nowISO()
    });
  });
};
