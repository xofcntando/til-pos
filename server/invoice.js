'use strict';
/* TIL receipts & invoices (v7).
 *   /invoice/:token                 80 mm thermal receipt (default)
 *   /invoice/:token?format=58mm     58 mm thermal receipt
 *   /invoice/:token?format=a4       full A4 tax invoice
 * Adds: Code 128 barcode, business-timezone dates, fiscal number, TAX INVOICE
 * title when a tax number is set, VAT summary, savings line, customer block,
 * share/copy/WhatsApp, and fixes the duplicated "Change" line.
 */

const { TZ } = require('./helpers');
const qrcode = require('qrcode-generator');

/** QR code as inline SVG (error correction M). Returns '' if the text cannot be encoded. */
function qrSvg(text) {
  try {
    const q = qrcode(0, 'M');
    q.addData(String(text));
    q.make();
    const n = q.getModuleCount(), quiet = 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
    const size = n + quiet * 2;
    return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  } catch (_) { return ''; }
}

const CODE128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
  '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 ' +
  '113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 ' +
  '431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 ' +
  '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 ' +
  '131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');

/** Code 128 (set B) as an inline SVG. Printable ASCII only; anything else is dropped. */
function barcodeSvg(text, height) {
  const s = String(text || '').replace(/[^\x20-\x7e]/g, '').slice(0, 40);
  if (!s) return '';
  const codes = [104];
  let sum = 104;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i) - 32; codes.push(c); sum += c * (i + 1); }
  codes.push(sum % 103, 106);
  let x = 10, bars = '';
  codes.forEach((c) => {
    const p = CODE128[c];
    for (let i = 0; i < p.length; i++) {
      const w = Number(p[i]);
      if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w}" height="${height}"/>`;
      x += w;
    }
  });
  const width = x + 10;
  return `<svg class="bc" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Barcode ${s.replace(/"/g, '')}"><rect width="${width}" height="${height}" fill="#fff"/><g fill="#000">${bars}</g></svg>`;
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function parseDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? null : d;
}
function fmtDate(iso) {
  const d = parseDate(iso);
  if (!d) return String(iso || '');
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(',', '');
  } catch (_) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}

