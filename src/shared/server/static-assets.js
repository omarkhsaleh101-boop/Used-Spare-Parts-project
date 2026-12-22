// Centralized allowlist and cache-policy manifest for static assets served by server.js.
// Single source of truth for PUBLIC_ROOT_FILES, /src/* client module routes,
// ALLOWED_DIAGRAM_FILES, and resolveCacheControl().

export const IMMUTABLE_ASSET_PATHS = Object.freeze(new Set([
  '/seller-app-icon.png',
  '/seller-app-icon.svg'
]));

const ROOT_FILE_ENTRIES = Object.freeze([
  { file: 'app.css', noCache: true },
  { file: 'supabase-client.js', noCache: true },
  { file: 'seller-auth-guard.js' },
  { file: 'sw.js', noCache: true },
  { file: 'seller-app.webmanifest' },
  { file: 'seller-app-offline.html' },
  { file: 'seller-app-icon.png' },
  { file: 'seller-app-icon.svg' },
  { file: 'sample_spare_parts_import.csv' }
]);

// Explicitly allowlisted public root assets (do not expose repository root or internal backend files)
export const PUBLIC_ROOT_FILES = Object.freeze(ROOT_FILE_ENTRIES.map((entry) => entry.file));

export const PUBLIC_PAGE_DIRS = Object.freeze([
  'admin',
  'home_page',
  'listing_page',
  'product_info_page',
  'sellers_page',
  'seller_profile',
  'visual_finder',
  'login',
  'account_access',
  'buyer_account',
  'seller_account',
  'seller_dashboard',
  'seller_product_creation',
  'seller_product_import',
  'seller_bulk_photo',
  'order_capture',
  'order_proof'
]);

