/* TIL v10 - "Pro" layer. Purely additive and fail-safe: every block is wrapped so a
   problem in one feature can never stop the till from selling.
   Till : popular strip, smart add-on suggestions, park / recall orders, customer display
   KDS  : urgency colours, new-ticket chime, wait stats
   Back office : live Command Center (run-rate projection, vs yesterday, payment mix, leaderboard) */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var safe = function (name, fn) { try { fn(); } catch (e) { console.warn('[v10:' + name + ']', e); } };
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var pid = function () { try { return (state.premises && state.premises.id) || 'x'; } catch (e) { return 'x'; } };
  var debounce = function (fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; };

  /* ================================================================ TILL */
  safe('popular', function () {
    var pane = $('.menu-pane'), grid = $('#menuGrid');
    if (!pane || !grid) return;
    var strip = document.createElement('div');
    strip.className = 'v10-popular';
    pane.insertBefore(strip, pane.firstChild);
    var key = function () { return 'til-v10-pop-' + pid(); };
    function paint() {
      var counts = LS.get(key(), {}), menu = (typeof state !== 'undefined' && state.menu) || [];
      var top = menu.filter(function (m) { return counts[m.id] && !m.sold_out; })
        .sort(function (a, b) { return counts[b.id] - counts[a.id]; }).slice(0, 6);
      if (!top.length) { strip.style.display = 'none'; return; }
      strip.style.display = '';
      strip.innerHTML = '<span class="v10-pop-label">Popular</span>' + top.map(function (m) {
        return '<button class="v10-chip" data-pop="' + m.id + '">' + esc(m.name) + '<b>' + money(m.price) + '</b></button>';
      }).join('');
    }
    strip.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pop]'); if (!b) return;
      addToCart(Number(b.dataset.pop)); bump(Number(b.dataset.pop));
    });
    function bump(id) {
      var c = LS.get(key(), {}); c[id] = (c[id] || 0) + 1; LS.set(key(), c);
      paint();
    }
    grid.addEventListener('click', function (e) {
      var card = e.target.closest('.menu-card'); if (!card || card.classList.contains('sold-out')) return;
      bump(Number(card.dataset.id));
    }, true);
    new MutationObserver(debounce(function () {
      /* give each category a stable accent colour */
      $$('.menu-card', grid).forEach(function (c) {
        if (c.dataset.v10) return; c.dataset.v10 = 1;
        var cat = ($('.mc-cat', c) || {}).textContent || '', h = 0;
        for (var i = 0; i < cat.length; i++) h = (h * 31 + cat.charCodeAt(i)) % 360;
        c.style.setProperty('--v10-hue', h);
      });
      if (!strip.dataset.init && state.menu && state.menu.length) { strip.dataset.init = 1; paint(); }
    }, 30)).observe(grid, { childList: true });
  });

  safe('suggest', function () {
    var foot = $('.cart-foot'), items = $('#cartItems');
    if (!foot || !items) return;
    var box = document.createElement('div'); box.className = 'v10-suggest';
    foot.parentNode.insertBefore(box, foot);
    var key = function () { return 'til-v10-pairs-' + pid(); };
    function paint() {
      if (!state.cart.size) { box.innerHTML = ''; return; }
      var pairs = LS.get(key(), {}), score = {};
      state.cart.forEach(function (_, id) {
        var row = pairs[id] || {};
        Object.keys(row).forEach(function (o) { if (!state.cart.has(Number(o))) score[o] = (score[o] || 0) + row[o]; });
      });
      var picks = Object.keys(score).sort(function (a, b) { return score[b] - score[a]; }).map(function (id) {
        return state.menu.find(function (m) { return m.id === Number(id) && !m.sold_out; });
      }).filter(Boolean).slice(0, 3);
      box.innerHTML = picks.length ? '<span class="v10-pop-label">Goes well with</span>' + picks.map(function (m) {
        return '<button class="v10-chip" data-sg="' + m.id + '">+ ' + esc(m.name) + '<b>' + money(m.price) + '</b></button>';
      }).join('') : '';
    }
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-sg]'); if (b) addToCart(Number(b.dataset.sg)); });
    new MutationObserver(debounce(paint, 40)).observe(items, { childList: true });
    var pay = $('#payBtn');
    if (pay) pay.addEventListener('click', function () {   /* learn pairings from every charged basket */
      var ids = Array.from(state.cart.keys()); if (ids.length < 2) return;
      var p = LS.get(key(), {});
      ids.forEach(function (a) { ids.forEach(function (b) { if (a !== b) { p[a] = p[a] || {}; p[a][b] = (p[a][b] || 0) + 1; } }); });
      LS.set(key(), p);
    }, true);
  });

  safe('park', function () {
    var clear = $('#clearCart'); if (!clear) return;
    var key = function () { return 'til-v10-parked-' + pid(); };
    var row = clear.parentNode;
    var park = document.createElement('button'); park.className = 'btn btn-ghost'; park.id = 'v10Park'; park.textContent = 'Hold';
    var rec = document.createElement('button'); rec.className = 'btn btn-ghost'; rec.id = 'v10Recall'; rec.textContent = 'Held';
    row.insertBefore(rec, clear); row.insertBefore(park, rec);
    function count() { var n = LS.get(key(), []).length; rec.textContent = n ? 'Held (' + n + ')' : 'Held'; rec.disabled = !n; }
    park.addEventListener('click', function () {
      if (!state.cart.size) return toast('Nothing to hold', 'warn');
      var list = LS.get(key(), []);
      var lines = Array.from(state.cart.values()).map(function (l) { return { id: l.item.id, qty: l.qty }; });
      var total = cartTotals().total;
      list.push({ at: Date.now(), lines: lines, total: total, discount: state.discount || 0 });
      LS.set(key(), list);
      state.cart.clear(); state.discount = 0; renderMenu(); renderCart(); count();
      toast('Order on hold - ' + money(total), 'ok');
    });
    rec.addEventListener('click', function () {
      var list = LS.get(key(), []); if (!list.length) return;
      var ov = document.createElement('div'); ov.className = 'v10-overlay';
      ov.innerHTML = '<div class="v10-dialog"><h3>Held orders</h3>' + list.map(function (p, i) {
        var names = p.lines.map(function (l) { var m = state.menu.find(function (x) { return x.id === l.id; }); return m ? l.qty + 'x ' + esc(m.name) : ''; }).filter(Boolean).join(', ');
        return '<div class="v10-parked"><div><b>' + money(p.total) + '</b> <span>' + new Date(p.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + '</span><div class="v10-sub">' + names + '</div></div>' +
          '<button class="btn btn-primary btn-sm" data-r="' + i + '">Recall</button><button class="btn btn-ghost btn-sm" data-d="' + i + '">Drop</button></div>';
      }).join('') + '<button class="btn btn-ghost btn-block" data-x="1">Close</button></div>';
      document.body.appendChild(ov);
      ov.addEventListener('click', function (e) {
        var t = e.target, r = t.closest('[data-r]'), d = t.closest('[data-d]');
        if (t === ov || t.closest('[data-x]')) return ov.remove();
        if (r) {
          if (state.cart.size && !confirm('Replace the current order?')) return;
          var p = list[Number(r.dataset.r)]; state.cart.clear();
          p.lines.forEach(function (l) { var m = state.menu.find(function (x) { return x.id === l.id; }); if (m) state.cart.set(m.id, { item: m, qty: l.qty }); });
          state.discount = p.discount || 0; list.splice(Number(r.dataset.r), 1); LS.set(key(), list);
          renderMenu(); renderCart(); count(); ov.remove();
        } else if (d) { list.splice(Number(d.dataset.d), 1); LS.set(key(), list); count(); ov.remove(); if (list.length) rec.click(); }
      });
    });
    count();
    new MutationObserver(count).observe($('#till'), { attributes: true, attributeFilter: ['class'] });
  });

  safe('customer-display', function () {
    if (!window.BroadcastChannel) return;
    var ch = new BroadcastChannel('til-customer-display'), last = '';
    function send(extra) {
      var lines = [], t = { subtotal: 0, discount: 0, total: 0 };
      try { lines = Array.from(state.cart.values()).map(function (l) { return { name: l.item.name, qty: l.qty, price: l.item.price }; }); t = cartTotals(); } catch (e) { /* ignore */ }
      var msg = JSON.stringify({ lines: lines, totals: t, store: (state.premises && state.premises.name) || '', extra: extra || null });
      if (msg !== last) { last = msg; ch.postMessage(JSON.parse(msg)); }
    }
    ch.onmessage = function (e) { if (e.data === 'hello') { last = ''; send(); } };
    var items = $('#cartItems'); if (items) new MutationObserver(debounce(function () { send(); }, 40)).observe(items, { childList: true, subtree: true });
    var pay = $('#payBtn'); if (pay) pay.addEventListener('click', function () { if (state.cart.size) send('paying'); });
    var head = $('.cart-head');
    if (head) {
      var b = document.createElement('button'); b.className = 'v10-mini'; b.textContent = 'Display'; b.title = 'Open the customer-facing display on a second screen';
      b.addEventListener('click', function () { window.open('/customer-display.html', 'til-customer-display', 'width=900,height=640'); });
      head.appendChild(b);
    }
  });

  /* ================================================================= KDS */
  safe('kds', function () {
    var kitchen = $('#kitchen'); if (!kitchen) return;
    var bar = kitchen.querySelector('.topbar .tb-spacer'); if (!bar) return;
    var stats = document.createElement('div'); stats.className = 'v10-kstats'; stats.id = 'v10Kstats';
    var snd = document.createElement('button'); snd.className = 'btn btn-ghost btn-sm'; snd.id = 'v10Snd';
    var on = LS.get('til-v10-chime', true);
    function lab() { snd.textContent = on ? 'Chime on' : 'Chime off'; }
    lab();
    snd.addEventListener('click', function () { on = !on; LS.set('til-v10-chime', on); lab(); if (on) beep(); });
    bar.parentNode.insertBefore(stats, bar.nextSibling); bar.parentNode.insertBefore(snd, stats.nextSibling);
    var ctx;
    function beep() {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        [880, 1175].forEach(function (f, i) {
          var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.16;
          o.frequency.value = f; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
          o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.16);
        });
      } catch (e) { /* ignore */ }
    }
    var prevNew = null;
    function scan() {
      var waits = [], overdue = 0;
      $$('.kticket', kitchen).forEach(function (t) {
        var m = (($('.kt-time', t) || {}).textContent || '').match(/(\d+)m/); if (!m) return;
        var mins = Number(m[1]), inReady = t.closest('.kcol.ready');
        t.classList.toggle('v10-warn', !inReady && mins >= 8 && mins < 15);
        t.classList.toggle('v10-late', !inReady && mins >= 15);
        if (!inReady) { waits.push(mins); if (mins >= 15) overdue++; }
      });
      var avg = waits.length ? Math.round(waits.reduce(function (a, b) { return a + b; }, 0) / waits.length) : 0;
      stats.innerHTML = '<span>Avg wait <b>' + avg + 'm</b></span><span class="' + (overdue ? 'v10-bad' : '') + '">Overdue <b>' + overdue + '</b></span>';
      var n = Number((($('#kCountNew') || {}).textContent) || 0);
      if (prevNew !== null && n > prevNew && on) beep();
      prevNew = n;
    }
    new MutationObserver(debounce(scan, 60)).observe(kitchen, { childList: true, subtree: true });
    setInterval(function () { if (!kitchen.classList.contains('hidden') && typeof state !== 'undefined' && state.kitchenRows) renderKitchen(state.kitchenRows); }, 30000);
  });

  /* ======================================================= COMMAND CENTER */
  safe('command-center', function () {
    var nav = $('.bo-sidebar'); if (!nav) return;
    var first = $('.bo-nav-item', nav); if (!first) return;
    var item = document.createElement('button');
    item.className = 'bo-nav-item'; item.dataset.view = 'commandcenter'; item.innerHTML = '<span class="ni">&#9672;</span> Command Center';
    first.parentNode.insertBefore(item, first);
    item.addEventListener('click', function (e) {
      e.stopImmediatePropagation();
      $$('.bo-nav-item').forEach(function (x) { x.classList.toggle('active', x === item); });
      state.view = 'commandcenter'; renderBackoffice();
    });
    var timer = null;
    var ymd = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    var delta = function (a, b) { if (!b) return '<span class="v10-flat">new</span>'; var p = (a - b) / b * 100; return '<span class="' + (p >= 0 ? 'v10-up' : 'v10-down') + '">' + (p >= 0 ? '+' : '') + p.toFixed(1) + '% vs yesterday</span>'; };
    var COLS = ['#ff7a18', '#38bdf8', '#22c55e', '#a78bfa', '#f43f5e', '#eab308'];

    async function view(content) {
      var date = state.boDate || ymd(new Date());
      var d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - 1);
      var res = await Promise.all([
        api('/api/backoffice/overview?date=' + encodeURIComponent(date)),
        api('/api/backoffice/overview?date=' + encodeURIComponent(ymd(d))).catch(function () { return null; }),
        api('/api/live/recent?limit=12').catch(function () { return { events: [] }; })
      ]);
      var o = res[0], y = res[1], live = res[2], isToday = date === ymd(new Date());
      var hrs = {}; o.byHour.forEach(function (h) { hrs[h.hour] = h; });
      var nowH = new Date().getHours(), done = o.totals.sales;
      var yTot = y ? y.totals.sales : 0, proj = null;
      if (isToday && done > 0 && y && y.byHour.length) {
        /* project end of day: sales so far + yesterday's remaining-hours shape, scaled to today's pace */
        var ySoFar = y.byHour.filter(function (h) { return h.hour <= nowH; }).reduce(function (a, h) { return a + h.sales; }, 0);
        var yRest = y.byHour.filter(function (h) { return h.hour > nowH; }).reduce(function (a, h) { return a + h.sales; }, 0);
        proj = done + (ySoFar > 0 ? yRest * (done / ySoFar) : 0);
      }
      var peak = o.byHour.reduce(function (a, h) { return !a || h.sales > a.sales ? h : a; }, null);
      var mt = o.byMethod.reduce(function (a, b) { return a + b.sales; }, 0) || 1, acc = 0;
      var cone = o.byMethod.map(function (m, i) { var s = acc / mt * 100; acc += m.sales; return COLS[i % 6] + ' ' + s + '% ' + (acc / mt * 100) + '%'; }).join(',') || 'var(--line) 0 100%';
      var maxH = Math.max(1, Math.max.apply(null, o.byHour.map(function (h) { return h.sales; }).concat([1])));
      var maxY = y ? Math.max(1, Math.max.apply(null, y.byHour.map(function (h) { return h.sales; }).concat([1]))) : 1;
      var maxP = Math.max(1, Math.max.apply(null, o.premises.map(function (p) { return Number(p.sales); }).concat([1])));
      var maxI = Math.max(1, Math.max.apply(null, o.topItems.map(function (i) { return Number(i.qty); }).concat([1])));
      var bars = Array.from({ length: 24 }, function (_, h) {
        var a = hrs[h] ? hrs[h].sales : 0, b = y && y.byHour.find(function (x) { return x.hour === h; });
        return '<div class="v10-bar' + (isToday && h === nowH ? ' now' : '') + '" title="' + h + ':00 - ' + money(a) + '"><i class="y" style="height:' + (b ? Math.max(2, b.sales / maxY * 100) : 0) + '%"></i><i class="t" style="height:' + (a ? Math.max(3, a / maxH * 100) : 0) + '%"></i><span>' + (h % 3 === 0 ? h : '') + '</span></div>';
      }).join('');
      var evs = (live.events || []).slice().reverse().slice(0, 8).map(function (e) {
        var t = e.ts || e.at || e.created_at;
        return '<li><span>' + esc(e.type || e.topic || 'event') + '</span>' + esc((e.data && (e.data.ref || e.data.total != null && money(e.data.total))) || e.ref || '') + '<em>' + (t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '') + '</em></li>';
      }).join('');
      var openTills = o.premises.reduce(function (a, p) { return a + (Number(p.open_shifts) || 0); }, 0);

      content.innerHTML =
        '<div class="v10-hero"><div><div class="v10-eyebrow">' + (isToday ? 'Live &middot; refreshes every 20s' : esc(date)) + '</div>' +
        '<div class="v10-big">' + money(done) + '</div><div class="v10-sub">' + delta(done, yTot) + ' &middot; ' + o.totals.orders + ' transactions</div></div>' +
        '<div class="v10-hero-r">' + (proj != null ? '<div class="v10-eyebrow">Projected close</div><div class="v10-mid">' + money(proj) + '</div><div class="v10-sub">at current pace</div>' : '<div class="v10-eyebrow">Open tills</div><div class="v10-mid">' + openTills + '</div>') + '</div></div>' +
        '<div class="kpi-grid">' +
        '<div class="kpi"><div class="k-label">Average ticket</div><div class="k-value">' + money(o.totals.avg_ticket) + '</div><div class="k-foot">' + (y ? 'yesterday ' + money(y.totals.avg_ticket) : '') + '</div></div>' +
        '<div class="kpi"><div class="k-label">Peak hour</div><div class="k-value">' + (peak ? peak.hour + ':00' : '-') + '</div><div class="k-foot">' + (peak ? money(peak.sales) + ' / ' + peak.orders + ' orders' : 'no sales yet') + '</div></div>' +
        '<div class="kpi"><div class="k-label">Discounts</div><div class="k-value">' + money(o.totals.discounts) + '</div><div class="k-foot">' + (done + o.totals.discounts ? (o.totals.discounts / (done + o.totals.discounts) * 100).toFixed(1) : '0.0') + '% of gross</div></div>' +
        '<div class="kpi"><div class="k-label">Open tills</div><div class="k-value">' + openTills + '</div><div class="k-foot">' + o.premises.length + ' premises</div></div></div>' +
        '<div class="two-col"><div>' +
        '<div class="panel"><div class="panel-head"><h2>Sales by hour</h2><span class="ph-sub"><i class="v10-key t"></i>today <i class="v10-key y"></i>yesterday</span></div><div class="panel-body"><div class="v10-bars">' + bars + '</div></div></div>' +
        '<div class="panel" style="margin-top:16px"><div class="panel-head"><h2>Premises leaderboard</h2></div><div class="panel-body v10-board">' +
        (o.premises.map(function (p, i) { return '<div class="v10-lrow"><span class="v10-rank">' + (i + 1) + '</span><div class="v10-lmain"><div><b>' + esc(p.name) + '</b> <small>' + esc(p.brand || '') + '</small></div><div class="v10-track"><i style="width:' + (Number(p.sales) / maxP * 100) + '%"></i></div></div><div class="v10-lnum"><b>' + money(p.sales) + '</b><small>' + p.orders + ' orders' + (p.open_shifts ? ' &middot; live' : '') + '</small></div></div>'; }).join('') || '<div class="v6-empty">No premises.</div>') +
        '</div></div></div><div>' +
        '<div class="panel"><div class="panel-head"><h2>Payment mix</h2></div><div class="panel-body v10-mix"><div class="v10-donut" style="background:conic-gradient(' + cone + ')"><span>' + o.totals.orders + '<small>orders</small></span></div><ul>' +
        (o.byMethod.map(function (m, i) { return '<li><i style="background:' + COLS[i % 6] + '"></i>' + esc(m.payment_method) + '<b>' + (m.sales / mt * 100).toFixed(0) + '%</b></li>'; }).join('') || '<li>No payments yet</li>') + '</ul></div></div>' +
        '<div class="panel" style="margin-top:16px"><div class="panel-head"><h2>Best sellers</h2></div><div class="panel-body v10-board">' +
        (o.topItems.slice(0, 6).map(function (i) { return '<div class="v10-lrow"><div class="v10-lmain"><div><b>' + esc(i.name) + '</b></div><div class="v10-track"><i style="width:' + (Number(i.qty) / maxI * 100) + '%"></i></div></div><div class="v10-lnum"><b>' + i.qty + '</b><small>' + money(i.sales) + '</small></div></div>'; }).join('') || '<div class="v6-empty">No items sold.</div>') + '</div></div>' +
        '<div class="panel" style="margin-top:16px"><div class="panel-head"><h2>Live feed</h2></div><div class="panel-body"><ul class="v10-feed">' + (evs || '<li>Waiting for activity...</li>') + '</ul></div></div>' +
        '</div></div>';
    }

    var TITLE = ['Command Center', 'Live trading, run-rate and store ranking'];
    var prev = renderBackoffice;
    renderBackoffice = async function () {
      clearInterval(timer);
      if (state.view !== 'commandcenter') return prev.apply(this, arguments);
      var content = $('#boContent'); $('#boTitle').textContent = TITLE[0]; $('#boSubtitle').textContent = TITLE[1];
      if (!content.querySelector('.v10-hero')) content.innerHTML = '<div class="v6-empty">Loading...</div>';
      try { await view(content); } catch (e) { content.innerHTML = '<div class="v6-empty">' + esc(e.message) + '</div>'; }
      timer = setInterval(function () {
        if (state.view !== 'commandcenter' || $('#backoffice').classList.contains('hidden')) return clearInterval(timer);
        view($('#boContent')).catch(function () { /* keep last frame */ });
      }, 20000);
    };
    $$('.bo-nav-item', nav).forEach(function (b) { if (b !== item) b.addEventListener('click', function () { clearInterval(timer); }); });
  });
  /* ======================================================= STAFF BOARD */
  safe('staff-board', function () {
    var nav = $('.bo-sidebar'); if (!nav) return;
    var first = $$('.bo-nav-item', nav)[1] || $('.bo-nav-item', nav); if (!first) return;
    var item = document.createElement('button');
    item.className = 'bo-nav-item'; item.dataset.view = 'staffboard'; item.innerHTML = '<span class="ni">&#9733;</span> Staff Board';
    first.parentNode.insertBefore(item, first);
    item.addEventListener('click', function (e) {
      e.stopImmediatePropagation();
      $$('.bo-nav-item').forEach(function (x) { x.classList.toggle('active', x === item); });
      state.view = 'staffboard'; renderBackoffice();
    });
    var days = 7;
    async function view(content) {
      var r = await api('/api/backoffice/staff-board?days=' + days), st = r.staff;
      var maxS = Math.max.apply(null, st.map(function (x) { return x.sales; }).concat([1]));
      var tot = st.reduce(function (a, x) { a.s += x.sales; a.o += x.orders; a.v += x.voids; return a; }, { s: 0, o: 0, v: 0 });
      var medal = ['&#129351;', '&#129352;', '&#129353;'];
      content.innerHTML =
        '<div class="v4-bar"><span class="tile-hint">' + esc(r.from) + ' to ' + esc(r.to) + '. Flags appear for void rate over 5%, discounts over 10% of sales, or refunds over 5%.</span><span class="tb-spacer"></span>' +
        '<select class="input" id="sbDays" style="width:auto">' + [1, 7, 14, 30, 90].map(function (n) { return '<option value="' + n + '"' + (n === days ? ' selected' : '') + '>' + (n === 1 ? 'Today' : 'Last ' + n + ' days') + '</option>'; }).join('') + '</select></div>' +
        '<div class="kpi-grid">' +
        '<div class="kpi"><div class="k-label">Staff active</div><div class="k-value">' + st.length + '</div></div>' +
        '<div class="kpi"><div class="k-label">Sales</div><div class="k-value">' + money(tot.s) + '</div></div>' +
        '<div class="kpi"><div class="k-label">Avg ticket</div><div class="k-value">' + money(tot.o ? tot.s / tot.o : 0) + '</div></div>' +
        '<div class="kpi"><div class="k-label">Voids</div><div class="k-value">' + tot.v + '</div></div></div>' +
        '<div class="panel"><div class="panel-head"><h2>Leaderboard</h2></div><div class="panel-body v10-board">' +
        (st.map(function (x, i) {
          return '<div class="v10-lrow"><span class="v10-rank">' + (medal[i] || (i + 1)) + '</span><div class="v10-lmain">' +
            '<div><b>' + esc(x.name) + '</b> <small>' + esc(x.role) + (x.premises ? ' &middot; ' + esc(x.premises) : '') + '</small>' +
            x.flags.map(function (f) { return ' <span class="pill" style="background:#fee2e2;color:#b91c1c">' + esc(f) + '</span>'; }).join('') + '</div>' +
            '<div class="v10-track"><i style="width:' + (x.sales / maxS * 100) + '%"></i></div>' +
            '<small>' + x.orders + ' orders &middot; avg ' + money(x.avg_ticket) + ' &middot; ' + money(x.sales_per_day) + '/day over ' + x.days_worked + ' day' + (x.days_worked === 1 ? '' : 's') +
            ' &middot; voids ' + x.voids + ' (' + x.void_rate.toFixed(1) + '%) &middot; refunds ' + money(x.refunds) + ' &middot; discounts ' + money(x.discounts) + '</small></div>' +
            '<b>' + money(x.sales) + '</b></div>';
        }).join('') || '<div class="v6-empty">No sales in this period.</div>') + '</div></div>';
      var sel = $('#sbDays'); if (sel) sel.addEventListener('change', function () { days = Number(sel.value); renderBackoffice(); });
    }
    var prev = renderBackoffice;
    renderBackoffice = async function () {
      if (state.view !== 'staffboard') return prev.apply(this, arguments);
      var content = $('#boContent'); $('#boTitle').textContent = 'Staff Board'; $('#boSubtitle').textContent = 'Sales, ticket size, voids and refunds per cashier';
      content.innerHTML = '<div class="v6-empty">Loading...</div>';
      try { await view(content); } catch (e) { content.innerHTML = '<div class="v6-empty">' + esc(e.message) + '</div>'; }
    };
  });
})();
