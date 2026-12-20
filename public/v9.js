/* TIL v9 - advanced UI layer. Purely additive; every feature fails safe. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var store = {
    get: function (k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  /* ---- Density: comfortable / compact (more menu items per screen) ---- */
  function applyDensity(d) {
    document.documentElement.setAttribute('data-density', d);
    store.set('til-density', d);
    var b = $('#v9Density'); if (b) b.textContent = d === 'compact' ? '▤ Compact' : '▦ Comfy';
  }

  /* ---- Fullscreen kiosk mode ---- */
  function toggleFs() {
    var el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(function () {});
  }

  /* ---- Inject controls into the till top bar ---- */
  function mountControls() {
    var slot = $('#tillThemeSlot');
    if (!slot || $('#v9Tools')) return;
    var w = document.createElement('div');
    w.id = 'v9Tools'; w.className = 'v9-tools';
    w.innerHTML = '<button type="button" class="theme-btn" id="v9Density" title="Menu density"></button>' +
      '<button type="button" class="theme-btn" id="v9Fs" title="Fullscreen (F11)">⛶</button>' +
      '<button type="button" class="theme-btn" id="v9Help" title="Keyboard shortcuts (?)">?</button>';
    slot.parentNode.insertBefore(w, slot);
    $('#v9Density').addEventListener('click', function () {
      applyDensity(document.documentElement.getAttribute('data-density') === 'compact' ? 'comfy' : 'compact');
    });
    $('#v9Fs').addEventListener('click', toggleFs);
    $('#v9Help').addEventListener('click', showHelp);
    applyDensity(store.get('til-density', 'comfy'));
  }

  /* ---- Shortcut cheat-sheet ---- */
  var SHORTCUTS = [
    ['/', 'Focus menu search'], ['Ctrl K', 'Command palette'], ['?', 'This help'],
    ['D', 'Toggle compact density'], ['Esc', 'Close dialog / clear search']
  ];
  function showHelp() {
    if ($('#v9HelpBg')) return closeHelp();
    var bg = document.createElement('div');
    bg.id = 'v9HelpBg'; bg.className = 'modal-backdrop v9-help-bg';
    bg.innerHTML = '<div class="modal v9-help" role="dialog" aria-label="Keyboard shortcuts"><div class="modal-head"><h2>Keyboard shortcuts</h2></div>' +
      '<div class="v9-help-list">' + SHORTCUTS.map(function (s) {
        return '<div><kbd>' + s[0] + '</kbd><span>' + s[1] + '</span></div>';
      }).join('') + '</div></div>';
    bg.addEventListener('click', function (e) { if (e.target === bg) closeHelp(); });
    document.body.appendChild(bg);
  }
  function closeHelp() { var b = $('#v9HelpBg'); if (b) b.remove(); }

  document.addEventListener('keydown', function (e) {
    var t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    if (e.key === 'Escape') closeHelp();
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '?') { e.preventDefault(); showHelp(); }
    else if (e.key === 'd' || e.key === 'D') {
      if ($('#v9Density')) $('#v9Density').click();
    }
  });

  /* ---- Animated total ---- */
  var lastTotal = null, raf = 0;
  function parseMoney(s) { return parseFloat(String(s).replace(/[^0-9.\-]/g, '')) || 0; }
  function animateTotal(el) {
    var txt = el.textContent, to = parseMoney(txt);
    if (el.dataset.v9busy === '1') return;
    if (lastTotal === null || lastTotal === to) { lastTotal = to; return; }
    var from = lastTotal, start = performance.now(), prefix = txt.replace(/[0-9.,\-\s].*$/, '');
    lastTotal = to;
    el.classList.remove('v9-bump'); void el.offsetWidth; el.classList.add('v9-bump');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.dataset.v9busy = '1';
    cancelAnimationFrame(raf);
    (function step(now) {
      var p = Math.min(1, (now - start) / 320), v = from + (to - from) * (1 - Math.pow(1 - p, 3));
      el.textContent = prefix + v.toFixed(2);
      if (p < 1) raf = requestAnimationFrame(step);
      else { el.textContent = txt; el.dataset.v9busy = '0'; }
    })(start);
  }

  /* ---- De-duplicate identical toasts ---- */
  function dedupeToasts(wrap) {
    var seen = {};
    Array.prototype.slice.call(wrap.children).forEach(function (t) {
      var k = t.textContent.trim();
      if (seen[k]) t.remove(); else seen[k] = 1;
    });
  }

  function boot() {
    mountControls();
    var total = $('#sumTotal');
    if (total) new MutationObserver(function () { animateTotal(total); }).observe(total, { childList: true, characterData: true, subtree: true });
    var tw = $('#toastWrap');
    if (tw) new MutationObserver(function () { dedupeToasts(tw); }).observe(tw, { childList: true });
    /* Till bar is rendered after login, so keep trying to mount controls. */
    new MutationObserver(mountControls).observe(document.body, { childList: true, subtree: true });
    applyDensity(store.get('til-density', 'comfy'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
