'use strict';

const path = require('path');
const express = require('express');
const { db } = require('./db');
const {
  VERTICALS, VERTICAL_KEYS, BRAND_VERTICAL, ORDER_TYPES, getVertical, verticalList
} = require('./verticals');
const {
  nowISO, bizDate, bizHour, makeSalt, hashSecret, verifySecret,
  uid, parseCookies, money, TZ, contrastText
} = require('./helpers');
const { createHub } = require('./events');
const auditChain = require('./chain');

/* v6: one live hub for the whole process. */
const liveHub = createHub();

const app = express();
const PORT = process.env.PORT || 3000;
const COOKIE = 'til_sid';
const SESSION_HOURS = 12;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));
app.use('/api/pay/paynow/result', express.urlencoded({ extended: false }));

/* Express 4 does not catch rejected promises from async handlers, so wrap
   every route handler/middleware registered on this app. */
function asyncRoute(fn) {
  if (typeof fn !== 'function') return fn;
  return function wrappedRoute(req, res, next) {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === 'function') result.catch(next);
    } catch (err) {
      next(err);
    }
  };
}
for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
  const original = app[method].bind(app);
  app[method] = (...args) => original(...args.map((arg) => (typeof arg === 'function' ? asyncRoute(arg) : arg)));
}

/* ------------------------------------------------------------------ */
/* Security headers                                                    */
/* ------------------------------------------------------------------ */

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob: https://bczzuybrghmzwloumkcq.supabase.co; " +
    "media-src 'self' blob: https://bczzuybrghmzwloumkcq.supabase.co; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'"
  );
  next();
});

/* ------------------------------------------------------------------ */
/* Login rate limiting (per IP + username)                             */
/* ------------------------------------------------------------------ */

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILS = 8;
const fails = new Map();

function failKey(req, username) {
  return `${req.ip || 'x'}|${String(username || '').toLowerCase()}`;
}
function isLocked(req, username) {
  const rec = fails.get(failKey(req, username));
  if (!rec) return false;
  if (Date.now() - rec.first > WINDOW_MS) { fails.delete(failKey(req, username)); return false; }
  return rec.count >= MAX_FAILS;
}
function noteFail(req, username) {
  const k = failKey(req, username);
  const rec = fails.get(k) || { count: 0, first: Date.now() };
  rec.count += 1;
  fails.set(k, rec);
}
function clearFails(req, username) { fails.delete(failKey(req, username)); }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of fails) if (now - v.first > WINDOW_MS) fails.delete(k);
}, 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Session helpers                                                     */
/* ------------------------------------------------------------------ */

async function createSession(userId) {
  const token = uid(32);
  const expires = new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString();
  await db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)')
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

async function currentUser(req) {
  const token = parseCookies(req.headers.cookie || '')[COOKIE];
  if (!token) return null;
  const row = await db.prepare(`
    SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role,
           u.premises_id, u.active, u.theme
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?`).get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  if (!row.active) return null;
  return row;
}

async function requireAuth(req, res, next) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    if (!roles.includes(user.role)) return res.status(403).json({ error: 'Access denied' });
    req.user = user;
    next();
  };
}

const requireBackOffice = requireRole('admin', 'manager');
const requireAdmin = requireRole('admin');

/* ------------------------- premises isolation ----------------------- */

/** null = unrestricted (admin), otherwise the user's own premises id. */
function scopeOf(user) {
  return user.role === 'admin' ? null : user.premises_id;
}

function ownsPremises(user, premisesId) {
  if (user.role === 'admin') return true;
  return Number(user.premises_id) === Number(premisesId);
}

/* v6: every audit row is chained to the one before it (sha256), so the log
   cannot be quietly rewritten. See server/chain.js and /api/compliance. */
async function audit(user, action, detail, amount, premisesId) {
  const row = {
    at: nowISO(),
    user_id: user ? user.id : null,
    username: user ? user.username : null,
    premises_id: premisesId !== undefined ? premisesId : (user ? user.premises_id : null),
    action,
    detail: detail || null,
    amount: amount === undefined ? null : amount
  };
  try {
    return await auditChain.append(db, row);
  } catch (e) {
    // Never let a logging failure break a sale.
    console.error('[til] audit chain append failed:', e.message);
    return null;
  }
}

function fail(res, code, msg) { return res.status(code).json({ error: msg }); }

const ROLES = ['admin', 'manager', 'operator', 'kitchen'];

/* ================================================================== */
/* Public                                                              */
/* ================================================================== */

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'Ntando Till — Till Operator System',
    version: 6,
    ui: 'v7-beta',
    release: '2027 readiness',
    schema: 6,
    modules: [
      'live-sse', 'forecasting', 'risk-engine', 'recipes', 'variance',
      'stock-counts', 'audit-chain', 'fiscal-numbering', 'devices',
      'price-rules', 'notifications'
    ],
    by: 'NK-Mods x Ntandomods',
    timezone: TZ,
    businessDate: bizDate(),
    live_clients: liveHub.stats().clients
  });
});

// Public: only what the login screen needs. No addresses, phones or sales.
app.get('/api/premises', async (req, res) => {
  const rows = await db.prepare(
    `SELECT p.id, p.code, p.name, p.brand, p.city, b.color AS brand_color
     FROM premises p LEFT JOIN brands b ON b.id = p.brand_id
     WHERE p.active = 1 ORDER BY p.name`
  ).all();
  res.json(rows);
});

// Public: names for the PIN picker, scoped to one premises + one role.
app.get('/api/staff', async (req, res) => {
  const pid = Number(req.query.premises_id);
  const role = String(req.query.role || 'operator');
  if (!pid) return fail(res, 400, 'premises_id required');
  if (!['operator', 'kitchen'].includes(role)) return fail(res, 400, 'invalid role');

  const premises = await db.prepare('SELECT id FROM premises WHERE id = ? AND active = 1').get(pid);
  if (!premises) return fail(res, 404, 'Premises not found');

  const rows = await db.prepare(
    `SELECT id, username, full_name FROM users
     WHERE premises_id = ? AND role = ? AND active = 1 ORDER BY full_name`
  ).all(pid, role);
  res.json(rows);
});

/* ================================================================== */
/* Auth                                                                */
/* ================================================================== */

app.post('/api/login', async (req, res) => {
  const { mode, username, secret, premises_id } = req.body || {};
  if (!secret) return fail(res, 400, 'PIN or password required');

  const attemptName = mode === 'backoffice' ? username : `${premises_id}:${username}`;
  if (isLocked(req, attemptName)) {
    return fail(res, 429, 'Too many failed attempts. Try again in a few minutes.');
  }

  let user;

  if (mode === 'backoffice') {
    user = await db.prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .get(String(username || '').trim());
    if (!user) { noteFail(req, attemptName); return fail(res, 401, 'Invalid credentials'); }
    if (user.role !== 'admin' && user.role !== 'manager') {
      return fail(res, 403, 'This account has no back-office access');
    }
  } else {
    const role = mode === 'kitchen' ? 'kitchen' : 'operator';
    if (!username) return fail(res, 400, 'Select a staff member');
    user = await db.prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .get(String(username).trim());
    if (!user) { noteFail(req, attemptName); return fail(res, 401, 'Unknown staff member'); }
    if (user.role !== role) {
      return fail(res, 403, `Use the correct sign-in for this account`);
    }
    // Hard isolation: the PIN only works at the premises the user belongs to.
    if (Number(user.premises_id) !== Number(premises_id)) {
      noteFail(req, attemptName);
      await audit(user, 'LOGIN_WRONG_PREMISES', `attempted ${premises_id}, belongs to ${user.premises_id}`);
      return fail(res, 403, 'This staff member does not work at this premises');
    }
  }

  if (!verifySecret(secret, user.salt, user.secret_hash)) {
    noteFail(req, attemptName);
    await audit(user, 'LOGIN_FAILED', `${mode || 'operator'} sign-in rejected`);
    return fail(res, 401, 'Incorrect PIN or password');
  }

  clearFails(req, attemptName);
  const { token, expires } = await createSession(user.id);
  setSessionCookie(res, token, expires);
  await audit(user, mode === 'backoffice' ? 'BACKOFFICE_LOGIN' : 'OPERATOR_LOGIN', `${user.role} signed in`);

  res.json({
    user: {
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, premises_id: user.premises_id, theme: user.theme
    }
  });
});

