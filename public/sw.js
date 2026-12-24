// Minimal PWA Service Worker (installable Home Screen App with zero stale cache bugs)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Always network-first so live menu prices, sold-out items, and order status are never stale
  if (event.request.method !== 'GET') return;
  event.respondWith(fetch(event.request));
});
