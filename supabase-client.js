// Legacy barrel alias (Phases 5A/5B): domain APIs live in
// src/features/*/*-api.js and all app callers now import them directly.
// This module stays, served no-cache, re-exporting every original symbol
// so stale cached pages importing /supabase-client.js don't 404. Do not
// add logic here — import the domain module directly.

export {
  supabase, supabaseConfig, LISTING_PHOTOS_BUCKET, normalizeAuthUser,
  auth, waitForInitialAuthSession, onAuthStateChanged, signOut,
  completeOAuthCallback, signInWithGoogle, updateCurrentUserProfile, getAccessToken,
  getSessionAccessToken, deleteCurrentAccount, mapSupabaseError, mapBuyerProfileRowToClient,
  isBuyerEmail, isAuthenticatedSellerUser, isAuthenticatedBuyerUser, checkIsAdmin,
  clearAuthLocalStorage, normalizeEgyptianPhoneForLogin, buyerAuthEmailFromPhone, sellerAuthEmailFromPhone,
  mapPhoneAuthError, registerBuyerAccount, signInBuyerAccount, registerSellerAccount,
  signInSellerAccount, ensureSellerAuth, getBuyerProfile, saveBuyerProfile
} from './src/features/auth/auth-api.js';

export {
  sanitizeSellerAvatarUrl, planSellerAvatarSync, mapSellerProfileRowToClient, SELLER_GOVERNORATE_AREAS,
  isSellerProfileComplete, isInventoryTrackingEnabled, getSellerProfile, saveSellerAvatarUrl,
  setSellerInventoryTracking, saveSellerProfile, syncSellerProfileVehiclesFromListings, uploadSellerAvatarPhoto,
  fetchPublicSellers, fetchPublicSellerProfile, fetchSellerWarrantySettings, saveSellerWarrantySettings,
  applySellerWarrantySettings, isMissingWorkshopColumnError, isMissingWorkshopTableError, saveLowStockThreshold,
  recordListingView, fetchSellerListingViews, fetchTradePrices, attachTradePrices,
  setListingTradePrice, fetchFavouriteSellers, setFavouriteSeller, fetchCartItems,
  syncCartItems
} from './src/features/seller/seller-api.js';

export {
  APPROVED_LISTINGS_INVALIDATED_AT_KEY, mapListingRowToClient, mapListingClientToRow, INITIAL_APPROVED_LISTINGS,
  getCachedVehicleOptions, invalidateApprovedListingsCache, isListingAvailable, getAvailableListingQuantity,
  isListingVisibleOnMarketplace, isMissingVerifiedColumnError, runListingSelectWithFallback, fetchAvailableVehicleOptions,
  buildPostgrestIlikeOrFilter, fetchApprovedListings, fetchListingCardsByIds, fetchListingById,
  fetchSellerListings, generateProductUuid, buildListingDocument, createListing,
  batchImportListings, updateListing, updateDraftListing, publishDraftListing,
  deleteDraftListing, addListingPhotoIfUnchanged, bulkUpdateListings, extractListingStoragePaths,
  deleteListing, bulkDeleteListings, uploadListingPhoto
} from './src/features/listings/listings-api.js';

export {
  mapOrderRowToClient, fetchSellerOrders, claimGuestOrdersForBuyer, subscribeBuyerOrders,
  subscribeSellerOrders, createOrderRequest, createSellerManualOrder, updateOrderStatus,
  updateOrderShippingStatus, submitSellerRating, submitBuyerRating, fetchMyOrderRatings,
  fetchSellerPublicReviews
} from './src/features/orders/orders-api.js';

export {
  mapCustomRequestToRow, submitCustomRequest, mapCustomRequestRowToClient, fetchSellerAssignedCustomRequests,
  subscribeSellerAssignedCustomRequests, updateSellerCustomRequestResponse
} from './src/features/orders/custom-requests-api.js';

export {
  DEFAULT_PLATFORM_SETTINGS, mapPlatformSettingsRowToClient, fetchPlatformSettings
} from './src/features/admin/platform-settings-api.js';
