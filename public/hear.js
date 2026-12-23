/* "Hear Ntandomods": romantic female voice promos for Ntando Till over a soft music bed.
   Shown on the login screen only. Audio starts only when the user taps. */
(function () {
  'use strict';
  var VOICES = [
    { label: 'Warm promo', src: '/audio/v1.mp3' },
    { label: 'With love', src: '/audio/v2.mp3' },
    { label: 'I love Ntandomods', src: '/audio/v3.mp3' },
    { label: 'Tagline', src: '/audio/v4.mp3' }
  ];
  var i = 0, voice = null, bed = null, playing = false;
  var btn = document.createElement('button');
  btn.id = 'hearNtando'; btn.type = 'button'; btn.className = 'hear-chip hidden';
  btn.innerHTML = '<span class="hc-ico">&#128266;</span><span class="hc-txt">Hear Ntandomods</span><span class="hc-bars"><i></i><i></i><i></i></span>';
  document.body.appendChild(btn);

  function stop() {
    playing = false; btn.classList.remove('on');
    btn.querySelector('.hc-txt').textContent = 'Hear Ntandomods';
    if (voice) { voice.pause(); voice = null; }
    if (bed) { bed.pause(); bed = null; }
  }
  function play() {
    stop();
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
    btn.classList.toggle('hidden', !show);
    if (!show && playing) stop();
  }
  var l = document.getElementById('login');
  if (l) new MutationObserver(sync).observe(l, { attributes: true, attributeFilter: ['class'] });
  sync();
})();
