/* ==========================================================================
   TIL — Till Operator System · front-end application (v2)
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
  const method = String((opts && opts.method) || 'GET').toUpperCase();
  const cfg = { credentials: 'same-origin', headers: {}, ...opts };
  if (cfg.body && typeof cfg.body !== 'string') {
    cfg.headers['Content-Type'] = 'application/json';
    cfg.body = JSON.stringify(cfg.body);
  }
  const off = window.TILOffline;
  if (method !== 'GET' && off && off.isBrowserOffline()) {
    const err = new Error('You are offline — changes are disabled until you reconnect');
    err.status = 0; err.network = true;
    throw err;
  }
  let res;
  try {
    res = await fetch(path, cfg);
  } catch (e) {
    if (off) {
      if (method === 'GET') {
        const cached = off.cachedGet(path);
        if (cached !== null) { off.noteOffline(); return cached; }
      }
      off.noteOffline();
    }
    const err = new Error('No connection — ' + (method === 'GET' ? 'no cached copy available yet' : 'changes are disabled until you reconnect'));
    err.status = 0; err.network = true;
    throw err;
  }
  const fromSwCache = res.headers.get('X-TIL-Offline') === '1';
  if (off) {
    if (fromSwCache) off.noteOffline();
    else if (navigator.onLine) off.noteOnline();
  }
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  if (method === 'GET' && off && !fromSwCache) {
    off.cacheGet(path, data);
    if (path === '/api/me' && data && data.user) off.saveSession(data);
    if (path.startsWith('/api/customers') && Array.isArray(data)) off.rememberCustomers(data);
    else if (path.startsWith('/api/customers/lookup') && data && data.id) off.rememberCustomer(data);
  }
  return data;
}

/* ------------------------------- themes --------------------------------- */

const THEMES = [
  { id: 'midnight', name: 'Midnight', swatch: '#ff7a18' },
  { id: 'daylight', name: 'Daylight', swatch: '#eef2f8' },
  { id: 'slate',    name: 'Slate',    swatch: '#5b8def' },
  { id: 'ember',    name: 'Ember',    swatch: '#e0453a' },
  { id: 'mint',     name: 'Mint',     swatch: '#2fbf8f' }
];

try {
  const saved = localStorage.getItem('til-theme');
  if (saved && THEMES.some((t) => t.id === saved)) {
    document.documentElement.dataset.theme = saved;
  }
} catch (e) { /* private mode */ }

function applyTheme(name) {
  if (!THEMES.some((t) => t.id === name)) name = 'midnight';
  document.documentElement.dataset.theme = name;
  try { localStorage.setItem('til-theme', name); } catch (e) { /* ignore */ }
  $$('.theme-opt[data-theme]').forEach((b) => b.classList.toggle('active', b.dataset.theme === name));
}

async function setTheme(name) {
  applyTheme(name);
  if (!state.user) return;
  try {
    await api('/api/me/theme', { method: 'PATCH', body: { theme: name } });
    state.user.theme = name;
    toast(`Theme: ${THEMES.find((t) => t.id === name).name}`, 'ok', 1800);
  } catch (e) { toast(e.message, 'bad'); }
}

function themePickerHTML() {
  return `<div class="theme-wrap">
    <button class="theme-btn" type="button" data-theme-btn title="Change theme">◐ Theme</button>
    <div class="theme-menu hidden" data-theme-menu>
      ${THEMES.map((t) => `<button class="theme-opt" type="button" data-theme="${t.id}">
        <span class="theme-swatch" style="background:${t.swatch}"></span>${t.name}</button>`).join('')}
    </div>
  </div>`;
}

function mountThemePickers() {
  $$('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = btn.parentElement.querySelector('[data-theme-menu]');
      const isOpen = !menu.classList.contains('hidden');
      $$('[data-theme-menu]').forEach((m) => m.classList.add('hidden'));
      menu.classList.toggle('hidden', isOpen);
    });
  });
  $$('[data-theme]').forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      setTheme(opt.dataset.theme);
      $$('[data-theme-menu]').forEach((m) => m.classList.add('hidden'));
    });
  });
  document.addEventListener('click', () => {
    $$('[data-theme-menu]').forEach((m) => m.classList.add('hidden'));
  });
  applyTheme(document.documentElement.dataset.theme || 'midnight');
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
  view: 'dashboard',
  boDate: null,
  premisesList: [],
  brands: [],
  selectedPremises: null,
  selectedStaff: null,
  loginMode: 'operator',
  pin: '',
  kitchenRows: [],
  kitchenTimer: null,
  menuPremisesId: null
};

/* ------------------------------ screens --------------------------------- */

function show(id) {
  ['login', 'till', 'kitchen', 'backoffice'].forEach((s) => {
    const el = document.getElementById(s);
    if (el) el.classList.toggle('hidden', s !== id);
  });
}

/* ============================== LOGIN =================================== */

