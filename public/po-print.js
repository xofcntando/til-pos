'use strict';
if (new URLSearchParams(location.search).get('auto') === '1') window.addEventListener('load', () => window.print());
