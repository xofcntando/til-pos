(function () {
  var d, inst = document.getElementById('inst'), msg = document.getElementById('msg');
  addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); d = e; inst.hidden = false; });
  inst.addEventListener('click', async function () { if (!d) return; d.prompt(); await d.userChoice; inst.hidden = true; });
  addEventListener('appinstalled', function () { msg.textContent = 'Installed!'; });
  if (matchMedia('(display-mode: standalone)').matches) msg.textContent = 'Already installed on this device.';

  var ua = navigator.userAgent, id = 'windows';
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) id = 'ios';
  else if (/Android/.test(ua)) id = 'android';
  else if (/Mac/.test(ua)) id = 'pc';
  else if (/Linux|CrOS/.test(ua)) id = 'pc';
  var card = document.getElementById(id);
  if (card) { card.classList.add('rec'); var t = card.querySelector('.tag'); if (t) t.hidden = false; }
  document.getElementById('urlbox').textContent = location.origin;
  document.getElementById('copy').addEventListener('click', function () {
    var v = location.origin;
    (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { msg.textContent = 'Link copied.'; }, function () { msg.textContent = v; });
  });
})();
