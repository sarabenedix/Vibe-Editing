// Service worker for the home-screen version.
// It caches only the page files and icons, so the app opens quickly and the
// shell still loads without a connection. It never caches API responses, so
// invitation details, RSVPs, and sign-ups always come from the server.

const CACHE = 'partygram-shell-v1';
const SHELL = [
  '/host.html',
  '/guest.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache private data

  // Pages: try the network first, and fall back to the cached page shell.
  if (event.request.mode === 'navigate') {
    const fallback = url.pathname.startsWith('/host') ? '/host.html' : '/guest.html';
    event.respondWith(
      fetch(event.request).catch(() => caches.match(fallback))
    );
    return;
  }

  // Icons and the manifest: use the cache, then the network.
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request))
  );
});
