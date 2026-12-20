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
})();
