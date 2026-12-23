/* ==========================================================================
   TIL v3 — platform layer
   Built by NK-Mods x Ntandomods

   Loaded after app.js. Reuses the v2 helpers ($, $$, money, esc, api, state,
   toast, openModal) and extends the back office with the advanced tile
   dashboard, inventory, customers, promotions, cash control, attendance,
   reports, settings and integrations. The till gains order types, tables,
   customers, promo codes and split payments.
   ========================================================================== */
'use strict';

(function () {
  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function cur(n) {
    const sym = (state.premises && state.premises.currency_symbol) || '$';
    return sym + (Number(n) || 0).toFixed(2);
  }

  const MONEY_TILES = new Set(['gross', 'net', 'ticket', 'margin', 'discount', 'tax']);

  function spark(values, w = 74, h = 30) {
    const vals = (values || []).map(Number).filter((v) => Number.isFinite(v));
    if (vals.length < 2) return '';
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    const span = max - min || 1;
    const step = w / (vals.length - 1);
    const pts = vals.map((v, i) =>
      `${(i * step).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <polyline points="${pts}" /></svg>`;
  }

  function tileHTML(t) {
    const dir = t.delta > 0 ? 'up' : t.delta < 0 ? 'down' : '';
    const arrow = t.delta > 0 ? '\u25b2' : t.delta < 0 ? '\u25bc' : '\u2022';
    const delta = t.delta
      ? `<span class="delta ${dir}">${arrow} ${Math.abs(t.delta).toFixed(1)}%</span>` : '';
    let display = t.display;
    if (MONEY_TILES.has(t.key)) display = cur(display);
    const small = String(display).length > 9 ? ' small' : '';
    return `<div class="tile ${t.accent || ''}">
      <div class="tile-top"><span class="tile-icon">${t.icon}</span>
        <span class="tile-label">${esc(t.label)}</span></div>
      <div class="tile-value${small}">${esc(display)}</div>
      <div class="tile-foot">${delta}<span class="tile-hint">${esc(t.hint || '')}</span></div>
      ${spark(t.spark)}
    </div>`;
  }

  function barChart(rows, labelKey, valueKey, fmt, limit = 14) {
    const data = (rows || []).slice(0, limit);
    if (!data.length) return '<div class="empty-state">No data yet.</div>';
    const max = Math.max(1, ...data.map((r) => Number(r[valueKey]) || 0));
    return `<div class="bars">${data.map((r) => {
      const v = Number(r[valueKey]) || 0;
      const h = Math.max(2, Math.round((v / max) * 100));
      const label = String(r[labelKey] == null ? '' : r[labelKey]);
      return `<div class="bar-col" title="${esc(label)}: ${esc(fmt(v))}">
        <i style="height:${h}%"></i><span>${esc(label.slice(0, 7))}</span></div>`;
    }).join('')}</div>`;
  }

  function secHead(text) {
    return `<div class="sec-head"><h3>${esc(text)}</h3><div class="sh-line"></div></div>`;
  }

  function meter(pct, tone) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    return `<div class="meter ${tone || ''}"><i style="width:${p}%"></i></div>`;
  }

  function emptyBox(title, copy, action) {
    return `<div class="empty-state">
      <div class="es-title">${esc(title)}</div>
      <div style="margin-top:6px;font-size:13px">${esc(copy)}</div>
      ${action || ''}
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Back office: view router                                            */
  /* ------------------------------------------------------------------ */

  const TITLES = {
    dashboard: ['Dashboard', 'Live performance tiles for the selected day'],
    orders: ['Sales', 'Every transaction, across every premises'],
    shifts: ['Shifts & cash-up', 'Float, expected cash and variance per shift'],
    inventory: ['Inventory', 'Stock on hand, movements and restocking'],
    customers: ['Customers', 'Loyalty book, spend and visit history'],
    promotions: ['Promotions', 'Discount codes, minimum spend and usage'],
    cash: ['Cash control', 'Drawer movements, X-reports and Z-reports'],
    attendance: ['Attendance', 'Who clocked in, when, and for how long'],
    reports: ['Reports', 'Category, staff, product margin and hourly analysis'],
    premises: ['Premises', 'All stores on the platform'],
    staff: ['Staff', 'Operators, kitchen, managers and administrators'],
    menu: ['Menu', 'Items and prices available at the till'],
    settings: ['Settings', 'Business type, tax, currency and receipt details'],
    integrations: ['Integrations', 'API keys and webhooks'],
    audit: ['Audit trail', 'Every sensitive action is logged']
  };

  const originalRender = renderBackoffice;

  renderBackoffice = async function () {
    const content = $('#boContent');
    const [title, sub] = TITLES[state.view] || TITLES.dashboard;
    $('#boTitle').textContent = title;
    $('#boSubtitle').textContent = sub;
    content.innerHTML = '<div class="empty-state">Loading\u2026</div>';

    try {
      switch (state.view) {
        case 'dashboard':   return await viewTiles(content);
        case 'inventory':   return await viewInventory(content);
        case 'customers':   return await viewCustomers(content);
        case 'promotions':  return await viewPromotions(content);
        case 'cash':        return await viewCash(content);
        case 'attendance':  return await viewAttendance(content);
        case 'reports':     return await viewReports(content);
        case 'settings':    return await viewSettings(content);
        case 'integrations':return await viewIntegrations(content);
        default:            return await originalRender();
      }
    } catch (e) {
      content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
    }
  };

  function scopeQS() {
    if (state.user.role !== 'admin') return '';
    return state.premisesList && state.premisesList.length === 1
      ? `?premises_id=${state.premisesList[0].id}` : '';
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard: advanced tiles                                           */
  /* ------------------------------------------------------------------ */

  async function viewTiles(content) {
    const data = await api('/api/insights/tiles' + scopeQS());
    const t = data.tiles;
    const sym = data.currency_symbol || '$';

    const mixTotal = data.payment_mix.reduce((s, m) => s + Number(m.amount), 0) || 1;
    const typeTotal = data.order_type_mix.reduce((s, m) => s + Number(m.amount), 0) || 1;

    content.innerHTML = `
      <div class="live-bar">
        <span class="live-dot"></span>
        <span class="live-text"><strong>${esc(data.business_date)}</strong> \u00b7
          ${data.scope === 'group' ? 'whole group' : 'this premises'} \u00b7
          ${t.find((x) => x.key === 'tills').value} till(s) open \u00b7
          ${data.staff_on_duty} staff on duty</span>
        <span class="live-spacer"></span>
        <button class="btn btn-ghost btn-sm" id="tileRefresh">Refresh</button>
        <button class="btn btn-ghost btn-sm" id="tileReports">Open reports</button>
      </div>

      <div class="tile-grid">${t.map(tileHTML).join('')}</div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div class="table-wrap">
          <div style="padding:13px 15px;border-bottom:1px solid var(--line)">
            <strong style="font-size:13px">Payment mix</strong>
            <span style="font-size:11px;color:var(--text-faint)"> today</span>
          </div>
          <div style="padding:12px 15px">
            ${data.payment_mix.length ? data.payment_mix.map((m) => `
              <div style="margin-bottom:11px">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                  <span style="text-transform:capitalize">${esc(m.method)}</span>
                  <span class="mono-s">${sym}${(Number(m.amount) || 0).toFixed(2)}</span>
                </div>
                ${meter((Number(m.amount) / mixTotal) * 100, 'ok')}
              </div>`).join('') : '<div class="tile-hint">No sales yet today.</div>'}
          </div>
        </div>

        <div class="table-wrap">
          <div style="padding:13px 15px;border-bottom:1px solid var(--line)">
            <strong style="font-size:13px">Order types</strong>
            <span style="font-size:11px;color:var(--text-faint)"> today</span>
          </div>
          <div style="padding:12px 15px">
            ${data.order_type_mix.length ? data.order_type_mix.map((m) => `
              <div style="margin-bottom:11px">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                  <span style="text-transform:capitalize">${esc(String(m.order_type).replace(/_/g, ' '))}</span>
                  <span class="mono-s">${m.n} \u00b7 ${sym}${(Number(m.amount) || 0).toFixed(2)}</span>
                </div>
                ${meter((Number(m.amount) / typeTotal) * 100, 'info')}
              </div>`).join('') : '<div class="tile-hint">No sales yet today.</div>'}
          </div>
        </div>
      </div>

      ${secHead('Last 14 days')}
      <div class="table-wrap" style="padding:6px 12px 12px">
        ${barChart(data.series, 'date', 'gross', (v) => sym + v.toFixed(2), 14)}
      </div>

      ${data.low_stock > 0 ? `
        ${secHead('Low stock alerts')}
        <div class="table-wrap"><div class="table-scroll"><table class="dt">
          <thead><tr><th>Item</th><th>SKU</th><th class="num">On hand</th><th class="num">Reorder at</th><th>Status</th></tr></thead>
          <tbody id="lowStockBody"><tr><td colspan="5" class="tile-hint">Loading\u2026</td></tr></tbody>
        </table></div></div>` : ''}
    `;

    $('#tileRefresh').addEventListener('click', () => viewTiles(content));
    $('#tileReports').addEventListener('click', () => {
      state.view = 'reports';
      $$('.bo-nav-item').forEach((x) => x.classList.toggle('active', x.dataset.view === 'reports'));
      renderBackoffice();
    });

    if (data.low_stock > 0) {
      const low = await api('/api/inventory/low' + scopeQS());
      const body = $('#lowStockBody');
      if (body) {
        body.innerHTML = low.map((r) => `<tr>
          <td class="strong">${esc(r.name)}</td>
          <td class="mono-s">${esc(r.sku || '\u2014')}</td>
          <td class="num">${Number(r.stock_qty)}</td>
          <td class="num">${Number(r.low_stock_at)}</td>
          <td><span class="pill bad">Restock</span></td>
        </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">All healthy.</td></tr>';
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Inventory                                                           */
  /* ------------------------------------------------------------------ */

  async function viewInventory(content) {
    const rows = await api('/api/inventory' + scopeQS());
    const low = rows.filter((r) => r.low);
    const value = rows.reduce((s, r) => s + (Number(r.stock_qty) || 0) * (Number(r.cost) || 0), 0);

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'x', label: 'Tracked lines', icon: '\ud83d\udce6', accent: 'brand',
          display: String(rows.filter((r) => r.track_stock).length), hint: `${rows.length} items total`, spark: [] })}
        ${tileHTML({ key: 'x', label: 'Low stock', icon: '\u26a0\ufe0f', accent: low.length ? 'bad' : 'ok',
          display: String(low.length), hint: low.length ? 'needs restocking' : 'all healthy', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Stock value', icon: '\ud83d\udcb0', accent: 'info',
          display: value.toFixed(2), hint: 'at cost price', spark: [] })}
      </div>

      ${secHead('Stock on hand')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr>
          <th>Item</th><th>SKU</th><th>Category</th>
          <th class="num">On hand</th><th class="num">Reorder</th>
          <th class="num">Cost</th><th class="num">Value</th><th></th>
        </tr></thead>
        <tbody>
          ${rows.map((r) => `<tr>
            <td class="strong">${esc(r.name)}</td>
            <td class="mono-s">${esc(r.sku || '\u2014')}</td>
            <td>${esc(r.category)}</td>
            <td class="num">${r.track_stock ? Number(r.stock_qty) : '<span class="tile-hint">untracked</span>'}</td>
            <td class="num">${r.track_stock ? Number(r.low_stock_at) : '\u2014'}</td>
            <td class="num">${cur(r.cost)}</td>
            <td class="num">${cur((Number(r.stock_qty) || 0) * (Number(r.cost) || 0))}</td>
            <td style="white-space:nowrap">
              ${r.low ? '<span class="pill bad" style="margin-right:6px">Low</span>' : ''}
              <button class="btn btn-ghost btn-sm" data-restock="${r.id}" data-name="${esc(r.name)}">Restock</button>
              <button class="btn btn-ghost btn-sm" data-adjust="${r.id}" data-name="${esc(r.name)}" data-qty="${r.stock_qty}">Adjust</button>
            </td>
          </tr>`).join('') || '<tr><td colspan="8" class="tile-hint">No menu items yet.</td></tr>'}
        </tbody>
      </table></div></div>

      ${secHead('Recent movements')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>When</th><th>Item</th><th class="num">Change</th><th class="num">Balance</th><th>Reason</th><th>Reference</th></tr></thead>
        <tbody id="moveBody"><tr><td colspan="6" class="tile-hint">Loading\u2026</td></tr></tbody>
      </table></div></div>
    `;

    const moves = await api('/api/inventory/movements' + scopeQS());
    $('#moveBody').innerHTML = moves.map((m) => `<tr>
      <td class="mono-s">${new Date(m.at).toLocaleString('en-GB')}</td>
      <td class="strong">${esc(m.item_name)}</td>
      <td class="num" style="color:${m.delta < 0 ? 'var(--bad)' : 'var(--ok)'}">${m.delta > 0 ? '+' : ''}${m.delta}</td>
      <td class="num">${m.balance}</td>
      <td>${esc(m.reason)}</td>
      <td class="mono-s">${esc(m.reference || '\u2014')}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="tile-hint">No movements yet.</td></tr>';

    $$('[data-restock]', content).forEach((b) => b.addEventListener('click', () =>
      openRestock(Number(b.dataset.restock), b.dataset.name, content)));
    $$('[data-adjust]', content).forEach((b) => b.addEventListener('click', () =>
      openAdjust(Number(b.dataset.adjust), b.dataset.name, Number(b.dataset.qty), content)));
  }

  function openRestock(id, name, content) {
    openModal({
      title: 'Restock ' + name,
      subtitle: 'Adds stock and records the movement',
      body: `
        <div class="form-grid">
          <div class="field"><label>Quantity received</label>
            <input class="input" id="rsQty" type="number" min="1" step="1" value="10" /></div>
          <div class="field"><label>Unit cost</label>
            <input class="input" id="rsCost" type="number" min="0" step="0.01" placeholder="optional" /></div>
          <div class="field span2"><label>Reference (invoice / GRN)</label>
            <input class="input" id="rsRef" placeholder="e.g. GRN-1042" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="rsSave">Add stock</button>`
    });
    $('#rsSave').addEventListener('click', async () => {
      const qty = Number($('#rsQty').value);
      if (!(qty > 0)) return toast('Enter a quantity', 'bad');
      try {
        await api(`/api/inventory/${id}/restock`, {
          method: 'POST',
          body: { qty, cost: $('#rsCost').value === '' ? undefined : Number($('#rsCost').value),
            reference: $('#rsRef').value }
        });
        closeModal();
        toast('Stock added', 'ok');
        viewInventory(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  function openAdjust(id, name, current, content) {
    openModal({
      title: 'Adjust ' + name,
      subtitle: `On hand: ${current}`,
      body: `
        <div class="form-grid">
          <div class="field"><label>Change (+ / \u2212)</label>
            <input class="input" id="adDelta" type="number" step="1" value="-1" /></div>
          <div class="field"><label>Reason</label>
            <select class="input" id="adReason">
              <option value="wastage">Wastage</option>
              <option value="breakage">Breakage</option>
              <option value="count">Stock count correction</option>
              <option value="transfer">Transfer</option>
              <option value="adjustment">Other</option>
            </select></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="adSave">Apply</button>`
    });
    $('#adSave').addEventListener('click', async () => {
      const delta = Number($('#adDelta').value);
      if (!delta) return toast('Enter a non-zero change', 'bad');
      try {
        await api(`/api/inventory/${id}/adjust`, {
          method: 'POST', body: { delta, reason: $('#adReason').value }
        });
        closeModal();
        toast('Stock adjusted', 'ok');
        viewInventory(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Customers                                                           */
  /* ------------------------------------------------------------------ */

  async function viewCustomers(content) {
    const rows = await api('/api/customers' + scopeQS());
    const spend = rows.reduce((s, c) => s + Number(c.spend || 0), 0);
    const points = rows.reduce((s, c) => s + Number(c.points || 0), 0);

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'x', label: 'Customers', icon: '\ud83d\udc65', accent: 'brand',
          display: String(rows.length), hint: 'on the loyalty book', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Lifetime spend', icon: '\ud83d\udcb0', accent: 'ok',
          display: spend.toFixed(2), hint: 'across all visits', spark: [] })}
        ${tileHTML({ key: 'x', label: 'Points outstanding', icon: '\ud83c\udf81', accent: 'warn',
          display: String(points), hint: '100 points = 1.00', spark: [] })}
      </div>

      ${secHead('Loyalty book')}
      <div style="display:flex;gap:9px;margin-bottom:12px">
        <input class="input" id="custSearch" placeholder="Search name or phone\u2026" style="max-width:280px" />
        <button class="btn btn-primary btn-sm" id="custNew">New customer</button>
      </div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Name</th><th>Phone</th><th class="num">Visits</th>
          <th class="num">Spend</th><th class="num">Points</th><th>Last visit</th><th></th></tr></thead>
        <tbody id="custBody">${customerRows(rows)}</tbody>
      </table></div></div>
    `;

    $('#custNew').addEventListener('click', () => openCustomerForm(content));
    $('#custSearch').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      const filtered = rows.filter((c) =>
        String(c.name).toLowerCase().includes(q) || String(c.phone || '').includes(q));
      $('#custBody').innerHTML = customerRows(filtered);
      bindCustomerRows(content);
    });
    bindCustomerRows(content);
  }

  function customerRows(rows) {
    return rows.map((c) => `<tr>
      <td class="strong">${esc(c.name)}</td>
      <td class="mono-s">${esc(c.phone || '\u2014')}</td>
      <td class="num">${c.visits}</td>
      <td class="num">${cur(c.spend)}</td>
      <td class="num">${c.points}</td>
      <td class="mono-s">${c.last_visit ? new Date(c.last_visit).toLocaleDateString('en-GB') : '\u2014'}</td>
      <td><button class="btn btn-ghost btn-sm" data-cust="${c.id}" data-name="${esc(c.name)}">Open</button></td>
    </tr>`).join('') || '<tr><td colspan="7" class="tile-hint">No customers yet.</td></tr>';
  }

  function bindCustomerRows(content) {
    $$('[data-cust]', content).forEach((b) => b.addEventListener('click', () =>
      openCustomerDetail(Number(b.dataset.cust))));
  }

  function openCustomerForm(content) {
    openModal({
      title: 'New customer',
      body: `
        <div class="form-grid">
          <div class="field span2"><label>Full name</label><input class="input" id="cName" /></div>
          <div class="field"><label>Phone</label><input class="input" id="cPhone" placeholder="0772 000 111" /></div>
          <div class="field"><label>Email</label><input class="input" id="cEmail" type="email" /></div>
          <div class="field span2"><label>Notes</label><input class="input" id="cNotes" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="cSave">Create</button>`
    });
    $('#cSave').addEventListener('click', async () => {
      try {
        await api('/api/customers', {
          method: 'POST',
          body: { name: $('#cName').value, phone: $('#cPhone').value,
            email: $('#cEmail').value, notes: $('#cNotes').value }
        });
        closeModal();
        toast('Customer created', 'ok');
        viewCustomers(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  async function openCustomerDetail(id) {
    const data = await api('/api/customers/' + id);
    const c = data.customer;
    openModal({
      title: c.name,
      subtitle: c.phone || 'no phone',
      wide: true,
      body: `
        <div class="form-grid" style="margin-bottom:14px">
          <div class="field"><label>Visits</label><div class="kv"><span class="v">${c.visits}</span></div></div>
          <div class="field"><label>Lifetime spend</label><div class="kv"><span class="v">${cur(c.spend)}</span></div></div>
          <div class="field"><label>Points</label><div class="kv"><span class="v">${c.points}</span></div></div>
          <div class="field"><label>Last visit</label><div class="kv"><span class="v">${c.last_visit ? new Date(c.last_visit).toLocaleDateString('en-GB') : '\u2014'}</span></div></div>
        </div>
        ${secHead('Order history')}
        <div class="table-wrap"><table class="dt">
          <thead><tr><th>Receipt</th><th>When</th><th>Type</th><th class="num">Total</th><th>Status</th></tr></thead>
          <tbody>${data.orders.map((o) => `<tr>
            <td class="mono-s">${esc(o.ref)}</td>
            <td class="mono-s">${new Date(o.created_at).toLocaleString('en-GB')}</td>
            <td>${esc(String(o.order_type).replace(/_/g, ' '))}</td>
            <td class="num">${cur(o.total)}</td>
            <td>${esc(o.status)}</td>
          </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">No orders yet.</td></tr>'}</tbody>
        </table></div>`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>`
    });
  }

  /* ------------------------------------------------------------------ */
  /* Promotions                                                          */
  /* ------------------------------------------------------------------ */

  async function viewPromotions(content) {
    const rows = await api('/api/promotions' + scopeQS());
    content.innerHTML = `
      <div style="display:flex;gap:9px;margin-bottom:12px">
        <button class="btn btn-primary btn-sm" id="promoNew">New promotion</button>
      </div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Code</th><th>Label</th><th>Discount</th><th class="num">Min spend</th>
          <th class="num">Used</th><th>Window</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.map((p) => `<tr>
          <td class="strong mono-s">${esc(p.code)}</td>
          <td>${esc(p.label || '\u2014')}</td>
          <td>${p.kind === 'percent' ? p.value + '%' : cur(p.value)}</td>
          <td class="num">${cur(p.min_spend)}</td>
          <td class="num">${p.uses}${p.max_uses ? ' / ' + p.max_uses : ''}</td>
          <td class="mono-s">${esc(p.starts_at || 'always')} \u2192 ${esc(p.ends_at || 'open')}</td>
          <td>${p.active ? '<span class="pill ok">Active</span>' : '<span class="pill">Off</span>'}</td>
          <td style="white-space:nowrap">
            <button class="btn btn-ghost btn-sm" data-toggle="${p.id}" data-active="${p.active}">${p.active ? 'Disable' : 'Enable'}</button>
            <button class="btn btn-ghost btn-sm" data-del="${p.id}">Delete</button>
          </td>
        </tr>`).join('') || '<tr><td colspan="8" class="tile-hint">No promotions yet.</td></tr>'}</tbody>
      </table></div></div>
    `;

    $('#promoNew').addEventListener('click', () => openPromoForm(content));
    $$('[data-toggle]', content).forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('/api/promotions/' + b.dataset.toggle, {
          method: 'PATCH', body: { active: b.dataset.active === '1' ? 0 : 1 }
        });
        viewPromotions(content);
      } catch (e) { toast(e.message, 'bad'); }
    }));
    $$('[data-del]', content).forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('/api/promotions/' + b.dataset.del, { method: 'DELETE' });
        toast('Promotion deleted', 'ok');
        viewPromotions(content);
      } catch (e) { toast(e.message, 'bad'); }
    }));
  }

  function openPromoForm(content) {
    openModal({
      title: 'New promotion',
      body: `
        <div class="form-grid">
          <div class="field"><label>Code</label><input class="input" id="pCode" placeholder="WELCOME10" /></div>
          <div class="field"><label>Label</label><input class="input" id="pLabel" placeholder="10% off first order" /></div>
          <div class="field"><label>Type</label>
            <select class="input" id="pKind"><option value="percent">Percentage</option><option value="fixed">Fixed amount</option></select></div>
          <div class="field"><label>Value</label><input class="input" id="pValue" type="number" min="0" step="0.5" value="10" /></div>
          <div class="field"><label>Minimum spend</label><input class="input" id="pMin" type="number" min="0" step="0.5" value="0" /></div>
          <div class="field"><label>Max uses (0 = unlimited)</label><input class="input" id="pMax" type="number" min="0" value="0" /></div>
          <div class="field"><label>Starts</label><input class="input" id="pStart" type="date" /></div>
          <div class="field"><label>Ends</label><input class="input" id="pEnd" type="date" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="pSave">Create</button>`
    });
    $('#pSave').addEventListener('click', async () => {
      try {
        await api('/api/promotions', {
          method: 'POST',
          body: {
            code: $('#pCode').value, label: $('#pLabel').value, kind: $('#pKind').value,
            value: Number($('#pValue').value), min_spend: Number($('#pMin').value),
            max_uses: Number($('#pMax').value),
            starts_at: $('#pStart').value, ends_at: $('#pEnd').value
          }
        });
        closeModal();
        toast('Promotion created', 'ok');
        viewPromotions(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Cash control                                                        */
  /* ------------------------------------------------------------------ */

  async function viewCash(content) {
    let tab = content.dataset.cashTab || 'live';

    const tabs = `
      <div class="chip-row" style="margin-bottom:14px">
        <button class="chip ${tab === 'live' ? 'active' : ''}" data-ctab="live">Live shift</button>
        <button class="chip ${tab === 'cashups' ? 'active' : ''}" data-ctab="cashups">Cash-ups</button>
        <button class="chip ${tab === 'banking' ? 'active' : ''}" data-ctab="banking">Daily banking</button>
      </div>`;

    if (tab === 'cashups') return renderCashupHistory(content, tabs);
    if (tab === 'banking') return renderDailyBanking(content, tabs);

    const data = await api('/api/cash/current');
    if (!data.shift) {
      content.innerHTML = tabs + emptyBox('No open shift',
        'Cash control follows the operator shift. Open a shift at the till first.');
      wireCashTabs(content);
      return;
    }
    const t = data.totals;
    content.innerHTML = tabs + `
      <div class="live-bar">
        <span class="live-dot"></span>
        <span class="live-text">Shift <strong>#${data.shift.id}</strong> \u00b7 opened
          ${new Date(data.shift.opened_at).toLocaleString('en-GB')} \u00b7 float ${cur(data.shift.opening_float)}</span>
        <span class="live-spacer"></span>
        <button class="btn btn-ghost btn-sm" id="cashIn">Cash in</button>
        <button class="btn btn-ghost btn-sm" id="cashOut">Cash out</button>
        <button class="btn btn-ghost btn-sm" id="xReport">X-report</button>
        <button class="btn btn-primary btn-sm" id="doCashup">Cash up</button>
      </div>

      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'gross', label: 'Sales this shift', icon: '\ud83d\udcb0', accent: 'brand',
          display: t.gross.toFixed(2), hint: `${t.orders} orders`, spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Cash in drawer', icon: '\ud83d\udcb5', accent: 'ok',
          display: t.expected.toFixed(2), hint: 'expected', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Card + mobile', icon: '\ud83d\udcb3', accent: 'info',
          display: (t.gross - t.cashSales).toFixed(2), hint: 'non-cash', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Refunds', icon: '\u21a9\ufe0f', accent: 'bad',
          display: t.refunds.toFixed(2), hint: 'this shift', spark: [] })}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div class="table-wrap" style="padding:14px 16px">
          <strong style="font-size:13px">Drawer reconciliation</strong>
          <div style="margin-top:10px">
            <div class="kv"><span class="k">Opening float</span><span class="v">${cur(data.shift.opening_float)}</span></div>
            <div class="kv"><span class="k">Cash sales</span><span class="v">${cur(t.cashSales)}</span></div>
            <div class="kv"><span class="k">Cash in</span><span class="v">${cur(t.cashIn)}</span></div>
            <div class="kv"><span class="k">Cash out / pickups</span><span class="v">\u2212${cur(t.cashOut)}</span></div>
            <div class="kv"><span class="k">Refunds</span><span class="v">\u2212${cur(t.refunds)}</span></div>
            <div class="kv" style="border-top:1px solid var(--line);margin-top:6px;padding-top:9px">
              <span class="k" style="color:var(--text)"><strong>Expected in drawer</strong></span>
              <span class="v" style="color:var(--accent-soft)">${cur(t.expected)}</span></div>
          </div>
        </div>
        <div class="table-wrap" style="padding:14px 16px">
          <strong style="font-size:13px">Tender split</strong>
          <div style="margin-top:10px">
            ${t.byMethod.map((m) => `<div class="kv"><span class="k" style="text-transform:capitalize">${esc(m.method)}</span>
              <span class="v">${cur(m.amount)} <span class="tile-hint">(${m.n})</span></span></div>`).join('')
              || '<div class="tile-hint">No payments yet.</div>'}
            <div class="kv" style="border-top:1px solid var(--line);margin-top:6px;padding-top:9px">
              <span class="k">Discounts</span><span class="v">${cur(t.discounts)}</span></div>
            <div class="kv"><span class="k">Tax collected</span><span class="v">${cur(t.tax)}</span></div>
            <div class="kv"><span class="k">Service charge</span><span class="v">${cur(t.service)}</span></div>
          </div>
        </div>
      </div>

      ${secHead('Drawer movements')}
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>When</th><th>Type</th><th class="num">Amount</th><th>Reason</th></tr></thead>
        <tbody>${t.movements.map((m) => `<tr>
          <td class="mono-s">${new Date(m.at).toLocaleString('en-GB')}</td>
          <td style="text-transform:capitalize">${esc(m.kind)}</td>
          <td class="num">${cur(m.amount)}</td>
          <td>${esc(m.reason || '\u2014')}</td>
        </tr>`).join('') || '<tr><td colspan="4" class="tile-hint">No movements.</td></tr>'}</tbody>
      </table></div>
    `;

    wireCashTabs(content);
    $('#cashIn').addEventListener('click', () => openCashMove('in', content));
    $('#cashOut').addEventListener('click', () => openCashMove('out', content));
    $('#xReport').addEventListener('click', async () => {
      const r = await api('/api/cash/x-report');
      openReportModal('X-report (mid-shift)', r);
    });
    $('#doCashup').addEventListener('click', () => openCashUp(content, data));
  }

  function wireCashTabs(content) {
    content.querySelectorAll('[data-ctab]').forEach((b) => {
      b.addEventListener('click', () => {
        content.dataset.cashTab = b.dataset.ctab;
        viewCash(content);
      });
    });
  }

  /* ------------------------- cash-up history ------------------------ */

  async function renderCashupHistory(content, tabs) {
    let d;
    try { d = await api('/api/cash/cashups?limit=100'); }
    catch (e) {
      content.innerHTML = tabs + emptyBox('Cash-ups are a back-office view',
        'Sign in to the back office to review reconciled shifts.');
      wireCashTabs(content);
      return;
    }
    const t = d.totals;
    const rows = d.cashups || [];

    content.innerHTML = tabs + `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'gross', label: 'Cash-ups', icon: '\ud83e\uddfe', accent: 'brand',
          display: String(t.n), hint: `${t.balanced} balanced`, spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Expected', icon: '\ud83d\udcb5', accent: 'info',
          display: Number(t.expected).toFixed(2), hint: 'across all', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Counted', icon: '\u2705', accent: 'ok',
          display: Number(t.counted).toFixed(2), hint: 'in the drawer', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Net variance', icon: '\u26a0\ufe0f',
          accent: Math.abs(Number(t.variance)) < 0.005 ? 'ok' : (Number(t.variance) < 0 ? 'bad' : 'warn'),
          display: (Number(t.variance) >= 0 ? '+' : '') + Number(t.variance).toFixed(2),
          hint: `${t.shorts} short \u00b7 ${t.overs} over`, spark: [] })}
      </div>

      ${secHead('Reconciled shifts', rows.length ? `${rows.length} records` : '')}
      <div class="table-wrap"><table class="dt">
        <thead><tr>
          <th>Date</th><th>Premises</th><th>Cashier</th><th class="num">Net</th>
          <th class="num">Expected</th><th class="num">Counted</th><th class="num">Variance</th>
          <th>Status</th><th></th>
        </tr></thead>
        <tbody>${rows.map((c) => {
          const v = Number(c.variance);
          const cls = c.status === 'balanced' ? 'ok' : (c.status === 'short' ? 'bad' : 'warn');
          return `<tr>
            <td class="mono-s">${esc(c.biz_date)}</td>
            <td>${esc(c.premises_code || c.premises_name || '\u2014')}</td>
            <td>${esc(c.cashier || '\u2014')}</td>
            <td class="num">${cur(c.net)}</td>
            <td class="num">${cur(c.expected)}</td>
            <td class="num">${cur(c.counted)}</td>
            <td class="num" style="color:var(--${cls === 'ok' ? 'ok' : (cls === 'bad' ? 'bad' : 'warn')})">
              ${v >= 0 ? '+' : ''}${v.toFixed(2)}</td>
            <td><span class="tag tag-${cls}">${esc(c.status)}</span></td>
            <td><button class="btn btn-ghost btn-sm" data-cu="${c.id}">View</button></td>
          </tr>`;
        }).join('') || '<tr><td colspan="9" class="tile-hint">No cash-ups yet. Cash up a shift from the Live shift tab.</td></tr>'}</tbody>
      </table></div>
    `;

    wireCashTabs(content);
    content.querySelectorAll('[data-cu]').forEach((b) => {
      b.addEventListener('click', () => openCashupDetail(Number(b.dataset.cu)));
    });
  }

  async function openCashupDetail(id) {
    let d;
    try { d = await api('/api/cash/cashups/' + id); }
    catch (e) { return toast(e.message, 'bad', 4200); }
    const c = d.cashup;
    const v = Number(c.variance);
    const denoms = c.denominations ? JSON.parse(c.denominations) : null;
    openModal({
      title: 'Cash-up #' + c.id,
      subtitle: `${c.premises_name || ''} \u00b7 ${c.biz_date} \u00b7 ${c.cashier || ''}`,
      wide: true,
      body: `
        <div class="form-grid" style="margin-bottom:12px">
          <div class="field"><label>Opening float</label><div class="kv"><span class="v">${cur(c.opening_float)}</span></div></div>
          <div class="field"><label>Gross</label><div class="kv"><span class="v">${cur(c.gross)}</span></div></div>
          <div class="field"><label>Refunds</label><div class="kv"><span class="v">${cur(c.refunds)}</span></div></div>
          <div class="field"><label>Net</label><div class="kv"><span class="v">${cur(c.net)}</span></div></div>
          <div class="field"><label>Tax</label><div class="kv"><span class="v">${cur(c.tax)}</span></div></div>
          <div class="field"><label>Service</label><div class="kv"><span class="v">${cur(c.service)}</span></div></div>
          <div class="field"><label>Orders</label><div class="kv"><span class="v">${c.order_count}</span></div></div>
          <div class="field"><label>Average</label><div class="kv"><span class="v">${cur(c.average)}</span></div></div>
        </div>
        <div class="table-wrap" style="margin-bottom:12px"><table class="dt">
          <thead><tr><th>Tender</th><th class="num">Amount</th></tr></thead>
          <tbody>
            <tr><td>Cash</td><td class="num">${cur(c.cash_sales)}</td></tr>
            <tr><td>Card</td><td class="num">${cur(c.card_sales)}</td></tr>
            <tr><td>Mobile</td><td class="num">${cur(c.mobile_sales)}</td></tr>
            <tr><td>Other</td><td class="num">${cur(c.other_sales)}</td></tr>
            <tr><td>Cash in</td><td class="num">${cur(c.cash_in)}</td></tr>
            <tr><td>Cash out / pickups</td><td class="num">\u2212${cur(c.cash_out)}</td></tr>
          </tbody>
        </table></div>
        <div class="table-wrap" style="margin-bottom:12px"><table class="dt">
          <thead><tr><th>Reconciliation</th><th class="num">Amount</th></tr></thead>
          <tbody>
            <tr><td>Expected in drawer</td><td class="num">${cur(c.expected)}</td></tr>
            <tr><td>Counted</td><td class="num">${cur(c.counted)}</td></tr>
            <tr><td><strong>Variance</strong></td><td class="num"><strong>${v >= 0 ? '+' : ''}${v.toFixed(2)}</strong></td></tr>
          </tbody>
        </table></div>
        ${denoms ? `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">
          Counted by denomination: ${Object.entries(denoms).filter(([, n]) => Number(n) > 0)
            .map(([d, n]) => `${n} \u00d7 ${cur(Number(d))}`).join(' \u00b7 ') || '\u2014'}</div>` : ''}
        ${c.note ? `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">Note: ${esc(c.note)}</div>` : ''}
        ${d.movements && d.movements.length ? `
          <div class="table-wrap"><table class="dt">
            <thead><tr><th>When</th><th>Type</th><th class="num">Amount</th><th>Reason</th></tr></thead>
            <tbody>${d.movements.map((m) => `<tr>
              <td class="mono-s">${new Date(m.at).toLocaleString('en-GB')}</td>
              <td style="text-transform:capitalize">${esc(m.kind)}</td>
              <td class="num">${cur(m.amount)}</td><td>${esc(m.reason || '\u2014')}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : ''}
      `,
      footer: `<button class="btn btn-ghost" id="cuPrint">Print</button>
               <button class="btn btn-primary" data-close>Done</button>`
    });
    const pb = $('#cuPrint');
    if (pb) pb.addEventListener('click', () => window.print());
  }

  /* ------------------------- daily banking -------------------------- */

  async function renderDailyBanking(content, tabs) {
    const date = state.boDate || new Date().toISOString().slice(0, 10);
    let d;
    try { d = await api('/api/cash/daily?date=' + encodeURIComponent(date)); }
    catch (e) {
      content.innerHTML = tabs + emptyBox('Banking is a back-office view',
        'Sign in to the back office to see the daily roll-up.');
      wireCashTabs(content);
      return;
    }
    const t = d.total;
    const v = Number(t.variance);

    content.innerHTML = tabs + `
      <div class="live-bar">
        <span class="live-dot"></span>
        <span class="live-text">Banking day <strong>${esc(d.date)}</strong> \u00b7 ${d.rows.length} premises cashed up</span>
      </div>
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'gross', label: 'Net banked', icon: '\ud83c\udfe6', accent: 'brand',
          display: Number(t.net).toFixed(2), hint: `${t.cashups} cash-ups`, spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Cash', icon: '\ud83d\udcb5', accent: 'ok',
          display: Number(t.cash_sales).toFixed(2), hint: 'to bank', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Card + mobile', icon: '\ud83d\udcb3', accent: 'info',
          display: (Number(t.card_sales) + Number(t.mobile_sales)).toFixed(2), hint: 'electronic', spark: [] })}
        ${tileHTML({ key: 'gross', label: 'Variance', icon: '\u26a0\ufe0f',
          accent: Math.abs(v) < 0.005 ? 'ok' : (v < 0 ? 'bad' : 'warn'),
          display: (v >= 0 ? '+' : '') + v.toFixed(2), hint: 'counted vs expected', spark: [] })}
      </div>
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>Premises</th><th class="num">Cash-ups</th><th class="num">Net</th>
          <th class="num">Cash</th><th class="num">Card</th><th class="num">Mobile</th>
          <th class="num">Expected</th><th class="num">Counted</th><th class="num">Variance</th></tr></thead>
        <tbody>${d.rows.map((r) => `<tr>
          <td>${esc(r.premises_name)}</td>
          <td class="num">${r.cashups}</td>
          <td class="num">${cur(r.net)}</td>
          <td class="num">${cur(r.cash_sales)}</td>
          <td class="num">${cur(r.card_sales)}</td>
          <td class="num">${cur(r.mobile_sales)}</td>
          <td class="num">${cur(r.expected)}</td>
          <td class="num">${cur(r.counted)}</td>
          <td class="num">${Number(r.variance) >= 0 ? '+' : ''}${Number(r.variance).toFixed(2)}</td>
        </tr>`).join('') || '<tr><td colspan="9" class="tile-hint">Nothing cashed up on this day.</td></tr>'}</tbody>
      </table></div>
    `;
    wireCashTabs(content);
  }

  /* --------------------------- cash-up form ------------------------- */

  async function openCashUp(content, data) {
    const t = data.totals;
    let denoms = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1];
    try { const r = await api('/api/cash/denominations'); denoms = r.denominations || denoms; }
    catch (_) { /* fall back to the default ladder */ }

    const mobileExp = (t.byMethod || []).filter((m) => m.method === 'mobile').reduce((a, m) => a + Number(m.amount), 0);
    openModal({
      title: 'Cash up shift #' + data.shift.id,
      subtitle: 'Count the drawer, then close the shift',
      wide: true,
      body: `
        <div class="table-wrap" style="padding:14px 16px;margin-bottom:14px">
          <div class="kv"><span class="k">Opening float</span><span class="v">${cur(data.shift.opening_float)}</span></div>
          <div class="kv"><span class="k">Cash sales</span><span class="v">${cur(t.cashSales)}</span></div>
          <div class="kv"><span class="k">Cash in</span><span class="v">${cur(t.cashIn)}</span></div>
          <div class="kv"><span class="k">Cash out / pickups</span><span class="v">\u2212${cur(t.cashOut)}</span></div>
          <div class="kv"><span class="k">Refunds</span><span class="v">\u2212${cur(t.refunds)}</span></div>
          <div class="kv" style="border-top:1px solid var(--line);margin-top:6px;padding-top:9px">
            <span class="k" style="color:var(--text)"><strong>Expected in drawer</strong></span>
            <span class="v" style="color:var(--accent-soft)"><strong>${cur(t.expected)}</strong></span></div>
        </div>

        <div class="sec-head" style="margin:0 0 8px"><h3 style="font-size:13px">Count the notes and coins</h3></div>
        <div class="form-grid" id="denomGrid">
          ${denoms.map((d) => `<div class="field">
            <label>${cur(d)}</label>
            <input class="input denom" data-d="${d}" type="number" min="0" step="1" placeholder="0" />
          </div>`).join('')}
        </div>

        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Counted total (auto)</label>
            <input class="input" id="cuCounted" type="number" min="0" step="0.01" placeholder="0.00" /></div>
          <div class="field"><label>Variance</label>
            <input class="input" id="cuVariance" readonly value="0.00" /></div>
        </div>
        ${mobileExp > 0 ? `<div class="field" style="margin-top:10px"><label>Mobile money received (EcoCash etc.) - expected ${cur(mobileExp)}</label>
          <input class="input" id="cuMobile" type="number" min="0" step="0.01" value="${mobileExp.toFixed(2)}" /></div>` : ''}
        <div class="field" style="margin-top:10px"><label>Note (optional)</label>
          <input class="input" id="cuNote" placeholder="e.g. short 2.00 — customer walked off" /></div>
        <div class="tile-hint" style="margin-top:10px">
          Cashing up closes the shift and freezes these numbers. It cannot be edited afterwards.
        </div>
      `,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="cuSave">Cash up & close shift</button>`
    });

    const expected = Number(t.expected);
    const countedEl = $('#cuCounted');
    const varEl = $('#cuVariance');

    const recompute = () => {
      const c = Number(countedEl.value) || 0;
      const v = c - expected;
      varEl.value = (v >= 0 ? '+' : '') + v.toFixed(2);
      varEl.style.color = Math.abs(v) < 0.005 ? 'var(--ok)'
        : (v < 0 ? 'var(--bad)' : 'var(--warn)');
    };

    const denomInputs = Array.from(document.querySelectorAll('.denom'));
    denomInputs.forEach((inp) => {
      inp.addEventListener('input', () => {
        let total = 0;
        denomInputs.forEach((i) => { total += (Number(i.dataset.d) || 0) * (Number(i.value) || 0); });
        if (total > 0) countedEl.value = total.toFixed(2);
        recompute();
      });
    });
    countedEl.addEventListener('input', recompute);

    $('#cuSave').addEventListener('click', async () => {
      const denominations = {};
      let anyDenom = false;
      denomInputs.forEach((i) => {
        const n = Number(i.value) || 0;
        if (n > 0) { denominations[i.dataset.d] = n; anyDenom = true; }
      });
      try {
        const r = await api('/api/cash/cashup', {
          method: 'POST',
          body: {
            counted_cash: Number(countedEl.value) || 0,
            denominations: anyDenom ? denominations : null,
            counted_mobile: $('#cuMobile') ? $('#cuMobile').value : undefined,
            note: $('#cuNote').value
          }
        });
        closeModal();
        const v = Number(r.cashup.variance);
        toast(`Cashed up \u00b7 ${r.status} ${v >= 0 ? '+' : ''}${v.toFixed(2)}`,
          r.status === 'balanced' ? 'ok' : 'warn', 5000);
        content.dataset.cashTab = 'cashups';
        viewCash(content);
      } catch (e) { toast(e.message, 'bad', 4500); }
    });
  }

  function openCashMove(kind, content) {
    openModal({
      title: kind === 'in' ? 'Cash in' : 'Cash out',
      subtitle: 'Recorded against the open shift',
      body: `<div class="form-grid">
        <div class="field"><label>Amount</label><input class="input" id="cmAmt" type="number" min="0" step="0.5" /></div>
        <div class="field"><label>Reason</label><input class="input" id="cmReason" placeholder="e.g. banking, change float" /></div>
      </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="cmSave">Record</button>`
    });
    $('#cmSave').addEventListener('click', async () => {
      try {
        await api('/api/cash/movement', {
          method: 'POST',
          body: { kind, amount: Number($('#cmAmt').value), reason: $('#cmReason').value }
        });
        closeModal();
        toast('Recorded', 'ok');
        viewCash(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  function openReportModal(title, r) {
    const t = r.totals;
    openModal({
      title,
      subtitle: `Shift #${r.shift.id} \u00b7 ${new Date(r.shift.opened_at).toLocaleString('en-GB')}`,
      wide: true,
      body: `
        <div class="form-grid" style="margin-bottom:12px">
          <div class="field"><label>Orders</label><div class="kv"><span class="v">${t.orders}</span></div></div>
          <div class="field"><label>Gross</label><div class="kv"><span class="v">${cur(t.gross)}</span></div></div>
          <div class="field"><label>Refunds</label><div class="kv"><span class="v">${cur(t.refunds)}</span></div></div>
          <div class="field"><label>Net</label><div class="kv"><span class="v">${cur(t.net)}</span></div></div>
          <div class="field"><label>Tax</label><div class="kv"><span class="v">${cur(t.tax)}</span></div></div>
          <div class="field"><label>Service</label><div class="kv"><span class="v">${cur(t.service)}</span></div></div>
          <div class="field"><label>Average ticket</label><div class="kv"><span class="v">${cur(t.average)}</span></div></div>
          <div class="field"><label>Expected cash</label><div class="kv"><span class="v">${cur(t.expected)}</span></div></div>
        </div>
        <div class="table-wrap"><table class="dt">
          <thead><tr><th>Tender</th><th class="num">Count</th><th class="num">Amount</th></tr></thead>
          <tbody>${t.byMethod.map((m) => `<tr>
            <td style="text-transform:capitalize">${esc(m.method)}</td>
            <td class="num">${m.n}</td><td class="num">${cur(m.amount)}</td></tr>`).join('')}</tbody>
        </table></div>`,
      footer: `<button class="btn btn-ghost" id="rPrint">Print</button>
               <button class="btn btn-primary" data-close>Done</button>`
    });
    $('#rPrint').addEventListener('click', () => window.print());
  }

  /* ------------------------------------------------------------------ */
  /* Attendance                                                          */
  /* ------------------------------------------------------------------ */

  async function viewAttendance(content) {
    const today = await api('/api/clock/today');
    const history = await api('/api/clock/history' + scopeQS());
    const openCount = today.rows.filter((r) => !r.clock_out).length;
    const mins = history.reduce((s, r) => s + (Number(r.minutes) || 0), 0);

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tileHTML({ key: 'x', label: 'Clocked in now', icon: '\u23f1\ufe0f', accent: openCount ? 'ok' : 'info',
          display: String(openCount), hint: 'on the floor', spark: [] })}
        ${tileHTML({ key: 'x', label: 'Shifts today', icon: '\ud83d\udcc5', accent: 'brand',
          display: String(today.rows.length), hint: 'clock records', spark: [] })}
        ${tileHTML({ key: 'x', label: 'Hours logged', icon: '\u231b', accent: 'info',
          display: (mins / 60).toFixed(1), hint: 'all time', spark: [] })}
      </div>

      ${secHead("Today's clock")}
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>Staff</th><th>Role</th><th>In</th><th>Out</th><th class="num">Minutes</th></tr></thead>
        <tbody>${today.rows.map((r) => `<tr>
          <td class="strong">${esc(r.full_name)}</td>
          <td>${esc(r.role)}</td>
          <td class="mono-s">${new Date(r.clock_in).toLocaleTimeString('en-GB')}</td>
          <td class="mono-s">${r.clock_out ? new Date(r.clock_out).toLocaleTimeString('en-GB') : '<span class="pill ok">on shift</span>'}</td>
          <td class="num">${r.minutes == null ? '\u2014' : r.minutes}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">Nobody clocked in today.</td></tr>'}</tbody>
      </table></div>

      ${secHead('History')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Date</th><th>Staff</th><th>In</th><th>Out</th><th class="num">Minutes</th></tr></thead>
        <tbody>${history.map((r) => `<tr>
          <td class="mono-s">${esc(r.biz_date)}</td>
          <td class="strong">${esc(r.full_name)}</td>
          <td class="mono-s">${new Date(r.clock_in).toLocaleTimeString('en-GB')}</td>
          <td class="mono-s">${r.clock_out ? new Date(r.clock_out).toLocaleTimeString('en-GB') : '\u2014'}</td>
          <td class="num">${r.minutes == null ? '\u2014' : r.minutes}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">No records.</td></tr>'}</tbody>
      </table></div></div>
    `;
  }

  /* ------------------------------------------------------------------ */
  /* Reports                                                             */
  /* ------------------------------------------------------------------ */

  async function viewReports(content) {
    const d = await api('/api/insights/reports?days=30' + (scopeQS() ? '&' + scopeQS().slice(1) : ''));
    const totalCat = d.by_category.reduce((s, r) => s + Number(r.amount), 0) || 1;

    content.innerHTML = `
      <div class="live-bar">
        <span class="live-text">Window <strong>${esc(d.from)}</strong> \u2192 <strong>${esc(d.to)}</strong>
          \u00b7 ${d.days} days</span>
        <span class="live-spacer"></span>
        <button class="btn btn-ghost btn-sm" id="repExport">Export CSV</button>
      </div>

      ${secHead('Sales by category')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Category</th><th class="num">Units</th><th class="num">Sales</th><th style="width:34%">Share</th></tr></thead>
        <tbody>${d.by_category.map((r) => `<tr>
          <td class="strong">${esc(r.label)}</td>
          <td class="num">${r.qty}</td>
          <td class="num">${cur(r.amount)}</td>
          <td>${meter((Number(r.amount) / totalCat) * 100, 'ok')}</td>
        </tr>`).join('') || '<tr><td colspan="4" class="tile-hint">No sales in this window.</td></tr>'}</tbody>
      </table></div></div>

      ${secHead('Product margin')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Sales</th>
          <th class="num">Cost</th><th class="num">Margin</th><th class="num">Margin %</th></tr></thead>
        <tbody>${d.by_product.map((r) => `<tr>
          <td class="strong">${esc(r.label)}</td>
          <td class="num">${r.qty}</td>
          <td class="num">${cur(r.amount)}</td>
          <td class="num">${cur(r.cost)}</td>
          <td class="num">${cur(r.margin)}</td>
          <td class="num" style="color:${r.margin_pct >= 50 ? 'var(--ok)' : r.margin_pct >= 25 ? 'var(--warn)' : 'var(--bad)'}">${r.margin_pct}%</td>
        </tr>`).join('') || '<tr><td colspan="6" class="tile-hint">No sales in this window.</td></tr>'}</tbody>
      </table></div></div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div>
          ${secHead('By staff')}
          <div class="table-wrap"><table class="dt">
            <thead><tr><th>Operator</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead>
            <tbody>${d.by_staff.map((r) => `<tr>
              <td class="strong">${esc(r.label)}</td><td class="num">${r.orders}</td>
              <td class="num">${cur(r.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="tile-hint">\u2014</td></tr>'}</tbody>
          </table></div>
        </div>
        <div>
          ${secHead('By order type')}
          <div class="table-wrap"><table class="dt">
            <thead><tr><th>Type</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead>
            <tbody>${d.by_type.map((r) => `<tr>
              <td class="strong" style="text-transform:capitalize">${esc(String(r.label).replace(/_/g, ' '))}</td>
              <td class="num">${r.orders}</td><td class="num">${cur(r.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="tile-hint">\u2014</td></tr>'}</tbody>
          </table></div>
        </div>
      </div>

      ${secHead('Trading by hour')}
      <div class="table-wrap" style="padding:6px 12px 12px">
        ${barChart(d.by_hour.map((h) => ({ label: String(h.hour).padStart(2, '0'), amount: h.amount })),
          'label', 'amount', (v) => cur(v), 24)}
      </div>

      ${d.by_premises.length ? `
        ${secHead('Premises comparison')}
        <div class="table-wrap"><table class="dt">
          <thead><tr><th>Store</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead>
          <tbody>${d.by_premises.map((r) => `<tr>
            <td class="strong">${esc(r.label)} <span class="tile-hint">${esc(r.name)}</span></td>
            <td class="num">${r.orders}</td><td class="num">${cur(r.amount)}</td></tr>`).join('')}</tbody>
        </table></div>` : ''}
    `;

    $('#repExport').addEventListener('click', () => {
      window.location.href = '/api/backoffice/export.csv';
    });
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  async function viewSettings(content) {
    const list = state.premisesList && state.premisesList.length
      ? state.premisesList : await api('/api/manage/premises');
    const target = list.find((p) => p.id === state.menuPremisesId) || list[0];
    if (!target) {
      content.innerHTML = emptyBox('No premises yet', 'Create a premises first.');
      return;
    }
    state.menuPremisesId = target.id;

    const verticals = await api('/api/verticals');
    const p = target;
    const types = String(p.order_types || '').split(',').filter(Boolean);

    content.innerHTML = `
      <div style="display:flex;gap:9px;margin-bottom:14px;align-items:center;flex-wrap:wrap">
        <select class="input" id="setPremises" style="max-width:280px">
          ${list.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.code)} \u2014 ${esc(x.name)}</option>`).join('')}
        </select>
        <span class="tile-hint">Business type drives the catalogue and the tax defaults.</span>
      </div>

      ${secHead('Business profile')}
      <div class="table-wrap" style="padding:16px">
        <div class="form-grid">
          <div class="field"><label>Business type</label>
            <select class="input" id="setVertical">
              ${verticals.map((v) => `<option value="${v.key}" ${v.key === p.business_type ? 'selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('')}
            </select></div>
          <div class="field"><label>Brand</label>
            ${state.user.role === 'admin'
              ? `<select class="input" id="setBrand">${(state.brands || []).map((b) =>
                  `<option value="${b.id}" ${Number(b.id) === Number(p.brand_id) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`
              : `<input class="input" value="${esc(p.brand || '')}" disabled />`}</div>
          <div class="field"><label>Currency code</label>
            <input class="input" id="setCurrency" value="${esc(p.currency || 'USD')}" maxlength="4" /></div>
          <div class="field"><label>Currency symbol</label>
            <input class="input" id="setSymbol" value="${esc(p.currency_symbol || '$')}" maxlength="3" /></div>
          <div class="field"><label>Tax rate %</label>
            <input class="input" id="setTax" type="number" min="0" step="0.5" value="${Number(p.tax_rate) || 0}" /></div>
          <div class="field"><label>Prices include tax?</label>
            <select class="input" id="setIncl">
              <option value="1" ${p.tax_inclusive ? 'selected' : ''}>Yes \u2014 tax is inside the price</option>
              <option value="0" ${!p.tax_inclusive ? 'selected' : ''}>No \u2014 add tax at the till</option>
            </select></div>
          <div class="field"><label>Service charge %</label>
            <input class="input" id="setService" type="number" min="0" step="0.5" value="${Number(p.service_charge_rate) || 0}" /></div>
          <div class="field"><label>Tables on the floor</label>
            <input class="input" id="setTables" type="number" min="0" step="1" value="${Number(p.table_count) || 0}" /></div>
          <div class="field"><label>Loyalty points per unit spent</label>
            <input class="input" id="setLoyalty" type="number" min="0" step="0.5" value="${Number(p.loyalty_rate) || 0}" /></div>
          <div class="field"><label>Receipt footer</label>
            <input class="input" id="setFooter" value="${esc(p.receipt_footer || '')}" placeholder="Thank you \u2014 come again" /></div>
          <div class="field"><label>VAT / Tax number (prints TAX INVOICE)</label>
            <input class="input" id="setTaxNo" maxlength="40" value="${esc(p.tax_number || '')}" placeholder="e.g. 10012345" /></div>
        </div>

        <div style="margin-top:14px">
          <label style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--text-faint)">Order types offered</label>
          <div class="chip-row" id="typeChips" style="margin-top:8px">
            ${['dine_in', 'takeaway', 'delivery', 'retail', 'walk_in', 'appointment', 'forecourt', 'drop_off', 'collection']
              .map((k) => `<button class="chip ${types.includes(k) ? 'active' : ''}" data-type="${k}">
                ${esc(k.replace(/_/g, ' '))}</button>`).join('')}
          </div>
        </div>

        <div style="margin-top:16px;display:flex;gap:9px">
          <button class="btn btn-primary" id="setSave">Save settings</button>
        </div>
      </div>
    `;

    $('#setPremises').addEventListener('change', (e) => {
      state.menuPremisesId = Number(e.target.value);
      viewSettings(content);
    });

    $$('#typeChips .chip').forEach((b) => b.addEventListener('click', () => {
      b.classList.toggle('active');
    }));

    $('#setSave').addEventListener('click', async () => {
      const orderTypes = $$('#typeChips .chip.active').map((b) => b.dataset.type);
      try {
        await api('/api/manage/premises/' + p.id, {
          method: 'PATCH',
          body: {
            business_type: $('#setVertical').value,
            brand_id: $('#setBrand') ? Number($('#setBrand').value) : undefined,
            currency: $('#setCurrency').value,
            currency_symbol: $('#setSymbol').value,
            tax_rate: Number($('#setTax').value),
            tax_inclusive: $('#setIncl').value === '1',
            service_charge_rate: Number($('#setService').value),
            table_count: Number($('#setTables').value),
            loyalty_rate: Number($('#setLoyalty').value),
            receipt_footer: $('#setFooter').value,
            tax_number: $('#setTaxNo').value,
            order_types: orderTypes
          }
        });
        toast('Settings saved', 'ok');
        state.premisesList = await api('/api/manage/premises');
        viewSettings(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Integrations                                                        */
  /* ------------------------------------------------------------------ */

  async function viewIntegrations(content) {
    if (state.user.role !== 'admin') {
      content.innerHTML = emptyBox('Administrators only',
        'API keys and webhooks are group-level settings.');
      return;
    }
    const [keys, hooks] = await Promise.all([
      api('/api/admin/api-keys'), api('/api/admin/webhooks')
    ]);

    content.innerHTML = `
      ${secHead('API keys')}
      <div style="display:flex;gap:9px;margin-bottom:12px">
        <button class="btn btn-primary btn-sm" id="keyNew">Create key</button>
        <span class="tile-hint">Read-only access to /api/v1/sales and /api/v1/stock via the X-API-Key header.</span>
      </div>
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>Label</th><th>Prefix</th><th>Scope</th><th>Created</th><th>Last used</th><th></th></tr></thead>
        <tbody>${keys.map((k) => `<tr>
          <td class="strong">${esc(k.label)}</td>
          <td class="mono-s">${esc(k.prefix)}\u2026</td>
          <td>${k.premises_id ? 'premises #' + k.premises_id : 'whole group'}</td>
          <td class="mono-s">${new Date(k.created_at).toLocaleDateString('en-GB')}</td>
          <td class="mono-s">${k.last_used ? new Date(k.last_used).toLocaleString('en-GB') : 'never'}</td>
          <td><button class="btn btn-ghost btn-sm" data-delkey="${k.id}">Revoke</button></td>
        </tr>`).join('') || '<tr><td colspan="6" class="tile-hint">No keys yet.</td></tr>'}</tbody>
      </table></div>

      ${secHead('Webhooks')}
      <div style="display:flex;gap:9px;margin-bottom:12px">
        <button class="btn btn-primary btn-sm" id="hookNew">Add webhook</button>
        <span class="tile-hint">POSTed on every sale and refund, signed with HMAC-SHA256.</span>
      </div>
      <div class="table-wrap"><table class="dt">
        <thead><tr><th>URL</th><th>Events</th><th>Scope</th><th>Signed</th><th></th></tr></thead>
        <tbody>${hooks.map((h) => `<tr>
          <td class="mono-s" style="max-width:320px;overflow:hidden;text-overflow:ellipsis">${esc(h.url)}</td>
          <td>${esc(h.events)}</td>
          <td>${h.premises_id ? 'premises #' + h.premises_id : 'whole group'}</td>
          <td>${h.secret ? '<span class="pill ok">yes</span>' : '<span class="pill">no</span>'}</td>
          <td><button class="btn btn-ghost btn-sm" data-delhook="${h.id}">Remove</button></td>
        </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">No webhooks yet.</td></tr>'}</tbody>
      </table></div>
    `;

    $('#keyNew').addEventListener('click', async () => {
      const label = prompt('Label for this key (e.g. "Accounting export")');
      if (!label) return;
      try {
        const r = await api('/api/admin/api-keys', { method: 'POST', body: { label } });
        openModal({
          title: 'API key created',
          subtitle: 'Copy it now \u2014 it is never shown again',
          body: `<div class="field"><label>Key</label>
            <input class="input mono" readonly value="${esc(r.key)}" /></div>
            <div class="tile-hint" style="margin-top:8px">Send it as the <code>X-API-Key</code> header.</div>`,
          footer: `<button class="btn btn-primary" data-close>Done</button>`
        });
        viewIntegrations(content);
      } catch (e) { toast(e.message, 'bad'); }
    });

    $('#hookNew').addEventListener('click', async () => {
      const url = prompt('Webhook URL (https://\u2026)');
      if (!url) return;
      try {
        await api('/api/admin/webhooks', { method: 'POST', body: { url, events: ['sale', 'refund'] } });
        toast('Webhook added', 'ok');
        viewIntegrations(content);
      } catch (e) { toast(e.message, 'bad'); }
    });

    $$('[data-delkey]', content).forEach((b) => b.addEventListener('click', async () => {
      await api('/api/admin/api-keys/' + b.dataset.delkey, { method: 'DELETE' });
      viewIntegrations(content);
    }));
    $$('[data-delhook]', content).forEach((b) => b.addEventListener('click', async () => {
      await api('/api/admin/webhooks/' + b.dataset.delhook, { method: 'DELETE' });
      viewIntegrations(content);
    }));
  }

  /* ------------------------------------------------------------------ */
  /* Till: order context                                                 */
  /* ------------------------------------------------------------------ */

  const _enterTill = enterTill;
  enterTill = async function () {
    await _enterTill();
    mountTillExtras();
  };

  function mountTillExtras() {
    const pane = $('.cart-pane');
    if (!pane || $('#orderCtx')) { syncCartExtras(); return; }

    const p = state.premises || {};
    const types = String(p.order_types || 'takeaway').split(',').filter(Boolean);
    state.v3 = state.v3 || {};
    state.v3.orderType = types[0] || 'takeaway';
    state.v3.table = '';
    state.v3.customer = null;
    state.v3.redeemPoints = 0;
    state.v3.promo = null;

    const ctx = document.createElement('div');
    ctx.id = 'orderCtx';
    ctx.innerHTML = `
      <div class="chip-row" id="typeChipsTill" style="margin-bottom:9px">
        ${types.map((t) => `<button class="chip ${t === state.v3.orderType ? 'active' : ''}" data-ot="${t}">
          ${esc(t.replace(/_/g, ' '))}</button>`).join('')}
      </div>
      <div class="order-ctx">
        <div class="field" id="tableField" style="display:${types.includes('dine_in') ? 'block' : 'none'}">
          <label>Table</label>
          <input class="input" id="tableInput" placeholder="e.g. 7" maxlength="12" />
        </div>
        <div class="field">
          <label>Customer</label>
          <button class="btn btn-ghost btn-sm" id="custBtn" style="width:100%">Attach customer</button>
        </div>
      </div>
      <div id="custSlot"></div>
      <div class="discount-row" style="margin-bottom:9px">
        <input class="input" id="promoInput" placeholder="Promo code" />
        <button class="btn btn-ghost btn-sm" id="promoApply">Apply</button>
      </div>
      <div id="promoSlot"></div>
    `;
    pane.insertBefore(ctx, $('.cart-head').nextSibling);

    $$('#typeChipsTill .chip').forEach((b) => b.addEventListener('click', () => {
      state.v3.orderType = b.dataset.ot;
      $$('#typeChipsTill .chip').forEach((x) => x.classList.toggle('active', x === b));
      const tf = $('#tableField');
      if (tf) tf.style.display = state.v3.orderType === 'dine_in' ? 'block' : 'none';
      syncCartExtras();
    }));

    $('#tableInput').addEventListener('input', (e) => { state.v3.table = e.target.value; });

    $('#custBtn').addEventListener('click', openTillCustomer);

    $('#promoApply').addEventListener('click', async () => {
      const code = $('#promoInput').value.trim();
      if (!code) return;
      const t = cartTotals();
      try {
        const r = await api('/api/promotions/validate', {
          method: 'POST', body: { code, subtotal: t.subtotal }
        });
        state.v3.promo = { code: r.promotion.code, discount: r.discount, label: r.promotion.label };
        toast(`${r.promotion.code} applied \u00b7 \u2212${cur(r.discount)}`, 'ok');
        syncCartExtras();
      } catch (e) { toast(e.message, 'bad', 4200); }
    });

    // Extra summary rows under the cart total.
    const foot = $('.cart-foot');
    if (foot && !$('#sumService')) {
      const anchor = $('.sum-row.total');
      const rows = document.createElement('div');
      rows.id = 'v3Sums';
      rows.innerHTML = `
        <div class="sum-row" id="sumServiceRow"><span>Service charge</span><span class="mono" id="sumService">0.00</span></div>
        <div class="sum-row" id="sumTaxRow"><span id="sumTaxLabel">Tax</span><span class="mono" id="sumTax">0.00</span></div>
        <div class="sum-row" id="sumPromoRow" style="color:var(--ok)"><span>Promo</span><span class="mono" id="sumPromo">0.00</span></div>`;
      foot.insertBefore(rows, anchor);
    }

    syncCartExtras();
  }

  function openTillCustomer() {
    openModal({
      title: 'Attach customer',
      subtitle: 'Search by phone, or create a new one',
      body: `
        <div class="field"><label>Phone number</label>
          <div style="display:flex;gap:8px">
            <input class="input" id="tcPhone" placeholder="0772 000 111" />
            <button class="btn btn-ghost" id="tcFind">Find</button>
          </div></div>
        <div id="tcResult" style="margin-top:12px"></div>
        ${secHead('or create')}
        <div class="form-grid">
          <div class="field"><label>Name</label><input class="input" id="tcName" /></div>
          <div class="field"><label>Phone</label><input class="input" id="tcNewPhone" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="tcCreate">Create &amp; attach</button>`
    });

    const attach = (c) => {
      state.v3.customer = c;
      if (window.TILOffline) window.TILOffline.rememberCustomer(c);
      closeModal();
      toast(`${c.name} attached \u00b7 ${c.points} pts \u00b7 ${Number(c.balance || 0) >= 0 ? 'credit ' : 'owes '}${cur(Math.abs(Number(c.balance || 0)))}`, 'ok');
      syncCartExtras();
    };
    const showFound = (c, cachedOffline) => {
      const bal = Number(c.balance || 0);
      $('#tcResult').innerHTML = `
        <div class="cust-pill">
          <span class="cp-name">${esc(c.name)}</span>
          <span class="cp-pts">${c.points} pts \u00b7 ${bal >= 0 ? 'credit ' + cur(bal) : 'owes ' + cur(-bal)}</span>
          <button class="btn btn-primary btn-sm" id="tcAttach">Attach</button>
        </div>${cachedOffline ? '<div class="tile-hint" style="margin-top:6px">Cached customer — balances sync after reconnect.</div>' : ''}`;
      $('#tcAttach').addEventListener('click', () => attach(c));
    };

    $('#tcFind').addEventListener('click', async () => {
      const phone = $('#tcPhone').value.trim();
      if (!phone) return;
      try {
        const c = await api('/api/customers/lookup?phone=' + encodeURIComponent(phone));
        if (!c) {
          $('#tcResult').innerHTML = '<div class="tile-hint">No customer with that number.</div>';
          $('#tcNewPhone').value = phone;
          return;
        }
        if (window.TILOffline) window.TILOffline.rememberCustomer(c);
        showFound(c, false);
      } catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
          const c = window.TILOffline.findCustomerByPhone(phone, state.premises && state.premises.id);
          if (c) return showFound(c, true);
          $('#tcResult').innerHTML = '<div class="tile-hint">Offline — no cached customer with that number. Connect once to look them up.</div>';
          return;
        }
        toast(e.message, 'bad');
      }
    });

    $('#tcCreate').addEventListener('click', async () => {
      if (window.TILOffline && window.TILOffline.isOffline()) {
        return toast('Creating a new customer needs a connection. Cached customers can still be attached offline.', 'warn', 4500);
      }
      try {
        const r = await api('/api/customers', {
          method: 'POST',
          body: { name: $('#tcName').value, phone: $('#tcNewPhone').value }
        });
        attach(r.customer);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  /* --------------------------- totals --------------------------------- */

  const _cartTotals = cartTotals;
  cartTotals = function () {
    const base = _cartTotals();
    const p = state.premises || {};
    const v = state.v3 || {};
    const scRate = Number(p.service_charge_rate) || 0;
    const taxRate = Number(p.tax_rate) || 0;
    const incl = !!p.tax_inclusive;

    let discount = base.discount;
    if (v.promo) discount = Math.min(base.subtotal, r2(discount + v.promo.discount));

    const net = Math.max(0, r2(base.subtotal - discount));
    const service = r2(net * scRate / 100);
    const taxable = r2(net + service);
    const tax = incl
      ? (taxRate ? r2(taxable * taxRate / (100 + taxRate)) : 0)
      : r2(taxable * taxRate / 100);
    let total = incl ? taxable : r2(taxable + tax);

    /* v8 loyalty redemption: 100 points = 1.00 off the sale. */
    let loyaltyRedeem = 0;
    if (v.customer && Number(v.redeemPoints) > 0) {
      const want = Math.max(0, Math.floor(Number(v.redeemPoints) || 0));
      loyaltyRedeem = Math.min(want, Number(v.customer.points) || 0, Math.floor(total * 100));
      if (loyaltyRedeem > 0) total = r2(total - loyaltyRedeem / 100);
    }

    return {
      subtotal: base.subtotal, discount, service, tax, total,
      taxInclusive: incl, taxRate, loyaltyRedeem
    };
  };

  const _renderCart = renderCart;
  renderCart = function () {
    _renderCart();
    syncCartExtras();
  };

  function syncCartExtras() {
    const t = cartTotals();
    const v = state.v3 || {};
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    set('sumService', cur(t.service));
    set('sumTax', cur(t.tax));
    const taxLabel = document.getElementById('sumTaxLabel');
    if (taxLabel) taxLabel.textContent = t.taxInclusive ? 'Tax (incl.)' : 'Tax';

    const promoRow = document.getElementById('sumPromoRow');
    if (promoRow) promoRow.style.display = v.promo ? 'flex' : 'none';
    if (v.promo) set('sumPromo', '\u2212' + cur(v.promo.discount));

    const slot = document.getElementById('custSlot');
    if (slot) {
      const bal = Number((v.customer || {}).balance || 0);
      slot.innerHTML = v.customer ? `
        <div class="cust-pill">
          <span class="cp-name">${esc(v.customer.name)}</span>
          <span class="cp-pts">${v.customer.points} pts \u00b7 ${bal >= 0 ? 'credit ' + cur(bal) : 'owes ' + cur(-bal)}</span>
          <button id="custClear" title="Remove">\u00d7</button>
        </div>
        <div class="v8-redeem-row">
          <label>Redeem points (max ${v.customer.points})</label>
          <input class="input" id="custRedeem" type="number" min="0" max="${v.customer.points}" step="1" value="${Number(v.redeemPoints) || 0}" />
          <span class="v8-redeem-val" id="custRedeemVal">${t.loyaltyRedeem > 0 ? `\u2212${cur(t.loyaltyRedeem / 100)}` : ''}</span>
        </div>` : '';
      const cb = document.getElementById('custClear');
      if (cb) cb.addEventListener('click', () => { state.v3.customer = null; state.v3.redeemPoints = 0; syncCartExtras(); });
      const ri = document.getElementById('custRedeem');
      if (ri) ri.addEventListener('input', () => {
        v.redeemPoints = Math.max(0, Math.floor(Number(ri.value) || 0));
        const tt = cartTotals();
        const st = document.getElementById('sumTotal'); if (st) st.textContent = cur(tt.total);
        const rv = document.getElementById('custRedeemVal');
        if (rv) rv.textContent = tt.loyaltyRedeem > 0 ? '\u2212' + cur(tt.loyaltyRedeem / 100) : '';
      });
    }

    const pslot = document.getElementById('promoSlot');
    if (pslot) {
      pslot.innerHTML = v.promo ? `
        <div class="cust-pill" style="background:var(--ok-soft)">
          <span class="cp-name">${esc(v.promo.code)}</span>
          <span class="cp-pts">\u2212${cur(v.promo.discount)}</span>
          <button id="promoClear" title="Remove">\u00d7</button>
        </div>` : '';
      const pb = document.getElementById('promoClear');
      if (pb) pb.addEventListener('click', () => {
        state.v3.promo = null;
        const pi = document.getElementById('promoInput');
        if (pi) pi.value = '';
        syncCartExtras();
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Till: payment with split tenders                                    */
  /* ------------------------------------------------------------------ */

  openPaymentModal = function () {
    if (!state.cart.size) return;
    if (!state.shift) { openShiftModal(); return; }

    const t = cartTotals();
    state.v3 = state.v3 || {};
    state.v3.payments = [{ method: 'cash', amount: r2(t.total) }];

    openModal({
      title: 'Take payment',
      subtitle: `${state.cart.size} line(s) \u00b7 ${state.user.full_name}`,
      wide: true,
      body: `
        <div class="pay-total">
          <div class="pt-label">Amount due</div>
          <div class="pt-value">${cur(t.total)}</div>
          ${t.service > 0 || t.tax > 0 ? `<div class="tile-hint" style="margin-top:4px">
            ${t.service > 0 ? `service ${cur(t.service)}` : ''}
            ${t.service > 0 && t.tax > 0 ? ' \u00b7 ' : ''}
            ${t.tax > 0 ? `${t.taxInclusive ? 'tax incl.' : 'tax'} ${cur(t.tax)}` : ''}
          </div>` : ''}
        </div>

        <div class="sec-head" style="margin-top:4px"><h3>Tenders</h3><div class="sh-line"></div></div>
        <div id="splitRows"></div>
        <div style="display:flex;gap:8px;margin-top:6px">
          <button class="btn btn-ghost btn-sm" id="addTender">+ Split payment</button>
          <button class="btn btn-ghost btn-sm" id="fillRest">Fill remaining</button>
        </div>
        <div class="split-total" id="splitTotal">
          <span>Tendered</span><span class="st-amt" id="tenderedAmt">0.00</span>
        </div>
        <div class="change-box" style="margin-top:10px">
          <span class="cb-label">Change due</span>
          <span class="cb-value" id="changeValue">$0.00</span>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="confirmPay">Complete sale</button>`
    });

    state.fx = state.fx || {};
    api('/api/fx').then((r) => { state.fx = r.rates || {}; renderSplitRows(cartTotals()); }).catch(() => {});
    renderSplitRows(t);
    $('#addTender').addEventListener('click', () => {
      state.v3.payments.push({ method: 'card', amount: 0 });
      renderSplitRows(cartTotals());
    });
    $('#fillRest').addEventListener('click', () => {
      const tt = cartTotals();
      const lastP = state.v3.payments[state.v3.payments.length - 1] || {};
      const paid = state.v3.payments.slice(0, -1).reduce((s, p) => s + toUsd(p), 0);
      const rest = r2(tt.total - paid);
      if (rest > 0) {
        if (!state.v3.payments.length) state.v3.payments.push({ method: 'cash', amount: 0 });
        const rr = (lastP.currency && lastP.currency !== 'USD') ? (((state.fx || {})[lastP.currency] || {}).rate || 1) : 1;
        state.v3.payments[state.v3.payments.length - 1].amount = r2(rest * rr);
        renderSplitRows(tt);
      }
    });
    $('#confirmPay').addEventListener('click', completeSaleV3);
  };

  const toUsd = (p) => {
    const c = p.currency || 'USD';
    if (c === 'USD') return Number(p.amount) || 0;
    const r = ((state.fx || {})[c] || {}).rate;
    return r ? (Number(p.amount) || 0) / r : 0;
  };
  async function setRate() {
    const c = (window.prompt('Currency to set (ZIG or ZAR)') || '').toUpperCase();
    if (!['ZIG', 'ZAR'].includes(c)) return;
    const rate = Number(window.prompt('Today\'s rate: how many ' + c + ' per 1 USD?'));
    if (!(rate > 0)) return;
    const pin = state.user.role === 'operator' ? window.prompt('Manager PIN to approve') : '';
    try {
      await api('/api/fx', { method: 'POST', body: { currency: c, rate, manager_pin: pin } });
      const r = await api('/api/fx'); state.fx = r.rates; renderSplitRows(cartTotals());
      toast('Rate saved: 1 USD = ' + rate + ' ' + c, 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  }

  function renderSplitRows(t) {
    const wrap = $('#splitRows');
    if (!wrap) return;
    const fxs = Object.entries(state.fx || {}).map(([c, v]) => `${c} ${v.rate}`).join(' \u00b7 ') || 'no rates set';
    const fxLine = `<div style="font-size:12px;color:var(--text-dim);margin-bottom:6px">1 USD = ${fxs} <button class="btn btn-ghost btn-sm" id="setFx" style="margin-left:6px">Set rates</button></div>`;
    wrap.innerHTML = fxLine + state.v3.payments.map((p, i) => `
      <div class="split-row">
        <select data-pm="${i}">
          ${['cash', 'card', 'innbucks', 'ecocash', 'onemoney', 'mobile', 'voucher', 'transfer', 'account', 'credit'].map((m) =>
            `<option value="${m}" ${p.method === m ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
        <select data-pc="${i}" style="max-width:78px">
          ${['USD'].concat(Object.keys(state.fx || {})).map((c) =>
            `<option value="${c}" ${(p.currency || 'USD') === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
        <input data-pa="${i}" type="number" min="0" step="0.01" value="${(Number(p.amount) || 0).toFixed(2)}" />
        <input data-pr="${i}" placeholder="ref" value="${esc(p.reference || '')}" />
        <button class="rm" data-pd="${i}" title="Remove">\u00d7</button>
      </div>`).join('');

    const sf = $('#setFx'); if (sf) sf.addEventListener('click', setRate);
    $$('[data-pc]', wrap).forEach((el) => el.addEventListener('change', () => {
      const pp = state.v3.payments[Number(el.dataset.pc)];
      const usd = toUsd(pp);
      pp.currency = el.value;
      const r = el.value === 'USD' ? 1 : (((state.fx || {})[el.value] || {}).rate || 1);
      pp.amount = Math.round(usd * r * 100) / 100;
      renderSplitRows(cartTotals());
    }));
    $$('[data-pm]', wrap).forEach((el) => el.addEventListener('change', () => {
      state.v3.payments[Number(el.dataset.pm)].method = el.value;
      updateSplitTotals(t);
    }));
    $$('[data-pa]', wrap).forEach((el) => el.addEventListener('input', () => {
      state.v3.payments[Number(el.dataset.pa)].amount = Number(el.value) || 0;
      updateSplitTotals(t);
    }));
    $$('[data-pr]', wrap).forEach((el) => el.addEventListener('input', () => {
      state.v3.payments[Number(el.dataset.pr)].reference = el.value;
    }));
    $$('[data-pd]', wrap).forEach((el) => el.addEventListener('click', () => {
      if (state.v3.payments.length === 1) return toast('At least one tender is required', 'warn');
      state.v3.payments.splice(Number(el.dataset.pd), 1);
      renderSplitRows(cartTotals());
    }));

    updateSplitTotals(t);
  }

  function updateSplitTotals(t) {
    const paid = r2(state.v3.payments.reduce((s, p) => s + toUsd(p), 0));
    const cash = r2(state.v3.payments.filter((p) => p.method === 'cash')
      .reduce((s, p) => s + toUsd(p), 0));
    const change = r2(Math.max(0, paid - t.total));
    const box = $('#splitTotal');
    const amt = $('#tenderedAmt');
    if (amt) amt.textContent = cur(paid);
    if (box) {
      box.classList.toggle('short', paid + 0.005 < t.total);
      box.classList.toggle('done', paid + 0.005 >= t.total);
    }
    const cv = $('#changeValue');
    if (cv) cv.textContent = cur(change);
    const btn = $('#confirmPay');
    if (btn) {
      const short = paid + 0.005 < t.total;
      const tooMuchChange = change > cash + 0.005;
      btn.disabled = short || tooMuchChange;
      btn.textContent = short ? `Short ${cur(r2(t.total - paid))}`
        : tooMuchChange ? 'Change exceeds cash' : 'Complete sale';
    }
  }

  async function completeSaleV3() {
    const t = cartTotals();
    const items = Array.from(state.cart.values()).map((l) => ({ id: l.item.id, qty: l.qty }));
    const v = state.v3 || {};

    const payload = {
      items,
      discount: t.discount - (v.promo ? v.promo.discount : 0),
      order_type: v.orderType || 'takeaway',
      table_no: v.table || null,
      customer_id: v.customer ? v.customer.id : null,
      loyalty_redeem: t.loyaltyRedeem || 0,
      promo_code: v.promo ? v.promo.code : null,
      payments: state.v3.payments.map((p) => ({
        method: p.method, amount: Number(p.amount) || 0, currency: p.currency || 'USD', reference: p.reference || null
      })),
      // Idempotency key: replaying this sale (retry, timeout, offline sync) never double-books it.
      client_id: window.TILOffline ? window.TILOffline.newId() : undefined
    };
    if (payload.discount < 0) payload.discount = 0;

    const btn = $('#confirmPay');
    btn.disabled = true;
    btn.textContent = 'Processing\u2026';
    const resetAfterSale = () => {
      state.cart.clear();
      state.discount = 0;
      state.v3.customer = null;
      state.v3.redeemPoints = 0;
      state.v3.promo = null;
      state.v3.table = '';
      const di = $('#discountInput'); if (di) di.value = '';
      const pi = $('#promoInput'); if (pi) pi.value = '';
      const ti = $('#tableInput'); if (ti) ti.value = '';
      renderMenu();
      renderCart();
    };
    try {
      let res;
      try {
        res = await api('/api/checkout', { method: 'POST', body: payload });
      } catch (pe) {
        if (!(pe.data && pe.data.needs_pin)) throw pe;
        const pin = window.prompt(pe.message + '\n\nManager enter your PIN:');
        if (!pin) throw new Error('Discount not approved');
        payload.manager_pin = pin;
        res = await api('/api/checkout', { method: 'POST', body: payload });
      }
      resetAfterSale();
      showReceiptV3(res);
    } catch (e) {
      // No connection: keep trading. The sale is queued on this device and synced later.
      if (window.TILOffline && payload.client_id && window.TILOffline.isNetworkError(e)) {
        try {
          const cust = v.customer || null;
          const acctPaid = payload.payments.filter((p) => p.method === 'account').reduce((a, p) => a + (Number(p.amount) || 0), 0);
          const creditPaid = payload.payments.filter((p) => p.method === 'credit').reduce((a, p) => a + (Number(p.amount) || 0), 0);
          const earned = cust ? Math.floor(t.total * (Number((state.premises || {}).loyalty_rate) || 0)) : 0;
          const redeemed = t.loyaltyRedeem || 0;
          const snap = {
            totals: { ...t, tip: 0 },
            method: payload.payments.length > 1 ? 'split' : (payload.payments[0] ? payload.payments[0].method : 'cash'),
            total: t.total,
            items: Array.from(state.cart.values()).map((l) => ({
              name: l.item.name, qty: l.qty, unit_price: l.item.price, line_total: r2(l.item.price * l.qty)
            })),
            customer: cust,
            loyaltyEarned: earned,
            loyaltyRedeemed: redeemed,
            accountPoints: cust ? Math.max(0, Number(cust.points || 0) - redeemed + earned) : null,
            accountBalance: cust ? r2(Number(cust.balance || 0) - acctPaid - creditPaid) : null
          };
          if (cust && window.TILOffline) {
            window.TILOffline.rememberCustomer({
              ...cust, points: snap.accountPoints, balance: snap.accountBalance
            });
          }
          const local = await window.TILOffline.queueSale(payload, snap);
          resetAfterSale();
          toast('No connection - sale saved on this till and will sync automatically', 'warn', 5000);
          showReceiptV3(local);
          return;
        } catch (qe) {
          toast('Offline and could not save the sale: ' + qe.message, 'bad', 6000);
        }
      }
      toast(e.message, 'bad', 4600);
      btn.disabled = false;
      btn.textContent = 'Complete sale';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Receipt                                                             */
  /* ------------------------------------------------------------------ */

  function showReceiptV3(res) {
    const o = res.order;
    const change = res.change_due != null ? res.change_due : (o.change_due || 0);
    const invoiceUrl = res.invoice_url || (o.invoice_token ? `/invoice/${o.invoice_token}` : null);
    const absolute = invoiceUrl ? location.origin + invoiceUrl : null;
    const digitalUrl = res.receipt_url || (o.invoice_token ? `/r/${o.invoice_token}` : null);
    const digitalAbsolute = digitalUrl ? location.origin + digitalUrl : null;
    const acc = res.account || null;
    const p = state.premises || {};

    const body = `
      ${window.TIL_BRAND ? window.TIL_BRAND.banner(p.brand_theme) : ''}
      <div class="receipt-success">
        <div class="rs-check">\u2713</div>
        <div class="rs-title">Sale complete</div>
        <div class="rs-ref">${esc(o.ref)}</div>
        ${change > 0
          ? `<div class="rs-change">${cur(change)}</div><div style="font-size:12px;color:var(--text-faint)">change due</div>`
          : `<div style="margin-top:18px" class="pill info">${esc(o.payment_method)} \u00b7 ${cur(o.total)}</div>`}
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:14px">
        <span class="pill">${esc(String(o.order_type).replace(/_/g, ' '))}</span>
        ${o.table_no ? `<span class="pill">Table ${esc(o.table_no)}</span>` : ''}
        ${o.promo_code ? `<span class="pill ok">${esc(o.promo_code)}</span>` : ''}
        ${res.offline ? '<span class="pill warn">Pending sync \u00b7 saved on this till</span>' : ''}
        ${res.loyalty && res.loyalty.earned ? `<span class="pill warn">+${res.loyalty.earned} pts</span>` : ''}
        ${res.loyalty && res.loyalty.redeemed ? `<span class="pill ok">\u2212${res.loyalty.redeemed} pts</span>` : ''}
      </div>
      ${acc ? `<div class="v8-receipt-account">
        <div><span>Points balance</span><b>${acc.points} pts</b></div>
        <div><span>${Number(acc.balance) >= 0 ? 'Store credit' : 'Account owed'}</span><b>${cur(Math.abs(Number(acc.balance || 0)))}</b></div>
      </div>` : ''}
      ${res.offline ? `<div class="tile-hint" style="margin-top:12px">This receipt is stored on this device. The server receipt number, QR code and digital share link become available after sync.</div>` : ''}

      <div style="margin-top:18px;border-top:1px dashed var(--line);padding-top:14px">
        ${res.items.map((i) => `
          <div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0">
            <span>${i.qty} \u00d7 ${esc(i.name)}</span>
            <span class="mono">${cur(i.line_total)}</span>
          </div>`).join('')}
        ${o.discount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0;color:var(--ok)">
          <span>Discount</span><span class="mono">\u2212${cur(o.discount)}</span></div>` : ''}
        ${o.service_charge > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0">
          <span>Service charge</span><span class="mono">${cur(o.service_charge)}</span></div>` : ''}
        ${o.delivery_fee > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0">
          <span>Delivery</span><span class="mono">${cur(o.delivery_fee)}</span></div>` : ''}
        ${Number(o.tip || 0) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0">
          <span>Tip</span><span class="mono">${cur(o.tip)}</span></div>` : ''}
        ${o.tax_amount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0;color:var(--text-faint)">
          <span>${p.tax_inclusive ? 'Tax included' : 'Tax'} (${Number(p.tax_rate) || 0}%)</span>
          <span class="mono">${cur(o.tax_amount)}</span></div>` : ''}
        <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;padding:10px 0 0;border-top:1px solid var(--line);margin-top:8px">
          <span>Total</span><span class="mono" style="color:var(--accent-soft)">${cur(o.total)}</span>
        </div>
        ${res.payments && res.payments.length > 1 ? `
          <div style="margin-top:10px">
            ${res.payments.map((pm) => `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-faint)">
              <span style="text-transform:capitalize">${esc(pm.method)}${pm.reference ? ' \u00b7 ' + esc(pm.reference) : ''}</span>
              <span class="mono">${cur(pm.amount)}</span></div>`).join('')}
          </div>` : ''}
      </div>

      ${digitalAbsolute ? `
        <div class="v8-receipt-share" id="receiptShareBox">
          <div class="v8-share-qr" id="receiptQr"><span class="tile-hint">Loading QR\u2026</span></div>
          <div class="v8-share-side">
            <div class="v8-share-title">Digital receipt</div>
            <div class="v8-share-url mono">${esc(digitalAbsolute)}</div>
            <div class="v8-share-btns">
              <button class="btn btn-ghost btn-sm" id="shareWa">WhatsApp</button>
              <button class="btn btn-ghost btn-sm" id="shareSms">SMS</button>
              <button class="btn btn-ghost btn-sm" id="shareCopy">Copy link</button>
              <a class="btn btn-ghost btn-sm" id="shareOpen" href="${esc(digitalUrl)}" target="_blank" rel="noopener">Open</a>
            </div>
          </div>
        </div>` : ''}
      ${absolute ? `
        <div class="field" style="margin-top:18px">
          <label>Printer link</label>
          <input class="input mono" id="invLink" readonly value="${esc(absolute)}" style="font-size:11.5px" />
        </div>
        <label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:13px">
          <input type="checkbox" id="autoPrintChk" ${window.TILPrint && window.TILPrint.isAuto() ? 'checked' : ''} />
          Auto-print receipt after every sale (this till)</label>` : ''}`;

    openModal({
      title: 'Receipt',
      subtitle: new Date(o.created_at).toLocaleString('en-GB'),
      body,
      footer: absolute
        ? `<button class="btn btn-ghost" id="copyInv">Copy link</button>
           <button class="btn btn-ghost" id="printInv">Print</button>
          <button class="btn btn-ghost" id="a4Inv">A4 invoice</button>
           <button class="btn btn-primary" data-close>New sale</button>`
        : `<button class="btn btn-primary" data-close>New sale</button>`
    });

    if (digitalAbsolute) {
      let sharePayload = null;
      const loadShare = async () => {
        if (sharePayload) return sharePayload;
        if (!o.id) return null;
        try { sharePayload = await api(`/api/orders/${o.id}/receipt`); } catch (e) { sharePayload = null; }
        return sharePayload;
      };
      const logShare = async (channel) => {
        if (!o.id) {
          if (window.TILOffline) {
            await window.TILOffline.queueReceiptShare({ order_client_id: o.client_id, channel });
            toast('Receipt share queued — will send when online', 'warn', 3200);
          }
          return null;
        }
        try { return await api(`/api/orders/${o.id}/receipt/share`, { method: 'POST', body: { channel, client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined } }); }
        catch (e) {
          if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
            await window.TILOffline.queueReceiptShare({ order_id: o.id, channel });
            toast('Receipt share queued — will send when online', 'warn', 3200);
          }
          return null;
        }
      };
      loadShare().then((pl) => {
        const qrHost = $('#receiptQr');
        if (qrHost && pl && pl.qr_svg) qrHost.innerHTML = pl.qr_svg;
        else if (qrHost) qrHost.innerHTML = '<span class="tile-hint">QR unavailable</span>';
      });
      const waBtn = $('#shareWa');
      if (waBtn) waBtn.addEventListener('click', async () => {
        const pl = (await logShare('whatsapp')) || (await loadShare());
        const url = (pl && pl.whatsapp_url) || ('https://wa.me/?text=' + encodeURIComponent(digitalAbsolute));
        window.open(url, '_blank', 'noopener');
        toast('Receipt ready to share on WhatsApp', 'ok');
      });
      const smsBtn = $('#shareSms');
      if (smsBtn) smsBtn.addEventListener('click', async () => {
        const pl = (await logShare('sms')) || (await loadShare());
        const url = (pl && pl.sms_url) || ('sms:?body=' + encodeURIComponent(digitalAbsolute));
        window.location.href = url;
        toast('Opening SMS with receipt link', 'ok');
      });
      const copyBtn = $('#shareCopy');
      if (copyBtn) copyBtn.addEventListener('click', async () => {
        const pl = (await logShare('copy')) || (await loadShare());
        const url = (pl && pl.share_url) || digitalAbsolute;
        try { await navigator.clipboard.writeText(url); toast('Digital receipt link copied', 'ok'); }
        catch (e) { toast('Copy failed \u2014 select the link', 'warn'); }
      });
    }

    if (absolute) {
      $('#copyInv').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(absolute);
          toast('Link copied', 'ok');
        } catch (e) { toast('Copy failed \u2014 select the field', 'warn'); }
      });
      $('#printInv').addEventListener('click', () => window.TILPrint.print(invoiceUrl));
      const a4b = $('#a4Inv'); if (a4b) a4b.addEventListener('click', () => window.open(invoiceUrl + '?format=a4', '_blank', 'noopener'));
      $('#autoPrintChk').addEventListener('change', (e) => { window.TILPrint.setAuto(e.target.checked); if (e.target.checked) window.TILPrint.print(invoiceUrl); });
      if (window.TILPrint.isAuto()) window.TILPrint.print(invoiceUrl);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  // Load the vertical list once so the settings page and premises form
  // can show business types without an extra round trip per render.
  window.TIL_V3 = { cur, r2, spark, tileHTML, viewTiles };
})();
