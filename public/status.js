/* Ntando Till - device + printer status chip (top corner) and shared print helper */
'use strict';
(function () {
  const LS = localStorage;
  let devId = LS.getItem('til_device_id');
  if (!devId) { devId = 'd' + Math.random().toString(36).slice(2, 10); LS.setItem('til_device_id', devId); }
  const devName = () => LS.getItem('til_device_name') || ('Till ' + devId.slice(-3).toUpperCase());
  const esc2 = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  window.TILPrint = {
    isAuto: () => LS.getItem('til_autoprint') === '1',
    setAuto: (v) => LS.setItem('til_autoprint', v ? '1' : '0'),
    print(url) {
      const P = window.TILPrinter;
      if (P && P.connected()) {
        const job = url.includes('print-test') ? P.testPage() : P.printInvoice(url);
        job.then(() => LS.setItem('til_lastprint', String(Date.now()))).catch((e) => {
          if (e.printerProblem) { if (typeof toast === 'function') toast('Receipt NOT printed - ' + e.message + '. Fix the printer, then tap Print again.', 'bad', 9000); return; }
          iframePrint(url);
        });
        return;
      }
      iframePrint(url);
    }
  };
  function iframePrint(url) {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0';
    f.src = url + (url.includes('?') ? '&' : '?') + 'auto=1';
    document.body.appendChild(f);
    LS.setItem('til_lastprint', String(Date.now()));
    setTimeout(() => f.remove(), 60000);
  }

  window.TILStatusPaint = () => paint();
  let list = []; let online = true;
  const chips = [];
  function ensureChips() {
    ['tillClock', 'kClock'].forEach((id) => {
      const clock = document.getElementById(id);
      if (!clock || document.getElementById('devChip-' + id)) return;
      const b = document.createElement('button');
      b.id = 'devChip-' + id; b.className = 'btn btn-ghost btn-sm'; b.style.cssText = 'margin-right:10px;white-space:nowrap';
      b.addEventListener('click', openPanel);
      clock.parentNode.insertBefore(b, clock); chips.push(b);
    });
  }
  function paint() {
    const others = list.filter((d) => d.online).length;
    const auto = window.TILPrint.isAuto();
    chips.forEach((c) => {
      const P = window.TILPrinter; const bad = P && P.bad();
      c.innerHTML = `<span style="color:${online ? '#4ade80' : '#ff6b6b'}">&#9679;</span> ${online ? 'Online' : 'Offline'} &middot; ${others} POS &middot; <span style="${bad ? 'color:#ff6b6b;font-weight:800' : ''}">&#128424; ${P ? P.label() : (auto ? 'Auto' : 'Manual')}</span>`;
      c.style.borderColor = bad ? '#ff6b6b' : '';
    });
  }
  async function beat() {
    if (typeof state === 'undefined' || !state.user) return;
    ensureChips();
    try {
      await api('/api/ops/heartbeat', { method: 'POST', body: { device_id: devId, name: devName(), printer: window.TILPrint.isAuto() ? 'auto' : 'manual', printer_state: window.TILPrinter ? window.TILPrinter.status().code : 'disconnected', last_print: Number(LS.getItem('til_lastprint')) || null } });
      list = (await api('/api/ops/devices')).devices; online = true;
    } catch (e) { online = !!e.status; }
    paint();
  }
  function ago(s) { return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; }
  function openPanel() {
    const lp = Number(LS.getItem('til_lastprint'));
    const rows = list.map((d) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--line);font-size:13px">
      <div><span style="color:${d.online ? '#4ade80' : '#8b95a7'}">&#9679;</span> <b>${esc2(d.name)}</b>${d.id === devId ? ' (this device)' : ''}<br><span style="color:var(--text-faint)">${d.kind === 'kitchen' ? 'Kitchen display' : 'Till'} &middot; ${esc2(d.user)}</span></div>
      <div style="text-align:right">${d.online ? 'online' : 'last seen ' + ago(d.ago)}<br><span style="color:${['no_paper','cover_open','offline','error'].includes(d.printer_state) ? '#ff6b6b' : 'var(--text-faint)'}">&#128424; ${({ready:'printer OK',low_paper:'paper low',no_paper:'OUT OF PAPER',cover_open:'cover open',offline:'printer offline',error:'printer error',unknown:'printer linked'})[d.printer_state] || (d.printer === 'auto' ? 'auto-print' : 'manual')}</span></div></div>`).join('') || '<p>No other devices seen yet.</p>';
    openModal({
      title: 'Connected POS & printer', subtitle: online ? 'Connection to server: OK' : 'No connection to server (sales are saved on this device and sync later)',
      body: `<div class="field"><label>This device name</label><input class="input" id="devName" value="${esc2(devName())}" maxlength="30" /></div>
        <h3 style="font-size:13px;margin:16px 0 4px">POS devices at this premises</h3>${rows}
        <h3 style="font-size:13px;margin:16px 0 4px">Receipt printer</h3>
        <div id="prStatus" style="font-size:14px;font-weight:700"></div>
        <div style="font-size:12px;color:var(--text-faint);margin:2px 0 8px" id="prHint"></div>
        <div id="prBtns" style="display:flex;gap:8px;flex-wrap:wrap"></div>
        <div style="font-size:13px;margin-top:10px">Last receipt sent: ${lp ? new Date(lp).toLocaleTimeString('en-GB') : 'none yet'}</div>
        <label style="display:flex;gap:8px;align-items:center;margin-top:8px;font-size:13px"><input type="checkbox" id="devAuto" ${window.TILPrint.isAuto() ? 'checked' : ''}/> Auto-print receipt after every sale</label>
        <label style="display:flex;gap:8px;align-items:center;margin-top:6px;font-size:13px"><input type="checkbox" id="devDrawer" ${LS.getItem('til_drawer') !== '0' ? 'checked' : ''}/> Open cash drawer on cash sales</label>
        <div style="font-size:13px;margin-top:6px">Paper width <select id="devCols" class="input" style="width:auto;display:inline-block"><option value="42">80 mm</option><option value="32">58 mm</option></select></div>`,
      footer: '<button class="btn btn-ghost" id="devTest">Test print</button><button class="btn btn-primary" data-close>Done</button>'
    });
    document.getElementById('devName').addEventListener('change', (e) => { LS.setItem('til_device_name', e.target.value.trim() || devName()); beat(); });
    document.getElementById('devAuto').addEventListener('change', (e) => { window.TILPrint.setAuto(e.target.checked); paint(); });
    const P = window.TILPrinter;
    document.getElementById('devCols').value = String(P ? P.cols() : 42);
    document.getElementById('devCols').addEventListener('change', (e) => P && P.setCols(e.target.value));
    document.getElementById('devDrawer').addEventListener('change', (e) => LS.setItem('til_drawer', e.target.checked ? '1' : '0'));
    const paintPr = () => {
      if (!P) return;
      const st = P.status(), bad = P.bad(), conn = P.connected();
      const el = document.getElementById('prStatus'); if (!el) return;
      el.style.color = bad ? '#ff6b6b' : (conn ? '#4ade80' : 'inherit');
      el.textContent = conn ? 'Printer: ' + st.text : 'Printer: using Windows print (no status available)';
      document.getElementById('prHint').textContent = conn ? 'Connected directly - the till can see paper, cover and offline status.' : 'Connect the printer directly to see paper / offline status and open the cash drawer.';
      document.getElementById('prBtns').innerHTML = conn ? '<button class="btn btn-ghost btn-sm" id="prDrawer">Open drawer</button><button class="btn btn-ghost btn-sm" id="prOff">Disconnect</button><button class="btn btn-ghost btn-sm" id="prRef">Check now</button>'
        : '<button class="btn btn-primary btn-sm" id="prUsb">Connect printer (USB)</button><button class="btn btn-ghost btn-sm" id="prSer">Connect (serial / COM)</button>';
      const on = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
      const conn2 = (k) => async () => { const r = await P.connect(k); if (!r.ok) toast(r.error, 'bad', 10000); paintPr(); beat(); };
      on('prUsb', conn2('usb')); on('prSer', conn2('serial'));
      on('prOff', async () => { await P.disconnect(); paintPr(); }); on('prRef', async () => { await P.refresh(); paintPr(); });
      on('prDrawer', () => P.openDrawer().catch((e) => toast(e.message, 'bad')));
    };
    paintPr(); window.TILStatusPaint = () => { paint(); paintPr(); };
    document.getElementById('devTest').addEventListener('click', () => { window.TILPrint.print('/print-test.html'); toast('Test page sent to the printer', 'ok'); });
  }
  window.addEventListener('online', beat); window.addEventListener('offline', () => { online = false; paint(); });
  setInterval(beat, 30000); setTimeout(beat, 4000);
})();