async function initLogin() {
  show('login');
  setLoginStep('premises');
  state.selectedPremises = null;
  state.selectedStaff = null;
  state.pin = '';
  const grid = $('#premisesGrid');
  grid.innerHTML = '<div class="empty-state">Loading premises…</div>';
  // Brand chips come from the brands an administrator has written.
  api('/api/brands').then((bs) => {
    const wrap = $('#brandChips');
    if (wrap) {
      wrap.innerHTML = bs.map((b) => `<span class="brand-chip" style="border-color:${esc(b.color)}66"><i class="brand-dot" style="background:${esc(b.color)}"></i>${esc(b.name)}</span>`).join('');
    }
  }).catch(() => {});
  try {
    const list = await api('/api/premises');
    state.premisesList = list;
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="es-icon">⌂</div>
          <div class="es-title">No premises set up yet</div>
          An administrator must create the first premises in the back office
          before anyone can sign in.
        </div>`;
      return;
    }
    grid.innerHTML = list.map((p) => `
      <button class="premises-opt" data-id="${p.id}">
        <span class="po-code">${esc(p.code)}</span>
        <span style="flex:1">
          <span class="po-name" style="display:block">${esc(p.name)}</span>
          <span class="po-meta"><i class="brand-dot" style="background:${esc(p.brand_color || 'var(--accent)')}"></i>${esc(p.brand)} · ${esc(p.city || '')}</span>
        </span>
        <span style="color:var(--text-faint)">›</span>
      </button>`).join('');
    $$('.premises-opt', grid).forEach((btn) => {
      btn.addEventListener('click', () => selectPremises(Number(btn.dataset.id)));
    });
  } catch (e) {
    const off = window.TILOffline && window.TILOffline.isNetworkError(e);
    grid.innerHTML = off
      ? `<div class="empty-state"><div class="es-title">You are offline</div>
         No cached session on this device. Reconnect to sign in — a device that is already signed in can reopen the till offline.</div>`
      : `<div class="empty-state">Could not load premises: ${esc(e.message)}</div>`;
  }
}

function setLoginMode(mode) {
  state.loginMode = mode;
  $$('#loginTabs .login-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
  const isKitchen = mode === 'kitchen';
  $('#premisesSub').textContent = isKitchen
    ? 'Choose the store whose kitchen you are working.'
    : 'Choose the store you are operating the till for.';
  if (state.selectedPremises) {
    loadStaff();
    setLoginStep('staff');
  } else {
    setLoginStep('premises');
  }
}

function setLoginStep(step) {
  $('#stepPremises').classList.toggle('hidden', step !== 'premises');
  $('#stepStaff').classList.toggle('hidden', step !== 'staff');
  $('#stepPin').classList.toggle('hidden', step !== 'pin');
}

async function selectPremises(id) {
  const p = state.premisesList.find((x) => x.id === id);
  if (!p) return;
  state.selectedPremises = p;
  await loadStaff();
  setLoginStep('staff');
}

async function loadStaff() {
  const p = state.selectedPremises;
  const grid = $('#staffGrid');
  const isKitchen = state.loginMode === 'kitchen';
  $('#staffTitle').textContent = isKitchen ? 'Who is on the line?' : 'Who is on the till?';
  $('#staffSub').textContent = isKitchen
    ? `Select your name at ${p.name}.`
    : `Select your name at ${p.name}.`;
  grid.innerHTML = '<div class="empty-state">Loading…</div>';
  try {
    const list = await api(
      `/api/staff?premises_id=${p.id}&role=${isKitchen ? 'kitchen' : 'operator'}`
    );
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div class="es-icon">☺</div>
          <div class="es-title">No ${isKitchen ? 'kitchen' : 'till'} accounts here</div>
          Ask a manager to create one for ${esc(p.name)}.
        </div>`;
      return;
    }
    grid.innerHTML = list.map((u) => `
      <button class="operator-opt" data-user="${esc(u.username)}">
        <div class="oo-avatar">${esc(initials(u.full_name))}</div>
        <div style="min-width:0">
          <div class="oo-name">${esc(u.full_name)}</div>
          <div class="oo-user">${esc(u.username)}</div>
        </div>
      </button>`).join('');
    $$('.operator-opt', grid).forEach((btn) => {
      btn.addEventListener('click', () => {
        const staff = list.find((x) => x.username === btn.dataset.user);
        startPin(staff);
      });
    });
  } catch (e) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${esc(e.message)}</div>`;
  }
}

function startPin(staff) {
  state.selectedStaff = staff;
  state.pin = '';
  $('#pinTitle').textContent = `Hi ${String(staff.full_name).split(' ')[0]}`;
  $('#pinSub').textContent = state.loginMode === 'kitchen'
    ? 'Enter your kitchen PIN'
    : 'Enter your till PIN';
  $('#pinError').classList.add('hidden');
  renderPinDots();
  setLoginStep('pin');
}

function renderPinDots(error = false) {
  const wrap = $('#pinDots');
  const n = Math.max(4, state.pin.length);
  wrap.innerHTML = Array.from({ length: n }, (_, i) =>
    `<div class="pin-dot ${i < state.pin.length ? 'filled' : ''} ${error ? 'error' : ''}"></div>`
  ).join('');
}

function buildKeypad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'];
  $('#keypad').innerHTML = keys.map((k) => {
    const fn = k === '⌫' || k === '✓';
    return `<button class="key ${fn ? 'fn' : ''}" data-k="${k}">${k}</button>`;
  }).join('');
  $$('#keypad .key').forEach((b) => b.addEventListener('click', () => onKey(b.dataset.k)));
}

function onKey(k) {
  if (k === '⌫') {
    state.pin = state.pin.slice(0, -1);
    renderPinDots();
    return;
  }
  if (k === '✓') { submitPin(); return; }
  if (state.pin.length >= 12) return;
  state.pin += k;
  renderPinDots();
  if (state.pin.length === 4) {
    // 4-digit PINs are the norm — submit without an extra tap.
    setTimeout(() => { if (state.pin.length === 4) submitPin(); }, 140);
  }
}

async function submitPin() {
  if (!state.pin || !state.selectedStaff) return;
  const errBox = $('#pinError');
  errBox.classList.add('hidden');
  try {
    const res = await api('/api/login', {
      method: 'POST',
      body: {
        mode: state.loginMode,
        username: state.selectedStaff.username,
        secret: state.pin,
        premises_id: state.selectedPremises.id
      }
    });
    state.user = res.user;
    applyTheme(res.user.theme || 'midnight');
    state.pin = '';
    if (res.user.role === 'kitchen') await enterKitchen();
    else await enterTill();
  } catch (e) {
    errBox.textContent = e.message;
    errBox.classList.remove('hidden');
    state.pin = '';
    renderPinDots(true);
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
    applyTheme(res.user.theme || 'midnight');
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
  let me;
  try {
    me = await api('/api/me');
  } catch (e) {
    const s = window.TILOffline && window.TILOffline.isNetworkError(e) && window.TILOffline.getSession();
    if (s && s.user) me = { user: s.user, premises: s.premises, shift: s.shift };
    else throw e;
  }
  state.user = me.user;
  state.premises = me.premises;
  state.shift = me.shift;
  if (window.TILOffline) window.TILOffline.saveSession(me);

  $('#tillPremisesName').textContent = me.premises ? me.premises.name : '—';
  $('#tillPremisesCode').textContent = me.premises ? me.premises.code : '—';
  $('#tillUserName').textContent = me.user.full_name;
  $('#tillUserRole').textContent = me.user.role;
  $('#tillAvatar').textContent = initials(me.user.full_name);

  try {
    state.menu = await api('/api/menu');
  } catch (e) {
    const cached = window.TILOffline && window.TILOffline.isNetworkError(e) && window.TILOffline.cachedGet('/api/menu');
    if (cached) state.menu = cached;
    else if (window.TILOffline && window.TILOffline.isNetworkError(e) && state.menu.length) { /* keep in-memory menu */ }
    else throw e;
  }
  state.cart.clear();
  state.discount = 0;
  state.activeCat = 'All';
  $('#discountInput').value = '';

  buildCategories();
  renderMenu();
  renderCart();
  startClock();

  if (!state.menu.length) {
    toast('This premises has no menu items yet — ask a manager.', 'warn', 5000);
  }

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
    const t = now.toLocaleTimeString('en-GB', { hour12: false });
    const a = $('#tillClock'); if (a) a.textContent = t;
    const b = $('#kClock'); if (b) b.textContent = t;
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
    return `<button class="menu-card${m.sold_out ? ' sold-out' : ''}" data-id="${m.id}">
      ${m.sold_out ? '<span class="mc-sold">SOLD OUT</span>' : ''}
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
  if (item.sold_out) { toast(item.name + ' is sold out', 'warn'); return; }
  const line = state.cart.get(id);
  if (line) line.qty += 1;
  else state.cart.set(id, { item, qty: 1 });
  renderMenu();
  renderCart();
}

function changeQty(id, delta) {
  const line = state.cart.get(id);
  if (!line) return;
  line.qty += delta;
  if (line.qty <= 0) state.cart.delete(id);
  renderMenu();
  renderCart();
}

function cartTotals() {
  let subtotal = 0;
  state.cart.forEach((l) => { subtotal += l.item.price * l.qty; });
  subtotal = Math.round(subtotal * 100) / 100;
  const discount = Math.min(state.discount, subtotal);
  return { subtotal, discount, total: Math.round((subtotal - discount) * 100) / 100 };
}