app.post('/api/logout', async (req, res) => {
  const token = parseCookies(req.headers.cookie || '')[COOKIE];
  const user = await currentUser(req);
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  if (user) await audit(user, 'LOGOUT', 'signed out');
  clearSessionCookie(res);
  res.json({ ok: true });
});

/** The brand an administrator wrote for a premises: name, colour, receipt style. */
async function brandTheme(premisesId) {
  const r = await db.prepare(
    `SELECT p.brand AS premises_brand, b.id, b.name, b.color, b.tagline, b.receipt_style,
            b.receipt_footer, b.logo, b.invoice_style
     FROM premises p LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ?`
  ).get(premisesId);
  if (!r) return null;
  const color = r.color || '#ff7a18';
  return {
    id: r.id || null,
    name: r.name || r.premises_brand,
    color,
    text_color: contrastText(color),
    tagline: r.tagline || null,
    receipt_style: r.receipt_style || 'bold',
    invoice_style: r.invoice_style || 'modern',
    receipt_footer: r.receipt_footer || null,
    logo: r.logo || null
  };
}

app.get('/api/me', async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.json({ user: null });

  let premises = null;
  if (user.premises_id) {
    premises = await db.prepare(
      `SELECT id, code, name, brand, city, address, phone, business_type, currency,
              currency_symbol, tax_rate, tax_inclusive, service_charge_rate, table_count,
              order_types, loyalty_rate, receipt_footer
       FROM premises WHERE id = ?`
    ).get(user.premises_id);
    if (premises) premises.brand_theme = await brandTheme(user.premises_id);
  }
  const shift = await db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(user.id);

  res.json({
    user: {
      id: user.id, username: user.username, full_name: user.full_name,
      role: user.role, premises_id: user.premises_id, theme: user.theme
    },
    premises,
    shift: shift || null
  });
});

app.patch('/api/me/theme', requireAuth, async (req, res) => {
  const theme = String((req.body || {}).theme || '');
  const allowed = ['midnight', 'daylight', 'slate', 'ember', 'mint'];
  if (!allowed.includes(theme)) return fail(res, 400, 'Unknown theme');
  await db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, req.user.id);
  res.json({ ok: true, theme });
});

app.post('/api/me/secret', requireAuth, async (req, res) => {
  const { current_secret, new_secret } = req.body || {};
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifySecret(current_secret, user.salt, user.secret_hash)) {
    return fail(res, 401, 'Current PIN or password is incorrect');
  }
  const next = String(new_secret || '');
  if (next.length < 4) return fail(res, 400, 'New secret must be at least 4 characters');
  const salt = makeSalt();
  await db.prepare('UPDATE users SET secret_hash = ?, salt = ? WHERE id = ?')
    .run(hashSecret(next, salt), salt, user.id);
  await audit(user, 'SECRET_CHANGED', 'own secret changed');
  res.json({ ok: true });
});

/* ================================================================== */
/* Operator till                                                       */
/* ================================================================== */

/* "Sold out" lasts until the end of the business day, then the item is back automatically. */
async function menuRows(premisesId) {
  const today = bizDate();
  return (await db.prepare(
    'SELECT id, category, name, price, sold_out_date FROM menu_items WHERE premises_id = ? AND active = 1 ORDER BY sort, id'
  ).all(premisesId)).map((r) => ({ id: r.id, category: r.category, name: r.name, price: r.price, sold_out: r.sold_out_date === today }));
}
app.get('/api/menu', requireRole('operator'), async (req, res) => res.json(await menuRows(req.user.premises_id)));
app.get('/api/menu/all', requireRole('operator', 'kitchen', 'manager'), async (req, res) => {
  if (!req.user.premises_id) return res.json([]);
  res.json(await menuRows(req.user.premises_id));
});
app.post('/api/menu/:id/sold-out', requireRole('operator', 'kitchen', 'manager'), async (req, res) => {
  const item = await db.prepare('SELECT * FROM menu_items WHERE id = ? AND premises_id = ?').get(Number(req.params.id), req.user.premises_id);
  if (!item) return fail(res, 404, 'Item not found');
  const on = !!(req.body || {}).sold_out;
  await db.prepare('UPDATE menu_items SET sold_out_date = ? WHERE id = ?').run(on ? bizDate() : null, item.id);
  await audit(req.user, on ? 'SOLD_OUT' : 'BACK_IN_STOCK', item.name, undefined, item.premises_id);
  res.json({ ok: true, sold_out: on });
});

app.get('/api/shift/current', requireRole('operator'), async (req, res) => {
  const shift = await db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return res.json({ shift: null });
  const t = await app.locals.shiftTotals(shift);
  const mix = await app.locals.methodTotals(shift.id);
  res.json({ shift, totals: { orders: t.orders, sales: t.net, cash: t.cashSales, mobile: mix.mobile, card: mix.card, expected: t.expected, wallets: mix.wallets, foreign: mix.foreign, cardZig: mix.cardZig } });
});

app.post('/api/shift/open', requireRole('operator'), async (req, res) => {
  const b = req.body || {};
  const rawUuid = String(b.client_uuid || '');
  const clientUuid = /^[A-Za-z0-9_-]{8,64}$/.test(rawUuid) ? rawUuid : null;
  if (clientUuid) {
    const byUuid = await db.prepare(
      'SELECT * FROM shifts WHERE premises_id = ? AND client_uuid = ?'
    ).get(req.user.premises_id, clientUuid);
    if (byUuid) return res.json({ shift: byUuid, duplicate: true });
  }
  const existing = await db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (existing) {
    if (clientUuid && existing.client_uuid === clientUuid) return res.json({ shift: existing, duplicate: true });
    return fail(res, 409, 'A shift is already open');
  }

  const float = money(Math.max(0, Number(b.opening_float) || 0));
  const info = await db.prepare(
    `INSERT INTO shifts (premises_id, operator_id, opened_at, biz_date, opening_float, status, client_uuid)
     VALUES (?,?,?,?,?,'open',?)`
  ).run(req.user.premises_id, req.user.id, nowISO(), bizDate(), float, clientUuid);

  await audit(req.user, 'SHIFT_OPEN', `float ${float.toFixed(2)} | started ${new Date().toISOString()}`, float);
  res.json({ shift: await db.prepare('SELECT * FROM shifts WHERE id = ?').get(info.lastInsertRowid) });
});

