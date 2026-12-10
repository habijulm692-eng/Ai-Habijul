const CACHE = 'nimbus-chat-v1';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/images/logo.svg',
  './assets/css/main.css',
  './assets/css/themes.css',
  './assets/css/layout.css',
  './assets/css/components.css',
  './assets/css/chat.css',
  './assets/css/settings.css',
  './assets/css/responsive.css',
  './assets/js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => cached)));
});
