/* TIL service worker - app shell + last-known till data, so a reload while
   offline still opens the till. Sales themselves are queued by offline.js. */
'use strict';

const VERSION = 'ntando-v8';
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;

const SHELL_FILES = [
  '/', '/index.html', '/styles.css', '/v3.css', '/v4.css', '/v5.css', '/v6.css', '/v7.css', '/v6.js', '/v7.js', '/v7-boot.js',
  '/v8.css', '/v8.js', '/app.js', '/v3.js', '/v4.js', '/v5.js', '/v6.js', '/v7.js', '/v8.js', '/offline.js', '/printer.js', '/status.js', '/ready.js', '/staff.js',
  '/logo.svg', '/logo-mark.svg', '/manifest.webmanifest', '/icons/icon-192.png'
];

// Read-only endpoints the till needs to boot and ring sales.
const CACHEABLE_API = [/^\/api\/me$/, /^\/api\/menu$/, /^\/api\/config\/\d+$/, /^\/api\/brands$/,
  /^\/api\/shift\/current$/, /^\/api\/order-types$/];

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

// Sign-out must not leave a cashier's session data on a shared tablet.
self.addEventListener('message', (e) => {
  if (e.data === 'clear-data') e.waitUntil(caches.delete(DATA));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (CACHEABLE_API.some((r) => r.test(url.pathname))) e.respondWith(networkFirst(req, DATA));
    return;
  }
  if (url.pathname === '/pricing' || url.pathname === '/pricing.json' || url.pathname.startsWith('/invoice/') || url.pathname.startsWith('/r/') || url.pathname.startsWith('/procurement/')) return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }
  e.respondWith(staleWhileRevalidate(req));
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}
