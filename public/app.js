/* ==========================================================================
   TIL — Till Operator System · front-end application
   Built by NK-Mods x Ntandomods
   ========================================================================== */
'use strict';

/* ------------------------------- utils ---------------------------------- */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const money = (n) => '$' + (Number(n) || 0).toFixed(2);
const initials = (name) => String(name || '?')
  .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function toast(msg, kind = 'info', ms = 3200) {
  const wrap = $('#toastWrap');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s ease, transform .25s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateX(20px)';
    setTimeout(() => el.remove(), 260);
  }, ms);
}

async function api(path, opts = {}) {
  const cfg = { credentials: 'same-origin', headers: {}, ...opts };
  if (cfg.body && typeof cfg.body !== 'string') {
    cfg.headers['Content-Type'] = 'application/json';
    cfg.body = JSON.stringify(cfg.body);
  }
  const res = await fetch(path, cfg);
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ------------------------------- state ---------------------------------- */

const state = {
  user: null,
  premises: null,
  shift: null,
  menu: [],
  cart: new Map(),
  discount: 0,
  activeCat: 'All',
  payMethod: 'cash',
  tendered: 0,
  view: 'dashboard',
  boDate: null,
  premisesList: [],
  selectedPremises: null,
  selectedOperator: null,
  pin: ''
};

/* ------------------------------ screens --------------------------------- */

function show(id) {
  ['login', 'till', 'backoffice'].forEach((s) => {
    const el = document.getElementById(s);
    if (el) el.classList.toggle('hidden', s !== id);
  });
}

/* ============================== LOGIN =================================== */

async function initLogin() {
  show('login');
  setLoginStep('premises');
  const grid = $('#premisesGrid');
  grid.innerHTML = '<div class="empty-state">Loading premises…</div>';
  try {
    const list = await api('/api/premises');
    state.premisesList = list;
    if (!list.length) {
      grid.innerHTML = '<div class="empty-state">No active premises configured.</div>';
      return;
    }
    grid.innerHTML = list.map((p) => `
      <button class="premises-opt" data-id="${p.id}">
        <span class="po-code">${esc(p.code)}</span>
        <span style="flex:1">
          <span class="po-name" style="display:block">${esc(p.name)}</span>
          <span class="po-meta">${esc(p.brand)} · ${esc(p.city || '')}</span>
        </span>
        <span style="color:var(--text-faint)">›</span>
      </button>`).join('');
    $$('.premises-opt', grid).forEach((btn) => {
      btn.addEventListener('click', () => selectPremises(Number(btn.dataset.id)));
    });
  } catch (e) {
    grid.innerHTML = `<div class="empty-state">Could not load premises: ${esc(e.message)}</div>`;
  }
}

function setLoginStep(step) {
  $('#stepPremises').classList.toggle('hidden', step !== 'premises');
  $('#stepOperator').classList.toggle('hidden', step !== 'operator');
  $('#stepPin').classList.toggle('hidden', step !== 'pin');
}

async function selectPremises(id) {
  const p = state.premisesList.find((x) => x.id === id);
  state.selectedPremises = p;
  $('#operatorSub').textContent = `Select your name at ${p.name}.`;
  const grid = $('#operatorGrid');
  grid.innerHTML = '<div class="empty-state">Loading operators…</div>';
  setLoginStep('operator');
  try {
    const ops = await api('/api/operators?premises_id=' + id);
    if (!ops.length) {
      grid.innerHTML = '<div class="empty-state">No operators assigned to this premises yet.</div>';
      return;
    }
    grid.innerHTML = ops.map((o) => `
      <button class="operator-opt" data-user="${esc(o.username)}">
        <div class="oo-avatar">${esc(initials(o.full_name))}</div>
        <div class="oo-name">${esc(o.full_name)}</div>
        <div class="oo-user">${esc(o.username)}</div>
      </button>`).join('');
    $$('.operator-opt', grid).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedOperator = ops.find((o) => o.username === btn.dataset.user);
        startPin();
      });
    });
  } catch (e) {
    grid.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
  }
}

function startPin() {
  state.pin = '';
  $('#pinTitle').textContent = `Hi, ${state.selectedOperator.full_name.split(' ')[0]}`;
  $('#pinSub').textContent = 'Enter your 4-digit till PIN';
  $('#pinError').classList.add('hidden');
  renderPinDots();
  setLoginStep('pin');
}

function renderPinDots(error = false) {
  const dots = $$('#pinDots .pin-dot');
  dots.forEach((d, i) => {
    d.classList.toggle('filled', i < state.pin.length && !error);
    d.classList.toggle('error', error);
  });
}

function buildKeypad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
  const pad = $('#keypad');
  pad.innerHTML = keys.map((k) => `
    <button class="key ${k === 'C' || k === '⌫' ? 'fn' : ''}" data-key="${k}">${k}</button>
  `).join('');
  $$('.key', pad).forEach((b) => b.addEventListener('click', () => onKey(b.dataset.key)));
}

