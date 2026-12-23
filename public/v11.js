/* v11 Controls: cash variance tracker, low stock, daily owner summary (additive, fail-safe). */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function safe(name, fn) { try { fn(); } catch (e) { console.warn('[v11] ' + name + ' disabled:', e); } }

  safe('controls', function () {
    var nav = $('.bo-sidebar'); if (!nav) return;
    var anchor = $$('.bo-nav-item', nav)[1] || $('.bo-nav-item', nav); if (!anchor) return;
    var item = document.createElement('button');
    item.className = 'bo-nav-item'; item.dataset.view = 'controls'; item.innerHTML = '<span class="ni">&#9873;</span> Controls';
    anchor.parentNode.insertBefore(item, anchor);
    item.addEventListener('click', function (e) {
      e.stopImmediatePropagation();
      $$('.bo-nav-item').forEach(function (x) { x.classList.toggle('active', x === item); });
      state.view = 'controls'; renderBackoffice();
    });
    var tab = 'cash', days = 30;
    var pill = function (t, bad) { return ' <span class="pill" style="' + (bad ? 'background:#fee2e2;color:#b91c1c' : 'background:#e0f2fe;color:#075985') + '">' + esc(t) + '</span>'; };
    var sgn = function (n) { return (n > 0 ? '+' : '') + money(n); };
    var tabs = function () {
      return '<div class="v4-bar">' + [['cash', 'Cash variance'], ['stock', 'Low stock'], ['summary', 'Daily summary']].map(function (t) {
        return '<button class="btn btn-sm ' + (tab === t[0] ? 'btn-primary' : 'btn-ghost') + '" data-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join(' ') + '<span class="tb-spacer"></span>' +
        (tab === 'cash' ? '<select class="input" id="cvDays" style="width:auto">' + [7, 30, 90].map(function (n) { return '<option value="' + n + '"' + (n === days ? ' selected' : '') + '>Last ' + n + ' days</option>'; }).join('') + '</select>' : '') + '</div>';
    };

    async function cash() {
      var r = await api('/api/backoffice/cash-variance?days=' + days);
      return tabs() +
        '<div class="kpi-grid"><div class="kpi"><div class="k-label">Net variance</div><div class="k-value" style="color:' + (r.total_variance < 0 ? '#b91c1c' : '#15803d') + '">' + sgn(r.total_variance) + '</div><div class="k-foot">' + r.shifts + ' closed shifts</div></div>' +
        '<div class="kpi"><div class="k-label">Flagged cashiers</div><div class="k-value">' + r.staff.filter(function (s) { return s.flags.length; }).length + '</div></div></div>' +
        '<div class="panel"><div class="panel-head"><h2>By cashier (worst first)</h2></div><div class="panel-body v10-board">' +
        (r.staff.map(function (s) {
          return '<div class="v10-lrow"><div class="v10-lmain"><div><b>' + esc(s.name) + '</b> <small>' + esc(s.premises || '') + '</small>' + s.flags.map(function (f) { return pill(f, true); }).join('') + '</div>' +
            '<small>' + s.shifts + ' shifts &middot; short ' + s.short_count + 'x (' + money(s.short_total) + ') &middot; over ' + s.over_count + 'x (' + money(s.over_total) + ') &middot; worst ' + money(s.worst) + ' &middot; avg ' + sgn(s.avg) + '/shift</small></div>' +
            '<b style="color:' + (s.net < 0 ? '#b91c1c' : '#15803d') + '">' + sgn(s.net) + '</b></div>';
        }).join('') || '<div class="v6-empty">No closed shifts in this period.</div>') + '</div></div>' +
        '<div class="panel" style="margin-top:16px"><div class="panel-head"><h2>Recent shift closes</h2></div><div class="panel-body v10-board">' +
        (r.recent.map(function (x) {
          return '<div class="v10-lrow"><div class="v10-lmain"><div><b>' + esc(x.name) + '</b> <small>' + esc(x.biz_date) + ' &middot; ' + esc(x.premises || '') + '</small></div>' + (x.notes ? '<small>' + esc(x.notes) + '</small>' : '') + '</div><b style="color:' + (x.variance < -0.5 ? '#b91c1c' : x.variance > 0.5 ? '#b45309' : '#15803d') + '">' + sgn(x.variance) + '</b></div>';
        }).join('') || '') + '</div></div>';
    }
    async function stock() {
      var r = await api('/api/backoffice/low-stock');
      return tabs() +
        '<div class="kpi-grid"><div class="kpi"><div class="k-label">Out of stock</div><div class="k-value" style="color:#b91c1c">' + r.out + '</div></div><div class="kpi"><div class="k-label">Running low</div><div class="k-value">' + r.low + '</div></div></div>' +
        '<div class="panel"><div class="panel-head"><h2>Reorder list</h2></div><div class="panel-body v10-board">' +
        (r.items.map(function (i) {
          return '<div class="v10-lrow"><div class="v10-lmain"><div><b>' + esc(i.name) + '</b> <small>' + esc(i.premises || '') + ' &middot; ' + esc(i.category || '') + '</small>' + pill(i.status === 'out' ? 'OUT' : 'LOW', i.status === 'out') + '</div>' +
            '<small>On hand ' + i.stock_qty + ' &middot; alert at ' + i.low_stock_at + '</small></div><b>Order ~' + i.suggested_order + '</b></div>';
        }).join('') || '<div class="v6-empty">Nothing is low. Only items with stock tracking switched on appear here.</div>') + '</div></div>';
    }
    async function summary() {
      var r = await api('/api/backoffice/daily-summary');
      window.__v11sum = r.text;
      return tabs() +
        '<div class="panel"><div class="panel-head"><h2>Owner summary for ' + esc(r.date) + '</h2></div><div class="panel-body">' +
        '<pre id="sumText" style="white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace;margin:0 0 12px">' + esc(r.text || 'No premises.') + '</pre>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" id="sumTo" placeholder="WhatsApp number e.g. +263771234567" style="max-width:280px" />' +
        '<button class="btn btn-primary btn-sm" id="sumWa">Open in WhatsApp</button><button class="btn btn-ghost btn-sm" id="sumCopy">Copy</button></div>' +
        '<div class="tile-hint" style="margin-top:8px">Nothing is sent automatically. "Open in WhatsApp" logs it in the notification outbox and opens WhatsApp for you to press send.</div></div></div>';
    }
    async function view(content) {
      content.innerHTML = '<div class="v6-empty">Loading...</div>';
      content.innerHTML = await (tab === 'cash' ? cash() : tab === 'stock' ? stock() : summary());
      $$('[data-tab]', content).forEach(function (b) { b.addEventListener('click', function () { tab = b.dataset.tab; renderBackoffice(); }); });
      var d = $('#cvDays'); if (d) d.addEventListener('change', function () { days = Number(d.value); renderBackoffice(); });
      var cp = $('#sumCopy'); if (cp) cp.addEventListener('click', function () { navigator.clipboard.writeText(window.__v11sum || '').then(function () { toast('Summary copied', 'ok'); }, function () { toast('Copy failed', 'warn'); }); });
      var wa = $('#sumWa'); if (wa) wa.addEventListener('click', async function () {
        try {
          var q = await api('/api/backoffice/daily-summary/queue', { method: 'POST', body: { to: $('#sumTo').value } });
          window.open(q.wa_url, '_blank', 'noopener');
        } catch (e) { toast(e.message || 'Could not queue', 'warn'); }
      });
    }
    var prev = renderBackoffice;
    renderBackoffice = async function () {
      if (state.view !== 'controls') return prev.apply(this, arguments);
      var content = $('#boContent'); $('#boTitle').textContent = 'Controls'; $('#boSubtitle').textContent = 'Cash variance, low stock and the daily owner summary';
      try { await view(content); } catch (e) { content.innerHTML = '<div class="v6-empty">' + esc(e.message) + '</div>'; }
    };
  });
})();