app.get('/api/fx', requireAuth, async (req, res) => {
  const rates = {};
  (await db.prepare('SELECT currency, rate, updated_at FROM fx_rates WHERE rate > 0').all()).forEach((r) => { rates[r.currency] = { rate: r.rate, updated_at: r.updated_at }; });
  res.json({ base: 'USD', rates });
});
app.post('/api/fx', requireRole('operator', 'manager', 'admin'), async (req, res) => {
  const b = req.body || {};
  const c = String(b.currency || '').toUpperCase();
  const rate = Number(b.rate);
  if (!['ZIG', 'ZAR'].includes(c) || !(rate > 0)) return fail(res, 400, 'Currency must be ZIG or ZAR and rate above 0');
  let approver = req.user;
  if (req.user.role === 'operator') {
    const a = await findApprover(req, req.user.premises_id, b.manager_pin);
    if (a.locked) return fail(res, 429, 'Too many wrong PINs. Try again later.');
    if (!a.user) return fail(res, 403, 'Manager PIN required to change exchange rates');
    approver = a.user;
  }
  await db.prepare('INSERT INTO fx_rates (currency, rate, updated_at, updated_by) VALUES (?,?,?,?) ON CONFLICT(currency) DO UPDATE SET rate=excluded.rate, updated_at=excluded.updated_at, updated_by=excluded.updated_by')
    .run(c, rate, nowISO(), approver.username || approver.full_name);
  await audit(req.user, 'FX_RATE_SET', `1 USD = ${rate} ${c} (approved by ${approver.full_name})`, 0);
  res.json({ ok: true, currency: c, rate });
});
const COUNT_KEYS = ['CARD_ZIG', 'USD_CASH', 'ZIG_CASH', 'ZAR_CASH', 'CARD_VISA', 'INNBUCKS', 'ECOCASH', 'ONEMONEY'];
app.post('/api/shift/close', requireRole('operator'), async (req, res) => {
  const shift = await db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return fail(res, 404, 'No open shift');

  const counted = money(Math.max(0, Number((req.body || {}).counted_cash) || 0));
  const notes = String((req.body || {}).notes || '').slice(0, 500);
  const t = await app.locals.shiftTotals(shift);
  const mobileExpected = (await app.locals.methodTotals(shift.id)).mobile;
  const mc = (req.body || {}).counted_mobile;
  let mobileCounted = mc === undefined || mc === null || mc === '' ? null : money(Math.max(0, Number(mc) || 0));
  const wSum = ['INNBUCKS', 'ECOCASH', 'ONEMONEY'].reduce((a, k) => a + (Number(((req.body || {}).counts || {})[k]) || 0), 0);
  if (mobileCounted === null && wSum > 0) mobileCounted = money(wSum);
  const mobileVar = mobileCounted === null ? null : money(mobileCounted - mobileExpected);
  const expected = t.expected;
  const variance = money(counted - expected);
  const rawCounts = (req.body || {}).counts || {};
  const counts = {};
  COUNT_KEYS.forEach((k) => {
    const n = Number(rawCounts[k]);
    if (rawCounts[k] !== undefined && rawCounts[k] !== '' && isFinite(n) && n >= 0) counts[k] = money(n);
  });
  counts.USD_CASH = counted;
  const mix = await app.locals.methodTotals(shift.id);
  const walletKeys = ['INNBUCKS', 'ECOCASH', 'ONEMONEY'];
  const walletCounted = money(walletKeys.reduce((a, k) => a + (counts[k] || 0), 0));
  const anyWallet = walletKeys.some((k) => counts[k] !== undefined);
  const wfx = [['ZIG_CASH', 'ZIG', mix.foreign.ZIG], ['ZAR_CASH', 'ZAR', mix.foreign.ZAR]];
  for (const [k, c, e] of wfx) {
    counts['_' + c + '_expected'] = money(e || 0);
    counts['_' + c + '_variance'] = counts[k] !== undefined ? money(counts[k] - (e || 0)) : null;
    if (counts['_' + c + '_variance']) await audit(req.user, c + '_VARIANCE', `${c} cash expected ${(e || 0).toFixed(2)} counted ${counts[k].toFixed(2)}`, counts['_' + c + '_variance']);
  }
  for (const k of walletKeys) {
    const e = mix.wallets[k] || 0;
    counts['_' + k + '_expected'] = money(e);
    counts['_' + k + '_variance'] = counts[k] !== undefined ? money(counts[k] - e) : null;
    if (counts['_' + k + '_variance']) await audit(req.user, k + '_VARIANCE', `${k} expected ${e.toFixed(2)} counted ${counts[k].toFixed(2)}`, counts['_' + k + '_variance']);
  }
  counts._CARD_ZIG_expected = money(mix.cardZig || 0);
  counts._CARD_ZIG_variance = counts.CARD_ZIG !== undefined ? money(counts.CARD_ZIG - (mix.cardZig || 0)) : null;
  if (counts._CARD_ZIG_variance) await audit(req.user, 'CARD_ZIG_VARIANCE', `card ZIG expected ${(mix.cardZig || 0).toFixed(2)} counted ${counts.CARD_ZIG.toFixed(2)}`, counts._CARD_ZIG_variance);
  counts._card_expected = money(mix.card || 0);
  counts._card_variance = counts.CARD_VISA !== undefined ? money(counts.CARD_VISA - (mix.card || 0)) : null;
  counts._wallet_expected = money(mix.mobile || 0);
  counts._wallet_variance = anyWallet ? money(walletCounted - (mix.mobile || 0)) : null;
  if (counts._card_variance !== null && Math.abs(counts._card_variance) > 0.009) await audit(req.user, 'CARD_VARIANCE', `card expected ${counts._card_expected.toFixed(2)} counted ${counts.CARD_VISA.toFixed(2)}`, counts._card_variance);
  if (counts._wallet_variance !== null && Math.abs(counts._wallet_variance) > 0.009) await audit(req.user, 'WALLET_VARIANCE', `wallets expected ${counts._wallet_expected.toFixed(2)} counted ${walletCounted.toFixed(2)}`, counts._wallet_variance);
  await db.prepare('UPDATE shifts SET counts_json = ? WHERE id = ?').run(JSON.stringify(counts), shift.id);
  await audit(req.user, 'SHIFT_COUNTS', Object.entries(counts).filter(([k, v]) => k[0] !== '_' && v !== null).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', '), 0);

  const closedAt = nowISO();
  await db.prepare(
    `UPDATE shifts SET closed_at = ?, counted_cash = ?, expected_cash = ?,
       variance = ?, status = 'closed', notes = ?, mobile_expected = ?, mobile_counted = ?, mobile_variance = ? WHERE id = ?`
  ).run(closedAt, counted, expected, variance, notes || null, mobileExpected, mobileCounted, mobileVar, shift.id);

  if (mobileVar !== null && Math.abs(mobileVar) > 0.009) {
    await audit(req.user, 'MOBILE_VARIANCE', `mobile expected ${mobileExpected.toFixed(2)} counted ${mobileCounted.toFixed(2)}`, mobileVar);
  }
  await audit(req.user, 'SHIFT_CLOSE',
    `counted ${counted.toFixed(2)} expected ${expected.toFixed(2)} variance ${variance.toFixed(2)} | started ${shift.opened_at} ended ${closedAt} (${Math.max(0, Math.round((new Date(closedAt) - new Date(shift.opened_at)) / 60000))} min)`,
    variance);

  const closedShift = await db.prepare('SELECT * FROM shifts WHERE id = ?').get(shift.id);
  // Optional: forward a shift-closed alert to Ladybug Micro (disabled unless MICRO_ALERT_URL is set).
  try {
    require('./micro-alerts').sendShiftClosed(closedShift, { expected, variance }).catch(() => {});
  } catch (_) { /* optional integration */ }

  res.json({
    shift: closedShift,
    expected, variance, mobile_expected: mobileExpected, mobile_variance: mobileVar
  });
});

/* Manager PIN approval (discounts above the limit). Managers of this premises or any admin. */
const DISCOUNT_LIMIT_PCT = Number(process.env.DISCOUNT_LIMIT_PCT) || 10;
async function findApprover(req, premisesId, pin) {
  const key = `pin:${req.user.id}`;
  if (isLocked(req, key)) return { locked: true };
  const cands = await db.prepare(
    `SELECT * FROM users WHERE active = 1 AND (role = 'admin' OR (role = 'manager' AND premises_id = ?))`
  ).all(premisesId);
  const hit = cands.find((u) => verifySecret(String(pin || ''), u.salt, u.secret_hash));
  if (!hit) noteFail(req, key); else clearFails(req, key);
  return { user: hit || null };
}

app.locals.findApprover = findApprover;
app.locals.DISCOUNT_LIMIT_PCT = DISCOUNT_LIMIT_PCT;

async function nextRef(premisesCode) {
  const d = bizDate().replace(/-/g, '');
  const n = (await db.prepare('SELECT COUNT(*) AS c FROM orders WHERE biz_date = ?').get(bizDate())).c + 1;
  return `${premisesCode}-${d}-${String(n).padStart(4, '0')}`;
}