function renderCart() {
  const wrap = $('#cartItems');
  if (!state.cart.size) {
    wrap.innerHTML = `<div class="cart-empty">
      <div class="ce-icon">🛒</div>
      Tap a menu item to start a sale.
    </div>`;
  } else {
    wrap.innerHTML = Array.from(state.cart.values()).map((l) => `
      <div class="cart-line">
        <div style="flex:1;min-width:0">
          <div class="cl-name">${esc(l.item.name)}</div>
          <div style="font-size:11px;color:var(--text-faint)" class="mono">${money(l.item.price)} each</div>
        </div>
        <div class="cl-controls">
          <button class="qty-btn" data-minus="${l.item.id}">−</button>
          <span class="qty-val">${l.qty}</span>
          <button class="qty-btn" data-plus="${l.item.id}">+</button>
        </div>
        <div class="cl-price">${money(l.item.price * l.qty)}</div>
      </div>`).join('');
    $$('[data-plus]', wrap).forEach((b) => b.addEventListener('click', () => changeQty(Number(b.dataset.plus), 1)));
    $$('[data-minus]', wrap).forEach((b) => b.addEventListener('click', () => changeQty(Number(b.dataset.minus), -1)));
  }
  const t = cartTotals();
  $('#sumSubtotal').textContent = money(t.subtotal);
  $('#sumDiscount').textContent = money(t.discount);
  $('#sumTotal').textContent = money(t.total);
  $('#cartRef').textContent = state.cart.size ? `${state.cart.size} line(s)` : 'new sale';
  $('#payBtn').disabled = !state.cart.size;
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
    subtitle: `${state.premises ? state.premises.name : ''} · ${state.user.full_name}`,
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="openShiftGo">Open shift</button>`
  });
  $('#openShiftGo').addEventListener('click', async () => {
    const float = Number($('#floatInput').value) || 0;
    const openOffline = async () => {
      const clientUuid = window.TILOffline ? window.TILOffline.newId() : null;
      const localShift = {
        id: null, local: true, client_uuid: clientUuid,
        premises_id: state.premises ? state.premises.id : null,
        operator_id: state.user ? state.user.id : null,
        opened_at: new Date().toISOString(), biz_date: new Date().toISOString().slice(0, 10),
        opening_float: float, status: 'open', offline: true
      };
      if (window.TILOffline) {
        await window.TILOffline.queueShiftOpen({ opening_float: float, client_uuid: clientUuid });
        window.TILOffline.updateCachedShift(localShift);
      }
      state.shift = localShift;
      closeModal();
      renderCart();
      toast('Shift opened offline — will sync when online', 'warn', 4500);
    };
    if (window.TILOffline && window.TILOffline.isOffline()) return openOffline();
    try {
      const res = await api('/api/shift/open', {
        method: 'POST',
        body: { opening_float: float, client_uuid: window.TILOffline ? window.TILOffline.newId() : undefined }
      });
      state.shift = res.shift;
      if (window.TILOffline) window.TILOffline.updateCachedShift(res.shift);
      closeModal();
      renderCart();
      toast('Shift opened. Good selling.', 'ok');
    } catch (e) {
      if (window.TILOffline && window.TILOffline.isNetworkError(e)) return openOffline();
      toast(e.message, 'bad');
    }
  });
}

async function showShiftPanel() {
  if (!state.shift) { openShiftModal(); return; }
  let data;
  try { data = await api('/api/shift/current'); } catch (e) { toast(e.message, 'bad'); return; }
  if (!data.shift) { state.shift = null; openShiftModal(); return; }
  const s = data.shift;
  const t = data.totals || { orders: 0, sales: 0, cash: 0 };
  const expected = t.expected !== undefined ? t.expected : Math.round((s.opening_float + t.cash) * 100) / 100;
  const mobileExp = Number(t.mobile) || 0;
  const cardExp = Number(t.card) || 0;
  const expMap = { ZIG_CASH: (t.foreign || {}).ZIG || 0, ZAR_CASH: (t.foreign || {}).ZAR || 0, CARD_VISA: cardExp, CARD_ZIG: Number(t.cardZig) || 0, INNBUCKS: (t.wallets || {}).INNBUCKS || 0, ECOCASH: (t.wallets || {}).ECOCASH || 0, ONEMONEY: (t.wallets || {}).ONEMONEY || 0 };

  const body = `
    <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr);margin-bottom:14px">
      <div class="kpi"><div class="k-label">Orders</div><div class="k-value">${t.orders}</div></div>
      <div class="kpi accent"><div class="k-label">Sales</div><div class="k-value">${money(t.sales)}</div></div>
      <div class="kpi"><div class="k-label">Cash sales</div><div class="k-value">${money(t.cash)}</div></div>
      <div class="kpi"><div class="k-label">Opening float</div><div class="k-value">${money(s.opening_float)}</div></div>
    </div>
    <div class="field">
      <label>Counted cash in drawer (USD)</label>
      <input class="input mono" id="countedInput" type="number" min="0" step="0.5" value="${expected.toFixed(2)}" />
    </div>
    ${mobileExp > 0 ? `<div class="field" style="margin-top:12px">
      <label>Mobile money received (EcoCash etc.) - expected ${money(mobileExp)}</label>
      <input class="input mono" id="countedMobile" type="number" min="0" step="0.01" value="${mobileExp.toFixed(2)}" />
    </div>` : ''}
    <div class="field" style="margin-top:12px">
      <label>Record other money counted (leave blank if none)</label>
      <div style="font-size:12px;color:var(--text-dim);margin:2px 0 8px">Card USD and Card ZiG are counted separately. ZiG and Rand cash are counted in their own currency.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        ${[['ZIG_CASH','ZiG cash'],['ZAR_CASH','Rand (ZAR) cash'],['CARD_VISA','Visa / card (USD)'],['CARD_ZIG','Card (ZiG)'],['INNBUCKS','InnBucks'],['ECOCASH','EcoCash'],['ONEMONEY','OneMoney']].map(([k, l]) => `<label style="font-size:11px;color:var(--text-dim)">${l} - expected ${expMap[k].toFixed(2)}<input class="input mono" data-count="${k}" type="number" min="0" step="0.01" placeholder="0.00" /></label>`).join('')}
      </div>
    </div>
    <div class="field" style="margin-top:12px">
      <label>Notes (optional)</label>
      <input class="input" id="closeNotes" placeholder="e.g. short by $2 — pending investigation" />
    </div>
    <div style="display:flex;justify-content:space-between;padding:14px 0 0;font-size:13px;color:var(--text-dim)">
      <span>Expected in drawer</span><span class="mono" style="color:var(--accent-soft)">${money(expected)}</span>
    </div>
    <div style="display:flex;justify-content:space-between;padding:6px 0 0;font-size:13px;color:var(--text-dim)">
      <span>Variance</span><span class="mono" id="varianceValue">$0.00</span>
    </div>
    <div id="extraVar" style="padding:6px 0 0;font-size:12.5px;color:var(--accent-soft)"></div>`;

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
    el.style.color = v === 0 ? 'var(--ok-soft)' : (v > 0 ? 'var(--info-soft)' : 'var(--bad-soft)');
  };
  const extraVar = () => {
    const f = (v) => (v > 0 ? '+' : '') + v.toFixed(2);
    const out = [];
    document.querySelectorAll('[data-count]').forEach((i) => {
      if (i.value === '') return;
      out.push(i.dataset.count.replace('_', ' ') + ' ' + f(Number(i.value) - (expMap[i.dataset.count] || 0)));
    });
    const box = $('#extraVar'); if (box) box.innerHTML = out.join(' &nbsp;·&nbsp; ');
  };
  document.querySelectorAll('[data-count]').forEach((i) => i.addEventListener('input', extraVar));
  counted.addEventListener('input', updateVar);
  updateVar();

  $('#closeShiftGo').addEventListener('click', async () => {
    try {
      const res = await api('/api/shift/close', {
        method: 'POST',
        body: { counted_cash: Number(counted.value) || 0, notes: $('#closeNotes').value,
          counts: Object.fromEntries([...document.querySelectorAll('[data-count]')].map((i) => [i.dataset.count, i.value])),
          counted_mobile: $('#countedMobile') ? $('#countedMobile').value : undefined }
      });
      state.shift = null;
      closeModal();
      renderCart();
      const v = res.variance;
      const mv = res.mobile_variance;
      toast(`Shift closed. Cash variance ${v > 0 ? '+' : ''}${money(v)}` + (mv ? ` · Mobile ${mv > 0 ? '+' : ''}${money(mv)}` : ''), (v === 0 && !mv) ? 'ok' : 'warn', 6000);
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
    let res;
    try {
      res = await api('/api/orders', { method: 'POST', body: payload });
    } catch (e) {
      if (!(e.data && e.data.needs_pin)) throw e;
      const pin = window.prompt(e.message + '\n\nManager enter your PIN:');
      if (!pin) throw new Error('Discount not approved');
      payload.manager_pin = pin;
      res = await api('/api/orders', { method: 'POST', body: payload });
    }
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

async function showMySales() {
  let rows = [];
  try { rows = await api('/api/orders/mine'); } catch (e) { toast(e.message, 'bad'); return; }
  const body = rows.length ? rows.map((o) => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line);font-size:13px">
      <div><b class="mono">${esc(o.ref)}</b> <span style="color:var(--text-faint)">${new Date(o.created_at).toLocaleTimeString('en-GB')} · ${esc(o.payment_method)}</span>
        ${o.status === 'void' ? '<span class="pill bad">VOID</span>' : ''}</div>
      <div style="display:flex;gap:8px;align-items:center"><span class="mono">${money(o.total)}</span>
        ${o.status === 'void' ? '' : `<button class="btn btn-ghost btn-sm" data-void="${o.id}" data-ref="${esc(o.ref)}">Void</button>`}</div>
    </div>`).join('') : '<p>No sales yet today.</p>';
  openModal({ title: 'My sales today', subtitle: 'Voids need a manager PIN', body, footer: '<button class="btn btn-primary" data-close>Close</button>' });
  document.querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', async () => {
    const reason = window.prompt('Reason for voiding ' + b.dataset.ref + '?');
    if (!reason) return;
    const pin = window.prompt('Manager enter your PIN to approve:');
    if (!pin) return;
    try {
      await api('/api/orders/' + b.dataset.void + '/void', { method: 'POST', body: { reason, manager_pin: pin } });
      toast(b.dataset.ref + ' voided', 'ok');
      showMySales();
    } catch (e) { toast(e.message, 'bad', 4500); }
  }));
}

