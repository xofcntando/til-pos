'use strict';
/* v12 ZIMRA fiscalisation (Fiscal Device Gateway / FDMS API v7.x).
 *
 * Every committed sale is queued in fiscal_queue and submitted to FDMS in strict order per premises
 * (receiptCounter, receiptGlobalNo and the previousReceiptHash chain must never skip). If FDMS or the
 * internet is down the till keeps trading and the queue drains later.
 *
 * Per-premises device config lives in fiscal_devices. env = sim | test | prod
 *   sim  - builds and signs real receipts, "accepts" them locally (for training/demo and CI)
 *   test - https://fdmsapitest.zimra.co.zw      prod - https://fdmsapi.zimra.co.zw
 *
 * !! Route paths and the receipt-hash string follow the ZIMRA FDMS spec v7.2 as documented. Confirm
 * !! them against the Swagger of your environment and pass ZIMRA's test-case certification before
 * !! going live (FDMS_PATHS below is the one place to adjust).
 */
const crypto = require('crypto');
const https = require('https');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASES = { test: 'https://fdmsapitest.zimra.co.zw', prod: 'https://fdmsapi.zimra.co.zw' };
const FDMS_PATHS = {
  register: (id) => `/Public/v1/${id}/RegisterDevice`,
  getConfig: (id) => `/Device/v1/${id}/GetConfig`,
  getStatus: (id) => `/Device/v1/${id}/GetStatus`,
  openDay: (id) => `/Device/v1/${id}/OpenDay`,
  submit: (id) => `/Device/v1/${id}/SubmitReceipt`,
  closeDay: (id) => `/Device/v1/${id}/CloseDay`
};
const MONEY = { cash: 'Cash', card: 'Card', ecocash: 'MobileWallet', onemoney: 'MobileWallet', innbucks: 'MobileWallet',
  omari: 'MobileWallet', mobile: 'MobileWallet', voucher: 'Coupon', credit: 'Credit', account: 'Credit', transfer: 'BankTransfer' };
