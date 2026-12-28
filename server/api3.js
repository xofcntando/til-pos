'use strict';

/* ==================================================================== */
/* TIL v3 API                                                           */
/*                                                                      */
/* Everything that turns TIL from a chicken-shop till into a platform:   */
/* verticals, order types, split payments, promotions, loyalty, stock,   */
/* cash control, attendance, analytics tiles and integrations.           */
/*                                                                      */
/* Mounted from server/index.js with the auth helpers injected, so the   */
/* premises-isolation rules are identical to the v2 routes.              */
/* ==================================================================== */

const crypto = require('crypto');
const { ORDER_TYPES, getVertical, verticalList, VERTICAL_KEYS } = require('./verticals');

const METHODS = ['cash', 'card', 'mobile', 'voucher', 'transfer', 'innbucks', 'ecocash', 'onemoney', 'omari', 'account', 'credit'];

function isoAddDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

module.exports = function register(app, ctx) {
  const {
    db, requireAuth, requireRole, requireBackOffice, requireAdmin,
    scopeOf, audit, fail, money, uid, bizDate, bizHour, nowISO
  } = ctx;

  /* ------------------------------------------------------------------ */
  /* Scope helpers                                                       */
  /* ------------------------------------------------------------------ */

  /** Scoped users are pinned to their own premises; admins may pass one. */
  function resolveScope(user, requested) {
    if (user.role !== 'admin') return Number(user.premises_id);
    const n = Number(requested);
    return n > 0 ? n : null; // null = whole group
  }

  function scopeClause(scope, col) {
    return scope === null ? { sql: '1=1', params: [] } : { sql: `${col} = ?`, params: [scope] };
  }

  async function premisesById(id) {
    return await db.prepare('SELECT * FROM premises WHERE id = ?').get(id);
  }

  /* ------------------------------------------------------------------ */
  /* Public: verticals, order types, per-premises config                 */
  /* ------------------------------------------------------------------ */

  app.get('/api/verticals', (req, res) => res.json(verticalList()));

  app.get('/api/order-types', (req, res) => {
    res.json(Object.keys(ORDER_TYPES).map((k) => ({ key: k, label: ORDER_TYPES[k] })));
  });

  app.get('/api/config/:premisesId', async (req, res) => {
    const p = await premisesById(Number(req.params.premisesId));
    if (!p || !p.active) return fail(res, 404, 'Premises not found');
    const v = getVertical(p.business_type);
    res.json({
      id: p.id,
      code: p.code,
      name: p.name,
      brand: p.brand,
      business_type: p.business_type,
      vertical_label: v.label,
      unit_label: v.unit_label,
      currency: p.currency,
      currency_symbol: p.currency_symbol,
      tax_rate: p.tax_rate,
      tax_inclusive: !!p.tax_inclusive,
      service_charge_rate: p.service_charge_rate,
      table_count: p.table_count,
      order_types: String(p.order_types || '').split(',').filter(Boolean),
      loyalty_rate: p.loyalty_rate,
      receipt_footer: p.receipt_footer
    });
  });

  /* ------------------------------------------------------------------ */
  /* Checkout                                                            */
  /* ------------------------------------------------------------------ */

  async function nextRef(code, premisesId) {
    const d = bizDate().replace(/-/g, '');
    const n = (await db.prepare('SELECT COUNT(*) AS c FROM orders WHERE premises_id = ? AND biz_date = ?')
      .get(premisesId, bizDate())).c + 1;
    return `${code}-${d}-${String(n).padStart(4, '0')}`;
  }

  async function activePromo(premisesId, code) {
    const today = bizDate();
    const p = await db.prepare(
      `SELECT * FROM promotions WHERE premises_id = ? AND UPPER(code) = ? AND active = 1`
    ).get(premisesId, String(code).trim().toUpperCase());
    if (!p) return null;
    if (p.starts_at && today < p.starts_at) return null;
    if (p.ends_at && today > p.ends_at) return null;
    if (p.max_uses > 0 && p.uses >= p.max_uses) return null;
    return p;
  }

  async function fireWebhooks(premisesId, event, payload) {
    let hooks = [];
    try {
      hooks = await db.prepare('SELECT * FROM webhooks WHERE active = 1 AND (premises_id IS NULL OR premises_id = ?)')
        .all(premisesId);
    } catch (e) { return; }
    for (const h of hooks) {
      if (!String(h.events || '').split(',').includes(event)) continue;
      const body = JSON.stringify({ event, at: nowISO(), premises_id: premisesId, data: payload });
      const headers = { 'Content-Type': 'application/json', 'X-TIL-Event': event };
      if (h.secret) {
        headers['X-TIL-Signature'] = 'sha256=' +
          crypto.createHmac('sha256', h.secret).update(body).digest('hex');
      }
      fetch(h.url, { method: 'POST', headers, body }).catch(() => {});
    }
  }

  app.post('/api/checkout', requireRole('operator'), async (req, res) => {
    const b = req.body || {};
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, 400, 'Cart is empty');

    /* Offline-first till: a sale rung with no signal carries a client-made id
       and its real timestamp. Replaying the same id never creates a second
       sale, so a flaky connection cannot double-charge or double-count. */
    const rawClient = String(b.client_id || b.client_uuid || '');
    const clientId = /^[A-Za-z0-9_-]{8,64}$/.test(rawClient) ? rawClient : null;
    if (clientId) {
      const dup = await db.prepare('SELECT * FROM orders WHERE premises_id = ? AND (client_id = ? OR client_uuid = ?)')
        .get(req.user.premises_id, clientId, clientId);
      if (dup) {
        const dupCust = dup.customer_id
          ? await db.prepare('SELECT id, name, phone, points, balance, credit_limit, spend, visits FROM customers WHERE id = ?').get(dup.customer_id)
          : null;
        return res.json({
          order: dup,
          items: await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(dup.id),
          payments: await db.prepare('SELECT * FROM order_payments WHERE order_id = ?').all(dup.id),
          change_due: dup.change_due,
          invoice_url: `/invoice/${dup.invoice_token}`,
          receipt_url: `/r/${dup.invoice_token}`,
          loyalty: dup.customer_id ? { earned: Number(dup.loyalty_earned) || 0, redeemed: Number(dup.loyalty_redeemed) || 0 } : null,
          account: dupCust ? {
            customer_id: dupCust.id, name: dupCust.name, phone: dupCust.phone,
            points: dupCust.points, balance: dupCust.balance, credit_limit: dupCust.credit_limit
          } : null,
          duplicate: true
        });
      }
    }
    let offlineAt = null;
    if (clientId && b.offline_at) {
      const t = new Date(b.offline_at);
      const age = Date.now() - t.getTime();
      if (!Number.isNaN(t.getTime()) && age > -5 * 60000 && age < 7 * 86400000) {
        offlineAt = t.toISOString();
      }
    }
    const saleDate = offlineAt ? new Date(offlineAt) : new Date();
    const saleBizDate = bizDate(saleDate);

    const shift = await db.prepare(
      `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    ).get(req.user.id);
    if (!shift) return fail(res, 409, 'Open a shift before ringing sales');

    const premises = await premisesById(req.user.premises_id);
    if (!premises || !premises.active) return fail(res, 403, 'This premises is disabled');

    const getItem = db.prepare(
      'SELECT * FROM menu_items WHERE id = ? AND premises_id = ? AND active = 1'
    );

    const lines = [];
    let subtotal = 0;
    let costTotal = 0;
    for (const it of items) {
      const menu = await getItem.get(Number(it.id), req.user.premises_id);
      if (!menu) return fail(res, 400, `Item ${it.id} is not on this premises' menu`);
      if (!offlineAt && menu.sold_out_date === bizDate()) return fail(res, 409, `${menu.name} is sold out`);
      const qty = Math.max(1, Math.min(999, parseInt(it.qty, 10) || 1));
      const lineTotal = money(menu.price * qty);
      subtotal = money(subtotal + lineTotal);
      costTotal = money(costTotal + (Number(menu.cost) || 0) * qty);
      lines.push({ menu, qty, lineTotal });
    }

    for (const l of lines) {
      if (!offlineAt && l.menu.track_stock && Number(l.menu.stock_qty) < l.qty) {
        return fail(res, 409, `Not enough stock for ${l.menu.name} — ${l.menu.stock_qty} left`);
      }
    }

    /* ------------------------------ discounts ------------------------ */
    let discount = money(Math.max(0, Number(b.discount) || 0));

    /* v6 dynamic pricing: daypart / happy-hour / member rules resolved
       server-side against the business clock, so the till cannot invent a
       price and the manager can see exactly which rule gave money away. */
    let pricing = { discount: 0, rules: [], price_rule_id: null, lines: [] };
    if (app.locals.til6) {
      try {
        pricing = await app.locals.til6.priceAdjustment(req.user.premises_id, lines.map((l) => ({
          menu_item_id: l.menu.id,
          category: l.menu.category,
          price: Number(l.menu.price) || 0,
          qty: l.qty
        })));
        if (pricing.discount > 0) discount = money(discount + pricing.discount);
      } catch (e) {
        console.error('[til] price rules failed:', e.message);
      }
    }

    let promo = null;
    if (b.promo_code) {
      promo = await activePromo(req.user.premises_id, b.promo_code);
      if (!promo) return fail(res, 400, 'That promotion code is not valid here');
      if (promo.min_spend > 0 && subtotal < promo.min_spend) {
        return fail(res, 400, `Spend at least ${money(promo.min_spend).toFixed(2)} to use ${promo.code}`);
      }
      discount = money(discount + (promo.kind === 'percent'
        ? money(subtotal * promo.value / 100)
        : money(promo.value)));
    }
    if (discount > subtotal) discount = subtotal;

    /* Manager PIN for big manual discounts (promo codes are exempt). No exceptions for offline
       replays: a queued sale with a big discount stays "failed" in the sync list until a manager
       handles it, so the PIN rule cannot be dodged by faking an offline timestamp. */
    let approvedBy = null;
    const manual = Math.min(money(Math.max(0, Number(b.discount) || 0)), subtotal);
    const limitPct = app.locals.DISCOUNT_LIMIT_PCT || 10;
    if (manual > subtotal * limitPct / 100 + 0.001) {
      const pin = String(b.manager_pin || '');
      if (!pin) return res.status(403).json({ error: `Discounts over ${limitPct}% need a manager PIN`, needs_pin: true });
      const a = await app.locals.findApprover(req, req.user.premises_id, pin);
      if (a.locked) return fail(res, 429, 'Too many wrong PINs. Try again in a few minutes.');
      if (!a.user) return res.status(403).json({ error: 'Wrong manager PIN', needs_pin: true });
      approvedBy = a.user;
    }

    /* ------------------------------ charges -------------------------- */
    const net = money(subtotal - discount);
    const serviceCharge = money(net * (Number(premises.service_charge_rate) || 0) / 100);
    const orderType = ORDER_TYPES[b.order_type] ? b.order_type : 'takeaway';
    const deliveryFee = orderType === 'delivery'
      ? money(Math.max(0, Number(b.delivery_fee) || 0)) : 0;
    const base = money(net + serviceCharge + deliveryFee);

    const rate = Number(premises.tax_rate) || 0;
    let taxAmount;
    let total;
    if (premises.tax_inclusive) {
      taxAmount = rate > 0 ? money(base * rate / (100 + rate)) : 0;
      total = base;
    } else {
      taxAmount = money(base * rate / 100);
      total = money(base + taxAmount);
    }

    /* ------------------------------ loyalty -------------------------- */
    let customer = null;
    if (b.customer_id) {
      customer = await db.prepare('SELECT * FROM customers WHERE id = ? AND premises_id = ?')
        .get(Number(b.customer_id), req.user.premises_id);
    } else if (b.customer_phone) {
      customer = await db.prepare('SELECT * FROM customers WHERE phone = ? AND premises_id = ?')
        .get(String(b.customer_phone).trim(), req.user.premises_id);
    }

    let loyaltyRedeemed = 0;
    const wantRedeem = Math.max(0, Math.floor(Number(b.loyalty_redeem) || 0));
    if (wantRedeem > 0) {
      if (!customer) return fail(res, 400, 'Attach a customer before redeeming points');
      const usable = Math.min(wantRedeem, customer.points, Math.floor(total * 100));
      if (usable > 0) {
        loyaltyRedeemed = usable;
        total = money(total - usable / 100);
      }
    }

    /* v8: optional tip on a till sale (also used by queued offline sales). */
    const tip = money(Math.max(0, Number(b.tip) || 0));
    if (tip > 0) total = money(total + tip);

    /* ------------------------------ payments ------------------------- */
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
          if (!rate) return fail(res, 400, `No exchange rate set for ${cc}. Ask a manager to set today's rate.`);
        }
        payments.push({
          method: METHODS.includes(p.method) ? p.method : 'cash',
          amount: money(entered / rate),
          currency: cc === 'USD' ? 'USD' : cc,
          orig_amount: money(entered),
          rate,
          reference: String(p.reference || '').slice(0, 60) || null
        });
      }
    } else {
      payments = [{
        method: METHODS.includes(b.payment_method) ? b.payment_method : 'cash',
        amount: money(Number(b.tendered) || total),
        currency: 'USD', orig_amount: money(Number(b.tendered) || total), rate: 1,
        reference: null
      }];
    }

    /* v12: wallet tenders (EcoCash / OneMoney / InnBucks / O'mari) must be backed by a verified Paynow payment. */
    if (app.locals.paynow) {
      const payErr = await app.locals.paynow.verifyTenders(payments, premises.id);
      if (payErr) return fail(res, 402, payErr);
    }
    const paid = money(payments.reduce((s, p) => s + p.amount, 0));
    if (paid + 0.005 < total) {
      return fail(res, 400, `Payments total ${paid.toFixed(2)} but the bill is ${total.toFixed(2)}`);
    }

    /* v8 customer account tenders: store credit (account) and pay-later (credit). */
    const accountPaid = money(payments.filter((p) => p.method === 'account').reduce((s, p) => s + p.amount, 0));
    const creditPaid = money(payments.filter((p) => p.method === 'credit').reduce((s, p) => s + p.amount, 0));
    if (accountPaid > 0 || creditPaid > 0) {
      if (!customer) return fail(res, 400, 'Attach a customer before using store credit or credit sale');
      if (accountPaid > Number(customer.balance || 0) + 0.005) {
        return fail(res, 400, `Customer store credit is only ${money(Number(customer.balance) || 0).toFixed(2)}`);
      }
      if (creditPaid > 0) {
        const limit = Number(customer.credit_limit || 0);
        const owed = Math.max(0, -(Number(customer.balance) || 0));
        if (!(limit > 0)) return fail(res, 403, 'This customer has no credit limit set');
        if (owed + creditPaid > limit + 0.005) {
          return fail(res, 400, `Credit limit ${money(limit).toFixed(2)} exceeded (owed ${money(owed).toFixed(2)})`);
        }
      }
    }
    // Change can only come out of the cash drawer, never a card terminal.
    const cashPaid = money(payments.filter((p) => p.method === 'cash')
      .reduce((s, p) => s + p.amount, 0));
    if (paid - total > cashPaid + 0.005) {
      return fail(res, 400, 'Change cannot exceed the cash tendered — reduce the card amount');
    }
    const change = money(Math.max(0, paid - total));
    const method = payments.length > 1 ? 'split' : payments[0].method;

    const ref = await nextRef(premises.code, req.user.premises_id);
    const invoiceToken = uid(16);
    const loyaltyEarned = customer
      ? Math.floor(total * (Number(premises.loyalty_rate) || 0)) : 0;

    const tx = db.transaction(async () => {
      const info = await db.prepare(
        `INSERT INTO orders (ref, invoice_token, premises_id, shift_id, operator_id, created_at,
          biz_date, biz_hour, subtotal, discount, total, payment_method, tendered, change_due,
          status, kitchen_status, note, order_type, table_no, customer_id, tax_amount,
          service_charge, delivery_fee, rider, promo_code, loyalty_earned, loyalty_redeemed,
          cost_total, tip, client_uuid, client_id, offline_at, synced_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'paid','new',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(ref, invoiceToken, req.user.premises_id, shift.id, req.user.id,
        offlineAt || nowISO(),
        saleBizDate, bizHour(saleDate), subtotal, discount, total, method, paid, change,
        String(b.note || '').slice(0, 300) || null,
        orderType,
        String(b.table_no || '').slice(0, 12) || null,
        customer ? customer.id : null,
        taxAmount, serviceCharge, deliveryFee,
        String(b.rider || '').slice(0, 60) || null,
        promo ? promo.code : null,
        loyaltyEarned, loyaltyRedeemed, costTotal,
        tip, clientId, clientId, offlineAt, offlineAt ? nowISO() : null);

      const orderId = info.lastInsertRowid;

      const insItem = db.prepare(
        `INSERT INTO order_items (order_id, menu_item_id, name, unit_price, qty, line_total)
         VALUES (?,?,?,?,?,?)`
      );
      const insPay = db.prepare(
        `INSERT INTO order_payments (order_id, method, amount, reference, created_at, currency, orig_amount, rate)
         VALUES (?,?,?,?,?,?,?,?)`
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
          await insMove.run(req.user.premises_id, l.menu.id, -l.qty, balance, 'sale', ref, req.user.id, nowISO());
        }
      }
      /* Store cash NET of change handed back, so the drawer expectation and the tender
         reports reflect money that actually stayed in the till. */
      let changeLeft = change;
      for (let i = payments.length - 1; i >= 0; i--) {
        if (payments[i].method !== 'cash' || payments[i].currency !== 'USD' || changeLeft <= 0) continue;
        const take = Math.min(changeLeft, payments[i].amount);
        payments[i].amount = money(payments[i].amount - take);
        payments[i].orig_amount = payments[i].amount;
        changeLeft = money(changeLeft - take);
      }
      // Change still owed (customer paid in ZiG/ZAR) is handed back in USD from the USD drawer.
      if (changeLeft > 0) payments.push({ method: 'cash', amount: -changeLeft, currency: 'USD', orig_amount: -changeLeft, rate: 1, reference: 'change' });
      for (const p of payments) await insPay.run(orderId, p.method, p.amount, p.reference, nowISO(), p.currency || 'USD', p.orig_amount, p.rate || 1);

      if (customer) {
        const newPoints = Math.max(0, Number(customer.points) - loyaltyRedeemed + loyaltyEarned);
        const balanceDelta = money(-accountPaid - creditPaid);
        const newBalance = money(Number(customer.balance || 0) + balanceDelta);
        await db.prepare(
          `UPDATE customers SET visits = visits + 1, spend = ?, points = ?, balance = ?, last_visit = ?
           WHERE id = ?`
        ).run(money(Number(customer.spend) + total), newPoints, newBalance, nowISO(), customer.id);
        const pointsDelta = loyaltyEarned - loyaltyRedeemed;
        if (pointsDelta !== 0 || balanceDelta !== 0) {
          const kind = creditPaid > 0 ? 'credit_sale' : (accountPaid > 0 ? 'account_payment' : 'sale_points');
          const note = [
            accountPaid > 0 ? `store credit ${accountPaid.toFixed(2)}` : '',
            creditPaid > 0 ? `pay later ${creditPaid.toFixed(2)}` : '',
            loyaltyEarned > 0 ? `+${loyaltyEarned} pts` : '',
            loyaltyRedeemed > 0 ? `-${loyaltyRedeemed} pts` : ''
          ].filter(Boolean).join(', ');
          await db.prepare(
            `INSERT INTO customer_ledger (premises_id, customer_id, at, kind, amount, balance_after,
               points_delta, points_after, reference, order_id, user_id, note)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
          ).run(req.user.premises_id, customer.id, nowISO(), kind, balanceDelta, newBalance,
            pointsDelta, newPoints, ref, orderId, req.user.id, note || null);
        }
      }

      if (promo) {
        await db.prepare('UPDATE promotions SET uses = uses + 1 WHERE id = ?').run(promo.id);
      }

      return orderId;
    });

    const orderId = await tx();
    await audit(req.user, 'SALE', `${ref} ${method} ${lines.length} line(s)`, total);
    if (approvedBy) await audit(req.user, 'DISCOUNT_APPROVED', `${ref} discount ${manual.toFixed(2)} of ${subtotal.toFixed(2)} approved by ${approvedBy.username}`, manual);

    const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    const orderItems = await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
    const orderPayments = await db.prepare('SELECT * FROM order_payments WHERE order_id = ?').all(orderId);

    await fireWebhooks(req.user.premises_id, 'sale', {
      ref, total, order_type: orderType, items: orderItems.length, method
    });

    /* v12: consume the Paynow payments and queue the sale for ZIMRA fiscalisation (never blocks the sale). */
    try {
      if (app.locals.paynow) await app.locals.paynow.link(payments, orderId);
      if (app.locals.zimra) await app.locals.zimra.enqueue(orderId, premises.id);
    } catch (e) { console.error('[til] v12 post-sale hook failed:', e.message); }

    /* v6: fiscal number, live broadcast and the digital-receipt outbox. */
    let fiscalNo = null;
    if (app.locals.til6) {
      try {
        const hook = await app.locals.til6.afterSale({
          orderId, user: req.user, premises, ref, total, method, pricing
        });
        fiscalNo = hook ? hook.fiscal_no : null;
      } catch (e) {
        console.error('[til] v6 afterSale hook failed:', e.message);
      }
    }

    const freshCustomer = customer
      ? await db.prepare('SELECT id, name, phone, points, balance, credit_limit, spend, visits FROM customers WHERE id = ?').get(customer.id)
      : null;
    res.json({
      order: await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId),
      items: orderItems, payments: orderPayments,
      change_due: change,
      invoice_url: `/invoice/${invoiceToken}`,
      receipt_url: `/r/${invoiceToken}`,
      fiscal_no: fiscalNo,
      pricing: pricing.discount > 0 ? { saving: pricing.discount, rules: pricing.rules } : null,
      loyalty: customer ? { earned: loyaltyEarned, redeemed: loyaltyRedeemed } : null,
      account: freshCustomer ? {
        customer_id: freshCustomer.id, name: freshCustomer.name, phone: freshCustomer.phone,
        points: freshCustomer.points, balance: freshCustomer.balance,
        credit_limit: freshCustomer.credit_limit
      } : null
    });
  });

  /* ------------------------------------------------------------------ */
  /* Refunds                                                             */
  /* ------------------------------------------------------------------ */

  app.post('/api/backoffice/orders/:id/refund', requireBackOffice, async (req, res) => {
    const id = Number(req.params.id);
    const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) return fail(res, 404, 'Order not found');
    if (scopeOf(req.user) !== null && Number(order.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That order belongs to another premises');
    }
    if (order.status === 'void') return fail(res, 409, 'A voided order cannot be refunded');

    const remaining = money(Number(order.total) - Number(order.refunded || 0));
    if (remaining <= 0) return fail(res, 409, 'This order is already fully refunded');

    const amount = b2num(req.body && req.body.amount, remaining);
    if (!(amount > 0)) return fail(res, 400, 'Refund amount must be greater than zero');
    if (amount > remaining + 0.005) return fail(res, 400, `Maximum refund is ${remaining.toFixed(2)}`);

    const newRefunded = money(Number(order.refunded || 0) + amount);
    const full = newRefunded >= Number(order.total) - 0.005;
    await db.prepare('UPDATE orders SET refunded = ?, status = ? WHERE id = ?')
      .run(newRefunded, full ? 'refunded' : 'part_refunded', id);

    await audit(req.user, 'REFUND', `${order.ref} refund ${amount.toFixed(2)}` +
      (req.body && req.body.reason ? ` — ${String(req.body.reason).slice(0, 120)}` : ''), amount);

    await fireWebhooks(order.premises_id, 'refund', { ref: order.ref, amount, full });
    if (app.locals.til6) {
      app.locals.til6.events.emit('refund', {
        ref: order.ref, amount, full, by: req.user.username
      }, { premises_id: order.premises_id, actor: req.user.username, amount, ref: order.ref });
    }

    res.json({ order: await db.prepare('SELECT * FROM orders WHERE id = ?').get(id) });
  });

  function b2num(v, d) {
    if (v === undefined || v === null || v === '') return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  }

  /* ------------------------------------------------------------------ */
  /* Customers & loyalty                                                 */
  /* ------------------------------------------------------------------ */

  app.get('/api/customers', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'premises_id');
    const q = String(req.query.q || '').trim();
    let rows;
    if (q) {
      rows = await db.prepare(
        `SELECT * FROM customers WHERE ${s.sql} AND (name LIKE ? OR phone LIKE ?)
         ORDER BY spend DESC LIMIT 200`
      ).all(...s.params, `%${q}%`, `%${q}%`);
    } else {
      rows = await db.prepare(
        `SELECT * FROM customers WHERE ${s.sql} ORDER BY spend DESC LIMIT 200`
      ).all(...s.params);
    }
    res.json(rows);
  });

  app.get('/api/customers/lookup', requireRole('operator'), async (req, res) => {
    const phone = String(req.query.phone || '').trim();
    if (!phone) return fail(res, 400, 'phone required');
    const row = await db.prepare('SELECT * FROM customers WHERE phone = ? AND premises_id = ?')
      .get(phone, req.user.premises_id);
    res.json(row || null);
  });

  app.post('/api/customers', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return fail(res, 400, 'Customer name is required');
    const pid = req.user.role === 'operator'
      ? req.user.premises_id
      : resolveScope(req.user, b.premises_id) || req.user.premises_id;
    if (!pid) return fail(res, 400, 'premises_id required');

    const phone = String(b.phone || '').trim() || null;
    if (phone) {
      const dupe = await db.prepare('SELECT id FROM customers WHERE phone = ? AND premises_id = ?').get(phone, pid);
      if (dupe) return fail(res, 409, 'A customer with that phone already exists');
    }
    const info = await db.prepare(
      `INSERT INTO customers (premises_id, name, phone, email, points, visits, spend, notes, created_at, balance, credit_limit)
       VALUES (?,?,?,?,?,0,0,?,?,?,?)`
    ).run(pid, name, phone, String(b.email || '').trim() || null,
      Math.max(0, parseInt(b.points, 10) || 0), String(b.notes || '').slice(0, 300) || null, nowISO(),
      money(Number(b.balance) || 0), Math.max(0, money(Number(b.credit_limit) || 0)));

    await audit(req.user, 'CUSTOMER_CREATE', `${name}${phone ? ' · ' + phone : ''}`, undefined, pid);
    res.json({ customer: await db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid) });
  });

  app.patch('/api/customers/:id', requireBackOffice, async (req, res) => {
    const c = await db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(req.params.id));
    if (!c) return fail(res, 404, 'Customer not found');
    if (scopeOf(req.user) !== null && Number(c.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That customer belongs to another premises');
    }
    const b = req.body || {};
    await db.prepare(
      `UPDATE customers SET name = ?, phone = ?, email = ?, points = ?, notes = ?, credit_limit = ? WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : c.name,
      b.phone !== undefined ? (String(b.phone).trim() || null) : c.phone,
      b.email !== undefined ? (String(b.email).trim() || null) : c.email,
      b.points !== undefined ? Math.max(0, parseInt(b.points, 10) || 0) : c.points,
      b.notes !== undefined ? (String(b.notes).slice(0, 300) || null) : c.notes,
      b.credit_limit !== undefined ? Math.max(0, money(Number(b.credit_limit) || 0)) : Number(c.credit_limit || 0),
      c.id
    );
    res.json({ customer: await db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id) });
  });

  async function scopedCustomer(req, res) {
    const c = await db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(req.params.id));
    if (!c) { fail(res, 404, 'Customer not found'); return null; }
    if (scopeOf(req.user) !== null && Number(c.premises_id) !== Number(req.user.premises_id)) {
      fail(res, 403, 'That customer belongs to another premises'); return null;
    }
    return c;
  }

  app.get('/api/customers/:id', requireBackOffice, async (req, res) => {
    const c = await scopedCustomer(req, res);
    if (!c) return;
    const orders = await db.prepare(
      `SELECT id, ref, invoice_token, created_at, total, tip, order_type, payment_method, status,
              loyalty_earned, loyalty_redeemed
       FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 50`
    ).all(c.id);
    const ledger = await db.prepare(
      'SELECT * FROM customer_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 100'
    ).all(c.id);
    res.json({ customer: c, orders, ledger });
  });

  app.get('/api/customers/:id/ledger', requireBackOffice, async (req, res) => {
    const c = await scopedCustomer(req, res);
    if (!c) return;
    const rows = await db.prepare(
      'SELECT * FROM customer_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 200'
    ).all(c.id);
    res.json({ customer: c, ledger: rows });
  });

  /* Store credit top-up / account payment / adjustment. Positive amount adds
     credit (or pays down money owed); negative amount deducts from credit. */
  app.post('/api/customers/:id/account', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const c = await scopedCustomer(req, res);
    if (!c) return;
    const b = req.body || {};
    const amount = money(Number(b.amount) || 0);
    if (!Number.isFinite(amount) || amount === 0) return fail(res, 400, 'Amount must be a non-zero number');
    const newBalance = money(Number(c.balance || 0) + amount);
    if (newBalance < 0 && Math.abs(newBalance) > Number(c.credit_limit || 0) + 0.005) {
      return fail(res, 400, 'This would exceed the customer credit limit');
    }
    const kind = String(b.kind || (amount > 0 ? 'credit_topup' : 'account_deduction')).slice(0, 40);
    await db.prepare('UPDATE customers SET balance = ? WHERE id = ?').run(newBalance, c.id);
    const info = await db.prepare(
      `INSERT INTO customer_ledger (premises_id, customer_id, at, kind, amount, balance_after,
         points_delta, points_after, reference, order_id, user_id, note)
       VALUES (?,?,?,?,?,?,0,?,?,NULL,?,?)`
    ).run(c.premises_id, c.id, nowISO(), kind, amount, newBalance, Number(c.points) || 0,
      String(b.reference || '').slice(0, 80) || null, req.user.id,
      String(b.note || '').slice(0, 240) || null);
    await audit(req.user, 'CUSTOMER_ACCOUNT', `${c.name} ${amount > 0 ? '+' : ''}${amount.toFixed(2)} → balance ${newBalance.toFixed(2)}`, amount, c.premises_id);
    res.json({
      customer: await db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id),
      entry: await db.prepare('SELECT * FROM customer_ledger WHERE id = ?').get(info.lastInsertRowid)
    });
  });

  app.post('/api/customers/:id/points', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const c = await scopedCustomer(req, res);
    if (!c) return;
    const b = req.body || {};
    const delta = parseInt(b.delta, 10);
    if (!Number.isFinite(delta) || delta === 0) return fail(res, 400, 'delta must be a non-zero integer');
    const newPoints = Math.max(0, Number(c.points || 0) + delta);
    const applied = newPoints - Number(c.points || 0);
    await db.prepare('UPDATE customers SET points = ? WHERE id = ?').run(newPoints, c.id);
    const info = await db.prepare(
      `INSERT INTO customer_ledger (premises_id, customer_id, at, kind, amount, balance_after,
         points_delta, points_after, reference, order_id, user_id, note)
       VALUES (?,?,?,'points_adjust',0,?,?,?,?,NULL,?,?)`
    ).run(c.premises_id, c.id, nowISO(), Number(c.balance || 0), applied, newPoints,
      String(b.reference || '').slice(0, 80) || null, req.user.id,
      String(b.note || '').slice(0, 240) || null);
    await audit(req.user, 'CUSTOMER_POINTS', `${c.name} ${applied > 0 ? '+' : ''}${applied} pts → ${newPoints}`, undefined, c.premises_id);
    res.json({
      customer: await db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id),
      entry: await db.prepare('SELECT * FROM customer_ledger WHERE id = ?').get(info.lastInsertRowid)
    });
  });

  /* ------------------------------------------------------------------ */
  /* Inventory                                                           */
  /* ------------------------------------------------------------------ */

  app.get('/api/inventory', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'm.premises_id');
    const rows = await db.prepare(
      `SELECT m.id, m.premises_id, m.category, m.name, m.sku, m.price, m.cost, m.supplier_id, m.pack_size,
              m.stock_qty, m.low_stock_at, m.track_stock, m.active,
              p.code AS premises_code,
              CASE WHEN m.track_stock = 1 AND m.stock_qty <= m.low_stock_at THEN 1 ELSE 0 END AS low
       FROM menu_items m JOIN premises p ON p.id = m.premises_id
       WHERE ${s.sql} ORDER BY low DESC, m.name`
    ).all(...s.params);
    res.json(rows);
  });

  app.get('/api/inventory/low', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'm.premises_id');
    const rows = await db.prepare(
      `SELECT m.id, m.name, m.sku, m.stock_qty, m.low_stock_at, p.code AS premises_code
       FROM menu_items m JOIN premises p ON p.id = m.premises_id
       WHERE ${s.sql} AND m.track_stock = 1 AND m.active = 1 AND m.stock_qty <= m.low_stock_at
       ORDER BY (m.stock_qty - m.low_stock_at) LIMIT 100`
    ).all(...s.params);
    res.json(rows);
  });

  app.get('/api/inventory/movements', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'sm.premises_id');
    const itemId = Number(req.query.item_id);
    const extra = itemId ? ' AND sm.menu_item_id = ?' : '';
    const params = itemId ? [...s.params, itemId] : s.params;
    const rows = await db.prepare(
      `SELECT sm.*, m.name AS item_name FROM stock_movements sm
       JOIN menu_items m ON m.id = sm.menu_item_id
       WHERE ${s.sql}${extra} ORDER BY sm.id DESC LIMIT 200`
    ).all(...params);
    res.json(rows);
  });

  app.post('/api/inventory/:id/adjust', requireBackOffice, async (req, res) => {
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id));
    if (!item) return fail(res, 404, 'Item not found');
    if (scopeOf(req.user) !== null && Number(item.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That item belongs to another premises');
    }
    const b = req.body || {};
    const delta = Number(b.delta);
    if (!Number.isFinite(delta) || delta === 0) return fail(res, 400, 'delta must be a non-zero number');

    const balance = money(Math.max(0, Number(item.stock_qty) + delta));
    await db.prepare('UPDATE menu_items SET stock_qty = ?, track_stock = 1 WHERE id = ?').run(balance, item.id);
    await db.prepare(
      `INSERT INTO stock_movements (premises_id, menu_item_id, delta, balance, reason, reference, user_id, at)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(item.premises_id, item.id, delta, balance,
      String(b.reason || 'adjustment').slice(0, 40), String(b.reference || '').slice(0, 60) || null,
      req.user.id, nowISO());

    await audit(req.user, 'STOCK_ADJUST', `${item.name} ${delta > 0 ? '+' : ''}${delta} → ${balance}`,
      undefined, item.premises_id);
    res.json({ item: await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(item.id) });
  });

  app.post('/api/inventory/:id/restock', requireBackOffice, async (req, res) => {
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id));
    if (!item) return fail(res, 404, 'Item not found');
    if (scopeOf(req.user) !== null && Number(item.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That item belongs to another premises');
    }
    const b = req.body || {};
    const qty = Number(b.qty);
    if (!(qty > 0)) return fail(res, 400, 'qty must be greater than zero');
    const unitCost = b.cost !== undefined ? Number(b.cost) : Number(item.cost) || 0;

    const balance = money(Number(item.stock_qty) + qty);
    await db.prepare('UPDATE menu_items SET stock_qty = ?, track_stock = 1, cost = ? WHERE id = ?')
      .run(balance, money(unitCost), item.id);
    await db.prepare(
      `INSERT INTO stock_movements (premises_id, menu_item_id, delta, balance, reason, reference, user_id, at)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(item.premises_id, item.id, qty, balance, 'restock',
      String(b.reference || '').slice(0, 60) || null, req.user.id, nowISO());

    await audit(req.user, 'STOCK_RESTOCK', `${item.name} +${qty} → ${balance}`, money(qty * unitCost), item.premises_id);
    res.json({ item: await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(item.id) });
  });

  /* ------------------------------------------------------------------ */
  /* Promotions                                                          */
  /* ------------------------------------------------------------------ */

  app.get('/api/promotions', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'pr.premises_id');
    res.json(await db.prepare(
      `SELECT pr.*, p.code AS premises_code FROM promotions pr
       JOIN premises p ON p.id = pr.premises_id WHERE ${s.sql} ORDER BY pr.id DESC`
    ).all(...s.params));
  });

  app.post('/api/promotions', requireBackOffice, async (req, res) => {
    const b = req.body || {};
    const pid = resolveScope(req.user, b.premises_id) || req.user.premises_id;
    if (!pid) return fail(res, 400, 'premises_id required');
    const code = String(b.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{2,20}$/.test(code)) return fail(res, 400, 'Code must be 2–20 letters, numbers or dashes');
    const kind = b.kind === 'fixed' ? 'fixed' : 'percent';
    const value = Number(b.value);
    if (!(value > 0)) return fail(res, 400, 'Discount value must be greater than zero');
    if (kind === 'percent' && value > 100) return fail(res, 400, 'A percentage cannot exceed 100');

    const dupe = await db.prepare('SELECT id FROM promotions WHERE premises_id = ? AND UPPER(code) = ?').get(pid, code);
    if (dupe) return fail(res, 409, 'That code already exists at this premises');

    const info = await db.prepare(
      `INSERT INTO promotions (premises_id, code, label, kind, value, min_spend, starts_at, ends_at,
        max_uses, uses, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,0,1,?)`
    ).run(pid, code, String(b.label || '').slice(0, 80) || null, kind, value,
      Math.max(0, Number(b.min_spend) || 0),
      String(b.starts_at || '').slice(0, 10) || null,
      String(b.ends_at || '').slice(0, 10) || null,
      Math.max(0, parseInt(b.max_uses, 10) || 0), nowISO());

    await audit(req.user, 'PROMO_CREATE', `${code} ${kind} ${value}`, undefined, pid);
    res.json({ promotion: await db.prepare('SELECT * FROM promotions WHERE id = ?').get(info.lastInsertRowid) });
  });

  app.patch('/api/promotions/:id', requireBackOffice, async (req, res) => {
    const pr = await db.prepare('SELECT * FROM promotions WHERE id = ?').get(Number(req.params.id));
    if (!pr) return fail(res, 404, 'Promotion not found');
    if (scopeOf(req.user) !== null && Number(pr.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That promotion belongs to another premises');
    }
    const b = req.body || {};
    await db.prepare(
      `UPDATE promotions SET label = ?, kind = ?, value = ?, min_spend = ?, starts_at = ?,
        ends_at = ?, max_uses = ?, active = ? WHERE id = ?`
    ).run(
      b.label !== undefined ? (String(b.label).slice(0, 80) || null) : pr.label,
      b.kind === 'fixed' || b.kind === 'percent' ? b.kind : pr.kind,
      b.value !== undefined ? Number(b.value) : pr.value,
      b.min_spend !== undefined ? Math.max(0, Number(b.min_spend) || 0) : pr.min_spend,
      b.starts_at !== undefined ? (String(b.starts_at).slice(0, 10) || null) : pr.starts_at,
      b.ends_at !== undefined ? (String(b.ends_at).slice(0, 10) || null) : pr.ends_at,
      b.max_uses !== undefined ? Math.max(0, parseInt(b.max_uses, 10) || 0) : pr.max_uses,
      b.active !== undefined ? (b.active ? 1 : 0) : pr.active,
      pr.id
    );
    res.json({ promotion: await db.prepare('SELECT * FROM promotions WHERE id = ?').get(pr.id) });
  });

  app.delete('/api/promotions/:id', requireBackOffice, async (req, res) => {
    const pr = await db.prepare('SELECT * FROM promotions WHERE id = ?').get(Number(req.params.id));
    if (!pr) return fail(res, 404, 'Promotion not found');
    if (scopeOf(req.user) !== null && Number(pr.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That promotion belongs to another premises');
    }
    await db.prepare('DELETE FROM promotions WHERE id = ?').run(pr.id);
    await audit(req.user, 'PROMO_DELETE', pr.code, undefined, pr.premises_id);
    res.json({ ok: true });
  });

  app.post('/api/promotions/validate', requireRole('operator'), async (req, res) => {
    const b = req.body || {};
    const promo = await activePromo(req.user.premises_id, b.code || '');
    if (!promo) return fail(res, 404, 'That code is not valid here');
    const subtotal = money(Number(b.subtotal) || 0);
    if (promo.min_spend > 0 && subtotal < promo.min_spend) {
      return fail(res, 400, `Spend at least ${money(promo.min_spend).toFixed(2)} to use ${promo.code}`);
    }
    const amount = promo.kind === 'percent'
      ? money(subtotal * promo.value / 100) : money(promo.value);
    res.json({ promotion: promo, discount: Math.min(amount, subtotal) });
  });

  /* ------------------------------------------------------------------ */
  /* Cash control: movements, X-report, Z-report                         */
  /* ------------------------------------------------------------------ */

  async function openShift(user) {
    return await db.prepare(
      `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    ).get(user.id);
  }

  async function shiftTotals(shift) {
    const orders = await db.prepare(
      `SELECT * FROM orders WHERE shift_id = ? AND status != 'void'`
    ).all(shift.id);
    const gross = money(orders.reduce((s, o) => s + Number(o.total), 0));
    const refunds = money(orders.reduce((s, o) => s + Number(o.refunded || 0), 0));
    const tax = money(orders.reduce((s, o) => s + Number(o.tax_amount || 0), 0));
    const service = money(orders.reduce((s, o) => s + Number(o.service_charge || 0), 0));
    const discounts = money(orders.reduce((s, o) => s + Number(o.discount || 0), 0));
    const cost = money(orders.reduce((s, o) => s + Number(o.cost_total || 0), 0));

    const byMethod = await db.prepare(
      `SELECT op.method, SUM(op.amount) AS amount, COUNT(*) AS n
       FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.shift_id = ? AND o.status != 'void' GROUP BY op.method`
    ).all(shift.id);

    const cashSales = money(Number((await db.prepare(
      `SELECT SUM(op.amount) AS a FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.shift_id = ? AND o.status != 'void' AND op.method = 'cash' AND COALESCE(op.currency,'USD') = 'USD'`
    ).get(shift.id) || {}).a) || 0);

    const moves = await db.prepare('SELECT * FROM cash_movements WHERE shift_id = ? ORDER BY id').all(shift.id);
    const cashIn = money(moves.filter((m) => m.kind === 'in').reduce((s, m) => s + Number(m.amount), 0));
    const cashOut = money(moves.filter((m) => m.kind === 'out' || m.kind === 'pickup')
      .reduce((s, m) => s + Number(m.amount), 0));

    const expected = money(Number(shift.opening_float) + cashSales + cashIn - cashOut - refunds);

    return {
      orders: orders.length,
      gross, refunds, net: money(gross - refunds), tax, service, discounts, cost,
      margin: money(gross - refunds - cost),
      byMethod, cashSales, cashIn, cashOut, expected,
      movements: moves,
      average: orders.length ? money(gross / orders.length) : 0
    };
  }

  app.get('/api/cash/current', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const shift = await openShift(req.user);
    if (!shift) return res.json({ shift: null });
    res.json({ shift, totals: await shiftTotals(shift) });
  });

  app.post('/api/cash/movement', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const shift = await openShift(req.user);
    if (!shift) return fail(res, 409, 'No open shift');
    const b = req.body || {};
    const kind = ['in', 'out', 'pickup'].includes(b.kind) ? b.kind : 'out';
    const amount = money(Number(b.amount));
    if (!(amount > 0)) return fail(res, 400, 'Amount must be greater than zero');

    await db.prepare(
      `INSERT INTO cash_movements (shift_id, premises_id, kind, amount, reason, user_id, at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(shift.id, shift.premises_id, kind, amount,
      String(b.reason || '').slice(0, 120) || null, req.user.id, nowISO());

    await audit(req.user, 'CASH_' + kind.toUpperCase(), `${amount.toFixed(2)} ${b.reason || ''}`.trim(), amount);
    res.json({ totals: await shiftTotals(shift) });
  });

  app.get('/api/cash/x-report', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const shift = await openShift(req.user);
    if (!shift) return fail(res, 409, 'No open shift');
    res.json({ shift, totals: await shiftTotals(shift), kind: 'X' });
  });

  app.get('/api/cash/z-report', requireBackOffice, async (req, res) => {
    const id = Number(req.query.shift_id);
    const shift = id
      ? await db.prepare('SELECT * FROM shifts WHERE id = ?').get(id)
      : await db.prepare(
        `SELECT * FROM shifts WHERE premises_id = ? AND status = 'closed' ORDER BY id DESC LIMIT 1`
      ).get(Number(req.user.premises_id));
    if (!shift) return fail(res, 404, 'No shift found');
    if (scopeOf(req.user) !== null && Number(shift.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That shift belongs to another premises');
    }
    res.json({ shift, totals: await shiftTotals(shift), kind: 'Z' });
  });

  /* ------------------------------------------------------------------ */
  /* Cash-ups — the formal end-of-shift reconciliation                   */
  /*                                                                     */
  /* A cash-up freezes the shift's numbers: what the till expected in    */
  /* the drawer, what the operator actually counted, and the variance.   */
  /* Once written it is immutable — corrections are new cash-ups, not    */
  /* edits, so the audit trail stays honest.                             */
  /* ------------------------------------------------------------------ */

  async function methodTotals(shiftId) {
    const rows = await db.prepare(
      `SELECT op.method, SUM(op.amount) AS amount
       FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.shift_id = ? AND o.status != 'void' GROUP BY op.method`
    ).all(shiftId);
    const get = (m) => money(rows.filter((r) => r.method === m)
      .reduce((s, r) => s + Number(r.amount), 0));
    const cash = get('cash');
    const cardRows = await db.prepare(
      `SELECT COALESCE(op.currency,'USD') AS c, SUM(op.amount) AS a, SUM(op.orig_amount) AS oa FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.shift_id = ? AND o.status != 'void' AND op.method = 'card' GROUP BY COALESCE(op.currency,'USD')`
    ).all(shiftId);
    const card = money(cardRows.filter((r) => r.c === 'USD').reduce((a, r) => a + Number(r.a), 0));
    const cardZig = money(cardRows.filter((r) => r.c === 'ZIG').reduce((a, r) => a + Number(r.oa || 0), 0));
    const wallets = { INNBUCKS: get('innbucks'), ECOCASH: get('ecocash'), ONEMONEY: get('onemoney') };
    const mobile = money(get('mobile') + wallets.INNBUCKS + wallets.ECOCASH + wallets.ONEMONEY);
    const other = money(rows.filter((r) => !['cash', 'card', 'mobile', 'ecocash', 'onemoney', 'innbucks']
      .includes(r.method)).reduce((s, r) => s + Number(r.amount), 0));
    const fx = await db.prepare(
      `SELECT op.currency AS c, SUM(op.orig_amount) AS a FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.shift_id = ? AND o.status != 'void' AND op.method = 'cash' AND op.currency IN ('ZIG','ZAR') GROUP BY op.currency`
    ).all(shiftId);
    const foreign = { ZIG: 0, ZAR: 0 };
    fx.forEach((r) => { foreign[r.c] = money(Number(r.a) || 0); });
    return { cash, card, cardZig, mobile, other, wallets, foreign };
  }

  /* Denominations are optional but they are what makes a cash-up       */
  /* defensible — the operator counts notes, not a single number.       */
  const DENOMS = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1];

  app.locals.shiftTotals = shiftTotals;
  app.locals.methodTotals = methodTotals;

  function denominationTotal(denoms) {
    if (!denoms || typeof denoms !== 'object') return null;
    let total = 0;
    for (const d of DENOMS) {
      const n = Number(denoms[String(d)]) || 0;
      if (n > 0) total += d * n;
    }
    return money(total);
  }

  app.get('/api/cash/denominations', requireAuth, (req, res) => {
    res.json({ denominations: DENOMS });
  });

  app.post('/api/cash/cashup', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    const b = req.body || {};
    const shiftId = b.shift_id ? Number(b.shift_id) : null;
    let shift;
    if (shiftId) {
      shift = await db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId);
      if (!shift) return fail(res, 404, 'Shift not found');
      if (scopeOf(req.user) !== null && Number(shift.premises_id) !== Number(req.user.premises_id)) {
        return fail(res, 403, 'That shift belongs to another premises');
      }
    } else {
      shift = await openShift(req.user);
      if (!shift) return fail(res, 409, 'No open shift to cash up');
    }

    const already = await db.prepare('SELECT id FROM cash_ups WHERE shift_id = ?').get(shift.id);
    if (already) return fail(res, 409, 'This shift has already been cashed up');

    const t = await shiftTotals(shift);
    const mix = await methodTotals(shift.id);

    /* Counted cash: either a single figure or a note-by-note count. */
    const denomTotal = denominationTotal(b.denominations);
    const counted = money(denomTotal !== null ? denomTotal : Number(b.counted_cash));
    if (!(counted >= 0)) return fail(res, 400, 'Enter the cash you counted in the drawer');

    const variance = money(counted - t.expected);
    const status = Math.abs(variance) < 0.005 ? 'balanced' : (variance > 0 ? 'over' : 'short');

    const info = await db.prepare(
      `INSERT INTO cash_ups (shift_id, premises_id, user_id, biz_date, opened_at, closed_at,
        opening_float, gross, refunds, net, tax, service, discounts,
        cash_sales, card_sales, mobile_sales, other_sales, cash_in, cash_out,
        expected, counted, variance, order_count, average, denominations, note, status, at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      shift.id, shift.premises_id, req.user.id, shift.biz_date || bizDate(),
      shift.opened_at, nowISO(),
      Number(shift.opening_float) || 0,
      t.gross, t.refunds, t.net, t.tax, t.service, t.discounts,
      mix.cash, mix.card, mix.mobile, mix.other, t.cashIn, t.cashOut,
      t.expected, counted, variance, t.orders, t.average,
      b.denominations ? JSON.stringify(b.denominations) : null,
      String(b.note || '').slice(0, 400) || null,
      status, nowISO()
    );

    /* A cash-up closes the shift it belongs to. */
    if (shift.status === 'open') {
      await db.prepare(
        `UPDATE shifts SET status = 'closed', closed_at = ?, counted_cash = ?,
          expected_cash = ?, variance = ? WHERE id = ?`
      ).run(nowISO(), counted, t.expected, variance, shift.id);
    }
    const cm = b.counted_mobile;
    if (cm !== undefined && cm !== null && cm !== '') {
      const mCounted = money(Math.max(0, Number(cm) || 0));
      const mVar = money(mCounted - mix.mobile);
      await db.prepare('UPDATE shifts SET mobile_expected = ?, mobile_counted = ?, mobile_variance = ? WHERE id = ?')
        .run(mix.mobile, mCounted, mVar, shift.id);
      if (Math.abs(mVar) > 0.009) {
        await audit(req.user, 'MOBILE_VARIANCE', `mobile expected ${mix.mobile.toFixed(2)} counted ${mCounted.toFixed(2)}`, mVar, shift.premises_id);
      }
    }

    await audit(req.user, 'CASH_UP',
      `${status} · expected ${t.expected.toFixed(2)} counted ${counted.toFixed(2)} variance ${variance.toFixed(2)}`,
      variance, shift.premises_id);

    res.json({
      cashup: await db.prepare('SELECT * FROM cash_ups WHERE id = ?').get(info.lastInsertRowid),
      totals: t,
      mix,
      status
    });
  });

  app.get('/api/cash/cashups', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const params = [];
    let where = '1=1';
    if (scope !== null) { where += ' AND c.premises_id = ?'; params.push(scope); }
    if (req.query.from) { where += ' AND c.biz_date >= ?'; params.push(String(req.query.from)); }
    if (req.query.to) { where += ' AND c.biz_date <= ?'; params.push(String(req.query.to)); }
    if (req.query.status) { where += ' AND c.status = ?'; params.push(String(req.query.status)); }

    const rows = await db.prepare(
      `SELECT c.*, p.name AS premises_name, p.code AS premises_code, u.full_name AS cashier
       FROM cash_ups c
       LEFT JOIN premises p ON p.id = c.premises_id
       LEFT JOIN users u ON u.id = c.user_id
       WHERE ${where} ORDER BY c.id DESC LIMIT ${limit}`
    ).all(...params);

    const totals = await db.prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(c.expected),0) AS expected,
              COALESCE(SUM(c.counted),0)  AS counted,
              COALESCE(SUM(c.variance),0) AS variance,
              COALESCE(SUM(c.net),0)      AS net,
              COALESCE(SUM(CASE WHEN c.status='short' THEN 1 ELSE 0 END),0) AS shorts,
              COALESCE(SUM(CASE WHEN c.status='over'  THEN 1 ELSE 0 END),0) AS overs,
              COALESCE(SUM(CASE WHEN c.status='balanced' THEN 1 ELSE 0 END),0) AS balanced
       FROM cash_ups c WHERE ${where}`
    ).get(...params);

    res.json({ cashups: rows, totals, scope });
  });

  app.get('/api/cash/cashups/:id', requireBackOffice, async (req, res) => {
    const row = await db.prepare(
      `SELECT c.*, p.name AS premises_name, p.code AS premises_code, u.full_name AS cashier
       FROM cash_ups c
       LEFT JOIN premises p ON p.id = c.premises_id
       LEFT JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    ).get(Number(req.params.id));
    if (!row) return fail(res, 404, 'Cash-up not found');
    if (scopeOf(req.user) !== null && Number(row.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That cash-up belongs to another premises');
    }
    const shift = await db.prepare('SELECT * FROM shifts WHERE id = ?').get(row.shift_id);
    const movements = shift
      ? await db.prepare('SELECT * FROM cash_movements WHERE shift_id = ? ORDER BY id').all(shift.id) : [];
    res.json({ cashup: row, shift, movements, totals: shift ? await shiftTotals(shift) : null });
  });

  /* Open shifts that still need a cash-up — the manager's work queue. */
  app.get('/api/cash/pending', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const params = [];
    let where = "s.status = 'open'";
    if (scope !== null) { where += ' AND s.premises_id = ?'; params.push(scope); }
    const rows = await db.prepare(
      `SELECT s.*, p.name AS premises_name, p.code AS premises_code, u.full_name AS cashier,
              (SELECT COUNT(*) FROM orders o WHERE o.shift_id = s.id AND o.status != 'void') AS order_count,
              (SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.shift_id = s.id AND o.status != 'void') AS gross
       FROM shifts s
       LEFT JOIN premises p ON p.id = s.premises_id
       LEFT JOIN users u ON u.id = s.operator_id
       WHERE ${where} ORDER BY s.id DESC`
    ).all(...params);
    res.json({ shifts: rows, scope });
  });

  /* Daily cash-up roll-up across premises — the "banking" view. */
  app.get('/api/cash/daily', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const date = String(req.query.date || bizDate());
    const params = [date];
    let where = 'c.biz_date = ?';
    if (scope !== null) { where += ' AND c.premises_id = ?'; params.push(scope); }
    const rows = await db.prepare(
      `SELECT p.id AS premises_id, p.name AS premises_name, p.code AS premises_code,
              COUNT(c.id) AS cashups,
              COALESCE(SUM(c.net),0) AS net,
              COALESCE(SUM(c.cash_sales),0) AS cash_sales,
              COALESCE(SUM(c.card_sales),0) AS card_sales,
              COALESCE(SUM(c.mobile_sales),0) AS mobile_sales,
              COALESCE(SUM(c.expected),0) AS expected,
              COALESCE(SUM(c.counted),0) AS counted,
              COALESCE(SUM(c.variance),0) AS variance
       FROM cash_ups c JOIN premises p ON p.id = c.premises_id
       WHERE ${where} GROUP BY p.id ORDER BY p.name`
    ).all(...params);
    const total = rows.reduce((a, r) => ({
      net: a.net + r.net, cash_sales: a.cash_sales + r.cash_sales,
      card_sales: a.card_sales + r.card_sales, mobile_sales: a.mobile_sales + r.mobile_sales,
      expected: a.expected + r.expected, counted: a.counted + r.counted,
      variance: a.variance + r.variance, cashups: a.cashups + r.cashups
    }), { net: 0, cash_sales: 0, card_sales: 0, mobile_sales: 0, expected: 0, counted: 0, variance: 0, cashups: 0 });
    res.json({ date, rows, total, scope });
  });

  /* ------------------------------------------------------------------ */
  /* Time clock                                                          */
  /* ------------------------------------------------------------------ */

  app.post('/api/clock/in', requireAuth, async (req, res) => {
    if (!req.user.premises_id) return fail(res, 400, 'Admins do not clock in');
    const open = await db.prepare(
      'SELECT * FROM time_clock WHERE user_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1'
    ).get(req.user.id);
    if (open) return fail(res, 409, 'You are already clocked in');
    const info = await db.prepare(
      'INSERT INTO time_clock (premises_id, user_id, clock_in, biz_date) VALUES (?,?,?,?)'
    ).run(req.user.premises_id, req.user.id, nowISO(), bizDate());
    await audit(req.user, 'CLOCK_IN', req.user.username);
    res.json({ entry: await db.prepare('SELECT * FROM time_clock WHERE id = ?').get(info.lastInsertRowid) });
  });

  app.post('/api/clock/out', requireAuth, async (req, res) => {
    const open = await db.prepare(
      'SELECT * FROM time_clock WHERE user_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1'
    ).get(req.user.id);
    if (!open) return fail(res, 409, 'You are not clocked in');
    const now = new Date();
    const minutes = Math.max(0, Math.round((now - new Date(open.clock_in)) / 60000));
    await db.prepare('UPDATE time_clock SET clock_out = ?, minutes = ? WHERE id = ?')
      .run(now.toISOString(), minutes, open.id);
    await audit(req.user, 'CLOCK_OUT', `${req.user.username} ${minutes} min`);
    res.json({ entry: await db.prepare('SELECT * FROM time_clock WHERE id = ?').get(open.id) });
  });

  app.get('/api/clock/today', requireRole('operator', 'kitchen', 'manager', 'admin'), async (req, res) => {
    const rows = await db.prepare(
      `SELECT tc.*, u.full_name, u.role FROM time_clock tc JOIN users u ON u.id = tc.user_id
       WHERE tc.premises_id = ? AND tc.biz_date = ? ORDER BY tc.id DESC`
    ).all(req.user.premises_id, bizDate());
    const mine = rows.find((r) => r.user_id === req.user.id && !r.clock_out) || null;
    res.json({ rows, open: mine });
  });

  app.get('/api/clock/history', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'tc.premises_id');
    const rows = await db.prepare(
      `SELECT tc.*, u.full_name, u.role FROM time_clock tc JOIN users u ON u.id = tc.user_id
       WHERE ${s.sql} ORDER BY tc.id DESC LIMIT 300`
    ).all(...s.params);
    res.json(rows);
  });

  /* ------------------------------------------------------------------ */
  /* Advanced tiles + reports                                            */
  /* ------------------------------------------------------------------ */

  async function daySeries(scope, days) {
    const today = bizDate();
    const from = isoAddDays(today, -(days - 1));
    const s = scopeClause(scope, 'premises_id');
    const rows = await db.prepare(
      `SELECT biz_date, SUM(total - COALESCE(refunded,0)) AS gross, COUNT(*) AS orders
       FROM orders WHERE ${s.sql} AND biz_date >= ? AND status != 'void'
       GROUP BY biz_date`
    ).all(...s.params, from);
    const map = new Map(rows.map((r) => [r.biz_date, r]));
    const out = [];
    for (let i = 0; i < days; i++) {
      const d = isoAddDays(from, i);
      const r = map.get(d);
      out.push({ date: d, gross: money(r ? r.gross : 0), orders: r ? r.orders : 0 });
    }
    return out;
  }

  function pctDelta(now, before) {
    if (!before) return now > 0 ? 100 : 0;
    return money(((now - before) / before) * 100);
  }

  app.get('/api/insights/tiles', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const s = scopeClause(scope, 'premises_id');
    const today = bizDate();
    const yesterday = isoAddDays(today, -1);

    const dayStat = async (d) => await db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS gross,
              COALESCE(SUM(refunded),0) AS refunds, COALESCE(SUM(discount),0) AS disc,
              COALESCE(SUM(tax_amount),0) AS tax, COALESCE(SUM(cost_total),0) AS cost
       FROM orders WHERE ${s.sql} AND biz_date = ? AND status != 'void'`
    ).get(...s.params, d);

    const t = await dayStat(today);
    const y = await dayStat(yesterday);
    const series = await daySeries(scope, 14);
    const spark7 = series.slice(-7).map((r) => r.gross);

    const lowStock = (await db.prepare(
      `SELECT COUNT(*) AS c FROM menu_items m WHERE ${scopeClause(scope, 'm.premises_id').sql}
       AND m.track_stock = 1 AND m.active = 1 AND m.stock_qty <= m.low_stock_at`
    ).get(...scopeClause(scope, 'm.premises_id').params)).c;

    const customers = (await db.prepare(
      `SELECT COUNT(*) AS c FROM customers WHERE ${s.sql}`
    ).get(...s.params)).c;

    const onDuty = (await db.prepare(
      `SELECT COUNT(*) AS c FROM time_clock tc WHERE ${scopeClause(scope, 'tc.premises_id').sql}
       AND tc.clock_out IS NULL`
    ).get(...scopeClause(scope, 'tc.premises_id').params)).c;

    const openShifts = (await db.prepare(
      `SELECT COUNT(*) AS c FROM shifts WHERE ${s.sql} AND status = 'open'`
    ).get(...s.params)).c;

    const topCat = await db.prepare(
      `SELECT m.category AS cat, SUM(oi.line_total) AS amount
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE ${scopeClause(scope, 'o.premises_id').sql} AND o.biz_date = ? AND o.status != 'void'
       GROUP BY m.category ORDER BY amount DESC LIMIT 1`
    ).get(...scopeClause(scope, 'o.premises_id').params, today);

    const payMix = await db.prepare(
      `SELECT op.method, SUM(op.amount) AS amount FROM order_payments op
       JOIN orders o ON o.id = op.order_id
       WHERE ${scopeClause(scope, 'o.premises_id').sql} AND o.biz_date = ? AND o.status != 'void'
       GROUP BY op.method ORDER BY amount DESC`
    ).all(...scopeClause(scope, 'o.premises_id').params, today);

    const typeMix = await db.prepare(
      `SELECT order_type, COUNT(*) AS n, SUM(total) AS amount FROM orders
       WHERE ${s.sql} AND biz_date = ? AND status != 'void' GROUP BY order_type`
    ).all(...s.params, today);

    const tiles = [
      {
        key: 'gross', label: 'Gross sales', icon: '💰', accent: 'brand',
        value: money(t.gross), display: money(t.gross).toFixed(2),
        delta: pctDelta(t.gross, y.gross), spark: spark7,
        hint: `${t.n} sale${t.n === 1 ? '' : 's'} today`
      },
      {
        key: 'net', label: 'Net after refunds', icon: '🧾', accent: 'ok',
        value: money(t.gross - t.refunds), display: money(t.gross - t.refunds).toFixed(2),
        delta: pctDelta(t.gross - t.refunds, y.gross - y.refunds), spark: spark7,
        hint: `${money(t.refunds).toFixed(2)} refunded`
      },
      {
        key: 'ticket', label: 'Average ticket', icon: '📊', accent: 'info',
        value: t.n ? money(t.gross / t.n) : 0,
        display: (t.n ? money(t.gross / t.n) : 0).toFixed(2),
        delta: pctDelta(t.n ? t.gross / t.n : 0, y.n ? y.gross / y.n : 0),
        spark: series.slice(-7).map((r) => (r.orders ? money(r.gross / r.orders) : 0)),
        hint: `yesterday ${(y.n ? money(y.gross / y.n) : 0).toFixed(2)}`
      },
      {
        key: 'margin', label: 'Gross margin', icon: '📈', accent: 'ok',
        value: money(t.gross - t.refunds - t.cost),
        display: money(t.gross - t.refunds - t.cost).toFixed(2),
        delta: pctDelta(t.gross - t.refunds - t.cost, y.gross - y.refunds - y.cost),
        spark: series.slice(-7).map((r) => r.gross),
        hint: `cost of goods ${money(t.cost).toFixed(2)}`
      },
      {
        key: 'discount', label: 'Discounts given', icon: '🏷️', accent: 'warn',
        value: money(t.disc), display: money(t.disc).toFixed(2),
        delta: pctDelta(t.disc, y.disc), spark: series.slice(-7).map(() => 0),
        hint: `${t.gross ? money((t.disc / t.gross) * 100).toFixed(1) : '0.0'}% of sales`
      },
      {
        key: 'tax', label: 'Tax collected', icon: '🏛️', accent: 'info',
        value: money(t.tax), display: money(t.tax).toFixed(2),
        delta: pctDelta(t.tax, y.tax), spark: series.slice(-7).map(() => 0),
        hint: 'to remit'
      },
      {
        key: 'tills', label: 'Open tills', icon: '🖥️', accent: 'brand',
        value: openShifts, display: String(openShifts),
        delta: 0, spark: [], hint: `${onDuty} staff clocked in`
      },
      {
        key: 'lowstock', label: 'Low stock', icon: '📦', accent: lowStock ? 'bad' : 'ok',
        value: lowStock, display: String(lowStock),
        delta: 0, spark: [], hint: lowStock ? 'needs restocking' : 'all healthy'
      },
      {
        key: 'customers', label: 'Customers', icon: '👥', accent: 'info',
        value: customers, display: String(customers),
        delta: 0, spark: [], hint: 'on the loyalty book'
      },
      {
        key: 'topcat', label: 'Top category', icon: '⭐', accent: 'warn',
        value: topCat ? topCat.amount : 0,
        display: topCat ? topCat.cat : '—',
        delta: 0, spark: [], hint: topCat ? money(topCat.amount).toFixed(2) + ' today' : 'no sales yet'
      }
    ];

    res.json({
      scope: scope === null ? 'group' : 'premises',
      premises_id: scope,
      business_date: today,
      tiles,
      series,
      payment_mix: payMix,
      order_type_mix: typeMix,
      low_stock: lowStock,
      staff_on_duty: onDuty,
      currency_symbol: (await premisesById(scope) || {}).currency_symbol || '$'
    });
  });

  app.get('/api/insights/reports', requireBackOffice, async (req, res) => {
    const scope = resolveScope(req.user, req.query.premises_id);
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 30));
    const from = isoAddDays(bizDate(), -(days - 1));
    const s = scopeClause(scope, 'o.premises_id');
    const p = s.params;

    const byCategory = await db.prepare(
      `SELECT m.category AS label, SUM(oi.line_total) AS amount, SUM(oi.qty) AS qty
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE ${s.sql} AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY m.category ORDER BY amount DESC`
    ).all(...p, from);

    const byStaff = await db.prepare(
      `SELECT u.full_name AS label, COUNT(*) AS orders, SUM(o.total) AS amount
       FROM orders o JOIN users u ON u.id = o.operator_id
       WHERE ${s.sql} AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY u.id ORDER BY amount DESC`
    ).all(...p, from);

    const byProduct = (await db.prepare(
      `SELECT oi.name AS label, SUM(oi.qty) AS qty, SUM(oi.line_total) AS amount,
              SUM(COALESCE(m.cost,0) * oi.qty) AS cost
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE ${s.sql} AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY oi.name ORDER BY amount DESC LIMIT 40`
    ).all(...p, from)).map((r) => ({
      ...r,
      margin: money(r.amount - r.cost),
      margin_pct: r.amount ? money(((r.amount - r.cost) / r.amount) * 100) : 0
    }));

    const byHour = await db.prepare(
      `SELECT o.biz_hour AS hour, COUNT(*) AS orders, SUM(o.total) AS amount
       FROM orders o WHERE ${s.sql} AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY o.biz_hour ORDER BY o.biz_hour`
    ).all(...p, from);

    const byType = await db.prepare(
      `SELECT o.order_type AS label, COUNT(*) AS orders, SUM(o.total) AS amount
       FROM orders o WHERE ${s.sql} AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY o.order_type ORDER BY amount DESC`
    ).all(...p, from);

    const byPremises = scope === null ? await db.prepare(
      `SELECT p.code AS label, p.name, COUNT(o.id) AS orders, COALESCE(SUM(o.total),0) AS amount
       FROM premises p LEFT JOIN orders o ON o.premises_id = p.id AND o.biz_date >= ? AND o.status != 'void'
       GROUP BY p.id ORDER BY amount DESC`
    ).all(from) : [];

    res.json({
      days, from, to: bizDate(),
      by_category: byCategory,
      by_staff: byStaff,
      by_product: byProduct,
      by_hour: byHour,
      by_type: byType,
      by_premises: byPremises
    });
  });

  /* ------------------------------------------------------------------ */
  /* Integrations: API keys + webhooks                                   */
  /* ------------------------------------------------------------------ */

  app.get('/api/admin/api-keys', requireAdmin, async (req, res) => {
    res.json(await db.prepare(
      'SELECT id, premises_id, label, prefix, active, created_at, last_used FROM api_keys ORDER BY id DESC'
    ).all());
  });

  app.post('/api/admin/api-keys', requireAdmin, async (req, res) => {
    const b = req.body || {};
    const label = String(b.label || '').trim();
    if (!label) return fail(res, 400, 'A label is required');
    const raw = 'til_' + crypto.randomBytes(24).toString('hex');
    const prefix = raw.slice(0, 12);
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const info = await db.prepare(
      'INSERT INTO api_keys (premises_id, label, prefix, key_hash, active, created_at) VALUES (?,?,?,?,1,?)'
    ).run(b.premises_id ? Number(b.premises_id) : null, label, prefix, hash, nowISO());
    await audit(req.user, 'APIKEY_CREATE', label);
    // The raw key is shown exactly once.
    res.json({ id: info.lastInsertRowid, key: raw, label, prefix });
  });

  app.delete('/api/admin/api-keys/:id', requireAdmin, async (req, res) => {
    await db.prepare('DELETE FROM api_keys WHERE id = ?').run(Number(req.params.id));
    await audit(req.user, 'APIKEY_DELETE', String(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/admin/webhooks', requireAdmin, async (req, res) => {
    res.json(await db.prepare('SELECT * FROM webhooks ORDER BY id DESC').all());
  });

  app.post('/api/admin/webhooks', requireAdmin, async (req, res) => {
    const b = req.body || {};
    const url = String(b.url || '').trim();
    if (!/^https?:\/\/.+/.test(url)) return fail(res, 400, 'A valid http(s) URL is required');
    const events = Array.isArray(b.events) && b.events.length ? b.events.join(',') : 'sale';
    const info = await db.prepare(
      'INSERT INTO webhooks (premises_id, url, events, secret, active, created_at) VALUES (?,?,?,?,1,?)'
    ).run(b.premises_id ? Number(b.premises_id) : null, url, events,
      String(b.secret || '') || null, nowISO());
    await audit(req.user, 'WEBHOOK_CREATE', url);
    res.json({ webhook: await db.prepare('SELECT * FROM webhooks WHERE id = ?').get(info.lastInsertRowid) });
  });

  app.delete('/api/admin/webhooks/:id', requireAdmin, async (req, res) => {
    await db.prepare('DELETE FROM webhooks WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  /* ------------------------------------------------------------------ */
  /* Read-only public API (X-API-Key)                                    */
  /* ------------------------------------------------------------------ */

  async function apiKeyScope(req) {
    const raw = String(req.headers['x-api-key'] || '').trim();
    if (!raw) return null;
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const row = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(hash);
    if (!row) return null;
    await db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(nowISO(), row.id);
    return row.premises_id === null ? null : Number(row.premises_id);
  }

  app.get('/api/v1/sales', async (req, res) => {
    const raw = String(req.headers['x-api-key'] || '').trim();
    if (!raw) return fail(res, 401, 'X-API-Key header required');
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const key = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(hash);
    if (!key) return fail(res, 401, 'Invalid API key');
    await db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(nowISO(), key.id);

    const scope = key.premises_id === null ? null : Number(key.premises_id);
    const s = scopeClause(scope, 'premises_id');
    const date = String(req.query.date || bizDate());
    const rows = await db.prepare(
      `SELECT ref, biz_date, order_type, subtotal, discount, tax_amount, service_charge,
              total, refunded, payment_method, created_at
       FROM orders WHERE ${s.sql} AND biz_date = ? AND status != 'void' ORDER BY id`
    ).all(...s.params, date);
    res.json({ date, scope: scope === null ? 'group' : scope, count: rows.length, sales: rows });
  });

  app.get('/api/v1/stock', async (req, res) => {
    const raw = String(req.headers['x-api-key'] || '').trim();
    if (!raw) return fail(res, 401, 'X-API-Key header required');
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const key = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND active = 1').get(hash);
    if (!key) return fail(res, 401, 'Invalid API key');
    const scope = key.premises_id === null ? null : Number(key.premises_id);
    const s = scopeClause(scope, 'premises_id');
    res.json(await db.prepare(
      `SELECT id, name, sku, stock_qty, low_stock_at FROM menu_items
       WHERE ${s.sql} AND track_stock = 1 ORDER BY name`
    ).all(...s.params));
  });

  /* ------------------------------------------------------------------ */
  /* Menu item stock fields on create/edit                               */
  /* ------------------------------------------------------------------ */

  app.patch('/api/manage/menu/:id/stock', requireBackOffice, async (req, res) => {
    const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(req.params.id));
    if (!item) return fail(res, 404, 'Item not found');
    if (scopeOf(req.user) !== null && Number(item.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That item belongs to another premises');
    }
    const b = req.body || {};
    await db.prepare(
      `UPDATE menu_items SET sku = ?, cost = ?, stock_qty = ?, low_stock_at = ?, track_stock = ?
       WHERE id = ?`
    ).run(
      b.sku !== undefined ? (String(b.sku).trim() || null) : item.sku,
      b.cost !== undefined ? money(Number(b.cost) || 0) : item.cost,
      b.stock_qty !== undefined ? Number(b.stock_qty) : item.stock_qty,
      b.low_stock_at !== undefined ? Number(b.low_stock_at) : item.low_stock_at,
      b.track_stock !== undefined ? (b.track_stock ? 1 : 0) : item.track_stock,
      item.id
    );
    res.json({ item: await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(item.id) });
  });
};
