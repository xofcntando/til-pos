/* "Hear Ntandomods": romantic female voice promos for Ntando Till over a soft music bed.
   Shown on the login screen only. Audio starts only when the user taps. */
(function () {
  'use strict';
  var VOICES = [
    { label: 'Warm promo', src: '/audio/v1.mp3' },
    { label: 'With love', src: '/audio/v2.mp3' },
    { label: 'I love Ntandomods', src: '/audio/v3.mp3' },
    { label: 'Tagline', src: '/audio/v4.mp3' },
    { label: 'Ideas to tools', src: '/audio/v5.mp3' },
    { label: 'Every premises', src: '/audio/v6.mp3' },
    { label: 'Software with heart', src: '/audio/v7.mp3' },
    { label: 'For builders', src: '/audio/v8.mp3' },
    { label: 'Two names', src: '/audio/v9.mp3' },
    { label: 'Thank you', src: '/audio/v10.mp3' },
    { label: 'Why: offline', src: '/audio/w1.mp3' },
    { label: 'Why: payments', src: '/audio/w2.mp3' },
    { label: 'Why: every premises', src: '/audio/w3.mp3' },
    { label: 'Why: kitchen', src: '/audio/w4.mp3' },
    { label: 'Why: numbers', src: '/audio/w5.mp3' },
    { label: 'Why: trusted', src: '/audio/w6.mp3' },
    { label: 'More 1', src: '/audio/x1.mp3' },
    { label: 'More 2', src: '/audio/x2.mp3' },
    { label: 'More 3', src: '/audio/x3.mp3' },
    { label: 'More 4', src: '/audio/x4.mp3' },
    { label: 'More 5', src: '/audio/x5.mp3' },
    { label: 'More 6', src: '/audio/x6.mp3' }
  ];
  var i = 0, voice = null, bed = null, playing = false;
  var btn = document.createElement('button');
  btn.id = 'hearNtando'; btn.type = 'button'; btn.className = 'hear-chip hidden';
  btn.innerHTML = '<span class="hc-ico">&#128266;</span><span class="hc-txt">Hear Ntandomods</span><span class="hc-bars"><i></i><i></i><i></i></span>';
  document.body.appendChild(btn);


  /* Romantic ambient background on the login screen: starts on the first tap/keypress
     (browsers block autoplay), loops softly, and can be muted (remembered on this device). */
  var amb = null, ambOn = (function () { try { return localStorage.getItem('til_amb') !== 'off'; } catch (e) { return true; } })();
  var ambBtn = document.createElement('button');
  ambBtn.type = 'button'; ambBtn.className = 'hear-chip amb-chip hidden'; ambBtn.title = 'Background music';
  document.body.appendChild(ambBtn);
  function ambPaint() { ambBtn.innerHTML = ambOn ? '&#127925; Music on' : '&#127925; Music off'; ambBtn.classList.toggle('muted', !ambOn); }
  var ambT = null;
  function ambFade(to, ms) {
    if (!amb) return;
    clearInterval(ambT);
    var a = amb, step = (to - a.volume) / (ms / 60 || 1);
    var t = ambT = setInterval(function () {
      var v = a.volume + step;
      if ((step > 0 && v >= to) || (step <= 0 && v <= to)) { a.volume = Math.max(0, Math.min(1, to)); clearInterval(t); if (to === 0) a.pause(); return; }
      a.volume = Math.max(0, Math.min(1, v));
    }, 60);
  }
  function ambStart() {
    if (!ambOn || playing) return;
    var l = document.getElementById('login'); if (!l || l.classList.contains('hidden')) return;
    if (!amb) { amb = new Audio('/audio/ambient.mp3'); amb.loop = true; amb.volume = 0; }
    if (amb.paused) { var pr = amb.play(); if (pr && pr.catch) pr.catch(function () {}); }
    ambFade(0.6, 2500);
  }
  function ambStop() { ambFade(0, 800); }
  ambBtn.addEventListener('click', function () {
    ambOn = !ambOn; try { localStorage.setItem('til_amb', ambOn ? 'on' : 'off'); } catch (e) { /* ignore */ }
    ambPaint(); ambOn ? ambStart() : ambStop();
  });
  ambPaint();
  var firstGesture = function () { ambStart(); };
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, firstGesture, { passive: true }); });

  function stop() {
    playing = false; btn.classList.remove('on');
    btn.querySelector('.hc-txt').textContent = 'Hear Ntandomods';
    if (voice) { voice.pause(); voice = null; }
    if (bed) { bed.pause(); bed = null; }
    if (typeof ambStart === 'function') ambStart();
  }
  function play() {
    stop();
    ambStop();
    var v = VOICES[i % VOICES.length]; i++;
    voice = new Audio(v.src); voice.volume = 1;
    bed = new Audio('/audio/bed.mp3'); bed.volume = 0.22; bed.loop = true;
    playing = true; btn.classList.add('on');
    btn.querySelector('.hc-txt').textContent = 'Ntandomods';
    var ended = function () {
      // let the music fade out softly after the voice finishes
      var b = bed, t = setInterval(function () {
        if (!b || b.volume <= 0.03) { clearInterval(t); if (b) b.pause(); if (b === bed) stop(); return; }
        b.volume = Math.max(0, b.volume - 0.03);
      }, 150);
    };
    voice.addEventListener('ended', ended);
    voice.addEventListener('error', stop);
    bed.play().catch(function () {});
    voice.play().catch(stop);
  }
  btn.addEventListener('click', function () { playing ? stop() : play(); });

  function sync() {
    var l = document.getElementById('login');
    var show = l && !l.classList.contains('hidden');
    btn.classList.toggle('hidden', !show); ambBtn.classList.toggle('hidden', !show);
    if (!show) { if (playing) stop(); ambStop(); } else ambStart();
  }
  var l = document.getElementById('login');
  if (l) new MutationObserver(sync).observe(l, { attributes: true, attributeFilter: ['class'] });
  sync();
})();
