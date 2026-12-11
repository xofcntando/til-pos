/* Ntando Till - sold-out toggles + park / recall sales */
'use strict';
(function () {
  const esc3 = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const LS = localStorage;

  /* ------------------------------ sold out ------------------------------ */
  async function openSoldOut() {
    let items;
    try { items = await api('/api/menu/all'); } catch (e) { toast(e.message, 'bad'); return; }
    const row = (m) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--line);font-size:14px">
      <span${m.sold_out ? ' style="opacity:.55;text-decoration:line-through"' : ''}>${esc3(m.name)} <small style="color:var(--text-faint)">${esc3(m.category)}</small></span>
      <button class="btn btn-sm ${m.sold_out ? 'btn-primary' : 'btn-ghost'}" data-so="${m.id}" data-on="${m.sold_out ? 0 : 1}">${m.sold_out ? 'Back in stock' : 'Sold out'}</button></div>`;
    openModal({ title: 'Sold out items', subtitle: 'Sold-out items are blocked on every till and come back tomorrow automatically',
      body: `<input class="input" id="soSearch" placeholder="Search items..." style="margin-bottom:8px" /><div id="soList" style="max-height:55vh;overflow:auto">${items.map(row).join('')}</div>`,
      footer: '<button class="btn btn-primary" data-close>Done</button>' });
    const list = document.getElementById('soList');
    document.getElementById('soSearch').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      Array.from(list.children).forEach((d) => { d.style.display = d.textContent.toLowerCase().includes(q) ? '' : 'none'; });
    });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-so]'); if (!b) return;
      try {
        await api('/api/menu/' + b.dataset.so + '/sold-out', { method: 'POST', body: { sold_out: b.dataset.on === '1' } });
        syncMenu(); openSoldOut();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }
  async function syncMenu() {
    if (typeof state === 'undefined' || !state.user || state.user.role !== 'operator' || !state.menu || !state.menu.length) return;
    try {
      const fresh = await api('/api/menu/all'); let changed = false;
      const map = new Map(fresh.map((m) => [m.id, m.sold_out]));
      state.menu.forEach((m) => { if (map.has(m.id) && !!m.sold_out !== map.get(m.id)) { m.sold_out = map.get(m.id); changed = true; } });
      if (changed && typeof renderMenu === 'function') {
        renderMenu();
        const hit = Array.from(state.cart.values()).find((l) => l.item.sold_out);
        if (hit) toast(hit.item.name + ' just sold out - remove it from this sale', 'warn', 6000);
      }
    } catch (e) { /* offline */ }
  }

  /* ------------------------------ park / recall ------------------------------ */
  const key = () => 'til_parked_' + (state.user ? state.user.premises_id : 0);
  const getParked = () => { try { return JSON.parse(LS.getItem(key()) || '[]'); } catch (e) { return []; } };
  const setParked = (a) => { LS.setItem(key(), JSON.stringify(a)); paintParked(); };
  function paintParked() { const b = document.getElementById('parkedBtn'); if (b) { const n = getParked().length; b.textContent = n ? 'Parked (' + n + ')' : 'Parked'; } }

  function parkCurrent() {
    if (!state.cart.size) { toast('Nothing to park', 'warn'); return; }
    const label = window.prompt('Name or table for this sale (optional):', (state.v3 && state.v3.table) || '') ;
    if (label === null) return;
    const v = state.v3 || {};
    const list = getParked();
    list.push({ id: Date.now(), label: label.trim(), at: Date.now(), by: state.user.full_name || state.user.username,
      items: Array.from(state.cart.values()).map((l) => ({ id: l.item.id, qty: l.qty })),
      discount: state.discount || 0, customer: v.customer || null, promo: v.promo || null, table: v.table || '', orderType: v.orderType || null });
    setParked(list);
    state.cart.clear(); state.discount = 0;
    if (state.v3) { state.v3.customer = null; state.v3.promo = null; state.v3.table = ''; }
    const di = document.getElementById('discountInput'); if (di) di.value = '';
    renderMenu(); renderCart();
    toast('Sale parked' + (label ? ': ' + label : ''), 'ok');
  }
  function recall(id) {
    if (state.cart.size) { toast('Park or clear the current sale first', 'warn'); return; }
    const list = getParked(); const p = list.find((x) => x.id === id); if (!p) return;
    const missing = [];
    p.items.forEach((it) => {
      const item = state.menu.find((m) => m.id === it.id);
      if (!item) { missing.push('item #' + it.id); return; }
      if (item.sold_out) { missing.push(item.name + ' (sold out)'); return; }
      state.cart.set(item.id, { item, qty: it.qty });
    });
    state.discount = p.discount || 0;
    if (state.v3) { state.v3.customer = p.customer; state.v3.promo = p.promo; state.v3.table = p.table || ''; if (p.orderType) state.v3.orderType = p.orderType; }
    const di = document.getElementById('discountInput'); if (di && state.discount) di.value = state.discount;
    setParked(list.filter((x) => x.id !== id));
    closeModal(); renderMenu(); renderCart();
    toast(missing.length ? 'Recalled. Not added: ' + missing.join(', ') : 'Sale recalled', missing.length ? 'warn' : 'ok', 5000);
  }
  function openParked() {
    const list = getParked();
    const rows = list.map((p) => {
      const n = p.items.reduce((a, i) => a + i.qty, 0);
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--line);font-size:14px">
        <div><b>${esc3(p.label || 'Sale')}</b><br><small style="color:var(--text-faint)">${n} item(s) &middot; ${new Date(p.at).toLocaleTimeString('en-GB')} &middot; ${esc3(p.by)}</small></div>
        <div style="display:flex;gap:6px"><button class="btn btn-primary btn-sm" data-rc="${p.id}">Recall</button><button class="btn btn-ghost btn-sm" data-rm="${p.id}">Delete</button></div></div>`;
    }).join('') || '<p>No parked sales.</p>';
    openModal({ title: 'Parked sales', subtitle: 'Saved on this till only', body: rows, footer: '<button class="btn btn-primary" data-close>Close</button>' });
    document.querySelectorAll('[data-rc]').forEach((b) => b.addEventListener('click', () => recall(Number(b.dataset.rc))));
    document.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      if (window.confirm('Delete this parked sale?')) { setParked(getParked().filter((x) => x.id !== Number(b.dataset.rm))); openParked(); }
    }));
  }

  function ensureButtons() {
    if (typeof state === 'undefined' || !state.user) return;
    const clear = document.getElementById('clearCart');
    if (clear && !document.getElementById('parkBtn')) {
      const park = document.createElement('button'); park.className = 'btn btn-ghost'; park.id = 'parkBtn'; park.textContent = 'Park'; park.style.flex = '1';
      const parked = document.createElement('button'); parked.className = 'btn btn-ghost'; parked.id = 'parkedBtn'; parked.textContent = 'Parked'; parked.style.flex = '1';
      park.addEventListener('click', parkCurrent); parked.addEventListener('click', openParked);
      clear.parentNode.insertBefore(park, clear); clear.parentNode.insertBefore(parked, clear);
      paintParked();
    }
    const sales = document.getElementById('salesBtn');
    if (sales && !document.getElementById('soBtn')) {
      const b = document.createElement('button'); b.className = 'btn btn-ghost btn-sm'; b.id = 'soBtn'; b.textContent = 'Sold out';
      b.addEventListener('click', openSoldOut); sales.parentNode.insertBefore(b, sales);
    }
    const kc = document.getElementById('kClock');
    if (kc && !document.getElementById('soBtnK')) {
      const b = document.createElement('button'); b.className = 'btn btn-ghost btn-sm'; b.id = 'soBtnK'; b.textContent = 'Sold out'; b.style.marginRight = '10px';
      b.addEventListener('click', openSoldOut); kc.parentNode.insertBefore(b, kc);
    }
  }
  setInterval(ensureButtons, 2000); setInterval(syncMenu, 30000);
})();