app.post('/api/orders', requireRole('operator'), async (req, res) => {
  const body = req.body || {};
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return fail(res, 400, 'Cart is empty');

  const shift = await db.prepare(
    `SELECT * FROM shifts WHERE operator_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
  ).get(req.user.id);
  if (!shift) return fail(res, 409, 'Open a shift before ringing sales');

  const premises = await db.prepare('SELECT * FROM premises WHERE id = ?').get(req.user.premises_id);
  if (!premises || !premises.active) return fail(res, 403, 'This premises is disabled');

  // Menu lookups are hard-scoped to the operator's own premises.
  const getItem = db.prepare(
    'SELECT * FROM menu_items WHERE id = ? AND premises_id = ? AND active = 1'
  );

  const lines = [];
  let subtotal = 0;
  for (const it of items) {
    const menu = await getItem.get(Number(it.id), req.user.premises_id);
    if (!menu) return fail(res, 400, `Item ${it.id} is not on this premises' menu`);
    if (menu.sold_out_date === bizDate()) return fail(res, 409, `${menu.name} is sold out`);
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const lineTotal = money(menu.price * qty);
    subtotal = money(subtotal + lineTotal);
    lines.push({ menu, qty, lineTotal });
  }

  let discount = money(Math.max(0, Number(body.discount) || 0));
  if (discount > subtotal) discount = subtotal;
  const total = money(subtotal - discount);

  let approvedBy = null;
  if (discount > 0 && discount > subtotal * DISCOUNT_LIMIT_PCT / 100 + 0.001) {
    const pin = String(body.manager_pin || '');
    if (!pin) return res.status(403).json({ error: `Discounts over ${DISCOUNT_LIMIT_PCT}% need a manager PIN`, needs_pin: true });
    const a = await findApprover(req, req.user.premises_id, pin);
    if (a.locked) return fail(res, 429, 'Too many wrong PINs. Try again in a few minutes.');
    if (!a.user) return res.status(403).json({ error: 'Wrong manager PIN', needs_pin: true });
    approvedBy = a.user;
  }

  const method = ['cash', 'card', 'mobile', 'voucher'].includes(body.payment_method)
    ? body.payment_method : 'cash';
  let tendered = null;
  let change = null;
  if (method === 'cash') {
    tendered = money(Number(body.tendered) || total);
    if (tendered < total) return fail(res, 400, 'Tendered amount is less than the total');
    change = money(tendered - total);
  }

  const ref = await nextRef(premises.code);
  const invoiceToken = uid(16);

  const tx = db.transaction(async () => {
    const info = await db.prepare(
      `INSERT INTO orders (ref, invoice_token, premises_id, shift_id, operator_id, created_at,
        biz_date, biz_hour, subtotal, discount, total, payment_method, tendered, change_due,
        status, kitchen_status, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'paid','new',?)`
    ).run(ref, invoiceToken, req.user.premises_id, shift.id, req.user.id, nowISO(), bizDate(),
      bizHour(), subtotal, discount, total, method, tendered, change,
      String(body.note || '').slice(0, 300) || null);

    const insItem = db.prepare(
      `INSERT INTO order_items (order_id, menu_item_id, name, unit_price, qty, line_total)
       VALUES (?,?,?,?,?,?)`
    );
    for (const l of lines) {
      await insItem.run(info.lastInsertRowid, l.menu.id, l.menu.name, l.menu.price, l.qty, l.lineTotal);
    }
    return info.lastInsertRowid;
  });

  const orderId = await tx();
  await audit(req.user, 'SALE', `${ref} ${method} ${lines.length} line(s)`, total);
  if (approvedBy) await audit(req.user, 'DISCOUNT_APPROVED', `${ref} discount ${discount.toFixed(2)} of ${subtotal.toFixed(2)} approved by ${approvedBy.username}`, discount);

  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const orderItems = await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  res.json({ order, items: orderItems, invoice_url: `/invoice/${invoiceToken}` });
});

app.post('/api/orders/:id/void', requireRole('operator'), async (req, res) => {
  const id = Number(req.params.id);
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order || order.premises_id !== req.user.premises_id) return fail(res, 404, 'Order not found');
  if (order.biz_date !== bizDate()) return fail(res, 409, 'Only today\'s sales can be voided at the till');
  if (order.status === 'void') return fail(res, 409, 'Order already void');
  const reason = String((req.body || {}).reason || '').trim().slice(0, 200);
  if (reason.length < 3) return fail(res, 400, 'Give a reason for the void');
  const pin = String((req.body || {}).manager_pin || '');
  if (!pin) return res.status(403).json({ error: 'Manager PIN needed to void a sale', needs_pin: true });
  const a = await findApprover(req, req.user.premises_id, pin);
  if (a.locked) return fail(res, 429, 'Too many wrong PINs. Try again in a few minutes.');
  if (!a.user) return res.status(403).json({ error: 'Wrong manager PIN', needs_pin: true });
  await db.prepare('UPDATE orders SET status = ? WHERE id = ?').run('void', id);
  await audit(req.user, 'VOID', `${order.ref} voided at till by ${req.user.username}, approved by ${a.user.username}: ${reason}`, order.total, order.premises_id);
  res.json({ ok: true, ref: order.ref });
});

app.get('/api/orders/mine', requireRole('operator'), async (req, res) => {
  const rows = await db.prepare(
    `SELECT * FROM orders WHERE operator_id = ? AND biz_date = ? ORDER BY id DESC LIMIT 100`
  ).all(req.user.id, bizDate());
  res.json(rows);
});

/* ================================================================== */
/* Kitchen display                                                     */
/* ================================================================== */

const KITCHEN_FLOW = ['new', 'preparing', 'ready', 'served'];

app.get('/api/kitchen/orders', requireRole('kitchen', 'manager', 'admin'), async (req, res) => {
  const pid = scopeOf(req.user) || Number(req.query.premises_id);
  if (!pid) return fail(res, 400, 'premises_id required');

  const rows = await db.prepare(
    `SELECT o.id, o.ref, o.created_at, o.total, o.kitchen_status, o.note,
            o.table_no, o.tab_id, o.order_type,
            p.name AS premises, u.full_name AS operator
     FROM orders o
     JOIN premises p ON p.id = o.premises_id
     JOIN users u ON u.id = o.operator_id
     WHERE o.premises_id = ? AND o.biz_date = ? AND o.status IN ('paid','tab')
       AND o.kitchen_status != 'served'
     ORDER BY o.id ASC LIMIT 100`
  ).all(pid, bizDate());

  const itemStmt = db.prepare('SELECT name, qty FROM order_items WHERE order_id = ?');
  res.json(await Promise.all(rows.map(async (r) => ({ ...r, items: await itemStmt.all(r.id) }))));
});

app.patch('/api/kitchen/orders/:id', requireRole('kitchen', 'manager', 'admin'), async (req, res) => {
  const id = Number(req.params.id);
  const status = String((req.body || {}).status || '');
  if (!KITCHEN_FLOW.includes(status)) return fail(res, 400, 'Invalid kitchen status');

  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) return fail(res, 404, 'Order not found');
  if (!ownsPremises(req.user, order.premises_id)) {
    return fail(res, 403, 'This order belongs to another premises');
  }

  if (order.kitchen_status === status) {
    return res.json({ ok: true, status, duplicate: true });
  }
  await db.prepare('UPDATE orders SET kitchen_status = ? WHERE id = ?').run(status, id);
  await audit(req.user, 'KITCHEN_STATUS', `${order.ref} -> ${status}`, undefined, order.premises_id);
  liveHub.emit('kitchen', {
    order_id: id, ref: order.ref, status, total: order.total,
    by: req.user.full_name || req.user.username
  }, { premises_id: order.premises_id, actor: req.user.username, ref: order.ref });
  res.json({ ok: true, status });
});

/* ================================================================== */
/* Back office (manager scoped to own premises, admin global)          */
/* ================================================================== */

function premisesFilter(user, params) {
  const scope = scopeOf(user);
  if (scope === null) return '';
  params.push(scope);
  return ' AND o.premises_id = ?';
}

