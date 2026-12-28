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

const mode = () => (process.env.PAYNOW_MODE || '').toLowerCase();
const enabled = () => mode() === 'live' || mode() === 'sim';

function hashOf(values, key) {
  return crypto.createHash('sha512').update(values.join('') + key, 'utf8').digest('hex').toUpperCase();
}
function parse(text) {
  const out = []; const map = {};
  for (const [k, v] of new URLSearchParams(text)) { out.push([k, v]); map[k.toLowerCase()] = v; }
  return { pairs: out, map };
}
function verify(text) {
  const key = process.env.PAYNOW_INTEGRATION_KEY || '';
  const { pairs, map } = parse(text);
  const got = (map.hash || '').toUpperCase();
  const calc = hashOf(pairs.filter(([k]) => k.toLowerCase() !== 'hash').map(([, v]) => v), key);
  return { ok: !!got && got === calc, map };
}
async function post(url, pairs) {
  const key = process.env.PAYNOW_INTEGRATION_KEY || '';
  const body = new URLSearchParams();
  for (const [k, v] of pairs) body.append(k, v);
  body.append('hash', hashOf(pairs.map(([, v]) => v), key));
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  return r.text();
}

module.exports = function register(app, ctx) {
  const { db, requireRole, requireBackOffice, scopeOf, audit, fail, money, nowISO } = ctx;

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
      if (age > 6000 && row.status === 'sent') return apply(row, { status: 'Paid', paynowreference: 'SIM' + row.id, amount: String(row.amount) });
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
    if (!enabled()) return fail(res, 503, 'Mobile money gateway is not configured (set PAYNOW_MODE).');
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
      const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
      const pairs = [
        ['id', process.env.PAYNOW_INTEGRATION_ID || ''], ['reference', reference], ['amount', amount.toFixed(2)],
        ['additionalinfo', `Till sale ${reference}`], ['returnurl', base || 'https://paynow.co.zw'],
        ['resulturl', base ? base + '/api/pay/paynow/result' : 'https://paynow.co.zw'],
        ['authemail', process.env.PAYNOW_AUTH_EMAIL || ''], ['phone', phone], ['method', method], ['status', 'Message']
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
      const text = await post(row.remote_otp_url, [['id', process.env.PAYNOW_INTEGRATION_ID || ''], ['otp', String(req.body.otp || '')], ['status', 'Message']]);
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
