'use strict';

const path = require('path');
const express = require('express');
const { db, DB_PATH } = require('./db');
const {
  nowISO, bizDate, bizHour, makeSalt, hashSecret, verifySecret,
  uid, parseCookies, money, TZ
} = require('./helpers');

const app = express();
const PORT = process.env.PORT || 3000;
const COOKIE = 'til_sid';
const SESSION_HOURS = 12;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

/* ------------------------------------------------------------------ */
/* Session helpers                                                     */
/* ------------------------------------------------------------------ */

function createSession(userId) {
  const token = uid(32);
  const expires = new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)')
    .run(token, userId, nowISO(), expires);
  return { token, expires };
}

function setSessionCookie(res, token, expires) {
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expires).toUTCString()}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function currentUser(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role,
           u.premises_id, u.active
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?`).get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  if (!row.active) return null;
  return row;
}

function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  req.user = user;
  next();
}

function requireBackOffice(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  if (user.role !== 'admin' && user.role !== 'manager') {
    return res.status(403).json({ error: 'Back-office access denied' });
  }
  req.user = user;
  next();
}

function audit(user, action, detail, amount) {
  db.prepare(`INSERT INTO audit_log (at, user_id, username, premises_id, action, detail, amount)
              VALUES (?,?,?,?,?,?,?)`)
    .run(nowISO(), user ? user.id : null, user ? user.username : null,
         user ? user.premises_id : null, action, detail || null,
         amount === undefined ? null : amount);
}

function fail(res, code, msg) {
  return res.status(code).json({ error: msg });
}

/* ------------------------------------------------------------------ */
/* Public: login bootstrap                                             */
/* ------------------------------------------------------------------ */

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'TIL — Till Operator System',
    by: 'NK-Mods x Ntandomods',
    timezone: TZ,
    businessDate: bizDate(),
    clock: new Date().toISOString()
  });
});

app.get('/api/premises', (req, res) => {
  const rows = db.prepare(
    'SELECT id, code, name, brand, city FROM premises WHERE active = 1 ORDER BY brand, name'
  ).all();
  res.json(rows);
});

app.get('/api/operators', (req, res) => {
  const pid = Number(req.query.premises_id);
  if (!pid) return fail(res, 400, 'premises_id required');
  const rows = db.prepare(
    `SELECT id, username, full_name FROM users
     WHERE premises_id = ? AND active = 1 AND role = 'operator'
     ORDER BY full_name`
  ).all(pid);
  res.json(rows);
});

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

app.post('/api/login', (req, res) => {
  const { mode, username, secret, premises_id } = req.body || {};
  if (!secret) return fail(res, 400, 'PIN or password required');

  let user;
  if (mode === 'backoffice') {
    user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username || '').trim());
    if (!user) return fail(res, 401, 'Invalid credentials');
    if (user.role !== 'admin' && user.role !== 'manager') {
      return fail(res, 403, 'This account has no back-office access');
    }
  } else {
    if (!username) return fail(res, 400, 'Select an operator');
    user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username).trim());
    if (!user) return fail(res, 401, 'Unknown operator');
    if (user.role !== 'operator') return fail(res, 403, 'Use the back-office login for this account');
    if (premises_id && Number(user.premises_id) !== Number(premises_id)) {
      return fail(res, 403, 'Operator is not assigned to this premises');
    }
  }

  if (!verifySecret(secret, user.salt, user.secret_hash)) {
    audit({ id: user.id, username: user.username, premises_id: user.premises_id },
      'LOGIN_FAILED', `${mode || 'operator'} login rejected`);
    return fail(res, 401, 'Incorrect PIN or password');
  }

  const { token, expires } = createSession(user.id);
  setSessionCookie(res, token, expires);
  audit(user, mode === 'backoffice' ? 'BACKOFFICE_LOGIN' : 'OPERATOR_LOGIN', `${user.role} signed in`);

  res.json({
    user: {
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, premises_id: user.premises_id
    }
  });
});

app.post('/api/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[COOKIE];
  const user = currentUser(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  if (user) audit(user, 'LOGOUT', 'signed out');
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.json({ user: null });
  let premises = null;
  if (user.premises_id) {
    premises = db.prepare('SELECT id, code, name, brand, city FROM premises WHERE id = ?').get(user.premises_id);
  }
  const shift = db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(user.id);
  res.json({
    user: {
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, premises_id: user.premises_id
    },
    premises,
    shift: shift || null
  });
});

/* ------------------------------------------------------------------ */
/* Operator: menu, shifts, orders                                      */
/* ------------------------------------------------------------------ */

app.get('/api/menu', requireAuth, (req, res) => {
  const pid = req.user.premises_id;
  if (!pid) return fail(res, 400, 'No premises assigned');
  const rows = db.prepare(
    'SELECT id, category, name, price FROM menu_items WHERE premises_id = ? AND active = 1 ORDER BY sort, id'
  ).all(pid);
  res.json(rows);
});

app.get('/api/shift/current', requireAuth, (req, res) => {
  const shift = db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return res.json({ shift: null });
  const agg = db.prepare(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales,
            COALESCE(SUM(CASE WHEN payment_method='cash' THEN total END),0) AS cash
     FROM orders WHERE shift_id = ? AND status = 'paid'`
  ).get(shift.id);
  res.json({ shift, totals: agg });
});

