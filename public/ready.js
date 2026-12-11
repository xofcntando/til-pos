/* Ntando Till - "order ready" alert on the till when the kitchen marks an order ready */
'use strict';
(function () {
  let seen = null; const dismissed = new Set();
  let bar = null; let ctx = null;
  function beep() {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      [880, 1175].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.22; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        o.start(t); o.stop(t + 0.21);
      });
    } catch (e) { /* audio not available */ }
  }
  const short = (ref) => String(ref).split('-').pop();
  function render(orders) {
    const visible = orders.filter((o) => !dismissed.has(o.id));
    if (!visible.length) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:9999;background:#14532d;color:#fff;border-radius:14px;padding:10px 14px;box-shadow:0 8px 28px rgba(0,0,0,.45);max-width:70vw;font-size:14px';
      document.body.appendChild(bar);
      bar.addEventListener('click', (e) => { const id = e.target.dataset && e.target.dataset.done; if (id) { dismissed.add(Number(id)); bar.style.display = 'none'; poll(true); } });
    }
    bar.style.display = 'block';
    bar.innerHTML = '<b>READY FOR PICKUP</b><div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap">' + visible.map((o) =>
      `<button data-done="${o.id}" style="border:0;border-radius:10px;padding:8px 12px;font-size:18px;font-weight:800;background:#fff;color:#14532d;cursor:pointer" title="Tap when collected">#${short(o.ref)}${o.table_no ? ' · T' + String(o.table_no).replace(/[<>&]/g, '') : ''}</button>`).join('') + '</div><div style="font-size:11px;opacity:.8;margin-top:4px">Tap an order when the customer has collected it</div>';
  }
  async function poll() {
    if (typeof state === 'undefined' || !state.user || state.user.role !== 'operator') return;
    try {
      const { orders } = await api('/api/orders/ready');
      const ids = new Set(orders.map((o) => o.id));
      if (seen === null) { seen = ids; }
      else { const fresh = orders.filter((o) => !seen.has(o.id)); if (fresh.length) { beep(); if (typeof toast === 'function') toast('Order #' + short(fresh[0].ref) + ' is ready', 'ok', 5000); } seen = ids; }
      render(orders);
    } catch (e) { /* offline: try again next tick */ }
  }
  document.addEventListener('click', () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); } catch (e) {} }, { once: true });
  setInterval(poll, 8000);
})();
