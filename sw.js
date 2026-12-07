/* ==========================================================================
   سَكَب كافيه — Service Worker (PWA)
   قم بزيادة CACHE_VERSION عند كل تحديث للموقع أو الأسعار لتحديث الكاش تلقائياً
   ========================================================================== */
const CACHE_VERSION = 'skb-v1.8.0';
const STATIC_CACHE = `skb-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `skb-runtime-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

const OPTIONAL_FONTS = [
  './fonts/readex-pro-arabic.woff2',
  './fonts/jost-latin.woff2'
];

// Install: precache core app shell + self-hosted fonts (graceful if optional fonts not uploaded yet)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      await Promise.allSettled(
        OPTIONAL_FONTS.map((fontUrl) =>
          fetch(fontUrl)
            .then((res) => (res.ok ? cache.put(fontUrl, res) : null))
            .catch(() => null)
        )
      );
    })
  );
});

// Activate: remove old caches and take control immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== STATIC_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// Allow page to trigger immediate activation of waiting SW
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Fetch routing
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

  // تجاوز طلبات HTTP Range وملفات PMTiles (استجابات 206 الجزئية لا تناسب Cache-First)
  if (request.headers.has('range') || url.pathname.toLowerCase().endsWith('.pmtiles')) {
    return;
  }
  if (
    url.hostname.includes('wa.me') ||
    url.hostname.includes('whatsapp.com') ||
    url.hostname.includes('maps.app.goo.gl') ||
    url.hostname.includes('google.com') ||
    url.hostname.includes('openstreetmap.org') ||
    url.hostname.includes('tiles.openfreemap.org') ||
    url.hostname.includes('project-osrm.org') ||
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('cdn.jsdelivr.net') ||
    url.hostname.includes('unpkg.com')
  ) {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isGoogleFonts =
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com';

  if (!isSameOrigin && !isGoogleFonts) return;

  // 1. Navigation / index.html -> Network-First with cache fallback
  if (
    request.mode === 'navigate' ||
    (isSameOrigin && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')))
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches.match('./index.html').then((cached) => cached || caches.match('./'))
        )
    );
    return;
  }

  // 2. Self-hosted fonts & static assets -> Cache-First
  if (isSameOrigin && url.pathname.includes('/fonts/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // 3. Images & Google Fonts -> Stale-While-Revalidate
  if (
    isGoogleFonts ||
    request.destination === 'image' ||
    request.destination === 'font' ||
    (isSameOrigin && url.pathname.includes('/images/'))
  ) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const networkPromise = fetch(request)
            .then((response) => {
              if (response && (response.ok || response.type === 'opaque')) {
                cache.put(request, response.clone());
              }
              return response;
            })
            .catch(() => cached);
          return cached || networkPromise;
        })
      )
    );
    return;
  }

  // 4. Other same-origin static assets (manifest, icons) -> Cache-First
  if (isSameOrigin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});