app.post('/api/shift/open', requireAuth, (req, res) => {
  if (req.user.role !== 'operator') return fail(res, 403, 'Only operators open tills');
  const existing = db.prepare(
    `SELECT id FROM shifts WHERE operator_id = ? AND status = 'open'`
  ).get(req.user.id);
  if (existing) return fail(res, 409, 'A shift is already open');

  const float = money(Math.max(0, Number((req.body || {}).opening_float) || 0));
  const info = db.prepare(
    `INSERT INTO shifts (premises_id, operator_id, opened_at, biz_date, opening_float, status)
     VALUES (?,?,?,?,?,'open')`
  ).run(req.user.premises_id, req.user.id, nowISO(), bizDate(), float);

  audit(req.user, 'SHIFT_OPEN', `float ${float.toFixed(2)}`, float);
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(info.lastInsertRowid);
  res.json({ shift });
});

app.post('/api/shift/close', requireAuth, (req, res) => {
  const shift = db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return fail(res, 404, 'No open shift');

  const counted = money(Math.max(0, Number((req.body || {}).counted_cash) || 0));
  const notes = String((req.body || {}).notes || '').slice(0, 500);
  const cashSales = db.prepare(
    `SELECT COALESCE(SUM(total),0) AS s FROM orders
     WHERE shift_id = ? AND status = 'paid' AND payment_method = 'cash'`
  ).get(shift.id).s;
  const expected = money(shift.opening_float + cashSales);
  const variance = money(counted - expected);

  db.prepare(
    `UPDATE shifts SET closed_at = ?, counted_cash = ?, expected_cash = ?,
       variance = ?, status = 'closed', notes = ? WHERE id = ?`
  ).run(nowISO(), counted, expected, variance, notes || null, shift.id);

  audit(req.user, 'SHIFT_CLOSE',
    `counted ${counted.toFixed(2)} expected ${expected.toFixed(2)} variance ${variance.toFixed(2)}`,
    variance);

  res.json({
    shift: db.prepare('SELECT * FROM shifts WHERE id = ?').get(shift.id),
    expected, variance
  });
});

function nextRef(premisesCode) {
  const d = bizDate().replace(/-/g, '');
  const n = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE biz_date = ?').get(bizDate()).c + 1;
  return `${premisesCode}-${d}-${String(n).padStart(4, '0')}`;
}