// Staff performance board: sales, average ticket, voids, refunds and discounts per cashier.
app.get('/api/backoffice/staff-board', requireBackOffice, async (req, res) => {
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
  const to = String(req.query.to || bizDate());
  const d = new Date(to + 'T12:00:00'); d.setDate(d.getDate() - (days - 1));
  const from = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const p = [from, to];
  const f = premisesFilter(req.user, p);
  const rows = await db.prepare(
    `SELECT u.id, u.full_name, u.role, pr.name AS premises,
            COALESCE(SUM(CASE WHEN o.status = 'paid' THEN 1 ELSE 0 END),0) AS orders,
            COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.total ELSE 0 END),0) AS sales,
            COALESCE(SUM(CASE WHEN o.status = 'void' THEN 1 ELSE 0 END),0) AS voids,
            COALESCE(SUM(CASE WHEN o.status = 'void' THEN o.total ELSE 0 END),0) AS void_value,
            COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.refunded ELSE 0 END),0) AS refunds,
            COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.discount ELSE 0 END),0) AS discounts,
            COUNT(DISTINCT o.biz_date) AS days_worked
     FROM orders o JOIN users u ON u.id = o.operator_id LEFT JOIN premises pr ON pr.id = o.premises_id
     WHERE o.biz_date BETWEEN ? AND ?${f}
     GROUP BY u.id, u.full_name, u.role, pr.name ORDER BY sales DESC`
  ).all(...p);
  const staff = rows.map((r) => {
    const orders = Number(r.orders), sales = Number(r.sales), voids = Number(r.voids);
    const voidRate = orders + voids ? voids / (orders + voids) * 100 : 0;
    const discRate = sales + Number(r.discounts) ? Number(r.discounts) / (sales + Number(r.discounts)) * 100 : 0;
    const flags = [];
    if (voids >= 3 && voidRate > 5) flags.push('High void rate');
    if (discRate > 10) flags.push('Heavy discounting');
    if (sales > 0 && Number(r.refunds) / sales > 0.05) flags.push('High refunds');
    return {
      id: r.id, name: r.full_name, role: r.role, premises: r.premises, orders, sales,
      avg_ticket: orders ? sales / orders : 0, voids, void_value: Number(r.void_value), void_rate: voidRate,
      refunds: Number(r.refunds), discounts: Number(r.discounts), discount_rate: discRate,
      days_worked: Number(r.days_worked), sales_per_day: Number(r.days_worked) ? sales / Number(r.days_worked) : 0, flags
    };
  });
  res.json({ from, to, days, staff });
});

