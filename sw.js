/* Сервис-воркер: офлайн-доступ и быстрый запуск с домашнего экрана */
const CACHE = 'deadline-tracker-v4';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './fonts/nunito-cyrillic.woff2',
  './fonts/nunito-latin.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/maskable-512.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function putCopy(req, res) {
  if (!res || res.status !== 200 || res.type !== 'basic') return;
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
}

/* Стили и скрипты — сначала сеть: новая разметка никогда не останется
   со старым CSS из кэша. Офлайн — из кэша. */
function networkFirst(req) {
  return fetch(req)
    .then((res) => {
      putCopy(req, res);
      return res;
    })
    .catch(() => caches.match(req));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Навигация: сеть → кэш, чтобы обновления прилетали, а офлайн работал
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          putCopy(req, res);
          if (url.pathname.endsWith('/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  if (req.destination === 'style' || req.destination === 'script') {
    event.respondWith(networkFirst(req).then((r) => r || new Response('', { status: 504 })));
    return;
  }

  // Остальное: кэш → сеть, с фоновым обновлением
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          putCopy(req, res);
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
