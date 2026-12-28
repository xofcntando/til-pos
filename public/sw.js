/* TIL service worker - app shell + last-known read data so a reload while
   offline still opens the till, kitchen board and back office. Writes are
   never cached; they are queued in IndexedDB by offline.js and replayed. */
'use strict';

const VERSION = 'ntando-v10-pro-12';
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;

const SHELL_FILES = [
  '/', '/index.html', '/demo.html',
  '/styles.css', '/v3.css', '/v4.css', '/v5.css', '/v6.css', '/v7.css', '/v8.css', '/v9.css', '/v9.js', '/v10.css', '/v10.js', '/v11.js', '/v12.js', '/hear.js', '/hear.css', '/shift-close.css', '/shift-close.js', '/customer-display.html', '/customer-display.js', '/demo.css', '/demo.js', '/install.js',
  '/v7-boot.js', '/app.js', '/v3.js', '/v4.js', '/v5.js', '/v6.js', '/v7.js', '/v8.js',
  '/offline.js', '/printer.js', '/status.js', '/ready.js', '/staff.js',
  '/invoice-ui.js', '/receipt-ui.js', '/po-print.js', '/po-print.css',
  '/logo.svg', '/logo-mark.svg', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/favicon-32.png', '/icons/apple-touch-icon.png'
];

// Read-only GET endpoints that are safe to serve from cache when offline.
const CACHEABLE_API = [
  /^\/api\/me$/,
  /^\/api\/menu$/,
  /^\/api\/menu\/all$/,
  /^\/api\/manage\/menu(\?.*)?$/,
  /^\/api\/manage\/brands(\?.*)?$/,
  /^\/api\/brands$/,
  /^\/api\/premises$/,
  /^\/api\/config\/\d+$/,
  /^\/api\/shift\/current$/,
  /^\/api\/order-types$/,
  /^\/api\/verticals$/,
  /^\/api\/fx$/,
  /^\/api\/customers(\?.*)?$/,
  /^\/api\/customers\/lookup(\?.*)?$/,
  /^\/api\/customers\/accounts\/summary(\?.*)?$/,
  /^\/api\/customers\/\d+(\/ledger)?$/,
  /^\/api\/tables\/tabs(\?.*)?$/,
  /^\/api\/tables\/tabs\/\d+$/,
  /^\/api\/kitchen\/orders$/,
  /^\/api\/orders\/mine$/,
  /^\/api\/orders\/\d+\/receipt$/,
  /^\/api\/receipts\/recent(\?.*)?$/,
  /^\/api\/receipts\/shares(\?.*)?$/,
  /^\/api\/promotions(\?.*)?$/,
  /^\/api\/backoffice\/.+/,
  /^\/api\/insights\/.+/,
  /^\/api\/manage\/premises$/,
  /^\/api\/inventory(\?.*)?$/,
  /^\/api\/expenses(\?.*)?$/,
  /^\/api\/profit-loss(\?.*)?$/,
  /^\/api\/turnover(\?.*)?$/
];

const OFFLINE_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - Ntando Till</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e13;color:#e8ecf2;font:16px/1.5 system-ui,sans-serif;padding:24px;text-align:center}
.box{max-width:420px;background:#141923;border:1px solid #232b3a;border-radius:18px;padding:28px}
h1{font-size:22px;margin:0 0 8px}p{color:#93a1b5;margin:0 0 18px}a{display:inline-block;padding:12px 20px;border-radius:11px;background:#ff7a18;color:#1a1005;font-weight:700;text-decoration:none}</style>
</head><body><div class="box"><h1>You are offline</h1>
<p>This receipt page is generated on the server, so it needs a connection to open. Reconnect and try again — the receipt link stays the same.</p>
<a href="">Retry</a></div></body></html>`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL)
    .then((c) => Promise.all(SHELL_FILES.map((u) => c.add(u).catch(() => null))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Sign-out must not leave a cashier's cached read data on a shared tablet.
self.addEventListener('message', (e) => {
  if (e.data === 'clear-data') e.waitUntil(caches.delete(DATA));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // Never cache or intercept API writes.
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (CACHEABLE_API.some((r) => r.test(url.pathname + url.search))) {
      e.respondWith(networkFirst(req, DATA));
    }
    return;
  }

  // Server-rendered receipt/invoice pages: network only, with a clear offline message.
  if (url.pathname.startsWith('/r/') || url.pathname.startsWith('/invoice/') || url.pathname.startsWith('/procurement/')) {
    if (req.mode === 'navigate') {
      e.respondWith(fetch(req).catch(async () => {
        const hit = await caches.match(req);
        if (hit) return offlineMarked(hit);
        return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }));
    }
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(async () => {
      const hit = await caches.match('/index.html');
      return hit || new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }));
    return;
  }

  if (url.pathname === '/pricing' || url.pathname === '/pricing.json') return;
  // Media and Range requests (video seeking) must go straight to the network:
  // the cache cannot answer partial-content requests.
  if (url.pathname.startsWith('/media/') || req.headers.has('range') || /\.(mp4|webm|mov)$/i.test(url.pathname)) return;
  // Static assets: cache-first (version bump refreshes the shell).
  e.respondWith(cacheFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone()).catch(() => null);
    return res;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone()).catch(() => null);
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return offlineMarked(hit);
    throw err;
  }
}

async function offlineMarked(res) {
  const headers = new Headers(res.headers);
  headers.set('X-TIL-Offline', '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