function onKey(k) {
  if (k === 'C') { state.pin = ''; renderPinDots(); return; }
  if (k === '⌫') { state.pin = state.pin.slice(0, -1); renderPinDots(); return; }
  if (state.pin.length >= 4) return;
  state.pin += k;
  renderPinDots();
  if (state.pin.length === 4) setTimeout(submitOperatorPin, 110);
}

async function submitOperatorPin() {
  const errBox = $('#pinError');
  errBox.classList.add('hidden');
  try {
    const res = await api('/api/login', {
      method: 'POST',
      body: {
        mode: 'operator',
        username: state.selectedOperator.username,
        secret: state.pin,
        premises_id: state.selectedPremises.id
      }
    });
    state.user = res.user;
    state.pin = '';
    await enterTill();
  } catch (e) {
    renderPinDots(true);
    errBox.textContent = e.message;
    errBox.classList.remove('hidden');
    state.pin = '';
    setTimeout(() => { renderPinDots(); }, 700);
  }
}

/* -------------------- concealed back-office entry ----------------------- */

function openBackofficeLogin() {
  if (state.user && (state.user.role === 'admin' || state.user.role === 'manager')) {
    enterBackoffice();
    return;
  }
  $('#backofficeLogin').classList.remove('hidden');
  $('#boError').classList.add('hidden');
  $('#boPass').value = '';
  setTimeout(() => $('#boUser').focus(), 120);
}

function closeBackofficeLogin() {
  $('#backofficeLogin').classList.add('hidden');
}

async function submitBackoffice() {
  const username = $('#boUser').value.trim();
  const secret = $('#boPass').value;
  const errBox = $('#boError');
  errBox.classList.add('hidden');
  if (!username || !secret) {
    errBox.textContent = 'Enter your username and password.';
    errBox.classList.remove('hidden');
    return;
  }
  try {
    const res = await api('/api/login', {
      method: 'POST',
      body: { mode: 'backoffice', username, secret }
    });
    state.user = res.user;
    closeBackofficeLogin();
    await enterBackoffice();
  } catch (e) {
    errBox.textContent = e.message;
    errBox.classList.remove('hidden');
  }
}

