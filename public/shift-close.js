/* TIL - redesigned shift close (cash-up). Replaces the old panel; server API unchanged.
   Features: shift summary, per-tender reconciliation with live variance chips, "matches" shortcuts,
   note/denomination counter, forced note on big variance, two-step confirm, end-of-shift report with print. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var r2 = function (n) { return Math.round((Number(n) || 0) * 100) / 100; };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2); };
  var fx = function (v, cur) { return (cur ? cur + ' ' : '') + Math.abs(v).toFixed(2); };
  var E = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var NOTE_LIMIT = 1; /* |cash variance| above this needs an explanation */
  var DENOMS = [100, 50, 20, 10, 5, 2, 1];

  function dur(from) {
    var m = Math.max(0, Math.round((Date.now() - new Date(from).getTime()) / 60000));
    return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }
  function fdt(x) { return new Date(x).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function durBetween(a, b) { var m = Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000)); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; }
  function tone(v) { return Math.abs(v) < 0.005 ? 'ok' : (Math.abs(v) <= NOTE_LIMIT ? 'warn' : 'bad'); }
  function chip(v, has) {
    if (!has) return '<span class="sc-chip idle">not counted</span>';
    var t = tone(v);
    return '<span class="sc-chip ' + t + '">' + (t === 'ok' ? 'Balanced' : (v > 0 ? 'Over ' : 'Short ') + sg(Math.abs(v)).replace('+', '')) + '</span>';
  }

  async function panel() {
    if (!state.shift) { openShiftModal(); return; }
    var data;
    try { data = await api('/api/shift/current'); } catch (e) { toast(e.message, 'bad'); return; }
    if (!data.shift) { state.shift = null; openShiftModal(); return; }
    var s = data.shift, t = data.totals || { orders: 0, sales: 0, cash: 0 };
    var expected = t.expected !== undefined ? t.expected : r2(s.opening_float + t.cash);
    var fo = t.foreign || {}, wl = t.wallets || {};
    var rows = [
      { k: 'USD_CASH', label: 'Cash (USD)', icon: '$', exp: r2(expected), cur: '', main: true },
      { k: 'CARD_VISA', label: 'Card (USD)', icon: '▭', exp: r2(t.card), cur: '' },
      { k: 'ECOCASH', label: 'EcoCash', icon: '◉', exp: r2(wl.ECOCASH), cur: '' },
      { k: 'INNBUCKS', label: 'InnBucks', icon: '◉', exp: r2(wl.INNBUCKS), cur: '' },
      { k: 'ONEMONEY', label: 'OneMoney', icon: '◉', exp: r2(wl.ONEMONEY), cur: '' },
      { k: 'ZIG_CASH', label: 'ZiG cash', icon: 'Z', exp: r2(fo.ZIG), cur: 'ZiG' },
      { k: 'CARD_ZIG', label: 'Card (ZiG)', icon: '▭', exp: r2(t.cardZig), cur: 'ZiG' },
      { k: 'ZAR_CASH', label: 'Rand cash', icon: 'R', exp: r2(fo.ZAR), cur: 'ZAR' }
    ];
    var shown = rows.filter(function (r) { return r.main || r.exp > 0; });
    var hidden = rows.filter(function (r) { return shown.indexOf(r) < 0; });
    var avg = t.orders ? t.sales / t.orders : 0;

    function rowHtml(r, extra) {
      return '<div class="sc-row' + (extra ? ' sc-extra' : '') + '" data-row="' + r.k + '">' +
        '<div class="sc-name"><span class="sc-ico">' + r.icon + '</span><div><b>' + r.label + '</b><small>Expected ' + fx(r.exp, r.cur) + '</small></div></div>' +
        '<div class="sc-in"><input class="input mono" data-c="' + r.k + '" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" />' +
        '<button type="button" class="sc-match" data-match="' + r.k + '" title="Counted equals expected">=</button>' +
        (r.main ? '<button type="button" class="sc-match" data-notes="1" title="Count notes">#</button>' : '') + '</div>' +
        '<div class="sc-var" data-v="' + r.k + '">' + chip(0, false) + '</div></div>' +
        (r.main ? '<div class="sc-denoms hidden" id="scDenoms"><div class="sc-dgrid">' + DENOMS.map(function (d) {
          return '<label><span>$' + d + '</span><input class="input mono" data-d="' + d + '" type="number" min="0" step="1" inputmode="numeric" placeholder="0" /></label>';
        }).join('') + '<label><span>Coins / other</span><input class="input mono" data-d="0" type="number" min="0" step="0.01" placeholder="0.00" /></label></div>' +
        '<div class="sc-dsum">Counted from notes <b id="scDsum">$0.00</b><button type="button" class="btn btn-ghost btn-sm" id="scDuse">Use this amount</button></div></div>' : '');
    }

    var body =
      '<div class="sc-hero"><div><div class="sc-eyebrow">Shift in progress</div><div class="sc-big">' + money(t.sales) + '</div>' +
      '<div class="sc-sub">net sales &middot; ' + t.orders + ' orders</div></div>' +
      '<div class="sc-stats"><div><small>Duration</small><b>' + dur(s.opened_at) + '</b></div><div><small>Avg ticket</small><b>' + money(avg) + '</b></div>' +
      '<div><small>Opening float</small><b>' + money(s.opening_float) + '</b></div><div><small>Cash sales</small><b>' + money(t.cash) + '</b></div></div></div>' +
      '<div class="sc-title">Count what you have</div>' +
      '<div class="sc-table">' + shown.map(function (r) { return rowHtml(r); }).join('') +
      (hidden.length ? '<button type="button" class="sc-more" id="scMore">+ Count other tenders (' + hidden.length + ')</button><div id="scHidden" class="hidden">' +
        hidden.map(function (r) { return rowHtml(r, true); }).join('') + '</div>' : '') + '</div>' +
      '<div class="sc-banner idle" id="scBanner"><div class="sc-bi">&#9679;</div><div><b id="scBt">Enter your cash count</b><small id="scBs">Count the drawer, then tap Review. Expected cash = float + cash sales.</small></div></div>' +
      '<div class="field" style="margin-top:14px"><label>Notes <span id="scReq" class="sc-req hidden">required for variance</span></label>' +
      '<input class="input" id="closeNotes" maxlength="500" placeholder="e.g. short by $2 - change given in error" /></div>';

    openModal({
      title: 'Close shift',
      subtitle: 'Opened ' + new Date(s.opened_at).toLocaleString('en-GB') + ' &middot; ' + E(state.user && (state.user.full_name || state.user.name || state.user.username) || ''),
      body: body,
      footer: '<button class="btn btn-ghost" data-close>Keep selling</button><button class="btn btn-danger" id="scGo" disabled>Review &amp; close</button>'
    });
    var modal = $('#modalRoot .modal'); if (modal) modal.classList.add('sc-modal');
    var byKey = {}; rows.forEach(function (r) { byKey[r.k] = r; });
    var armed = false, go = $('#scGo');

    function val(k) { var i = $('[data-c="' + k + '"]'); return i && i.value !== '' ? Number(i.value) : null; }
    function update() {
      var cash = val('USD_CASH'), worst = 'idle', anyBad = false, cashVar = 0;
      rows.forEach(function (r) {
        var c = val(r.k), cell = $('[data-v="' + r.k + '"]'); if (!cell) return;
        var v = c === null ? 0 : r2(c - r.exp);
        cell.innerHTML = chip(v, c !== null) + (c !== null && Math.abs(v) >= 0.005 ? '<em class="' + tone(v) + '">' + (v > 0 ? '+' : '-') + fx(v, r.cur) + '</em>' : '');
        if (c !== null && tone(v) === 'bad') anyBad = true;
        if (c !== null && tone(v) === 'warn' && worst !== 'bad') worst = 'warn';
        if (r.k === 'USD_CASH' && c !== null) cashVar = v;
      });
      var b = $('#scBanner'), bt = $('#scBt'), bs = $('#scBs');
      var needNote = anyBad;
      if (cash === null) { b.className = 'sc-banner idle'; bt.textContent = 'Enter your cash count'; bs.textContent = 'Count the drawer, then tap Review. Expected cash = float + cash sales.'; }
      else if (anyBad) { b.className = 'sc-banner bad'; bt.textContent = 'Variance detected'; bs.textContent = 'Recount before closing. If the figure stands, add a note explaining it.'; }
      else if (worst === 'warn') { b.className = 'sc-banner warn'; bt.textContent = 'Small variance (within $' + NOTE_LIMIT.toFixed(2) + ')'; bs.textContent = 'Acceptable, but it will be recorded on the audit trail.'; }
      else { b.className = 'sc-banner ok'; bt.textContent = 'Drawer balanced'; bs.textContent = 'Everything counted matches what the system expects.'; }
      $('#scReq').classList.toggle('hidden', !needNote);
      go.disabled = cash === null;
      go.textContent = armed ? 'Confirm & close shift' : 'Review & close';
      go.dataset.needNote = needNote ? '1' : '';
      go.dataset.cashVar = cashVar;
    }
    var root = $('#modalRoot');
    root.addEventListener('input', function (e) {
      if (e.target.matches('[data-c],#closeNotes')) { armed = false; update(); }
      if (e.target.matches('[data-d]')) {
        var sum = $$('[data-d]').reduce(function (a, i) { var d = Number(i.dataset.d), n = Number(i.value) || 0; return a + (d ? d * n : n); }, 0);
        $('#scDsum').textContent = money(sum);
      }
    });
    root.addEventListener('click', function (e) {
      var m = e.target.closest('[data-match]');
      if (m) { var i = $('[data-c="' + m.dataset.match + '"]'); i.value = byKey[m.dataset.match].exp.toFixed(2); armed = false; update(); return; }
      if (e.target.closest('[data-notes]')) { $('#scDenoms').classList.toggle('hidden'); return; }
      if (e.target.closest('#scDuse')) { var v = Number($('#scDsum').textContent.replace('$', '')) || 0; $('[data-c="USD_CASH"]').value = v.toFixed(2); armed = false; update(); return; }
      if (e.target.closest('#scMore')) { $('#scHidden').classList.remove('hidden'); e.target.remove(); }
    });
    go.addEventListener('click', async function () {
      var notes = $('#closeNotes').value.trim();
      if (go.dataset.needNote && notes.length < 3) { toast('Add a note explaining the variance', 'warn'); $('#closeNotes').focus(); return; }
      if (!armed) { armed = true; go.textContent = 'Confirm & close shift'; go.classList.add('sc-armed'); setTimeout(function () { armed = false; go.classList.remove('sc-armed'); if (go.isConnected) update(); }, 6000); return; }
      go.disabled = true; go.textContent = 'Closing...';
      var counts = {};
      rows.forEach(function (r) { if (r.k !== 'USD_CASH') { var c = val(r.k); if (c !== null) counts[r.k] = c; } });
      var snap = {}; rows.forEach(function (r) { snap[r.k] = val(r.k); });
      try {
        var res = await api('/api/shift/close', { method: 'POST', body: { counted_cash: val('USD_CASH') || 0, notes: notes, counts: counts } });
        state.shift = null; closeModal(); renderCart();
        report({ s: (res.shift && res.shift.opened_at) ? res.shift : s, t: t, avg: avg, rows: rows, val: snap, res: res, notes: notes, closedAt: new Date((res.shift && res.shift.closed_at) || Date.now()) });
      } catch (err) { toast(err.message, 'bad'); go.disabled = false; armed = false; update(); }
    });
    update();
  }

  function report(d) {
    var v = d.res.variance, lines = d.rows.filter(function (r) { return d.val[r.k] !== null || r.main; });
    var worst = lines.reduce(function (a, r) { var c = d.val[r.k]; return c === null ? a : Math.max(a, Math.abs(c - r.exp)); }, 0);
    var t = worst < 0.005 ? 'ok' : (worst <= NOTE_LIMIT ? 'warn' : 'bad');
    var table = lines.map(function (r) {
      var c = d.val[r.k], vv = c === null ? null : r2(c - r.exp);
      return '<tr><td>' + r.label + '</td><td>' + fx(r.exp, r.cur) + '</td><td>' + (c === null ? '-' : fx(c, r.cur)) + '</td><td class="' + (vv === null ? '' : tone(vv)) + '">' + (vv === null ? '-' : (vv > 0 ? '+' : vv < 0 ? '-' : '') + fx(vv)) + '</td></tr>';
    }).join('');
    var html = '<div class="sc-done ' + t + '"><div class="sc-check">' + (t === 'ok' ? '&#10003;' : '!') + '</div><div><b>' + (t === 'ok' ? 'Shift closed - balanced' : 'Shift closed - variance recorded') + '</b>' +
      '<small>Cash variance ' + sg(v) + ' &middot; ' + d.closedAt.toLocaleTimeString('en-GB') + '</small></div></div>' +
      '<div class="sc-times"><div><small>Started</small><b>' + fdt(d.s.opened_at) + '</b></div><div class="sc-arrow">&rarr;</div><div><small>Ended</small><b>' + fdt(d.closedAt) + '</b></div><div class="sc-dur"><small>Duration</small><b>' + durBetween(d.s.opened_at, d.closedAt) + '</b></div></div>' +
      '<div class="sc-stats sc-stats-r"><div><small>Net sales</small><b>' + money(d.t.sales) + '</b></div><div><small>Orders</small><b>' + d.t.orders + '</b></div><div><small>Avg ticket</small><b>' + money(d.avg) + '</b></div></div>' +
      '<table class="sc-rt"><thead><tr><th>Tender</th><th>Expected</th><th>Counted</th><th>Variance</th></tr></thead><tbody>' + table + '</tbody></table>' +
      (d.notes ? '<div class="sc-note"><small>Note</small>' + E(d.notes) + '</div>' : '');
    openModal({
      title: 'End-of-shift report', subtitle: E(state.user && (state.user.full_name || state.user.name || state.user.username) || '') + ' &middot; opened ' + new Date(d.s.opened_at).toLocaleString('en-GB'),
      body: html, footer: '<button class="btn btn-ghost" id="scPrint">Print</button><button class="btn btn-ghost" id="scOut">Sign out</button><button class="btn btn-primary" id="scNew">Start new shift</button>'
    });
    var m = $('#modalRoot .modal'); if (m) m.classList.add('sc-modal');
    $('#scNew').addEventListener('click', function () { closeModal(); openShiftModal(); });
    $('#scOut').addEventListener('click', function () { closeModal(); var b = $('#tillLogout'); if (b) b.click(); });
    $('#scPrint').addEventListener('click', function () {
      var w = window.open('', '_blank', 'width=420,height=640'); if (!w) return toast('Allow pop-ups to print', 'warn');
      w.document.write('<html><head><title>Shift report</title><style>body{font:13px/1.5 monospace;padding:16px;max-width:340px}h3{margin:0 0 4px}table{width:100%;border-collapse:collapse}td,th{text-align:right;padding:3px 0;border-bottom:1px dashed #999}td:first-child,th:first-child{text-align:left}.sc-done,.sc-stats{margin:10px 0}small{display:block;color:#555}.sc-stats{display:grid;grid-template-columns:1fr 1fr;gap:6px}</style></head><body><h3>Ntando Till - shift report</h3>' +
        E((state.premises && state.premises.name) || '') + html + '</body></html>');
      w.document.close(); w.focus(); setTimeout(function () { w.print(); }, 250);
    });
  }

  /* live "on shift since" chip beside the Shift button */
  function chipInit() {
    var h = document.querySelector('.cart-head'); if (!h) return;
    var c = document.createElement('span'); c.className = 'sc-live hidden'; c.id = 'scLive'; h.insertBefore(c, h.children[1] || null);
    function tick() {
      var sh = typeof state !== 'undefined' && state.shift;
      if (!sh || !sh.opened_at) { c.classList.add('hidden'); return; }
      c.classList.remove('hidden');
      c.title = 'On shift since ' + new Date(sh.opened_at).toLocaleString('en-GB');
      c.innerHTML = '<i></i><b>' + dur(sh.opened_at) + '</b>';
    }
    tick(); setInterval(tick, 5000);
  }
  function bind() {
    chipInit();
    var b = document.getElementById('shiftBtn'); if (!b) return;
    b.addEventListener('click', function (e) { e.stopImmediatePropagation(); panel(); }, true);
  }
  bind();
})();
