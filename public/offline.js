/* ==========================================================================
   TIL v5 - offline-first till
   Built by NK-Mods x Ntandomods

   When the connection drops, the till keeps selling. Sales are written to
   IndexedDB with a client-made id and the real time they were rung, then
   replayed to /api/checkout the moment the network (or the session) is back.
   The server treats the client id as an idempotency key, so a flaky
   connection can never create the same sale twice.
   ========================================================================== */
'use strict';

(function () {
  const DB_NAME = 'til-offline';
  const STORE = 'sales';
  let dbp = null;
  let syncing = false;
  let timer = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: 'client_id' });
          s.createIndex('at', 'offline_at');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbp.catch(() => { /* surfaced to callers; keep the rejection from going unhandled */ });
    return dbp;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let out;
      Promise.resolve(fn(store)).then((v) => { out = v; }).catch(reject);
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const all = () => tx('readonly', (s) => reqP(s.getAll())).then((rows) =>
    (rows || []).sort((a, b) => String(a.offline_at).localeCompare(String(b.offline_at))));
  const put = (row) => tx('readwrite', (s) => reqP(s.put(row)));
  const del = (id) => tx('readwrite', (s) => reqP(s.delete(id)));

  function newId() {
    const a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return 'c' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  const isNetworkError = (e) => !!e && !e.status;

  /* ------------------------------ queue ------------------------------ */

  /** Store a sale that could not reach the server; returns a local receipt. */
  async function queueSale(payload, snap) {
    const row = {
      client_id: payload.client_id,
      user_id: state.user ? state.user.id : null,
      premises_id: state.premises ? state.premises.id : null,
      offline_at: new Date().toISOString(),
      payload,
      summary: { total: snap.total, items: snap.items.length, method: snap.method },
      status: 'pending',
      attempts: 0,
      error: null
    };
    row.payload = { ...payload, offline_at: row.offline_at };
    await put(row);
    paint();
    schedule(15000);
    return localReceipt(row, snap);
  }

  function localReceipt(row, snap) {
    const p = row.payload;
    const t = snap.totals;
    const paid = p.payments.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const change = Math.max(0, Math.round((paid - t.total) * 100) / 100);
    return {
      offline: true,
      order: {
        ref: 'OFFLINE-' + row.client_id.slice(-6).toUpperCase(),
        created_at: row.offline_at,
        payment_method: snap.method,
        order_type: p.order_type || 'takeaway',
        table_no: p.table_no || null,
        promo_code: p.promo_code || null,
        subtotal: t.subtotal, discount: t.discount, service_charge: t.service || 0,
        tax_amount: t.tax || 0, delivery_fee: 0, total: t.total, change_due: change
      },
      items: snap.items,
      payments: p.payments,
      change_due: change,
      invoice_url: null,
      loyalty: null
    };
  }

  /* ------------------------------- sync ------------------------------ */

  async function sync() {
    if (syncing) return { sent: 0 };
    syncing = true;
    let sent = 0;
    try {
      const rows = await all();
      for (const row of rows) {
        if (row.status === 'failed') continue;
        if (state.user && row.user_id && row.user_id !== state.user.id) continue; // another cashier's queue
        try {
          await api('/api/checkout', { method: 'POST', body: row.payload });
          await del(row.client_id);
          sent += 1;
        } catch (e) {
          if (isNetworkError(e)) break;                       // still offline - try later
          if (e.status === 401) { row.error = 'Sign in to sync'; await put(row); break; }
          row.attempts += 1;
          row.error = e.message;
          // No open shift is recoverable: keep waiting. Anything else needs a human.
          row.status = e.status === 409 && /shift/i.test(e.message) ? 'pending' : 'failed';
          await put(row);
        }
      }
    } finally {
      syncing = false;
      paint();
    }
    if (sent && typeof toast === 'function') toast(`${sent} offline sale${sent > 1 ? 's' : ''} synced`, 'ok');
    return { sent };
  }

  function schedule(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      if (navigator.onLine) await sync();
      const left = await all().catch(() => []);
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

  async function paint() {
    const el = pill();
    if (!el) return;
    const rows = await all().catch(() => []);
    const pending = rows.filter((r) => r.status === 'pending').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    const online = navigator.onLine;
    el.className = 'net-pill ' + (failed ? 'bad' : !online ? 'off' : pending ? 'warn' : 'ok');
    el.innerHTML = '<i></i>' + (failed ? `${failed} sale${failed > 1 ? 's' : ''} need attention`
      : !online ? `Offline${pending ? ' \u00b7 ' + pending + ' queued' : ''}`
      : pending ? `Syncing ${pending}\u2026` : 'Online');
    el.title = 'Offline sales queue';
  }

  async function openQueue() {
    const rows = await all();
    const sym = (state.premises && state.premises.currency_symbol) || '$';
    const body = rows.length ? `<div class="oq-list">${rows.map((r) => `
      <div class="oq-row ${r.status}">
        <div><strong>${sym}${Number(r.summary.total).toFixed(2)}</strong>
          <span class="oq-meta">${r.summary.items} item(s) \u00b7 ${esc(r.summary.method)} \u00b7 ${new Date(r.offline_at).toLocaleString('en-GB')}</span>
          ${r.error ? `<div class="oq-err">${esc(r.error)}</div>` : ''}</div>
        <div class="oq-actions">
          ${r.status === 'failed' ? `<button class="btn btn-ghost btn-sm" data-retry="${esc(r.client_id)}">Retry</button>
            <button class="btn btn-ghost btn-sm" data-drop="${esc(r.client_id)}">Discard</button>` : '<span class="pill warn">queued</span>'}
        </div>
      </div>`).join('')}</div>`
      : '<div class="empty-state">Nothing queued. Every sale has reached the server.</div>';
    openModal({
      title: 'Offline sales',
      subtitle: navigator.onLine ? 'Connected - queued sales sync automatically.' : 'No connection - the till keeps selling and syncs later.',
      body,
      footer: '<button class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary" id="oqSync">Sync now</button>'
    });
    const root = document.getElementById('modal') || document;
    document.getElementById('oqSync').addEventListener('click', async () => { await sync(); closeModal(); });
    root.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', async () => {
      const r = rows.find((x) => x.client_id === b.dataset.retry);
      r.status = 'pending'; r.error = null; await put(r); await sync(); closeModal();
    }));
    root.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', async () => {
      if (!window.confirm('Discard this sale? It will never reach the books.')) return;
      await del(b.dataset.drop); paint(); closeModal();
    }));
  }

  /* ------------------------------ wiring ----------------------------- */

  window.addEventListener('online', () => { paint(); sync(); });
  window.addEventListener('offline', paint);
  setInterval(paint, 5000);
  setTimeout(() => { paint(); if (navigator.onLine) sync(); }, 2500);
  schedule(20000);

  // Service worker: app shell + last-known menu so a reload still works offline.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* non-fatal */ });
    });
  }

  window.TILOffline = { newId, isNetworkError, queueSale, sync, pendingCount: () => all().then((r) => r.length) };
})();