function showReceipt(res) {
  const o = res.order;
  const change = o.change_due || 0;
  const invoiceUrl = res.invoice_url || (o.invoice_token ? `/invoice/${o.invoice_token}` : null);
  const absolute = invoiceUrl ? location.origin + invoiceUrl : null;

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
      ${o.discount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0;color:var(--ok-soft)">
          <span>Discount</span><span class="mono">−${money(o.discount)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;padding:10px 0 0;border-top:1px solid var(--line);margin-top:8px">
        <span>Total</span><span class="mono" style="color:var(--accent-soft)">${money(o.total)}</span>
      </div>
    </div>
    ${absolute ? `
      <div class="field" style="margin-top:18px">
        <label>Printer link</label>
        <input class="input mono" id="invLink" readonly value="${esc(absolute)}" style="font-size:11.5px" />
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:13px">
        <input type="checkbox" id="autoPrintChk" ${localStorage.getItem('til_autoprint') === '1' ? 'checked' : ''} />
        Auto-print receipt after every sale (this till)</label>` : ''}`;

  openModal({
    title: 'Receipt',
    subtitle: new Date(o.created_at).toLocaleString('en-GB'),
    body,
    footer: absolute
      ? `<button class="btn btn-ghost" id="copyInv">Copy link</button>
         <button class="btn btn-ghost" id="printInv">Print</button>
         <button class="btn btn-primary" data-close>New sale</button>`
      : `<button class="btn btn-primary btn-block" data-close>New sale</button>`
  });

  if (absolute) {
    $('#autoPrintChk').addEventListener('change', (e) => {
      localStorage.setItem('til_autoprint', e.target.checked ? '1' : '0');
      if (e.target.checked) printFrame();
    });
    const printFrame = () => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0';
      f.src = invoiceUrl + '?auto=1';
      document.body.appendChild(f);
      setTimeout(() => f.remove(), 60000);
    };
    if (localStorage.getItem('til_autoprint') === '1') printFrame();
    $('#copyInv').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(absolute);
        toast('Printer link copied', 'ok');
      } catch (e) {
        const inp = $('#invLink');
        inp.select();
        document.execCommand('copy');
        toast('Printer link copied', 'ok');
      }
    });
    $('#printInv').addEventListener('click', () => {
      window.open(invoiceUrl + '?auto=1', '_blank', 'noopener');
    });
  }
}

/* ------------------------------- modal ---------------------------------- */

function openModal({ title, subtitle, body, footer, wide }) {
  const root = $('#modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal ${wide ? 'wide' : ''}">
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

/* ----------------------------- account ---------------------------------- */

function openAccountModal() {
  if (!state.user) return;
  const body = `
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:20px">
      <div class="u-avatar" style="width:48px;height:48px;font-size:17px">${esc(initials(state.user.full_name))}</div>
      <div>
        <div style="font-weight:750;font-size:15px">${esc(state.user.full_name)}</div>
        <div style="font-size:12px;color:var(--text-faint)" class="mono">${esc(state.user.username)} · ${esc(state.user.role)}</div>
      </div>
    </div>

    <div class="field">
      <label>Theme</label>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${THEMES.map((t) => `<button class="btn btn-ghost btn-sm" data-acct-theme="${t.id}"
          style="${t.id === state.user.theme ? 'border-color:var(--brand);color:var(--accent-soft)' : ''}">
          <span class="theme-swatch" style="background:${t.swatch};display:inline-block;margin-right:6px;vertical-align:-3px"></span>${t.name}
        </button>`).join('')}
      </div>
    </div>

    <div style="border-top:1px solid var(--line-soft);margin:20px 0 16px"></div>

    <div class="field">
      <label>Current ${state.user.role === 'operator' || state.user.role === 'kitchen' ? 'PIN' : 'password'}</label>
      <input class="input" id="acctCurrent" type="password" autocomplete="current-password" />
    </div>
    <div class="field" style="margin-top:12px">
      <label>New ${state.user.role === 'operator' || state.user.role === 'kitchen' ? 'PIN' : 'password'}</label>
      <input class="input" id="acctNew" type="password" autocomplete="new-password" />
    </div>
    <div class="field" style="margin-top:12px">
      <label>Confirm new</label>
      <input class="input" id="acctConfirm" type="password" autocomplete="new-password" />
    </div>`;

  openModal({
    title: 'My account',
    subtitle: 'Theme and sign-in secret',
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Close</button>
      <button class="btn btn-primary" id="acctSave">Change secret</button>`
  });

  $$('[data-acct-theme]').forEach((b) => b.addEventListener('click', () => {
    setTheme(b.dataset.acctTheme);
    $$('[data-acct-theme]').forEach((x) => {
      const on = x.dataset.acctTheme === b.dataset.acctTheme;
      x.style.borderColor = on ? 'var(--brand)' : '';
      x.style.color = on ? 'var(--accent-soft)' : '';
    });
  }));

  $('#acctSave').addEventListener('click', async () => {
    const cur = $('#acctCurrent').value;
    const next = $('#acctNew').value;
    const conf = $('#acctConfirm').value;
    if (!cur) return toast('Enter your current secret', 'bad');
    if (isPin && !/^\d{4}$/.test(next)) return toast('PIN must be exactly 4 digits', 'bad');
    if (next.length < 4) return toast('New secret must be at least 4 characters', 'bad');
    if (next !== conf) return toast('New secrets do not match', 'bad');
    try {
      await api('/api/me/secret', { method: 'POST', body: { current_secret: cur, new_secret: next } });
      toast('Secret updated', 'ok');
      closeModal();
    } catch (e) { toast(e.message, 'bad'); }
  });
}

/* ============================== KITCHEN ================================= */

async function enterKitchen() {
  show('kitchen');
  let me;
  try {
    me = await api('/api/me');
  } catch (e) {
    const s = window.TILOffline && window.TILOffline.isNetworkError(e) && window.TILOffline.getSession();
    if (s && s.user) me = { user: s.user, premises: s.premises, shift: s.shift };
    else throw e;
  }
  state.user = me.user;
  state.premises = me.premises;
  if (window.TILOffline) window.TILOffline.saveSession(me);

  $('#kPremisesName').textContent = me.premises ? me.premises.name : '—';
  $('#kPremisesCode').textContent = me.premises ? me.premises.code : '—';
  $('#kUserName').textContent = me.user.full_name;
  $('#kUserRole').textContent = me.user.role;
  $('#kAvatar').textContent = initials(me.user.full_name);

  startClock();
  await loadKitchen();
  if (state.kitchenTimer) clearInterval(state.kitchenTimer);
  state.kitchenTimer = setInterval(loadKitchen, 10000);
}

async function loadKitchen() {
  const pid = state.premises ? state.premises.id : null;
  try {
    const rows = await api('/api/kitchen/orders');
    state.kitchenRows = rows;
    if (window.TILOffline && !window.TILOffline.isOffline()) window.TILOffline.cacheKitchen(pid, rows);
    renderKitchen(rows);
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      clearInterval(state.kitchenTimer);
      toast('Session expired — please sign in again', 'warn', 5000);
      setTimeout(() => logout(), 900);
    } else if (window.TILOffline && window.TILOffline.isNetworkError(e)) {
      const c = window.TILOffline.cachedKitchen(pid);
      if (c && Array.isArray(c.rows)) {
        state.kitchenRows = c.rows;
        renderKitchen(c.rows);
      } else {
        renderKitchen([]);
        toast('Offline — no cached kitchen tickets yet', 'warn', 4000);
      }
    }
  }
}

function renderKitchen(rows) {
  const cols = {
    new: rows.filter((r) => r.kitchen_status === 'new'),
    preparing: rows.filter((r) => r.kitchen_status === 'preparing'),
    ready: rows.filter((r) => r.kitchen_status === 'ready')
  };
  $('#kCountNew').textContent = cols.new.length;
  $('#kCountPreparing').textContent = cols.preparing.length;
  $('#kCountReady').textContent = cols.ready.length;

  const target = { new: '#kColNew', preparing: '#kColPreparing', ready: '#kColReady' };
  const nextLabel = { new: 'Start preparing', preparing: 'Mark ready', ready: 'Served' };
  const nextStatus = { new: 'preparing', preparing: 'ready', ready: 'served' };

  Object.keys(cols).forEach((key) => {
    const el = $(target[key]);
    if (!cols[key].length) {
      el.innerHTML = `<div class="kempty">Nothing here.</div>`;
      return;
    }
    el.innerHTML = cols[key].map((r) => {
      const mins = Math.max(0, Math.round((Date.now() - new Date(r.created_at).getTime()) / 60000));
      return `<div class="kticket" data-order="${r.id}">
        <div class="kt-top">
          <span class="kt-ref">${esc(r.ref)}</span>
          <span class="kt-time">${new Date(r.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${mins}m</span>
        </div>
        ${r.table_no ? `<div class="kt-table">Table ${esc(r.table_no)}${r.tab_id ? ' · tab' : ''}</div>` : ''}
        <div class="kt-items">
          ${r.items.map((i) => `<div class="kt-item"><span class="kt-qty">${i.qty}×</span><span>${esc(i.name)}</span></div>`).join('')}
        </div>
        ${r.note ? `<div class="kt-note">Note: ${esc(r.note)}</div>` : ''}
        <div class="kt-actions">
          <button class="btn btn-primary btn-sm" data-bump="${r.id}" data-to="${nextStatus[key]}">${nextLabel[key]}</button>
        </div>
      </div>`;
    }).join('');
  });

  $$('[data-bump]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const id = Number(b.dataset.bump);
    const to = b.dataset.to;
    const optimistic = async () => {
      if (window.TILOffline) await window.TILOffline.queueKitchenBump(id, to);
      state.kitchenRows = (state.kitchenRows || []).map((r) => Number(r.id) === id ? { ...r, kitchen_status: to } : r);
      renderKitchen(state.kitchenRows);
      toast('Kitchen update queued — syncs when online', 'warn', 3200);
    };
    if (window.TILOffline && window.TILOffline.isOffline()) return optimistic();
    try {
      await api(`/api/kitchen/orders/${id}`, { method: 'PATCH', body: { status: to } });
      await loadKitchen();
    } catch (e) {
      if (window.TILOffline && window.TILOffline.isNetworkError(e)) return optimistic();
      toast(e.message, 'bad');
      b.disabled = false;
    }
  }));
}