app.get('/api/backoffice/overview', requireBackOffice, async (req, res) => {
  const date = String(req.query.date || bizDate());
  const scope = scopeOf(req.user);

  const p1 = [date];
  const f1 = premisesFilter(req.user, p1);
  const totals = await db.prepare(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS sales,
            COALESCE(AVG(o.total),0) AS avg_ticket,
            COALESCE(SUM(o.discount),0) AS discounts
     FROM orders o WHERE o.biz_date = ? AND o.status = 'paid'${f1}`
  ).get(...p1);

  const pt = [date];
  const ft = premisesFilter(req.user, pt);
  let tenders = [];
  try {
    tenders = await db.prepare(
      `SELECT op.method, COALESCE(op.currency,'USD') AS currency, COUNT(*) AS n,
              COALESCE(SUM(op.orig_amount), SUM(op.amount)) AS orig, SUM(op.amount) AS usd
       FROM order_payments op JOIN orders o ON o.id = op.order_id
       WHERE o.biz_date = ? AND o.status = 'paid'${ft} GROUP BY op.method, COALESCE(op.currency,'USD') ORDER BY usd DESC`
    ).all(...pt);
  } catch (e) { tenders = []; }

  const p2 = [date];
  const f2 = premisesFilter(req.user, p2);
  const byMethod = await db.prepare(
    `SELECT o.payment_method, COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS sales
     FROM orders o WHERE o.biz_date = ? AND o.status = 'paid'${f2}
     GROUP BY o.payment_method ORDER BY sales DESC`
  ).all(...p2);

  const p3 = [date];
  const f3 = premisesFilter(req.user, p3);
  const byHour = await db.prepare(
    `SELECT o.biz_hour AS hour, COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS sales
     FROM orders o WHERE o.biz_date = ? AND o.status = 'paid'${f3}
     GROUP BY o.biz_hour ORDER BY o.biz_hour`
  ).all(...p3);

  // Premises list — a manager only ever sees their own store.
  const premises = scope === null
    ? await db.prepare(
        `SELECT p.id, p.code, p.name, p.brand, p.city, p.active,
                COALESCE(o.orders,0) AS orders, COALESCE(o.sales,0) AS sales,
                COALESCE(s.open_shifts,0) AS open_shifts
         FROM premises p
         LEFT JOIN (SELECT premises_id, COUNT(*) AS orders, SUM(total) AS sales
                    FROM orders WHERE biz_date = ? AND status = 'paid' GROUP BY premises_id) o
                ON o.premises_id = p.id
         LEFT JOIN (SELECT premises_id, COUNT(*) AS open_shifts
                    FROM shifts WHERE status = 'open' GROUP BY premises_id) s
                ON s.premises_id = p.id
         ORDER BY sales DESC, p.name`).all(date)
    : await db.prepare(
        `SELECT p.id, p.code, p.name, p.brand, p.city, p.active,
                COALESCE(o.orders,0) AS orders, COALESCE(o.sales,0) AS sales,
                COALESCE(s.open_shifts,0) AS open_shifts
         FROM premises p
         LEFT JOIN (SELECT premises_id, COUNT(*) AS orders, SUM(total) AS sales
                    FROM orders WHERE biz_date = ? AND status = 'paid' GROUP BY premises_id) o
                ON o.premises_id = p.id
         LEFT JOIN (SELECT premises_id, COUNT(*) AS open_shifts
                    FROM shifts WHERE status = 'open' GROUP BY premises_id) s
                ON s.premises_id = p.id
         WHERE p.id = ?
         ORDER BY p.name`).all(date, scope);

  const p4 = [date];
  const f4 = premisesFilter(req.user, p4);
  const topItems = await db.prepare(
    `SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.line_total) AS sales
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.biz_date = ? AND o.status = 'paid'${f4}
     GROUP BY oi.name ORDER BY qty DESC LIMIT 10`
  ).all(...p4);

  const p5 = [date];
  const f5 = premisesFilter(req.user, p5);
  const recent = await db.prepare(
    `SELECT o.id, o.ref, o.invoice_token, o.created_at, o.total, o.payment_method,
            o.status, o.kitchen_status, p.name AS premises, u.full_name AS operator
     FROM orders o
     JOIN premises p ON p.id = o.premises_id
     JOIN users u ON u.id = o.operator_id
     WHERE o.biz_date = ?${f5} ORDER BY o.id DESC LIMIT 25`
  ).all(...p5);

  const p6 = [date];
  const f6 = scope === null ? '' : ' AND s.premises_id = ?';
  if (scope !== null) p6.push(scope);
  const shifts = await db.prepare(
    `SELECT s.id, s.opened_at, s.closed_at, s.status, s.opening_float,
            s.counted_cash, s.expected_cash, s.variance,
            p.name AS premises, u.full_name AS operator
     FROM shifts s
     JOIN premises p ON p.id = s.premises_id
     JOIN users u ON u.id = s.operator_id
     WHERE s.biz_date = ?${f6} ORDER BY s.id DESC`
  ).all(...p6);

  res.json({ tenders,
    date, timezone: TZ, scoped: scope !== null,
    totals: {
      orders: totals.orders,
      sales: money(totals.sales),
      avg_ticket: money(totals.avg_ticket),
      discounts: money(totals.discounts)
    },
    byMethod, byHour, premises, topItems, recent, shifts
  });
});

app.get('/api/backoffice/series', requireBackOffice, async (req, res) => {
  const days = Math.max(3, Math.min(60, parseInt(req.query.days, 10) || 14));
  const scope = scopeOf(req.user);
  const params = [];
  let where = "WHERE o.status = 'paid'";
  if (scope !== null) { where += ' AND o.premises_id = ?'; params.push(scope); }
  params.push(days);
  const rows = await db.prepare(
    `SELECT o.biz_date, COUNT(*) AS orders, COALESCE(SUM(o.total),0) AS sales
     FROM orders o ${where} GROUP BY o.biz_date ORDER BY o.biz_date DESC LIMIT ?`
  ).all(...params);
  res.json(rows.reverse());
});

app.get('/api/backoffice/orders', requireBackOffice, async (req, res) => {
  const date = String(req.query.date || bizDate());
  const params = [date];
  let sql = `SELECT o.id, o.ref, o.invoice_token, o.created_at, o.subtotal, o.discount, o.total,
                    o.payment_method, o.status, o.kitchen_status,
                    p.name AS premises, p.code AS premises_code, u.full_name AS operator
             FROM orders o
             JOIN premises p ON p.id = o.premises_id
             JOIN users u ON u.id = o.operator_id
             WHERE o.biz_date = ?`;

  const scope = scopeOf(req.user);
  if (scope !== null) { sql += ' AND o.premises_id = ?'; params.push(scope); }
  else if (req.query.premises_id) { sql += ' AND o.premises_id = ?'; params.push(Number(req.query.premises_id)); }

  sql += ' ORDER BY o.id DESC LIMIT 300';
  res.json(await db.prepare(sql).all(...params));
});

app.post('/api/backoffice/orders/:id/void', requireBackOffice, async (req, res) => {
  const id = Number(req.params.id);
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) return fail(res, 404, 'Order not found');
  if (!ownsPremises(req.user, order.premises_id)) {
    return fail(res, 403, 'This order belongs to another premises');
  }
  if (order.status === 'void') return fail(res, 409, 'Order already void');
  await db.prepare('UPDATE orders SET status = ? WHERE id = ?').run('void', id);
  await audit(req.user, 'VOID', `${order.ref} voided`, order.total, order.premises_id);
  res.json({ ok: true });
});

app.get('/api/backoffice/audit', requireBackOffice, async (req, res) => {
  const scope = scopeOf(req.user);
  const params = [];
  let where = '';
  if (scope !== null) { where = 'WHERE a.premises_id = ?'; params.push(scope); }
  const rows = await db.prepare(
    `SELECT a.*, p.name AS premises FROM audit_log a
     LEFT JOIN premises p ON p.id = a.premises_id
     ${where} ORDER BY a.id DESC LIMIT 200`
  ).all(...params);
  res.json(rows);
});

app.get('/api/backoffice/staff', requireBackOffice, async (req, res) => {
  const scope = scopeOf(req.user);
  const params = [];
  let where = '';
  if (scope !== null) { where = 'WHERE u.premises_id = ?'; params.push(scope); }
  const rows = await db.prepare(
    `SELECT u.id, u.username, u.full_name, u.role, u.active, u.created_at,
            p.name AS premises, p.code AS premises_code
     FROM users u LEFT JOIN premises p ON p.id = u.premises_id
     ${where} ORDER BY u.role, u.full_name`
  ).all(...params);
  res.json(rows);
});

app.get('/api/backoffice/export.csv', requireBackOffice, async (req, res) => {
  const date = String(req.query.date || bizDate());
  const params = [date];
  const scope = scopeOf(req.user);
  let sql = `SELECT o.ref, o.created_at, p.code AS premises_code, p.name AS premises,
                    u.full_name AS operator, o.subtotal, o.discount, o.total,
                    o.payment_method, o.status
             FROM orders o
             JOIN premises p ON p.id = o.premises_id
             JOIN users u ON u.id = o.operator_id
             WHERE o.biz_date = ?`;
  if (scope !== null) { sql += ' AND o.premises_id = ?'; params.push(scope); }
  sql += ' ORDER BY o.id';

  const rows = await db.prepare(sql).all(...params);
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

/* ================================================================== */
/* Management: premises, users, menu                                   */
/* ================================================================== */

/* Brands are written by administrators — see server/api4.js */

/* ------------------------------ premises --------------------------- */

app.get('/api/manage/premises', requireBackOffice, async (req, res) => {
  const scope = scopeOf(req.user);
  const rows = scope === null
    ? await db.prepare('SELECT * FROM premises ORDER BY name').all()
    : await db.prepare('SELECT * FROM premises WHERE id = ?').all(scope);
  res.json(rows);
});

app.post('/api/manage/premises', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  // Brands are written by an administrator (Brands tab); a premises must use one.
  const brandRow = b.brand_id
    ? await db.prepare('SELECT * FROM brands WHERE id = ? AND active = 1').get(Number(b.brand_id))
    : await db.prepare('SELECT * FROM brands WHERE LOWER(name) = LOWER(?) AND active = 1')
      .get(String(b.brand || '').trim());
  if (!brandRow) return fail(res, 400, 'Choose a brand. Brands are created in the Brands tab.');
  const brand = brandRow.name;
  if (!code || !/^[A-Z0-9-]{2,16}$/.test(code)) {
    return fail(res, 400, 'Code must be 2–16 characters: letters, numbers or dashes');
  }
  if (!name) return fail(res, 400, 'Premises name is required');

  const vKey = String(b.business_type || '').trim();
  if (vKey && !VERTICAL_KEYS.includes(vKey)) return fail(res, 400, 'Choose a valid business type');
  const business_type = vKey || brandRow.business_type || BRAND_VERTICAL[brand] || 'fastfood';
  const vertical = getVertical(business_type);

  const dupe = await db.prepare('SELECT id FROM premises WHERE code = ?').get(code);
  if (dupe) return fail(res, 409, 'That premises code is already in use');

  const num = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v));
  const taxRate = num(b.tax_rate, vertical.tax_rate);
  const scRate = num(b.service_charge_rate, vertical.service_charge_rate);
  const tables = num(b.table_count, vertical.table_count);
  const orderTypes = Array.isArray(b.order_types) && b.order_types.length
    ? b.order_types.join(',') : vertical.order_types.join(',');

  const tx = db.transaction(async () => {
    const info = await db.prepare(
      `INSERT INTO premises (code, name, brand, city, address, phone, active, created_at,
        business_type, currency, currency_symbol, tax_rate, tax_inclusive, service_charge_rate,
        receipt_footer, table_count, order_types, loyalty_rate, brand_id)
       VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(code, name, brand, String(b.city || '').trim() || null,
      String(b.address || '').trim() || null, String(b.phone || '').trim() || null, nowISO(),
      business_type,
      String(b.currency || 'USD').trim().toUpperCase(),
      String(b.currency_symbol || '$').trim() || '$',
      taxRate,
      b.tax_inclusive === undefined ? (vertical.tax_inclusive ? 1 : 0) : (b.tax_inclusive ? 1 : 0),
      scRate,
      String(b.receipt_footer || '').trim() || null,
      tables,
      orderTypes,
      num(b.loyalty_rate, 1),
      brandRow.id);

    const pid = info.lastInsertRowid;

    if (b.with_template !== false) {
      const ins = db.prepare(
        `INSERT INTO menu_items (premises_id, category, name, price, sort, sku, cost, stock_qty,
          low_stock_at, track_stock)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      );
      const brandItems = (await db.prepare(
        'SELECT category, name, price, cost FROM brand_items WHERE brand_id = ? ORDER BY sort, id'
      ).all(brandRow.id)).map((r) => [r.category, r.name, r.price]);
      const rows = brandItems.length ? brandItems : vertical.items;
      // Service verticals (salon, laundry) sell time, not units: nothing to
      // count down. Retail verticals track stock from the opening balance.
      const trackStock = vertical.track_stock === false ? 0 : 1;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const hasMeta = row.length >= 6;
        const opening = hasMeta ? Number(row[4]) || 0 : 0;
        await ins.run(pid, row[0], row[1], row[2], i,
          hasMeta ? row[5] : null,
          hasMeta ? row[3] : 0,
          opening,
          Math.max(5, Math.round(opening * 0.1)),
          trackStock && opening > 0 ? 1 : 0);
      }
    }
    return pid;
  });

  const pid = await tx();
  await audit(req.user, 'PREMISES_CREATE', `${code} — ${name} (${vertical.label})`, undefined, pid);
  res.json({ premises: await db.prepare('SELECT * FROM premises WHERE id = ?').get(pid) });
});

app.patch('/api/manage/premises/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const p = await db.prepare('SELECT * FROM premises WHERE id = ?').get(id);
  if (!p) return fail(res, 404, 'Premises not found');

  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim() : p.name;
  if (!name) return fail(res, 400, 'Name cannot be empty');

  const numOr = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v));

  let brandName = p.brand;
  let brandId = p.brand_id;
  if (b.brand_id !== undefined && Number(b.brand_id) !== Number(p.brand_id)) {
    const br = await db.prepare('SELECT * FROM brands WHERE id = ?').get(Number(b.brand_id));
    if (!br) return fail(res, 400, 'That brand does not exist');
    brandName = br.name;
    brandId = br.id;
  }

  await db.prepare(
    `UPDATE premises SET brand = ?, brand_id = ?, name = ?, city = ?, address = ?, phone = ?, active = ?,
      business_type = ?, currency = ?, currency_symbol = ?, tax_rate = ?, tax_inclusive = ?,
      service_charge_rate = ?, receipt_footer = ?, table_count = ?, order_types = ?,
      loyalty_rate = ?, manager_note = ?
     WHERE id = ?`
  ).run(
    brandName, brandId,
    name,
    b.city !== undefined ? (String(b.city).trim() || null) : p.city,
    b.address !== undefined ? (String(b.address).trim() || null) : p.address,
    b.phone !== undefined ? (String(b.phone).trim() || null) : p.phone,
    b.active !== undefined ? (b.active ? 1 : 0) : p.active,
    b.business_type && VERTICAL_KEYS.includes(b.business_type) ? b.business_type : p.business_type,
    b.currency !== undefined ? String(b.currency).trim().toUpperCase() : p.currency,
    b.currency_symbol !== undefined ? (String(b.currency_symbol).trim() || '$') : p.currency_symbol,
    numOr(b.tax_rate, p.tax_rate),
    b.tax_inclusive !== undefined ? (b.tax_inclusive ? 1 : 0) : p.tax_inclusive,
    numOr(b.service_charge_rate, p.service_charge_rate),
    b.receipt_footer !== undefined ? (String(b.receipt_footer).trim() || null) : p.receipt_footer,
    numOr(b.table_count, p.table_count),
    Array.isArray(b.order_types) ? b.order_types.join(',') : p.order_types,
    numOr(b.loyalty_rate, p.loyalty_rate),
    b.manager_note !== undefined ? (String(b.manager_note).trim() || null) : p.manager_note,
    id
  );
  if (b.tax_number !== undefined) {
    await db.prepare('UPDATE premises SET tax_number = ? WHERE id = ?')
      .run(String(b.tax_number).trim().slice(0, 40) || null, id);
  }
  await audit(req.user, 'PREMISES_UPDATE', `${p.code} updated`, undefined, id);
  res.json({ premises: await db.prepare('SELECT * FROM premises WHERE id = ?').get(id) });
});

/* -------------------------------- users ---------------------------- */

app.post('/api/manage/users', requireBackOffice, async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim();
  const full_name = String(b.full_name || '').trim();
  const role = String(b.role || '').trim();
  const secret = String(b.secret || '');
  const premises_id = b.premises_id ? Number(b.premises_id) : null;

  if (!/^[a-zA-Z0-9._-]{3,24}$/.test(username)) {
    return fail(res, 400, 'Username must be 3–24 characters (letters, numbers, . _ -)');
  }
  if (!full_name) return fail(res, 400, 'Full name is required');
  if (!ROLES.includes(role)) return fail(res, 400, 'Invalid role');
  if (secret.length < 4) return fail(res, 400, 'PIN/password must be at least 4 characters');

  // A manager may only create operators and kitchen staff at their own premises.
  if (req.user.role === 'manager') {
    if (!['operator', 'kitchen'].includes(role)) {
      return fail(res, 403, 'Managers can only create operator and kitchen accounts');
    }
    if (Number(premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'Managers can only create staff for their own premises');
    }
  }
  if (role !== 'admin' && !premises_id) {
    return fail(res, 400, 'Non-admin accounts must be assigned to a premises');
  }
  if (premises_id) {
    const p = await db.prepare('SELECT id FROM premises WHERE id = ?').get(premises_id);
    if (!p) return fail(res, 400, 'Premises not found');
  }

  const dupe = await db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (dupe) return fail(res, 409, 'That username is already taken');

  const salt = makeSalt();
  const info = await db.prepare(
    `INSERT INTO users (username, full_name, role, premises_id, secret_hash, salt, active, theme, created_at)
     VALUES (?,?,?,?,?,?,1,'midnight',?)`
  ).run(username, full_name, role, role === 'admin' ? null : premises_id,
    hashSecret(secret, salt), salt, nowISO());

  await audit(req.user, 'USER_CREATE', `${username} (${role})`, undefined, premises_id);
  res.json({ user: await db.prepare('SELECT id, username, full_name, role, premises_id, active FROM users WHERE id = ?')
    .get(info.lastInsertRowid) });
});

app.patch('/api/manage/users/:id', requireBackOffice, async (req, res) => {
  const id = Number(req.params.id);
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found');

  if (req.user.role === 'manager') {
    if (target.role === 'admin' || target.role === 'manager') {
      return fail(res, 403, 'Managers cannot modify admin or manager accounts');
    }
    if (Number(target.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That user belongs to another premises');
    }
  }
  if (target.id === req.user.id && (req.body || {}).active === false) {
    return fail(res, 400, 'You cannot disable your own account');
  }

  const b = req.body || {};
  const full_name = b.full_name !== undefined ? String(b.full_name).trim() : target.full_name;
  const active = b.active !== undefined ? (b.active ? 1 : 0) : target.active;

  let role = target.role;
  let premises_id = target.premises_id;
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return fail(res, 400, 'Invalid role');
    if (req.user.role !== 'admin') return fail(res, 403, 'Only an administrator can change roles');
    role = b.role;
  }
  if (b.premises_id !== undefined) {
    if (req.user.role !== 'admin') return fail(res, 403, 'Only an administrator can move staff');
    premises_id = b.premises_id ? Number(b.premises_id) : null;
  }
  if (role === 'admin') premises_id = null;
  if (role !== 'admin' && !premises_id) {
    return fail(res, 400, 'Non-admin accounts must be assigned to a premises');
  }

  await db.prepare('UPDATE users SET full_name = ?, role = ?, premises_id = ?, active = ? WHERE id = ?')
    .run(full_name, role, premises_id, active, id);

  if (active === 0) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);

  await audit(req.user, 'USER_UPDATE', `${target.username} -> ${role} active=${active}`, undefined, premises_id);
  res.json({ ok: true });
});

app.post('/api/manage/users/:id/secret', requireBackOffice, async (req, res) => {
  const id = Number(req.params.id);
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return fail(res, 404, 'User not found');

  if (req.user.role === 'manager') {
    if (target.role === 'admin' || target.role === 'manager') {
      return fail(res, 403, 'Managers cannot reset admin or manager secrets');
    }
    if (Number(target.premises_id) !== Number(req.user.premises_id)) {
      return fail(res, 403, 'That user belongs to another premises');
    }
  }

  const secret = String((req.body || {}).secret || '');
  if (secret.length < 4) return fail(res, 400, 'PIN/password must be at least 4 characters');

  const salt = makeSalt();
  await db.prepare('UPDATE users SET secret_hash = ?, salt = ? WHERE id = ?')
    .run(hashSecret(secret, salt), salt, id);
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);

  await audit(req.user, 'SECRET_RESET', `secret reset for ${target.username}`, undefined, target.premises_id);
  res.json({ ok: true });
});

/* --------------------------------- menu ---------------------------- */

app.get('/api/manage/menu', requireBackOffice, async (req, res) => {
  const scope = scopeOf(req.user);
  const pid = scope !== null ? scope : Number(req.query.premises_id);
  if (!pid) return fail(res, 400, 'premises_id required');
  if (!ownsPremises(req.user, pid)) return fail(res, 403, 'Not your premises');
  const rows = await db.prepare(
    'SELECT * FROM menu_items WHERE premises_id = ? ORDER BY category, sort, id'
  ).all(pid);
  res.json(rows);
});

app.post('/api/manage/menu', requireBackOffice, async (req, res) => {
  const b = req.body || {};
  const scope = scopeOf(req.user);
  const pid = scope !== null ? scope : Number(b.premises_id);
  if (!pid) return fail(res, 400, 'premises_id required');
  if (!ownsPremises(req.user, pid)) return fail(res, 403, 'Not your premises');

  const name = String(b.name || '').trim();
  const category = String(b.category || '').trim() || 'General';
  const price = money(Number(b.price));
  if (!name) return fail(res, 400, 'Item name is required');
  if (!(price >= 0)) return fail(res, 400, 'Price must be a positive number');

  const maxSort = (await db.prepare('SELECT COALESCE(MAX(sort),0) AS m FROM menu_items WHERE premises_id = ?')
    .get(pid)).m;

  const cost = money(Number(b.cost) || 0);
  const trackStock = b.track_stock ? 1 : 0;
  const stockQty = Number(b.stock_qty) || 0;
  const isComponent = b.is_component ? 1 : 0;
  const sku = b.sku ? String(b.sku).trim().slice(0, 40) : null;

  const info = await db.prepare(
    `INSERT INTO menu_items (premises_id, category, name, price, sort, cost, track_stock, stock_qty, sku, is_component)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(pid, category, name, price, maxSort + 1, cost, trackStock, stockQty, sku, isComponent);

  await audit(req.user, 'MENU_ADD', `${name} @ ${price.toFixed(2)}`, price, pid);
  res.json({ item: await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(info.lastInsertRowid) });
});

app.patch('/api/manage/menu/:id', requireBackOffice, async (req, res) => {
  const id = Number(req.params.id);
  const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!item) return fail(res, 404, 'Item not found');
  if (!ownsPremises(req.user, item.premises_id)) return fail(res, 403, 'Not your premises');

  const b = req.body || {};
  await db.prepare(
    `UPDATE menu_items SET name = ?, category = ?, price = ?, active = ?,
       cost = ?, track_stock = ?, sku = ?, is_component = ? WHERE id = ?`
  ).run(
    b.name !== undefined ? String(b.name).trim() || item.name : item.name,
    b.category !== undefined ? String(b.category).trim() || item.category : item.category,
    b.price !== undefined ? money(Number(b.price)) : item.price,
    b.active !== undefined ? (b.active ? 1 : 0) : item.active,
    b.cost !== undefined ? money(Number(b.cost) || 0) : (item.cost || 0),
    b.track_stock !== undefined ? (b.track_stock ? 1 : 0) : (item.track_stock || 0),
    b.sku !== undefined ? (String(b.sku).trim().slice(0, 40) || null) : item.sku,
    b.is_component !== undefined ? (b.is_component ? 1 : 0) : (item.is_component || 0),
    id
  );
  await audit(req.user, 'MENU_UPDATE', `${item.name} updated`, undefined, item.premises_id);
  res.json({ ok: true });
});

app.delete('/api/manage/menu/:id', requireBackOffice, async (req, res) => {
  const id = Number(req.params.id);
  const item = await db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!item) return fail(res, 404, 'Item not found');
  if (!ownsPremises(req.user, item.premises_id)) return fail(res, 403, 'Not your premises');
  await db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  await audit(req.user, 'MENU_DELETE', `${item.name} removed`, undefined, item.premises_id);
  res.json({ ok: true });
});

