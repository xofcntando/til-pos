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
