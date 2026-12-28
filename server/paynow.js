'use strict';
/* v12 mobile-money gateway: Paynow Zimbabwe Express Checkout
 * (EcoCash, OneMoney, InnBucks, O'mari).
 *
 * Env:
 *   PAYNOW_MODE            live | sim   (unset = gateway off, tenders stay manual as before)
 *   PAYNOW_INTEGRATION_ID  / PAYNOW_INTEGRATION_KEY
 *   PAYNOW_AUTH_EMAIL      merchant email (Paynow requires it for mobile transactions)
 *   PUBLIC_BASE_URL        https://your-app.onrender.com  (for Paynow result callbacks)
 *
 * Rules: a wallet tender (ecocash/onemoney/innbucks) is only accepted at checkout when its
 * reference is a Paynow payment that is verified Paid, unused, same premises and same amount.
 */
const crypto = require('crypto');

const WALLETS = ['ecocash', 'onemoney', 'innbucks', 'omari'];
const PAID = new Set(['paid', 'awaiting delivery', 'delivered']);
const URL_REMOTE = 'https://www.paynow.co.zw/interface/remotetransaction';

/* Modes: off | sim (fake gateway) | test (real Paynow, integration in test mode) | live. Settings saved in the
 * back office (payment_settings table) win over environment variables. */
const MODES = ['off', 'sim', 'test', 'live'];
let S = { mode: '', id: '', key: '', email: '', base: '' };
const mode = () => (S.mode || '').toLowerCase();
const enabled = () => ['sim', 'test', 'live'].includes(mode());
const integId = () => S.id; const integKey = () => S.key; const authEmail = () => S.email; const baseUrl = () => S.base;

function hashOf(values, key) {
  return crypto.createHash('sha512').update(values.join('') + key, 'utf8').digest('hex').toUpperCase();
}
function parse(text) {
  const out = []; const map = {};
  for (const [k, v] of new URLSearchParams(text)) { out.push([k, v]); map[k.toLowerCase()] = v; }
  return { pairs: out, map };
}
function verify(text) {
  const key = integKey();
  const { pairs, map } = parse(text);
  const got = (map.hash || '').toUpperCase();
  const calc = hashOf(pairs.filter(([k]) => k.toLowerCase() !== 'hash').map(([, v]) => v), key);
  return { ok: !!got && got === calc, map };
}
async function post(url, pairs) {
  const key = integKey();
  const body = new URLSearchParams();
  for (const [k, v] of pairs) body.append(k, v);
  body.append('hash', hashOf(pairs.map(([, v]) => v), key));
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  return r.text();
}

