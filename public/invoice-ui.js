/* Invoice page toolbar (external file: the CSP blocks inline scripts). */
(function () {
  var bar = document.querySelector('.toolbar');
  if (!bar) return;
  var u = location.origin + (bar.getAttribute('data-path') || location.pathname);
  var text = bar.getAttribute('data-share') || '';
  function on(id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); }
  on('pr', function () { window.print(); });
  on('cl', function () { window.close(); });
  var wa = document.getElementById('wa');
  if (wa) wa.href = 'https://wa.me/?text=' + encodeURIComponent(text + u);
  on('cp', function () {
    var b = this;
    (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject())
      .then(function () { b.textContent = 'Copied'; })
      .catch(function () { window.prompt('Copy link', u); });
  });
})();
