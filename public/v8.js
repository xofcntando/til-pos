/* ==========================================================================
   TIL v8 - customer accounts, table tabs & split bills, digital receipts
   Built by NK-Mods x Ntandomods

   Loaded after v7.js. Reuses $, $$, esc, api, state, toast, openModal,
   closeModal, cur/r2 helpers and chains renderBackoffice.
   ========================================================================== */
'use strict';

(function () {
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const sym = () => (state.premises && state.premises.currency_symbol) || '$';
  const cur = (n) => sym() + (Number(n) || 0).toFixed(2);
  const isAdmin = () => state.user && state.user.role === 'admin';
  const dt = (s) => {
    if (!s) return '\u2014';
    const d = new Date(s);
    if (isNaN(d)) return String(s);
    return d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const secHead = (t, right) => `<div class="sec-head"><h3>${esc(t)}</h3><div class="sh-line"></div>${right || ''}</div>`;
  const tile = (label, value, hint, accent) => `<div class="tile ${accent || ''}">
    <div class="tile-top"><span class="tile-label">${esc(label)}</span></div>
    <div class="tile-value${String(value).length > 10 ? ' small' : ''}">${esc(value)}</div>
    <div class="tile-foot"><span class="tile-hint">${esc(hint || '')}</span></div></div>`;

  function scopeQS() {
    if (isAdmin()) {
      if (state._v8Prem) return '?premises_id=' + encodeURIComponent(state._v8Prem);
      return '';
    }
    return '';
  }
  function qsWith(path, extra) {
    const base = isAdmin() && state._v8Prem ? 'premises_id=' + encodeURIComponent(state._v8Prem) : '';
    const parts = [base, extra].filter(Boolean).join('&');
    return parts ? path + (path.includes('?') ? '&' : '?') + parts : path;
  }
  function balCell(bal) {
    const b = Number(bal || 0);
    if (Math.abs(b) < 0.005) return '<span class="tile-hint">\u2014</span>';
    return b > 0
      ? `<span class="v8-bal-pos">${cur(b)} credit</span>`
      : `<span class="v8-bal-neg">${cur(-b)} owed</span>`;
  }

  /* ------------------------------------------------------------------ */
  /* Back-office: Customers (accounts, balance, points, ledger)          */
  /* ------------------------------------------------------------------ */

  async function viewCustomers(content) {
    const [rows, summary] = await Promise.all([
      api('/api/customers' + scopeQS()),
      api('/api/customers/accounts/summary' + scopeQS())
    ]);
    if (window.TILOffline && Array.isArray(rows)) window.TILOffline.rememberCustomers(rows);

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tile('Customers', String(summary.customers || 0), 'on the loyalty book', 'brand')}
        ${tile('Store credit', cur(summary.store_credit || 0), 'available to spend', 'ok')}
        ${tile('Credit owed', cur(summary.credit_owed || 0), `${summary.credit_customers || 0} pay-later account(s)`, summary.credit_owed > 0 ? 'warn' : '')}
        ${tile('Points outstanding', String(summary.points || 0), '100 points = 1.00', 'info')}
      </div>

      ${secHead('Customer accounts')}
      <div style="display:flex;gap:9px;margin-bottom:12px;flex-wrap:wrap">
        <input class="input" id="v8CustSearch" placeholder="Search name or phone\u2026" style="max-width:280px" />
        <button class="btn btn-primary btn-sm" id="v8CustNew">New customer</button>
      </div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Name</th><th>Phone</th><th class="num">Points</th>
          <th class="num">Account balance</th><th class="num">Credit limit</th>
          <th class="num">Visits</th><th class="num">Spend</th><th>Last visit</th><th></th></tr></thead>
        <tbody id="v8CustBody">${customerRows(rows)}</tbody>
      </table></div></div>`;

    const bind = () => {
      $$('[data-v8cust]', content).forEach((b) => b.addEventListener('click', () =>
        openCustomerAccount(Number(b.dataset.v8cust), content)));
    };
    const filter = (q) => {
      q = q.toLowerCase();
      const list = rows.filter((c) =>
        String(c.name).toLowerCase().includes(q) || String(c.phone || '').includes(q));
      $('#v8CustBody').innerHTML = customerRows(list);
      bind();
    };
    $('#v8CustSearch').addEventListener('input', (e) => filter(e.target.value));
    $('#v8CustNew').addEventListener('click', () => openCustomerForm(content));
    bind();
  }

  function customerRows(rows) {
    return rows.map((c) => `<tr>
      <td class="strong">${esc(c.name)}</td>
      <td class="mono-s">${esc(c.phone || '\u2014')}</td>
      <td class="num">${c.points}</td>
      <td class="num">${balCell(c.balance)}</td>
      <td class="num">${Number(c.credit_limit || 0) > 0 ? cur(c.credit_limit) : '<span class="tile-hint">none</span>'}</td>
      <td class="num">${c.visits}</td>
      <td class="num">${cur(c.spend)}</td>
      <td class="mono-s">${c.last_visit ? new Date(c.last_visit).toLocaleDateString('en-GB') : '\u2014'}</td>
      <td><button class="btn btn-ghost btn-sm" data-v8cust="${c.id}">Open</button></td>
    </tr>`).join('') || '<tr><td colspan="9" class="tile-hint">No customers yet.</td></tr>';
  }

  function openCustomerForm(content) {
    openModal({
      title: 'New customer',
      body: `
        <div class="form-grid">
          <div class="field span2"><label>Full name</label><input class="input" id="v8cName" /></div>
          <div class="field"><label>Phone</label><input class="input" id="v8cPhone" placeholder="0772 000 111" /></div>
          <div class="field"><label>Email</label><input class="input" id="v8cEmail" type="email" /></div>
          <div class="field"><label>Opening store credit</label><input class="input" id="v8cBalance" type="number" step="0.01" value="0" /></div>
          <div class="field"><label>Credit limit (pay later)</label><input class="input" id="v8cLimit" type="number" min="0" step="0.01" value="0" /></div>
          <div class="field span2"><label>Notes</label><input class="input" id="v8cNotes" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="v8cSave">Create</button>`
    });
    $('#v8cSave').addEventListener('click', async () => {
      if (window.TILOffline && window.TILOffline.isOffline()) {
        return toast('Creating customers needs a connection. Cached accounts stay readable offline.', 'warn', 4200);
      }
      try {
        await api('/api/customers', {
          method: 'POST',
          body: {
            premises_id: state._v8Prem || undefined,
            name: $('#v8cName').value, phone: $('#v8cPhone').value, email: $('#v8cEmail').value,
            balance: Number($('#v8cBalance').value) || 0,
            credit_limit: Number($('#v8cLimit').value) || 0,
            notes: $('#v8cNotes').value
          }
        });
        closeModal(); toast('Customer created', 'ok');
        viewCustomers(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  async function openCustomerAccount(id, content) {
    let data;
    try { data = await api('/api/customers/' + id); }
    catch (e) {
      if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
        const cached = window.TILOffline.cachedGet('/api/customers/' + id);
        const c = (cached && cached.customer) || window.TILOffline.findCustomerById(id);
        if (c) data = { customer: c, orders: (cached && cached.orders) || [], ledger: (cached && cached.ledger) || [] };
        else return toast('Offline — this customer has not been cached on this device yet', 'warn', 4200);
      } else return toast(e.message, 'bad', 4200);
    }
    const c = data.customer;
    const bal = Number(c.balance || 0);
    const ledger = data.ledger || [];

    openModal({
      title: c.name,
      subtitle: `${c.phone || 'no phone'} \u00b7 ${c.email || 'no email'}`,
      wide: true,
      body: `
        <div class="v8-account-grid">
          <div class="ag"><span>Points</span><b>${c.points} pts</b></div>
          <div class="ag"><span>Account balance</span><b class="${bal >= 0 ? 'v8-bal-pos' : 'v8-bal-neg'}">${bal >= 0 ? cur(bal) + ' credit' : cur(-bal) + ' owed'}</b></div>
          <div class="ag"><span>Credit limit</span><b>${Number(c.credit_limit || 0) > 0 ? cur(c.credit_limit) : 'Not set'}</b></div>
          <div class="ag"><span>Visits</span><b>${c.visits}</b></div>
          <div class="ag"><span>Lifetime spend</span><b>${cur(c.spend)}</b></div>
          <div class="ag"><span>Last visit</span><b>${c.last_visit ? new Date(c.last_visit).toLocaleDateString('en-GB') : '\u2014'}</b></div>
        </div>
        <div class="v8-actions-row">
          <button class="btn btn-primary btn-sm" id="v8AddCredit">Add credit / record payment</button>
          <button class="btn btn-ghost btn-sm" id="v8AdjPoints">Adjust points</button>
          <button class="btn btn-ghost btn-sm" id="v8SetLimit">Set credit limit</button>
        </div>
        ${secHead('Account ledger')}
        <div class="table-wrap" style="margin-bottom:14px"><div class="table-scroll"><table class="dt">
          <thead><tr><th>When</th><th>Type</th><th class="num">Amount</th><th class="num">Balance</th>
            <th class="num">Points</th><th>Reference</th><th>Note</th></tr></thead>
          <tbody>${ledger.map((l) => `<tr>
            <td class="mono-s">${dt(l.at)}</td>
            <td><span class="pill">${esc(String(l.kind).replace(/_/g, ' '))}</span></td>
            <td class="num" style="color:${Number(l.amount) < 0 ? 'var(--bad)' : (Number(l.amount) > 0 ? 'var(--ok)' : 'inherit')}">
              ${Number(l.amount) ? (Number(l.amount) > 0 ? '+' : '') + cur(l.amount) : '\u2014'}</td>
            <td class="num">${cur(l.balance_after)}</td>
            <td class="num">${Number(l.points_delta) ? (Number(l.points_delta) > 0 ? '+' : '') + l.points_delta + ' \u2192 ' + l.points_after : '\u2014'}</td>
            <td class="mono-s">${esc(l.reference || '\u2014')}</td>
            <td>${esc(l.note || '')}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="tile-hint">No ledger entries yet.</td></tr>'}</tbody>
        </table></div></div>
        ${secHead('Order history')}
        <div class="table-wrap"><div class="table-scroll"><table class="dt">
          <thead><tr><th>Receipt</th><th>When</th><th>Type</th><th class="num">Total</th><th class="num">Points</th><th>Payment</th><th>Status</th><th></th></tr></thead>
          <tbody>${(data.orders || []).map((o) => `<tr>
            <td class="mono-s">${esc(o.ref)}</td>
            <td class="mono-s">${dt(o.created_at)}</td>
            <td>${esc(String(o.order_type || '').replace(/_/g, ' '))}</td>
            <td class="num">${cur(o.total)}</td>
            <td class="num">${Number(o.loyalty_earned || 0) ? '+' + o.loyalty_earned : ''}${Number(o.loyalty_redeemed || 0) ? ' \u2212' + o.loyalty_redeemed : ''}${!Number(o.loyalty_earned || 0) && !Number(o.loyalty_redeemed || 0) ? '\u2014' : ''}</td>
            <td>${esc(o.payment_method || '\u2014')}</td>
            <td><span class="pill ${o.status === 'void' ? 'bad' : o.status === 'tab' ? 'warn' : 'ok'}">${esc(o.status)}</span></td>
            <td>${o.invoice_token ? `<a class="link-btn" href="/r/${esc(o.invoice_token)}" target="_blank" rel="noopener">Receipt</a>` : ''}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="tile-hint">No orders yet.</td></tr>'}</tbody>
        </table></div></div>`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>`
    });

    $('#v8AddCredit').addEventListener('click', () => openAccountAdjust(c, content));
    $('#v8AdjPoints').addEventListener('click', () => openPointsAdjust(c, content));
    $('#v8SetLimit').addEventListener('click', () => openLimitEdit(c, content));
  }

  function openAccountAdjust(c, content) {
    openModal({
      title: 'Account balance \u00b7 ' + c.name,
      subtitle: `Current: ${Number(c.balance) >= 0 ? cur(c.balance) + ' credit' : cur(-Number(c.balance)) + ' owed'}`,
      body: `
        <div class="form-grid">
          <div class="field"><label>Amount (positive adds credit / pays debt, negative deducts)</label>
            <input class="input" id="v8aAmt" type="number" step="0.01" value="20.00" /></div>
          <div class="field"><label>Type</label>
            <select class="input" id="v8aKind">
              <option value="credit_topup">Store credit top-up / payment</option>
              <option value="adjustment">Manual adjustment</option>
              <option value="refund_credit">Refund to store credit</option>
            </select></div>
          <div class="field"><label>Reference</label><input class="input" id="v8aRef" placeholder="e.g. cash / receipt" /></div>
          <div class="field"><label>Note</label><input class="input" id="v8aNote" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="v8aSave">Post to ledger</button>`
    });
    $('#v8aSave').addEventListener('click', async () => {
      try {
        await api(`/api/customers/${c.id}/account`, {
          method: 'POST',
          body: {
            amount: Number($('#v8aAmt').value) || 0, kind: $('#v8aKind').value,
            reference: $('#v8aRef').value, note: $('#v8aNote').value
          }
        });
        closeModal(); toast('Account ledger updated', 'ok');
        await openCustomerAccount(c.id, content);
        if (state.view === 'customers') viewCustomers(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  function openPointsAdjust(c, content) {
    openModal({
      title: 'Adjust points \u00b7 ' + c.name,
      subtitle: `Current: ${c.points} pts`,
      body: `
        <div class="form-grid">
          <div class="field"><label>Points change (+ / \u2212)</label>
            <input class="input" id="v8pDelta" type="number" step="1" value="50" /></div>
          <div class="field"><label>Note</label><input class="input" id="v8pNote" placeholder="e.g. goodwill / correction" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="v8pSave">Adjust points</button>`
    });
    $('#v8pSave').addEventListener('click', async () => {
      try {
        await api(`/api/customers/${c.id}/points`, {
          method: 'POST', body: { delta: Number($('#v8pDelta').value) || 0, note: $('#v8pNote').value }
        });
        closeModal(); toast('Points updated', 'ok');
        await openCustomerAccount(c.id, content);
        if (state.view === 'customers') viewCustomers(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  function openLimitEdit(c, content) {
    openModal({
      title: 'Credit limit \u00b7 ' + c.name,
      subtitle: `Current limit: ${cur(c.credit_limit || 0)}`,
      body: `<div class="field"><label>Credit limit (0 = pay later disabled)</label>
        <input class="input" id="v8lLimit" type="number" min="0" step="0.01" value="${Number(c.credit_limit || 0).toFixed(2)}" /></div>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn btn-primary" id="v8lSave">Save limit</button>`
    });
    $('#v8lSave').addEventListener('click', async () => {
      try {
        await api('/api/customers/' + c.id, {
          method: 'PATCH', body: { credit_limit: Number($('#v8lLimit').value) || 0 }
        });
        closeModal(); toast('Credit limit updated', 'ok');
        await openCustomerAccount(c.id, content);
        if (state.view === 'customers') viewCustomers(content);
      } catch (e) { toast(e.message, 'bad', 4200); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Back-office: Table tabs                                             */
  /* ------------------------------------------------------------------ */

  let tabFilter = 'all';
  async function viewTables(content) {
    const tabs = await api('/api/tables/tabs?status=' + encodeURIComponent(tabFilter) + (isAdmin() && state._v8Prem ? '&premises_id=' + state._v8Prem : ''));
    const open = tabs.filter((t) => t.status === 'open');
    const closed = tabs.filter((t) => t.status === 'closed');
    const openValue = open.reduce((s, t) => s + Number(t.total || 0), 0);
    const tips = closed.reduce((s, t) => s + Number(t.tip || 0), 0);

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tile('Open tabs', String(open.length), 'on the floor', open.length ? 'warn' : 'ok')}
        ${tile('Open value', cur(openValue), 'not yet settled', 'brand')}
        ${tile('Closed tabs', String(closed.length), 'settled bills', 'ok')}
        ${tile('Tips', cur(tips), 'on closed tabs', 'info')}
      </div>
      <div class="v4-bar">
        <div class="seg" id="v8TabSeg">
          ${['all', 'open', 'closed'].map((s) => `<button data-tf="${s}" class="${tabFilter === s ? 'on' : ''}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}
        </div>
      </div>
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Tab</th><th>Table</th><th>Status</th><th class="num">Guests</th>
          <th class="num">Orders</th><th class="num">Total</th><th class="num">Tip</th>
          <th>Opened</th><th>Closed</th><th></th></tr></thead>
        <tbody>${tabs.map((t) => `<tr>
          <td class="mono-s strong">${esc(t.tab_no)}</td>
          <td><b>Table ${esc(t.table_no)}</b></td>
          <td><span class="pill ${t.status === 'open' ? 'warn' : 'ok'}">${esc(t.status)}</span></td>
          <td class="num">${t.guests}</td>
          <td class="num">${t.orders_count}</td>
          <td class="num">${cur(t.total)}</td>
          <td class="num">${cur(t.tip || 0)}</td>
          <td class="mono-s">${dt(t.opened_at)}</td>
          <td class="mono-s">${t.closed_at ? dt(t.closed_at) : '\u2014'}</td>
          <td><button class="btn btn-ghost btn-sm" data-v8tab="${t.id}">Open</button></td>
        </tr>`).join('') || '<tr><td colspan="10" class="tile-hint">No table tabs yet.</td></tr>'}</tbody>
      </table></div></div>`;

    $$('#v8TabSeg button', content).forEach((b) => b.addEventListener('click', () => {
      tabFilter = b.dataset.tf; viewTables(content);
    }));
    $$('[data-v8tab]', content).forEach((b) => b.addEventListener('click', () =>
      openTabDetailModal(Number(b.dataset.v8tab), false)));
  }

  async function openTabDetailModal(id, editable) {
    let d;
    try { d = await api('/api/tables/tabs/' + id); }
    catch (e) { return toast(e.message, 'bad'); }
    const t = d.tab;
    openModal({
      title: `Table ${t.table_no} \u00b7 ${t.tab_no}`,
      subtitle: `${t.status === 'open' ? 'Open tab' : 'Closed'} \u00b7 ${t.guests} guest(s) \u00b7 ${d.totals.items} item(s)`,
      wide: true,
      body: `
        ${d.orders.map((o) => `<div class="v8-order-box">
          <div class="ob-head"><span>${esc(o.ref)} \u00b7 ${dt(o.created_at)}</span><span>${cur(o.total)}</span></div>
          ${o.items.map((i) => `<div class="ob-item"><span>${i.qty} \u00d7 ${esc(i.name)}</span><span>${cur(i.line_total)}</span></div>`).join('')}
        </div>`).join('')}
        <div class="v8-tab-totals">
          <div class="row"><span>Subtotal</span><span>${cur(d.totals.base)}</span></div>
          <div class="row"><span>Tip</span><span>${cur(t.tip || 0)}</span></div>
          <div class="row big"><span>Total</span><span>${cur(d.totals.total)}</span></div>
          <div class="row"><span>Paid</span><span>${cur(d.totals.paid)}</span></div>
        </div>
        ${d.payments.length ? `<div style="margin-top:8px">${d.payments.map((p) => `<div class="row" style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-dim)"><span>${esc(p.method)}${p.reference ? ' \u00b7 ' + esc(p.reference) : ''}</span><span>${cur(p.amount)}</span></div>`).join('')}</div>` : ''}`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>`
    });
  }

  /* ------------------------------------------------------------------ */
  /* Back-office: Digital receipts                                       */
  /* ------------------------------------------------------------------ */

  async function viewReceipts(content) {
    const [rows, shares] = await Promise.all([
      api('/api/receipts/recent' + scopeQS()),
      api('/api/receipts/shares' + scopeQS())
    ]);
    const totalShared = rows.reduce((s, r) => s + Number(r.shares || 0), 0);
    const withToken = rows.filter((r) => r.invoice_token).length;

    content.innerHTML = `
      <div class="tile-grid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
        ${tile('Recent receipts', String(rows.length), 'with public links', 'brand')}
        ${tile('Share actions', String(totalShared), 'WhatsApp / SMS / copy', 'info')}
        ${tile('Digital receipts', String(withToken), 'scannable QR per order', 'ok')}
      </div>
      ${secHead('Recent receipts')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>Receipt</th><th>When</th><th>Premises</th><th>Customer</th>
          <th class="num">Total</th><th class="num">Tip</th><th class="num">Shares</th><th></th></tr></thead>
        <tbody>${rows.map((o) => `<tr>
          <td class="mono-s strong">${esc(o.ref)}</td>
          <td class="mono-s">${dt(o.created_at)}</td>
          <td>${esc(o.premises_name || '')}</td>
          <td>${esc(o.customer_name || '\u2014')}</td>
          <td class="num">${cur(o.total)}</td>
          <td class="num">${cur(o.tip || 0)}</td>
          <td class="num">${o.shares || 0}</td>
          <td style="white-space:nowrap">
            <button class="btn btn-ghost btn-sm" data-v8qr="${o.id}">QR &amp; share</button>
            ${o.invoice_token ? `<a class="btn btn-ghost btn-sm" href="/r/${esc(o.invoice_token)}" target="_blank" rel="noopener">Open</a>` : ''}
          </td>
        </tr>`).join('') || '<tr><td colspan="8" class="tile-hint">No receipts yet.</td></tr>'}</tbody>
      </table></div></div>
      ${secHead('Share log')}
      <div class="table-wrap"><div class="table-scroll"><table class="dt">
        <thead><tr><th>When</th><th>Receipt</th><th>Channel</th><th>Recipient</th><th>By</th></tr></thead>
        <tbody>${shares.map((s) => `<tr>
          <td class="mono-s">${dt(s.at)}</td>
          <td class="mono-s">${esc(s.ref || '')}</td>
          <td><span class="pill">${esc(s.channel)}</span></td>
          <td>${esc(s.recipient || '\u2014')}</td>
          <td>${esc(s.by_name || '\u2014')}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="tile-hint">No shares yet.</td></tr>'}</tbody>
      </table></div></div>`;

    $$('[data-v8qr]', content).forEach((b) => b.addEventListener('click', () =>
      openReceiptPreview(Number(b.dataset.v8qr))));
  }

  async function openReceiptPreview(orderId) {
    let pl;
    try { pl = await api('/api/orders/' + orderId + '/receipt'); }
    catch (e) {
      if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
        pl = window.TILOffline.cachedGet('/api/orders/' + orderId + '/receipt');
      }
      if (!pl) return toast(window.TILOffline && window.TILOffline.isNetworkError(e)
        ? 'Offline — this receipt preview is not cached yet' : e.message, 'warn', 4200);
    }
    const o = pl.order;
    openModal({
      title: 'Digital receipt \u00b7 ' + o.ref,
      subtitle: `${cur(o.total)} \u00b7 ${dt(o.created_at)}`,
      wide: true,
      body: `
        <div class="v8-receipt-share">
          <div class="v8-share-qr">${pl.qr_svg || ''}</div>
          <div class="v8-share-side">
            <div class="v8-share-title">Public receipt link</div>
            <div class="v8-share-url mono">${esc(pl.share_url)}</div>
            <div class="v8-share-btns">
              <a class="btn btn-ghost btn-sm" href="${esc(pl.whatsapp_url)}" target="_blank" rel="noopener">WhatsApp</a>
              <a class="btn btn-ghost btn-sm" href="${esc(pl.sms_url)}">SMS</a>
              <button class="btn btn-ghost btn-sm" id="v8ShareCopy">Copy link</button>
              <a class="btn btn-ghost btn-sm" href="/r/${esc(o.invoice_token)}" target="_blank" rel="noopener">Open receipt</a>
            </div>
          </div>
        </div>
        <div style="margin-top:14px;font-size:13px">
          ${(pl.items || []).map((i) => `<div style="display:flex;justify-content:space-between;padding:2px 0">
            <span>${i.qty} \u00d7 ${esc(i.name)}</span><span>${cur(i.line_total)}</span></div>`).join('')}
          ${pl.customer ? `<div class="tile-hint" style="margin-top:8px">${esc(pl.customer.name)} \u00b7 ${pl.customer.points} pts \u00b7 ${Number(pl.customer.balance) >= 0 ? cur(pl.customer.balance) + ' credit' : cur(-Number(pl.customer.balance)) + ' owed'}</div>` : ''}
        </div>`,
      footer: `<button class="btn btn-primary" data-close>Done</button>`
    });
    const logShare = async (channel) => {
      if (window.TILOffline && window.TILOffline.isOffline()) {
        await window.TILOffline.queueReceiptShare({ order_id: orderId, channel });
        toast('Receipt share queued — will send when online', 'warn', 3200);
        return;
      }
      try {
        await api('/api/orders/' + orderId + '/receipt/share', {
          method: 'POST', body: { channel, client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined }
        });
      } catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
          await window.TILOffline.queueReceiptShare({ order_id: orderId, channel });
          toast('Receipt share queued — will send when online', 'warn', 3200);
        } else toast(e.message, 'bad');
      }
    };
    const wa = $('.v8-share-btns a[href^="https://wa.me"]');
    if (wa) wa.addEventListener('click', () => logShare('whatsapp'));
    const sms = $('.v8-share-btns a[href^="sms:"]');
    if (sms) sms.addEventListener('click', () => logShare('sms'));
    const cp = $('#v8ShareCopy');
    if (cp) cp.addEventListener('click', async () => {
      await logShare('copy');
      try {
        await navigator.clipboard.writeText(pl.share_url);
        toast('Receipt link copied', 'ok');
      } catch (e) { toast('Copy failed \u2014 select the link', 'warn'); }
    });
  }

  function showOfflineReceipt(d, label) {
    const t = d.tab;
    const items = [];
    (d.orders || []).forEach((o) => (o.items || []).forEach((i) => items.push(i)));
    const payments = d.payments || [];
    openModal({
      title: 'Receipt \u00b7 ' + (t.tab_no || label || ''),
      subtitle: 'Pending sync \u00b7 saved on this till',
      wide: true,
      body: `
        <div class="receipt-success" style="padding:4px 0 10px">
          <div class="rs-title">Saved offline</div>
          <div class="rs-ref">${esc(t.tab_no || label || '')}</div>
          <div style="margin-top:10px"><span class="pill warn">Pending sync</span></div>
        </div>
        <div style="margin-top:8px;font-size:13px">
          ${t.table_no ? `<div style="display:flex;justify-content:space-between;padding:2px 0"><span>Table</span><span>${esc(t.table_no)}</span></div>` : ''}
          ${items.map((i) => `<div style="display:flex;justify-content:space-between;padding:2px 0"><span>${i.qty} \u00d7 ${esc(i.name)}</span><span>${cur(i.line_total)}</span></div>`).join('')}
        </div>
        <div class="v8-tab-totals">
          <div class="row"><span>Bill subtotal</span><span>${cur(d.totals.base)}</span></div>
          <div class="row"><span>Tip</span><span>${cur(d.totals.tip || 0)}</span></div>
          <div class="row big"><span>Total</span><span>${cur(d.totals.total)}</span></div>
        </div>
        <div style="margin-top:8px">
          ${payments.map((p) => `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-dim)"><span>${esc(p.method)}${p.reference ? ' \u00b7 ' + esc(p.reference) : ''}</span><span>${cur(p.amount)}</span></div>`).join('')}
        </div>
        <div class="tile-hint" style="margin-top:12px">This receipt is stored on this device. The server receipt number, QR code and digital share link become available after sync.</div>`,
      footer: `<button class="btn btn-primary" data-close>Close</button>`
    });
  }

  /* ------------------------------------------------------------------ */
  /* Till: table tabs & split bills                                      */
  /* ------------------------------------------------------------------ */

  const T = { tabId: null, payments: [], tip: 0, due: 0 };

  function ensureTablesButton() {
    const bar = document.querySelector('#till .topbar');
    if (!bar || $('#tablesBtn')) return;
    const btn = document.createElement('button');
    btn.className = 'btn btn-ghost btn-sm';
    btn.id = 'tablesBtn';
    btn.textContent = 'Tables';
    const anchor = document.getElementById('salesBtn');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(btn, anchor);
    else bar.appendChild(btn);
    btn.addEventListener('click', () => openTablesFlow());
  }

  async function openTablesFlow() {
    T.tabId = null;
    await renderTablesList();
  }

  async function renderTablesList() {
    let tabs;
    try { tabs = await api('/api/tables/tabs?status=open'); }
    catch (e) {
      if (window.TILOffline && window.TILOffline.isNetworkError(e)) tabs = window.TILOffline.cachedGet('/api/tables/tabs?status=open') || [];
      else return toast(e.message, 'bad');
    }
    if (window.TILOffline) tabs = window.TILOffline.listTabsMerged(tabs, 'open');
    const offline = window.TILOffline && window.TILOffline.isOffline();
    openModal({
      title: 'Table tabs',
      subtitle: offline ? 'Offline \u2014 tabs and orders are queued and sync when online' : 'Open a tab, add orders, split the bill and close',
      wide: true,
      body: `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span class="tile-hint">${tabs.length} open tab(s)${offline ? ' \u00b7 offline' : ''}</span>
          <button class="btn btn-primary btn-sm" id="v8NewTab">+ New tab</button>
        </div>
        <div class="v8-tab-list">
          ${tabs.map((t) => `<button class="v8-tab-card" data-open-tab="${esc(String(t.id))}">
            <div><div class="tt">Table ${esc(t.table_no)}${t.local ? ' <span class="pill warn">pending</span>' : ''}</div>
              <div class="ts">${esc(t.tab_no)} \u00b7 ${t.guests} guest(s) \u00b7 ${t.orders_count} order(s)</div></div>
            <div class="ta"><b>${cur(t.total)}</b><span class="ts">${dt(t.opened_at)}</span></div>
          </button>`).join('') || '<div class="empty-state">No open tabs. Open one for a table.</div>'}
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>`
    });
    $('#v8NewTab').addEventListener('click', openNewTabForm);
    $$('[data-open-tab]').forEach((b) => b.addEventListener('click', () => {
      const raw = b.dataset.openTab;
      openTillTab(raw.startsWith('local:') ? raw : Number(raw));
    }));
  }

  function openNewTabForm() {
    openModal({
      title: 'Open a table tab',
      body: `
        <div class="form-grid">
          <div class="field"><label>Table number</label><input class="input" id="v8tTable" placeholder="e.g. 7" maxlength="12" /></div>
          <div class="field"><label>Guests</label><input class="input" id="v8tGuests" type="number" min="1" value="2" /></div>
          <div class="field span2"><label>Note (optional)</label><input class="input" id="v8tNote" placeholder="e.g. birthday, window seat" /></div>
        </div>`,
      footer: `<button class="btn btn-ghost" id="v8tBack">Back</button>
               <button class="btn btn-primary" id="v8tCreate">Open tab</button>`
    });
    $('#v8tBack').addEventListener('click', renderTablesList);
    $('#v8tCreate').addEventListener('click', async () => {
      const table_no = $('#v8tTable').value.trim();
      if (!table_no) return toast('Enter a table number', 'bad');
      const payload = {
        table_no, guests: Number($('#v8tGuests').value) || 1, note: $('#v8tNote').value,
        client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined
      };
      const queueOpen = async () => {
        const d = await window.TILOffline.queueTabOpen(payload);
        toast(`Tab opened offline for table ${table_no} — will sync`, 'warn', 3500);
        await openTillTab(d.tab.id);
      };
      if (window.TILOffline && window.TILOffline.isOffline()) return queueOpen();
      try {
        const d = await api('/api/tables/tabs', { method: 'POST', body: payload });
        toast(`Tab opened for table ${table_no}`, 'ok');
        await openTillTab(d.tab.id);
      } catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) return queueOpen();
        toast(e.message, 'bad', 4200);
      }
    });
  }

  async function openTillTab(tabId) {
    let d;
    const isLocal = String(tabId).startsWith('local:');
    if (window.TILOffline && (isLocal || window.TILOffline.isOffline())) {
      d = window.TILOffline.getTabDetailOffline(tabId);
      if (!d) return toast('Offline — this tab is not cached on this device yet', 'warn', 4000);
    } else {
      try { d = await api('/api/tables/tabs/' + tabId); }
      catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
          d = window.TILOffline.getTabDetailOffline(tabId);
        }
        if (!d) return toast(e.message, 'bad');
      }
    }
    const t = d.tab;
    const base = d.totals.base;
    if (!T.tabId || String(T.tabId) !== String(tabId)) {
      T.tabId = tabId; T.tip = 0;
      T.payments = [{ method: 'cash', amount: r2(base) }];
    } else if (base > 0 && T.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0) === 0) {
      T.payments = [{ method: 'cash', amount: r2(base) }];
    }
    T.due = r2(base + Number(T.tip || 0));
    renderTabModal(d);
  }

  function buildLocalTabOrder() {
    const p = state.premises || {};
    const lines = [];
    let subtotal = 0;
    state.cart.forEach((l) => {
      const lineTotal = r2(l.item.price * l.qty);
      subtotal = r2(subtotal + lineTotal);
      lines.push({ menu_item_id: l.item.id, name: l.item.name, unit_price: l.item.price, qty: l.qty, line_total: lineTotal });
    });
    const service = r2(subtotal * (Number(p.service_charge_rate) || 0) / 100);
    const base = r2(subtotal + service);
    const rate = Number(p.tax_rate) || 0;
    let tax, total;
    if (p.tax_inclusive) { tax = rate ? r2(base * rate / (100 + rate)) : 0; total = base; }
    else { tax = r2(base * rate / 100); total = r2(base + tax); }
    return {
      id: null,
      ref: 'LOCAL-' + (window.TILOffline ? window.TILOffline.newId().slice(-6).toUpperCase() : Math.random().toString(36).slice(2, 8).toUpperCase()),
      created_at: new Date().toISOString(),
      kitchen_status: 'new', status: 'tab',
      subtotal, discount: 0, service_charge: service, tax_amount: tax, total,
      items: lines
    };
  }

  function renderTabModal(d) {
    const t = d.tab;
    const base = r2(d.totals.base);
    const due = T.due;
    const cartCount = state.cart.size;
    const offlineNow = window.TILOffline && window.TILOffline.isOffline();
    openModal({
      title: `Table ${t.table_no} \u00b7 ${t.tab_no}`,
      subtitle: `${t.guests} guest(s) \u00b7 ${d.totals.items} item(s) \u00b7 opened ${dt(t.opened_at)}${offlineNow || t.local ? ' \u00b7 offline' : ''}`,
      wide: true,
      body: `
        <div class="v8-tab-head">
          <button class="btn btn-ghost btn-sm" id="v8TabBack">\u2039 Tabs</button>
          <div><div class="th-title">Table ${esc(t.table_no)}</div>
            <div class="th-sub">${esc(t.tab_no)}</div></div>
          <span class="tb-spacer" style="flex:1"></span>
          <button class="btn btn-primary btn-sm" id="v8AddCart" ${cartCount ? '' : 'disabled'}>
            + Add current cart (${cartCount})</button>
        </div>
        ${d.orders.length ? d.orders.map((o) => `<div class="v8-order-box">
          <div class="ob-head"><span>${esc(o.ref)} \u00b7 ${dt(o.created_at)} \u00b7 ${esc(o.kitchen_status)}</span><span>${cur(o.total)}</span></div>
          ${o.items.map((i) => `<div class="ob-item"><span>${i.qty} \u00d7 ${esc(i.name)}</span><span>${cur(i.line_total)}</span></div>`).join('')}
        </div>`).join('') : '<div class="empty-state">No orders on this tab yet. Ring items on the till, then add the current cart.</div>'}

        <div class="v8-tab-totals">
          <div class="row"><span>Bill subtotal</span><span>${cur(base)}</span></div>
          <div class="row big"><span>Total with tip</span><span>${cur(due)}</span></div>
        </div>

        <div class="v8-tip-row">
          <label>Tip for the table</label>
          <input class="input" id="v8Tip" type="number" min="0" step="0.5" value="${Number(T.tip || 0).toFixed(2)}" />
        </div>

        ${secHead('Split bill across payment methods')}
        <div id="v8SplitRows"></div>
        <div style="display:flex;gap:8px;margin-top:4px">
          <button class="btn btn-ghost btn-sm" id="v8AddSplit">+ Split payment</button>
          <button class="btn btn-ghost btn-sm" id="v8FillRest">Fill remaining</button>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:10px;font-size:14px">
          <span>Tendered</span><span class="mono" id="v8Tendered">0.00</span>
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Close</button>
               <button class="btn btn-primary" id="v8CloseTab">Close tab &amp; take payment</button>`
    });

    const paintSplits = () => {
      const host = $('#v8SplitRows');
      if (!host) return;
      host.innerHTML = T.payments.map((p, i) => `<div class="v8-split-row">
        <select data-v8pm="${i}">
          ${['cash', 'card', 'mobile', 'ecocash', 'innbucks', 'onemoney', 'voucher', 'transfer'].map((m) =>
            `<option value="${m}" ${p.method === m ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
        <select data-v8pc="${i}">
          ${['USD'].concat(Object.keys(state.fx || {})).map((c) =>
            `<option value="${c}" ${(p.currency || 'USD') === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
        <input data-v8pa="${i}" type="number" min="0" step="0.01" value="${(Number(p.amount) || 0).toFixed(2)}" />
        <button class="rm" data-v8pd="${i}" title="Remove">\u00d7</button>
      </div>`).join('');
      $$('[data-v8pm]', host).forEach((el) => el.addEventListener('change', () => {
        T.payments[Number(el.dataset.v8pm)].method = el.value;
      }));
      $$('[data-v8pc]', host).forEach((el) => el.addEventListener('change', () => {
        T.payments[Number(el.dataset.v8pc)].currency = el.value;
      }));
      $$('[data-v8pa]', host).forEach((el) => el.addEventListener('input', () => {
        T.payments[Number(el.dataset.v8pa)].amount = Number(el.value) || 0;
        paintTotals();
      }));
      $$('[data-v8pd]', host).forEach((el) => el.addEventListener('click', () => {
        if (T.payments.length === 1) return toast('At least one payment is required', 'warn');
        T.payments.splice(Number(el.dataset.v8pd), 1);
        paintSplits(); paintTotals();
      }));
      paintTotals();
    };
    const toUsd = (p) => {
      const c = p.currency || 'USD';
      if (c === 'USD') return Number(p.amount) || 0;
      const r = ((state.fx || {})[c] || {}).rate;
      return r ? (Number(p.amount) || 0) / r : 0;
    };
    const paintTotals = () => {
      const paid = r2(T.payments.reduce((s, p) => s + toUsd(p), 0));
      const el = $('#v8Tendered'); if (el) el.textContent = cur(paid);
      const btn = $('#v8CloseTab');
      if (btn) {
        const short = paid + 0.005 < T.due;
        btn.disabled = short;
        btn.textContent = short ? `Short ${cur(r2(T.due - paid))}` : `Close tab \u00b7 ${cur(T.due)}`;
      }
    };

    const reload = () => openTillTab(T.tabId);
    $('#v8TabBack').addEventListener('click', renderTablesList);
    const tipEl = $('#v8Tip');
    if (tipEl) tipEl.addEventListener('input', () => {
      T.tip = Math.max(0, Number(tipEl.value) || 0);
      T.due = r2(base + T.tip);
      const totalEl = $('.v8-tab-totals .row.big span:last-child');
      if (totalEl) totalEl.textContent = cur(T.due);
      paintTotals();
    });
    $('#v8AddSplit').addEventListener('click', () => {
      T.payments.push({ method: 'card', amount: 0 });
      paintSplits();
    });
    $('#v8FillRest').addEventListener('click', () => {
      const paid = r2(T.payments.reduce((s, p) => s + toUsd(p), 0));
      const rest = r2(T.due - paid);
      if (rest <= 0) return;
      if (!T.payments.length) T.payments.push({ method: 'cash', amount: 0 });
      const last = T.payments[T.payments.length - 1];
      const rr = (last.currency && last.currency !== 'USD') ? (((state.fx || {})[last.currency] || {}).rate || 1) : 1;
      last.amount = r2(rest * rr);
      paintSplits();
    });
    const clearCartAfter = () => {
      state.cart.clear();
      state.discount = 0;
      if (typeof renderMenu === 'function') renderMenu();
      if (typeof renderCart === 'function') renderCart();
    };
    const addBtn = $('#v8AddCart');
    if (addBtn) addBtn.addEventListener('click', async () => {
      if (!state.cart.size) return;
      const items = Array.from(state.cart.values()).map((l) => ({ id: l.item.id, qty: l.qty }));
      const localOrder = buildLocalTabOrder();
      const queueAdd = async () => {
        await window.TILOffline.queueTabOrder(T.tabId, { items, note: null }, localOrder);
        clearCartAfter();
        toast('Order added offline \u00b7 queued for sync', 'warn', 3200);
        await openTillTab(T.tabId);
      };
      const isLocal = String(T.tabId).startsWith('local:');
      if (window.TILOffline && (isLocal || window.TILOffline.isOffline())) return queueAdd();
      try {
        await api(`/api/tables/tabs/${T.tabId}/orders`, {
          method: 'POST',
          body: { items, client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined }
        });
        clearCartAfter();
        toast('Order added to tab \u00b7 sent to kitchen', 'ok');
        await openTillTab(T.tabId);
      } catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) return queueAdd();
        toast(e.message, 'bad', 4200);
      }
    });
    $('#v8CloseTab').addEventListener('click', async () => {
      const tip = Number(T.tip) || 0;
      const payments = T.payments.map((p) => ({
        method: p.method, amount: Number(p.amount) || 0, currency: p.currency || 'USD',
        reference: p.reference || null
      }));
      const queueClose = async () => {
        const localPayments = payments.map((p) => ({ ...p }));
        const res = await window.TILOffline.queueTabClose(T.tabId, { tip, payments }, localPayments);
        toast(`Tab ${res.tab.tab_no} closed offline \u00b7 queued for sync`, 'warn', 3500);
        T.tabId = null; T.payments = []; T.tip = 0;
        showOfflineReceipt(res, res.tab.tab_no);
      };
      const isLocal = String(T.tabId).startsWith('local:');
      if (window.TILOffline && (isLocal || window.TILOffline.isOffline())) return queueClose();
      try {
        const res = await api(`/api/tables/tabs/${T.tabId}/close`, {
          method: 'POST',
          body: { tip, payments, client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined }
        });
        toast(`Tab ${res.tab.tab_no} closed \u00b7 ${cur(res.totals.total)}`, 'ok');
        const orderId = res.tab.closed_order_id;
        T.tabId = null; T.payments = []; T.tip = 0;
        if (orderId) await openReceiptPreview(orderId);
        else closeModal();
      } catch (e) {
        if (window.TILOffline && window.TILOffline.isNetworkError(e)) return queueClose();
        toast(e.message, 'bad', 4600);
      }
    });

    paintSplits();
  }

  /* ------------------------------------------------------------------ */
  /* Router hook (chains on top of v6)                                   */
  /* ------------------------------------------------------------------ */

  const TITLES = {
    customers: ['Customers', 'Accounts, loyalty points, store credit and ledger history'],
    tables: ['Table tabs', 'Open tabs, split bills and tips for restaurant service'],
    receipts: ['Digital receipts', 'Public receipt links, QR codes and WhatsApp / SMS shares']
  };

  const previousRender = renderBackoffice;
  renderBackoffice = async function () {
    const t = TITLES[state.view];
    if (!t) return previousRender();
    const content = $('#boContent');
    $('#boTitle').textContent = t[0];
    $('#boSubtitle').textContent = t[1];
    content.innerHTML = '<div class="empty-state">Loading\u2026</div>';
    try {
      if (state.view === 'customers') await viewCustomers(content);
      else if (state.view === 'tables') await viewTables(content);
      else await viewReceipts(content);
    } catch (e) {
      content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
    }
  };

  if (typeof enterTill === 'function') {
    const prevEnter = enterTill;
    enterTill = async function () {
      const r = await prevEnter.apply(this, arguments);
      ensureTablesButton();
      if (!state.fx) {
        api('/api/fx').then((fx) => { state.fx = fx.rates || {}; }).catch(() => {});
      }
      return r;
    };
  }

  window.addEventListener('til-synced', () => {
    if (state.view === 'tables' || state.view === 'customers' || state.view === 'receipts') {
      if (state.user && (state.user.role === 'manager' || state.user.role === 'admin')) renderBackoffice();
    }
  });

  window.TIL_V8 = { openReceiptPreview, openTablesFlow, showOfflineReceipt };
})();
