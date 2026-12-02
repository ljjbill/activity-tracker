/* Offline shell for GitHub Pages and any http(s) host.
   Relative URLs keep the cache inside /activity-tracker/ (or whatever folder holds the app).
   file:// does not register a service worker; the page still works because every asset is local. */
var CACHE = 'activity-tracker-shell-v2';
var ASSETS = [
  'index.html',
  'styles.css',
  'app.js',
  'manifest.json',
  'favicon.svg',
  'apple-touch-icon.png',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.slice(-6) === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, true));
    return;
  }
  event.respondWith(networkFirst(request, false));
});

function networkFirst(request, navigation) {
  return caches.open(CACHE).then(function (cache) {
    return fetch(request).then(function (response) {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    }).catch(function () {
      return cache.match(request).then(function (cached) {
        if (cached) return cached;
        if (navigation) return cache.match('index.html');
        return Response.error();
      });
    });
  });
}