const cents = (n) => Math.round(Number(n) * 100);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const localISO = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/* ---- signing ---- */
function taxString(taxes) {
  return [...taxes].sort((a, b) => (a.taxID - b.taxID))
    .map((t) => `${t.taxCode || ''}${t.taxPercent === undefined ? '' : Number(t.taxPercent).toFixed(2)}${cents(t.taxAmount)}${cents(t.salesAmountWithTax)}`).join('');
}
function receiptHashInput(deviceId, r, prevHash) {
  return `${deviceId}${String(r.receiptType).toUpperCase()}${String(r.receiptCurrency).toUpperCase()}${r.receiptGlobalNo}${r.receiptDate}${cents(r.receiptTotal)}${taxString(r.receiptTaxes)}${prevHash || ''}`;
}
function sign(privateKeyPem, text) {
  const hash = crypto.createHash('sha256').update(text, 'utf8').digest();
  const key = crypto.createPrivateKey(privateKeyPem);
  const signature = key.asymmetricKeyType === 'rsa'
    ? crypto.sign('sha256', Buffer.from(text, 'utf8'), key)
    : crypto.sign('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'der' });
  return { hash: hash.toString('base64'), signature: signature.toString('base64') };
}

module.exports = function register(app, ctx) {
  const { db, requireBackOffice, requireAdmin, scopeOf, audit, fail, nowISO } = ctx;
  const locks = new Map();
  const withLock = async (pid, fn) => {
    const prev = locks.get(pid) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    locks.set(pid, next);
    try { return await next; } finally { if (locks.get(pid) === next) locks.delete(pid); }
  };

  const device = (pid) => db.prepare('SELECT * FROM fiscal_devices WHERE premises_id = ?').get(pid);
  const touch = (pid, patch) => {
    const keys = Object.keys(patch);
    return db.prepare(`UPDATE fiscal_devices SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE premises_id = ?`)
      .run(...keys.map((k) => patch[k]), nowISO(), pid);
  };

  async function fdms(dev, route, body, { mtls = true } = {}) {
    const base = BASES[dev.env];
    if (!base) throw new Error('Device env must be test or prod');
    const opts = { method: body === null ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', DeviceModelName: dev.model_name, DeviceModelVersionNo: dev.model_version } };
    const agent = mtls ? new https.Agent({ cert: dev.certificate, key: dev.private_key }) : undefined;
    const u = new URL(base + route);
    const text = await new Promise((resolve, reject) => {
      const req = https.request({ hostname: u.hostname, path: u.pathname, method: opts.method, headers: opts.headers, agent, timeout: 20000 }, (r) => {
        let d = ''; r.on('data', (c) => (d += c));
        r.on('end', () => (r.statusCode >= 200 && r.statusCode < 300 ? resolve(d) : reject(new Error(`FDMS ${r.statusCode}: ${d.slice(0, 300)}`))));
      });
      req.on('timeout', () => req.destroy(new Error('FDMS timeout')));
      req.on('error', reject);
      if (body !== null) req.write(JSON.stringify(body));
      req.end();
    });
    return text ? JSON.parse(text) : {};
  }

  /* ---- device lifecycle ---- */
  function makeKeyAndCsr(deviceId, serial) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zim-'));
    try {
      const key = path.join(dir, 'k.pem'); const csr = path.join(dir, 'c.pem');
      execFileSync('openssl', ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', key]);
      const cn = `ZIMRA-${serial}-${String(deviceId).padStart(10, '0')}`;
      execFileSync('openssl', ['req', '-new', '-key', key, '-out', csr, '-subj', `/C=ZW/O=Zimbabwe Revenue Authority/ST=Zimbabwe/CN=${cn}`, '-sha256']);
      return { key: fs.readFileSync(key, 'utf8'), csr: fs.readFileSync(csr, 'utf8') };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  async function ensureDayOpen(dev) {
    if (dev.day_status === 'open') return dev;
    const dayNo = (dev.day_no || 0) + 1;
    const opened = localISO(new Date());
    if (dev.env !== 'sim') {
      const r = await fdms(dev, FDMS_PATHS.openDay(dev.device_id), { deviceID: Number(dev.device_id), fiscalDayOpened: opened, fiscalDayNo: dayNo });
      if (r.fiscalDayNo) await touch(dev.premises_id, { day_no: r.fiscalDayNo });
    }
    await touch(dev.premises_id, { day_no: dayNo, day_status: 'open', day_opened: opened, receipt_counter: 0 });
    return device(dev.premises_id);
  }

  async function buildReceipt(order, dev, prem) {
    const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(order.id);
    const pays = await db.prepare("SELECT method, SUM(amount) AS amount FROM order_payments WHERE order_id = ? GROUP BY method").all(order.id);
    const total = r2(order.total);
    const rate = Number(prem.tax_rate) || 0;
    const lines = items.map((it, i) => ({
      receiptLineType: 'Sale', receiptLineNo: i + 1, receiptLineName: String(it.name).slice(0, 200),
      receiptLineQuantity: Number(it.qty), receiptLinePrice: r2(it.unit_price), receiptLineTotal: r2(it.line_total), taxID: dev.tax_id, taxPercent: rate
    }));
    let linesSum = r2(lines.reduce((s, l) => s + l.receiptLineTotal, 0));
    /* Service charge, delivery fee, discounts and rounding are folded into one adjustment line so the receipt reconciles to the sale total. */
    if (Math.abs(total - linesSum) >= 0.005) {
      lines.push({ receiptLineType: 'Sale', receiptLineNo: lines.length + 1, receiptLineName: total > linesSum ? 'Service / fees' : 'Discount / adjustment',
        receiptLineQuantity: 1, receiptLinePrice: r2(total - linesSum), receiptLineTotal: r2(total - linesSum), taxID: dev.tax_id, taxPercent: rate });
      linesSum = total;
    }
    const taxAmount = rate > 0 ? r2(total * rate / (100 + rate)) : 0;
    const taxes = [{ taxID: dev.tax_id, taxPercent: rate, taxAmount, salesAmountWithTax: total }];
    let payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({ moneyTypeCode: MONEY[p.method] || 'Other', paymentAmount: r2(p.amount) }));
    /* cash is stored net of change, so tenders should equal the total; fix any residue on the largest payment */
    const paySum = r2(payments.reduce((s, p) => s + p.paymentAmount, 0));
    if (payments.length && paySum !== total) {
      payments.sort((a, b) => b.paymentAmount - a.paymentAmount);
      payments[0].paymentAmount = r2(payments[0].paymentAmount + (total - paySum));
    }
    if (!payments.length) payments = [{ moneyTypeCode: 'Cash', paymentAmount: total }];
    return { lines, taxes, payments, total };
  }

  async function submitOne(q) {
    return withLock(q.premises_id, async () => {
      let dev = await device(q.premises_id);
      if (!dev || !dev.private_key || (dev.env !== 'sim' && !dev.certificate)) throw new Error('Fiscal device not registered for this premises');
      if (!dev.tax_id && dev.tax_id !== 0) throw new Error('Set the FDMS tax ID for this premises');
      const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(q.order_id);
      const prem = await db.prepare('SELECT * FROM premises WHERE id = ?').get(q.premises_id);
      dev = await ensureDayOpen(dev);
      const b = await buildReceipt(order, dev, prem);
      const counter = dev.receipt_counter + 1; const globalNo = dev.global_no + 1;
      const receipt = {
        receiptType: 'FiscalInvoice', receiptCurrency: 'USD', receiptCounter: counter, receiptGlobalNo: globalNo,
        invoiceNo: order.fiscal_no || order.ref, receiptDate: localISO(new Date(order.created_at)),
        receiptLinesTaxInclusive: true, receiptLines: b.lines, receiptTaxes: b.taxes, receiptPayments: b.payments,
        receiptTotal: b.total, receiptPrintForm: 'Receipt48'
      };
      receipt.receiptDeviceSignature = sign(dev.private_key, receiptHashInput(dev.device_id, receipt, counter === 1 ? '' : dev.last_hash));
      let result;
      if (dev.env === 'sim') {
        result = { receiptID: globalNo, serverDate: localISO(new Date()), receiptServerSignature: { signature: 'SIM-' + receipt.receiptDeviceSignature.hash.slice(0, 16) }, validationErrors: [] };
      } else {
        result = await fdms(dev, FDMS_PATHS.submit(dev.device_id), { deviceID: Number(dev.device_id), receipt });
      }
      await touch(q.premises_id, { receipt_counter: counter, global_no: globalNo, last_hash: receipt.receiptDeviceSignature.hash });
      const verification = receipt.receiptDeviceSignature.signature
        ? crypto.createHash('md5').update(receipt.receiptDeviceSignature.signature).digest('hex').slice(0, 16).toUpperCase() : null;
      await db.prepare(
        `UPDATE fiscal_queue SET status='sent', attempts=attempts+1, receipt_json=?, receipt_id=?, server_signature=?, verification_code=?, last_error=NULL, sent_at=? WHERE id=?`
      ).run(JSON.stringify({ day: dev.day_no, receipt }), String(result.receiptID || ''), JSON.stringify(result.receiptServerSignature || null), verification, nowISO(), q.id);
      return result;
    });
  }

  let draining = false;
  async function drain() {
    if (draining) return; draining = true;
    try {
      const rows = await db.prepare("SELECT * FROM fiscal_queue WHERE status IN ('pending','failed') AND attempts < 50 ORDER BY id LIMIT 25").all();
      const blocked = new Set();
      for (const q of rows) {
        if (blocked.has(q.premises_id)) continue;      // order matters: one failure holds that premises' later receipts
        try { await submitOne(q); } catch (e) {
          blocked.add(q.premises_id);
          await db.prepare("UPDATE fiscal_queue SET status='failed', attempts=attempts+1, last_error=? WHERE id=?").run(String(e.message).slice(0, 400), q.id);
        }
      }
    } catch (e) { console.error('[zimra] drain', e.message); } finally { draining = false; }
  }
  setInterval(drain, 30000).unref();

  /* ---- API ---- */
  const pidOf = (req) => { const sc = scopeOf(req.user); return sc !== null ? sc : Number(req.query.premises_id || req.body.premises_id); };

  app.get('/api/zimra/status', requireBackOffice, async (req, res) => {
    const pid = pidOf(req); if (!pid) return fail(res, 400, 'premises_id required');
    const dev = await device(pid);
    const q = await db.prepare("SELECT status, COUNT(*) AS n FROM fiscal_queue WHERE premises_id = ? GROUP BY status").all(pid);
    const failed = await db.prepare("SELECT order_id, attempts, last_error FROM fiscal_queue WHERE premises_id = ? AND status='failed' ORDER BY id LIMIT 10").all(pid);
    res.json({
      configured: !!(dev && dev.private_key), registered: !!(dev && dev.registered_at),
      device: dev ? { device_id: dev.device_id, serial_no: dev.serial_no, env: dev.env, tax_id: dev.tax_id, taxpayer_tin: dev.taxpayer_tin, day_no: dev.day_no, day_status: dev.day_status, receipt_counter: dev.receipt_counter, global_no: dev.global_no } : null,
      queue: Object.fromEntries(q.map((r) => [r.status, r.n])), failed
    });
  });

  /* One-time: store device identity, generate the key + CSR and register with FDMS. */
  app.post('/api/zimra/register', requireAdmin, async (req, res) => {
    const b = req.body || {};
    const pid = Number(b.premises_id); const deviceId = Number(b.device_id);
    const env = ['sim', 'test', 'prod'].includes(b.env) ? b.env : 'sim';
    if (!pid || !deviceId || !b.serial_no) return fail(res, 400, 'premises_id, device_id and serial_no are required');
    if (env !== 'sim' && !/^[A-Za-z0-9]{8}$/.test(String(b.activation_key || ''))) return fail(res, 400, '8-character activation key required');
    try {
      const { key, csr } = makeKeyAndCsr(deviceId, b.serial_no);
      let cert = null; let cfg = null;
      const base = { premises_id: pid, device_id: deviceId, serial_no: b.serial_no, env, taxpayer_name: b.taxpayer_name || null, taxpayer_tin: b.taxpayer_tin || null, vat_no: b.vat_no || null };
      const prev = await device(pid);
      if (!prev) await db.prepare('INSERT INTO fiscal_devices (premises_id, device_id, serial_no, env, private_key, updated_at) VALUES (?,?,?,?,?,?)').run(pid, deviceId, b.serial_no, env, key, nowISO());
      await touch(pid, { device_id: deviceId, serial_no: b.serial_no, env, private_key: key, taxpayer_name: base.taxpayer_name, taxpayer_tin: base.taxpayer_tin, vat_no: base.vat_no, day_no: 0, day_status: 'closed', receipt_counter: 0, global_no: 0, last_hash: null });
      if (env !== 'sim') {
        const dev = await device(pid);
        const r = await fdms(dev, FDMS_PATHS.register(deviceId), { deviceID: deviceId, activationKey: String(b.activation_key).toUpperCase(), certificateRequest: csr }, { mtls: false });
        cert = r.certificate;
        await touch(pid, { certificate: cert });
        cfg = await fdms(await device(pid), FDMS_PATHS.getConfig(deviceId), null);
        await touch(pid, { config_json: JSON.stringify(cfg) });
        /* pick the FDMS tax whose percent matches this premises' VAT rate */
        const prem = await db.prepare('SELECT tax_rate FROM premises WHERE id = ?').get(pid);
        const t = (cfg.applicableTaxes || []).find((x) => Number(x.taxPercent) === Number(prem.tax_rate));
        if (t) await touch(pid, { tax_id: t.taxID });
      }
      await touch(pid, { registered_at: nowISO(), ...(b.tax_id !== undefined && b.tax_id !== '' ? { tax_id: Number(b.tax_id) } : {}) });
      if (env === 'sim' && b.tax_id === undefined) await touch(pid, { tax_id: 1 });
      await audit(req.user, 'ZIMRA_REGISTER', `premises ${pid} device ${deviceId} ${env}`, 0);
      res.json({ ok: true, env, registered: true, tax_id: (await device(pid)).tax_id, applicable_taxes: cfg ? cfg.applicableTaxes : null });
    } catch (e) { fail(res, 502, 'Registration failed: ' + e.message); }
  });

  app.post('/api/zimra/retry', requireBackOffice, async (req, res) => {
    const pid = pidOf(req);
    await db.prepare("UPDATE fiscal_queue SET status='pending', attempts=0 WHERE premises_id = ? AND status='failed'").run(pid);
    await drain();
    res.json({ ok: true });
  });

  /* Close the fiscal day (manager, end of trading). Sends the day counters, signed. */
  app.post('/api/zimra/close-day', requireBackOffice, async (req, res) => {
    const pid = pidOf(req); if (!pid) return fail(res, 400, 'premises_id required');
    try {
      await drain();
      const out = await withLock(pid, async () => {
        const dev = await device(pid);
        if (!dev || dev.day_status !== 'open') throw new Error('No fiscal day is open');
        const pending = await db.prepare("SELECT COUNT(*) AS n FROM fiscal_queue WHERE premises_id = ? AND status != 'sent'").get(pid);
        if (pending.n > 0) throw new Error(`${pending.n} receipt(s) not yet accepted by ZIMRA; retry first`);
        const sent = await db.prepare("SELECT receipt_json FROM fiscal_queue WHERE premises_id = ? AND status='sent'").all(pid);
        const sale = {}; const tax = {}; const bal = {};
        for (const r of sent) {
          const w = JSON.parse(r.receipt_json);
          if (w.day !== dev.day_no) continue;
          const rc = w.receipt;
          for (const t of rc.receiptTaxes) { const k = `${rc.receiptCurrency}|${t.taxID}|${Number(t.taxPercent).toFixed(2)}`; sale[k] = (sale[k] || 0) + cents(t.salesAmountWithTax); tax[k] = (tax[k] || 0) + cents(t.taxAmount); }
          for (const p of rc.receiptPayments) { const k = `${rc.receiptCurrency}|${p.moneyTypeCode}`; bal[k] = (bal[k] || 0) + cents(p.paymentAmount); }
        }
        const counters = [];
        for (const [k, v] of Object.entries(sale)) { const [c, id, pc] = k.split('|'); counters.push({ fiscalCounterType: 'SaleByTax', fiscalCounterCurrency: c, fiscalCounterTaxPercent: Number(pc), fiscalCounterTaxID: Number(id), fiscalCounterValue: v / 100 }); }
        for (const [k, v] of Object.entries(tax)) { const [c, id, pc] = k.split('|'); counters.push({ fiscalCounterType: 'SaleTaxByTax', fiscalCounterCurrency: c, fiscalCounterTaxPercent: Number(pc), fiscalCounterTaxID: Number(id), fiscalCounterValue: v / 100 }); }
        for (const [k, v] of Object.entries(bal)) { const [c, m] = k.split('|'); counters.push({ fiscalCounterType: 'BalanceByMoneyType', fiscalCounterCurrency: c, fiscalCounterMoneyType: m, fiscalCounterValue: v / 100 }); }
        const order = { SaleByTax: 0, SaleTaxByTax: 1, BalanceByMoneyType: 4 };
        counters.sort((a, b) => order[a.fiscalCounterType] - order[b.fiscalCounterType] || a.fiscalCounterCurrency.localeCompare(b.fiscalCounterCurrency) || String(a.fiscalCounterTaxID || a.fiscalCounterMoneyType).localeCompare(String(b.fiscalCounterTaxID || b.fiscalCounterMoneyType)));
        const dayDate = String(dev.day_opened).slice(0, 10);
        const text = `${dev.device_id}${dev.day_no}${dayDate}` + counters.filter((c) => c.fiscalCounterValue !== 0).map((c) =>
          `${c.fiscalCounterType.toUpperCase()}${c.fiscalCounterCurrency}${c.fiscalCounterType === 'BalanceByMoneyType' ? String(c.fiscalCounterMoneyType).toUpperCase() : Number(c.fiscalCounterTaxPercent).toFixed(2)}${cents(c.fiscalCounterValue)}`).join('');
        const body = { deviceID: Number(dev.device_id), fiscalDayNo: dev.day_no, fiscalDayCounters: counters, fiscalDayDeviceSignature: sign(dev.private_key, text), receiptCounter: dev.receipt_counter };
        if (dev.env !== 'sim') await fdms(dev, FDMS_PATHS.closeDay(dev.device_id), body);
        await touch(pid, { day_status: 'closed' });
        return { day_no: dev.day_no, receipts: dev.receipt_counter, counters };
      });
      await audit(req.user, 'ZIMRA_CLOSE_DAY', `premises ${pid} day ${out.day_no}`, 0);
      res.json({ ok: true, ...out });
    } catch (e) { fail(res, 409, e.message); }
  });


  /* Demo: sim device + fiscalise recent sales + show the signed receipts. Never touches test/prod devices. */
  app.post('/api/zimra/demo', requireBackOffice, async (req, res) => {
    const pid = pidOf(req); if (!pid) return fail(res, 400, 'premises_id required');
    try {
      let dev = await device(pid);
      if (dev && dev.env !== 'sim') return fail(res, 409, 'This premises has a real ZIMRA device (' + dev.env + '). The demo only runs on a sim device.');
      if (!dev) {
        const prem = await db.prepare('SELECT code, tax_rate FROM premises WHERE id = ?').get(pid);
        if (!prem) return fail(res, 404, 'Unknown premises');
        const { key } = makeKeyAndCsr(9000 + Number(pid), 'DEMO-' + prem.code);
        await db.prepare('INSERT INTO fiscal_devices (premises_id, device_id, serial_no, env, private_key, taxpayer_name, taxpayer_tin, tax_id, registered_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(pid, 9000 + Number(pid), 'DEMO-' + prem.code, 'sim', key, 'Demo Taxpayer (Pvt) Ltd', '0000000000', 1, nowISO(), nowISO());
        dev = await device(pid);
      }
      const orders = await db.prepare("SELECT id FROM orders WHERE premises_id = ? AND status != 'void' ORDER BY id DESC LIMIT 5").all(pid);
      if (!orders.length) return fail(res, 409, 'No sales yet. Ring up a sale at the till first, then run the demo again.');
      for (const o of orders.reverse()) {
        await db.prepare("INSERT INTO fiscal_queue (order_id, premises_id, kind, status, created_at) VALUES (?,?,'invoice','pending',?) ON CONFLICT DO NOTHING").run(o.id, pid, nowISO());
      }
      await drain();
      const rows = await db.prepare("SELECT q.*, o.ref, o.total FROM fiscal_queue q JOIN orders o ON o.id = q.order_id WHERE q.premises_id = ? ORDER BY q.id DESC LIMIT 5").all(pid);
      dev = await device(pid);
      res.json({
        device: { device_id: dev.device_id, serial_no: dev.serial_no, env: dev.env, taxpayer_tin: dev.taxpayer_tin, day_no: dev.day_no, day_status: dev.day_status },
        receipts: rows.reverse().map((r) => {
          const w = r.receipt_json ? JSON.parse(r.receipt_json) : null; const rc = w && w.receipt;
          return { order_ref: r.ref, status: r.status, error: r.last_error, receipt_id: r.receipt_id, verification_code: r.verification_code,
            counter: rc && rc.receiptCounter, global_no: rc && rc.receiptGlobalNo, date: rc && rc.receiptDate, total: r.total,
            tax: rc && rc.receiptTaxes.reduce((a, t) => a + t.taxAmount, 0), lines: rc && rc.receiptLines.length,
            payments: rc && rc.receiptPayments, hash: rc && rc.receiptDeviceSignature.hash, signature: rc && rc.receiptDeviceSignature.signature };
        })
      });
    } catch (e) { fail(res, 500, e.message); }
  });

  app.get('/api/orders/:id/fiscal', ctx.requireAuth, async (req, res) => {
    const q = await db.prepare("SELECT status, receipt_id, verification_code, last_error FROM fiscal_queue WHERE order_id = ? AND kind='invoice'").get(Number(req.params.id));
    res.json(q || { status: 'none' });
  });

  app.locals.zimra = {
    /** Called after each committed sale. Never throws into the sale. */
    async enqueue(orderId, premisesId) {
      try {
        const dev = await device(premisesId);
        if (!dev || !dev.registered_at) return null;
        await db.prepare("INSERT INTO fiscal_queue (order_id, premises_id, kind, status, created_at) VALUES (?,?,'invoice','pending',?) ON CONFLICT DO NOTHING").run(orderId, premisesId, nowISO());
        setImmediate(drain);
        return true;
      } catch (e) { console.error('[zimra] enqueue', e.message); return null; }
    },
    drain,
    _internals: { receiptHashInput, sign, taxString }
  };
};