module.exports = function register(app, ctx) {
  const { db, requireRole, requireBackOffice, requireAdmin, scopeOf, audit, fail, money, nowISO } = ctx;

  async function loadSettings() {
    const rows = await db.prepare('SELECT key, value FROM payment_settings').all();
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const pick = (k, env) => (m[k] !== undefined && m[k] !== null && m[k] !== '' ? m[k] : (process.env[env] || ''));
    S = { mode: pick('paynow_mode', 'PAYNOW_MODE'), id: pick('paynow_id', 'PAYNOW_INTEGRATION_ID'), key: pick('paynow_key', 'PAYNOW_INTEGRATION_KEY'),
      email: pick('paynow_email', 'PAYNOW_AUTH_EMAIL'), base: pick('paynow_base_url', 'PUBLIC_BASE_URL') };
    if (m.paynow_mode === 'off') S.mode = 'off';
  }
  loadSettings().catch((e) => console.error('[paynow] settings', e.message));

  app.get('/api/pay/settings', requireAdmin, async (req, res) => {
    await loadSettings();
    res.json({ mode: mode() || 'off', modes: MODES, integration_id: S.id, key_set: !!S.key, auth_email: S.email, public_base_url: S.base,
      callback_url: (S.base ? S.base.replace(/\/$/, '') : '') + '/api/pay/paynow/result',
      sim_numbers: { success: 'any number (confirms in ~6s)', delayed: '0772222222 (~30s)', cancelled: '0773333333', insufficient_balance: '0774444444' } });
  });
  app.put('/api/pay/settings', requireAdmin, async (req, res) => {
    const b = req.body || {};
    const set = (k, v) => db.prepare('INSERT INTO payment_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at').run(k, v, nowISO());
    if (b.mode !== undefined) {
      if (!MODES.includes(b.mode)) return fail(res, 400, 'mode must be off, sim, test or live');
      await set('paynow_mode', b.mode);
    }
    if (b.integration_id !== undefined) await set('paynow_id', String(b.integration_id).trim());
    if (b.integration_key) await set('paynow_key', String(b.integration_key).trim());
    if (b.auth_email !== undefined) await set('paynow_email', String(b.auth_email).trim());
    if (b.public_base_url !== undefined) await set('paynow_base_url', String(b.public_base_url).trim());
    await loadSettings();
    if ((mode() === 'test' || mode() === 'live') && (!S.id || !S.key || !S.email)) {
      return res.json({ ok: true, warning: 'Mode saved, but integration ID, key and merchant email are needed before payments will work.', mode: mode() });
    }
    await audit(req.user, 'PAYNOW_SETTINGS', `mode ${mode() || 'off'}`, 0);
    res.json({ ok: true, mode: mode() || 'off' });
  });

  const normPhone = (p) => String(p || '').replace(/[^\d]/g, '').replace(/^263/, '0');
  const newRef = (pid) => `TILP${pid}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`.toUpperCase();

  async function apply(row, map) {
    const status = String(map.status || '').toLowerCase();
    const patch = {
      status: status || row.status,
      paynow_reference: map.paynowreference || row.paynow_reference,
      poll_url: map.pollurl || row.poll_url,
      auth_code: map.authorizationcode || row.auth_code,
      auth_expires: map.authorizationexpires || row.auth_expires,
      otp_reference: map.otpreference || row.otp_reference,
      remote_otp_url: map.remoteotpurl || row.remote_otp_url
    };
    if (PAID.has(status) && map.amount && Math.abs(Number(map.amount) - Number(row.amount)) > 0.005) {
      patch.status = 'amount_mismatch'; patch.error = `Paynow reported ${map.amount}, expected ${row.amount}`;
    }
    await db.prepare(
      `UPDATE mobile_payments SET status = ?, paynow_reference = ?, poll_url = ?, auth_code = ?, auth_expires = ?,
         otp_reference = ?, remote_otp_url = ?, error = COALESCE(?, error), updated_at = ? WHERE id = ?`
    ).run(patch.status, patch.paynow_reference, patch.poll_url, patch.auth_code, patch.auth_expires,
      patch.otp_reference, patch.remote_otp_url, patch.error || null, nowISO(), row.id);
    return db.prepare('SELECT * FROM mobile_payments WHERE id = ?').get(row.id);
  }

  const view = (r) => ({
    reference: r.reference, method: r.method, phone: r.phone, amount: r.amount, status: r.status,
    paid: PAID.has(r.status), auth_code: r.auth_code, auth_expires: r.auth_expires,
    deeplink: r.auth_code ? `com.innbucks.customer://purchase?paymentToken=${r.auth_code}` : null,
    needs_otp: r.method === 'omari' && !!r.remote_otp_url && !PAID.has(r.status),
    error: r.error
  });

  async function refresh(row) {
    if (PAID.has(row.status) || ['cancelled', 'failed', 'amount_mismatch', 'refunded'].includes(row.status)) return row;
    if (mode() === 'sim') {
      const age = Date.now() - new Date(row.created_at).getTime();
      if (row.status !== 'sent') return row;
      if (row.phone === '0773333333' && age > 4000) return apply(row, { status: 'Cancelled' });
      if (row.phone === '0774444444' && age > 4000) { await db.prepare("UPDATE mobile_payments SET error='Insufficient balance' WHERE id=?").run(row.id); return apply(row, { status: 'Cancelled' }); }
      const wait = row.phone === '0772222222' ? 30000 : 6000;
      if (age > wait) return apply(row, { status: 'Paid', paynowreference: 'SIM' + row.id, amount: String(row.amount) });
      return row;
    }
    if (!row.poll_url) return row;
    try {
      const r = await fetch(row.poll_url, { method: 'POST' });
      const v = verify(await r.text());
      if (!v.ok) return row;               // never trust an unsigned status
      return apply(row, v.map);
    } catch { return row; }
  }

  app.get('/api/pay/mobile/config', requireRole('operator', 'manager', 'admin'), (req, res) => {
    res.json({ enabled: enabled(), mode: mode() || 'off', wallets: WALLETS });
  });

  app.post('/api/pay/mobile/initiate', requireRole('operator', 'manager'), async (req, res) => {
    if (!enabled()) return fail(res, 503, 'Mobile money gateway is off. An admin can switch it on in Fiscal & Mobile Money settings.');
    if ((mode() === 'test' || mode() === 'live') && !(integId() && integKey() && authEmail())) return fail(res, 503, 'Paynow integration ID, key and merchant email are not set yet.');
    const b = req.body || {};
    const method = String(b.method || '').toLowerCase();
    if (!WALLETS.includes(method)) return fail(res, 400, 'Unsupported wallet');
    const amount = money(Number(b.amount));
    if (!(amount > 0)) return fail(res, 400, 'Amount must be above zero');
    const phone = normPhone(b.phone);
    if (!/^07\d{8}$/.test(phone)) return fail(res, 400, 'Enter the customer wallet number, e.g. 0771234567');
    if (method === 'ecocash' && !/^07[78]/.test(phone)) return fail(res, 400, 'EcoCash numbers start 077 or 078');
    if (method === 'onemoney' && !/^071/.test(phone)) return fail(res, 400, 'OneMoney numbers start 071');
    const pid = req.user.premises_id;
    if (!pid) return fail(res, 400, 'No premises on this session');
    const reference = newRef(pid);
    const now = nowISO();
    await db.prepare(
      `INSERT INTO mobile_payments (reference, premises_id, user_id, method, phone, amount, currency, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'USD', 'created', ?, ?)`
    ).run(reference, pid, req.user.id, method, phone, amount, now, now);
    let row = await db.prepare('SELECT * FROM mobile_payments WHERE reference = ?').get(reference);

    if (mode() === 'sim') {
      row = await apply(row, { status: 'Sent', pollurl: 'sim', authorizationcode: method === 'innbucks' ? String(Math.floor(100000000 + Math.random() * 899999999)) : '', authorizationexpires: new Date(Date.now() + 15 * 60000).toISOString() });
      return res.json(view(row));
    }
    try {
      const base = baseUrl().replace(/\/$/, '');
      const pairs = [
        ['id', integId()], ['reference', reference], ['amount', amount.toFixed(2)],
        ['additionalinfo', `Till sale ${reference}`], ['returnurl', base || 'https://paynow.co.zw'],
        ['resulturl', base ? base + '/api/pay/paynow/result' : 'https://paynow.co.zw'],
        ['authemail', authEmail()], ['phone', phone], ['method', method], ['status', 'Message']
      ];
      const text = await post(URL_REMOTE, pairs);
      const v = verify(text);
      if (!v.ok) { await db.prepare("UPDATE mobile_payments SET status='failed', error=?, updated_at=? WHERE id=?").run('Bad signature from gateway: ' + text.slice(0, 160), nowISO(), row.id); return fail(res, 502, 'Gateway reply failed signature check'); }
      if (String(v.map.status).toLowerCase() === 'error') {
        await db.prepare("UPDATE mobile_payments SET status='failed', error=?, updated_at=? WHERE id=?").run(String(v.map.error || 'Gateway error'), nowISO(), row.id);
        return fail(res, 400, v.map.error || 'Gateway refused the request');
      }
      row = await apply(row, v.map);
      await audit(req.user, 'MOBILE_PAY_INIT', `${reference} ${method} ${phone}`, amount);
      res.json(view(row));
    } catch (e) {
      await db.prepare("UPDATE mobile_payments SET status='failed', error=?, updated_at=? WHERE id=?").run(e.message, nowISO(), row.id);
      fail(res, 502, 'Could not reach the payment gateway');
    }
  });

  app.get('/api/pay/mobile/:reference', requireRole('operator', 'manager', 'admin'), async (req, res) => {
    let row = await db.prepare('SELECT * FROM mobile_payments WHERE reference = ?').get(req.params.reference);
    if (!row) return fail(res, 404, 'Unknown payment');
    const sc = scopeOf(req.user);
    if (sc !== null && Number(row.premises_id) !== Number(sc)) return fail(res, 403, 'Not your premises');
    row = await refresh(row);
    res.json(view(row));
  });

  /* O'mari second step */
  app.post('/api/pay/mobile/:reference/otp', requireRole('operator', 'manager'), async (req, res) => {
    let row = await db.prepare('SELECT * FROM mobile_payments WHERE reference = ?').get(req.params.reference);
    if (!row || !row.remote_otp_url) return fail(res, 404, 'No OTP step for this payment');
    if (mode() === 'sim') { row = await apply(row, { status: 'Paid', amount: String(row.amount) }); return res.json(view(row)); }
    try {
      const text = await post(row.remote_otp_url, [['id', integId()], ['otp', String(req.body.otp || '')], ['status', 'Message']]);
      const v = verify(text);
      if (!v.ok) return fail(res, 502, 'Gateway reply failed signature check');
      if (String(v.map.status).toLowerCase() === 'error') return fail(res, 400, v.map.error || 'OTP rejected');
      row = await refresh(await apply(row, v.map));
      res.json(view(row));
    } catch { fail(res, 502, 'Could not reach the payment gateway'); }
  });

  /* Paynow server-to-server status update (public, hash-verified, idempotent) */
  app.post('/api/pay/paynow/result', async (req, res) => {
    try {
      const body = new URLSearchParams(req.body || {}).toString();
      const v = verify(body);
      if (!v.ok) return res.status(400).end();
      const row = await db.prepare('SELECT * FROM mobile_payments WHERE reference = ?').get(v.map.reference);
      if (row) await refresh(await apply(row, v.map));  // re-poll confirms the callback, as Paynow recommends
      res.status(200).end();
    } catch { res.status(500).end(); }
  });

  /* Back office: list + reconcile */
  app.get('/api/backoffice/mobile-payments', requireBackOffice, async (req, res) => {
    const sc = scopeOf(req.user);
    const rows = sc === null
      ? await db.prepare('SELECT * FROM mobile_payments ORDER BY id DESC LIMIT 200').all()
      : await db.prepare('SELECT * FROM mobile_payments WHERE premises_id = ? ORDER BY id DESC LIMIT 200').all(sc);
    res.json({ mode: mode() || 'off', payments: rows.map((r) => ({ ...view(r), created_at: r.created_at, order_id: r.order_id, premises_id: r.premises_id, paynow_reference: r.paynow_reference })) });
  });

  /* Hooks used by the checkout */
  app.locals.paynow = {
    enabled,
    WALLETS,
    /** Returns an error string, or null if every wallet tender is backed by a verified payment. */
    async verifyTenders(payments, premisesId) {
      if (!enabled()) return null;
      const seen = new Set();
      for (const p of payments) {
        if (!WALLETS.includes(p.method)) continue;
        const ref = String(p.reference || '');
        if (!ref || seen.has(ref)) return `${p.method}: tap "Request payment" and wait for Paid before completing the sale`;
        seen.add(ref);
        let row = await db.prepare('SELECT * FROM mobile_payments WHERE reference = ?').get(ref);
        if (!row) return `${p.method}: unknown payment reference ${ref}`;
        row = await refresh(row);
        if (Number(row.premises_id) !== Number(premisesId)) return `${p.method}: payment belongs to another premises`;
        if (row.order_id) return `${p.method}: payment ${ref} was already used on another sale`;
        if (!PAID.has(row.status)) return `${p.method}: payment ${ref} is not confirmed paid yet (${row.status})`;
        if (Math.abs(Number(row.amount) - Number(p.amount)) > 0.005) return `${p.method}: tender ${Number(p.amount).toFixed(2)} does not match the paid amount ${Number(row.amount).toFixed(2)}`;
      }
      return null;
    },
    async link(payments, orderId) {
      for (const p of payments) {
        if (WALLETS.includes(p.method) && p.reference) {
          await db.prepare('UPDATE mobile_payments SET order_id = ? WHERE reference = ? AND order_id IS NULL').run(orderId, p.reference);
        }
      }
    }
  };
};