function installSecretEntry() {
  // 1. Keyboard shortcut: Ctrl/Cmd + Shift + B
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'B' || e.key === 'b')) {
      e.preventDefault();
      openBackofficeLogin();
    }
    if (e.key === 'Escape') closeBackofficeLogin();
  });

  // 2. Five rapid taps on the brand lockup
  let taps = 0, tapTimer = null;
  const brand = $('.brand-lockup');
  if (brand) {
    brand.style.cursor = 'default';
    brand.addEventListener('click', () => {
      taps += 1;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => { taps = 0; }, 900);
      if (taps >= 5) { taps = 0; openBackofficeLogin(); }
    });
  }

  // 3. Long-press (1.2s) on the builder credit line
  const credit = $('.aside-foot');
  if (credit) {
    let pressTimer = null;
    const start = () => { pressTimer = setTimeout(openBackofficeLogin, 1200); };
    const cancel = () => clearTimeout(pressTimer);
    ['mousedown', 'touchstart'].forEach((ev) => credit.addEventListener(ev, start));
    ['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach((ev) => credit.addEventListener(ev, cancel));
  }

  // 4. Invisible corner hotspot on the login panel
  const hot = $('#boHotspot');
  if (hot) hot.addEventListener('click', openBackofficeLogin);

  // 5. Direct URL: /backoffice or #backoffice
  if (location.pathname.replace(/\/$/, '') === '/backoffice' || location.hash === '#backoffice') {
    setTimeout(openBackofficeLogin, 400);
  }

  // Back-office login form wiring
  $('#boSubmit').addEventListener('click', submitBackoffice);
  $('#boCancel').addEventListener('click', closeBackofficeLogin);
  $('#boPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitBackoffice(); });
  $('#boUser').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#boPass').focus(); });
}

/* =============================== TILL =================================== */

async function enterTill() {
  show('till');
  const me = await api('/api/me');
  state.user = me.user;
  state.premises = me.premises;
  state.shift = me.shift;

  $('#tillPremisesName').textContent = me.premises ? me.premises.name : '—';
  $('#tillPremisesCode').textContent = me.premises ? me.premises.code : '—';
  $('#tillUserName').textContent = me.user.full_name;
  $('#tillUserRole').textContent = me.user.role;
  $('#tillAvatar').textContent = initials(me.user.full_name);

  state.menu = await api('/api/menu');
  state.cart.clear();
  state.discount = 0;
  $('#discountInput').value = '';

  buildCategories();
  renderMenu();
  renderCart();
  startClock();

  if (!state.shift) {
    setTimeout(() => openShiftModal(), 260);
  } else {
    toast(`Shift open · float ${money(state.shift.opening_float)}`, 'ok');
  }
}

function startClock() {
  if (startClock._t) clearInterval(startClock._t);
  const tick = () => {
    const now = new Date();
    $('#tillClock').textContent = now.toLocaleTimeString('en-GB', { hour12: false });
  };
  tick();
  startClock._t = setInterval(tick, 1000);
}

function buildCategories() {
  const cats = ['All', ...Array.from(new Set(state.menu.map((m) => m.category)))];
  const tabs = $('#catTabs');
  tabs.innerHTML = cats.map((c) => `
    <button class="cat-tab ${c === state.activeCat ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>
  `).join('');
  $$('.cat-tab', tabs).forEach((b) => b.addEventListener('click', () => {
    state.activeCat = b.dataset.cat;
    buildCategories();
    renderMenu();
  }));
}

function renderMenu() {
  const grid = $('#menuGrid');
  const items = state.menu.filter((m) => state.activeCat === 'All' || m.category === state.activeCat);
  if (!items.length) {
    grid.innerHTML = '<div class="empty-state">No items in this category.</div>';
    return;
  }
  grid.innerHTML = items.map((m) => {
    const inCart = state.cart.get(m.id);
    return `
      <button class="menu-card" data-id="${m.id}">
        ${inCart ? `<span class="mc-badge">${inCart.qty}</span>` : ''}
        <span class="mc-cat">${esc(m.category)}</span>
        <span class="mc-name">${esc(m.name)}</span>
        <span class="mc-price">${money(m.price)}</span>
      </button>`;
  }).join('');
  $$('.menu-card', grid).forEach((b) => b.addEventListener('click', () => addToCart(Number(b.dataset.id))));
}

function addToCart(id) {
  const item = state.menu.find((m) => m.id === id);
  if (!item) return;
  const line = state.cart.get(id) || { item, qty: 0 };
  line.qty += 1;
  state.cart.set(id, line);
  renderMenu();
  renderCart();
}

function changeQty(id, delta) {
  const line = state.cart.get(id);
  if (!line) return;
  line.qty += delta;
  if (line.qty <= 0) state.cart.delete(id);
  else state.cart.set(id, line);
  renderMenu();
  renderCart();
}

function cartTotals() {
  let subtotal = 0;
  for (const l of state.cart.values()) subtotal += l.item.price * l.qty;
  subtotal = Math.round(subtotal * 100) / 100;
  let discount = Math.min(state.discount || 0, subtotal);
  discount = Math.round(discount * 100) / 100;
  const total = Math.round((subtotal - discount) * 100) / 100;
  return { subtotal, discount, total };
}

function renderCart() {
  const wrap = $('#cartItems');
  const lines = Array.from(state.cart.values());
  if (!lines.length) {
    wrap.innerHTML = `<div class="cart-empty"><div class="ce-icon">🧾</div>Tap a menu item to start a sale.</div>`;
  } else {
    wrap.innerHTML = lines.map((l) => `
      <div class="cart-line">
        <div class="cl-name">${esc(l.item.name)}</div>
        <div class="cl-price">${money(l.item.price * l.qty)}</div>
        <div class="cl-controls">
          <button class="qty-btn" data-act="dec" data-id="${l.item.id}">−</button>
          <span class="qty-val">${l.qty}</span>
          <button class="qty-btn" data-act="inc" data-id="${l.item.id}">+</button>
        </div>
        <div style="text-align:right;font-size:11.5px;color:var(--text-faint)" class="mono">@ ${money(l.item.price)}</div>
      </div>`).join('');
    $$('.qty-btn', wrap).forEach((b) => b.addEventListener('click', () => {
      changeQty(Number(b.dataset.id), b.dataset.act === 'inc' ? 1 : -1);
    }));
  }
  const t = cartTotals();
  $('#sumSubtotal').textContent = t.subtotal.toFixed(2);
  $('#sumDiscount').textContent = t.discount.toFixed(2);
  $('#sumTotal').textContent = t.total.toFixed(2);
  $('#payBtn').disabled = lines.length === 0 || !state.shift;
  $('#payBtn').textContent = state.shift ? `Charge ${money(t.total)}` : 'Open shift first';
}

/* ------------------------------ shift ----------------------------------- */

function openShiftModal() {
  const body = `
    <div class="field">
      <label>Opening float (cash in drawer)</label>
      <input class="input mono" id="floatInput" type="number" min="0" step="1" value="50" />
    </div>
    <p style="font-size:12.5px;color:var(--text-dim);margin:14px 0 0">
      Count the cash you are starting with. Every sale in this shift is tied to
      your name and this float, so the cash-up at the end reconciles exactly.
    </p>`;
  openModal({
    title: 'Open shift',
    subtitle: `${state.premises.name} · ${state.user.full_name}`,
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="openShiftGo">Open shift</button>`
  });
  $('#openShiftGo').addEventListener('click', async () => {
    try {
      const res = await api('/api/shift/open', {
        method: 'POST',
        body: { opening_float: Number($('#floatInput').value) || 0 }
      });
      state.shift = res.shift;
      closeModal();
      renderCart();
      toast('Shift opened. Good selling.', 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  });
}

async function showShiftPanel() {
  if (!state.shift) { openShiftModal(); return; }
  let data;
  try { data = await api('/api/shift/current'); } catch (e) { toast(e.message, 'bad'); return; }
  if (!data.shift) { state.shift = null; openShiftModal(); return; }
  const s = data.shift;
  const t = data.totals || { orders: 0, sales: 0, cash: 0 };
  const expected = Math.round((s.opening_float + t.cash) * 100) / 100;

  const body = `
    <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr);margin-bottom:14px">
      <div class="kpi"><div class="k-label">Orders</div><div class="k-value">${t.orders}</div></div>
      <div class="kpi accent"><div class="k-label">Sales</div><div class="k-value">${money(t.sales)}</div></div>
      <div class="kpi"><div class="k-label">Cash sales</div><div class="k-value">${money(t.cash)}</div></div>
      <div class="kpi"><div class="k-label">Opening float</div><div class="k-value">${money(s.opening_float)}</div></div>
    </div>
    <div class="field">
      <label>Counted cash in drawer</label>
      <input class="input mono" id="countedInput" type="number" min="0" step="0.5" value="${expected.toFixed(2)}" />
    </div>
    <div class="field" style="margin-top:12px">
      <label>Notes (optional)</label>
      <input class="input" id="closeNotes" placeholder="e.g. short by $2 — pending investigation" />
    </div>
    <div style="display:flex;justify-content:space-between;padding:14px 0 0;font-size:13px;color:var(--text-dim)">
      <span>Expected in drawer</span><span class="mono" style="color:#ffc07a">${money(expected)}</span>
    </div>
    <div id="variancePreview" style="display:flex;justify-content:space-between;padding:6px 0 0;font-size:13px;color:var(--text-dim)">
      <span>Variance</span><span class="mono" id="varianceValue">$0.00</span>
    </div>`;

  openModal({
    title: 'Shift in progress',
    subtitle: `Opened ${new Date(s.opened_at).toLocaleString('en-GB')}`,
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Keep selling</button>
      <button class="btn btn-danger" id="closeShiftGo">Close &amp; cash up</button>`
  });

  const counted = $('#countedInput');
  const updateVar = () => {
    const v = Math.round(((Number(counted.value) || 0) - expected) * 100) / 100;
    const el = $('#varianceValue');
    el.textContent = (v > 0 ? '+' : '') + v.toFixed(2);
    el.style.color = v === 0 ? '#7ee2a8' : (v > 0 ? '#9adcff' : '#ffa3a3');
  };
  counted.addEventListener('input', updateVar);
  updateVar();

  $('#closeShiftGo').addEventListener('click', async () => {
    try {
      const res = await api('/api/shift/close', {
        method: 'POST',
        body: { counted_cash: Number(counted.value) || 0, notes: $('#closeNotes').value }
      });
      state.shift = null;
      closeModal();
      renderCart();
      const v = res.variance;
      toast(`Shift closed. Variance ${v > 0 ? '+' : ''}${money(v)}`, v === 0 ? 'ok' : 'warn', 5000);
      setTimeout(() => openShiftModal(), 700);
    } catch (e) { toast(e.message, 'bad'); }
  });
}