app.post('/api/orders', requireAuth, (req, res) => {
  if (req.user.role !== 'operator') return fail(res, 403, 'Only operators ring sales');
  const body = req.body || {};
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return fail(res, 400, 'Cart is empty');

  const shift = db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return fail(res, 409, 'Open a shift before ringing sales');

  const premises = db.prepare('SELECT * FROM premises WHERE id = ?').get(req.user.premises_id);
  const getItem = db.prepare(
    'SELECT * FROM menu_items WHERE id = ? AND premises_id = ? AND active = 1'
  );

  const lines = [];
  let subtotal = 0;
  for (const it of items) {
    const menu = getItem.get(Number(it.id), req.user.premises_id);
    if (!menu) return fail(res, 400, `Item ${it.id} is not on this menu`);
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const lineTotal = money(menu.price * qty);
    subtotal = money(subtotal + lineTotal);
    lines.push({ menu, qty, lineTotal });
  }

  let discount = money(Math.max(0, Number(body.discount) || 0));
  if (discount > subtotal) discount = subtotal;
  const total = money(subtotal - discount);

  const method = ['cash', 'card', 'mobile', 'voucher'].includes(body.payment_method)
    ? body.payment_method : 'cash';
  let tendered = null;
  let change = null;
  if (method === 'cash') {
    tendered = money(Number(body.tendered) || total);
    if (tendered < total) return fail(res, 400, 'Tendered amount is less than the total');
    change = money(tendered - total);
  }

  const ref = nextRef(premises.code);
  const tx = db.transaction(() => {
    const info = db.prepare(
      `INSERT INTO orders (ref, premises_id, shift_id, operator_id, created_at, biz_date,
        biz_hour, subtotal, discount, total, payment_method, tendered, change_due, status, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'paid',?)`
    ).run(ref, req.user.premises_id, shift.id, req.user.id, nowISO(), bizDate(),
      bizHour(), subtotal, discount, total, method, tendered, change,
      String(body.note || '').slice(0, 300) || null);

    const insItem = db.prepare(
      `INSERT INTO order_items (order_id, menu_item_id, name, unit_price, qty, line_total)
       VALUES (?,?,?,?,?,?)`
    );
    for (const l of lines) {
      insItem.run(info.lastInsertRowid, l.menu.id, l.menu.name, l.menu.price, l.qty, l.lineTotal);
    }
    return info.lastInsertRowid;
  });

  const orderId = tx();
  audit(req.user, 'SALE', `${ref} ${method} ${lines.length} line(s)`, total);

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const orderItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  res.json({ order, items: orderItems });
});

app.get('/api/orders/mine', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM orders WHERE operator_id = ? AND biz_date = ? ORDER BY id DESC LIMIT 100`
  ).all(req.user.id, bizDate());
  res.json(rows);
});

/* ------------------------------------------------------------------ */
/* Back office                                                         */
/* ------------------------------------------------------------------ */

app.get('/api/backoffice/overview', requireBackOffice, (req, res) => {
  const date = String(req.query.date || bizDate());
  const scope = req.user.role === 'manager' || req.user.role === 'admin' ? null : req.user.premises_id;

  const totals = db.prepare(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales,
            COALESCE(AVG(total),0) AS avg_ticket,
            COALESCE(SUM(discount),0) AS discounts
     FROM orders WHERE biz_date = ? AND status = 'paid'`
  ).get(date);

  const byMethod = db.prepare(
    `SELECT payment_method, COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales
     FROM orders WHERE biz_date = ? AND status = 'paid'
     GROUP BY payment_method ORDER BY sales DESC`
  ).all(date);

  const byHour = db.prepare(
    `SELECT biz_hour AS hour, COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales
     FROM orders WHERE biz_date = ? AND status = 'paid' GROUP BY biz_hour ORDER BY biz_hour`
  ).all(date);

  const premises = db.prepare(
    `SELECT p.id, p.code, p.name, p.brand, p.city, p.active,
            COALESCE(o.orders,0) AS orders, COALESCE(o.sales,0) AS sales,
            COALESCE(s.open_shifts,0) AS open_shifts
     FROM premises p
     LEFT JOIN (
       SELECT premises_id, COUNT(*) AS orders, SUM(total) AS sales
       FROM orders WHERE biz_date = ? AND status = 'paid' GROUP BY premises_id
     ) o ON o.premises_id = p.id
     LEFT JOIN (
       SELECT premises_id, COUNT(*) AS open_shifts
       FROM shifts WHERE status = 'open' GROUP BY premises_id
     ) s ON s.premises_id = p.id
     ORDER BY sales DESC, p.name`
  ).all(date);

  const topItems = db.prepare(
    `SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.line_total) AS sales
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.biz_date = ? AND o.status = 'paid'
     GROUP BY oi.name ORDER BY qty DESC LIMIT 10`
  ).all(date);

  const recent = db.prepare(
    `SELECT o.id, o.ref, o.created_at, o.total, o.payment_method, o.status,
            p.name AS premises, u.full_name AS operator
     FROM orders o
     JOIN premises p ON p.id = o.premises_id
     JOIN users u ON u.id = o.operator_id
     WHERE o.biz_date = ? ORDER BY o.id DESC LIMIT 25`
  ).all(date);

  const shifts = db.prepare(
    `SELECT s.id, s.opened_at, s.closed_at, s.status, s.opening_float,
            s.counted_cash, s.expected_cash, s.variance,
            p.name AS premises, u.full_name AS operator
     FROM shifts s
     JOIN premises p ON p.id = s.premises_id
     JOIN users u ON u.id = s.operator_id
     WHERE s.biz_date = ? ORDER BY s.id DESC`
  ).all(date);

  res.json({
    date, timezone: TZ, scope,
    totals: {
      orders: totals.orders,
      sales: money(totals.sales),
      avg_ticket: money(totals.avg_ticket),
      discounts: money(totals.discounts)
    },
    byMethod, byHour, premises, topItems, recent, shifts
  });
});

