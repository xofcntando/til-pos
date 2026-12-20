/* Demo gallery: one video plays at a time; clear fallback if a video cannot load. */
(function () {
  var vids = Array.prototype.slice.call(document.querySelectorAll('video'));
  vids.forEach(function (v) {
    v.addEventListener('play', function () {
      vids.forEach(function (o) { if (o !== v && !o.paused) o.pause(); });
    });
    function fail() {
      var wrap = v.closest('.vwrap');
      var box = wrap && wrap.querySelector('.vfail');
      if (box) box.classList.add('show');
    }
    var sources = v.querySelectorAll('source');
    if (sources.length) {
      sources[sources.length - 1].addEventListener('error', fail);
    }
    v.addEventListener('error', fail);
  });
})();