/* ============================ BACK OFFICE =============================== */

async function enterBackoffice() {
  show('backoffice');
  let me;
  try {
    me = await api('/api/me');
  } catch (e) {
    const s = window.TILOffline && window.TILOffline.isNetworkError(e) && window.TILOffline.getSession();
    if (s && s.user) me = { user: s.user, premises: s.premises, shift: s.shift };
    else throw e;
  }
  state.user = me.user;
  state.premises = me.premises;
  if (window.TILOffline) window.TILOffline.saveSession(me);

  $('#boUserName').textContent = me.user.full_name;
  $('#boUserRole').textContent = me.user.role;
  $('#boAvatar').textContent = initials(me.user.full_name);
  $('#boScopeLabel').textContent = me.user.role === 'admin'
    ? 'Group view'
    : (me.premises ? me.premises.name : 'Scoped view');

  if (!$('#boDate').value) {
    const today = new Date();
    const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    $('#boDate').value = iso;
  }
  state.boDate = $('#boDate').value;

  try { state.brands = await api('/api/manage/brands'); } catch (e) { state.brands = []; }

  if (!state._boNavBound) {
    state._boNavBound = true;
    $$('.bo-nav-item').forEach((b) => b.addEventListener('click', () => {
      state.view = b.dataset.view;
      $$('.bo-nav-item').forEach((x) => x.classList.toggle('active', x === b));
      renderBackoffice();
    }));
  }

  await renderBackoffice();
}

async function renderBackoffice() {
  const content = $('#boContent');
  const titles = {
    dashboard: ['Dashboard', state.user.role === 'admin' ? 'Group performance for the selected day' : 'Your premises performance'],
    orders:    ['Sales', state.user.role === 'admin' ? 'Every transaction, across every premises' : 'Every transaction at your premises'],
    shifts:    ['Shifts & cash-up', 'Float, expected cash and variance per shift'],
    premises:  ['Premises', state.user.role === 'admin' ? 'All stores on the platform' : 'Your store'],
    staff:     ['Staff', 'Operators, kitchen, managers and administrators'],
    menu:      ['Menu', 'Items and prices available at the till'],
    audit:     ['Audit trail', 'Every sensitive action is logged']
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
    else if (state.view === 'menu') await viewMenu(content);
    else if (state.view === 'audit') await viewAudit(content);
  } catch (e) {
    content.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
  }
}

/* ---------------------------- dashboard --------------------------------- */

