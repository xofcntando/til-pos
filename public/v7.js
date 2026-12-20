/* TIL v7 BETA UI - toggle, badge and command palette (Ctrl/Cmd+K).
   Purely additive: it clicks existing back-office nav buttons and never talks
   to the API. The data-ui attribute itself is set early by an inline script
   in index.html so there is no flash of the wrong look. */
(function () {
  'use strict';
  var KEY = 'til-ui';
  var root = document.documentElement;
  function isBeta() { return root.getAttribute('data-ui') === 'beta'; }
  function setUI(v) {
    root.setAttribute('data-ui', v);
    try { localStorage.setItem(KEY, v); } catch (e) { /* private mode */ }
    pill();
  }

  /* ---- floating pill ---- */
  var pillEl = document.createElement('button');
  pillEl.className = 'beta-pill'; pillEl.type = 'button';
  function pill() {
    pillEl.innerHTML = isBeta()
      ? 'Beta UI <kbd>Ctrl K</kbd>'
      : 'Try the new Beta UI';
    pillEl.title = isBeta() ? 'Open command palette' : 'Switch to the Beta UI';
  }
  pillEl.addEventListener('click', function () { isBeta() ? openPal() : setUI('beta'); });
  document.body.appendChild(pillEl); pill();

  /* ---- BETA badge next to the version credit ---- */
  function badge() {
    var c = document.querySelector('.bo-side-foot .credit strong');
    if (c && !c.parentElement.querySelector('.beta-badge')) {
      var b = document.createElement('span'); b.className = 'beta-badge'; b.textContent = 'Beta';
      c.after(b);
    }
  }
  badge(); setInterval(badge, 3000);

  /* ---- command palette ---- */
  var pal = document.createElement('div');
  pal.className = 'beta-pal';
  pal.innerHTML = '<div class="beta-pal-box" role="dialog" aria-label="Command palette">' +
    '<input class="beta-pal-input" placeholder="Jump to a screen or run a command..." autocomplete="off" />' +
    '<div class="beta-pal-list"></div>' +
    '<div class="beta-pal-foot"><span><kbd>Up</kbd> <kbd>Down</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>';
  document.body.appendChild(pal);
  var input = pal.querySelector('input'), list = pal.querySelector('.beta-pal-list');
  var items = [], sel = 0;

  function commands() {
    var cmds = [];
    document.querySelectorAll('.bo-nav-item[data-view]').forEach(function (b) {
      if (b.offsetParent === null && !b.closest('.bo-sidebar')) return;
      var ni = b.querySelector('.ni');
      cmds.push({ icon: ni ? ni.textContent : '>', label: b.textContent.replace(ni ? ni.textContent : '', '').trim(),
        run: function () { b.click(); } });
    });
    ['boRefresh:Refresh data', 'boExport:Export CSV'].forEach(function (s) {
      var p = s.split(':'), el = document.getElementById(p[0]);
      if (el) cmds.push({ icon: '*', label: p[1], run: function () { el.click(); } });
    });
    document.querySelectorAll('[data-theme-btn]').forEach(function (b, i) {
      if (i === 0) cmds.push({ icon: '*', label: 'Change theme', run: function () { b.click(); } });
    });
    cmds.push({ icon: '*', label: isBeta() ? 'Switch to Classic UI' : 'Switch to Beta UI',
      run: function () { setUI(isBeta() ? 'classic' : 'beta'); } });
    return cmds;
  }
  function render() {
    var q = input.value.trim().toLowerCase();
    items = commands().filter(function (c) { return !q || c.label.toLowerCase().indexOf(q) !== -1; });
    sel = Math.min(sel, Math.max(items.length - 1, 0));
    list.innerHTML = '';
    if (!items.length) { list.innerHTML = '<div class="beta-pal-empty">No matches</div>'; return; }
    items.forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'beta-pal-item' + (i === sel ? ' sel' : '');
      b.innerHTML = '<span class="ni"></span><span></span>';
      b.children[0].textContent = c.icon; b.children[1].textContent = c.label;
      b.addEventListener('click', function () { run(c); });
      list.appendChild(b);
    });
  }
  function run(c) { closePal(); c.run(); }
  function openPal() { pal.classList.add('open'); input.value = ''; sel = 0; render(); setTimeout(function () { input.focus(); }, 0); }
  function closePal() { pal.classList.remove('open'); }
  input.addEventListener('input', function () { sel = 0; render(); });
  pal.addEventListener('mousedown', function (e) { if (e.target === pal) closePal(); });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); pal.classList.contains('open') ? closePal() : openPal(); return;
    }
    if (!pal.classList.contains('open')) return;
    if (e.key === 'Escape') closePal();
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
    else if (e.key === 'Enter' && items[sel]) { e.preventDefault(); run(items[sel]); }
  });
})();

