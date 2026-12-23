/* ==========================================================================
   TIL v4 - brands, turnover, expenses & profit and loss
   Built by NK-Mods x Ntandomods

   Loaded after v3.js. Adds three back-office views and the brand banner
   shown on the till receipt. Reuses $, $$, esc, api, state, toast,
   openModal, closeModal and renderBackoffice from app.js / v3.js.
   ========================================================================== */
'use strict';

(function () {
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const fmt = (sym, n) => {
    const v = Number(n) || 0;
    return (v < 0 ? '-' : '') + (sym || '$') + Math.abs(v).toFixed(2);
  };
  const isAdmin = () => state.user && state.user.role === 'admin';

  function secHead(text, right) {
    return `<div class="sec-head"><h3>${esc(text)}</h3><div class="sh-line"></div>${right || ''}</div>`;
  }

  function tile(label, value, opts = {}) {
    const d = opts.delta;
    const dir = d > 0 ? 'up' : d < 0 ? 'down' : '';
    const arrow = d > 0 ? '\u25b2' : d < 0 ? '\u25bc' : '\u2022';
    return `<div class="tile ${opts.accent || ''}">
      <div class="tile-top"><span class="tile-icon">${opts.icon || ''}</span>
        <span class="tile-label">${esc(label)}</span></div>
      <div class="tile-value${String(value).length > 10 ? ' small' : ''}">${esc(value)}</div>
      <div class="tile-foot">${d != null && d !== 0 ? `<span class="delta ${dir}">${arrow} ${Math.abs(d).toFixed(1)}%</span>` : ''}
        <span class="tile-hint">${esc(opts.hint || '')}</span></div>
    </div>`;
  }

  function meter(pct, tone) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    return `<div class="meter ${tone || ''}"><i style="width:${p}%"></i></div>`;
  }

  function bars(rows, sym) {
    if (!rows.length) return '<div class="empty-state">No data for this period.</div>';
    const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
    const dense = rows.length > 20;
    return `<div class="bars v4-bars ${dense ? 'dense' : ''}">${rows.map((r) => {
      const v = Number(r.value) || 0;
      const h = Math.max(v > 0 ? 3 : 1, Math.round((v / max) * 100));
      return `<div class="bar-col" title="${esc(r.title)}: ${esc(fmt(sym, v))}">
        <i style="height:${h}%"></i><span>${esc(r.label)}</span></div>`;
    }).join('')}</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Date helpers (all ISO strings, calendar arithmetic in UTC)           */
  /* ------------------------------------------------------------------ */

  const isoToday = () => {
    const t = new Date();
    return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  function shiftDate(iso, period, dir) {
    const d = new Date(iso + 'T12:00:00Z');
    if (period === 'day') d.setUTCDate(d.getUTCDate() + dir);
    else if (period === 'week') d.setUTCDate(d.getUTCDate() + 7 * dir);
    else if (period === 'year') d.setUTCFullYear(d.getUTCFullYear() + dir);
    else { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + dir); }
    return d.toISOString().slice(0, 10);
  }

  /* ------------------------------------------------------------------ */
  /* Shared period toolbar                                                */
  /* ------------------------------------------------------------------ */

  function qs(f, withScope) {
    const p = new URLSearchParams();
    p.set('period', f.period);
    if (f.period === 'custom') { p.set('from', f.from); p.set('to', f.to); } else { p.set('date', f.date); }
    if (withScope && isAdmin()) {
      if (f.premises_id) p.set('premises_id', f.premises_id);
      if (f.brand_id) p.set('brand_id', f.brand_id);
    }
    return p.toString();
  }

  function periodBar(f, scopeFilters, extra) {
    const periods = ['day', 'week', 'month', 'year', 'custom'];
    return `<div class="v4-bar">
      <div class="seg" id="v4Seg">${periods.map((p) =>
        `<button data-p="${p}" class="${f.period === p ? 'on' : ''}">${p[0].toUpperCase() + p.slice(1)}</button>`).join('')}</div>
      ${f.period === 'custom'
        ? `<input class="input v4-in" type="date" id="v4From" value="${esc(f.from)}" />
           <span class="tile-hint">to</span>
           <input class="input v4-in" type="date" id="v4To" value="${esc(f.to)}" />`
        : `<button class="btn btn-ghost btn-sm" id="v4Prev">\u2039</button>
           <input class="input v4-in" type="date" id="v4Date" value="${esc(f.date)}" />
           <button class="btn btn-ghost btn-sm" id="v4Next">\u203a</button>
           <button class="btn btn-ghost btn-sm" id="v4Today">Today</button>`}
      ${scopeFilters || ''}
      <span class="tb-spacer"></span>
      ${extra || ''}
    </div>`;
  }

  function bindPeriodBar(f, reload) {
    $$('#v4Seg button').forEach((b) => b.addEventListener('click', () => {
      f.period = b.dataset.p;
      if (f.period === 'custom' && !f.from) { f.from = shiftDate(f.date, 'month', 0); f.to = f.date; }
      reload();
    }));
    const on = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
    on('#v4Prev', () => { f.date = shiftDate(f.date, f.period, -1); reload(); });
    on('#v4Next', () => { f.date = shiftDate(f.date, f.period, 1); reload(); });
    on('#v4Today', () => { f.date = isoToday(); reload(); });
    const bind = (sel, key) => { const el = $(sel); if (el) el.addEventListener('change', () => { if (el.value) { f[key] = el.value; reload(); } }); };
    bind('#v4Date', 'date'); bind('#v4From', 'from'); bind('#v4To', 'to');
    const prem = $('#v4Premises'); if (prem) prem.addEventListener('change', () => { f.premises_id = prem.value; if (prem.value) f.brand_id = ''; reload(); });
    const br = $('#v4Brand'); if (br) br.addEventListener('change', () => { f.brand_id = br.value; if (br.value) f.premises_id = ''; reload(); });
  }

  async function scopeFilters(f) {
    if (!isAdmin()) return '';
    const [prem] = await Promise.all([api('/api/manage/premises')]);
    return `<select class="input v4-in" id="v4Premises"><option value="">All premises</option>
        ${prem.map((p) => `<option value="${p.id}" ${String(f.premises_id) === String(p.id) ? 'selected' : ''}>${esc(p.code)} - ${esc(p.name)}</option>`).join('')}</select>
      <select class="input v4-in" id="v4Brand"><option value="">All brands</option>
        ${(state.brands || []).map((b) => `<option value="${b.id}" ${String(f.brand_id) === String(b.id) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`;
  }

  /* ------------------------------------------------------------------ */
  /* TURNOVER                                                             */
  /* ------------------------------------------------------------------ */

  const tv = { period: 'month', date: isoToday(), from: '', to: '', premises_id: '', brand_id: '' };

  function periodLabel(d) {
    if (d.period === 'day') return d.from;
    if (d.period === 'year') return d.from.slice(0, 4);
    if (d.period === 'month') return new Date(d.from + 'T12:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `${d.from} to ${d.to}`;
  }

  const curPanel = (rows) => {
    rows = rows || [];
    const by = {};
    rows.forEach((r) => { const o = by[r.currency] = by[r.currency] || { n: 0, orig: 0, usd: 0 }; o.n += r.n; o.orig += Number(r.orig); o.usd += Number(r.usd); });
    const tot = rows.reduce((a, r) => a + Number(r.usd), 0);
    return `<div class="panel" style="margin-top:14px"><div class="panel-head"><h2>Takings by currency &amp; payment type</h2><span class="ph-sub">USD value at the rate used on each sale</span></div>
      <div class="panel-body tight">${rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Currency</th><th>Payment type</th><th class="num">Payments</th><th class="num">Amount (in currency)</th><th class="num">USD value</th><th class="num">Share</th></tr></thead><tbody>
      ${Object.keys(by).map((c) => `<tr style="font-weight:700"><td>${esc(c)}</td><td>All types</td><td class="num">${by[c].n}</td><td class="num">${by[c].orig.toFixed(2)} ${esc(c)}</td><td class="num">${by[c].usd.toFixed(2)}</td><td class="num">${(tot ? by[c].usd / tot * 100 : 0).toFixed(1)}%</td></tr>`).join('')}
      ${rows.map((r) => `<tr><td style="color:var(--text-dim)">${esc(r.currency)}</td><td>${esc(r.method)}</td><td class="num">${r.n}</td><td class="num">${Number(r.orig).toFixed(2)} ${esc(r.currency)}</td><td class="num">${Number(r.usd).toFixed(2)}</td><td class="num">${(tot ? Number(r.usd) / tot * 100 : 0).toFixed(1)}%</td></tr>`).join('')}
      <tr><td colspan="4"><b>Total (USD)</b></td><td class="num"><b>${tot.toFixed(2)}</b></td><td></td></tr></tbody></table></div>` : '<div class="empty-state">No payments in this period.</div>'}</div></div>`;
  };

  async function viewTurnover(content) {
    const [d, filters] = await Promise.all([api('/api/turnover?' + qs(tv, true)), scopeFilters(tv)]);
    const sym = d.currency_symbol || '$';
    const c = d.current;
    const reload = () => viewTurnover(content).catch((e) => { content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; });

    const label = (b) => {
      if (d.granularity === 'month') return b.slice(5);
      return d.period === 'year' ? b.slice(5) : b.slice(8);
    };
    const chart = bars(d.series.map((s) => ({ label: label(s.bucket), title: s.bucket, value: s.turnover })), sym);

    const tgt = d.target.amount > 0;
    const pctOfTarget = d.target.pct || 0;
    const mixTotal = (rows) => rows.reduce((s, r) => s + Number(r.amount), 0) || 1;

    content.innerHTML = `
      ${periodBar(tv, filters, `
        ${(isAdmin() || state.user.role === 'manager') ? '<button class="btn btn-ghost btn-sm" id="tvTargets">Set targets</button>' : ''}
        <button class="btn btn-ghost btn-sm" id="tvCsv">Export CSV</button>`)}

      <div class="v4-headline">
        <div>
          <div class="v4-eyebrow">${esc(d.period)} turnover \u00b7 ${esc(periodLabel(d))}</div>
          <div class="v4-big">${esc(fmt(sym, c.turnover))}</div>
          <div class="tile-hint">excluding VAT, after refunds \u00b7 compared with ${esc(d.previous.from)} to ${esc(d.previous.to)}:
            <strong>${esc(fmt(sym, d.previous.turnover))}</strong>
            ${d.change.turnover != null ? `<span class="delta ${d.change.turnover >= 0 ? 'up' : 'down'}">${d.change.turnover >= 0 ? '\u25b2' : '\u25bc'} ${Math.abs(d.change.turnover).toFixed(1)}%</span>` : ''}</div>
        </div>
        <div class="v4-target">
          ${tgt ? `
            <div class="v4-eyebrow">Target ${esc(fmt(sym, d.target.amount))}</div>
            ${meter(pctOfTarget, pctOfTarget >= 100 ? 'ok' : pctOfTarget >= 60 ? 'info' : 'warn')}
            <div class="tile-hint">${pctOfTarget.toFixed(1)}% reached${d.projection ? ` \u00b7 on pace for ${esc(fmt(sym, d.projection.projected_turnover))}` : ''}</div>`
          : `<div class="v4-eyebrow">No target set</div>
             <div class="tile-hint">${d.projection ? `On pace for ${esc(fmt(sym, d.projection.projected_turnover))} this ${esc(d.period)}` : 'Use Set targets to track a monthly goal.'}</div>`}
        </div>
      </div>

      <div class="tile-grid">
        ${tile('Net receipts', fmt(sym, c.net_receipts), { icon: '\ud83d\udcb0', accent: 'brand', hint: 'incl. VAT, after refunds' })}
        ${tile('VAT collected', fmt(sym, c.vat), { icon: '\ud83e\uddfe', hint: 'owed to the tax authority' })}
        ${tile('Orders', String(c.orders), { icon: '\ud83e\uddfe', delta: d.change.orders, hint: `${d.previous.orders} previously` })}
        ${tile('Average ticket', fmt(sym, c.avg_ticket), { icon: '\u2696\ufe0f', delta: d.change.avg_ticket, hint: 'net receipts per order' })}
        ${tile('Refunds', fmt(sym, c.refunds), { icon: '\u21a9\ufe0f', hint: 'already deducted' })}
        ${tile('Discounts', fmt(sym, c.discounts), { icon: '\ud83c\udff7\ufe0f', hint: 'given at the till' })}
        ${tile('Voided', fmt(sym, c.voided_value), { icon: '\u26d4', hint: `${c.voids} order(s), not in turnover` })}
        ${tile('Gross profit', fmt(sym, c.gross_profit), { icon: '\ud83d\udcc8', hint: c.cost > 0 ? 'turnover less item costs' : 'set item costs to see margin' })}
      </div>

      ${secHead(d.granularity === 'month' ? 'Turnover by month' : 'Turnover by day')}
      <div class="table-wrap" style="padding:6px 12px 12px">${chart}</div>

      ${d.by_brand.length > 1 || (isAdmin() && d.by_brand.length) ? `
        ${secHead('By brand')}
        <div class="table-wrap"><div class="table-scroll"><table class="dt">
          <thead><tr><th>Brand</th><th class="num">Premises</th><th class="num">Orders</th>
            <th class="num">Net receipts</th><th class="num">VAT</th><th class="num">Turnover</th><th style="width:22%">Share</th></tr></thead>
          <tbody>${d.by_brand.map((b) => `<tr>
            <td class="strong">${esc(b.brand)}</td><td class="num">${b.premises}</td><td class="num">${b.orders}</td>
            <td class="num">${esc(fmt(sym, b.net_receipts))}</td><td class="num">${esc(fmt(sym, b.vat))}</td>
            <td class="num strong">${esc(fmt(sym, b.turnover))}</td>
            <td>${meter(c.turnover ? (b.turnover / c.turnover) * 100 : 0, 'info')}</td></tr>`).join('')}</tbody>
        </table></div></div>` : ''}

      ${secHead('By premises')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Premises</th><th>Brand</th><th class="num">Orders</th><th class="num">Avg ticket</th>
          <th class="num">VAT</th><th class="num">Turnover</th><th class="num">Target</th><th style="width:16%">Progress</th></tr></thead>
        <tbody>${d.by_premises.map((p) => `<tr>
          <td class="strong">${esc(p.code)} <span class="tile-hint">${esc(p.name)}</span></td>
          <td>${esc(p.brand)}</td><td class="num">${p.orders}</td>
          <td class="num">${esc(fmt(sym, p.avg_ticket))}</td><td class="num">${esc(fmt(sym, p.vat))}</td>
          <td class="num strong">${esc(fmt(sym, p.turnover))}</td>
          <td class="num">${p.target ? esc(fmt(sym, p.target)) : '<span class="tile-hint">-</span>'}</td>
          <td>${p.target_pct != null ? meter(p.target_pct, p.target_pct >= 100 ? 'ok' : 'info') + `<span class="tile-hint">${p.target_pct.toFixed(0)}%</span>` : meter(p.share, '')}</td>
        </tr>`).join('') || '<tr><td colspan="8" class="tile-hint">No premises.</td></tr>'}</tbody>
      </table></div></div>

      <div class="v4-two">
        <div>
          ${secHead('Payment mix')}
          <div class="table-wrap" style="padding:14px">
            ${d.by_payment.map((m) => `<div class="mix-row"><div class="mix-top"><span style="text-transform:capitalize">${esc(m.label)}</span>
              <span class="mono-s">${m.orders} \u00b7 ${esc(fmt(sym, m.amount))}</span></div>${meter((m.amount / mixTotal(d.by_payment)) * 100, 'info')}</div>`).join('') || '<div class="tile-hint">No sales.</div>'}
          </div>
        </div>
        <div>
          ${secHead('Order types')}
          <div class="table-wrap" style="padding:14px">
            ${d.by_order_type.map((m) => `<div class="mix-row"><div class="mix-top"><span style="text-transform:capitalize">${esc(String(m.label).replace(/_/g, ' '))}</span>
              <span class="mono-s">${m.orders} \u00b7 ${esc(fmt(sym, m.amount))}</span></div>${meter((m.amount / mixTotal(d.by_order_type)) * 100, 'info')}</div>`).join('') || '<div class="tile-hint">No sales.</div>'}
          </div>
        </div>
      </div>

      <p class="tile-hint" style="margin-top:14px">Turnover = money taken, minus refunds, minus the VAT in it. Voided orders never count.</p>
    `;

    bindPeriodBar(tv, reload);
    content.insertAdjacentHTML('beforeend', curPanel(d.currencies));
    $('#tvCsv').addEventListener('click', () => { window.location.href = '/api/turnover/export.csv?' + qs(tv, true); });
    const tbtn = $('#tvTargets');
    if (tbtn) tbtn.addEventListener('click', () => openTargets(d.from.slice(0, 7), sym, reload));
  }

  async function openTargets(month, sym, done) {
    const q = isAdmin() ? '' : '';
    const data = await api('/api/turnover/targets?month=' + month + q);
    openModal({
      title: 'Monthly turnover targets',
      subtitle: 'Turnover excluding VAT. Leave 0 to clear a target.',
      body: `<div class="field" style="margin-bottom:14px"><label>Month</label>
          <input class="input" type="month" id="tgMonth" value="${esc(month)}" /></div>
        ${data.targets.map((t) => `<div class="field" style="margin-bottom:10px">
          <label>${esc(t.code)} - ${esc(t.name)}</label>
          <input class="input" type="number" min="0" step="1" data-pid="${t.premises_id}" value="${Number(t.amount) || 0}" /></div>`).join('')}`,
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="tgSave">Save targets</button>'
    });
    $('#tgMonth').addEventListener('change', () => { closeModal(); openTargets($('#tgMonth').value || month, sym, done); });
    $('#tgSave').addEventListener('click', async () => {
      try {
        const m = $('#tgMonth').value || month;
        for (const inp of $$('input[data-pid]')) {
          await api('/api/turnover/targets', { method: 'PUT', body: { premises_id: Number(inp.dataset.pid), month: m, amount: Number(inp.value) || 0 } });
        }
        toast('Targets saved', 'ok');
        closeModal();
        done();
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* BRANDS (administrator writes them)                                   */
  /* ------------------------------------------------------------------ */

  function brandBanner(b) {
    if (!b) return '';
    const style = b.receipt_style || 'bold';
    const bg = style === 'bold' ? `background:${esc(b.color)};color:${esc(b.text_color)};` : `color:${esc(b.color)};`;
    const border = style === 'classic' ? `border-bottom:3px double ${esc(b.color)};` : '';
    return `<div class="brand-banner ${esc(style)}" style="${bg}${border}">
      ${b.logo ? `<img class="bb-logo" src="${esc(b.logo)}" alt="" />` : ''}
      <div class="bb-name">${esc(b.name)}</div>${b.tagline ? `<div class="bb-tag">${esc(b.tagline)}</div>` : ''}</div>`;
  }

  async function viewBrands(content) {
    if (!isAdmin()) { content.innerHTML = '<div class="empty-state">Only administrators write brands.</div>'; return; }
    const brands = await api('/api/manage/brands?all=1');
    state.brands = brands.filter((b) => b.active);

    content.innerHTML = `
      <div class="v4-bar">
        <span class="tile-hint">Brands are written here by an administrator. A premises can only be created under an existing brand,
          and its till menu and receipt theme come from it.</span>
        <span class="tb-spacer"></span>
        <button class="btn btn-primary btn-sm" id="brNew">+ New brand</button>
      </div>
      <div class="brand-grid">
        ${brands.map((b) => `<div class="brand-card ${b.active ? '' : 'off'}" style="--bc:${esc(b.color)}">
          <div class="bc-head" style="background:${esc(b.color)};color:${esc(b.text_color)}">
            <div class="bc-name">${esc(b.name)}</div>
            <div class="bc-tag">${esc(b.tagline || '')}</div>
          </div>
          <div class="bc-body">
            <div class="bc-meta"><span class="pill">${esc(b.business_type)}</span>
              <span class="pill">${esc(b.receipt_style)} receipt</span>
              ${b.active ? '' : '<span class="pill bad">inactive</span>'}</div>
            <div class="tile-hint">${b.premises_count} premises \u00b7 ${b.item_count} menu items</div>
            <div class="bc-actions">
              <button class="btn btn-ghost btn-sm" data-edit="${b.id}">Edit</button>
              <button class="btn btn-ghost btn-sm" data-menu="${b.id}">Menu</button>
              <button class="btn btn-ghost btn-sm" data-del="${b.id}">Delete</button>
            </div>
          </div>
        </div>`).join('') || '<div class="empty-state">No brands yet. Write the first one.</div>'}
      </div>`;

    const reload = () => viewBrands(content);
    $('#brNew').addEventListener('click', () => openBrandForm(null, reload));
    $$('[data-edit]', content).forEach((b) => b.addEventListener('click', () =>
      openBrandForm(brands.find((x) => String(x.id) === b.dataset.edit), reload)));
    $$('[data-menu]', content).forEach((b) => b.addEventListener('click', () =>
      openBrandMenu(brands.find((x) => String(x.id) === b.dataset.menu), reload)));
    $$('[data-del]', content).forEach((b) => b.addEventListener('click', async () => {
      const br = brands.find((x) => String(x.id) === b.dataset.del);
      if (!window.confirm(`Delete brand "${br.name}" and its menu template?`)) return;
      try { await api('/api/manage/brands/' + br.id, { method: 'DELETE' }); toast('Brand deleted', 'ok'); reload(); }
      catch (e) { toast(e.message, 'bad', 5000); }
    }));
  }

  /** Read an image file; shrink rasters to 256px so the data URI stays small. */
  function fileToLogo(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) return reject(new Error('Use a PNG, JPEG, WebP or SVG image'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Could not read that file'));
      fr.onload = () => {
        const src = String(fr.result);
        if (file.type === 'image/svg+xml') {
          return src.length > 170000 ? reject(new Error('That SVG is too large (130 KB max)')) : resolve(src);
        }
        const img = new Image();
        img.onerror = () => reject(new Error('That image could not be opened'));
        img.onload = () => {
          const k = Math.min(1, 256 / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k));
          c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          const out = c.toDataURL('image/png');
          out.length > 170000 ? reject(new Error('That image is too detailed - try a simpler logo')) : resolve(out);
        };
        img.src = src;
      };
      fr.readAsDataURL(file);
    });
  }

  async function openBrandForm(b, done) {
    const verticals = await api('/api/verticals');
    const cur = b || { name: '', business_type: 'fastfood', color: '#ff7a18', tagline: '', receipt_style: 'bold', invoice_style: 'modern', receipt_footer: '', active: 1 };
    openModal({
      title: b ? 'Edit brand' : 'New brand',
      subtitle: 'The colour and name appear on every receipt and invoice for this brand.',
      wide: true,
      body: `<div class="form-grid">
        <div class="field"><label>Brand name</label><input class="input" id="bName" maxlength="60" value="${esc(cur.name)}" /></div>
        <div class="field"><label>Business type</label><select class="input" id="bType">
          ${verticals.map((v) => `<option value="${v.key}" ${v.key === cur.business_type ? 'selected' : ''}>${v.icon || ''} ${esc(v.label)}</option>`).join('')}</select></div>
        <div class="field"><label>Brand colour</label>
          <div style="display:flex;gap:8px"><input type="color" id="bColor" value="${esc(cur.color)}" style="width:54px;height:40px;padding:2px" />
          <input class="input mono" id="bHex" maxlength="7" value="${esc(cur.color)}" /></div></div>
        <div class="field"><label>Receipt style</label><select class="input" id="bStyle">
          ${['bold', 'classic', 'minimal'].map((s) => `<option value="${s}" ${s === cur.receipt_style ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></div>
        <div class="field"><label>A4 invoice style</label><select class="input" id="bInvStyle">
          ${['modern', 'classic', 'minimal', 'bold', 'elegant'].map((s) => `<option value="${s}" ${s === (cur.invoice_style || 'modern') ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></div>
        <div class="field span2"><label>Brand logo (shown on receipts and as the till background)</label>
          <div class="logo-pick"><div class="logo-prev" id="bLogoPrev"></div>
            <input type="file" id="bLogoFile" accept="image/png,image/jpeg,image/webp,image/svg+xml" />
            <button class="btn btn-ghost btn-sm" type="button" id="bLogoClear">Remove</button></div>
          <div class="tile-hint">PNG, JPEG, WebP or SVG. Large images are shrunk automatically. Transparent PNG or SVG looks best.</div></div>
        <div class="field span2"><label>Tagline (under the name on receipts)</label>
          <input class="input" id="bTag" maxlength="80" value="${esc(cur.tagline || '')}" placeholder="Finger lickin' fresh" /></div>
        <div class="field span2"><label>Default receipt footer</label>
          <textarea class="input" id="bFoot" rows="2" maxlength="300" placeholder="Thank you - come again">${esc(cur.receipt_footer || '')}</textarea></div>
        ${b ? `<div class="field"><label>Status</label><select class="input" id="bActive">
          <option value="1" ${cur.active ? 'selected' : ''}>Active</option><option value="0" ${!cur.active ? 'selected' : ''}>Inactive (hidden from new premises)</option></select></div>` : ''}
      </div>
      <div class="field" style="margin-top:14px"><label>Receipt preview</label><div id="bPrev" class="brand-prev"></div></div>`,
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="bSave">Save brand</button>'
    });

    let logo = cur.logo || null;          // null = unchanged-empty, '' = remove
    let logoTouched = false;
    const paintLogo = () => {
      $('#bLogoPrev').innerHTML = logo ? `<img src="${esc(logo)}" alt="" />` : '<span class="tile-hint">No logo</span>';
    };
    paintLogo();
    $('#bLogoClear').addEventListener('click', () => { logo = ''; logoTouched = true; paintLogo(); });
    $('#bLogoFile').addEventListener('change', async (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      try { logo = await fileToLogo(f); logoTouched = true; paintLogo(); }
      catch (e) { toast(e.message, 'bad', 4500); ev.target.value = ''; }
    });

    const live = () => {
      const color = /^#[0-9a-f]{6}$/i.test($('#bHex').value) ? $('#bHex').value : cur.color;
      const n = parseInt(color.slice(1), 16);
      const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
      $('#bPrev').innerHTML = brandBanner({ name: $('#bName').value || 'Brand name', color, text_color: L > 0.4 ? '#111111' : '#ffffff', tagline: $('#bTag').value, receipt_style: $('#bStyle').value });
    };
    $('#bColor').addEventListener('input', () => { $('#bHex').value = $('#bColor').value; live(); });
    $('#bHex').addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test($('#bHex').value)) $('#bColor').value = $('#bHex').value; live(); });
    ['#bName', '#bTag', '#bStyle'].forEach((s) => $(s).addEventListener('input', live));
    live();

    $('#bSave').addEventListener('click', async () => {
      const body = {
        name: $('#bName').value, business_type: $('#bType').value, color: $('#bHex').value,
        tagline: $('#bTag').value, receipt_style: $('#bStyle').value, invoice_style: $('#bInvStyle').value, receipt_footer: $('#bFoot').value
      };
      if (b) body.active = $('#bActive').value === '1';
      if (logoTouched) body.logo = logo || '';
      try {
        const res = await api(b ? '/api/manage/brands/' + b.id : '/api/manage/brands', { method: b ? 'PATCH' : 'POST', body });
        toast(b ? 'Brand updated' : 'Brand created', 'ok');
        closeModal();
        done();
        if (!b) openBrandMenu(res.brand, done);
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
  }

  async function openBrandMenu(brand, done) {
    const items = await api(`/api/manage/brands/${brand.id}/items`);
    const render = (list) => `
      <div class="table-scroll" style="max-height:340px"><table class="dt">
        <thead><tr><th>Category</th><th>Item</th><th class="num">Price</th><th class="num">Cost</th><th></th></tr></thead>
        <tbody>${list.map((i) => `<tr data-id="${i.id}">
          <td><input class="input sm" data-f="category" value="${esc(i.category)}" /></td>
          <td><input class="input sm" data-f="name" value="${esc(i.name)}" /></td>
          <td><input class="input sm num" data-f="price" type="number" min="0" step="0.01" value="${i.price}" /></td>
          <td><input class="input sm num" data-f="cost" type="number" min="0" step="0.01" value="${i.cost}" /></td>
          <td style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-save>Save</button>
            <button class="btn btn-ghost btn-sm" data-rm>\u2715</button></td></tr>`).join('')
          || '<tr><td colspan="5" class="tile-hint">No items yet. Add some below.</td></tr>'}</tbody></table></div>`;

    openModal({
      title: `${esc(brand.name)} - menu template`,
      subtitle: 'New premises under this brand start with these items. Costs feed profit reporting.',
      wide: true,
      body: `<div id="bmList">${render(items)}</div>
        ${secHead('Add one item')}
        <div class="form-grid">
          <div class="field"><label>Category</label><input class="input" id="nCat" /></div>
          <div class="field"><label>Item</label><input class="input" id="nName" /></div>
          <div class="field"><label>Price</label><input class="input" id="nPrice" type="number" min="0" step="0.01" /></div>
          <div class="field"><label>Cost (optional)</label><input class="input" id="nCost" type="number" min="0" step="0.01" /></div>
        </div>
        <button class="btn btn-primary btn-sm" id="nAdd" style="margin-top:10px">Add item</button>
        ${secHead('Or paste many')}
        <textarea class="input mono" id="nBulk" rows="4" placeholder="Category | Item name | Price | Cost (optional)&#10;Burgers | Classic | 4.50 | 1.60&#10;Drinks | Cola 500ml | 1.00"></textarea>
        <button class="btn btn-ghost btn-sm" id="nBulkAdd" style="margin-top:8px">Import pasted lines</button>`,
      footer: `<button class="btn btn-ghost" id="bmSync">Push to premises</button><button class="btn btn-primary" data-close>Done</button>`
    });

    const refresh = async () => {
      const fresh = await api(`/api/manage/brands/${brand.id}/items`);
      $('#bmList').innerHTML = render(fresh);
      wireRows();
    };
    const wireRows = () => {
      $$('#bmList tr[data-id]').forEach((tr) => {
        const id = tr.dataset.id;
        tr.querySelector('[data-save]').addEventListener('click', async () => {
          const body = {};
          $$('[data-f]', tr).forEach((i) => { body[i.dataset.f] = i.value; });
          try { await api(`/api/manage/brands/${brand.id}/items/${id}`, { method: 'PATCH', body }); toast('Saved', 'ok'); }
          catch (e) { toast(e.message, 'bad', 4500); }
        });
        tr.querySelector('[data-rm]').addEventListener('click', async () => {
          try { await api(`/api/manage/brands/${brand.id}/items/${id}`, { method: 'DELETE' }); refresh(); }
          catch (e) { toast(e.message, 'bad'); }
        });
      });
    };
    wireRows();

    $('#nAdd').addEventListener('click', async () => {
      try {
        await api(`/api/manage/brands/${brand.id}/items`, { method: 'POST', body: {
          category: $('#nCat').value, name: $('#nName').value, price: $('#nPrice').value, cost: $('#nCost').value } });
        ['#nName', '#nPrice', '#nCost'].forEach((s) => { $(s).value = ''; });
        refresh();
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
    $('#nBulkAdd').addEventListener('click', async () => {
      const lines = $('#nBulk').value.split('\n').map((l) => l.trim()).filter(Boolean);
      const rows = lines.map((l) => { const [category, name, price, cost] = l.split('|').map((x) => x.trim()); return { category, name, price, cost }; });
      if (!rows.length) return;
      try {
        const r = await api(`/api/manage/brands/${brand.id}/items`, { method: 'POST', body: { items: rows } });
        toast(`${r.added} item(s) added`, 'ok');
        $('#nBulk').value = '';
        refresh();
      } catch (e) { toast(e.message, 'bad', 5000); }
    });
    $('#bmSync').addEventListener('click', async () => {
      if (!window.confirm('Add any missing template items to every premises under this brand? Existing items and prices are not changed.')) return;
      try {
        const r = await api(`/api/manage/brands/${brand.id}/sync`, { method: 'POST', body: {} });
        toast(`${r.added} item(s) added across ${r.premises} premises`, 'ok', 4500);
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
    // Refresh the brand list behind the modal when it closes.
    $('#modalBackdrop').addEventListener('click', (ev) => { if (ev.target.id === 'modalBackdrop') done(); });
    $$('[data-close]', $('#modalRoot')).forEach((b) => b.addEventListener('click', done));
  }

  /* ------------------------------------------------------------------ */
  /* EXPENSES & PROFIT AND LOSS                                           */
  /* ------------------------------------------------------------------ */

  const ex = { period: 'month', date: isoToday(), from: '', to: '', premises_id: '', brand_id: '' };

  async function viewExpenses(content) {
    const [pl, list, meta, filters, prem] = await Promise.all([
      api('/api/profit-loss?' + qs(ex, true)),
      api('/api/expenses?' + qs(ex, true)),
      api('/api/expenses/meta'),
      scopeFilters(ex),
      api('/api/manage/premises')
    ]);
    const sym = (state.premises && state.premises.currency_symbol) || '$';
    const reload = () => viewExpenses(content).catch((e) => { content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; });
    const catTotal = list.by_category.reduce((s, r) => s + r.amount, 0) || 1;

    content.innerHTML = `
      ${periodBar(ex, filters, '<button class="btn btn-primary btn-sm" id="exAdd">+ Add expense</button>')}

      <div class="tile-grid">
        ${tile('Turnover', fmt(sym, pl.turnover), { icon: '\ud83d\udcb0', accent: 'brand', delta: pl.change.turnover, hint: 'excl. VAT' })}
        ${tile('Cost of sales', fmt(sym, pl.cost_of_sales), { icon: '\ud83d\udce6', hint: 'from item costs' })}
        ${tile('Gross profit', fmt(sym, pl.gross_profit), { icon: '\ud83d\udcc8', hint: `${pl.gross_margin_pct}% margin` })}
        ${tile('Expenses', fmt(sym, pl.expenses), { icon: '\ud83e\uddfe', hint: `${list.expenses.length} entries` })}
        ${tile('Net profit', fmt(sym, pl.net_profit), { icon: pl.net_profit >= 0 ? '\u2705' : '\u26a0\ufe0f', accent: pl.net_profit >= 0 ? 'brand' : '', delta: pl.change.net_profit, hint: `${pl.net_margin_pct}% of turnover` })}
      </div>
      ${pl.note ? `<p class="tile-hint" style="margin:8px 2px">${esc(pl.note)}</p>` : ''}

      <div class="v4-two">
        <div>
          ${secHead('Where the money went')}
          <div class="table-wrap" style="padding:14px">
            ${list.by_category.map((c) => `<div class="mix-row"><div class="mix-top"><span>${esc(c.label)}</span>
              <span class="mono-s">${esc(fmt(sym, c.amount))}</span></div>${meter((c.amount / catTotal) * 100, 'warn')}</div>`).join('') || '<div class="tile-hint">No expenses recorded.</div>'}
          </div>
        </div>
        <div>
          ${secHead('Profit and loss')}
          <div class="table-wrap"><table class="dt"><tbody>
            <tr><td>Turnover (excl. VAT)</td><td class="num">${esc(fmt(sym, pl.turnover))}</td></tr>
            <tr><td>Less cost of sales</td><td class="num">${esc(fmt(sym, -pl.cost_of_sales))}</td></tr>
            <tr><td class="strong">Gross profit</td><td class="num strong">${esc(fmt(sym, pl.gross_profit))}</td></tr>
            <tr><td>Less expenses</td><td class="num">${esc(fmt(sym, -pl.expenses))}</td></tr>
            <tr><td class="strong">Net profit</td><td class="num strong">${esc(fmt(sym, pl.net_profit))}</td></tr>
          </tbody></table></div>
        </div>
      </div>

      ${secHead('Expense ledger')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Date</th><th>Premises</th><th>Category</th><th>Supplier</th><th>Note</th><th>Paid by</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${list.expenses.map((e) => `<tr>
          <td class="mono-s">${esc(e.biz_date)}</td><td>${esc(e.premises_code)}</td><td>${esc(e.category)}</td>
          <td>${esc(e.supplier || '-')}</td><td>${esc(e.description || '')}</td>
          <td style="text-transform:capitalize">${esc(e.payment_method)}</td>
          <td class="num strong">${esc(fmt(sym, e.amount))}</td>
          <td><button class="btn btn-ghost btn-sm" data-rm="${e.id}">Remove</button></td></tr>`).join('')
          || '<tr><td colspan="8" class="tile-hint">No expenses in this period.</td></tr>'}</tbody>
      </table></div></div>`;

    bindPeriodBar(ex, reload);
    content.insertAdjacentHTML('beforeend', curPanel(pl.currencies));
    $('#exAdd').addEventListener('click', () => openExpenseForm(meta, prem, reload));
    $$('[data-rm]', content).forEach((b) => b.addEventListener('click', async () => {
      if (!window.confirm('Remove this expense? It stays in the audit trail.')) return;
      try { await api('/api/expenses/' + b.dataset.rm, { method: 'DELETE' }); toast('Expense removed', 'ok'); reload(); }
      catch (e) { toast(e.message, 'bad'); }
    }));
  }

  function openExpenseForm(meta, premises, done) {
    openModal({
      title: 'Add expense',
      subtitle: 'Money going out of the business. It reduces net profit.',
      body: `<div class="form-grid">
        ${isAdmin() ? `<div class="field span2"><label>Premises</label><select class="input" id="xPrem">
          ${premises.map((p) => `<option value="${p.id}" ${String(ex.premises_id) === String(p.id) ? 'selected' : ''}>${esc(p.code)} - ${esc(p.name)}</option>`).join('')}</select></div>` : ''}
        <div class="field"><label>Date</label><input class="input" type="date" id="xDate" value="${isoToday()}" /></div>
        <div class="field"><label>Amount</label><input class="input" type="number" min="0" step="0.01" id="xAmt" /></div>
        <div class="field"><label>Category</label><select class="input" id="xCat">
          ${meta.categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
        <div class="field"><label>Paid by</label><select class="input" id="xMethod">
          ${meta.methods.map((m) => `<option value="${m}">${m[0].toUpperCase() + m.slice(1)}</option>`).join('')}</select></div>
        <div class="field"><label>Supplier</label><input class="input" id="xSup" maxlength="80" /></div>
        <div class="field"><label>Reference / invoice no.</label><input class="input" id="xRef" maxlength="60" /></div>
        <div class="field span2"><label>Note</label><input class="input" id="xDesc" maxlength="200" /></div>
      </div>`,
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="xSave">Save expense</button>'
    });
    $('#xSave').addEventListener('click', async () => {
      try {
        await api('/api/expenses', { method: 'POST', body: {
          premises_id: $('#xPrem') ? Number($('#xPrem').value) : undefined,
          biz_date: $('#xDate').value, amount: Number($('#xAmt').value), category: $('#xCat').value,
          payment_method: $('#xMethod').value, supplier: $('#xSup').value, reference: $('#xRef').value,
          description: $('#xDesc').value } });
        toast('Expense saved', 'ok');
        closeModal();
        done();
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Router hook (chains on top of the v3 router)                         */
  /* ------------------------------------------------------------------ */

  const TITLES = {
    turnover: ['Turnover', 'What the business took, net of refunds and VAT'],
    brands: ['Brands', 'Written by administrators: name, colour, receipt style and starter menu'],
    expenses: ['Expenses & P&L', 'Money going out, and what is left as profit']
  };

  const previousRender = renderBackoffice;

  renderBackoffice = async function () {
    $$('.bo-nav-item.admin-only').forEach((b) => { b.style.display = isAdmin() ? '' : 'none'; });
    const bk = $('#boBackup');
    if (bk) {
      bk.style.display = isAdmin() ? '' : 'none';
      if (!bk._bound) { bk._bound = true; bk.addEventListener('click', () => { window.location.href = '/api/admin/backup'; }); }
    }
    const t = TITLES[state.view];
    if (!t) return previousRender();
    const content = $('#boContent');
    $('#boTitle').textContent = t[0];
    $('#boSubtitle').textContent = t[1];
    content.innerHTML = '<div class="empty-state">Loading\u2026</div>';
    try {
      if (state.view === 'turnover') return await viewTurnover(content);
      if (state.view === 'brands') return await viewBrands(content);
      if (state.view === 'expenses') return await viewExpenses(content);
    } catch (e) {
      content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
    }
  };

  window.TIL_BRAND = { banner: brandBanner };
})();
