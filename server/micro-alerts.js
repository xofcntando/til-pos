'use strict';

/* ==================================================================== */
/* Ntando Till -> Ladybug Micro alert bridge (optional)                */
/*                                                                      */
/* Env:                                                                 */
/*   MICRO_ALERT_URL     full URL of POST /api/till/alert on Micro      */
/*                       (base URL is also accepted)                    */
/*   MICRO_ALERT_SECRET  shared secret (X-Till-Secret header)           */
/*   MICRO_ALERT_CHAT    default WhatsApp chat JID to forward to        */
/*   REPORT_HOUR         hour (0-23, business timezone) for daily       */
/*                       summary; unset = no daily alert                */
/* ==================================================================== */

const { db } = require('./db');
const { bizDate, TZ } = require('./helpers');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const m = (n) => '$' + (Number(n) || 0).toFixed(2);

function enabled() { return !!String(process.env.MICRO_ALERT_URL || '').trim(); }

function alertUrl() {
  const raw = String(process.env.MICRO_ALERT_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  return /\/api\/till\/alert$/i.test(raw) ? raw : `${raw}/api/till/alert`;
}

async function postAlert(type, text, chatJid) {
  if (!enabled()) return { ok: false, skipped: true, reason: 'MICRO_ALERT_URL not set' };
  const secret = String(process.env.MICRO_ALERT_SECRET || '').trim();
  const body = {
    type,
    text: String(text || '').slice(0, 2000),
    chatJid: chatJid || process.env.MICRO_ALERT_CHAT || null,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  if (timer.unref) timer.unref();
  try {
    const res = await fetch(alertUrl(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { 'X-Till-Secret': secret, Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (_) { data = null; }
    return { ok: res.ok, status: res.status, body: data || raw.slice(0, 200) };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : (e.message || 'request failed') };
  } finally {
    clearTimeout(timer);
  }
}

async function dailySummaryText(date) {
  const prem = await db.prepare('SELECT id, name FROM premises WHERE active = 1 ORDER BY name').all();
  let grandSales = 0;
  let grandOrders = 0;
  const lines = [`🏪 *Ntando Till — daily summary ${date}*`];
  for (const p of prem) {
    const t = await db.prepare(
      `SELECT COUNT(*) AS c, COALESCE(SUM(total),0) AS s FROM orders WHERE premises_id = ? AND biz_date = ? AND status = 'paid'`
    ).get(p.id, date);
    grandSales += Number(t.s) || 0;
    grandOrders += Number(t.c) || 0;
    if (Number(t.c) > 0) lines.push(`• ${p.name}: ${m(t.s)} (${t.c} orders)`);
  }
  lines.push(`💰 Group total: *${m(grandSales)}* across ${grandOrders} orders`);
  return lines.join('\n');
}

async function shiftClosedText(shift, result) {
  const prem = await db.prepare('SELECT name FROM premises WHERE id = ?').get(shift.premises_id);
  const op = await db.prepare('SELECT full_name FROM users WHERE id = ?').get(shift.operator_id);
  const variance = r2(result && result.variance !== undefined ? result.variance : shift.variance);
  return [
    `🔒 *Shift closed* — ${prem ? prem.name : 'Ntando Till'}`,
    `👤 ${op ? op.full_name : 'operator'}`,
    `💵 Expected ${m(result && result.expected !== undefined ? result.expected : shift.expected_cash)}`,
    `🧮 Variance: *${m(variance)}*`,
  ].join('\n');
}

async function sendShiftClosed(shift, result) {
  if (!enabled()) return { ok: false, skipped: true };
  try {
    const text = await shiftClosedText(shift, result);
    return await postAlert('shift-closed', text);
  } catch (e) { return { ok: false, error: e.message }; }
}

let dailyTimer = null;
let lastDaily = '';

function bizHourNow() {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false });
  return Number(f.format(new Date())) % 24;
}

async function tickDaily() {
  if (!enabled()) return;
  const raw = String(process.env.REPORT_HOUR || '').trim();
  if (raw === '') return;
  const hour = Number(raw);
  if (!Number.isFinite(hour) || bizHourNow() !== hour) return;
  const date = bizDate();
  if (lastDaily === date) return;
  lastDaily = date;
  try {
    const text = await dailySummaryText(date);
    await postAlert('daily-summary', text);
  } catch (e) {
    console.error('[til] micro daily alert failed:', e.message);
  }
}

function startDaily() {
  if (dailyTimer) return dailyTimer;
  dailyTimer = setInterval(() => { tickDaily().catch(() => {}); }, 60 * 1000);
  if (dailyTimer.unref) dailyTimer.unref();
  return dailyTimer;
}

function stopDaily() { if (dailyTimer) { clearInterval(dailyTimer); dailyTimer = null; } }

module.exports = {
  enabled,
  alertUrl,
  postAlert,
  dailySummaryText,
  shiftClosedText,
  sendShiftClosed,
  tickDaily,
  startDaily,
  stopDaily,
};
