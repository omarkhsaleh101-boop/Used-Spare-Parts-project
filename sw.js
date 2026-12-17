const CACHE_NAME = 'seller-app-shell-v156';
const OFFLINE_URL = '/seller-app-offline.html';
const SW_NAVIGATE_TIMEOUT_MS = 8000;
const SW_ASSET_TIMEOUT_MS = 6000;
const IMMUTABLE_ICON_PATHS = new Set([
  '/seller-app-icon.png',
  '/seller-app-icon.svg'
]);
const STATIC_CACHE_PATHS = new Set([
  '/app.css',
  '/locales/en.json',
  '/src/data/egypt-vehicles.json',
  '/src/data/engineDisplacements.js',
  '/src/data/visualDiagrams.js',
  '/diagrams/full-car.jpg',
  '/diagrams/engine.jpg',
  '/diagrams/suspension.jpg',
  '/diagrams/brakes.jpg',
  '/diagrams/cooling.jpg',
  '/diagrams/ac.jpg',
  '/diagrams/electrical.jpg',
  '/diagrams/body.jpg',
  '/diagrams/lights.jpg',
  '/diagrams/interior.jpg',
  '/diagrams/fuel.jpg',
  '/src/lib/vehicle-catalog.js',
  '/src/lib/vehicle-combobox.js',
  '/src/lib/nested-vehicle-search.js',
  '/src/lib/dummy-catalog.js',
  '/src/lib/seller-specialties.js',
  '/src/lib/part-placeholders.js',
  '/src/lib/ratings.js',
  '/src/lib/warranty-policy.js',
  '/src/lib/part-condition.js',
  '/src/lib/seller-location-map.js',
  '/src/lib/seller-onboarding-checklist.js',
  '/src/lib/seller-first-steps.js',
  '/src/lib/creation-wizard.js',
  '/src/lib/photo-prefill.js',
  '/src/lib/saved-car.js',
  '/src/lib/saved-car-ui.js',
  '/src/lib/image-compress.js',
  '/src/lib/bulk-photo-listing.js',
  '/src/lib/optional-price.js',
  '/src/lib/visual-diagrams.js',
  '/src/lib/product-card.js',
  '/src/lib/listing-data.js',
  '/src/lib/listing-query.js',
  '/src/lib/listing-library.js',
  '/src/lib/listing-top-filters.js',
  '/src/lib/handwritten-sheet-scanner.js',
  '/src/lib/order-leads-shipping.js',
  '/src/lib/order-visual-proof.js',
  '/src/lib/quick-import-presets.js',
  '/handwritten-sheet-ui.js',
  '/visual-finder-ui.js',
  '/seller-app-icon.png',
  '/seller-app-icon.svg',
  '/seller-app.webmanifest',
  '/product-categories.js',
  '/product-detail-helpers.js',
  '/custom-requests.js',
  '/parts-search.js',
  '/year-field.js',
  '/home-available-parts.js',
  '/home-trusted-sellers.js',
  '/search-bar-enhanced.js',
  '/camera-capture.js',
  '/client-cache.js',
  '/limits-and-guards.js',
  '/network-guards.js',
  '/media-storage.js',
  '/error-reporting-client.js',
  '/skeleton-loaders.js',
  '/order-date.js',
  '/order-number.js',
  '/order-pagination.js',
  '/order-notifications.js',
  '/api-client.js',
  '/capacitor-init.js',
  '/bulk-inventory-actions.js'
]);

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timerId));
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll([
        OFFLINE_URL,
        '/app.css',
        '/seller-app-icon.png',
        '/seller-app-icon.svg',
        '/product-categories.js'
      ]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('seller-app-shell-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(event.request, SW_NAVIGATE_TIMEOUT_MS).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(OFFLINE_URL)) || Response.error();
      })
    );
    return;
  }

  if (IMMUTABLE_ICON_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetchWithTimeout(event.request, SW_ASSET_TIMEOUT_MS);
        if (response && response.ok && response.type === 'basic') {
          cache.put(event.request, response.clone());
        }
        return response;
      })
    );
    return;
  }

  if (STATIC_CACHE_PATHS.has(url.pathname)) {
    // Network-first for app.css and JS modules so fresh HTML is never paired with stale CSS/JS on mobile
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        try {
          const response = await fetchWithTimeout(event.request, SW_ASSET_TIMEOUT_MS);
          if (response && response.ok && response.type === 'basic') {
            cache.put(event.request, response.clone());
          }
          return response;
        } catch {
          const cached = await cache.match(event.request);
          return cached || Response.error();
        }
      })
    );
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const parsedUrl = new URL(event.notification.data?.url || '/seller_dashboard', self.location.origin);
  const targetUrl = parsedUrl.origin === self.location.origin
    ? parsedUrl.href
    : new URL('/seller_dashboard', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const existingClient = clients.find(client => new URL(client.url).origin === self.location.origin);
      if (existingClient) {
        existingClient.navigate(targetUrl);
        return existingClient.focus();
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