/* ------------------------------ payment --------------------------------- */

function openPaymentModal() {
  if (!state.cart.size) return;
  if (!state.shift) { openShiftModal(); return; }
  const t = cartTotals();
  state.payMethod = 'cash';
  state.tendered = t.total;

  const quick = [t.total, 5, 10, 20, 50, 100].filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);

  const body = `
    <div class="pay-total">
      <div class="pt-label">Amount due</div>
      <div class="pt-value">${money(t.total)}</div>
    </div>
    <div class="method-grid" id="methodGrid">
      <button class="method-opt active" data-m="cash"><span class="mo-icon">💵</span>Cash</button>
      <button class="method-opt" data-m="card"><span class="mo-icon">💳</span>Card</button>
      <button class="method-opt" data-m="mobile"><span class="mo-icon">📱</span>Mobile</button>
      <button class="method-opt" data-m="voucher"><span class="mo-icon">🎟️</span>Voucher</button>
    </div>
    <div id="cashSection">
      <div class="field">
        <label>Cash tendered</label>
        <input class="input mono" id="tenderedInput" type="number" min="0" step="0.5" value="${t.total.toFixed(2)}" />
      </div>
      <div class="quick-cash" id="quickCash">
        ${quick.map((v) => `<button data-v="${v}">${money(v)}</button>`).join('')}
      </div>
      <div class="change-box">
        <span class="cb-label">Change due</span>
        <span class="cb-value" id="changeValue">$0.00</span>
      </div>
    </div>`;

  openModal({
    title: 'Take payment',
    subtitle: `${state.cart.size} line(s) · ${state.user.full_name}`,
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="confirmPay">Complete sale</button>`
  });

  const updateChange = () => {
    const due = t.total;
    const given = Number($('#tenderedInput').value) || 0;
    const change = Math.max(0, Math.round((given - due) * 100) / 100);
    $('#changeValue').textContent = money(change);
    $('#confirmPay').disabled = state.payMethod === 'cash' && given < due;
  };
  $('#tenderedInput').addEventListener('input', updateChange);
  $$('#quickCash button').forEach((b) => b.addEventListener('click', () => {
    $('#tenderedInput').value = Number(b.dataset.v).toFixed(2);
    updateChange();
  }));

  $$('#methodGrid .method-opt').forEach((b) => b.addEventListener('click', () => {
    state.payMethod = b.dataset.m;
    $$('#methodGrid .method-opt').forEach((x) => x.classList.toggle('active', x === b));
    $('#cashSection').classList.toggle('hidden', state.payMethod !== 'cash');
    updateChange();
  }));

  updateChange();
  $('#confirmPay').addEventListener('click', completeSale);
}

async function completeSale() {
  const t = cartTotals();
  const items = Array.from(state.cart.values()).map((l) => ({ id: l.item.id, qty: l.qty }));
  const payload = {
    items,
    discount: t.discount,
    payment_method: state.payMethod
  };
  if (state.payMethod === 'cash') payload.tendered = Number($('#tenderedInput').value) || t.total;

  const btn = $('#confirmPay');
  btn.disabled = true;
  btn.textContent = 'Processing…';
  try {
    const res = await api('/api/orders', { method: 'POST', body: payload });
    state.cart.clear();
    state.discount = 0;
    $('#discountInput').value = '';
    renderMenu();
    renderCart();
    showReceipt(res);
  } catch (e) {
    toast(e.message, 'bad', 4500);
    btn.disabled = false;
    btn.textContent = 'Complete sale';
  }
}

function showReceipt(res) {
  const o = res.order;
  const change = o.change_due || 0;
  const body = `
    <div class="receipt-success">
      <div class="rs-check">✓</div>
      <div class="rs-title">Sale complete</div>
      <div class="rs-ref">${esc(o.ref)}</div>
      ${o.payment_method === 'cash'
        ? `<div class="rs-change">${money(change)}</div><div style="font-size:12px;color:var(--text-faint)">change due</div>`
        : `<div style="margin-top:18px" class="pill info">${esc(o.payment_method)} · ${money(o.total)}</div>`}
    </div>
    <div style="margin-top:22px;border-top:1px dashed var(--line);padding-top:14px">
      ${res.items.map((i) => `
        <div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0">
          <span>${i.qty} × ${esc(i.name)}</span>
          <span class="mono">${money(i.line_total)}</span>
        </div>`).join('')}
      ${o.discount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0;color:#7ee2a8">
          <span>Discount</span><span class="mono">−${money(o.discount)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;padding:10px 0 0;border-top:1px solid var(--line);margin-top:8px">
        <span>Total</span><span class="mono" style="color:#ffc07a">${money(o.total)}</span>
      </div>
    </div>`;

  openModal({
    title: 'Receipt',
    subtitle: new Date(o.created_at).toLocaleString('en-GB'),
    body,
    footer: `<button class="btn btn-primary btn-block" data-close>New sale</button>`
  });
}

/* ------------------------------- modal ---------------------------------- */

function openModal({ title, subtitle, body, footer }) {
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal">
        <div class="modal-head">
          <div>
            <h2>${title}</h2>
            ${subtitle ? `<p>${subtitle}</p>` : ''}
          </div>
          <button class="modal-close" data-close>✕</button>
        </div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot">${footer || ''}</div>
      </div>
    </div>`;
  $$('[data-close]', root).forEach((b) => b.addEventListener('click', closeModal));
  const bd = $('#modalBackdrop');
  bd.addEventListener('click', (e) => { if (e.target === bd) closeModal(); });
}

function closeModal() { $('#modalRoot').innerHTML = ''; }

/* ============================ BACK OFFICE =============================== */

async function enterBackoffice() {
  show('backoffice');
  const me = await api('/api/me');
  state.user = me.user;
  $('#boUserName').textContent = me.user.full_name;
  $('#boUserRole').textContent = me.user.role;
  $('#boAvatar').textContent = initials(me.user.full_name);

  if (!$('#boDate').value) {
    const today = new Date();
    const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    $('#boDate').value = iso;
  }
  state.boDate = $('#boDate').value;

  $$('.bo-nav-item').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view;
    $$('.bo-nav-item').forEach((x) => x.classList.toggle('active', x === b));
    renderBackoffice();
  }));

  await renderBackoffice();
}