/* ---------- v7 beta: easy POS (search, quick discount, shortcuts, logo marks) ---------- */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };

  // BETA mark next to every brand title (till, kitchen, login, back office)
  function marks() {
    document.querySelectorAll('.tb-title, .brand-name, .bo-side-brand .bt').forEach(function (el) {
      if (!el.querySelector('.beta-logo-mark')) {
        var m = document.createElement('span'); m.className = 'beta-logo-mark'; m.textContent = 'BETA'; el.appendChild(m);
      }
    });
  }

  // Menu search - filters visible tiles; re-applied whenever the grid re-renders
  var q = '';
  function applyFilter() {
    var grid = $('#menuGrid'); if (!grid) return;
    var cards = grid.querySelectorAll('.menu-card'), shown = 0;
    cards.forEach(function (c) {
      var hit = !q || c.textContent.toLowerCase().indexOf(q) !== -1;
      c.style.display = hit ? '' : 'none'; if (hit) shown++;
    });
    var nm = grid.querySelector('.beta-nomatch');
    if (q && cards.length && !shown) {
      if (!nm) { nm = document.createElement('div'); nm.className = 'empty-state beta-nomatch'; nm.textContent = 'No items match your search.'; grid.appendChild(nm); }
    } else if (nm) nm.remove();
  }
  function setupSearch() {
    var pane = $('.menu-pane'), tabs = $('#catTabs'), grid = $('#menuGrid');
    if (!pane || !tabs || !grid || $('.beta-search')) return;
    var box = document.createElement('div'); box.className = 'beta-search';
    box.innerHTML = '<input class="input" type="search" placeholder="Search menu..." autocomplete="off" aria-label="Search menu" /><kbd>/</kbd>';
    pane.insertBefore(box, tabs);
    var inp = box.querySelector('input');
    inp.addEventListener('input', function () {
      q = inp.value.trim().toLowerCase();
      if (q) { var all = Array.prototype.find.call(tabs.children, function (t) { return /^all$/i.test(t.textContent.trim()); });
               if (all && !all.classList.contains('active')) all.click(); }
      applyFilter();
    });
    new MutationObserver(applyFilter).observe(grid, { childList: true });
  }

  // Quick discount chips (use the normal Apply button, so manager-PIN rules still run)
  function setupChips() {
    var row = $('.discount-row'), inp = $('#discountInput'), apply = $('#applyDiscount');
    if (!row || !inp || !apply || $('.beta-chips')) return;
    var wrap = document.createElement('div'); wrap.className = 'beta-chips';
    [['5%', .05], ['10%', .10], ['No discount', 0]].forEach(function (d) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'beta-chip'; b.textContent = d[0];
      b.addEventListener('click', function () {
        var sub = parseFloat(($('#sumSubtotal') || {}).textContent.replace(/[^0-9.\-]/g, '')) || 0;
        inp.value = d[1] ? (Math.round(sub * d[1] * 100) / 100).toFixed(2) : '0';
        apply.click();
      });
      wrap.appendChild(b);
    });
    row.parentNode.insertBefore(wrap, row);
  }

  // Shortcuts: / search, F9 charge, Esc clear search
  document.addEventListener('keydown', function (e) {
    if (document.documentElement.getAttribute('data-ui') !== 'beta') return;
    var inp = $('.beta-search input'), tag = (e.target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.key === '/' && !typing && inp && inp.offsetParent) { e.preventDefault(); inp.focus(); }
    else if (e.key === 'Escape' && inp && e.target === inp) { inp.value = ''; q = ''; applyFilter(); inp.blur(); }
    else if (e.key === 'F9') { var pay = $('#payBtn'); if (pay && pay.offsetParent) { e.preventDefault(); pay.click(); } }
  });

  function tick() { marks(); setupSearch(); setupChips(); }
  tick(); setInterval(tick, 1500);
})();

/* ---------- v7 beta: demo login hint on the sign-in screen ---------- */
(function () {
  'use strict';
  var done = false;
  function hint() {
    if (done) return;
    var card = document.querySelector('.login-card');
    if (!card || card.offsetParent === null || card.querySelector('.beta-demo-hint')) return;
    done = true;
    fetch('/api/premises').then(function (r) { return r.json(); }).then(function (list) {
      if (!Array.isArray(list) || !list.some(function (p) { return p.code === 'DEMO'; })) return;
      var d = document.createElement('div'); d.className = 'beta-demo-hint';
      d.innerHTML = '<b>Demo login</b> - choose <b>Demo Store</b>, then <b>Demo Operator</b>, PIN <b>1234</b>. Demo data only.';
      card.appendChild(d);
    }).catch(function () { done = false; });
  }
  setInterval(hint, 1500);
})();