function render(data, opts) {
  const { order, items, premises, operator, payments, customer, brand } = data;
  const format = ['58mm', 'a4'].includes(opts.format) ? opts.format : '80mm';
  const bc = brand || { name: premises.brand, color: '#111111', text_color: '#ffffff', receipt_style: 'bold' };
  const bstyle = ['bold', 'classic', 'minimal'].includes(bc.receipt_style) ? bc.receipt_style : 'bold';
  const sym = premises.currency_symbol || '$';
  const m = (n) => sym + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const when = fmtDate(order.created_at);
  const typeLabel = (order.order_type || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const isTax = !!premises.tax_number;
  const docTitle = order.status === 'void' ? 'VOIDED' : (isTax ? 'TAX INVOICE' : 'RECEIPT');
  const docNo = order.fiscal_no || order.ref;
  const tenders = payments && payments.length ? payments : null;
  const qtyTotal = items.reduce((a, i) => a + (Number(i.qty) || 0), 0);
  const saved = (Number(order.discount) || 0) + (Number(order.price_saving) || 0);
  const gross = Number(order.total) || 0, vat = Number(order.tax_amount) || 0;
  const net = premises.tax_inclusive ? gross - vat : (Number(order.subtotal) || 0) - (Number(order.discount) || 0);
  const footer = premises.receipt_footer || bc.receipt_footer || 'Thank you for your business.\nKeep this document for any queries.';
  const qr = opts.url ? qrSvg(opts.url) : '';
  const stamp = order.status === 'void' ? '<div class="stamp">VOID</div>'
    : (order.refunded > 0 ? `<div class="stamp">REFUNDED ${esc(m(order.refunded))}</div>` : '');

  const paymentRows = tenders
    ? tenders.map((p) => `<div class="row"><span>${esc(String(p.method).toUpperCase())}</span><span>${m(p.amount)}</span></div>`).join('')
    : `<div class="row"><span>Paid by</span><span>${esc(String(order.payment_method || '').toUpperCase())}</span></div>` +
      (order.payment_method === 'cash' && order.tendered > 0 ? `<div class="row"><span>Cash tendered</span><span>${m(order.tendered)}</span></div>` : '');
  const changeRow = order.change_due > 0 ? `<div class="row b"><span>Change</span><span>${m(order.change_due)}</span></div>` : '';

  const totalsRows = `
    <div class="row"><span>Subtotal</span><span>${m(order.subtotal)}</span></div>
    ${order.discount > 0 ? `<div class="row"><span>Discount${order.promo_code ? ' (' + esc(order.promo_code) + ')' : ''}</span><span>-${m(order.discount)}</span></div>` : ''}
    ${order.price_saving > 0 ? `<div class="row"><span>Price rule saving</span><span>-${m(order.price_saving)}</span></div>` : ''}
    ${order.service_charge > 0 ? `<div class="row"><span>Service charge</span><span>${m(order.service_charge)}</span></div>` : ''}
    ${order.delivery_fee > 0 ? `<div class="row"><span>Delivery</span><span>${m(order.delivery_fee)}</span></div>` : ''}
    ${Number(order.tip || 0) > 0 ? `<div class="row"><span>Tip</span><span>${m(order.tip)}</span></div>` : ''}`;
  const vatRows = vat > 0 ? `
    <div class="row sm"><span>Net amount</span><span>${m(net)}</span></div>
    <div class="row sm"><span>VAT ${Number(premises.tax_rate) || 0}%${premises.tax_inclusive ? ' (incl.)' : ''}</span><span>${m(vat)}</span></div>` : '';
  const loyaltyRows = `
    ${order.loyalty_earned > 0 ? `<div class="row sm"><span>Points earned</span><span>+${order.loyalty_earned}</span></div>` : ''}
    ${order.loyalty_redeemed > 0 ? `<div class="row sm"><span>Points redeemed</span><span>-${order.loyalty_redeemed}</span></div>` : ''}
    ${customer && customer.points != null ? `<div class="row sm"><span>Points balance</span><span>${customer.points}</span></div>` : ''}
    ${customer && customer.balance != null ? `<div class="row sm"><span>${Number(customer.balance) >= 0 ? 'Store credit' : 'Account owed'}</span><span>${m(Math.abs(Number(customer.balance)))}</span></div>` : ''}`;


  const A4_STYLES = { modern: 'Modern', classic: 'Classic', minimal: 'Minimal', bold: 'Bold', elegant: 'Elegant' };
  const style = A4_STYLES[opts.style] ? opts.style : (A4_STYLES[bc.invoice_style] ? bc.invoice_style : 'modern');
  const styleCss = {
    modern: '',
    classic: `
  .inv-classic { font-family:Georgia,"Times New Roman",serif; border-radius:0; }
  .inv-classic::before { display:none; }
  .inv-classic .brandhead { background:none !important; color:var(--bc) !important; border-bottom:3px double var(--bc); margin:0 0 22px; padding:12mm 0 6mm; }
  .inv-classic .a4meta > div { background:none; border:0; border-top:1px solid #111; border-radius:0; padding:10px 0; }
  .inv-classic .a4meta .big { font-family:Georgia,serif; letter-spacing:.12em; }
  .inv-classic table { border:0; border-radius:0; border-top:2px solid #111; border-bottom:2px solid #111; }
  .inv-classic th { background:none; color:#111; border-bottom:1px solid #111; }
  .inv-classic tbody tr:nth-child(even) td { background:none; }
  .inv-classic td { border-bottom:1px dotted #bbb; }
  .inv-classic .totals { background:none; border:0; border-radius:0; padding:6px 0; }
  .inv-classic .total { background:none; color:#111; border-top:2px solid #111; border-bottom:2px solid #111; border-radius:0; margin:8px 0; padding:8px 0; }
  .inv-classic .saved { background:none; border:1px dashed #166534; }`,
    minimal: `
  .inv-minimal { border-radius:0; }
  .inv-minimal::before { display:none; }
  .inv-minimal .brandhead { background:none !important; color:#111 !important; margin:0 0 20px; padding:14mm 0 6mm; }
  .inv-minimal .brandhead .bn { font-weight:300; letter-spacing:.3em; }
  .inv-minimal .a4meta > div { background:none; border:0; padding:0; }
  .inv-minimal .a4meta .big { font-weight:300; letter-spacing:.2em; color:#111; }
  .inv-minimal table { border:0; border-radius:0; }
  .inv-minimal th { background:none; color:#6b7280; border-bottom:1px solid #111; padding-left:0; padding-right:0; }
  .inv-minimal td { padding-left:0; padding-right:0; }
  .inv-minimal tbody tr:nth-child(even) td { background:none; }
  .inv-minimal .totals { background:none; border:0; padding:0; }
  .inv-minimal .total { background:none; color:#111; border-top:1px solid #111; border-radius:0; margin:8px 0; padding:10px 0; font-weight:300; font-size:24px; }
  .inv-minimal .qrbox .qr { border:0; }`,
    bold: `
  .inv-bold::before { height:0; }
  .inv-bold .brandhead { background:#111 !important; color:#fff !important; padding:14mm 16mm 10mm; border-bottom:8px solid var(--bc); }
  .inv-bold .brandhead .bn { font-size:30px; font-weight:900; }
  .inv-bold .a4meta > div { background:#fff; border:2px solid #111; border-radius:0; }
  .inv-bold .a4meta .big { color:#111; font-weight:900; font-size:28px; }
  .inv-bold table { border:2px solid #111; border-radius:0; }
  .inv-bold th { background:#111; color:#fff; }
  .inv-bold tbody tr:nth-child(even) td { background:#f3f4f6; }
  .inv-bold .totals { background:#fff; border:2px solid #111; border-radius:0; }
  .inv-bold .total { background:var(--bc); color:var(--bt); border-radius:0; font-size:24px; font-weight:900; }
  .inv-bold .saved { border-radius:0; }`,
    elegant: `
  .inv-elegant { font-family:"Helvetica Neue",Helvetica,Arial,sans-serif; border-radius:0; }
  .inv-elegant::before { height:0; }
  .inv-elegant .brandhead { background:none !important; color:#111 !important; justify-content:space-between; border-bottom:1px solid #d9dce1; margin:0 0 22px; padding:14mm 0 8mm; }
  .inv-elegant .brandhead .bn { color:var(--bc); font-weight:700; letter-spacing:.2em; }
  .inv-elegant .a4meta > div { background:none; border:0; border-left:3px solid var(--bc); border-radius:0; padding:2px 0 2px 14px; }
  .inv-elegant .a4meta .big { font-size:20px; letter-spacing:.2em; }
  .inv-elegant table { border:0; border-radius:0; }
  .inv-elegant th { background:none; color:var(--bc); border-bottom:2px solid var(--bc); }
  .inv-elegant tbody tr:nth-child(even) td { background:none; }
  .inv-elegant td { border-bottom:1px solid #eef0f3; }
  .inv-elegant .totals { background:#faf8f5; border:0; border-radius:4px; }
  .inv-elegant .total { background:none; color:var(--bc); border-top:2px solid var(--bc); border-radius:0; margin:8px 0; padding:10px 0; }`
  };

  const css = `
  :root { --bc:${esc(bc.color)}; --bt:${esc(bc.text_color)}; }
  * { box-sizing:border-box; }
  body { margin:0; padding:16px; background:#eef0f3; color:#000; font-family: ui-monospace,"SF Mono",Menlo,Consolas,monospace; }
  .toolbar { max-width:${format === 'a4' ? '210mm' : '80mm'}; margin:0 auto 12px; display:flex; flex-wrap:wrap; gap:6px; font-family:system-ui,sans-serif; }
  .toolbar button, .toolbar a { flex:1 1 auto; padding:9px 10px; border:0; border-radius:8px; background:var(--bc); color:var(--bt); font:600 12.5px system-ui,sans-serif; text-align:center; text-decoration:none; cursor:pointer; }
  .toolbar .alt { background:#dde1e7; color:#111827; }
  .toolbar .on { outline:2px solid #111827; outline-offset:1px; }
  .receipt { background:#fff; margin:0 auto; position:relative; box-shadow:0 8px 28px rgba(0,0,0,.16); overflow:hidden; }
  .blogo { height:40px; max-width:150px; object-fit:contain; display:block; margin:0 auto 4px; }
  .brandhead { text-align:center; }
  .brandhead .bn { font-weight:800; letter-spacing:.08em; text-transform:uppercase; line-height:1.15; }
  .brandhead .bt { font-size:9.5px; margin-top:3px; }
  .brand-bold .brandhead { background:var(--bc); color:var(--bt); -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .brand-classic .brandhead { border-bottom:3px double var(--bc); color:var(--bc); padding-bottom:8px !important; }
  .brand-minimal .brandhead { color:var(--bc); }
  .stamp { position:absolute; top:34%; left:50%; transform:translate(-50%,-50%) rotate(-18deg); border:3px solid #c0262d; color:#c0262d; font:800 22px system-ui,sans-serif; letter-spacing:.12em; padding:4px 12px; opacity:.55; pointer-events:none; white-space:nowrap; }
  .bc { display:block; width:100%; height:42px; margin:8px 0 2px; }
  .refline { text-align:center; font-size:9px; letter-spacing:.16em; }
  .rule { border-top:1px dashed #555; margin:9px 0; }
  .row { display:flex; justify-content:space-between; gap:8px; line-height:1.55; }
  .row.b { font-weight:700; } .row.sm { color:#333; }
  .row span:last-child { text-align:right; white-space:nowrap; }
  .foot { text-align:center; margin-top:12px; line-height:1.6; white-space:pre-line; }
  .saved { text-align:center; font-weight:700; border:1px dashed #000; padding:4px; margin:8px 0; }
  .qrbox { text-align:center; margin:10px 0 2px; } .qrbox .qr { width:30mm; height:30mm; } .qrbox small { display:block; font-size:8.5px; margin-top:2px; }
  .doc { text-align:center; font-weight:800; letter-spacing:.14em; margin:2px 0 6px; }`;

  const thermalCss = `
  .receipt { width:${format === '58mm' ? '54mm' : '72mm'}; padding:0 ${format === '58mm' ? '3mm' : '5mm'} 8mm; font-size:${format === '58mm' ? '9.5px' : '10.5px'}; }
  .brandhead { margin:0 -${format === '58mm' ? '3mm' : '5mm'} 10px; padding:7mm 4mm 6mm; }
  .brand-classic .brandhead, .brand-minimal .brandhead { margin:8mm 0 8px; padding:0 0 8px; }
  .brandhead .bn { font-size:${format === '58mm' ? '16px' : '19px'}; }
  .center { text-align:center; line-height:1.5; font-size:.95em; }
  .item { margin-bottom:4px; } .item .d { display:flex; justify-content:space-between; padding-left:8px; font-size:.95em; }
  .total { display:flex; justify-content:space-between; font-size:${format === '58mm' ? '14px' : '16px'}; font-weight:800; margin:8px 0 4px; padding:5px 6px; background:#000; color:#fff; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .foot { font-size:.88em; }
  @page { size:${format === '58mm' ? '58mm' : '80mm'} auto; margin:3mm; }
  @media print { body{background:#fff;padding:0} .toolbar{display:none} .receipt{box-shadow:none;width:auto;padding:0} .receipt.brand-bold .brandhead{margin-top:0} }`;

  const a4Css = `
  body { font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  .receipt { width:210mm; min-height:297mm; padding:0 16mm 16mm; font:13px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; border-radius:6px; font-variant-numeric:tabular-nums; }
  .receipt::before { content:""; display:block; height:6px; margin:0 -16mm; background:linear-gradient(90deg,var(--bc),color-mix(in srgb,var(--bc) 45%,#fff)); -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .brandhead { text-align:left; display:flex; align-items:center; gap:16px; margin:0 -16mm 22px; padding:10mm 16mm 8mm; }
  .brand-minimal .brandhead, .brand-classic .brandhead { margin:0 0 22px; padding:10mm 0 8mm; }
  .brandhead .blogo { margin:0; height:56px; max-width:180px; }
  .brandhead .bn { font-size:24px; letter-spacing:.06em; }
  .a4meta { display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:22px; }
  .a4meta > div { background:#f6f7f9; border:1px solid #e6e9ee; border-radius:10px; padding:14px 16px; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .a4meta h4 { margin:0 0 4px; font-size:10px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; color:#6b7280; }
  .a4meta .big { font-size:24px; font-weight:800; letter-spacing:.05em; color:var(--bc); margin-bottom:6px; }
  .a4meta .row span:first-child { color:#6b7280; }
  .a4meta .row span:last-child { font-weight:600; }
  table { width:100%; border-collapse:separate; border-spacing:0; margin:6px 0 18px; border:1px solid #e6e9ee; border-radius:10px; overflow:hidden; }
  th { text-align:left; font-size:10px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; background:var(--bc); color:var(--bt); padding:10px 12px; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  td { padding:10px 12px; border-bottom:1px solid #eef0f3; }
  tbody tr:nth-child(even) td { background:#fafbfc; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  tbody tr:last-child td { border-bottom:0; }
  td:first-child { color:#9ca3af; width:34px; }
  th.r, td.r { text-align:right; }
  .totals { margin-left:auto; width:320px; background:#f6f7f9; border:1px solid #e6e9ee; border-radius:10px; padding:10px 16px 14px; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .totals .row { font-size:13px; }
  .totals .row.sm { font-size:12px; }
  .total { display:flex; justify-content:space-between; align-items:center; font-size:20px; font-weight:800; padding:10px 14px; margin:8px -6px 6px; border-radius:8px; background:var(--bc); color:var(--bt); -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .saved { border:0; background:#e8f7ee; color:#166534; border-radius:8px; padding:8px 12px; margin:10px 0 0 auto; text-align:right; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .bc { width:260px; margin:18px 0 2px; } .qrbox { text-align:left; } .qrbox .qr { width:34mm; height:34mm; border:1px solid #e6e9ee; border-radius:6px; }
  .a4codes { display:flex; align-items:flex-end; justify-content:space-between; gap:20px; margin-top:24px; } .refline { text-align:left; color:#6b7280; }
  .foot { text-align:left; font-size:12px; color:#555; border-top:1px solid #e6e9ee; padding-top:14px; margin-top:22px; }
  .stamp { top:42%; font-size:48px; }
  @page { size:A4; margin:0; }
  @media (max-width:820px) { .receipt{width:100%;min-height:0;padding:0 5vw 6vw} .receipt::before,.brandhead{margin-left:-5vw;margin-right:-5vw} .brandhead{padding-left:5vw;padding-right:5vw} .a4meta{grid-template-columns:1fr} .totals{width:100%} .a4codes{flex-direction:column;align-items:flex-start} .bc{width:100%} .toolbar{max-width:100%} }
  @media print { body{background:#fff;padding:0} .toolbar{display:none} .receipt{box-shadow:none;border-radius:0;width:210mm} }`;

  const head = `
  <div class="brandhead">
    <img class="blogo" src="${esc(bc.logo || '/logo.svg')}" alt="" />
    <div><div class="bn">${esc(bc.name || premises.brand)}</div>${bc.tagline ? `<div class="bt">${esc(bc.tagline)}</div>` : ''}</div>
  </div>`;
  const addr = [premises.name, premises.address, premises.city].filter(Boolean).map(esc).join('<br>');
  const contact = [premises.phone ? 'Tel ' + esc(premises.phone) : '', premises.tax_number ? 'VAT/Tax no. ' + esc(premises.tax_number) : '']
    .filter(Boolean).join('<br>');

  let body;
  if (format === 'a4') {
    body = `${head}
    <div class="a4meta">
      <div><div class="big">${esc(docTitle)}</div>
        <div class="row"><span>Number</span><span>${esc(docNo)}</span></div>
        ${order.fiscal_no ? `<div class="row"><span>Ref</span><span>${esc(order.ref)}</span></div>` : ''}
        <div class="row"><span>Date</span><span>${esc(when)}</span></div>
        <div class="row"><span>Served by</span><span>${esc(operator ? operator.full_name : '-')}</span></div>
        ${typeLabel ? `<div class="row"><span>Type</span><span>${esc(typeLabel)}${order.table_no ? ' - Table ' + esc(order.table_no) : ''}</span></div>` : ''}
      </div>
      <div><h4>From</h4>${addr}<br>${contact}
        <h4 style="margin-top:12px">Bill to</h4>${customer ? esc(customer.name) + (customer.phone ? '<br>' + esc(customer.phone) : '') + (customer.email ? '<br>' + esc(customer.email) : '') : 'Walk-in customer'}
      </div>
    </div>
    <table><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr></thead><tbody>
      ${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.name)}</td><td class="r">${i.qty}</td><td class="r">${m(i.unit_price)}</td><td class="r">${m(i.line_total)}</td></tr>`).join('')}
    </tbody></table>
    <div class="totals">${totalsRows}${vatRows}
      <div class="total"><span>TOTAL</span><span>${m(order.total)}</span></div>
      ${paymentRows}${changeRow}${loyaltyRows}
    </div>
    ${saved > 0 ? `<div class="saved" style="max-width:300px">You saved ${m(saved)}</div>` : ''}
    <div class="a4codes"><div>${barcodeSvg(order.ref, 46)}<div class="refline">${esc(order.ref)}</div></div>
      <div class="qrbox">${qr}<small>Scan to view this invoice online</small></div></div>
    <div class="foot">${esc(footer)}<br><br>Ntando Till - Till Operator System</div>`;
  } else {
    body = `${head}
    <div class="center"><b>${esc(premises.name).toUpperCase()}</b><br>${[premises.address, premises.city].filter(Boolean).map(esc).join(', ')}${premises.phone ? '<br>Tel ' + esc(premises.phone) : ''}${premises.tax_number ? '<br>VAT/Tax no. ' + esc(premises.tax_number) : ''}</div>
    <div class="rule"></div>
    <div class="doc">${esc(docTitle)}</div>
    <div class="row"><span>No.</span><span>${esc(docNo)}</span></div>
    ${order.fiscal_no ? `<div class="row sm"><span>Ref</span><span>${esc(order.ref)}</span></div>` : ''}
    <div class="row"><span>Date</span><span>${esc(when)}</span></div>
    <div class="row"><span>Served by</span><span>${esc(operator ? operator.full_name : '-')}</span></div>
    ${typeLabel ? `<div class="row"><span>Type</span><span>${esc(typeLabel)}</span></div>` : ''}
    ${order.table_no ? `<div class="row"><span>Table</span><span>${esc(order.table_no)}</span></div>` : ''}
    ${customer ? `<div class="row"><span>Customer</span><span>${esc(customer.name)}</span></div>` : ''}
    <div class="rule"></div>
    ${items.map((i) => `<div class="item"><div>${esc(i.name)}</div><div class="d"><span>${i.qty} x ${m(i.unit_price)}</span><span>${m(i.line_total)}</span></div></div>`).join('')}
    <div class="rule"></div>
    <div class="row sm"><span>${qtyTotal} item${qtyTotal === 1 ? '' : 's'}</span><span></span></div>
    ${totalsRows}
    <div class="total"><span>TOTAL</span><span>${m(order.total)}</span></div>
    ${vatRows}
    <div class="rule"></div>
    ${paymentRows}${changeRow}
    ${saved > 0 ? `<div class="saved">You saved ${m(saved)}</div>` : ''}
    ${loyaltyRows}
    <div class="qrbox">${qr}<small>Scan to view this ${isTax ? 'invoice' : 'receipt'} online</small></div>
    ${barcodeSvg(order.ref, 46)}<div class="refline">${esc(order.ref)}</div>
    <div class="foot">${esc(footer)}<br><br>Ntando Till - Till Operator System</div>`;
  }

  const base = '/invoice/' + encodeURIComponent(opts.token);
  const fmtLink = (f, label) => `<a class="alt${format === f ? ' on' : ''}" href="${base}?format=${f}${f === 'a4' ? '&style=' + style : ''}">${label}</a>`;
  const styleBar = format === 'a4' ? `<div class="toolbar" style="margin-top:-6px"><span style="align-self:center;font:600 12px system-ui;color:#555;padding:0 4px">Style:</span>${Object.keys(A4_STYLES).map((k) => `<a class="alt${style === k ? ' on' : ''}" href="${base}?format=a4&style=${k}">${A4_STYLES[k]}</a>`).join('')}</div>` : '';
  const shareText = encodeURIComponent(`${premises.name} - ${docTitle} ${docNo} - ${m(order.total)}\n`);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(docTitle)} ${esc(docNo)} - ${esc(premises.name)}</title>
<style>${css}${format === 'a4' ? a4Css + styleCss[style] : thermalCss}</style></head><body>
<div class="toolbar" data-path="${esc(base)}" data-share="${esc(decodeURIComponent(shareText))}">
  <button id="pr">Print</button>
  ${fmtLink('80mm', '80mm')}${fmtLink('58mm', '58mm')}${fmtLink('a4', 'A4')}
  <button class="alt" id="cp">Copy link</button>
  <a class="alt" id="wa" href="#" target="_blank" rel="noopener">WhatsApp</a>
  <button class="alt" id="cl">Close</button>
</div>
${styleBar}
<div class="receipt brand-${bstyle}${format === 'a4' ? ' inv-' + style : ''}">${stamp}${body}</div>
<script src="/invoice-ui.js"></script>
${opts.auto ? '<script src="/po-print.js"></script>' : ''}
</body></html>`;
}

module.exports = { render, qrSvg, barcodeSvg, fmtDate };