async function renderBackoffice() {
  const content = $('#boContent');
  const titles = {
    dashboard: ['Dashboard', 'Group performance for the selected day'],
    orders: ['Sales', 'Every transaction, across every premises'],
    shifts: ['Shifts & cash-up', 'Float, expected cash and variance per shift'],
    premises: ['Premises', 'All stores on the platform'],
    staff: ['Staff', 'Operators, managers and administrators'],
    audit: ['Audit trail', 'Every sensitive action is logged']
  };
  const [title, sub] = titles[state.view] || titles.dashboard;
  $('#boTitle').textContent = title;
  $('#boSubtitle').textContent = sub;

  content.innerHTML = '<div class="empty-state">Loading…</div>';
  try {
    if (state.view === 'dashboard') await viewDashboard(content);
    else if (state.view === 'orders') await viewOrders(content);
    else if (state.view === 'shifts') await viewShifts(content);
    else if (state.view === 'premises') await viewPremises(content);
    else if (state.view === 'staff') await viewStaff(content);
    else if (state.view === 'audit') await viewAudit(content);
  } catch (e) {
    content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
  }
}

async function viewDashboard(content) {
  const date = state.boDate;
  const [data, series] = await Promise.all([
    api('/api/backoffice/overview?date=' + encodeURIComponent(date)),
    api('/api/backoffice/series?days=14')
  ]);

  const maxHour = Math.max(1, ...data.byHour.map((h) => h.sales));
  const hours = Array.from({ length: 24 }, (_, h) => {
    const row = data.byHour.find((x) => x.hour === h);
    return { h, sales: row ? row.sales : 0, orders: row ? row.orders : 0 };
  });

  const methodTotal = data.byMethod.reduce((a, b) => a + b.sales, 0) || 1;
  const maxItem = Math.max(1, ...data.topItems.map((i) => i.qty));
  const maxSeries = Math.max(1, ...series.map((s) => s.sales));

  content.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi accent">
        <div class="k-label">Gross sales</div>
        <div class="k-value">${money(data.totals.sales)}</div>
        <div class="k-foot">${data.totals.orders} paid transactions</div>
      </div>
      <div class="kpi">
        <div class="k-label">Average ticket</div>
        <div class="k-value">${money(data.totals.avg_ticket)}</div>
        <div class="k-foot">per transaction</div>
      </div>
      <div class="kpi">
        <div class="k-label">Discounts given</div>
        <div class="k-value">${money(data.totals.discounts)}</div>
        <div class="k-foot">${data.totals.sales ? ((data.totals.discounts / (data.totals.sales + data.totals.discounts)) * 100).toFixed(1) : '0.0'}% of gross</div>
      </div>
      <div class="kpi">
        <div class="k-label">Active tills</div>
        <div class="k-value">${data.premises.reduce((a, p) => a + (p.open_shifts || 0), 0)}</div>
        <div class="k-foot">open shifts right now</div>
      </div>
    </div>

    <div class="two-col">
      <div>
        <div class="panel">
          <div class="panel-head">
            <h2>Sales by hour</h2>
            <span class="ph-sub">${esc(date)}</span>
          </div>
          <div class="panel-body">
            <div class="hour-chart">
              ${hours.map((x) => `
                <div class="hour-bar" title="${x.h}:00 — ${money(x.sales)} (${x.orders} orders)">
                  <div class="hb-fill" style="height:${Math.max(1, (x.sales / maxHour) * 100)}%"></div>
                  ${x.h % 3 === 0 ? `<div class="hb-label">${x.h}</div>` : '<div class="hb-label">&nbsp;</div>'}
                </div>`).join('')}
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>Premises performance</h2>
            <span class="ph-sub">${data.premises.length} stores</span>
          </div>
          <div class="panel-body tight">
            <div class="table-wrap">
              <table class="data">
                <thead><tr>
                  <th>Premises</th><th>Brand</th><th class="num">Orders</th>
                  <th class="num">Sales</th><th class="num">Tills</th>
                </tr></thead>
                <tbody>
                  ${data.premises.map((p) => `
                    <tr>
                      <td>
                        <div style="font-weight:600">${esc(p.name)}</div>
                        <div class="mono" style="font-size:11px;color:var(--text-faint)">${esc(p.code)}</div>
                      </td>
                      <td style="color:var(--text-dim)">${esc(p.brand)}</td>
                      <td class="num">${p.orders}</td>
                      <td class="num" style="color:#ffc07a;font-weight:700">${money(p.sales)}</td>
                      <td class="num">${p.open_shifts || 0}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div>
        <div class="panel">
          <div class="panel-head"><h2>Payment mix</h2></div>
          <div class="panel-body">
            ${data.byMethod.length ? data.byMethod.map((m) => `
              <div class="bar-row" style="margin-bottom:10px">
                <span class="br-name" style="text-transform:capitalize">${esc(m.payment_method)}</span>
                <span class="br-val">${money(m.sales)}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${(m.sales / methodTotal) * 100}%"></div></div>
              </div>`).join('') : '<div class="empty-state">No sales yet.</div>'}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Top sellers</h2><span class="ph-sub">by units</span></div>
          <div class="panel-body">
            ${data.topItems.length ? data.topItems.map((i) => `
              <div class="bar-row" style="margin-bottom:9px">
                <span class="br-name">${esc(i.name)}</span>
                <span class="br-val">${i.qty}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${(i.qty / maxItem) * 100}%"></div></div>
              </div>`).join('') : '<div class="empty-state">No items sold.</div>'}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>Last 14 days</h2></div>
          <div class="panel-body">
            <div class="hour-chart" style="height:110px">
              ${series.map((s) => `
                <div class="hour-bar" title="${s.biz_date} — ${money(s.sales)}">
                  <div class="hb-fill" style="height:${Math.max(2, (s.sales / maxSeries) * 100)}%"></div>
                  <div class="hb-label">${s.biz_date.slice(8)}</div>
                </div>`).join('')}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Recent transactions</h2><span class="ph-sub">latest 25</span></div>
      <div class="panel-body tight">
        ${data.recent.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Ref</th><th>Time</th><th>Premises</th><th>Operator</th>
            <th>Method</th><th class="num">Total</th></tr></thead>
          <tbody>${data.recent.map((o) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(o.ref)}</td>
              <td style="color:var(--text-dim)">${new Date(o.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
              <td>${esc(o.premises)}</td>
              <td style="color:var(--text-dim)">${esc(o.operator)}</td>
              <td><span class="pill ${o.status === 'void' ? 'bad' : 'info'}">${esc(o.status === 'void' ? 'void' : o.payment_method)}</span></td>
              <td class="num" style="font-weight:700">${money(o.total)}</td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No transactions on this date.</div>'}
      </div>
    </div>`;
}

async function viewOrders(content) {
  const rows = await api('/api/backoffice/orders?date=' + encodeURIComponent(state.boDate));
  const isAdmin = state.user.role === 'admin' || state.user.role === 'manager';
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h2>Transactions · ${esc(state.boDate)}</h2>
        <span class="ph-sub">${rows.length} record(s)</span>
      </div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Ref</th><th>Time</th><th>Premises</th><th>Operator</th>
            <th>Method</th><th class="num">Subtotal</th><th class="num">Discount</th>
            <th class="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows.map((o) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(o.ref)}</td>
              <td style="color:var(--text-dim)">${new Date(o.created_at).toLocaleTimeString('en-GB')}</td>
              <td>${esc(o.premises)}</td>
              <td style="color:var(--text-dim)">${esc(o.operator)}</td>
              <td style="text-transform:capitalize;color:var(--text-dim)">${esc(o.payment_method)}</td>
              <td class="num">${money(o.subtotal)}</td>
              <td class="num">${o.discount ? money(o.discount) : '—'}</td>
              <td class="num" style="font-weight:700;color:#ffc07a">${money(o.total)}</td>
              <td><span class="pill ${o.status === 'void' ? 'bad' : 'ok'}">${esc(o.status)}</span></td>
              <td>${isAdmin && o.status !== 'void'
                ? `<button class="btn btn-danger btn-sm" data-void="${o.id}">Void</button>` : ''}</td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No transactions for this date.</div>'}
      </div>
    </div>`;

  $$('[data-void]', content).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Void this transaction? This is written to the audit trail.')) return;
    try {
      await api(`/api/backoffice/orders/${b.dataset.void}/void`, { method: 'POST' });
      toast('Transaction voided', 'warn');
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad'); }
  }));
}

async function viewShifts(content) {
  const data = await api('/api/backoffice/overview?date=' + encodeURIComponent(state.boDate));
  const rows = data.shifts;
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h2>Shifts · ${esc(state.boDate)}</h2>
        <span class="ph-sub">${rows.length} shift(s)</span>
      </div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Premises</th><th>Operator</th><th>Opened</th><th>Closed</th>
            <th class="num">Float</th><th class="num">Expected</th><th class="num">Counted</th>
            <th class="num">Variance</th><th>Status</th></tr></thead>
          <tbody>${rows.map((s) => {
            const v = s.variance;
            const cls = v == null ? '' : (Math.abs(v) < 0.01 ? 'ok' : (v < 0 ? 'bad' : 'warn'));
            return `<tr>
              <td>${esc(s.premises)}</td>
              <td style="color:var(--text-dim)">${esc(s.operator)}</td>
              <td style="color:var(--text-dim)">${new Date(s.opened_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
              <td style="color:var(--text-dim)">${s.closed_at ? new Date(s.closed_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
              <td class="num">${money(s.opening_float)}</td>
              <td class="num">${s.expected_cash == null ? '—' : money(s.expected_cash)}</td>
              <td class="num">${s.counted_cash == null ? '—' : money(s.counted_cash)}</td>
              <td class="num">${v == null ? '—' : `<span class="pill ${cls}">${v > 0 ? '+' : ''}${money(v)}</span>`}</td>
              <td><span class="pill ${s.status === 'open' ? 'info' : 'ok'}">${esc(s.status)}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No shifts recorded for this date.</div>'}
      </div>
    </div>`;
}

async function viewPremises(content) {
  const data = await api('/api/backoffice/overview?date=' + encodeURIComponent(state.boDate));
  const isAdmin = state.user.role === 'admin';
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head"><h2>All premises</h2><span class="ph-sub">${data.premises.length} stores</span></div>
      <div class="panel-body tight">
        <table class="data">
          <thead><tr><th>Code</th><th>Premises</th><th>Brand</th><th>City</th>
            <th class="num">Sales today</th><th>Status</th><th></th></tr></thead>
          <tbody>${data.premises.map((p) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(p.code)}</td>
              <td style="font-weight:600">${esc(p.name)}</td>
              <td style="color:var(--text-dim)">${esc(p.brand)}</td>
              <td style="color:var(--text-dim)">${esc(p.city || '—')}</td>
              <td class="num" style="color:#ffc07a">${money(p.sales)}</td>
              <td><span class="pill ${p.active ? 'ok' : 'bad'}">${p.active ? 'active' : 'inactive'}</span></td>
              <td>${isAdmin ? `<button class="btn btn-ghost btn-sm" data-toggle="${p.id}">${p.active ? 'Disable' : 'Enable'}</button>` : ''}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;
  $$('[data-toggle]', content).forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(`/api/backoffice/premises/${b.dataset.toggle}/toggle`, { method: 'POST' });
      toast('Premises updated', 'ok');
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad'); }
  }));
}

async function viewStaff(content) {
  const rows = await api('/api/backoffice/staff');
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head"><h2>Staff directory</h2><span class="ph-sub">${rows.length} accounts</span></div>
      <div class="panel-body tight">
        <table class="data">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Premises</th><th>Status</th></tr></thead>
          <tbody>${rows.map((u) => `
            <tr>
              <td style="font-weight:600">${esc(u.full_name)}</td>
              <td class="mono" style="font-size:12px;color:var(--text-dim)">${esc(u.username)}</td>
              <td><span class="pill ${u.role === 'admin' ? 'warn' : u.role === 'manager' ? 'info' : ''}">${esc(u.role)}</span></td>
              <td style="color:var(--text-dim)">${esc(u.premises || 'All premises')}</td>
              <td><span class="pill ${u.active ? 'ok' : 'bad'}">${u.active ? 'active' : 'disabled'}</span></td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;
}

async function viewAudit(content) {
  const rows = await api('/api/backoffice/audit');
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head"><h2>Audit trail</h2><span class="ph-sub">latest 200 events</span></div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th>
            <th>Premises</th><th class="num">Amount</th></tr></thead>
          <tbody>${rows.map((a) => `
            <tr>
              <td style="color:var(--text-dim);white-space:nowrap">${new Date(a.at).toLocaleString('en-GB')}</td>
              <td class="mono" style="font-size:12px">${esc(a.username || '—')}</td>
              <td><span class="pill ${a.action.includes('FAIL') || a.action === 'VOID' ? 'bad' : a.action.includes('LOGIN') ? 'info' : ''}">${esc(a.action)}</span></td>
              <td style="color:var(--text-dim)">${esc(a.detail || '')}</td>
              <td style="color:var(--text-faint)">${esc(a.premises || '—')}</td>
              <td class="num">${a.amount == null ? '—' : money(a.amount)}</td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No audit events yet.</div>'}
      </div>
    </div>`;
}

/* ============================== BOOT ==================================== */

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  state.user = null;
  state.cart.clear();
  state.shift = null;
  if (startClock._t) clearInterval(startClock._t);
  closeModal();
  await initLogin();
}

async function boot() {
  buildKeypad();
  installSecretEntry();

  $('#backToPremises').addEventListener('click', () => setLoginStep('premises'));
  $('#backToOperators').addEventListener('click', () => setLoginStep('operator'));
  $('#tillLogout').addEventListener('click', logout);
  $('#boLogout').addEventListener('click', logout);
  $('#shiftBtn').addEventListener('click', showShiftPanel);
  $('#clearCart').addEventListener('click', () => {
    state.cart.clear(); state.discount = 0; $('#discountInput').value = '';
    renderMenu(); renderCart();
  });
  $('#applyDiscount').addEventListener('click', () => {
    const v = Number($('#discountInput').value) || 0;
    state.discount = Math.max(0, v);
    renderCart();
  });
  $('#payBtn').addEventListener('click', openPaymentModal);
  $('#boRefresh').addEventListener('click', renderBackoffice);
  $('#boDate').addEventListener('change', () => {
    state.boDate = $('#boDate').value;
    renderBackoffice();
  });
  $('#boExport').addEventListener('click', () => {
    window.location.href = '/api/backoffice/export.csv?date=' + encodeURIComponent(state.boDate || '');
  });

  try {
    const me = await api('/api/me');
    if (me.user) {
      state.user = me.user;
      if (me.user.role === 'operator') await enterTill();
      else await enterBackoffice();
    } else {
      await initLogin();
    }
  } catch (e) {
    await initLogin();
  }

  const bootEl = $('#boot');
  bootEl.style.opacity = '0';
  setTimeout(() => bootEl.remove(), 360);
}

document.addEventListener('DOMContentLoaded', boot);
