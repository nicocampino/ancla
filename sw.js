// Funciona sin conexión: primero la red (para recibir cambios) y, si falla, la copia guardada.
const CACHE = 'ancla-v17';
const FILES = [
  './', 'index.html', 'css/styles.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'fonts/inter.woff2', 'fonts/manrope.woff2',
  'js/app.js', 'js/store.js', 'js/dom.js', 'js/alarms.js', 'js/voice.js', 'js/google.js', 'js/config.js',
  'js/lib/dates.js', 'js/lib/parser.js', 'js/lib/schedule.js', 'js/lib/ics.js', 'js/lib/assistant.js', 'js/lib/gsync.js', 'js/lib/calendar.js', 'js/lib/jarvis.js', 'js/lib/greeting.js', 'js/lib/wake.js', 'js/translate.js', 'js/handsfree.js', 'js/jarvis.js', 'js/macremote.js', 'js/views/jarvis.js',
  'js/views/today.js', 'js/views/agenda.js', 'js/views/routines.js', 'js/views/focus.js', 'js/views/more.js', 'js/views/guide.js', 'js/views/editor.js', 'js/views/common.js', 'js/views/google.js',
];

// 'reload' y 'no-cache' evitan la caché HTTP (10 min en GitHub Pages): así nunca se mezclan archivos de dos versiones.
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE)
  .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
  .then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' })
    .then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return response;
    })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
