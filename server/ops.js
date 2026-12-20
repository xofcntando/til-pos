'use strict';
/* Ops: nightly backups, daily close report (email), admin download.
   Env: RESEND_API_KEY, REPORT_EMAIL_TO (comma list), REPORT_FROM, REPORT_HOUR (default 23), BACKUP_KEEP (default 14) */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { db } = require('./db');
const { bizDate, TZ } = require('./helpers');

const BACKUP_DIR = process.env.BACKUP_DIR || path.join(process.cwd(), 'backups');
const KEEP = Number(process.env.BACKUP_KEEP) || 14;
const REPORT_HOUR = process.env.REPORT_HOUR === undefined ? 23 : Number(process.env.REPORT_HOUR);
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const getLog = async (k) => (await db.prepare('SELECT v FROM ops_log WHERE k=?').get(k) || {}).v;
const setLog = async (k, v) => await db.prepare('INSERT INTO ops_log(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));

function localParts() {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false });
  return { hour: Number(f.format(new Date())) % 24, date: bizDate() };
}

async function makeBackup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const file = path.join(BACKUP_DIR, `til-${stamp}.json`);
  await db.backup(file);
  const gz = file + '.gz';
  fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(file)));
  fs.unlinkSync(file);
  const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json.gz')).sort();
  all.slice(0, Math.max(0, all.length - KEEP)).forEach((f) => fs.unlinkSync(path.join(BACKUP_DIR, f)));
  return gz;
}

async function buildReport(date) {
  const prem = await db.prepare('SELECT id, name, brand FROM premises WHERE active = 1 ORDER BY name').all();
  const sym = '$';
  const m = (n) => sym + (Number(n) || 0).toFixed(2);
  let grand = { sales: 0, orders: 0, exp: 0 };
  let html = `<div style="font-family:Arial,sans-serif;max-width:640px"><h2>Daily close - ${esc(date)}</h2>`;
  const text = [`DAILY CLOSE ${date}`];
  for (const p of prem) {
    const t = await db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s, COALESCE(SUM(discount),0) d FROM orders WHERE premises_id=? AND biz_date=? AND status='paid'`).get(p.id, date);
    const v = await db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE premises_id=? AND biz_date=? AND status='void'`).get(p.id, date);
    const pm = await db.prepare(`SELECT payment_method pm, COALESCE(SUM(total),0) s FROM orders WHERE premises_id=? AND biz_date=? AND status='paid' GROUP BY payment_method`).all(p.id, date);
    const vo = await db.prepare(`SELECT u.full_name n, COUNT(*) c FROM orders o JOIN users u ON u.id=o.operator_id WHERE o.premises_id=? AND o.biz_date=? AND o.status='void' GROUP BY u.id`).all(p.id, date);
    const da = await db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) a FROM audit_log WHERE premises_id=? AND action='DISCOUNT_APPROVED' AND substr(at,1,10)=?`).get(p.id, date);
    const sh = await db.prepare(`SELECT s.*, u.full_name FROM shifts s JOIN users u ON u.id=s.operator_id WHERE s.premises_id=? AND s.biz_date=?`).all(p.id, date);
    let ex = 0;
    try { ex = (await db.prepare(`SELECT COALESCE(SUM(amount),0) a FROM expenses WHERE premises_id=? AND biz_date=? AND voided=0`).get(p.id, date)).a; } catch (e) { /* no expenses table */ }
    grand.sales += t.s; grand.orders += t.c; grand.exp += ex;
    const mv = sh.reduce((a, s) => a + (s.mobile_variance || 0), 0);
    const open = sh.filter((s) => s.status === 'open').length;
    const varTot = sh.reduce((a, s) => a + (s.variance || 0), 0);
    html += `<h3 style="margin-bottom:4px">${esc(p.name)}</h3><table cellpadding="4" style="border-collapse:collapse;font-size:14px">
