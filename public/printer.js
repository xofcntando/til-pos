/* Ntando Till - direct receipt printer (ESC/POS over WebUSB or Web Serial).
   Gives real status: connected, out of paper, paper low, cover open, offline. Chrome / Edge only. */
'use strict';
(function () {
  const LS = localStorage;
  const state = { kind: null, usb: null, port: null, out: null, inn: null, iface: null, writer: null, reader: null, status: { code: 'disconnected', text: 'Not connected' }, lastOk: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cols = () => Number(LS.getItem('til_printer_cols')) || 42;
  const enc = (s) => Uint8Array.from(String(s).normalize('NFKD').replace(/[^\x20-\x7e]/g, '?').split('').map((c) => c.charCodeAt(0)));
  const cat = (...parts) => { const a = []; parts.forEach((p) => a.push(...(p instanceof Uint8Array ? p : enc(p)))); return Uint8Array.from(a); };
  const C = { init: [0x1b, 0x40], left: [0x1b, 0x61, 0], center: [0x1b, 0x61, 1], boldOn: [0x1b, 0x45, 1], boldOff: [0x1b, 0x45, 0],
    big: [0x1d, 0x21, 0x11], normal: [0x1d, 0x21, 0], feed: (n) => [0x1b, 0x64, n], cut: [0x1d, 0x56, 0x42, 0x03], drawer: [0x1b, 0x70, 0x00, 0x3c, 0x78] };
  const B = (a) => Uint8Array.from(a);

  /* ----------------------------- transport ----------------------------- */
  async function write(bytes) {
    if (state.kind === 'usb') {
      for (let i = 0; i < bytes.length; i += 4096) await state.usb.transferOut(state.out, bytes.slice(i, i + 4096));
    } else if (state.kind === 'serial') {
      await state.writer.write(bytes);
    } else throw new Error('Printer not connected');
  }
  async function queryByte(n) {
    const cmd = B([0x10, 0x04, n]);
    if (state.kind === 'usb') {
      if (state.inn == null) return null;
      await state.usb.transferOut(state.out, cmd);
      const r = await Promise.race([state.usb.transferIn(state.inn, 8), sleep(1500).then(() => null)]);
      return r && r.data && r.data.byteLength ? r.data.getUint8(0) : null;
    }
    if (state.kind === 'serial') {
      await state.writer.write(cmd);
      const r = await Promise.race([state.reader.read(), sleep(1500).then(() => null)]);
      return r && r.value && r.value.length ? r.value[0] : null;
    }
    return null;
  }

  /* ------------------------------ status ------------------------------ */
  async function refresh() {
    if (!state.kind) return setStatus('disconnected', 'Not connected');
    try {
      const s1 = await queryByte(1);      // online / offline
      if (s1 === null) { setStatus('unknown', 'Connected (status not supported)'); state.lastOk = Date.now(); return; }
      const s2 = await queryByte(2);      // cover, paper feed, error
      const s4 = await queryByte(4);      // paper sensor
      state.lastOk = Date.now();
      if (s4 !== null && (s4 & 0x60)) return setStatus('no_paper', 'OUT OF PAPER');
      if (s2 !== null && (s2 & 0x04)) return setStatus('cover_open', 'Cover open');
      if (s2 !== null && (s2 & 0x40)) return setStatus('error', 'Printer error');
      if (s1 & 0x08) return setStatus('offline', 'Printer offline');
      if (s4 !== null && (s4 & 0x0c)) return setStatus('low_paper', 'Paper running low');
      setStatus('ready', 'Ready');
    } catch (e) { setStatus('disconnected', 'Lost connection - plug it back in'); state.kind = null; }
  }
  let lastCode = null;
  function setStatus(code, text) {
    state.status = { code, text };
    if (code !== lastCode) {
      if (['no_paper', 'cover_open', 'offline', 'error', 'low_paper'].includes(code) && typeof toast === 'function') toast('Printer: ' + text, code === 'low_paper' ? 'warn' : 'bad', 7000);
      lastCode = code;
    }
    if (window.TILStatusPaint) window.TILStatusPaint();
  }

  /* ------------------------------ connect ------------------------------ */
  async function openUSB(dev) {
    await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);
    let found = null;
    for (const itf of dev.configuration.interfaces) for (const alt of itf.alternates) {
      const outs = alt.endpoints.filter((e) => e.direction === 'out' && e.type === 'bulk');
      if (outs.length && (alt.interfaceClass === 7 || !found)) found = { itf, alt, out: outs[0], inn: alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk') };
    }
    if (!found) throw new Error('No printer interface found on this USB device');
    await dev.claimInterface(found.itf.interfaceNumber);
    Object.assign(state, { kind: 'usb', usb: dev, out: found.out.endpointNumber, inn: found.inn ? found.inn.endpointNumber : null });
    LS.setItem('til_printer_kind', 'usb');
  }
  async function openSerial(port) {
    await port.open({ baudRate: Number(LS.getItem('til_printer_baud')) || 9600 });
    state.writer = port.writable.getWriter(); state.reader = port.readable.getReader();
    Object.assign(state, { kind: 'serial', port });
    LS.setItem('til_printer_kind', 'serial');
  }
  async function connect(kind) {
    try {
      if (kind === 'usb') {
        if (!navigator.usb) throw new Error('This browser has no USB printer support. Use Chrome or Edge.');
        await openUSB(await navigator.usb.requestDevice({ filters: [{ classCode: 7 }, { classCode: 0xff }, { classCode: 0 }] }));
      } else {
        if (!navigator.serial) throw new Error('This browser has no serial printer support. Use Chrome or Edge.');
        await openSerial(await navigator.serial.requestPort());
      }
      await refresh();
      return { ok: true };
    } catch (e) {
      const msg = /claim|access|denied|busy|Unable/i.test(e.message || e.name)
        ? 'Windows is holding this printer with its own driver. Use "Connect (serial)" or install the WinUSB driver once with Zadig - see the setup note.'
        : (e.message || String(e));
      return { ok: false, error: msg };
    }
  }
  async function autoReconnect() {
    try {
      const kind = LS.getItem('til_printer_kind');
      if (kind === 'usb' && navigator.usb) { const d = (await navigator.usb.getDevices())[0]; if (d) await openUSB(d); }
      else if (kind === 'serial' && navigator.serial) { const p = (await navigator.serial.getPorts())[0]; if (p) await openSerial(p); }
      await refresh();
    } catch (e) { setStatus('disconnected', 'Not connected'); }
  }
  async function disconnect() {
    try { if (state.usb) await state.usb.close(); if (state.writer) state.writer.releaseLock(); if (state.reader) state.reader.releaseLock(); if (state.port) await state.port.close(); } catch (e) {}
    Object.assign(state, { kind: null, usb: null, port: null, writer: null, reader: null });
    LS.removeItem('til_printer_kind'); setStatus('disconnected', 'Not connected');
  }

  /* ------------------------------ printing ------------------------------ */
  const row = (l, r, w) => { l = String(l); r = String(r); const sp = Math.max(1, w - l.length - r.length); return l.length + r.length + 1 > w ? l.slice(0, w - r.length - 1) + ' ' + r : l + ' '.repeat(sp) + r; };
  function receiptBytes(d) {
    const w = cols(), o = d.order, p = d.premises || {}, sym = p.currency_symbol || '$';
    const m = (n) => sym + (Number(n) || 0).toFixed(2), rule = '-'.repeat(w);
    const parts = [B(C.init), B(C.center), B(C.boldOn), B(C.big), (d.brand && d.brand.name) || p.name || 'RECEIPT', '\n', B(C.normal), B(C.boldOff)];
    if (p.name) parts.push(p.name, '\n'); if (p.address) parts.push(p.address, '\n'); if (p.phone) parts.push('Tel ' + p.phone, '\n');
    parts.push(B(C.left), rule, '\n', row('Receipt ' + o.ref, '', w), '\n', new Date(o.created_at).toLocaleString('en-GB'), '\n', rule, '\n');
    d.items.forEach((i) => { parts.push(row(i.qty + ' x ' + i.name, m(i.line_total), w), '\n'); });
    parts.push(rule, '\n');
    if (Number(o.discount) > 0) parts.push(row('Discount', '-' + m(o.discount), w), '\n');
    if (Number(o.tax_amount) > 0) parts.push(row('Tax', m(o.tax_amount), w), '\n');
    parts.push(B(C.boldOn), row('TOTAL', m(o.total), w), '\n', B(C.boldOff));
    (d.payments || []).forEach((x) => parts.push(row(String(x.method).toUpperCase(), m(x.amount), w), '\n'));
    if (Number(o.change_due) > 0) parts.push(row('Change', m(o.change_due), w), '\n');
    if (o.status === 'void') parts.push(B(C.center), '** VOIDED **\n', B(C.left));
    parts.push(B(C.center), '\n', ((d.brand && d.brand.receipt_footer) || 'Thank you!') + '\n', B(C.feed(4)), B(C.cut));
    const hasCash = (d.payments || []).some((x) => x.method === 'cash') || o.payment_method === 'cash';
    return { bytes: cat(...parts), drawer: hasCash };
  }
  async function guard() {
    if (!state.kind) throw new Error('Printer not connected');
    await refresh();
    if (['no_paper', 'cover_open', 'offline', 'error', 'disconnected'].includes(state.status.code)) { const e = new Error(state.status.text); e.printerProblem = true; throw e; }
  }
  async function printInvoice(url) {
    await guard();
    const token = String(url).split('?')[0].split('/').pop();
    const r = await fetch('/api/invoice/' + token, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('Could not load receipt');
    const { bytes, drawer } = receiptBytes(await r.json());
    await write(bytes);
    if (drawer && LS.getItem('til_drawer') !== '0') await write(B(C.drawer));
    setTimeout(refresh, 800);
  }
  async function testPage() {
    await guard();
    await write(cat(B(C.init), B(C.center), B(C.boldOn), B(C.big), 'NTANDO TILL\n', B(C.normal), B(C.boldOff), 'PRINTER TEST\n', new Date().toLocaleString('en-GB') + '\n', '-'.repeat(cols()) + '\n', 'If you can read this, the\nprinter is working.\n', B(C.feed(4)), B(C.cut)));
    setTimeout(refresh, 800);
  }
  async function openDrawer() { await guard(); await write(B(C.drawer)); }

  window.TILPrinter = {
    connected: () => !!state.kind, status: () => state.status, connect, disconnect, refresh, printInvoice, testPage, openDrawer,
    label: () => ({ ready: 'Printer OK', low_paper: 'Paper low', no_paper: 'NO PAPER', cover_open: 'Cover open', offline: 'Printer offline', error: 'Printer error', unknown: 'Printer linked', disconnected: 'Windows print' })[state.status.code] || 'Printer',
    bad: () => ['no_paper', 'cover_open', 'offline', 'error'].includes(state.status.code),
    setCols: (n) => LS.setItem('til_printer_cols', String(n)), cols
  };
  setTimeout(autoReconnect, 1500);
  setInterval(() => { if (state.kind) refresh(); }, 10000);
  if (navigator.usb) navigator.usb.addEventListener('disconnect', () => { if (state.kind === 'usb') { state.kind = null; setStatus('disconnected', 'Printer unplugged'); } });
})();
