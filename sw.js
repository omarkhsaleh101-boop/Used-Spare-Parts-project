const CACHE_NAME = 'seller-app-shell-v183';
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
  '/src/features/listings/vehicle-catalog.js',
  '/src/features/auth/auth-api.js',
  '/src/features/seller/seller-api.js',
  '/src/features/listings/listings-api.js',
  '/src/features/orders/orders-api.js',
  '/src/features/orders/custom-requests-api.js',
  '/src/features/admin/platform-settings-api.js',
  '/src/features/listings/vehicle-combobox.js',
  '/src/features/listings/nested-vehicle-search.js',
  '/src/features/listings/dummy-catalog.js',
  '/src/shared/ui/part-placeholders.js',
  '/src/features/orders/ratings.js',
  '/src/features/listings/warranty-policy.js',
  '/src/features/listings/part-condition.js',
  '/src/shared/lib/image-compress.js',
  '/src/features/listings/optional-price.js',
  '/src/features/listings/product-card.js',
  '/src/features/listings/listing-data.js',
  '/src/features/listings/listing-query.js',
  '/src/features/listings/listing-library.js',
  '/src/features/listings/listing-top-filters.js',
  '/src/features/orders/order-leads-shipping.js',
  '/src/features/orders/order-visual-proof.js',
  '/src/features/orders/order-proof.page.js',
  '/src/features/orders/order-capture.page.js',
  '/src/features/seller/seller-bulk-photo.page.js',
  '/src/features/seller/seller-product-creation.page.js',
  '/src/features/seller/seller-product-import.page.js',
  '/src/features/seller/home-trusted-sellers.js',
  '/src/features/seller/favourite-sellers-ui.js',
  '/src/features/seller/workshop-trade.js',
  '/src/features/seller/seller-specialties.js',
  '/src/features/seller/seller-location-map.js',
  '/src/features/seller/seller-onboarding-checklist.js',
  '/src/features/seller/seller-first-steps.js',
  '/src/features/seller/creation-wizard.js',
  '/src/features/seller/bulk-photo-listing.js',
  '/src/features/seller/bulk-inventory-actions.js',
  '/src/features/seller/photo-prefill.js',
  '/src/features/seller/photo-response-badge.js',
  '/src/features/seller/csv-import.js',
  '/src/features/seller/quick-import-presets.js',
  '/src/features/seller/handwritten-sheet-scanner.js',
  '/src/features/seller/handwritten-sheet-ui.js',
  '/src/features/seller/dashboard/index.js',
  '/src/features/seller/dashboard/first-steps.js',
  '/src/features/seller/dashboard/manual-order-modal.js',
  '/src/features/seller/dashboard/visual-proof-dialog.js',
  '/src/features/seller/dashboard/orders-tab.js',
  '/src/features/seller/dashboard/inventory-table.js',
  '/src/features/listings/listing-page.page.js',
  '/src/features/listings/product-info.page.js',
  '/src/features/admin/admin-dashboard.js',
  '/src/features/admin/admin-helpers.js',
  '/src/features/admin/custom-requests.js',
  '/src/features/admin/listings-upload.js',
  '/src/features/admin/moderation-queue.js',
  '/src/features/admin/moderation-queue-tab.js',
  '/src/features/admin/platform-settings-ui.js',
  '/src/features/admin/reviews.js',
  '/src/features/admin/settings.js',
  '/src/features/admin/shipping.js',
  '/src/features/admin/supply-moderation.js',
  '/src/features/admin/supply-moderation-tab.js',
  '/src/features/admin/users-and-team.js',
  '/src/features/cart/cart-ui.js',
  '/src/features/visual-finder/visual-finder-ui.js',
  '/src/features/visual-finder/visual-diagrams.js',
  '/src/features/visual-finder/saved-car.js',
  '/src/features/visual-finder/saved-car-ui.js',
  '/seller-app-icon.png',
  '/seller-app-icon.svg',
  '/seller-app.webmanifest',
  '/src/shared/lib/product-categories.js',
  '/src/features/listings/product-detail-helpers.js',
  '/src/features/orders/custom-requests.js',
  '/src/features/listings/parts-search.js',
  '/src/shared/ui/year-field.js',
  '/src/features/listings/search-bar-enhanced.js',
  '/src/shared/ui/camera-capture.js',
  '/src/shared/lib/client-cache.js',
  '/src/shared/lib/limits-and-guards.js',
  '/src/shared/lib/network-guards.js',
  '/src/shared/lib/media-storage.js',
  '/src/shared/lib/error-reporting-client.js',
  '/src/shared/ui/skeleton-loaders.js',
  '/src/features/orders/order-date.js',
  '/src/features/orders/order-number.js',
  '/src/features/orders/order-pagination.js',
  '/src/features/orders/order-notifications.js',
  '/src/shared/lib/api-client.js',
  '/src/shared/lib/capacitor-init.js'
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
        '/src/shared/lib/product-categories.js'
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
