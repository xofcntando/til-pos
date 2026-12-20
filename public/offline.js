/* ==========================================================================
   TIL v5-v8 - offline-first till
   Built by NK-Mods x Ntandomods

   When the connection drops, the till keeps selling - including the v8
   features (customer tenders, table tabs/split bills, kitchen bumps and
   receipt shares). Sales and queued actions are written to IndexedDB with a
   client-made id and the real time they were rung, then replayed in order to
   the API the moment the network (or the session) is back. The server treats
   the client id as an idempotency key, so a flaky connection can never create
   the same sale or tab action twice.
   ========================================================================== */
'use strict';

(function () {
  const DB_NAME = 'til-offline';
  const DB_VERSION = 2;
  const SALES = 'sales';
  const ACTIONS = 'actions';
  const K = {
    session: 'til_offline_session',
    customers: 'til_offline_customers',
    tabs: 'til_offline_tabs',
    overlays: 'til_offline_tab_overlays',
    tabmap: 'til_offline_tabmap',
    ordermap: 'til_offline_ordermap',
    kitchen: 'til_offline_kitchen',
    cache: 'til_api_cache:',
    lastSync: 'til_offline_last_sync'
  };

  let dbp = null;
  let syncing = false;
  let timer = null;
  let offlineFlag = false;
  let seqCounter = 0;

  /* --------------------------- tiny storage -------------------------- */

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function delKey(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } }
  function stateUser() { return (typeof state !== 'undefined' && state.user) ? state.user : null; }
  function statePremises() { return (typeof state !== 'undefined' && state.premises) ? state.premises : null; }

  /* --------------------------- IndexedDB ----------------------------- */

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SALES)) {
          const s = db.createObjectStore(SALES, { keyPath: 'client_id' });
          s.createIndex('at', 'offline_at');
        }
        if (!db.objectStoreNames.contains(ACTIONS)) {
          const s = db.createObjectStore(ACTIONS, { keyPath: 'client_uuid' });
          s.createIndex('at', 'offline_at');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbp.catch(() => { /* surfaced to callers */ });
    return dbp;
  }

  async function tx(storeName, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(storeName, mode);
      const store = t.objectStore(storeName);
      let out;
      Promise.resolve(fn(store)).then((v) => { out = v; }).catch(reject);
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const allSales = () => tx(SALES, 'readonly', (s) => reqP(s.getAll())).then((rows) =>
    (rows || []).sort((a, b) => String(a.offline_at).localeCompare(String(b.offline_at))));
  const allActions = () => tx(ACTIONS, 'readonly', (s) => reqP(s.getAll())).then((rows) =>
    (rows || []).sort((a, b) => (Number(a.order_key) || 0) - (Number(b.order_key) || 0)));
  const putSale = (row) => tx(SALES, 'readwrite', (s) => reqP(s.put(row)));
  const delSale = (id) => tx(SALES, 'readwrite', (s) => reqP(s.delete(id)));
  const putAction = (row) => tx(ACTIONS, 'readwrite', (s) => reqP(s.put(row)));
  const delAction = (id) => tx(ACTIONS, 'readwrite', (s) => reqP(s.delete(id)));

  function nextOrderKey() {
    seqCounter = (seqCounter + 1) % 1000;
    return Date.now() * 1000 + seqCounter;
  }

  function newId() {
    const a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return 'c' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  const isNetworkError = (e) => !!e && !e.status;
  const isBrowserOffline = () => (typeof navigator !== 'undefined' && navigator.onLine === false);
  const isOffline = () => isBrowserOffline() || offlineFlag;

  function noteOffline() { offlineFlag = true; paint(); }
  function noteOnline() {
    if (!isBrowserOffline()) offlineFlag = false;
    paint();
  }

  /* --------------------------- API read cache ------------------------ */

  function cacheGet(path, data) {
    try {
      const payload = JSON.stringify({ at: new Date().toISOString(), data });
      if (payload.length > 600000) return; // keep localStorage small
      localStorage.setItem(K.cache + path, payload);
    } catch (e) { /* quota / private mode */ }
  }
  function cachedGet(path) {
    try {
      const raw = localStorage.getItem(K.cache + path);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed ? parsed.data : null;
    } catch (e) { return null; }
  }
  function cachedAt(path) {
    try {
      const raw = localStorage.getItem(K.cache + path);
      if (!raw) return null;
      return JSON.parse(raw).at || null;
    } catch (e) { return null; }
  }

  /* --------------------------- customers cache ----------------------- */

  function rememberCustomers(list) {
    const rows = Array.isArray(list) ? list : [list];
    const cur = readJSON(K.customers, []);
    const byId = new Map(cur.map((c) => [String(c.id), c]));
    rows.forEach((c) => {
      if (c && c.id != null) byId.set(String(c.id), { ...byId.get(String(c.id)), ...c });
    });
    writeJSON(K.customers, Array.from(byId.values()).slice(-400));
  }
  function rememberCustomer(c) { if (c && c.id != null) rememberCustomers([c]); }
  function findCustomerByPhone(phone, premisesId) {
    const p = String(phone || '').trim();
    if (!p) return null;
    const rows = readJSON(K.customers, []);
    return rows.find((c) => String(c.phone || '').trim() === p &&
      (!premisesId || Number(c.premises_id || premisesId) === Number(premisesId))) || null;
  }
  function findCustomerById(id) {
    return readJSON(K.customers, []).find((c) => String(c.id) === String(id)) || null;
  }

  /* --------------------------- session cache ------------------------- */

  function saveSession(me) {
    if (!me || !me.user) return;
    const prev = readJSON(K.session, null);
    writeJSON(K.session, {
      user: me.user,
      premises: me.premises !== undefined ? me.premises : (prev && prev.premises),
      shift: me.shift !== undefined ? me.shift : (prev && prev.shift),
      at: new Date().toISOString()
    });
  }
  function getSession() { return readJSON(K.session, null); }
  function updateCachedShift(shift) {
    const s = getSession();
    if (s) { s.shift = shift || null; s.at = new Date().toISOString(); writeJSON(K.session, s); }
    const cur = cachedGet('/api/shift/current');
    if (cur && typeof cur === 'object') cacheGet('/api/shift/current', { ...cur, shift: shift || null });
    else cacheGet('/api/shift/current', { shift: shift || null });
  }
  function clearSessionCache() {
    delKey(K.session);
    delKey(K.customers);
    delKey(K.kitchen);
    try {
      Object.keys(localStorage).forEach((k) => { if (k.startsWith(K.cache)) localStorage.removeItem(k); });
    } catch (e) { /* ignore */ }
    // Local unsynced tabs are kept only while work is still queued.
    Promise.resolve(allActions()).then((rows) => {
      if (!rows.length) {
        delKey(K.tabs); delKey(K.overlays); delKey(K.tabmap); delKey(K.ordermap);
      }
    }).catch(() => {});
  }

  /* --------------------------- kitchen cache ------------------------- */

  function cacheKitchen(premisesId, rows) {
    writeJSON(K.kitchen, { premises_id: premisesId || null, at: new Date().toISOString(), rows: rows || [] });
  }
  function cachedKitchen(premisesId) {
    const c = readJSON(K.kitchen, null);
    if (!c) return null;
    if (premisesId && c.premises_id && Number(c.premises_id) !== Number(premisesId)) return null;
    return c;
  }
  function patchCachedKitchen(orderId, status) {
    const c = readJSON(K.kitchen, null);
    if (!c || !Array.isArray(c.rows)) return;
    c.rows = c.rows.map((r) => Number(r.id) === Number(orderId) ? { ...r, kitchen_status: status } : r);
    writeJSON(K.kitchen, c);
  }

  /* --------------------------- local tabs ---------------------------- */

  const readTabs = () => readJSON(K.tabs, []);
  const writeTabs = (arr) => writeJSON(K.tabs, arr);
  const readOverlays = () => readJSON(K.overlays, {});
  const writeOverlays = (o) => writeJSON(K.overlays, o);
  const readTabMap = () => readJSON(K.tabmap, {});
  const writeTabMap = (m) => writeJSON(K.tabmap, m);
  const readOrderMap = () => readJSON(K.ordermap, {});
  const writeOrderMap = (m) => writeJSON(K.ordermap, m);

  const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
  const money2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

  function localTabDetail(tab) {
    const orders = tab.orders || [];
    const payments = tab.payments || [];
    const base = money2(orders.reduce((s, o) => s + Number(o.total || 0), 0));
    const tip = money2(Number(tab.tip) || 0);
    const paid = money2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
    const total = money2(base + tip);
    return {
      tab: {
        ...tab,
        subtotal: money2(orders.reduce((s, o) => s + Number(o.subtotal || 0), 0)),
        service_charge: money2(orders.reduce((s, o) => s + Number(o.service_charge || 0), 0)),
        tax_amount: money2(orders.reduce((s, o) => s + Number(o.tax_amount || 0), 0)),
        total, paid, orders_count: orders.length
      },
      orders,
      payments,
      totals: {
        base, tip, total, paid, due: money2(Math.max(0, total - paid)),
        orders: orders.length,
        items: orders.reduce((s, o) => s + (o.items || []).reduce((a, i) => a + Number(i.qty || 0), 0), 0)
      }
    };
  }

  function getLocalTab(id) {
    const s = String(id || '');
    return readTabs().find((t) => String(t.id) === s) || null;
  }

  function getOverlay(tabId) {
    const o = readOverlays();
    return o[String(tabId)] || { orders: [], payments: [], tip: null, closed: false };
  }
  function setOverlay(tabId, ov) {
    const o = readOverlays();
    o[String(tabId)] = ov;
    writeOverlays(o);
  }
  function clearOverlay(tabId) {
    const o = readOverlays();
    delete o[String(tabId)];
    writeOverlays(o);
  }

  function getTabDetailOffline(tabId) {
    if (String(tabId).startsWith('local:')) {
      const t = getLocalTab(tabId);
      return t ? localTabDetail(t) : null;
    }
    const cached = cachedGet('/api/tables/tabs/' + tabId);
    if (!cached) return null;
    const ov = getOverlay(tabId);
    const orders = (cached.orders || []).concat(ov.orders || []);
    const payments = (cached.payments || []).concat(ov.payments || []);
    const base = money2(orders.reduce((s, o) => s + Number(o.total || 0) - Number(o.tip || 0), 0));
    const tip = ov.tip != null ? money2(ov.tip) : money2(Number(cached.tab.tip) || 0);
    const paid = money2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
    const total = money2(base + tip);
    return {
      tab: {
        ...cached.tab,
        status: ov.closed ? 'closed' : cached.tab.status,
        closed_at: ov.closed_at || cached.tab.closed_at,
        tip,
        total, paid, orders_count: orders.length,
        subtotal: money2(orders.reduce((s, o) => s + Number(o.subtotal || 0), 0)),
        service_charge: money2(orders.reduce((s, o) => s + Number(o.service_charge || 0), 0)),
        tax_amount: money2(orders.reduce((s, o) => s + Number(o.tax_amount || 0), 0))
      },
      orders, payments,
      totals: {
        base, tip, total, paid, due: money2(Math.max(0, total - paid)),
        orders: orders.length,
        items: orders.reduce((s, o) => s + (o.items || []).reduce((a, i) => a + Number(i.qty || 0), 0), 0)
      }
    };
  }

  function listTabsMerged(serverTabs, status) {
    const list = Array.isArray(serverTabs) ? serverTabs.slice() : [];
    const locals = readTabs();
    const localClientUuids = new Set(locals.map((t) => t.client_uuid).filter(Boolean));
    let merged = list.filter((t) => !t.client_uuid || !localClientUuids.has(t.client_uuid));
    merged = merged.map((t) => {
      const ov = getOverlay(t.id);
      if (!ov || (!ov.orders.length && !ov.payments.length && ov.tip == null && !ov.closed)) return t;
      const base = money2(Number(t.total || 0) - Number(t.tip || 0) + (ov.orders || []).reduce((s, o) => s + Number(o.total || 0), 0));
      const tip = ov.tip != null ? money2(ov.tip) : money2(Number(t.tip) || 0);
      return {
        ...t,
        status: ov.closed ? 'closed' : t.status,
        closed_at: ov.closed_at || t.closed_at,
        tip, total: money2(base + tip),
        orders_count: Number(t.orders_count || 0) + (ov.orders || []).length
      };
    });
    locals.forEach((t) => {
      const d = localTabDetail(t);
      merged.push({
        id: t.id, local: true, client_uuid: t.client_uuid,
        tab_no: t.tab_no, premises_id: t.premises_id, table_no: t.table_no,
        status: t.status, guests: t.guests, note: t.note,
        opened_at: t.opened_at, closed_at: t.closed_at,
        opened_by_name: t.opened_by_name || null,
        subtotal: d.tab.subtotal, service_charge: d.tab.service_charge,
        tax_amount: d.tab.tax_amount, tip: d.tab.tip, total: d.tab.total, paid: d.tab.paid,
        orders_count: d.orders.length
      });
    });
    if (status && status !== 'all') merged = merged.filter((t) => t.status === status);
    return merged.sort((a, b) => String(b.opened_at || '').localeCompare(String(a.opened_at || '')));
  }

  function queueAction(kind, payload, meta) {
    const given = payload && /^[A-Za-z0-9_-]{8,64}$/.test(String(payload.client_uuid || '')) ? String(payload.client_uuid) : null;
    const row = {
      client_uuid: given || newId(),
      kind,
      payload: payload || {},
      meta: meta || {},
      offline_at: new Date().toISOString(),
      order_key: nextOrderKey(),
      user_id: stateUser() ? stateUser().id : null,
      premises_id: statePremises() ? statePremises().id : null,
      summary: (meta && meta.summary) || { total: 0, items: 0, method: kind },
      status: 'pending',
      attempts: 0,
      error: null
    };
    return putAction(row).then(() => {
      paint();
      schedule(15000);
      if (navigator.onLine) setTimeout(() => { sync(); }, 500);
      return row;
    });
  }

  function queueTabOpen(payload) {
    const uuid = newId();
    const now = new Date().toISOString();
    const p = statePremises() || {};
    const local = {
      id: 'local:' + uuid, local: true, client_uuid: uuid,
      premises_id: p.id || payload.premises_id || null,
      tab_no: 'LOCAL-' + uuid.slice(-6).toUpperCase(),
      table_no: String(payload.table_no || '').trim(),
      status: 'open', guests: Number(payload.guests) || 1, note: payload.note || null,
      opened_at: now, created_at: now,
      opened_by_name: stateUser() ? stateUser().full_name : null,
      subtotal: 0, service_charge: 0, tax_amount: 0, tip: 0, total: 0, paid: 0,
      orders: [], payments: []
    };
    const tabs = readTabs();
    tabs.push(local);
    writeTabs(tabs);
    return queueAction('tab_open', {
      client_uuid: uuid,
      table_no: local.table_no, guests: local.guests, note: local.note,
      premises_id: local.premises_id
    }, { summary: { total: 0, items: 0, method: 'open tab table ' + local.table_no } })
      .then(() => localTabDetail(local));
  }

  function queueTabOrder(tabRef, payload, localOrder) {
    return queueAction('tab_order', {
      tab_ref: String(tabRef),
      items: payload.items || [],
      note: payload.note || null
    }, { summary: { total: Number((localOrder || {}).total) || 0, items: (payload.items || []).length, method: 'tab order' } })
      .then((row) => {
        const order = { ...(localOrder || {}), client_uuid: row.client_uuid, offline: true };
        if (String(tabRef).startsWith('local:')) {
          const tabs = readTabs();
          const t = tabs.find((x) => String(x.id) === String(tabRef));
          if (t) {
            t.orders = t.orders || [];
            t.orders.push(order);
            const d = localTabDetail(t);
            t.subtotal = d.tab.subtotal; t.service_charge = d.tab.service_charge;
            t.tax_amount = d.tab.tax_amount; t.total = d.tab.total;
            writeTabs(tabs);
          }
          return localTabDetail(getLocalTab(tabRef));
        }
        const ov = getOverlay(tabRef);
        ov.orders = ov.orders || [];
        ov.orders.push(order);
        setOverlay(tabRef, ov);
        return getTabDetailOffline(tabRef);
      });
  }

  function queueTabClose(tabRef, payload, localPayments) {
    const tip = money2(payload.tip);
    const payments = (localPayments || payload.payments || []).map((p) => ({
      ...p, amount: money2(p.amount), offline: true
    }));
    return queueAction('tab_close', {
      tab_ref: String(tabRef), tip,
      payments: (payload.payments || []).map((p) => ({
        method: p.method, amount: Number(p.amount) || 0, currency: p.currency || 'USD', reference: p.reference || null
      }))
    }, { summary: { total: tip, items: 0, method: 'close tab' } })
      .then(() => {
        const closedAt = new Date().toISOString();
        if (String(tabRef).startsWith('local:')) {
          const tabs = readTabs();
          const t = tabs.find((x) => String(x.id) === String(tabRef));
          if (t) {
            t.status = 'closed'; t.closed_at = closedAt;
            t.tip = tip; t.payments = payments;
            const d = localTabDetail(t);
            t.total = d.tab.total; t.paid = d.tab.paid;
            writeTabs(tabs);
          }
          return localTabDetail(getLocalTab(tabRef));
        }
        const ov = getOverlay(tabRef);
        ov.closed = true; ov.closed_at = closedAt; ov.tip = tip;
        ov.payments = (ov.payments || []).concat(payments);
        setOverlay(tabRef, ov);
        return getTabDetailOffline(tabRef);
      });
  }

  function queueKitchenBump(orderId, status) {
    return queueAction('kitchen_bump', { order_id: Number(orderId), status },
      { summary: { total: 0, items: 0, method: 'kitchen ' + status } })
      .then((row) => { patchCachedKitchen(orderId, status); return row; });
  }

  function queueReceiptShare(payload) {
    return queueAction('receipt_share', {
      order_id: payload.order_id || null,
      order_client_id: payload.order_client_id || null,
      channel: payload.channel || 'link',
      recipient: payload.recipient || null
    }, { summary: { total: 0, items: 0, method: 'share ' + (payload.channel || 'link') } });
  }

  function queueShiftOpen(payload) {
    return queueAction('shift_open', {
      opening_float: Number((payload || {}).opening_float) || 0
    }, { summary: { total: 0, items: 0, method: 'open shift' } });
  }

  /* ------------------------------ sales queue ------------------------ */

  async function queueSale(payload, snap) {
    const row = {
      client_id: payload.client_id,
      user_id: stateUser() ? stateUser().id : null,
      premises_id: statePremises() ? statePremises().id : null,
      offline_at: new Date().toISOString(),
      order_key: nextOrderKey(),
      payload,
      summary: { total: snap.total, items: snap.items.length, method: snap.method },
      status: 'pending',
      attempts: 0,
      error: null
    };
    row.payload = { ...payload, offline_at: row.offline_at };
    await putSale(row);
    paint();
    schedule(15000);
    return localReceipt(row, snap);
  }

  function localReceipt(row, snap) {
    const p = row.payload;
    const t = snap.totals;
    const paid = (p.payments || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const change = Math.max(0, Math.round((paid - t.total) * 100) / 100);
    const cust = snap.customer || null;
    const acc = cust ? {
      customer_id: cust.id, name: cust.name, phone: cust.phone,
      points: snap.accountPoints != null ? snap.accountPoints : cust.points,
      balance: snap.accountBalance != null ? snap.accountBalance : cust.balance,
      credit_limit: cust.credit_limit
    } : null;
    return {
      offline: true,
      pending: true,
      client_id: row.client_id,
      order: {
        id: null,
        client_id: row.client_id,
        ref: 'OFFLINE-' + row.client_id.slice(-6).toUpperCase(),
        created_at: row.offline_at,
        payment_method: snap.method,
        order_type: p.order_type || 'takeaway',
        table_no: p.table_no || null,
        promo_code: p.promo_code || null,
        subtotal: t.subtotal, discount: t.discount, service_charge: t.service || 0,
        tax_amount: t.tax || 0, delivery_fee: 0, tip: t.tip || 0,
        total: t.total, change_due: change,
        loyalty_earned: snap.loyaltyEarned || 0,
        loyalty_redeemed: snap.loyaltyRedeemed || 0
      },
      items: snap.items,
      payments: p.payments || [],
      change_due: change,
      invoice_url: null,
      receipt_url: null,
      loyalty: snap.loyaltyEarned || snap.loyaltyRedeemed
        ? { earned: snap.loyaltyEarned || 0, redeemed: snap.loyaltyRedeemed || 0 } : null,
      account: acc
    };
  }

  /* ------------------------------- sync ------------------------------ */

  function rememberOrderMap(clientId, order) {
    if (!clientId || !order) return;
    const m = readOrderMap();
    m[clientId] = { order_id: order.id, invoice_token: order.invoice_token, ref: order.ref };
    writeOrderMap(m);
  }

  async function resolveTabRef(ref) {
    const s = String(ref || '');
    if (/^\d+$/.test(s)) return Number(s);
    const uuid = s.replace(/^local:/, '');
    const map = readTabMap();
    if (map[uuid]) return Number(map[uuid]);
    const list = await api('/api/tables/tabs?status=all');
    const hit = (Array.isArray(list) ? list : []).find((t) => t.client_uuid === uuid);
    if (hit) {
      map[uuid] = hit.id;
      writeTabMap(map);
      return Number(hit.id);
    }
    throw Object.assign(new Error('Tab not found on server yet'), { status: 409 });
  }

  async function resolveOrderId(row) {
    const p = row.payload || {};
    if (p.order_id) return Number(p.order_id);
    if (p.order_client_id) {
      const map = readOrderMap();
      if (map[p.order_client_id] && map[p.order_client_id].order_id) return Number(map[p.order_client_id].order_id);
      try {
        const mine = await api('/api/orders/mine');
        const hit = (Array.isArray(mine) ? mine : []).find((o) => o.client_id === p.order_client_id);
        if (hit) { rememberOrderMap(p.order_client_id, hit); return Number(hit.id); }
      } catch (e) { /* fall through */ }
    }
    throw Object.assign(new Error('Receipt order not found yet'), { status: 409 });
  }

  async function handleAction(row) {
    const p = row.payload || {};
    if (row.kind === 'shift_open') {
      const res = await api('/api/shift/open', { method: 'POST', body: { ...p, client_uuid: row.client_uuid } });
      if (res && res.shift) updateCachedShift(res.shift);
      return res;
    }
    if (row.kind === 'tab_open') {
      const res = await api('/api/tables/tabs', { method: 'POST', body: { ...p, client_uuid: row.client_uuid } });
      if (res && res.tab) {
        const map = readTabMap();
        map[row.client_uuid] = res.tab.id;
        writeTabMap(map);
        const tabs = readTabs();
        const t = tabs.find((x) => x.client_uuid === row.client_uuid);
        if (t) { t.synced_id = res.tab.id; t.server_tab_no = res.tab.tab_no; writeTabs(tabs); }
        cacheGet('/api/tables/tabs/' + res.tab.id, res);
      }
      return res;
    }
    if (row.kind === 'tab_order') {
      const tabId = await resolveTabRef(p.tab_ref);
      const res = await api(`/api/tables/tabs/${tabId}/orders`, {
        method: 'POST',
        body: { items: p.items, note: p.note, client_uuid: row.client_uuid }
      });
      // Refresh cached detail so the next offline view includes the server copy.
      try {
        const fresh = await api('/api/tables/tabs/' + tabId);
        cacheGet('/api/tables/tabs/' + tabId, fresh);
      } catch (e) { /* non-fatal */ }
      return res;
    }
    if (row.kind === 'tab_close') {
      const tabId = await resolveTabRef(p.tab_ref);
      const res = await api(`/api/tables/tabs/${tabId}/close`, {
        method: 'POST',
        body: { tip: p.tip, payments: p.payments, client_uuid: row.client_uuid }
      });
      // Remove local optimistic tab + overlay now the server owns it.
      const tabs = readTabs();
      const left = tabs.filter((t) => String(t.id) !== String(p.tab_ref) && t.client_uuid !== String(p.tab_ref).replace(/^local:/, ''));
      writeTabs(left);
      clearOverlay(tabId);
      if (res && res.tab) cacheGet('/api/tables/tabs/' + tabId, res);
      return res;
    }
    if (row.kind === 'kitchen_bump') {
      const res = await api(`/api/kitchen/orders/${p.order_id}`, { method: 'PATCH', body: { status: p.status } });
      patchCachedKitchen(p.order_id, p.status);
      return res;
    }
    if (row.kind === 'receipt_share') {
      const orderId = await resolveOrderId(row);
      return await api(`/api/orders/${orderId}/receipt/share`, {
        method: 'POST',
        body: { channel: p.channel, recipient: p.recipient, client_uuid: row.client_uuid }
      });
    }
    throw new Error('Unknown offline action: ' + row.kind);
  }

  async function allOutbox() {
    const [sales, actions] = await Promise.all([allSales(), allActions()]);
    const out = [];
    sales.forEach((s) => out.push({ ...s, _store: SALES, kind: 'sale', order_key: Number(s.order_key) || new Date(s.offline_at).getTime() * 1000 }));
    actions.forEach((a) => out.push({ ...a, _store: ACTIONS, order_key: Number(a.order_key) || new Date(a.offline_at).getTime() * 1000 }));
    out.sort((a, b) => (Number(a.order_key) || 0) - (Number(b.order_key) || 0));
    return out;
  }

  async function removeRow(row) {
    if (row._store === SALES) return delSale(row.client_id);
    return delAction(row.client_uuid);
  }
  async function saveRow(row) {
    if (row._store === SALES) return putSale(row);
    return putAction(row);
  }

  async function sync() {
    if (syncing) return { sent: 0 };
    if (isBrowserOffline()) { paint(); return { sent: 0, offline: true }; }
    syncing = true;
    let sent = 0;
    try {
      const rows = await allOutbox();
      for (const row of rows) {
        if (row.status === 'failed') continue;
        if (stateUser() && row.user_id && row.user_id !== stateUser().id) continue;
        try {
          let result;
          if (row._store === SALES) {
            result = await api('/api/checkout', { method: 'POST', body: row.payload });
            rememberOrderMap(row.client_id, result && result.order);
          } else {
            result = await handleAction(row);
          }
          await removeRow(row);
          sent += 1;
        } catch (e) {
          if (isNetworkError(e)) { offlineFlag = true; break; }
          if (e.status === 401) { row.error = 'Sign in to sync'; await saveRow(row); break; }
          row.attempts = (row.attempts || 0) + 1;
          row.error = e.message;
          row.status = (e.status === 409 && /shift|tab not found|not found yet/i.test(e.message)) ? 'pending' : 'failed';
          await saveRow(row);
        }
      }
    } finally {
      syncing = false;
      paint();
    }
    if (sent) {
      writeJSON(K.lastSync, new Date().toISOString());
      if (typeof toast === 'function') toast(`${sent} offline change${sent > 1 ? 's' : ''} synced`, 'ok');
      try { window.dispatchEvent(new CustomEvent('til-synced', { detail: { sent } })); } catch (e) { /* ignore */ }
    }
    return { sent };
  }

  function schedule(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      if (navigator.onLine) await sync();
      const left = await allOutbox().catch(() => []);
      if (left.some((r) => r.status === 'pending')) schedule(30000);
    }, ms);
  }

  /* ------------------------------ status UI -------------------------- */

  function pill() {
    let el = document.getElementById('netPill');
    if (!el) {
      const clock = document.getElementById('tillClock');
      if (!clock) return null;
      el = document.createElement('button');
      el.id = 'netPill';
      el.className = 'net-pill';
      el.type = 'button';
      el.addEventListener('click', openQueue);
      clock.parentNode.insertBefore(el, clock);
    }
    return el;
  }

  function banner() {
    let el = document.getElementById('tilOfflineBanner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tilOfflineBanner';
      el.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:9998;display:none;padding:7px 12px;' +
        'background:#9a4a06;color:#fff;font:600 12.5px system-ui,sans-serif;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.3)';
      document.body.appendChild(el);
    }
    return el;
  }

  async function paint() {
    const rows = await allOutbox().catch(() => []);
    const pending = rows.filter((r) => r.status === 'pending').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    const online = navigator.onLine && !offlineFlag;
    const el = pill();
    if (el) {
      el.className = 'net-pill ' + (failed ? 'bad' : !online ? 'off' : pending ? 'warn' : 'ok');
      el.innerHTML = '<i></i>' + (failed ? `${failed} change${failed > 1 ? 's' : ''} need attention`
        : !online ? `Offline${pending ? ' \u00b7 ' + pending + ' queued' : ''}`
        : pending ? `Syncing ${pending}\u2026` : 'Online');
      el.title = 'Offline queue';
    }
    const b = banner();
    const inApp = typeof state !== 'undefined' && state.user;
    const showBanner = inApp && !online;
    b.style.display = showBanner ? 'block' : 'none';
    document.body.style.paddingTop = showBanner ? '31px' : '';
    if (showBanner) {
      const last = cachedAt('/api/me') || (getSession() && getSession().at) || null;
      const stamp = last ? new Date(last).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
      b.textContent = `Offline \u2014 showing last updated data${stamp ? ' from ' + stamp : ''}. ` +
        `Changes are disabled until you reconnect${pending ? ' \u00b7 ' + pending + ' queued' : ''}.`;
    }
  }

  async function openQueue() {
    const rows = await allOutbox();
    const sym = (statePremises() && statePremises().currency_symbol) || '$';
    const label = (r) => r.kind === 'sale' ? `${sym}${Number(r.summary.total).toFixed(2)}`
      : String(r.summary.method || r.kind).replace(/_/g, ' ');
    const body = rows.length ? `<div class="oq-list">${rows.map((r) => `
      <div class="oq-row ${r.status}">
        <div><strong>${esc(label(r))}</strong>
          <span class="oq-meta">${r.kind === 'sale' ? r.summary.items + ' item(s) \u00b7 ' : ''}${new Date(r.offline_at).toLocaleString('en-GB')}</span>
          ${r.error ? `<div class="oq-err">${esc(r.error)}</div>` : ''}</div>
        <div class="oq-actions">
          ${r.status === 'failed' ? `<button class="btn btn-ghost btn-sm" data-retry="${esc(r.client_id || r.client_uuid)}" data-store="${r._store}">Retry</button>
            <button class="btn btn-ghost btn-sm" data-drop="${esc(r.client_id || r.client_uuid)}" data-store="${r._store}">Discard</button>` : '<span class="pill warn">queued</span>'}
        </div>
      </div>`).join('')}</div>`
      : '<div class="empty-state">Nothing queued. Every sale and action has reached the server.</div>';
    openModal({
      title: 'Offline queue',
      subtitle: navigator.onLine ? 'Connected - queued changes sync automatically.' : 'No connection - the till keeps selling and syncs later.',
      body,
      footer: '<button class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary" id="oqSync">Sync now</button>'
    });
    document.getElementById('oqSync').addEventListener('click', async () => { await sync(); closeModal(); });
    document.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', async () => {
      const r = rows.find((x) => String(x.client_id || x.client_uuid) === b.dataset.retry);
      if (r) {
        r.status = 'pending'; r.error = null;
        if (r._store === SALES) await putSale(r); else await putAction(r);
      }
      await sync(); closeModal();
    }));
    document.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', async () => {
      if (!window.confirm('Discard this queued change? It will never reach the books.')) return;
      if (b.dataset.store === SALES) await delSale(b.dataset.drop); else await delAction(b.dataset.drop);
      paint(); closeModal();
    }));
  }

  /* ------------------------------ wiring ----------------------------- */

  window.addEventListener('online', () => { offlineFlag = false; paint(); sync(); });
  window.addEventListener('offline', () => { offlineFlag = true; paint(); });
  setInterval(paint, 5000);
  setTimeout(() => { paint(); if (navigator.onLine) sync(); }, 2500);
  schedule(20000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* non-fatal */ });
    });
  }

  window.TILOffline = {
    newId, isNetworkError, isOffline, isBrowserOffline, noteOffline, noteOnline,
    queueSale, sync, pendingCount: () => allOutbox().then((r) => r.length),
    cacheGet, cachedGet, cachedAt,
    rememberCustomers, rememberCustomer, findCustomerByPhone, findCustomerById,
    saveSession, getSession, updateCachedShift, clearSessionCache,
    cacheKitchen, cachedKitchen, patchCachedKitchen,
    queueAction, queueTabOpen, queueTabOrder, queueTabClose,
    queueKitchenBump, queueReceiptShare, queueShiftOpen,
    getLocalTab, getTabDetailOffline, listTabsMerged, localTabDetail,
    readOrderMap, rememberOrderMap, openQueue
  };
})();