// Explicitly allowlisted browser-loadable modules and static catalogs under /src/*
export const SRC_CLIENT_MODULES = Object.freeze([
  { route: '/src/shared/lib/supabase.js', pathSegments: ['src', 'shared', 'lib', 'supabase.js'] },
  { route: '/src/features/auth/auth-api.js', pathSegments: ['src', 'features', 'auth', 'auth-api.js'], noCache: true },
  { route: '/src/features/seller/seller-api.js', pathSegments: ['src', 'features', 'seller', 'seller-api.js'], noCache: true },
  { route: '/src/features/listings/listings-api.js', pathSegments: ['src', 'features', 'listings', 'listings-api.js'], noCache: true },
  { route: '/src/features/orders/orders-api.js', pathSegments: ['src', 'features', 'orders', 'orders-api.js'], noCache: true },
  { route: '/src/features/orders/custom-requests-api.js', pathSegments: ['src', 'features', 'orders', 'custom-requests-api.js'], noCache: true },
  { route: '/src/features/admin/platform-settings-api.js', pathSegments: ['src', 'features', 'admin', 'platform-settings-api.js'], noCache: true },
  // Phase 6A: lower-fan-in shared foundation modules (src/shared/ui + lib).
  // Cache policies preserved from their original root/src/lib routes.
  { route: '/src/shared/ui/skeleton-loaders.js', pathSegments: ['src', 'shared', 'ui', 'skeleton-loaders.js'] },
  { route: '/src/shared/ui/camera-capture.js', pathSegments: ['src', 'shared', 'ui', 'camera-capture.js'] },
  { route: '/src/shared/ui/year-field.js', pathSegments: ['src', 'shared', 'ui', 'year-field.js'] },
  { route: '/src/shared/ui/seller-app-install.js', pathSegments: ['src', 'shared', 'ui', 'seller-app-install.js'] },
  { route: '/src/shared/lib/client-cache.js', pathSegments: ['src', 'shared', 'lib', 'client-cache.js'] },
  { route: '/src/shared/lib/error-reporting-client.js', pathSegments: ['src', 'shared', 'lib', 'error-reporting-client.js'] },
  { route: '/src/shared/lib/media-storage.js', pathSegments: ['src', 'shared', 'lib', 'media-storage.js'] },
  { route: '/src/shared/lib/capacitor-init.js', pathSegments: ['src', 'shared', 'lib', 'capacitor-init.js'] },
  { route: '/src/shared/lib/network-guards.js', pathSegments: ['src', 'shared', 'lib', 'network-guards.js'] },
  { route: '/src/shared/lib/limits-and-guards.js', pathSegments: ['src', 'shared', 'lib', 'limits-and-guards.js'], noCache: true },
  { route: '/src/shared/lib/buyer-navigation.js', pathSegments: ['src', 'shared', 'lib', 'buyer-navigation.js'] },
  { route: '/src/shared/lib/seller-locale.js', pathSegments: ['src', 'shared', 'lib', 'seller-locale.js'], noCache: true },
  // Phase 6B: core shared foundation modules. Cache policies preserved
  // from their original root routes (product-categories was no-cache).
  { route: '/src/shared/lib/api-client.js', pathSegments: ['src', 'shared', 'lib', 'api-client.js'] },
  { route: '/src/shared/lib/html-utils.js', pathSegments: ['src', 'shared', 'lib', 'html-utils.js'] },
  { route: '/src/shared/lib/product-categories.js', pathSegments: ['src', 'shared', 'lib', 'product-categories.js'], noCache: true },
  { route: '/src/features/listings/vehicle-catalog.js', pathSegments: ['src', 'features', 'listings', 'vehicle-catalog.js'] },
  { route: '/src/lib/year-guard.js', pathSegments: ['src', 'lib', 'year-guard.js'] },
  { route: '/src/features/listings/vehicle-combobox.js', pathSegments: ['src', 'features', 'listings', 'vehicle-combobox.js'] },
  { route: '/src/features/listings/dummy-catalog.js', pathSegments: ['src', 'features', 'listings', 'dummy-catalog.js'], noCache: true },
  { route: '/src/shared/ui/part-placeholders.js', pathSegments: ['src', 'shared', 'ui', 'part-placeholders.js'], noCache: true },
  { route: '/src/features/listings/warranty-policy.js', pathSegments: ['src', 'features', 'listings', 'warranty-policy.js'] },
  { route: '/src/features/listings/part-condition.js', pathSegments: ['src', 'features', 'listings', 'part-condition.js'] },
  { route: '/src/features/listings/nested-vehicle-search.js', pathSegments: ['src', 'features', 'listings', 'nested-vehicle-search.js'], noCache: true },
  { route: '/src/features/listings/optional-price.js', pathSegments: ['src', 'features', 'listings', 'optional-price.js'], noCache: true },
  { route: '/src/shared/lib/image-compress.js', pathSegments: ['src', 'shared', 'lib', 'image-compress.js'], noCache: true },
  { route: '/src/features/listings/product-card.js', pathSegments: ['src', 'features', 'listings', 'product-card.js'], noCache: true },
  { route: '/src/features/listings/listing-data.js', pathSegments: ['src', 'features', 'listings', 'listing-data.js'], noCache: true },
  { route: '/src/features/listings/listing-query.js', pathSegments: ['src', 'features', 'listings', 'listing-query.js'], noCache: true },
  { route: '/src/features/listings/listing-library.js', pathSegments: ['src', 'features', 'listings', 'listing-library.js'], noCache: true },
  { route: '/src/features/listings/listing-top-filters.js', pathSegments: ['src', 'features', 'listings', 'listing-top-filters.js'], noCache: true },
  { route: '/src/features/orders/order-proof.page.js', pathSegments: ['src', 'features', 'orders', 'order-proof.page.js'], noCache: true },
  { route: '/src/features/orders/order-capture.page.js', pathSegments: ['src', 'features', 'orders', 'order-capture.page.js'], noCache: true },
  { route: '/src/features/orders/custom-requests.js', pathSegments: ['src', 'features', 'orders', 'custom-requests.js'] },
  { route: '/src/features/orders/order-date.js', pathSegments: ['src', 'features', 'orders', 'order-date.js'], noCache: true },
  { route: '/src/features/orders/order-leads-shipping.js', pathSegments: ['src', 'features', 'orders', 'order-leads-shipping.js'], noCache: true },
  { route: '/src/features/orders/order-notifications.js', pathSegments: ['src', 'features', 'orders', 'order-notifications.js'] },
  { route: '/src/features/orders/order-number.js', pathSegments: ['src', 'features', 'orders', 'order-number.js'] },
  { route: '/src/features/orders/order-pagination.js', pathSegments: ['src', 'features', 'orders', 'order-pagination.js'] },
  { route: '/src/features/orders/order-visual-proof.js', pathSegments: ['src', 'features', 'orders', 'order-visual-proof.js'], noCache: true },
  { route: '/src/features/orders/ratings.js', pathSegments: ['src', 'features', 'orders', 'ratings.js'] },
  { route: '/src/features/seller/seller-bulk-photo.page.js', pathSegments: ['src', 'features', 'seller', 'seller-bulk-photo.page.js'], noCache: true },
  { route: '/src/features/seller/seller-product-creation.page.js', pathSegments: ['src', 'features', 'seller', 'seller-product-creation.page.js'], noCache: true },
  { route: '/src/features/seller/seller-product-import.page.js', pathSegments: ['src', 'features', 'seller', 'seller-product-import.page.js'], noCache: true },
  { route: '/src/features/seller/home-trusted-sellers.js', pathSegments: ['src', 'features', 'seller', 'home-trusted-sellers.js'], noCache: true },
  { route: '/src/features/seller/favourite-sellers-ui.js', pathSegments: ['src', 'features', 'seller', 'favourite-sellers-ui.js'] },
  { route: '/src/features/seller/workshop-trade.js', pathSegments: ['src', 'features', 'seller', 'workshop-trade.js'] },
  { route: '/src/features/seller/seller-specialties.js', pathSegments: ['src', 'features', 'seller', 'seller-specialties.js'] },
  { route: '/src/features/seller/seller-location-map.js', pathSegments: ['src', 'features', 'seller', 'seller-location-map.js'] },
  { route: '/src/features/seller/seller-onboarding-checklist.js', pathSegments: ['src', 'features', 'seller', 'seller-onboarding-checklist.js'], noCache: true },
  { route: '/src/features/seller/seller-first-steps.js', pathSegments: ['src', 'features', 'seller', 'seller-first-steps.js'], noCache: true },
  { route: '/src/features/seller/creation-wizard.js', pathSegments: ['src', 'features', 'seller', 'creation-wizard.js'], noCache: true },
  { route: '/src/features/seller/bulk-photo-listing.js', pathSegments: ['src', 'features', 'seller', 'bulk-photo-listing.js'], noCache: true },
  { route: '/src/features/seller/bulk-inventory-actions.js', pathSegments: ['src', 'features', 'seller', 'bulk-inventory-actions.js'] },
  { route: '/src/features/seller/photo-prefill.js', pathSegments: ['src', 'features', 'seller', 'photo-prefill.js'], noCache: true },
  { route: '/src/features/seller/photo-response-badge.js', pathSegments: ['src', 'features', 'seller', 'photo-response-badge.js'] },
  { route: '/src/features/seller/csv-import.js', pathSegments: ['src', 'features', 'seller', 'csv-import.js'], noCache: true },
  { route: '/src/features/seller/quick-import-presets.js', pathSegments: ['src', 'features', 'seller', 'quick-import-presets.js'], noCache: true },
  { route: '/src/features/seller/handwritten-sheet-scanner.js', pathSegments: ['src', 'features', 'seller', 'handwritten-sheet-scanner.js'], noCache: true },
  { route: '/src/features/seller/handwritten-sheet-ui.js', pathSegments: ['src', 'features', 'seller', 'handwritten-sheet-ui.js'], noCache: true },
  { route: '/src/features/seller/dashboard/index.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'index.js'], noCache: true },
  { route: '/src/features/seller/dashboard/first-steps.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'first-steps.js'], noCache: true },
  { route: '/src/features/seller/dashboard/manual-order-modal.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'manual-order-modal.js'], noCache: true },
  { route: '/src/features/seller/dashboard/visual-proof-dialog.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'visual-proof-dialog.js'], noCache: true },
  { route: '/src/features/seller/dashboard/orders-tab.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'orders-tab.js'], noCache: true },
  { route: '/src/features/seller/dashboard/inventory-table.js', pathSegments: ['src', 'features', 'seller', 'dashboard', 'inventory-table.js'], noCache: true },
  { route: '/src/features/listings/listing-page.page.js', pathSegments: ['src', 'features', 'listings', 'listing-page.page.js'], noCache: true },
  { route: '/src/features/listings/product-info.page.js', pathSegments: ['src', 'features', 'listings', 'product-info.page.js'], noCache: true },
  { route: '/src/features/listings/parts-search.js', pathSegments: ['src', 'features', 'listings', 'parts-search.js'] },
  { route: '/src/features/listings/parts-search-ui.js', pathSegments: ['src', 'features', 'listings', 'parts-search-ui.js'], noCache: true },
  { route: '/src/features/listings/search-bar-enhanced.js', pathSegments: ['src', 'features', 'listings', 'search-bar-enhanced.js'] },
  { route: '/src/features/listings/product-detail-helpers.js', pathSegments: ['src', 'features', 'listings', 'product-detail-helpers.js'], noCache: true },
  { route: '/src/features/admin/admin-dashboard.js', pathSegments: ['src', 'features', 'admin', 'admin-dashboard.js'], noCache: true },
  { route: '/src/features/admin/admin-helpers.js', pathSegments: ['src', 'features', 'admin', 'admin-helpers.js'], noCache: true },
  { route: '/src/features/admin/custom-requests.js', pathSegments: ['src', 'features', 'admin', 'custom-requests.js'], noCache: true },
  { route: '/src/features/admin/listings-upload.js', pathSegments: ['src', 'features', 'admin', 'listings-upload.js'], noCache: true },
  { route: '/src/features/admin/moderation-queue.js', pathSegments: ['src', 'features', 'admin', 'moderation-queue.js'], noCache: true },
  { route: '/src/features/admin/moderation-queue-tab.js', pathSegments: ['src', 'features', 'admin', 'moderation-queue-tab.js'], noCache: true },
  { route: '/src/features/admin/platform-settings-ui.js', pathSegments: ['src', 'features', 'admin', 'platform-settings-ui.js'], noCache: true },
  { route: '/src/features/admin/reviews.js', pathSegments: ['src', 'features', 'admin', 'reviews.js'], noCache: true },
  { route: '/src/features/admin/settings.js', pathSegments: ['src', 'features', 'admin', 'settings.js'], noCache: true },
  { route: '/src/features/admin/shipping.js', pathSegments: ['src', 'features', 'admin', 'shipping.js'], noCache: true },
  { route: '/src/features/admin/supply-moderation.js', pathSegments: ['src', 'features', 'admin', 'supply-moderation.js'], noCache: true },
  { route: '/src/features/admin/supply-moderation-tab.js', pathSegments: ['src', 'features', 'admin', 'supply-moderation-tab.js'], noCache: true },
  { route: '/src/features/admin/users-and-team.js', pathSegments: ['src', 'features', 'admin', 'users-and-team.js'], noCache: true },
  { route: '/src/features/cart/cart-ui.js', pathSegments: ['src', 'features', 'cart', 'cart-ui.js'] },
  { route: '/src/features/visual-finder/visual-finder-ui.js', pathSegments: ['src', 'features', 'visual-finder', 'visual-finder-ui.js'], noCache: true },
  { route: '/src/features/visual-finder/visual-diagrams.js', pathSegments: ['src', 'features', 'visual-finder', 'visual-diagrams.js'], noCache: true },
  { route: '/src/features/visual-finder/saved-car.js', pathSegments: ['src', 'features', 'visual-finder', 'saved-car.js'], noCache: true },
  { route: '/src/features/visual-finder/saved-car-ui.js', pathSegments: ['src', 'features', 'visual-finder', 'saved-car-ui.js'], noCache: true },
  // Legacy aliases for modules moved in the feature-folder refactor
  // (ab5278c). Browsers still holding the pre-refactor service-worker cache
  // serve old pages/modules that import these paths; without aliases those
  // imports 404, the inline module dies, and gated pages (seller account)
  // spin on the auth gate forever. Keep until old caches have aged out.
  { route: '/admin-dashboard.js', pathSegments: ['src', 'features', 'admin', 'admin-dashboard.js'], noCache: true },
  { route: '/admin-helpers.js', pathSegments: ['src', 'features', 'admin', 'admin-helpers.js'], noCache: true },
  { route: '/moderation-queue.js', pathSegments: ['src', 'features', 'admin', 'moderation-queue.js'], noCache: true },
  { route: '/platform-settings-ui.js', pathSegments: ['src', 'features', 'admin', 'platform-settings-ui.js'], noCache: true },
  { route: '/src/lib/supply-moderation.js', pathSegments: ['src', 'features', 'admin', 'supply-moderation.js'], noCache: true },
  { route: '/src/lib/cart-ui.js', pathSegments: ['src', 'features', 'cart', 'cart-ui.js'], noCache: true },
  { route: '/bulk-inventory-actions.js', pathSegments: ['src', 'features', 'seller', 'bulk-inventory-actions.js'], noCache: true },
  { route: '/src/lib/bulk-photo-listing.js', pathSegments: ['src', 'features', 'seller', 'bulk-photo-listing.js'], noCache: true },
  { route: '/src/lib/creation-wizard.js', pathSegments: ['src', 'features', 'seller', 'creation-wizard.js'], noCache: true },
  { route: '/csv-import.js', pathSegments: ['src', 'features', 'seller', 'csv-import.js'], noCache: true },
  { route: '/src/lib/favourite-sellers-ui.js', pathSegments: ['src', 'features', 'seller', 'favourite-sellers-ui.js'], noCache: true },
  { route: '/src/lib/handwritten-sheet-scanner.js', pathSegments: ['src', 'features', 'seller', 'handwritten-sheet-scanner.js'], noCache: true },
  { route: '/handwritten-sheet-ui.js', pathSegments: ['src', 'features', 'seller', 'handwritten-sheet-ui.js'], noCache: true },
  { route: '/home-trusted-sellers.js', pathSegments: ['src', 'features', 'seller', 'home-trusted-sellers.js'], noCache: true },
  { route: '/src/lib/photo-prefill.js', pathSegments: ['src', 'features', 'seller', 'photo-prefill.js'], noCache: true },
  { route: '/src/lib/photo-response-badge.js', pathSegments: ['src', 'features', 'seller', 'photo-response-badge.js'], noCache: true },
  { route: '/src/lib/quick-import-presets.js', pathSegments: ['src', 'features', 'seller', 'quick-import-presets.js'], noCache: true },
  { route: '/src/lib/seller-first-steps.js', pathSegments: ['src', 'features', 'seller', 'seller-first-steps.js'], noCache: true },
  { route: '/src/lib/seller-location-map.js', pathSegments: ['src', 'features', 'seller', 'seller-location-map.js'], noCache: true },
  { route: '/src/lib/seller-onboarding-checklist.js', pathSegments: ['src', 'features', 'seller', 'seller-onboarding-checklist.js'], noCache: true },
  { route: '/src/lib/seller-specialties.js', pathSegments: ['src', 'features', 'seller', 'seller-specialties.js'], noCache: true },
  { route: '/src/lib/workshop-trade.js', pathSegments: ['src', 'features', 'seller', 'workshop-trade.js'], noCache: true },
  { route: '/src/lib/saved-car-ui.js', pathSegments: ['src', 'features', 'visual-finder', 'saved-car-ui.js'], noCache: true },
  { route: '/src/lib/saved-car.js', pathSegments: ['src', 'features', 'visual-finder', 'saved-car.js'], noCache: true },
  { route: '/src/lib/visual-diagrams.js', pathSegments: ['src', 'features', 'visual-finder', 'visual-diagrams.js'], noCache: true },
  { route: '/visual-finder-ui.js', pathSegments: ['src', 'features', 'visual-finder', 'visual-finder-ui.js'], noCache: true },
  { route: '/custom-requests.js', pathSegments: ['src', 'features', 'orders', 'custom-requests.js'], noCache: true },
  { route: '/order-date.js', pathSegments: ['src', 'features', 'orders', 'order-date.js'], noCache: true },
  { route: '/order-notifications.js', pathSegments: ['src', 'features', 'orders', 'order-notifications.js'], noCache: true },
  { route: '/order-number.js', pathSegments: ['src', 'features', 'orders', 'order-number.js'], noCache: true },
  { route: '/order-pagination.js', pathSegments: ['src', 'features', 'orders', 'order-pagination.js'], noCache: true },
  { route: '/src/lib/order-leads-shipping.js', pathSegments: ['src', 'features', 'orders', 'order-leads-shipping.js'], noCache: true },
  { route: '/src/lib/order-visual-proof.js', pathSegments: ['src', 'features', 'orders', 'order-visual-proof.js'], noCache: true },
  { route: '/src/lib/ratings.js', pathSegments: ['src', 'features', 'orders', 'ratings.js'], noCache: true },
  { route: '/parts-search.js', pathSegments: ['src', 'features', 'listings', 'parts-search.js'], noCache: true },
  { route: '/parts-search-ui.js', pathSegments: ['src', 'features', 'listings', 'parts-search-ui.js'], noCache: true },
  { route: '/search-bar-enhanced.js', pathSegments: ['src', 'features', 'listings', 'search-bar-enhanced.js'], noCache: true },
  { route: '/product-detail-helpers.js', pathSegments: ['src', 'features', 'listings', 'product-detail-helpers.js'], noCache: true },
  { route: '/src/lib/vehicle-catalog.js', pathSegments: ['src', 'features', 'listings', 'vehicle-catalog.js'], noCache: true },
  { route: '/src/lib/vehicle-combobox.js', pathSegments: ['src', 'features', 'listings', 'vehicle-combobox.js'], noCache: true },
  { route: '/src/lib/dummy-catalog.js', pathSegments: ['src', 'features', 'listings', 'dummy-catalog.js'], noCache: true },
  { route: '/src/lib/warranty-policy.js', pathSegments: ['src', 'features', 'listings', 'warranty-policy.js'], noCache: true },
  { route: '/src/lib/part-condition.js', pathSegments: ['src', 'features', 'listings', 'part-condition.js'], noCache: true },
  { route: '/src/lib/nested-vehicle-search.js', pathSegments: ['src', 'features', 'listings', 'nested-vehicle-search.js'], noCache: true },
  { route: '/src/lib/optional-price.js', pathSegments: ['src', 'features', 'listings', 'optional-price.js'], noCache: true },
  { route: '/src/lib/product-card.js', pathSegments: ['src', 'features', 'listings', 'product-card.js'], noCache: true },
  { route: '/src/lib/listing-data.js', pathSegments: ['src', 'features', 'listings', 'listing-data.js'], noCache: true },
  { route: '/src/lib/listing-query.js', pathSegments: ['src', 'features', 'listings', 'listing-query.js'], noCache: true },
  { route: '/src/lib/listing-library.js', pathSegments: ['src', 'features', 'listings', 'listing-library.js'], noCache: true },
  { route: '/src/lib/listing-top-filters.js', pathSegments: ['src', 'features', 'listings', 'listing-top-filters.js'], noCache: true },
  // Phase 6A legacy aliases: shared modules moved to src/shared/ui|lib.
  { route: '/skeleton-loaders.js', pathSegments: ['src', 'shared', 'ui', 'skeleton-loaders.js'], noCache: true },
  { route: '/camera-capture.js', pathSegments: ['src', 'shared', 'ui', 'camera-capture.js'], noCache: true },
  { route: '/year-field.js', pathSegments: ['src', 'shared', 'ui', 'year-field.js'], noCache: true },
  { route: '/seller-app-install.js', pathSegments: ['src', 'shared', 'ui', 'seller-app-install.js'], noCache: true },
  { route: '/src/lib/part-placeholders.js', pathSegments: ['src', 'shared', 'ui', 'part-placeholders.js'], noCache: true },
  { route: '/client-cache.js', pathSegments: ['src', 'shared', 'lib', 'client-cache.js'], noCache: true },
  { route: '/error-reporting-client.js', pathSegments: ['src', 'shared', 'lib', 'error-reporting-client.js'], noCache: true },
  { route: '/media-storage.js', pathSegments: ['src', 'shared', 'lib', 'media-storage.js'], noCache: true },
  { route: '/src/lib/image-compress.js', pathSegments: ['src', 'shared', 'lib', 'image-compress.js'], noCache: true },
  { route: '/capacitor-init.js', pathSegments: ['src', 'shared', 'lib', 'capacitor-init.js'], noCache: true },
  { route: '/network-guards.js', pathSegments: ['src', 'shared', 'lib', 'network-guards.js'], noCache: true },
  { route: '/limits-and-guards.js', pathSegments: ['src', 'shared', 'lib', 'limits-and-guards.js'], noCache: true },
  { route: '/buyer-navigation.js', pathSegments: ['src', 'shared', 'lib', 'buyer-navigation.js'], noCache: true },
  { route: '/seller-locale.js', pathSegments: ['src', 'shared', 'lib', 'seller-locale.js'], noCache: true },
  // Phase 6B legacy aliases: core modules moved to src/shared/lib/.
  { route: '/api-client.js', pathSegments: ['src', 'shared', 'lib', 'api-client.js'], noCache: true },
  { route: '/html-utils.js', pathSegments: ['src', 'shared', 'lib', 'html-utils.js'], noCache: true },
  { route: '/product-categories.js', pathSegments: ['src', 'shared', 'lib', 'product-categories.js'], noCache: true },
  { route: '/src/lib/supabase.js', pathSegments: ['src', 'shared', 'lib', 'supabase.js'], noCache: true },
  { route: '/src/data/visualDiagrams.js', pathSegments: ['src', 'data', 'visualDiagrams.js'], noCache: true },
  { route: '/src/data/engineDisplacements.js', pathSegments: ['src', 'data', 'engineDisplacements.js'], noCache: true },
  { route: '/src/data/egypt-vehicles.json', pathSegments: ['src', 'data', 'egypt-vehicles.json'] }
]);

export const ALLOWED_DIAGRAM_FILES = Object.freeze(new Set([
  'full-car.jpg',
  'engine.jpg',
  'suspension.jpg',
  'brakes.jpg',
  'cooling.jpg',
  'ac.jpg',
  'electrical.jpg',
  'body.jpg',
  'lights.jpg',
  'interior.jpg',
  'fuel.jpg'
]));

export const NO_CACHE_EXACT_PATHS = Object.freeze(new Set([
  ...ROOT_FILE_ENTRIES.filter((entry) => entry.noCache).map((entry) => `/${entry.file}`),
  ...SRC_CLIENT_MODULES.filter((entry) => entry.noCache).map((entry) => entry.route)
]));

export function resolveCacheControl(reqPath = '/') {
  const rawPath = String(reqPath || '/');
  const cleanPath = rawPath.split('?')[0];
  // Explicitly versioned assets (?v=...) never change under that URL.
  if (/[?&]v=[^&]+/.test(rawPath) && /\.(js|mjs|css|png|svg|jpe?g|webp|ico|json)$/i.test(cleanPath)) {
    return 'public, max-age=31536000, immutable';
  }
  if (IMMUTABLE_ASSET_PATHS.has(cleanPath)) {
    return 'public, max-age=31536000, immutable';
  }
  if (NO_CACHE_EXACT_PATHS.has(cleanPath) || cleanPath.startsWith('/diagrams/')) {
    return 'no-cache';
  }
  if (/\.(png|svg|jpe?g|webp|ico)$/i.test(cleanPath)) {
    return 'public, max-age=604800, stale-while-revalidate=86400';
  }
  if (
    cleanPath === '/locales/en.json' ||
    cleanPath === '/src/data/egypt-vehicles.json' ||
    /\.(webmanifest|csv|css)$/i.test(cleanPath)
  ) {
    return 'public, max-age=3600, stale-while-revalidate=86400';
  }
  if (/\.(js|mjs)$/i.test(cleanPath)) {
    return 'public, max-age=300, stale-while-revalidate=3600';
  }
  if (cleanPath === '/robots.txt' || cleanPath === '/sitemap.xml') {
    return 'public, max-age=3600';
  }
  return 'public, max-age=0, must-revalidate';
}
