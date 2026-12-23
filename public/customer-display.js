(function () {
  'use strict';
  var w = document.getElementById('w'), store = document.getElementById('store');
  var m = function (n) { return '$' + (Number(n) || 0).toFixed(2); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  function welcome() { w.innerHTML = '<div class="welcome"><h2>Welcome</h2><p>Your order will appear here as it is rung up.</p></div>'; }
  function paint(d) {
    if (d.store) store.textContent = d.store;
    if (!d.lines.length) return welcome();
    w.innerHTML = '<div class="list">' + d.lines.map(function (l) {
      return '<div class="row"><span class="q">' + l.qty + '&times;</span><span class="n">' + esc(l.name) + '</span><span class="p">' + m(l.price * l.qty) + '</span></div>';
    }).join('') + '</div><div class="total"><div class="l">Total due</div>' +
      (d.totals.discount ? '<div class="sub"><span>Subtotal</span><span>' + m(d.totals.subtotal) + '</span></div><div class="sub"><span>Discount</span><span>-' + m(d.totals.discount) + '</span></div>' : '') +
      '<div class="big">' + m(d.totals.total) + '</div>' + (d.extra === 'paying' ? '<div class="badge">Ready for payment</div>' : '') + '</div>';
    var list = w.querySelector('.list'); if (list) list.scrollTop = list.scrollHeight;
  }
  if (!window.BroadcastChannel) { w.innerHTML = '<div class="welcome"><h2>Not supported</h2><p>Use a current browser on the same device as the till.</p></div>'; return; }
  var ch = new BroadcastChannel('til-customer-display');
  ch.onmessage = function (e) { if (e.data && e.data.lines) paint(e.data); };
  ch.postMessage('hello');
})();
