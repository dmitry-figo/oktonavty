/* ============================================================
   Service Worker: офлайн-кэш для PWA
   Стратегия: cache-first с фолбэком в сеть и кэшированием ответа.
   ============================================================ */

const CACHE_NAME = 'oktonavty-v19';  // было v18

const ASSETS = [
  './',
  './index.html',
  './style.css',
  './audio.js',                       // ← добавили
  './main.js',
  './maps.js',
  './renderer-flat.js',
  './renderer-iso.js',
  './renderer-three.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
];

// Установка: скачиваем и кладём в кэш базовые ассеты
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

// Активация: чистим старые версии кэша
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// Fetch: сначала кэш, потом сеть
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((hit) => {
      if (hit) return hit;

      return fetch(event.request)
        .then((response) => {
          // Кэшируем копию успешного ответа
          const copy = response.clone();
          caches.open(CACHE_NAME)
            .then(cache => cache.put(event.request, copy))
            .catch(() => {});
          return response;
        })
        .catch(() => caches.match('./index.html')); // офлайн-фолбэк
    })
  );
});