async function viewDashboard(content) {
  const date = state.boDate;
  const [data, series] = await Promise.all([
    api('/api/backoffice/overview?date=' + encodeURIComponent(date)),
    api('/api/backoffice/series?days=14')
  ]);

  if (!data.premises.length && state.user.role === 'admin') {
    content.innerHTML = `
      <div class="panel">
        <div class="empty-state" style="padding:64px 24px">
          <div class="es-icon">⌂</div>
          <div class="es-title">Welcome to TIL</div>
          <p style="max-width:44ch;margin:0 auto 20px">
            There are no premises on the platform yet. Create your first store and
            TIL will lay down its brand menu, ready for the till.
          </p>
          <button class="btn btn-primary" id="firstPremises">Create first premises</button>
        </div>
      </div>`;
    $('#firstPremises').addEventListener('click', () => {
      state.view = 'premises';
      $$('.bo-nav-item').forEach((x) => x.classList.toggle('active', x.dataset.view === 'premises'));
      renderBackoffice();
    });
    return;
  }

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
            <span class="ph-sub">${data.premises.length} store(s)</span>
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
                      <td class="num" style="color:var(--accent-soft);font-weight:700">${money(p.sales)}</td>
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
            <th>Method</th><th>Kitchen</th><th class="num">Total</th><th></th></tr></thead>
          <tbody>${data.recent.map((o) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(o.ref)}</td>
              <td style="color:var(--text-dim)">${new Date(o.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
              <td>${esc(o.premises)}</td>
              <td style="color:var(--text-dim)">${esc(o.operator)}</td>
              <td><span class="pill ${o.status === 'void' ? 'bad' : 'info'}">${esc(o.status === 'void' ? 'void' : o.payment_method)}</span></td>
              <td><span class="pill ${o.kitchen_status === 'served' ? 'ok' : o.kitchen_status === 'ready' ? 'warn' : ''}">${esc(o.kitchen_status || 'new')}</span></td>
              <td class="num" style="font-weight:700">${money(o.total)}</td>
              <td><a class="link-btn" href="/invoice/${esc(o.invoice_token)}?format=a4" target="_blank" rel="noopener">Receipt</a></td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No transactions on this date.</div>'}
      </div>
    </div>`;
}

/* ------------------------------ sales ----------------------------------- */

async function viewOrders(content) {
  const rows = await api('/api/backoffice/orders?date=' + encodeURIComponent(state.boDate));
  const canVoid = state.user.role === 'admin' || state.user.role === 'manager';
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h2>Transactions · ${esc(state.boDate)}</h2>
        <span class="ph-sub">${rows.length} record(s)</span>
      </div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Ref</th><th>Time</th><th>Premises</th><th>Operator</th>
            <th>Method</th><th>Kitchen</th><th class="num">Subtotal</th><th class="num">Discount</th>
            <th class="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows.map((o) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(o.ref)}</td>
              <td style="color:var(--text-dim)">${new Date(o.created_at).toLocaleTimeString('en-GB')}</td>
              <td>${esc(o.premises)}</td>
              <td style="color:var(--text-dim)">${esc(o.operator)}</td>
              <td style="text-transform:capitalize;color:var(--text-dim)">${esc(o.payment_method)}</td>
              <td><span class="pill ${o.kitchen_status === 'served' ? 'ok' : o.kitchen_status === 'ready' ? 'warn' : ''}">${esc(o.kitchen_status || 'new')}</span></td>
              <td class="num">${money(o.subtotal)}</td>
              <td class="num">${o.discount ? money(o.discount) : '—'}</td>
              <td class="num" style="font-weight:700;color:var(--accent-soft)">${money(o.total)}</td>
              <td><span class="pill ${o.status === 'void' ? 'bad' : 'ok'}">${esc(o.status)}</span></td>
              <td style="white-space:nowrap">
                <a class="link-btn" href="/invoice/${esc(o.invoice_token)}?format=a4" target="_blank" rel="noopener">Receipt</a>
                ${canVoid && o.status !== 'void'
                  ? `<button class="btn btn-danger btn-sm" data-void="${o.id}" style="margin-left:8px">Void</button>` : ''}
              </td>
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

/* ------------------------------ shifts ---------------------------------- */

async function viewShifts(content) {
  const data = await api('/api/backoffice/overview?date=' + encodeURIComponent(state.boDate));
  const rows = data.shifts;
  const tn = data.tenders || [];
  const tnHtml = `<div class="panel" style="margin-bottom:14px"><div class="panel-head"><h2>Takings by currency &amp; payment type · ${esc(state.boDate)}</h2></div>
    <div class="panel-body tight">${tn.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Payment type</th><th>Currency</th><th class="num">Payments</th><th class="num">Amount (in currency)</th><th class="num">USD value</th></tr></thead><tbody>${tn.map((r) => `<tr><td>${esc(r.method)}</td><td>${esc(r.currency)}</td><td class="num">${r.n}</td><td class="num">${Number(r.orig).toFixed(2)} ${esc(r.currency)}</td><td class="num">${money(r.usd)}</td></tr>`).join('')}<tr><td colspan="4"><b>Total USD</b></td><td class="num"><b>${money(tn.reduce((a, r) => a + Number(r.usd), 0))}</b></td></tr></tbody></table></div>` : '<div class="empty-state">No payments for this date.</div>'}</div></div>`;
  content.innerHTML = tnHtml + `
    <div class="panel">
      <div class="panel-head">
        <h2>Shifts · ${esc(state.boDate)}</h2>
        <span class="ph-sub">${rows.length} shift(s)</span>
      </div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Premises</th><th>Operator</th><th>Started</th><th>Ended</th><th class="num">Duration</th>
            <th class="num">Float</th><th class="num">Expected</th><th class="num">Counted</th>
            <th class="num">Variance</th><th>Other counts</th><th>Status</th></tr></thead>
          <tbody>${rows.map((s) => {
            const v = s.variance;
            const cls = v == null ? '' : (Math.abs(v) < 0.01 ? 'ok' : (v < 0 ? 'bad' : 'warn'));
            return `<tr>
              <td>${esc(s.premises)}</td>
              <td style="color:var(--text-dim)">${esc(s.operator)}</td>
              <td style="color:var(--text-dim);white-space:nowrap">${new Date(s.opened_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
              <td style="color:var(--text-dim);white-space:nowrap">${s.closed_at ? new Date(s.closed_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '<span class="pill info">in progress</span>'}</td>
              <td class="num">${(() => { const m = Math.max(0, Math.round(((s.closed_at ? new Date(s.closed_at) : new Date()) - new Date(s.opened_at)) / 60000)); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; })()}</td>
              <td class="num">${money(s.opening_float)}</td>
              <td class="num">${s.expected_cash == null ? '—' : money(s.expected_cash)}</td>
              <td class="num">${s.counted_cash == null ? '—' : money(s.counted_cash)}</td>
              <td class="num">${v == null ? '—' : `<span class="pill ${cls}">${v > 0 ? '+' : ''}${money(v)}</span>`}</td>
              <td style="color:var(--text-dim);font-size:12px">${(() => { try { const c = JSON.parse(s.counts_json || '{}'); delete c.USD_CASH; const vs = Object.keys(c).filter((k) => /_variance$/.test(k) && c[k] != null && Math.abs(c[k]) > 0.009); const ex = Object.keys(c).filter((k) => k[0] !== '_'); return ex.map((k) => `${esc(k.replace('_', ' '))} ${Number(c[k]).toFixed(2)}`).join('<br>') + vs.map((k) => `<br>${esc(k.slice(1, -9).replace('_', ' '))} var ${c[k] > 0 ? '+' : ''}${c[k].toFixed(2)}`).join('') || '—'; } catch (e) { return '—'; } })()}</td>
              <td><span class="pill ${s.status === 'open' ? 'info' : 'ok'}">${esc(s.status)}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No shifts recorded for this date.</div>'}
      </div>
    </div>`;
}

/* ---------------------------- premises ---------------------------------- */

async function viewPremises(content) {
  const [rows, overview] = await Promise.all([
    api('/api/manage/premises'),
    api('/api/backoffice/overview?date=' + encodeURIComponent(state.boDate))
  ]);
  const isAdmin = state.user.role === 'admin';
  const salesById = {};
  overview.premises.forEach((p) => { salesById[p.id] = p; });

  content.innerHTML = `
    <div class="bo-toolbar">
      <span class="ph-sub" style="font-size:12px;color:var(--text-faint)">${rows.length} premises</span>
      <div class="spacer"></div>
      ${isAdmin ? '<button class="btn btn-primary btn-sm" id="newPremises">+ New premises</button>' : ''}
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Premises register</h2><span class="ph-sub">each store is fully isolated</span></div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Code</th><th>Premises</th><th>Brand</th><th>City</th><th>Phone</th>
            <th class="num">Sales today</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows.map((p) => `
            <tr>
              <td class="mono" style="font-size:12px">${esc(p.code)}</td>
              <td style="font-weight:600">${esc(p.name)}</td>
              <td style="color:var(--text-dim)">${esc(p.brand)}</td>
              <td style="color:var(--text-dim)">${esc(p.city || '—')}</td>
              <td style="color:var(--text-dim)" class="mono">${esc(p.phone || '—')}</td>
              <td class="num" style="color:var(--accent-soft)">${money((salesById[p.id] || {}).sales || 0)}</td>
              <td><span class="pill ${p.active ? 'ok' : 'bad'}">${p.active ? 'active' : 'inactive'}</span></td>
              <td style="white-space:nowrap">
                ${isAdmin ? `<button class="btn btn-ghost btn-sm" data-edit="${p.id}">Edit</button>
                <button class="btn btn-ghost btn-sm" data-toggle="${p.id}">${p.active ? 'Disable' : 'Enable'}</button>` : ''}
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : `<div class="empty-state">
          <div class="es-icon">⌂</div>
          <div class="es-title">No premises yet</div>
          Create the first store to get started.
        </div>`}
      </div>
    </div>`;

  if (isAdmin) {
    const np = $('#newPremises');
    if (np) np.addEventListener('click', () => openPremisesForm(null, rows));
    $$('[data-edit]', content).forEach((b) => b.addEventListener('click', () => {
      const p = rows.find((x) => x.id === Number(b.dataset.edit));
      openPremisesForm(p, rows);
    }));
    $$('[data-toggle]', content).forEach((b) => b.addEventListener('click', async () => {
      const p = rows.find((x) => x.id === Number(b.dataset.toggle));
      try {
        await api(`/api/manage/premises/${p.id}`, { method: 'PATCH', body: { active: !p.active } });
        toast(`${p.name} ${p.active ? 'disabled' : 'enabled'}`, 'ok');
        renderBackoffice();
      } catch (e) { toast(e.message, 'bad'); }
    }));
  }
}

function openPremisesForm(p, all) {
  const isEdit = !!p;
  const body = `
    <div class="form-grid">
      <div class="field">
        <label>Premises code</label>
        <input class="input mono" id="pCode" maxlength="12" placeholder="e.g. CI-AVONDALE"
          value="${isEdit ? esc(p.code) : ''}" ${isEdit ? 'disabled' : ''} />
      </div>
      <div class="field">
        <label>Brand</label>
        <select class="select" id="pBrand" ${isEdit ? 'disabled' : ''}>
          ${state.brands.length ? state.brands.map((b) => `<option value="${b.id}" ${isEdit && Number(p.brand_id) === Number(b.id) ? 'selected' : ''}>${esc(b.name)}</option>`).join('') : '<option value="">No brands yet - write one in Brands</option>'}
        </select>
      </div>
      <div class="field span2">
        <label>Premises name</label>
        <input class="input" id="pName" placeholder="e.g. Chicken Inn Avondale" value="${isEdit ? esc(p.name) : ''}" />
      </div>
      <div class="field">
        <label>City</label>
        <input class="input" id="pCity" placeholder="Harare" value="${isEdit ? esc(p.city || '') : ''}" />
      </div>
      <div class="field">
        <label>Phone</label>
        <input class="input" id="pPhone" placeholder="+263 ..." value="${isEdit ? esc(p.phone || '') : ''}" />
      </div>
      <div class="field span2">
        <label>Address</label>
        <input class="input" id="pAddress" placeholder="Street, suburb" value="${isEdit ? esc(p.address || '') : ''}" />
      </div>
      ${isEdit ? '' : `
      <div class="field span2" style="flex-direction:row;align-items:center;gap:10px">
        <input type="checkbox" id="pTemplate" checked style="width:16px;height:16px" />
        <label for="pTemplate" style="margin:0;text-transform:none;letter-spacing:0;font-size:13px">
          Pre-load the brand menu template so the till works immediately
        </label>
      </div>`}
    </div>
    ${isEdit ? '' : `<p style="font-size:12px;color:var(--text-faint);margin:14px 0 0">
      The code is permanent and is printed on every receipt reference. Choose carefully.</p>`}`;

  openModal({
    title: isEdit ? 'Edit premises' : 'New premises',
    subtitle: isEdit ? p.code : 'Create a store on the platform',
    body,
    wide: true,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="savePremises">${isEdit ? 'Save changes' : 'Create premises'}</button>`
  });

  $('#savePremises').addEventListener('click', async () => {
    try {
      if (isEdit) {
        await api(`/api/manage/premises/${p.id}`, {
          method: 'PATCH',
          body: {
            name: $('#pName').value,
            city: $('#pCity').value,
            phone: $('#pPhone').value,
            address: $('#pAddress').value
          }
        });
        toast('Premises updated', 'ok');
      } else {
        const res = await api('/api/manage/premises', {
          method: 'POST',
          body: {
            code: $('#pCode').value,
            name: $('#pName').value,
            brand_id: Number($('#pBrand').value),
            city: $('#pCity').value,
            phone: $('#pPhone').value,
            address: $('#pAddress').value,
            with_template: $('#pTemplate').checked
          }
        });
        toast(`${res.premises.name} created`, 'ok');
      }
      closeModal();
      state.premisesList = [];
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad', 4500); }
  });
}

/* ------------------------------- staff ---------------------------------- */

async function viewStaff(content) {
  const [rows, premises] = await Promise.all([
    api('/api/backoffice/staff'),
    api('/api/manage/premises')
  ]);
  const isAdmin = state.user.role === 'admin';

  content.innerHTML = `
    <div class="bo-toolbar">
      <span style="font-size:12px;color:var(--text-faint)">${rows.length} account(s)</span>
      <div class="spacer"></div>
      <button class="btn btn-primary btn-sm" id="newUser">+ New account</button>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Staff directory</h2><span class="ph-sub">PINs are never shown</span></div>
      <div class="panel-body tight">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Premises</th>
            <th>Status</th><th></th></tr></thead>
          <tbody>${rows.map((u) => `
            <tr>
              <td style="font-weight:600">${esc(u.full_name)}</td>
              <td class="mono" style="font-size:12px;color:var(--text-dim)">${esc(u.username)}</td>
              <td><span class="pill ${u.role === 'admin' ? 'warn' : u.role === 'manager' ? 'info' : u.role === 'kitchen' ? '' : ''}">${esc(u.role)}</span></td>
              <td style="color:var(--text-dim)">${esc(u.premises || 'All premises')}</td>
              <td><span class="pill ${u.active ? 'ok' : 'bad'}">${u.active ? 'active' : 'disabled'}</span></td>
              <td style="white-space:nowrap">
                <button class="btn btn-ghost btn-sm" data-reset="${u.id}" data-name="${esc(u.full_name)}" data-role="${esc(u.role)}">${(u.role === 'operator' || u.role === 'kitchen') ? 'Reset PIN' : 'Reset password'}</button>
                <button class="btn btn-ghost btn-sm" data-edit-user="${u.id}">Edit</button>
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty-state">No staff accounts yet.</div>'}
      </div>
    </div>`;

  $('#newUser').addEventListener('click', () => openUserForm(null, premises));
  $$('[data-edit-user]', content).forEach((b) => b.addEventListener('click', () => {
    const u = rows.find((x) => x.id === Number(b.dataset.editUser));
    openUserForm(u, premises);
  }));
  $$('[data-reset]', content).forEach((b) => b.addEventListener('click', () => {
    openResetSecret(Number(b.dataset.reset), b.dataset.name, b.dataset.role);
  }));
}

function openUserForm(u, premises) {
  const isEdit = !!u;
  const isAdmin = state.user.role === 'admin';
  const roles = isAdmin ? ['admin', 'manager', 'operator', 'kitchen'] : ['operator', 'kitchen'];
  const currentRole = isEdit ? u.role : 'operator';

  const body = `
    <div class="form-grid">
      <div class="field span2">
        <label>Full name</label>
        <input class="input" id="uName" placeholder="e.g. Tariro Moyo" value="${isEdit ? esc(u.full_name) : ''}" />
      </div>
      <div class="field">
        <label>Username</label>
        <input class="input mono" id="uUser" placeholder="tariro" value="${isEdit ? esc(u.username) : ''}" ${isEdit ? 'disabled' : ''} />
      </div>
      <div class="field">
        <label>Role</label>
        <select class="select" id="uRole" ${isEdit && !isAdmin ? 'disabled' : ''}>
          ${roles.map((r) => `<option value="${r}" ${currentRole === r ? 'selected' : ''}>${r}</option>`).join('')}
        </select>
      </div>
      <div class="field span2">
        <label>Premises</label>
        <select class="select" id="uPremises" ${isEdit && !isAdmin ? 'disabled' : ''}>
          <option value="">— none (admin only) —</option>
          ${premises.map((p) => `<option value="${p.id}" ${isEdit && Number(u.premises_id) === p.id ? 'selected' : ''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('')}
        </select>
      </div>
      ${isEdit ? '' : `
      <div class="field span2">
        <label id="uSecretLabel">4-digit PIN</label>
        <input class="input" id="uSecret" type="password" inputmode="numeric" maxlength="4"
          placeholder="4 digits" autocomplete="new-password" />
      </div>`}
      ${isEdit ? `
      <div class="field span2" style="flex-direction:row;align-items:center;gap:10px">
        <input type="checkbox" id="uActive" ${u.active ? 'checked' : ''} style="width:16px;height:16px" />
        <label for="uActive" style="margin:0;text-transform:none;letter-spacing:0;font-size:13px">Account is active</label>
      </div>` : ''}
    </div>
    <p style="font-size:12px;color:var(--text-faint);margin:14px 0 0">
      Operators and kitchen staff can only sign in at their own premises — the
      server rejects any other store, not just the interface.
    </p>`;

  openModal({
    title: isEdit ? 'Edit account' : 'New account',
    subtitle: isEdit ? u.username : 'Create a till, kitchen or manager login',
    body,
    wide: true,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="saveUser">${isEdit ? 'Save changes' : 'Create account'}</button>`
  });

  // Live-switch the secret field between a 4-digit till PIN and a password.
  const syncSecretField = () => {
    const roleEl = $('#uRole');
    const labelEl = $('#uSecretLabel');
    const inputEl = $('#uSecret');
    if (!roleEl || !labelEl || !inputEl) return;
    const pinRole = roleEl.value === 'operator' || roleEl.value === 'kitchen';
    labelEl.textContent = pinRole ? '4-digit PIN' : 'Password';
    inputEl.setAttribute('inputmode', pinRole ? 'numeric' : 'text');
    inputEl.setAttribute('maxlength', pinRole ? '4' : '64');
    inputEl.setAttribute('placeholder', pinRole ? '4 digits' : 'at least 4 characters');
    inputEl.value = '';
  };
  if ($('#uRole') && $('#uSecret')) {
    $('#uRole').addEventListener('change', syncSecretField);
    syncSecretField();
  }

  $('#saveUser').addEventListener('click', async () => {
    try {
      if (isEdit) {
        const payload = { full_name: $('#uName').value, active: $('#uActive').checked };
        if (isAdmin) {
          payload.role = $('#uRole').value;
          payload.premises_id = $('#uPremises').value ? Number($('#uPremises').value) : null;
        }
        await api(`/api/manage/users/${u.id}`, { method: 'PATCH', body: payload });
        toast('Account updated', 'ok');
      } else {
        const role = $('#uRole').value;
        const secret = $('#uSecret').value;
        if (role === 'operator' || role === 'kitchen') {
          if (!/^\d{4}$/.test(secret)) return toast('Till and kitchen PINs must be exactly 4 digits', 'bad', 4200);
        } else if (secret.length < 4) {
          return toast('Password must be at least 4 characters', 'bad');
        }
        await api('/api/manage/users', {
          method: 'POST',
          body: {
            full_name: $('#uName').value,
            username: $('#uUser').value,
            role,
            premises_id: $('#uPremises').value ? Number($('#uPremises').value) : null,
            secret
          }
        });
        toast('Account created', 'ok');
      }
      closeModal();
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad', 4500); }
  });
}

function openResetSecret(id, name, role) {
  const isPin = role === 'operator' || role === 'kitchen';
  openModal({
    title: 'Reset secret',
    subtitle: name,
    body: `
      <div class="field">
        <label>${isPin ? 'New 4-digit PIN' : 'New password'}</label>
        <input class="input" id="rsSecret" type="password" ${isPin ? 'inputmode="numeric" maxlength="4" placeholder="4 digits"' : 'placeholder="at least 4 characters"'} autocomplete="new-password" />
      </div>
      <p style="font-size:12.5px;color:var(--text-dim);margin:14px 0 0">
        Any active sessions for this account are signed out immediately.
      </p>`,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="rsGo">Reset</button>`
  });
  $('#rsGo').addEventListener('click', async () => {
    const secret = $('#rsSecret').value;
    if (isPin && !/^\d{4}$/.test(secret)) {
      return toast('PIN must be exactly 4 digits', 'bad');
    }
    if (secret.length < 4) return toast('Secret must be at least 4 characters', 'bad');
    try {
      await api(`/api/manage/users/${id}/secret`, {
        method: 'POST',
        body: { secret }
      });
      toast('Secret reset', 'ok');
      closeModal();
    } catch (e) { toast(e.message, 'bad'); }
  });
}

/* -------------------------------- menu ---------------------------------- */

async function viewMenu(content) {
  const premises = await api('/api/manage/premises');
  const isAdmin = state.user.role === 'admin';

  if (!state.menuPremisesId) {
    state.menuPremisesId = isAdmin
      ? (premises[0] ? premises[0].id : null)
      : (state.user.premises_id || (premises[0] ? premises[0].id : null));
  }
  if (!state.menuPremisesId) {
    content.innerHTML = '<div class="empty-state">Create a premises first.</div>';
    return;
  }

  const rows = await api('/api/manage/menu?premises_id=' + state.menuPremisesId);
  const byCat = {};
  rows.forEach((r) => { (byCat[r.category] = byCat[r.category] || []).push(r); });

  content.innerHTML = `
    <div class="bo-toolbar">
      ${isAdmin ? `<select class="select" id="menuPremises">
        ${premises.map((p) => `<option value="${p.id}" ${p.id === state.menuPremisesId ? 'selected' : ''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('')}
      </select>` : `<span class="pill info">${esc(state.premises ? state.premises.name : '')}</span>`}
      <span style="font-size:12px;color:var(--text-faint)">${rows.length} item(s)</span>
      <div class="spacer"></div>
      <button class="btn btn-primary btn-sm" id="newMenuItem">+ Add item</button>
    </div>
    ${rows.length ? Object.keys(byCat).map((cat) => `
      <div class="panel">
        <div class="panel-head"><h2>${esc(cat)}</h2><span class="ph-sub">${byCat[cat].length} item(s)</span></div>
        <div class="panel-body tight">
          <table class="data">
            <thead><tr><th>Item</th><th class="num">Price</th><th>Status</th><th></th></tr></thead>
            <tbody>${byCat[cat].map((m) => `
              <tr>
                <td style="font-weight:600">${esc(m.name)}</td>
                <td class="num mono" style="color:var(--accent-soft)">${money(m.price)}</td>
                <td><span class="pill ${m.active ? 'ok' : 'bad'}">${m.active ? 'on menu' : 'hidden'}</span></td>
                <td style="white-space:nowrap">
                  <button class="btn btn-ghost btn-sm" data-menu-edit="${m.id}">Edit</button>
                  <button class="btn btn-ghost btn-sm" data-menu-toggle="${m.id}">${m.active ? 'Hide' : 'Show'}</button>
                  <button class="btn btn-danger btn-sm" data-menu-del="${m.id}">Delete</button>
                </td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>`).join('') : `<div class="panel"><div class="empty-state">
        <div class="es-icon">▤</div>
        <div class="es-title">No menu items</div>
        Add the first item so this till can start selling.
      </div></div>`}`;

  if (isAdmin) {
    $('#menuPremises').addEventListener('change', (e) => {
      state.menuPremisesId = Number(e.target.value);
      renderBackoffice();
    });
  }
  $('#newMenuItem').addEventListener('click', () => openMenuItemForm(null, rows));
  $$('[data-menu-edit]', content).forEach((b) => b.addEventListener('click', () => {
    const m = rows.find((x) => x.id === Number(b.dataset.menuEdit));
    openMenuItemForm(m, rows);
  }));
  $$('[data-menu-toggle]', content).forEach((b) => b.addEventListener('click', async () => {
    const m = rows.find((x) => x.id === Number(b.dataset.menuToggle));
    try {
      await api(`/api/manage/menu/${m.id}`, { method: 'PATCH', body: { active: !m.active } });
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad'); }
  }));
  $$('[data-menu-del]', content).forEach((b) => b.addEventListener('click', async () => {
    const m = rows.find((x) => x.id === Number(b.dataset.menuDel));
    if (!confirm(`Delete "${m.name}" from the menu?`)) return;
    try {
      await api(`/api/manage/menu/${m.id}`, { method: 'DELETE' });
      toast('Item removed', 'warn');
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad'); }
  }));
}

function openMenuItemForm(m, rows) {
  const isEdit = !!m;
  const cats = Array.from(new Set(rows.map((r) => r.category)));
  const body = `
    <div class="form-grid">
      <div class="field span2">
        <label>Item name</label>
        <input class="input" id="miName" placeholder="e.g. 2 Piece Chicken & Chips" value="${isEdit ? esc(m.name) : ''}" />
      </div>
      <div class="field">
        <label>Category</label>
        <input class="input" id="miCat" list="miCats" placeholder="e.g. Chicken" value="${isEdit ? esc(m.category) : ''}" />
        <datalist id="miCats">${cats.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      </div>
      <div class="field">
        <label>Price</label>
        <input class="input mono" id="miPrice" type="number" min="0" step="0.01" value="${isEdit ? Number(m.price).toFixed(2) : ''}" />
      </div>
    </div>`;
  openModal({
    title: isEdit ? 'Edit menu item' : 'Add menu item',
    subtitle: isEdit ? m.name : 'Available at the till immediately',
    body,
    footer: `
      <button class="btn btn-ghost" data-close>Cancel</button>
      <button class="btn btn-primary" id="miSave">${isEdit ? 'Save' : 'Add item'}</button>`
  });
  $('#miSave').addEventListener('click', async () => {
    try {
      if (isEdit) {
        await api(`/api/manage/menu/${m.id}`, {
          method: 'PATCH',
          body: { name: $('#miName').value, category: $('#miCat').value, price: Number($('#miPrice').value) }
        });
      } else {
        await api('/api/manage/menu', {
          method: 'POST',
          body: {
            premises_id: state.menuPremisesId,
            name: $('#miName').value,
            category: $('#miCat').value,
            price: Number($('#miPrice').value)
          }
        });
      }
      toast('Menu saved', 'ok');
      closeModal();
      renderBackoffice();
    } catch (e) { toast(e.message, 'bad'); }
  });
}

/* ------------------------------- audit ---------------------------------- */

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
  if (window.TILOffline) {
    try { window.TILOffline.clearSessionCache(); } catch (e) { /* ignore */ }
  }
  try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('clear-data'); } catch (e) { /* ignore */ }
  state.user = null;
  state.cart.clear();
  state.shift = null;
  state.pin = '';
  state.selectedStaff = null;
  state.selectedPremises = null;
  state.menuPremisesId = null;
  if (startClock._t) clearInterval(startClock._t);
  if (state.kitchenTimer) clearInterval(state.kitchenTimer);
  closeModal();
  await initLogin();
}

window.addEventListener('til-synced', () => {
  try {
    if (state.user && state.user.role === 'kitchen') {
      const k = document.getElementById('kitchen');
      if (k && !k.classList.contains('hidden')) loadKitchen();
    }
    if (state.user && state.user.role === 'operator' && window.TILOffline) {
      const s = window.TILOffline.getSession();
      if (s && s.shift && !s.shift.local && state.shift && state.shift.local) state.shift = s.shift;
    }
  } catch (e) { /* ignore */ }
});

async function boot() {
  buildKeypad();
  installSecretEntry();

  $('#tillThemeSlot').innerHTML = themePickerHTML();
  $('#kThemeSlot').innerHTML = themePickerHTML();
  $('#boThemeSlot').innerHTML = themePickerHTML();
  mountThemePickers();

  $$('#loginTabs .login-tab').forEach((t) => t.addEventListener('click', () => setLoginMode(t.dataset.mode)));

  $('#backToPremises').addEventListener('click', () => setLoginStep('premises'));
  $('#backToStaff').addEventListener('click', () => setLoginStep('staff'));

  $('#tillLogout').addEventListener('click', logout);
  $('#kLogout').addEventListener('click', logout);
  $('#boLogout').addEventListener('click', logout);

  $('#tillAccount').addEventListener('click', openAccountModal);
  $('#kAccount').addEventListener('click', openAccountModal);
  $('#boAccount').addEventListener('click', openAccountModal);

  $('#shiftBtn').addEventListener('click', showShiftPanel);
  $('#salesBtn').addEventListener('click', showMySales);
  $('#kRefresh').addEventListener('click', loadKitchen);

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
      applyTheme(me.user.theme || 'midnight');
      if (me.user.role === 'operator') await enterTill();
      else if (me.user.role === 'kitchen') await enterKitchen();
      else await enterBackoffice();
    } else {
      await initLogin();
    }
  } catch (e) {
    const off = window.TILOffline;
    const cached = off && off.isNetworkError(e) && off.getSession();
    if (cached && cached.user) {
      state.user = cached.user;
      applyTheme(cached.user.theme || 'midnight');
      try {
        if (cached.user.role === 'operator') await enterTill();
        else if (cached.user.role === 'kitchen') await enterKitchen();
        else await enterBackoffice();
      } catch (e2) { await initLogin(); }
    } else {
      await initLogin();
    }
  }

  const bootEl = $('#boot');
  if (bootEl) {
    bootEl.style.opacity = '0';
    setTimeout(() => bootEl.remove(), 360);
  }
}

document.addEventListener('DOMContentLoaded', boot);