app.get('/api/backoffice/series', requireBackOffice, (req, res) => {
  const days = Math.max(3, Math.min(60, parseInt(req.query.days, 10) || 14));
  const rows = db.prepare(
    `SELECT biz_date, COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales
     FROM orders WHERE status = 'paid'
     GROUP BY biz_date ORDER BY biz_date DESC LIMIT ?`
  ).all(days);
  res.json(rows.reverse());
});

app.get('/api/backoffice/orders', requireBackOffice, (req, res) => {
  const date = String(req.query.date || bizDate());
  const pid = req.query.premises_id ? Number(req.query.premises_id) : null;
  const params = [date];
  let sql = `SELECT o.id, o.ref, o.created_at, o.subtotal, o.discount, o.total,
                    o.payment_method, o.status, p.name AS premises, p.code AS premises_code,
                    u.full_name AS operator
             FROM orders o
             JOIN premises p ON p.id = o.premises_id
             JOIN users u ON u.id = o.operator_id
             WHERE o.biz_date = ?`;
  if (pid) { sql += ' AND o.premises_id = ?'; params.push(pid); }
  sql += ' ORDER BY o.id DESC LIMIT 300';
  res.json(db.prepare(sql).all(...params));
});

app.post('/api/backoffice/orders/:id/void', requireBackOffice, (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) return fail(res, 404, 'Order not found');
  if (order.status === 'void') return fail(res, 409, 'Order already void');
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run('void', id);
  audit(req.user, 'VOID', `${order.ref} voided`, order.total);
  res.json({ ok: true });
});

app.get('/api/backoffice/audit', requireBackOffice, (req, res) => {
  const rows = db.prepare(
    `SELECT a.*, p.name AS premises FROM audit_log a
     LEFT JOIN premises p ON p.id = a.premises_id
     ORDER BY a.id DESC LIMIT 200`
  ).all();
  res.json(rows);
});

app.get('/api/backoffice/staff', requireBackOffice, (req, res) => {
  const rows = db.prepare(
    `SELECT u.id, u.username, u.full_name, u.role, u.active, u.created_at,
            p.name AS premises, p.code AS premises_code
     FROM users u LEFT JOIN premises p ON p.id = u.premises_id
     ORDER BY u.role, u.full_name`
  ).all();
  res.json(rows);
});

app.post('/api/backoffice/premises/:id/toggle', requireBackOffice, (req, res) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'Admin only');
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM premises WHERE id = ?').get(id);
  if (!p) return fail(res, 404, 'Premises not found');
  db.prepare('UPDATE premises SET active = ? WHERE id = ?').run(p.active ? 0 : 1, id);
  audit(req.user, 'PREMISES_TOGGLE', `${p.name} -> ${p.active ? 'inactive' : 'active'}`);
  res.json({ ok: true, active: !p.active });
});

app.get('/api/backoffice/export.csv', requireBackOffice, (req, res) => {
  const date = String(req.query.date || bizDate());
  const rows = db.prepare(
    `SELECT o.ref, o.created_at, p.code AS premises_code, p.name AS premises,
            u.full_name AS operator, o.subtotal, o.discount, o.total,
            o.payment_method, o.status
     FROM orders o
     JOIN premises p ON p.id = o.premises_id
     JOIN users u ON u.id = o.operator_id
     WHERE o.biz_date = ? ORDER BY o.id`
  ).all(date);

  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['ref', 'created_at', 'premises_code', 'premises', 'operator',
    'subtotal', 'discount', 'total', 'payment_method', 'status'];
  const csv = [header.join(',')]
    .concat(rows.map((r) => header.map((h) => esc(r[h])).join(',')))
    .join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="til-sales-${date}.csv"`);
  res.send(csv);
});

/* ------------------------------------------------------------------ */
/* Static front end                                                    */
/* ------------------------------------------------------------------ */

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

// Concealed back-office entry point (no visible link anywhere in the till UI)
app.get(['/backoffice', '/backoffice/*'], (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use('/api', (req, res) => fail(res, 404, 'Unknown API route'));
app.get('*', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

/* ------------------------------------------------------------------ */

db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowISO());

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[til] listening on :${PORT}  db=${DB_PATH}  tz=${TZ}`);
});