<tr><td>Sales</td><td><b>${m(t.s)}</b> (${t.c} orders)</td></tr>
<tr><td>Payments</td><td>${pm.map((x) => esc(x.pm) + ' ' + m(x.s)).join(' | ') || '-'}</td></tr>
<tr><td>Discounts</td><td>${m(t.d)}</td></tr>
<tr><td>Voids</td><td${v.c ? ' style="color:#c00"' : ''}>${v.c} (${m(v.s)})${vo.length ? ' - ' + vo.map((x) => esc(x.n) + ' x' + x.c).join(', ') : ''}</td></tr>
<tr><td>Big discounts approved</td><td>${da.c} (${m(da.a)})</td></tr>
<tr><td>Expenses</td><td>${m(ex)}</td></tr>
<tr><td>Mobile money variance</td><td${Math.abs(mv) > 0.009 ? ' style="color:#c00"' : ''}>${m(mv)}</td></tr>
<tr><td>Cash variance</td><td${Math.abs(varTot) > 0.009 ? ' style="color:#c00"' : ''}>${m(varTot)} across ${sh.length} shift(s)${open ? ` - <b>${open} still OPEN</b>` : ''}</td></tr></table>`;
    sh.filter((s) => Math.abs(s.variance || 0) > 0.009).forEach((s) => { html += `<div style="color:#c00;font-size:13px">&bull; ${esc(s.full_name)}: variance ${m(s.variance)}</div>`; });
    text.push(`${p.name}: sales ${m(t.s)} (${t.c}), voids ${v.c}, expenses ${m(ex)}, variance ${m(varTot)}${open ? `, ${open} OPEN shift(s)` : ''}`);
  }
  html += `<hr><h3>Group total: ${m(grand.sales)} sales, ${grand.orders} orders, ${m(grand.exp)} expenses</h3></div>`;
  text.push(`GROUP: sales ${m(grand.sales)}, orders ${grand.orders}, expenses ${m(grand.exp)}`);
  return { html, text: text.join('\n'), subject: `Ntando Till daily close ${date} - ${m(grand.sales)}` };
}

async function sendEmail(subject, html, attachments) {
  const key = process.env.RESEND_API_KEY, to = (process.env.REPORT_EMAIL_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!key || !to.length) return { sent: false, reason: 'Set RESEND_API_KEY and REPORT_EMAIL_TO in Render environment' };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.REPORT_FROM || 'Ntando Till <onboarding@resend.dev>', to, subject, html, attachments })
  });
  if (!r.ok) return { sent: false, reason: 'Email provider error ' + r.status + ' ' + (await r.text()).slice(0, 200) };
  return { sent: true };
}

async function runNightly(date, force) {
  const out = {};
  const gz = await makeBackup();
  out.backup = path.basename(gz);
  const rep = await buildReport(date);
  const size = fs.statSync(gz).size;
  const att = size < 12 * 1024 * 1024 ? [{ filename: path.basename(gz), content: fs.readFileSync(gz).toString('base64') }] : undefined;
  out.email = await sendEmail(rep.subject, rep.html, att);
  if (out.email.sent || !force) await setLog('last_nightly', date);
  return out;
}

const devices = new Map(); // `${premises}:${deviceId}` -> info (in memory, rebuilt by heartbeats)

module.exports = function mountOps(app, { requireAdmin, requireBackOffice, requireAuth, fail }) {
  app.post('/api/ops/heartbeat', requireAuth, (req, res) => {
    const b = req.body || {};
    const id = String(b.device_id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    if (!id || !req.user.premises_id) return res.json({ ok: true });
    devices.set(req.user.premises_id + ':' + id, {
      id, premises_id: req.user.premises_id,
      name: String(b.name || 'Till').slice(0, 30), kind: req.user.role === 'kitchen' ? 'kitchen' : 'till',
      user: req.user.full_name || req.user.username,
      printer: ['auto', 'manual'].includes(b.printer) ? b.printer : 'manual',
      printer_state: ['ready','low_paper','no_paper','cover_open','offline','error','unknown','disconnected'].includes(b.printer_state) ? b.printer_state : 'disconnected',
      last_print: Number(b.last_print) || null, seen: Date.now()
    });
    res.json({ ok: true });
  });
  app.get('/api/orders/ready', requireAuth, async (req, res) => {
    if (!req.user.premises_id) return res.json({ orders: [] });
    const rows = await db.prepare(`SELECT id, ref, table_no, order_type, created_at FROM orders
      WHERE premises_id = ? AND biz_date = ? AND status IN ('paid','part_refunded') AND kitchen_status = 'ready'
      ORDER BY id`).all(req.user.premises_id, bizDate());
    res.json({ orders: rows });
  });
  app.get('/api/ops/devices', requireAuth, (req, res) => {
    const now = Date.now();
    for (const [k, v] of devices) if (now - v.seen > 24 * 3600e3) devices.delete(k);
    const list = [...devices.values()].filter((d) => req.user.role === 'admin' || d.premises_id === req.user.premises_id)
      .map((d) => ({ ...d, online: now - d.seen < 90e3, ago: Math.round((now - d.seen) / 1000) }))
      .sort((a, b) => b.online - a.online || a.name.localeCompare(b.name));
    res.json({ devices: list });
  });

  app.get('/api/ops/live', requireBackOffice, async (req, res) => {
    const date = bizDate();
    const own = req.user.role === 'admin' ? null : req.user.premises_id;
    const prem = await db.prepare('SELECT id, name, brand FROM premises WHERE active = 1' + (own ? ' AND id = ?' : '') + ' ORDER BY name').all(...(own ? [own] : []));
    const rows = await Promise.all(prem.map(async (p) => {
      const t = await db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s, MAX(created_at) last FROM orders WHERE premises_id=? AND biz_date=? AND status IN ('paid','part_refunded')`).get(p.id, date);
      const v = (await db.prepare(`SELECT COUNT(*) c FROM orders WHERE premises_id=? AND biz_date=? AND status='void'`).get(p.id, date)).c;
      const open = (await db.prepare(`SELECT COUNT(*) c FROM shifts WHERE premises_id=? AND status='open'`).get(p.id)).c;
      const hr = (await db.prepare(`SELECT COALESCE(SUM(total),0) s FROM orders WHERE premises_id=? AND status IN ('paid','part_refunded') AND created_at >= ?`).get(p.id, new Date(Date.now() - 3600e3).toISOString())).s;
      return { id: p.id, name: p.name, brand: p.brand, orders: t.c, sales: t.s, last_sale: t.last, voids: v, open_shifts: open, last_hour: hr };
    }));
    res.json({ date, updated: new Date().toISOString(), premises: rows, total: rows.reduce((a, r) => a + r.sales, 0), orders: rows.reduce((a, r) => a + r.orders, 0) });
  });
  app.get('/api/ops/report', requireBackOffice, async (req, res) => {
    const r = await buildReport(String(req.query.date || bizDate()));
    res.type('html').send(r.html);
  });
  app.post('/api/ops/report/send', requireAdmin, async (req, res) => {
    try { const rep = await buildReport(String((req.body || {}).date || bizDate())); res.json(await sendEmail(rep.subject, rep.html)); }
    catch (e) { fail(res, 500, e.message); }
  });
  app.get('/api/ops/backup', requireAdmin, async (req, res) => {
    try { const gz = await makeBackup(); res.download(gz, path.basename(gz)); } catch (e) { fail(res, 500, e.message); }
  });
  app.get('/api/ops/status', requireAdmin, async (req, res) => {
    const files = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json.gz')).sort() : [];
    res.json({ backups: files, last_nightly: await getLog('last_nightly') || null, email_configured: !!(process.env.RESEND_API_KEY && process.env.REPORT_EMAIL_TO), report_hour: REPORT_HOUR, tz: TZ });
  });

  setInterval(async () => {
    try {
      const { hour, date } = localParts();
      if (hour === REPORT_HOUR && await getLog('last_nightly') !== date) { await runNightly(date, false); console.log('[til] nightly backup+report done', date); }
    } catch (e) { console.error('[til] nightly failed', e.message); }
  }, 5 * 60 * 1000);
};
