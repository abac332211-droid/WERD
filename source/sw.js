/* Service Worker — وِرد
 * Cache ownership is namespaced so this PWA never deletes caches belonging
 * to other applications hosted on the same origin.
 */
const CACHE_NAME = 'wird-shell-v1.5.0-secure-vault1';
const CACHE_PREFIX = 'wird-shell-';
const REQUIRED_APP_SHELL = [
  './index.html',
  './styles.css',
  './state-core.js',
  './secure-vault-core.js',
  './native-bridge.bundle.js',
  './adhkar-source-core.js',
  './ihya-awrad-core.js',
  './ihya-awrad-ui.js',
  './awrad-core.js',
  './session-core.js',
  './reminder-core.js',
  './app.js'
];
const OPTIONAL_APP_SHELL = [
  './',
  './native-reminders.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './resources/al-wird-al-latif-alhaddad.pdf'
];
const APP_SHELL = REQUIRED_APP_SHELL.concat(OPTIONAL_APP_SHELL);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.addAll(REQUIRED_APP_SHELL);
      await Promise.all(OPTIONAL_APP_SHELL.map(asset => cache.add(asset).catch(error => {
        console.warn('[Wird] optional precache skipped:', asset, error && error.message);
      })));
      await self.skipWaiting();
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.map(key => {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) return caches.delete(key);
      return Promise.resolve(false);
    }))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      }).catch(() => caches.open(CACHE_NAME).then(cache =>
        cache.match(request).then(cached => cached || cache.match('./index.html'))
      ))
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(cache => cache.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response && response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      });
    }))
  );
});
