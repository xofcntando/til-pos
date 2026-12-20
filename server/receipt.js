'use strict';
/* TIL v8 digital receipt (public share link /r/:token).
   Mobile-first receipt page with QR code, points and account balance,
   plus WhatsApp / SMS / print / copy actions. */

const { qrSvg } = require('./invoice');
const { TZ } = require('./helpers');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function fmtDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return String(iso || '');
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(d).replace(',', '');
  } catch (_) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}

function render(data, opts) {
  const { order, items, premises, operator, payments, customer, brand } = data;
  const bc = brand || { name: premises.brand, color: '#111111', text_color: '#fff' };
  const sym = premises.currency_symbol || '$';
  const m = (n) => sym + (Number(n) || 0).toFixed(2);
  const qr = qrSvg(opts.url || '');
  const shareText = `${premises.name} - Receipt ${order.fiscal_no || order.ref} - ${m(order.total)}\n${opts.url || ''}`;
  const wa = 'https://wa.me/?text=' + encodeURIComponent(shareText);
  const sms = 'sms:?body=' + encodeURIComponent(shareText);
  const hasTip = Number(order.tip || 0) > 0;
  const tenders = payments && payments.length ? payments : [];
  const balance = customer && customer.balance != null ? Number(customer.balance) : null;
  const points = customer && customer.points != null ? Number(customer.points) : null;

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Receipt ${esc(order.fiscal_no || order.ref)} - ${esc(premises.name)}</title>
<meta property="og:title" content="${esc(premises.name)} receipt ${esc(order.ref)}">
<meta property="og:description" content="Total ${esc(m(order.total))} · ${esc(fmtDate(order.created_at))}">
<style>
  :root { --bc:${esc(bc.color)}; --bt:${esc(bc.text_color || '#fff')}; }
  * { box-sizing:border-box; }
  body { margin:0; background:#0b0e13; color:#e8ecf2; font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif; }
  .wrap { max-width:460px; margin:0 auto; padding:18px 14px 40px; }
  .card { background:#141923; border:1px solid #232b3a; border-radius:18px; overflow:hidden; box-shadow:0 16px 40px rgba(0,0,0,.35); }
  .head { background:var(--bc); color:var(--bt); padding:20px 18px 16px; text-align:center; }
  .head .logo { height:40px; max-width:140px; object-fit:contain; display:block; margin:0 auto 6px; }
  .head .bn { font-weight:800; letter-spacing:.08em; text-transform:uppercase; font-size:18px; }
  .head .sub { opacity:.85; font-size:12px; margin-top:2px; }
  .body { padding:16px 18px 18px; }
  .meta { display:flex; justify-content:space-between; gap:10px; font-size:12px; color:#93a1b5; margin-bottom:12px; }
  .row { display:flex; justify-content:space-between; gap:10px; padding:4px 0; font-size:14px; }
  .row.sm { font-size:12px; color:#93a1b5; }
  .row.total { font-size:19px; font-weight:800; border-top:1px solid #232b3a; margin-top:8px; padding-top:10px; }
  .items { border-top:1px dashed #232b3a; border-bottom:1px dashed #232b3a; padding:10px 0; margin:8px 0; }
  .badge { display:inline-block; padding:3px 9px; border-radius:999px; background:#1c2431; color:#93a1b5; font-size:11px; margin-right:5px; }
  .qrbox { text-align:center; margin:16px 0 10px; }
  .qrbox svg { width:150px; height:150px; background:#fff; border-radius:12px; padding:6px; }
  .qrbox small { display:block; color:#93a1b5; font-size:11px; margin-top:5px; }
  .account { background:#1a2230; border:1px solid #2a3546; border-radius:12px; padding:11px 13px; margin-top:12px; }
  .account h4 { margin:0 0 6px; font-size:11px; letter-spacing:.1em; text-transform:uppercase; color:#93a1b5; }
  .account .row { font-size:13px; padding:2px 0; }
  .actions { display:grid; grid-template-columns:1fr 1fr; gap:9px; margin-top:16px; }
  .btn { display:block; text-align:center; text-decoration:none; font-weight:700; font-size:13px; padding:12px 10px; border-radius:11px; border:1px solid #2a3546; background:#1c2431; color:#e8ecf2; cursor:pointer; font-family:inherit; }
  .btn.primary { background:var(--bc); color:var(--bt); border-color:transparent; }
  .btn.full { grid-column:1/-1; }
  .foot { text-align:center; color:#647084; font-size:11px; margin-top:18px; white-space:pre-line; }
</style></head><body>
<div class="wrap">
  <div class="card">
    <div class="head">
      <img class="logo" src="${esc(bc.logo || '/logo.svg')}" alt="">
      <div class="bn">${esc(bc.name || premises.brand)}</div>
      <div class="sub">${esc(premises.name)}${premises.city ? ' · ' + esc(premises.city) : ''}</div>
    </div>
    <div class="body">
      <div class="meta"><span>${order.status === 'void' ? 'VOIDED' : 'Digital receipt'}</span><span>${esc(fmtDate(order.created_at))}</span></div>
      <div class="row"><span>Receipt</span><span><b>${esc(order.fiscal_no || order.ref)}</b></span></div>
      ${order.fiscal_no ? `<div class="row sm"><span>Ref</span><span>${esc(order.ref)}</span></div>` : ''}
      <div class="row sm"><span>Served by</span><span>${esc(operator ? operator.full_name : '-')}</span></div>
      <div style="margin:9px 0 4px">
        <span class="badge">${esc(String(order.order_type || 'takeaway').replace(/_/g, ' '))}</span>
        ${order.table_no ? `<span class="badge">Table ${esc(order.table_no)}</span>` : ''}
        ${order.promo_code ? `<span class="badge">${esc(order.promo_code)}</span>` : ''}
      </div>
      <div class="items">
        ${items.map((i) => `<div class="row"><span>${i.qty} × ${esc(i.name)}</span><span>${esc(m(i.line_total))}</span></div>`).join('')}
      </div>
      <div class="row sm"><span>Subtotal</span><span>${esc(m(order.subtotal))}</span></div>
      ${order.discount > 0 ? `<div class="row sm"><span>Discount</span><span>-${esc(m(order.discount))}</span></div>` : ''}
      ${order.service_charge > 0 ? `<div class="row sm"><span>Service charge</span><span>${esc(m(order.service_charge))}</span></div>` : ''}
      ${order.tax_amount > 0 ? `<div class="row sm"><span>VAT${premises.tax_inclusive ? ' incl.' : ''} ${Number(premises.tax_rate) || 0}%</span><span>${esc(m(order.tax_amount))}</span></div>` : ''}
      ${hasTip ? `<div class="row sm"><span>Tip</span><span>${esc(m(order.tip))}</span></div>` : ''}
      <div class="row total"><span>Total</span><span>${esc(m(order.total))}</span></div>
      ${tenders.map((p) => `<div class="row sm"><span>${esc(String(p.method).toUpperCase())}${p.reference ? ' · ' + esc(p.reference) : ''}</span><span>${esc(m(p.amount))}</span></div>`).join('')}
      ${order.change_due > 0 ? `<div class="row sm"><span>Change</span><span>${esc(m(order.change_due))}</span></div>` : ''}
      ${(order.loyalty_earned > 0 || order.loyalty_redeemed > 0) ? `<div class="row sm"><span>Points this sale</span><span>${order.loyalty_earned > 0 ? '+' + order.loyalty_earned : ''}${order.loyalty_redeemed > 0 ? ' -' + order.loyalty_redeemed : ''}</span></div>` : ''}

      ${customer ? `<div class="account">
        <h4>Customer account</h4>
        <div class="row"><span>${esc(customer.name)}</span><span>${points != null ? points + ' pts' : ''}</span></div>
        ${balance != null ? `<div class="row"><span>${balance >= 0 ? 'Store credit' : 'Account owed'}</span><span>${esc(m(Math.abs(balance)))}</span></div>` : ''}
      </div>` : ''}

      <div class="qrbox">${qr}<small>Scan to open this digital receipt</small></div>
      <div class="actions">
        <a class="btn primary" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>
        <a class="btn" href="${esc(sms)}">SMS</a>
        <button class="btn" id="rcCopy" data-url="${esc(opts.url || '')}">Copy link</button>
        <button class="btn" id="rcPrint">Print / PDF</button>
        <a class="btn full" href="${esc(opts.invoiceUrl || '#')}">Open printable invoice</a>
      </div>
      <div class="foot">${esc(premises.receipt_footer || 'Thank you for your business.')}
Ntando Till · NK-Mods x Ntandomods</div>
    </div>
  </div>
</div>
<script src="/receipt-ui.js"></script>
</body></html>`;
}

module.exports = { render };
