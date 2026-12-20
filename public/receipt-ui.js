/* Digital receipt page actions (external file: CSP blocks inline scripts). */
(function () {
  var copy = document.getElementById('rcCopy');
  if (copy) copy.addEventListener('click', function () {
    var url = copy.getAttribute('data-url') || location.href;
    var done = function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy link'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done).catch(function () { window.prompt('Copy link', url); });
    else window.prompt('Copy link', url);
  });
  var pr = document.getElementById('rcPrint');
  if (pr) pr.addEventListener('click', function () { window.print(); });

  /* Offline notice: this page is server-rendered, so sharing/opening the
     public link needs a connection. */
  function offlineBanner() {
    var el = document.getElementById('rcOffline');
    if (navigator.onLine) { if (el) el.style.display = 'none'; return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'rcOffline';
      el.style.cssText = 'margin:0 0 12px;padding:10px 12px;border-radius:11px;background:#9a4a06;color:#fff;font:600 12.5px system-ui,sans-serif;text-align:center';
      el.textContent = 'You are offline — reconnect to share this receipt or open its public link.';
      var wrap = document.querySelector('.wrap');
      if (wrap && wrap.firstChild) wrap.insertBefore(el, wrap.firstChild);
    }
    el.style.display = 'block';
  }
  window.addEventListener('online', offlineBanner);
  window.addEventListener('offline', offlineBanner);
  offlineBanner();
})();