/* ================================================================== */
/* Invoice — tokenised printable receipt (for the printer link)        */
/* ================================================================== */

async function loadInvoice(token) {
  const order = await db.prepare('SELECT * FROM orders WHERE invoice_token = ?').get(String(token || ''));
  if (!order) return null;
  const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const premises = await db.prepare('SELECT * FROM premises WHERE id = ?').get(order.premises_id);
  const operator = await db.prepare('SELECT full_name FROM users WHERE id = ?').get(order.operator_id);
  let payments = [];
  try { payments = await db.prepare('SELECT * FROM order_payments WHERE order_id = ? ORDER BY id').all(order.id); } catch (_) { payments = []; }
  let customer = null;
  if (order.customer_id) {
    try { customer = await db.prepare('SELECT * FROM customers WHERE id = ?').get(order.customer_id); } catch (_) { customer = null; }
  }
  return { order, items, premises, operator, payments, customer, brand: await brandTheme(order.premises_id) };
}

app.get('/api/invoice/:token', async (req, res) => {
  const data = await loadInvoice(req.params.token);
  if (!data) return fail(res, 404, 'Invoice not found');
  res.json(data);
});

const invoiceView = require('./invoice');
const receiptView = require('./receipt');

app.get('/r/:token', async (req, res) => {
  const data = await loadInvoice(req.params.token);
  if (!data) return res.status(404).send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h1>404</h1><p>Receipt not found.</p></body>');
  const base = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('x-forwarded-host') || req.get('host')}`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(receiptView.render(data, {
    token: req.params.token,
    url: `${base}/r/${encodeURIComponent(req.params.token)}`,
    invoiceUrl: `${base}/invoice/${encodeURIComponent(req.params.token)}`
  }));
});

app.get('/invoice/:token', async (req, res) => {
  const data = await loadInvoice(req.params.token);
  if (!data) return res.status(404).send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h1>404</h1><p>Invoice not found.</p></body>');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(invoiceView.render(data, {
    format: String(req.query.format || '').toLowerCase(),
    style: String(req.query.style || '').toLowerCase(),
    auto: req.query.auto === '1',
    token: req.params.token,
    url: `${req.get('x-forwarded-proto') || req.protocol}://${req.get('x-forwarded-host') || req.get('host')}/invoice/${encodeURIComponent(req.params.token)}`
  }));
});

