/* v12: mobile-money collection at the till (EcoCash / OneMoney / InnBucks / O'mari via Paynow).
   Adds a "Request payment" button to split-payment rows whose method is a wallet. The sale is only
   accepted by the server once the payment reference is verified Paid. Fail-safe: does nothing if the gateway is off. */
(function () {
  'use strict';
  var WALLETS = ['ecocash', 'onemoney', 'innbucks', 'omari'];
  var cfg = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function note(m, k) { if (window.toast) window.toast(m, k || 'info'); else alert(m); }
  function loadCfg() {
    if (cfg) return Promise.resolve(cfg);
    return window.api('/api/pay/mobile/config').then(function (c) { cfg = c; return c; }, function () { cfg = { enabled: false }; return cfg; });
  }

  function decorate() {
    var wrap = document.getElementById('splitRows');
    if (!wrap) return;
    loadCfg().then(function (c) {
      if (!c.enabled) return;
      Array.prototype.forEach.call(wrap.querySelectorAll('.split-row'), function (row) {
        var sel = row.querySelector('select[data-pm]');
        if (!sel) return;
        var old = row.querySelector('.v12-req');
        var isW = WALLETS.indexOf(sel.value) >= 0;
        if (!isW) { if (old) old.remove(); return; }
        if (old) return;
        var ref = row.querySelector('input[data-pr]');
        var paid = ref && /^TILP/.test(ref.value);
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'btn btn-sm v12-req'; b.style.marginLeft = '4px';
        b.textContent = paid ? 'Paid \u2713' : 'Request payment';
        b.disabled = !!paid;
        b.addEventListener('click', function () { request(row, sel.value, b); });
        row.appendChild(b);
        if (ref) ref.readOnly = true;
      });
    });
  }

  function overlay(html) {
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center';
    o.innerHTML = '<div style="background:var(--surface,#fff);color:var(--text,#111);padding:22px;border-radius:14px;max-width:360px;width:90%;text-align:center;font-family:inherit">' + html + '</div>';
    document.body.appendChild(o);
    return o;
  }

  function request(row, method, btn) {
    var amt = row.querySelector('input[data-pa]');
    var cur = row.querySelector('select[data-pc]');
    var amount = Number(amt && amt.value);
    if (cur && cur.value !== 'USD') return note('Mobile wallets are collected in USD. Set the currency to USD.', 'warn');
    if (!(amount > 0)) return note('Enter the amount first', 'warn');
    var phone = window.prompt('Customer ' + method + ' number (e.g. 0771234567)');
    if (!phone) return;
    btn.disabled = true;
    window.api('/api/pay/mobile/initiate', { method: 'POST', body: { method: method, amount: amount, phone: phone } }).then(function (p) {
      var o = overlay('');
      var box = o.firstChild;
      var stop = false;
      function paint(s) {
        var extra = '';
        if (s.auth_code) extra += '<p style="margin:10px 0">InnBucks code<br><b style="font-size:26px;letter-spacing:2px">' + esc(s.auth_code) + '</b></p><p style="font-size:12px;opacity:.7">Customer enters this in the InnBucks app (Pay / Scan).</p>';
        else if (s.needs_otp) extra += '<input id="v12otp" placeholder="OTP from SMS" style="width:100%;padding:10px;margin:10px 0;font-size:18px;text-align:center"><button id="v12otpGo" class="btn">Submit OTP</button>';
        else extra += '<p style="opacity:.8">Customer must approve on their phone and enter their PIN.</p>';
        box.innerHTML = '<h3 style="margin:0 0 6px">' + esc(method.toUpperCase()) + ' $' + amount.toFixed(2) + '</h3><div style="opacity:.7">' + esc(phone) + '</div>' + extra +
          '<p><b>' + (s.paid ? 'Paid' : esc(s.status)) + '</b></p><button id="v12cancel" class="btn btn-ghost">' + (s.paid ? 'Done' : 'Cancel') + '</button>';
        var c = box.querySelector('#v12cancel'); if (c) c.onclick = function () { stop = true; o.remove(); btn.disabled = false; };
        var g = box.querySelector('#v12otpGo');
        if (g) g.onclick = function () { window.api('/api/pay/mobile/' + p.reference + '/otp', { method: 'POST', body: { otp: box.querySelector('#v12otp').value } }).then(paint, function (e) { note(e.message, 'bad'); }); };
      }
      function done(s) {
        var ref = row.querySelector('input[data-pr]');
        if (ref) { ref.readOnly = false; ref.value = s.reference; ref.dispatchEvent(new Event('input', { bubbles: true })); ref.dispatchEvent(new Event('change', { bubbles: true })); ref.readOnly = true; }
        if (amt) amt.readOnly = true;
        var sel = row.querySelector('select[data-pm]'); if (sel) sel.disabled = true;
        btn.textContent = 'Paid \u2713';
        note('Payment received', 'ok');
        setTimeout(function () { o.remove(); }, 900);
      }
      paint(p);
      (function poll() {
        if (stop) return;
        setTimeout(function () {
          if (stop) return;
          window.api('/api/pay/mobile/' + p.reference).then(function (s) {
            paint(s);
            if (s.paid) return done(s);
            if (['failed', 'cancelled', 'amount_mismatch'].indexOf(s.status) >= 0) { note('Payment ' + s.status + (s.error ? ': ' + s.error : ''), 'bad'); return; }
            poll();
          }, function () { poll(); });
        }, 3000);
      })();
    }, function (e) { btn.disabled = false; note(e.message, 'bad'); });
  }

  var t = null;
  new MutationObserver(function () { clearTimeout(t); t = setTimeout(decorate, 60); }).observe(document.body, { childList: true, subtree: true });
})();
