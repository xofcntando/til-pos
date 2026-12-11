/* ==========================================================================
   TIL v5 - smart procurement + logo / background watermark
   Built by NK-Mods x Ntandomods

   Loaded after v4.js. Reuses $, $$, esc, api, state, toast, openModal,
   closeModal and renderBackoffice from app.js / v3.js / v4.js.
   ========================================================================== */
'use strict';

(function () {
  const isAdmin = () => state.user && state.user.role === 'admin';
  const sym = () => (state.premises && state.premises.currency_symbol) || '$';
  const m2 = (n) => sym() + (Number(n) || 0).toFixed(2);
  const num = (n, d = 2) => (Number(n) || 0).toFixed(d).replace(/\.?0+$/, '');

  /* ------------------------------------------------------------------ */
  /* Background logo watermark                                            */
  /* ------------------------------------------------------------------ */

  function applyWatermark(logo) {
    const url = logo && /^data:image\//.test(logo) ? logo : '/logo.svg';
    document.documentElement.style.setProperty('--wm-img', `url("${url}")`);
  }

  function markHosts() {
    ['.login-aside', '.menu-pane', '.bo-content'].forEach((sel) => {
      const el = document.querySelector(sel);
      if (el) el.classList.add('wm-host');
    });
  }
  markHosts();
  applyWatermark(null);

  const brandLogo = () => (state.premises && state.premises.brand_theme && state.premises.brand_theme.logo) || null;

  if (typeof enterTill === 'function') {
    const prevEnter = enterTill;
    enterTill = async function () {
      const r = await prevEnter.apply(this, arguments);
      applyWatermark(brandLogo());
      return r;
    };
  }
  if (typeof initLogin === 'function') {
    const prevLogin = initLogin;
    initLogin = async function () {
      applyWatermark(null);
      return prevLogin.apply(this, arguments);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Procurement                                                          */
  /* ------------------------------------------------------------------ */

  const proc = { tab: 'reorder', premises_id: '', cover: 7, status: '' };
  const q = () => (isAdmin() && proc.premises_id ? `premises_id=${proc.premises_id}` : '');
  const withQ = (path, extra) => {
    const parts = [extra, q()].filter(Boolean).join('&');
    return parts ? path + (path.includes('?') ? '&' : '?') + parts : path;
  };

  function tile(label, value, hint, tone) {
    return `<div class="tile ${tone || ''}"><div class="tile-top"><span class="tile-label">${esc(label)}</span></div>
      <div class="tile-value">${esc(value)}</div><div class="tile-foot"><span class="tile-hint">${esc(hint || '')}</span></div></div>`;
  }

  const urgPill = (u) => (u === 'ok' ? '' : `<span class="urg ${u}">${u === 'stockout' ? 'Out of stock' : u}</span>`);
  const statusPill = (s, overdue) => `<span class="pill ${s === 'received' ? 'ok' : s === 'cancelled' ? 'bad' : s === 'draft' ? '' : 'warn'}">${esc(s)}</span>${overdue ? ' <span class="pill bad">overdue</span>' : ''}`;

  async function viewProcurement(content) {
    if (isAdmin() && !proc.premises_id) {
      const list = await api('/api/manage/premises');
      state._procPrem = list;
      proc.premises_id = list.length ? String(list[0].id) : '';
    } else if (isAdmin() && !state._procPrem) {
      state._procPrem = await api('/api/manage/premises');
    }
    if (isAdmin() && !proc.premises_id) {
      content.innerHTML = '<div class="empty-state">Create a premises first.</div>';
      return;
    }
    const sum = await api(withQ('/api/procurement/summary'));

    content.innerHTML = `
      <div class="v4-bar">
        ${isAdmin() ? `<select class="input" id="prPrem" style="width:auto">${(state._procPrem || []).map((p) =>
          `<option value="${p.id}" ${String(p.id) === String(proc.premises_id) ? 'selected' : ''}>${esc(p.code)} - ${esc(p.name)}</option>`).join('')}</select>` : ''}
        <span class="tile-hint">Reorder suggestions use sales velocity (7-day weighted against 28 days), lead time and your cover target.</span>
      </div>
      <div class="tile-grid" style="margin:12px 0 18px">
        ${tile('To reorder', sum.to_order, `${sum.stockouts} out of stock`, sum.stockouts ? 'bad' : '')}
        ${tile('Critical', sum.critical, 'will run out within lead time', sum.critical ? 'warn' : '')}
        ${tile('Open orders', sum.ordered + sum.draft, `${sum.draft} draft \u00b7 ${m2(sum.open_value)}`)}
        ${tile('Overdue', sum.overdue, 'past expected delivery', sum.overdue ? 'bad' : '')}
        ${tile('Bought, 30 days', m2(sum.spend_30d), 'goods received')}
      </div>
      <div class="pr-tabs" id="prTabs">
        ${[['reorder', 'Reorder'], ['orders', 'Purchase orders'], ['suppliers', 'Suppliers'], ['items', 'Item setup']].map(([k, l]) =>
          `<button data-t="${k}" class="${proc.tab === k ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div id="prBody"><div class="empty-state">Loading\u2026</div></div>`;

    const reload = () => viewProcurement(content).catch((e) => { content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; });
    const prem = $('#prPrem');
    if (prem) prem.addEventListener('change', () => { proc.premises_id = prem.value; reload(); });
    $$('#prTabs button').forEach((b) => b.addEventListener('click', () => { proc.tab = b.dataset.t; reload(); }));

    const body = $('#prBody');
    if (proc.tab === 'reorder') await tabReorder(body, reload);
    else if (proc.tab === 'orders') await tabOrders(body, reload);
    else if (proc.tab === 'suppliers') await tabSuppliers(body, reload);
    else await tabItems(body, reload);
  }

  /* ----------------------------- reorder tab ------------------------- */

  async function tabReorder(body, reload) {
    const [data, suppliers] = await Promise.all([
      api(withQ('/api/procurement/suggestions', `cover=${proc.cover}`)),
      api(withQ('/api/procurement/suppliers'))
    ]);
    const active = suppliers.filter((s) => s.active);
    const rows = data.items;
    body.innerHTML = `
      <div class="v4-bar">
        <label class="tile-hint">Days of cover to hold after delivery</label>
        <input class="input" id="prCover" type="number" min="1" max="60" value="${data.cover_days}" style="width:80px" />
        <span class="tb-spacer"></span>
        <span class="tile-hint">Estimated spend ${m2(data.totals.est_cost)}</span>
        <button class="btn btn-primary btn-sm" id="prDraft">Draft purchase orders</button>
      </div>
      ${data.totals.unassigned ? `<div class="tile-hint" style="margin:6px 0">${data.totals.unassigned} item(s) have no supplier - pick one in the table so they can be ordered.</div>` : ''}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th><input type="checkbox" id="prAll" checked /></th><th>Item</th><th>Status</th><th class="num">Stock</th>
          <th class="num">Sells / day</th><th class="num">Trend</th><th class="num">Cover (days)</th><th>Supplier</th><th class="num">Order qty</th><th class="num">Est. cost</th></tr></thead>
        <tbody>${rows.map((r) => `<tr data-id="${r.id}" data-cost="${r.unit_cost}">
          <td><input type="checkbox" class="prSel" ${r.suggested_qty > 0 ? 'checked' : ''} ${r.suggested_qty > 0 ? '' : 'disabled'} /></td>
          <td><strong>${esc(r.name)}</strong><div class="tile-hint">${esc(r.category || '')}${r.on_order ? ' \u00b7 ' + num(r.on_order) + ' on order' : ''}</div></td>
          <td>${urgPill(r.urgency)}</td>
          <td class="num">${num(r.stock)}</td>
          <td class="num">${num(r.velocity, 2)}</td>
          <td class="num">${r.trend == null ? '-' : `<span class="${r.trend >= 0 ? 'trend-up' : 'trend-down'}">${r.trend >= 0 ? '\u25b2' : '\u25bc'} ${Math.abs(r.trend).toFixed(0)}%</span>`}</td>
          <td class="num">${r.days_cover == null ? '-' : num(r.days_cover, 1)} <span class="tile-hint">/ ${r.lead_days}d lead</span></td>
          <td><select class="input sm prSup"><option value="">- none -</option>${active.map((s) =>
            `<option value="${s.id}" ${s.id === r.supplier_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></td>
          <td class="num"><input class="input sm pr-qty prQty" type="number" min="0" step="${r.pack_size || 1}" value="${r.suggested_qty}" /></td>
          <td class="num prCost">${m2(r.est_cost)}</td></tr>`).join('')
          || '<tr><td colspan="10" class="tile-hint">Nothing needs ordering. Stock covers demand.</td></tr>'}</tbody>
      </table></div></div>`;

    $('#prCover').addEventListener('change', () => { proc.cover = Math.max(1, Math.min(60, Number($('#prCover').value) || 7)); reload(); });
    const all = $('#prAll');
    if (all) all.addEventListener('change', () => $$('.prSel', body).forEach((c) => { if (!c.disabled) c.checked = all.checked; }));
    $$('tr[data-id]', body).forEach((tr) => {
      const qty = $('.prQty', tr);
      qty.addEventListener('input', () => {
        $('.prCost', tr).textContent = m2((Number(qty.value) || 0) * Number(tr.dataset.cost));
        const sel = $('.prSel', tr); sel.disabled = !(Number(qty.value) > 0); if (sel.disabled) sel.checked = false;
      });
      $('.prSup', tr).addEventListener('change', async (e) => {
        try {
          await api('/api/procurement/items/' + tr.dataset.id, { method: 'PATCH', body: { supplier_id: e.target.value || null } });
          toast('Supplier saved', 'ok');
        } catch (err) { toast(err.message, 'bad'); }
      });
    });

    $('#prDraft').addEventListener('click', async () => {
      const groups = new Map();
      let missing = 0;
      $$('tr[data-id]', body).forEach((tr) => {
        if (!$('.prSel', tr).checked) return;
        const sup = $('.prSup', tr).value;
        const qty = Number($('.prQty', tr).value);
        if (!(qty > 0)) return;
        if (!sup) { missing += 1; return; }
        if (!groups.has(sup)) groups.set(sup, []);
        groups.get(sup).push({ menu_item_id: Number(tr.dataset.id), qty, unit_cost: Number(tr.dataset.cost) });
      });
      if (!groups.size) { toast(missing ? 'Choose a supplier for the selected items first' : 'Select at least one item', 'warn'); return; }
      try {
        let n = 0;
        for (const [supplier_id, lines] of groups) {
          await api('/api/procurement/orders', { method: 'POST', body: { supplier_id: Number(supplier_id), lines, note: `Drafted from reorder suggestions (${proc.cover}-day cover)` } });
          n += 1;
        }
        toast(`${n} draft purchase order${n > 1 ? 's' : ''} created${missing ? ` (${missing} item(s) skipped - no supplier)` : ''}`, 'ok', 5000);
        proc.tab = 'orders';
        reload();
      } catch (e) { toast(e.message, 'bad', 5000); }
    });
  }

  /* ------------------------------ orders tab ------------------------- */

  async function tabOrders(body, reload) {
    const list = await api(withQ('/api/procurement/orders', proc.status ? `status=${proc.status}` : ''));
    body.innerHTML = `
      <div class="v4-bar">
        <select class="input" id="prStatus" style="width:auto"><option value="">All statuses</option>
          ${['draft', 'ordered', 'partial', 'received', 'cancelled'].map((s) => `<option ${proc.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      </div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>PO</th><th>Supplier</th><th>Status</th><th>Raised</th><th>Expected</th><th class="num">Lines</th><th class="num">Total</th></tr></thead>
        <tbody>${list.map((o) => `<tr data-po="${o.id}" style="cursor:pointer">
          <td class="mono-s"><strong>${esc(o.po_no)}</strong></td><td>${esc(o.supplier_name)}</td>
          <td>${statusPill(o.status, o.overdue)}</td><td>${esc(String(o.created_at).slice(0, 10))}</td>
          <td>${esc(o.expected_on || '-')}</td><td class="num">${o.line_count}</td><td class="num strong">${m2(o.total)}</td></tr>`).join('')
          || '<tr><td colspan="7" class="tile-hint">No purchase orders yet. Draft some from the Reorder tab.</td></tr>'}</tbody>
      </table></div></div>`;
    $('#prStatus').addEventListener('change', (e) => { proc.status = e.target.value; reload(); });
    $$('tr[data-po]', body).forEach((tr) => tr.addEventListener('click', () => openPo(tr.dataset.po, reload)));
  }

  async function openPo(id, done) {
    const po = await api('/api/procurement/orders/' + id);
    const canReceive = ['ordered', 'partial'].includes(po.status);
    const lineRows = po.lines.map((l) => {
      const left = Math.max(0, l.qty_ordered - l.qty_received);
      return `<tr data-line="${l.id}">
        <td>${esc(l.name)}</td><td class="num">${num(l.qty_ordered)}</td><td class="num">${num(l.qty_received)}</td>
        ${canReceive ? `<td class="num"><input class="input sm pr-qty rcvQty" type="number" min="0" step="any" value="${num(left)}" /></td>
          <td class="num"><input class="input sm pr-qty rcvCost" type="number" min="0" step="0.01" value="${Number(l.unit_cost).toFixed(2)}" /></td>`
          : `<td class="num">${m2(l.unit_cost)}</td>`}
        <td class="num">${m2(l.qty_ordered * l.unit_cost)}</td></tr>`;
    }).join('');

    openModal({
      title: `${esc(po.po_no)} ${statusPill(po.status, po.overdue)}`,
      subtitle: `${esc(po.supplier_name)} \u00b7 expected ${esc(po.expected_on || '-')}`,
      wide: true,
      body: `<div class="table-scroll" style="max-height:340px"><table class="dt">
        <thead><tr><th>Item</th><th class="num">Ordered</th><th class="num">Received</th>
          ${canReceive ? '<th class="num">Receive now</th><th class="num">Unit cost</th>' : '<th class="num">Unit cost</th>'}<th class="num">Line total</th></tr></thead>
        <tbody>${lineRows}</tbody>
        <tfoot><tr><td colspan="${canReceive ? 5 : 4}" class="num strong">Total</td><td class="num strong">${m2(po.total)}</td></tr></tfoot></table></div>
        ${po.note ? `<div class="tile-hint" style="margin-top:8px">${esc(po.note)}</div>` : ''}
        ${canReceive ? `<div class="pr-actions" style="margin-top:14px">
          <label><input type="checkbox" id="rcvPay" checked /> Record as a "Stock purchases" expense</label>
          <select class="input" id="rcvMethod" style="width:auto"><option value="transfer">Transfer</option><option value="cash">Cash</option>
            <option value="card">Card</option><option value="mobile">Mobile money</option></select></div>
          <div class="tile-hint">Receiving adds stock, updates the item's average cost and writes a stock movement.</div>` : ''}`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>
        <button class="btn btn-ghost" id="poPrint">Print</button>
        ${['draft', 'ordered'].includes(po.status) ? '<button class="btn btn-ghost" id="poCancel">Cancel order</button>' : ''}
        ${po.status === 'draft' ? '<button class="btn btn-primary" id="poSend">Mark as ordered</button>' : ''}
        ${canReceive ? '<button class="btn btn-primary" id="poReceive">Receive goods</button>' : ''}`
    });

    const act = async (fn, msg) => {
      try { await fn(); toast(msg, 'ok'); closeModal(); done(); } catch (e) { toast(e.message, 'bad', 5000); }
    };
    $('#poPrint').addEventListener('click', () => window.open(`/procurement/po/${po.id}?auto=1`, '_blank'));
    const send = $('#poSend');
    if (send) send.addEventListener('click', () => act(() => api(`/api/procurement/orders/${po.id}/send`, { method: 'POST' }), 'Order marked as sent'));
    const cancel = $('#poCancel');
    if (cancel) cancel.addEventListener('click', () => {
      if (!window.confirm(`Cancel ${po.po_no}?`)) return;
      act(() => api(`/api/procurement/orders/${po.id}/cancel`, { method: 'POST' }), 'Order cancelled');
    });
    const rcv = $('#poReceive');
    if (rcv) rcv.addEventListener('click', () => act(() => {
      const lines = $$('tr[data-line]').map((tr) => ({
        line_id: Number(tr.dataset.line), qty: Number($('.rcvQty', tr).value) || 0, unit_cost: Number($('.rcvCost', tr).value)
      }));
      return api(`/api/procurement/orders/${po.id}/receive`, { method: 'POST', body: {
        lines, pay: $('#rcvPay').checked, payment_method: $('#rcvMethod').value } });
    }, 'Goods received and stock updated'));
  }

  /* ----------------------------- suppliers tab ----------------------- */

  async function tabSuppliers(body, reload) {
    const list = await api(withQ('/api/procurement/suppliers'));
    body.innerHTML = `
      <div class="v4-bar"><span class="tb-spacer"></span><button class="btn btn-primary btn-sm" id="spNew">+ New supplier</button></div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Supplier</th><th>Contact</th><th class="num">Lead time</th><th class="num">Items</th><th class="num">Orders</th><th class="num">Spend, 90 days</th><th></th></tr></thead>
        <tbody>${list.map((s) => `<tr class="${s.active ? '' : 'off'}">
          <td><strong>${esc(s.name)}</strong>${s.active ? '' : ' <span class="pill bad">inactive</span>'}</td>
          <td>${esc([s.contact, s.phone, s.email].filter(Boolean).join(' \u00b7 ') || '-')}</td>
          <td class="num">${s.lead_days}d</td><td class="num">${s.item_count}</td><td class="num">${s.po_count}</td>
          <td class="num strong">${m2(s.spend_90d)}</td>
          <td><button class="btn btn-ghost btn-sm" data-edit="${s.id}">Edit</button></td></tr>`).join('')
          || '<tr><td colspan="7" class="tile-hint">No suppliers yet. Add the people you buy from.</td></tr>'}</tbody>
      </table></div></div>`;
    $('#spNew').addEventListener('click', () => supplierForm(null, reload));
    $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () =>
      supplierForm(list.find((s) => String(s.id) === b.dataset.edit), reload)));
  }

  function supplierForm(s, done) {
    const cur = s || { name: '', contact: '', phone: '', email: '', lead_days: 2, notes: '', active: 1 };
    openModal({
      title: s ? 'Edit supplier' : 'New supplier',
      subtitle: 'Lead time drives how early the reorder engine warns you.',
      body: `<div class="form-grid">
        <div class="field span2"><label>Supplier name</label><input class="input" id="spName" maxlength="80" value="${esc(cur.name)}" /></div>
        <div class="field"><label>Contact person</label><input class="input" id="spContact" maxlength="80" value="${esc(cur.contact || '')}" /></div>
        <div class="field"><label>Phone</label><input class="input" id="spPhone" maxlength="40" value="${esc(cur.phone || '')}" /></div>
        <div class="field"><label>Email</label><input class="input" id="spEmail" maxlength="120" value="${esc(cur.email || '')}" /></div>
        <div class="field"><label>Lead time (days)</label><input class="input" id="spLead" type="number" min="0" max="60" value="${cur.lead_days}" /></div>
        <div class="field span2"><label>Notes</label><input class="input" id="spNotes" maxlength="300" value="${esc(cur.notes || '')}" /></div>
        ${s ? `<div class="field"><label>Status</label><select class="input" id="spActive"><option value="1" ${cur.active ? 'selected' : ''}>Active</option><option value="0" ${cur.active ? '' : 'selected'}>Inactive</option></select></div>` : ''}
      </div>`,
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="spSave">Save supplier</button>'
    });
    $('#spSave').addEventListener('click', async () => {
      const b = { name: $('#spName').value, contact: $('#spContact').value, phone: $('#spPhone').value,
        email: $('#spEmail').value, lead_days: Number($('#spLead').value), notes: $('#spNotes').value };
      if (s) b.active = $('#spActive').value === '1';
      else if (isAdmin()) b.premises_id = Number(proc.premises_id);
      try {
        await api(s ? '/api/procurement/suppliers/' + s.id : '/api/procurement/suppliers', { method: s ? 'PATCH' : 'POST', body: b });
        toast('Supplier saved', 'ok'); closeModal(); done();
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
  }

  /* ------------------------------ items tab -------------------------- */

  async function tabItems(body, reload) {
    const [items, suppliers] = await Promise.all([
      api(withQ('/api/inventory')), api(withQ('/api/procurement/suppliers'))]);
    const sup = suppliers.filter((s) => s.active);
    const tracked = items.filter((i) => i.track_stock && i.active);
    body.innerHTML = `
      <div class="tile-hint" style="margin-bottom:8px">Only items with stock tracking appear here. Turn tracking on from Inventory by restocking an item.</div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Item</th><th class="num">Stock</th><th>Supplier</th><th class="num">Pack size</th><th class="num">Low-stock level</th><th></th></tr></thead>
        <tbody>${tracked.map((i) => `<tr data-id="${i.id}">
          <td><strong>${esc(i.name)}</strong></td><td class="num">${num(i.stock_qty)}</td>
          <td><select class="input sm itSup"><option value="">- none -</option>${sup.map((s) => `<option value="${s.id}" ${s.id === i.supplier_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></td>
          <td class="num"><input class="input sm pr-qty itPack" type="number" min="0.001" step="any" value="${i.pack_size || 1}" /></td>
          <td class="num"><input class="input sm pr-qty itLow" type="number" min="0" step="any" value="${i.low_stock_at}" /></td>
          <td><button class="btn btn-ghost btn-sm itSave">Save</button></td></tr>`).join('')
          || '<tr><td colspan="6" class="tile-hint">No stock-tracked items.</td></tr>'}</tbody></table></div></div>`;
    $$('tr[data-id]', body).forEach((tr) => $('.itSave', tr).addEventListener('click', async () => {
      try {
        await api('/api/procurement/items/' + tr.dataset.id, { method: 'PATCH', body: {
          supplier_id: $('.itSup', tr).value || null, pack_size: Number($('.itPack', tr).value), low_stock_at: Number($('.itLow', tr).value) } });
        toast('Item saved', 'ok');
      } catch (e) { toast(e.message, 'bad', 4500); }
    }));
  }

  /* ------------------------------------------------------------------ */
  /* Router hook (chains on top of v4)                                    */
  /* ------------------------------------------------------------------ */

  const previousRender = renderBackoffice;
  renderBackoffice = async function () {
    markHosts();
    applyWatermark(isAdmin() ? null : brandLogo());
    if (state.view !== 'procurement') return previousRender();
    const content = $('#boContent');
    $('#boTitle').textContent = 'Procurement';
    $('#boSubtitle').textContent = 'Suppliers, smart reorder suggestions and purchase orders';
    content.innerHTML = '<div class="empty-state">Loading\u2026</div>';
    try { await viewProcurement(content); }
    catch (e) { content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; }
  };
})();