/* ================================================================== */
/* Static front end                                                    */
/* ================================================================== */

/* ================================================================== */
/* v3 platform routes                                                  */
/* ================================================================== */

require('./api3')(app, {
  db,
  requireAuth,
  requireRole,
  requireBackOffice,
  requireAdmin,
  scopeOf,
  audit,
  fail,
  money,
  uid,
  bizDate,
  bizHour,
  nowISO
});

/* v12: Paynow mobile money (EcoCash / OneMoney / InnBucks / O'mari) + ZIMRA FDMS fiscalisation. */
require('./paynow')(app, { db, requireRole, requireBackOffice, requireAdmin, scopeOf, audit, fail, money, nowISO });
require('./zimra')(app, { db, requireAuth, requireBackOffice, requireAdmin, scopeOf, audit, fail, nowISO });

require('./api9')(app, { db, requireBackOffice, scopeOf, fail, bizDate, nowISO });

require('./api4')(app, {
  db, requireAuth, requireBackOffice, requireAdmin, scopeOf, audit, fail, money, bizDate, nowISO
});

require('./api5')(app, {
  db, requireBackOffice, scopeOf, audit, fail, money, bizDate, nowISO
});

/* v6: live hub, forecasting, risk, recipes, compliance, devices, pricing. */
require('./api6')(app, {
  db, requireAuth, requireRole, requireBackOffice, requireAdmin,
  scopeOf, audit, fail, money, bizDate, nowISO, TZ,
  events: liveHub
});

/* v8: customer accounts, table tabs / split bills, digital receipts. */
require('./api8')(app, {
  db, requireAuth, requireRole, requireBackOffice, requireAdmin,
  scopeOf, audit, fail, money, uid, bizDate, bizHour, nowISO, TZ,
  events: liveHub
});

/* Ntando Till x Ladybug Micro machine API (X-API-Key). */
require('./micro')(app, { db, requireAdmin, fail, money, bizDate, nowISO });

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
// The service worker must always be revalidated so updates reach tills quickly.
app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.type('application/javascript').sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

// Concealed back-office entry point (no visible link in the till UI)
app.get(['/backoffice', '/backoffice/*'], (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

try { require('./ops')(app, { requireAdmin, requireBackOffice, requireAuth, fail }); } catch (e) { console.error('[til] ops module failed to load:', e.message); }

app.use('/api', (req, res) => fail(res, 404, 'Unknown API route'));
app.get('*', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.use((err, req, res, next) => {
  console.error('[til] request failed:', (err && err.stack) || err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Server error' });
});

/* ------------------------------------------------------------------ */

async function startServer() {
  const { initDB } = require('./db');
  await initDB();
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowISO());
  try { require('./micro-alerts').startDaily(); } catch (e) { console.error('[til] micro alerts failed to start:', e.message); }
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[til] listening on :${PORT}  db=postgres  tz=${TZ}`);
  });
}

startServer().catch((err) => {
  console.error('[til] failed to start:', err.message);
  process.exit(1);
});
