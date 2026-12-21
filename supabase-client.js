import { supabase, supabaseConfig, LISTING_PHOTOS_BUCKET } from './src/lib/supabase.js';
import { apiUrl } from './api-client.js';
import { initCapacitorNative } from './capacitor-init.js';
import { createTimedCache, dedupeInFlight, extractVehicleOptions } from './client-cache.js';
import {
  DEFAULT_RATE_LIMITS,
  MAX_IMAGE_DATA_URL_LENGTH,
  assertListingPayloadSize,
  createClientRateLimiter,
  validateImageFile
} from './limits-and-guards.js';
import { blobToDataUrl, compressImage, imageExtensionForType } from './src/lib/image-compress.js';
import {
  DEFAULT_CONNECTION_LIMITS,
  DEFAULT_TIMEOUTS,
  createConcurrencyLimiter,
  fetchWithTimeout,
  withTimeout
} from './network-guards.js';
import { uploadCompressedPhoto } from './media-storage.js';
import { sanitizeImageUrl } from './html-utils.js';
import { installClientErrorMonitoring } from './error-reporting-client.js';
import { getOrderNumber } from './src/features/orders/order-number.js';
import { buildCustomRequestPayload } from './src/features/orders/custom-requests.js';
import {
  getMakeQueryVariants,
  getModelQueryVariants,
  resolveCanonicalVehicle,
  resolvePartName
} from './src/features/listings/vehicle-catalog.js';
import {
  deriveSellerVehiclesFromListings,
  normalizeSellerStockedVehicles
} from './src/features/seller/seller-specialties.js';
import { formatCompactYearField } from './year-field.js';
import { assessListingYears, listingYearError } from './src/lib/year-guard.js';
import {
  DEFAULT_WARRANTY_DAYS,
  formatWarrantyLabel,
  normalizeSellerWarrantyPolicy,
  normalizeWarrantyDays
} from './src/features/listings/warranty-policy.js';
import {
  formatPartConditionForStorage,
  parsePartCondition,
  validatePartCondition
} from './src/features/listings/part-condition.js';
import { getRealProductPhotos, prioritizeListingsWithUploadedPhotos } from './src/lib/part-placeholders.js';
import {
  POSITION_TYPES,
  getPartPositionType,
  isConsumablePart,
  normalizePositionValue
} from './product-categories.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';
import { publishStatusForSeller, validateDraftForPublish } from './src/features/seller/bulk-photo-listing.js';
import { parseOptionalPrice } from './src/features/listings/optional-price.js';
import {
  normalizeAccountType,
  normalizeCartItem,
  normalizeFavouriteSeller,
  normalizeLowStockThreshold,
  resolveEditedListingStatus,
  summarizeListingViews,
  VIEWER_SESSION_STORAGE_KEY
} from './src/features/seller/workshop-trade.js';
import {
  normalizeVisualStatus,
  sanitizeInspectionMediaUrl,
  sanitizeInspectionPhotoList
} from './src/features/orders/order-visual-proof.js';

export { supabase, supabaseConfig, LISTING_PHOTOS_BUCKET };

let filterPartsPromise = null;
function loadFilterParts() {
  filterPartsPromise ??= import('./src/features/listings/parts-search.js').then(mod => mod.filterParts);
  return filterPartsPromise;
}

let dummyCatalogPromise = null;
function loadDummyCatalog() {
  dummyCatalogPromise ??= import('./src/features/listings/dummy-catalog.js');
  return dummyCatalogPromise;
}

// Install non-blocking client error monitoring automatically on every page
installClientErrorMonitoring();

// Apply Capacitor native polish (status bar, safe-area class) when running
// inside the Android/iOS WebView; a safe no-op on the web and in Node tests.
void initCapacitorNative();

const APPROVED_LISTINGS_TTL_MS = 30 * 1000;
const VEHICLE_OPTIONS_TTL_MS = 5 * 60 * 1000;
export const APPROVED_LISTINGS_INVALIDATED_AT_KEY = 'souq_alasli_v2_approved_listings_invalidated_at';
const clientCache = createTimedCache({
  prefix: 'souq_alasli_v2_',
  defaultTtlMs: APPROVED_LISTINGS_TTL_MS
});

function readApprovedListingsInvalidatedAt() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(APPROVED_LISTINGS_INVALIDATED_AT_KEY);
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  } catch {
    return 0;
  }
}

function writeApprovedListingsInvalidatedAt(ts = Date.now()) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(APPROVED_LISTINGS_INVALIDATED_AT_KEY, String(ts));
  } catch {
    // Ignore storage quota or private browsing restrictions
  }
}

function isCacheEntryFresh(cachedAtKey) {
  const invalidatedAt = readApprovedListingsInvalidatedAt();
  if (!invalidatedAt) return true;
  const cachedAt = Number(clientCache.get(cachedAtKey) || 0);
  return cachedAt >= invalidatedAt;
}

const authActionLimiter = createClientRateLimiter({
  windowMs: DEFAULT_RATE_LIMITS.authWindowMs,
  maxAttempts: DEFAULT_RATE_LIMITS.authMax
});
const listingWriteActionLimiter = createClientRateLimiter({
  windowMs: DEFAULT_RATE_LIMITS.listingWriteWindowMs,
  maxAttempts: DEFAULT_RATE_LIMITS.listingWriteMax
});

// Client-side connection / concurrency pool to avoid flooding PostgREST requests
const dbConcurrencyPool = createConcurrencyLimiter(DEFAULT_CONNECTION_LIMITS.maxConcurrentDbRequests);

function runDbOperation(operation, { timeoutMs = DEFAULT_TIMEOUTS.dbReadMs, label = 'db' } = {}) {
  return dbConcurrencyPool.run(() => withTimeout(operation, timeoutMs, label));
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

const BUYER_LOGIN_DOMAIN = '@buyer-login.souqalasli.com';
const SELLER_LOGIN_DOMAIN = '@phone-login.souqalasli.com';

// ---------------------------------------------------------------------------
// Auth Compatibility Facade (backed directly by supabase.auth)
// ---------------------------------------------------------------------------

export function normalizeAuthUser(sbUser) {
  if (!sbUser) return null;
  const meta = sbUser.user_metadata || {};
  return {
    ...sbUser,
    uid: sbUser.id,
    id: sbUser.id,
    email: sbUser.email || null,
    displayName: meta.display_name || meta.full_name || meta.name || '',
    phoneNumber: meta.phone || sbUser.phone || '',
    accountType: meta.account_type || null,
    isAnonymous: Boolean(sbUser.is_anonymous),
    emailVerified: Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at)
  };
}

let currentAuthUser = null;
let initialSessionResolved = false;
const authListeners = new Set();

export const auth = {
  get currentUser() {
    return currentAuthUser;
  },
  set currentUser(user) {
    currentAuthUser = user ? normalizeAuthUser(user) : null;
  }
};

function notifyAuthListeners(user) {
  currentAuthUser = user;
  for (const listener of [...authListeners]) {
    try {
      listener.onNext(user);
    } catch (err) {
      console.error('Auth listener failed:', err);
    }
  }
}

const initialSessionPromise = (async () => {
  try {
    // Bound the initial session read: a hung token refresh must not leave
    // auth-gated pages (seller account/dashboard) on the loading gate
    // forever. On timeout we resolve as signed-out and the guard redirects
    // to login, which is recoverable, instead of spinning indefinitely.
    const { data, error } = await Promise.race([
      supabase.auth.getSession(),
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Timed out reading initial Supabase session')),
          10000
        );
        timer?.unref?.();
      })
    ]);
    if (!error && data?.session?.user) {
      currentAuthUser = normalizeAuthUser(data.session.user);
    } else {
      currentAuthUser = null;
    }
  } catch (err) {
    console.warn('Could not read initial Supabase session:', err?.message || err);
    currentAuthUser = null;
  } finally {
    initialSessionResolved = true;
  }
  return currentAuthUser;
})();

export async function waitForInitialAuthSession() {
  return initialSessionPromise;
}

supabase.auth.onAuthStateChange((_event, session) => {
  initialSessionResolved = true;
  const normalized = session?.user ? normalizeAuthUser(session.user) : null;
  notifyAuthListeners(normalized);
});

export function onAuthStateChanged(_authObj, onNext, onError) {
  const entry = { onNext, onError };
  authListeners.add(entry);

  if (initialSessionResolved) {
    Promise.resolve().then(() => {
      if (authListeners.has(entry)) {
        try {
          onNext(currentAuthUser);
        } catch (err) {
          onError?.(err);
        }
      }
    });
  } else {
    initialSessionPromise
      .then((user) => {
        if (authListeners.has(entry)) {
          onNext(user);
        }
      })
      .catch((err) => {
        if (authListeners.has(entry)) {
          onError?.(err);
        }
      });
  }

  return () => {
    authListeners.delete(entry);
  };
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw mapSupabaseError(error, 'تعذر تسجيل الخروج.');
  }
  notifyAuthListeners(null);
}

export async function completeOAuthCallback({ hash = '', search = '' } = {}) {
  const hashParams = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const searchParams = new URLSearchParams(String(search || '').replace(/^\?/, ''));

  const oauthError =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error');
  if (oauthError) {
    throw new Error(oauthError);
  }

  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  if (accessToken && refreshToken) {
    const { data, error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken
    });
    if (error) {
      throw mapSupabaseError(error, 'تعذر إكمال جلسة تسجيل الدخول عبر Google.');
    }
    const normalized = data?.user ? normalizeAuthUser(data.user) : auth.currentUser;
    if (normalized) notifyAuthListeners(normalized);
    return normalized;
  }

  const authCode = searchParams.get('code');
  if (authCode) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(authCode);
    if (error) {
      throw mapSupabaseError(error, 'تعذر إكمال تسجيل الدخول عبر Google.');
    }
    const normalized = data?.user ? normalizeAuthUser(data.user) : auth.currentUser;
    if (normalized) notifyAuthListeners(normalized);
    return normalized;
  }

  const { data } = await supabase.auth.getSession();
  const normalized = data?.session?.user ? normalizeAuthUser(data.session.user) : null;
  if (normalized) notifyAuthListeners(normalized);
  return normalized;
}

export async function signInWithGoogle({ redirectTo, usePopup } = {}) {
  const hasWindow = typeof window !== 'undefined';
  const isEmbeddedIframe = hasWindow && (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  const shouldUsePopup = typeof usePopup === 'boolean' ? usePopup : isEmbeddedIframe;

  if (shouldUsePopup && hasWindow) {
    const popupTarget = `${window.location.origin}/auth/callback`;
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: popupTarget,
        skipBrowserRedirect: true
      }
    });
    if (error) {
      throw mapSupabaseError(error, 'تعذر تسجيل الدخول عبر Google.');
    }
    if (!data?.url) {
      throw new Error('تعذر إنشاء رابط تسجيل الدخول عبر Google.');
    }

    const popup = window.open(
      data.url,
      'souq_google_oauth',
      'width=520,height=680,resizable=yes,scrollbars=yes'
    );
    if (!popup) {
      const popupErr = new Error('قام المتصفح بحظر نافذة تسجيل الدخول عبر Google. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مرة أخرى.');
      popupErr.code = 'auth/popup-blocked';
      throw popupErr;
    }

    return await new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener('message', onMessage);
        clearInterval(closedCheckTimer);
      };
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onMessage = async (event) => {
        if (event.origin !== window.location.origin) return;
        if (event.data?.type !== 'SUPABASE_OAUTH_CALLBACK') return;
        try {
          const user = await completeOAuthCallback({
            hash: event.data.hash || '',
            search: event.data.search || ''
          });
          finishResolve({ provider: 'google', user });
        } catch (cbErr) {
          finishReject(cbErr);
        }
      };

      window.addEventListener('message', onMessage);

      const closedCheckTimer = setInterval(async () => {
        if (!popup.closed) return;
        // Give postMessage a brief grace period before treating popup close as user cancellation
        setTimeout(async () => {
          if (settled) return;
          try {
            const { data: sessData } = await supabase.auth.getSession();
            if (sessData?.session?.user) {
              const normalized = normalizeAuthUser(sessData.session.user);
              notifyAuthListeners(normalized);
              finishResolve({ provider: 'google', user: normalized });
              return;
            }
          } catch {
            // ignore session probe error on cancellation
          }
          const cancelErr = new Error('تم إغلاق نافذة تسجيل الدخول عبر Google قبل إكمال العملية.');
          cancelErr.code = 'auth/popup-closed-by-user';
          finishReject(cancelErr);
        }, 400);
      }, 500);
    });
  }

  const target = redirectTo || (hasWindow ? `${window.location.origin}/login` : undefined);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: target ? { redirectTo: target } : undefined
  });
  if (error) {
    throw mapSupabaseError(error, 'تعذر تسجيل الدخول عبر Google.');
  }
  return data;
}

export async function updateCurrentUserProfile({ displayName, phone } = {}) {
  const data = {};
  if (typeof displayName === 'string' && displayName.trim()) {
    data.display_name = displayName.trim();
    data.full_name = displayName.trim();
  }
  if (typeof phone === 'string' && phone.trim()) {
    data.phone = phone.trim();
  }
  if (!Object.keys(data).length) return auth.currentUser;
  const { data: updated, error } = await supabase.auth.updateUser({ data });
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث بيانات المستخدم.');
  }
  const normalized = normalizeAuthUser(updated?.user || auth.currentUser);
  notifyAuthListeners(normalized);
  return normalized;
}

export async function getAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function getSessionAccessToken() {
  return getAccessToken();
}

export async function deleteCurrentAccount() {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول أولاً لحذف الحساب.');
  }
  const response = await fetch(apiUrl('/api/account/delete'), {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(data?.error || 'تعذر حذف الحساب.');
    err.status = response.status;
    throw err;
  }
  notifyAuthListeners(null);
  return data;
}

export function mapSupabaseError(error, fallbackMessage = 'حدث خطأ أثناء الاتصال بقاعدة البيانات.') {
  if (!error) return new Error(fallbackMessage);
  const msg = String(error.message || '').trim();
  const lower = msg.toLowerCase();
  const code = String(error.code || error.status || '');

  // Preserve intentional Arabic domain errors raised by our PostgreSQL RPCs (P0001 / P0002)
  const isSafeDomainArabicError =
    (code === 'P0001' || code === 'P0002') &&
    /[\u0600-\u06FF]/.test(msg) &&
    !/\b(select|insert|update|delete|relation|policy|constraint|schema|table|column)\b/i.test(msg);

  let safeMessage = fallbackMessage;
  let normalizedCode = code;

  if (code === '42501' || lower.includes('row-level security') || lower.includes('permission denied')) {
    normalizedCode = 'permission-denied';
    safeMessage = 'ليس لديك صلاحية تنفيذ هذا الإجراء.';
  } else if (isSafeDomainArabicError) {
    safeMessage = msg;
  } else if (code === '23505') {
    safeMessage = 'هذه البيانات مسجلة بالفعل.';
  } else if (code === '23503') {
    safeMessage = 'لا يمكن تعديل أو حذف هذا العنصر لارتباطه بطلبات قائمة.';
  } else if (code === '22P02') {
    safeMessage = 'تنسيق البيانات المدخلة غير صالح.';
  } else if (msg) {
    console.warn('Supabase error sanitized for UI:', code || 'unknown', msg);
  }

  const out = new Error(safeMessage);
  out.code = normalizedCode;
  return out;
}

// ---------------------------------------------------------------------------
// Pure Relational Row Mappers (PostgreSQL snake_case <-> App camelCase)
// ---------------------------------------------------------------------------

export function mapBuyerProfileRowToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    buyerName: row.buyer_name || '',
    phone: row.phone || '',
    accountType: normalizeAccountType(row.account_type),
    isSuspended: Boolean(row.is_suspended),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export function sanitizeSellerAvatarUrl(url) {
  const cleaned = sanitizeImageUrl(url, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('data:')) {
    return cleaned.length <= MAX_IMAGE_DATA_URL_LENGTH ? cleaned : '';
  }
  if (cleaned.length > 2048) return '';
  return cleaned;
}

/**
 * Decide which store-logo URL to show the seller and whether a logo that was
 * saved only to auth user_metadata (because migration 037's avatar_url column
 * did not exist yet) should now be backfilled into seller_profiles so the
 * public directory / profile / landing cards can see it.
 */
export function planSellerAvatarSync(row, metadataAvatarUrl) {
  const rowAvatar = sanitizeSellerAvatarUrl(row?.avatar_url || '');
  if (rowAvatar) return { avatarUrl: rowAvatar, backfillUrl: null };
  const metaAvatar = sanitizeSellerAvatarUrl(metadataAvatarUrl || '');
  if (!metaAvatar) return { avatarUrl: '', backfillUrl: null };
  const columnPresent = Boolean(row) && 'avatar_url' in row;
  return { avatarUrl: metaAvatar, backfillUrl: columnPresent ? metaAvatar : null };
}

export function mapSellerProfileRowToClient(row) {
  if (!row) return null;
  const specialties = normalizeSellerStockedVehicles({
    stockedMakes: Array.isArray(row.stocked_makes) ? row.stocked_makes : [],
    stockedModels: (row.stocked_models && typeof row.stocked_models === 'object' && !Array.isArray(row.stocked_models))
      ? row.stocked_models
      : {}
  });
  return {
    id: row.id,
    sellerName: row.seller_name || '',
    storeName: row.store_name || '',
    phone: row.phone || '',
    governorate: row.governorate || '',
    area: row.area || '',
    addressDetails: row.address_details || '',
    address: row.address || '',
    avatarUrl: sanitizeSellerAvatarUrl(row.avatar_url || ''),
    trackInventory: Boolean(row.track_inventory),
    lowStockThreshold: normalizeLowStockThreshold(row.low_stock_threshold),
    isVerified: Boolean(row.is_verified),
    isSuspended: Boolean(row.is_suspended),
    stockedMakes: specialties.stockedMakes,
    stockedModels: specialties.stockedModels,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export function mapListingRowToClient(row) {
  if (!row) return null;
  const joinedSeller = Array.isArray(row.seller_profile)
    ? row.seller_profile[0]
    : (row.seller_profile || null);

  const photoUrls = Array.isArray(row.photo_urls) ? row.photo_urls : [];
  const sellerLocation = row.seller_location
    || joinedSeller?.address
    || [joinedSeller?.governorate, joinedSeller?.area].filter(Boolean).join('، ')
    || '';

  const sellerSpecialties = normalizeSellerStockedVehicles({
    stockedMakes: Array.isArray(joinedSeller?.stocked_makes) ? joinedSeller.stocked_makes : [],
    stockedModels: (joinedSeller?.stocked_models && typeof joinedSeller.stocked_models === 'object' && !Array.isArray(joinedSeller.stocked_models))
      ? joinedSeller.stocked_models
      : {}
  });

  const parsedCondition = parsePartCondition(row);

  return {
    id: row.id,
    sellerId: row.seller_id,
    sellerProfileId: row.seller_profile_id || null,
    externalKey: row.external_key || null,
    partName: row.part_name || '',
    partNumber: '', // OEM/part-number fields removed from the website (column kept in DB)
    tradePrice: row.trade_price === null || row.trade_price === undefined ? null : Number(row.trade_price) || null,
    make: row.make || '',
    model: row.model || '',
    year: row.year || '',
    engineCC: normalizeEngineCC(row.engine_cc ?? row.engineCC) || null,
    engine_cc: normalizeEngineCC(row.engine_cc ?? row.engineCC) || null,
    category: row.category || '',
    subcategory: row.subcategory || '',
    position: row.position || null,
    source: row.source || '',
    fitmentEvidence: row.fitment_evidence || '',
    condition: row.condition || '',
    partType: parsedCondition.partType,
    conditionGrade: parsedCondition.conditionGrade,
    manufacturerCountry: parsedCondition.manufacturerCountry,
    price: parseOptionalPrice(row.price).price,
    quantity: Number(row.quantity ?? 1),
    reservedQuantity: Number(row.reserved_quantity ?? 0),
    trackInventory: Boolean(row.track_inventory),
    warrantyDays: row.warranty_days === null || row.warranty_days === undefined || row.warranty_days === ''
      ? null
      : normalizeWarrantyDays(row.warranty_days, DEFAULT_WARRANTY_DAYS),
    photoUrls,
    shippingVideoUrl: row.shipping_video_url || row.inspection_video_url || row.video_url || '',
    shippingVideoDuration: row.shipping_video_duration || row.video_duration || '',
    deliveryTerms: row.delivery_terms || '',
    returnTerms: row.return_terms || '',
    sellerName: row.seller_name || joinedSeller?.store_name || joinedSeller?.seller_name || '',
    sellerStoreName: joinedSeller?.store_name || row.seller_name || '',
    sellerContact: row.seller_contact || joinedSeller?.phone || '',
    sellerLocation,
    sellerIsVerified: Boolean(joinedSeller?.is_verified),
    sellerGovernorate: joinedSeller?.governorate || '',
    sellerArea: joinedSeller?.area || '',
    sellerRatingSummary: row.seller_rating_summary || joinedSeller?.rating_summary || null,
    sellerStockedMakes: sellerSpecialties.stockedMakes,
    sellerStockedModels: sellerSpecialties.stockedModels,
    status: row.status || 'pending',
    rejectionReason: row.rejection_reason || '',
    isAvailable: row.is_available !== false,
    lastVerifiedDate: row.last_verified_date || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export function mapListingClientToRow(listingData = {}, sellerId = null) {
  const quantity = Math.max(0, Number.isFinite(Number(listingData.quantity)) ? Math.floor(Number(listingData.quantity)) : 1);
  const reservedQuantity = Math.max(0, Math.min(quantity, Number.isFinite(Number(listingData.reservedQuantity)) ? Math.floor(Number(listingData.reservedQuantity)) : 0));
  const price = parseOptionalPrice(listingData.price).price; // NULL = «السعر عند التواصل»
  const warrantyDays = Math.min(999, Math.max(0, Number.isFinite(Number(listingData.warrantyDays)) ? Math.floor(Number(listingData.warrantyDays)) : 14));
  const trackInventory = Boolean(listingData.trackInventory);
  const isAvailable = trackInventory ? (listingData.isAvailable !== false && quantity - reservedQuantity > 0) : listingData.isAvailable !== false;
  const photoUrls = Array.isArray(listingData.photoUrls) ? listingData.photoUrls.slice(0, 5) : [];

  const canonicalVehicle = resolveCanonicalVehicle(listingData.make, listingData.model, {
    year: listingData.year,
    inferGenerationFromYear: false
  });
  const normalizedMake = canonicalVehicle.makeEntry
    ? canonicalVehicle.makeSlug
    : String(listingData.make || '').trim().toLowerCase();
  const normalizedModel = (canonicalVehicle.modelEntry || canonicalVehicle.legacyFamily)
    ? canonicalVehicle.modelSlug
    : String(listingData.model || '').trim().toLowerCase();

  const hasStructuredCondition = listingData.partType !== undefined
    || listingData.part_type !== undefined
    || listingData.conditionGrade !== undefined
    || listingData.condition_grade !== undefined
    || listingData.manufacturerCountry !== undefined
    || listingData.manufacturer_country !== undefined;
  const hasAnyConditionText = Boolean(String(listingData.condition || '').trim());
  const parsedCondition = (hasStructuredCondition || hasAnyConditionText)
    ? parsePartCondition(listingData)
    : null;
  const resolvedConditionText = parsedCondition
    ? formatPartConditionForStorage(parsedCondition)
    : String(listingData.condition || '').trim();
  const persistedCondition = parsedCondition || parsePartCondition({});

  const compactYear = formatCompactYearField(listingData.year, { maxLength: 40 });
  const normalizedEngineCC = normalizeEngineCC(listingData.engineCC ?? listingData.engine_cc ?? '') || null;
  const normalizedCategory = String(listingData.category || '').trim();
  const normalizedSubcategory = String(listingData.subcategory || '').trim();
  const partPosType = getPartPositionType(normalizedSubcategory, normalizedCategory);
  const normalizedPosition = partPosType === POSITION_TYPES.NONE
    ? null
    : normalizePositionValue(listingData.position, partPosType);
  const resolvedPartName = resolvePartName(listingData.partName, {
    subcategory: normalizedSubcategory,
    category: normalizedCategory,
    position: normalizedPosition || '',
    make: normalizedMake,
    model: normalizedModel,
    year: compactYear,
    lang: 'ar'
  });

  const row = {
    seller_id: sellerId || listingData.sellerId,
    part_name: resolvedPartName,
    make: normalizedMake,
    model: normalizedModel,
    year: compactYear,
    engine_cc: normalizedEngineCC,
    category: normalizedCategory,
    subcategory: normalizedSubcategory,
    position: normalizedPosition,
    source: String(listingData.source || '').trim(),
    fitment_evidence: String(listingData.fitmentEvidence || '').trim(),
    condition: resolvedConditionText,
    part_type: persistedCondition.partType,
    condition_grade: persistedCondition.conditionGrade,
    manufacturer_country: persistedCondition.manufacturerCountry,
    price,
    quantity,
    reserved_quantity: reservedQuantity,
    track_inventory: trackInventory,
    warranty_days: warrantyDays,
    photo_urls: photoUrls,
    delivery_terms: String(listingData.deliveryTerms || '').trim(),
    return_terms: String(listingData.returnTerms || '').trim(),
    seller_name: String(listingData.sellerName || '').trim(),
    seller_contact: String(listingData.sellerContact || '').trim(),
    seller_location: String(listingData.sellerLocation || '').trim(),
    // Bulk-photo drafts stay drafts (never auto-published); everything
    // else enters moderation as pending, exactly as before.
    status: String(listingData.status || '').trim().toLowerCase() === 'draft' ? 'draft' : 'pending',
    is_available: String(listingData.status || '').trim().toLowerCase() === 'draft' ? false : isAvailable,
    last_verified_date: listingData.lastVerifiedDate || new Date().toISOString().split('T')[0]
  };

  if (listingData.id && isUuid(listingData.id)) {
    row.id = listingData.id.trim();
  }
  if (listingData.externalKey && String(listingData.externalKey).trim()) {
    row.external_key = String(listingData.externalKey).trim().slice(0, 128);
  }
  return row;
}

export function mapOrderRowToClient(row) {
  if (!row) return null;
  const joinedListing = Array.isArray(row.listing) ? row.listing[0] : (row.listing || null);
  const normalizedStatus = String(row.status || 'pending').trim().toLowerCase();
  const isDelivered = normalizedStatus === 'delivered' || normalizedStatus === 'completed';
  return {
    id: row.id,
    orderNumber: row.order_number || '',
    listingId: row.listing_id || '',
    sellerId: row.seller_id || '',
    buyerId: row.buyer_id || '',
    partName: row.part_name || joinedListing?.part_name || '',
    partNumber: '',
    priceType: row.price_type === 'trade' ? 'trade' : 'retail',
    cartGroupId: row.cart_group_id || null,
    listingMake: row.listing_make || joinedListing?.make || '',
    listingModel: row.listing_model || joinedListing?.model || '',
    listingYear: row.listing_year || joinedListing?.year || '',
    listingEngineCC: normalizeEngineCC(row.listing_engine_cc ?? row.listingEngineCC ?? joinedListing?.engine_cc ?? '') || null,
    listingPosition: row.listing_position || row.listingPosition || joinedListing?.position || '',
    listingPrice: Number(row.listing_price ?? joinedListing?.price ?? 0),
    listingPartType: String(row.listingPartType || joinedListing?.part_type || '').trim(),
    listingCondition: String(row.listingCondition || joinedListing?.condition || '').trim(),
    listingCategory: String(row.listingCategory || joinedListing?.category || '').trim(),
    isConsumable: Boolean(row.isConsumable ?? isConsumablePart(row.part_name || joinedListing?.part_name || '', joinedListing?.category || '')),
    sellerName: row.seller_name || joinedListing?.seller_name || '',
    sellerContact: joinedListing?.seller_contact || '',
    sellerPhone: String(row.seller_phone || joinedListing?.seller_contact || '').trim(),
    quantity: Number(row.quantity ?? 1),
    buyerName: row.buyer_name || '',
    buyerContact: row.buyer_contact || '',
    governorate: row.governorate || '',
    addressNotes: row.address_notes || '',
    shippingStatus: row.shipping_status || (isDelivered ? 'delivered' : (normalizedStatus === 'cancelled' || normalizedStatus === 'declined' ? 'cancelled' : 'pending_confirmation')),
    trackingCode: row.tracking_code || '',
    monitoringNotes: row.monitoring_notes || '',
    visualStatus: normalizeVisualStatus(row.visual_status ?? row.visualStatus),
    inspectionPhotos: sanitizeInspectionPhotoList(row.inspection_photos ?? row.inspectionPhotos ?? []),
    inspectionVideoUrl: sanitizeInspectionMediaUrl(row.inspection_video_url ?? row.inspectionVideoUrl ?? '', { allowVideoDataUrl: true }),
    workerName: String(row.worker_name ?? row.workerName ?? '').trim(),
    visualUpdatedAt: row.visual_updated_at || row.visualUpdatedAt || null,
    buyerDecisionAt: row.buyer_decision_at || row.buyerDecisionAt || null,
    isGuestOrder: !row.buyer_id,
    status: row.status || 'pending',
    stockReserved: Boolean(row.stock_reserved),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    deliveredAt: row.delivered_at || (isDelivered ? (row.updated_at || null) : null)
  };
}

export function mapCustomRequestToRow(payload = {}) {
  const row = {
    car_details: String(payload.carDetails || '').trim(),
    part_description: String(payload.partDescription || '').trim(),
    whatsapp_phone: String(payload.whatsappPhone || '').trim(),
    status: 'pending',
    source: String(payload.source || 'home_page').trim()
  };
  if (payload.vin) row.vin = String(payload.vin).trim();
  if (payload.requesterName) row.requester_name = String(payload.requesterName).trim();
  if (payload.userId && isUuid(payload.userId)) row.user_id = payload.userId;
  return row;
}

// ---------------------------------------------------------------------------
// Auth Role & Account Helpers
// ---------------------------------------------------------------------------

export function isBuyerEmail(email) {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(BUYER_LOGIN_DOMAIN);
}

export function isAuthenticatedSellerUser(user) {
  return Boolean(user && !user.isAnonymous && !isBuyerEmail(user.email));
}

export function isAuthenticatedBuyerUser(user) {
  return Boolean(user && !user.isAnonymous && (isBuyerEmail(user.email) || user.accountType === 'buyer'));
}

export async function checkIsAdmin(user = auth.currentUser) {
  if (!user || user.isAnonymous) return false;
  try {
    const { data, error } = await runDbOperation(
      () => supabase.from('admins').select('user_id').eq('user_id', user.uid).maybeSingle(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:check-admin' }
    );
    return !error && Boolean(data?.user_id);
  } catch {
    return false;
  }
}

export function clearAuthLocalStorage() {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('boop_merchant_') || key === 'souq_alasli_approved_listings_v2')) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in private browsing contexts
  }
}

function createUserAuthError(message, code = 'auth/validation-error') {
  const err = new Error(message);
  err.code = code;
  err.isUserAuthError = true;
  return err;
}

export function normalizeEgyptianPhoneForLogin(phone) {
  const digits = String(phone || '')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  const local = digits.startsWith('20') && digits.length === 12
    ? digits.slice(2)
    : digits.startsWith('0') && digits.length === 11
      ? digits.slice(1)
      : digits;
  if (!/^1[0125]\d{8}$/.test(local)) {
    throw createUserAuthError('أدخل رقم هاتف مصريًا صحيحًا مثل 01012345678.', 'auth/invalid-phone');
  }
  return local;
}

export function buyerAuthEmailFromPhone(phone) {
  return `${normalizeEgyptianPhoneForLogin(phone)}${BUYER_LOGIN_DOMAIN}`;
}

export function sellerAuthEmailFromPhone(phone) {
  return `${normalizeEgyptianPhoneForLogin(phone)}${SELLER_LOGIN_DOMAIN}`;
}

export function mapPhoneAuthError(error, role = 'seller') {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  if (msg.includes('already registered') || msg.includes('already exists') || code === 'user_already_exists') {
    return createUserAuthError(
      role === 'buyer'
        ? 'هذا الرقم مسجل بالفعل. اختر «تسجيل الدخول».'
        : 'رقم الهاتف مسجل بالفعل كحساب تاجر. اختر «تسجيل الدخول».',
      'auth/phone-already-in-use'
    );
  }
  if (msg.includes('invalid login credentials') || code === 'invalid_credentials') {
    return createUserAuthError('رقم الهاتف أو كلمة المرور غير صحيحة.', 'auth/invalid-credentials');
  }
  if (msg.includes('email not confirmed') || code === 'email_not_confirmed') {
    return createUserAuthError('الحساب غير مفعّل حاليًا. يرجى المحاولة لاحقًا أو التواصل مع الدعم الفني.', 'auth/unconfirmed');
  }
  if (
    code === 'over_email_send_rate_limit' ||
    msg.includes('email rate limit') ||
    msg.includes('over_email_send_rate_limit')
  ) {
    return createUserAuthError('محاولات تسجيل كثيرة مؤقتًا. يرجى الانتظار قليلًا ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }
  if (code === 'email_address_invalid' || (msg.includes('email address') && msg.includes('invalid'))) {
    return createUserAuthError('تعذر التحقق من بيانات الحساب. حدّث الصفحة ثم أعد المحاولة.', 'auth/invalid-account');
  }
  if (msg.includes('rate limit') || code === 'over_request_rate_limit' || error?.status === 429) {
    return createUserAuthError('محاولات دخول كثيرة. انتظر قليلاً ثم حاول مرة أخرى.', 'auth/rate-limit');
  }
  if (msg.includes('password') && msg.includes('least')) {
    return createUserAuthError('كلمة المرور ضعيفة جدًا. استخدم 8 أحرف على الأقل.', 'auth/weak-password');
  }
  return mapSupabaseError(error, 'تعذر إتمام عملية تسجيل الدخول.');
}

export async function registerBuyerAccount({ phone, password, buyerName }) {
  const localPhone = normalizeEgyptianPhoneForLogin(phone);
  const name = String(buyerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw createUserAuthError('أدخل اسمًا صحيحًا من حرفين إلى 120 حرفًا.', 'auth/invalid-name');
  }
  if (String(password || '').length < 8) {
    throw createUserAuthError('استخدم كلمة مرور لا تقل عن 8 أحرف.', 'auth/weak-password');
  }
  const authRate = authActionLimiter.check('buyer-register');
  if (!authRate.allowed) {
    throw createUserAuthError('محاولات تسجيل كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }

  const email = `${localPhone}${BUYER_LOGIN_DOMAIN}`;
  const formattedPhone = `0${localPhone}`;
  const { data, error } = await supabase.auth.signUp({
    email,
    password: String(password),
    options: {
      data: {
        display_name: name,
        full_name: name,
        phone: formattedPhone,
        account_type: 'buyer'
      }
    }
  });
  if (error) {
    throw mapPhoneAuthError(error, 'buyer');
  }
  if (!data?.user) {
    throw new Error('تعذر إنشاء حساب المشتري.');
  }
  if (!data?.session) {
    throw createUserAuthError('تم إنشاء الحساب ولكن يلزم تفعيله قبل تسجيل الدخول. يرجى المحاولة لاحقًا أو التواصل مع الدعم.', 'auth/session-pending');
  }

  const normalizedUser = normalizeAuthUser(data.user);
  await saveBuyerProfile({ buyerName: name, phone: formattedPhone }, normalizedUser);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function signInBuyerAccount({ phone, password }) {
  const email = buyerAuthEmailFromPhone(phone);
  const authRate = authActionLimiter.check('buyer-signin');
  if (!authRate.allowed) {
    throw new Error('محاولات دخول كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: String(password || '')
  });
  if (error) {
    throw mapPhoneAuthError(error, 'buyer');
  }
  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function registerSellerAccount({ phone, password, sellerName }) {
  const localPhone = normalizeEgyptianPhoneForLogin(phone);
  const name = String(sellerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw createUserAuthError('أدخل اسمًا صحيحًا للتاجر أو المتجر من حرفين إلى 120 حرفًا.', 'auth/invalid-name');
  }
  if (String(password || '').length < 8) {
    throw createUserAuthError('استخدم كلمة مرور لا تقل عن 8 أحرف.', 'auth/weak-password');
  }
  const authRate = authActionLimiter.check('seller-register');
  if (!authRate.allowed) {
    throw createUserAuthError('محاولات تسجيل كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }

  const email = `${localPhone}${SELLER_LOGIN_DOMAIN}`;
  const formattedPhone = `0${localPhone}`;
  const { data, error } = await supabase.auth.signUp({
    email,
    password: String(password),
    options: {
      data: {
        display_name: name,
        full_name: name,
        phone: formattedPhone,
        account_type: 'seller'
      }
    }
  });
  if (error) {
    throw mapPhoneAuthError(error, 'seller');
  }
  if (!data?.user) {
    throw new Error('تعذر إنشاء حساب التاجر.');
  }
  if (!data?.session) {
    throw createUserAuthError('تم إنشاء الحساب ولكن يلزم تفعيله قبل تسجيل الدخول. يرجى المحاولة لاحقًا أو التواصل مع الدعم.', 'auth/session-pending');
  }

  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function signInSellerAccount({ phone, password }) {
  const email = sellerAuthEmailFromPhone(phone);
  const authRate = authActionLimiter.check('seller-signin');
  if (!authRate.allowed) {
    throw new Error('محاولات دخول كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: String(password || '')
  });
  if (error) {
    throw mapPhoneAuthError(error, 'seller');
  }
  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function ensureSellerAuth() {
  await initialSessionPromise;
  const current = auth.currentUser;
  if (current) {
    if (isBuyerEmail(current.email)) {
      const err = new Error('هذه الجلسة تخص حساب مشتري. يرجى تسجيل الدخول بحساب تاجر.');
      err.code = 'auth/buyer-not-allowed';
      err.reason = 'buyer-not-allowed';
      err.isBuyer = true;
      throw err;
    }
    if (!current.isAnonymous) {
      return current;
    }
  }
  const err = new Error('يرجى تسجيل الدخول إلى حساب التاجر للمتابعة.');
  err.code = 'auth/seller-required';
  throw err;
}

// ---------------------------------------------------------------------------
// Buyer & Seller Profiles
// ---------------------------------------------------------------------------

export async function getBuyerProfile(uid = auth.currentUser?.uid) {
  if (!uid) return null;
  const { data, error } = await runDbOperation(
    () => supabase.from('buyer_profiles').select('*').eq('id', uid).maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:get-buyer-profile' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل ملف المشتري.');
  }
  return mapBuyerProfileRowToClient(data);
}

export async function saveBuyerProfile({ buyerName, phone, accountType }, explicitUser = null) {
  const user = explicitUser || auth.currentUser;
  if (!user || user.isAnonymous) {
    throw new Error('سجّل الدخول إلى حساب المشتري لحفظ الملف الشخصي.');
  }
  const name = String(buyerName || '').trim();
  const normalizedPhone = String(phone || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا من حرفين إلى 120 حرفًا.');
  }
  if (normalizedPhone && !/^\+?[\d\s()-]{7,20}$/.test(normalizedPhone)) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }

  let { data, error } = await runDbOperation(
    () => supabase
      .from('buyer_profiles')
      .upsert(
        {
          id: user.uid,
          buyer_name: name,
          phone: normalizedPhone,
          ...(accountType !== undefined ? { account_type: normalizeAccountType(accountType) } : {})
        },
        { onConflict: 'id' }
      )
      .select()
      .single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-buyer-profile' }
  );
  if (error && accountType !== undefined && isMissingWorkshopColumnError(error)) {
    ({ data, error } = await runDbOperation(
      () => supabase
        .from('buyer_profiles')
        .upsert({ id: user.uid, buyer_name: name, phone: normalizedPhone }, { onConflict: 'id' })
        .select()
        .single(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-buyer-profile-legacy' }
    ));
    if (!error && data) {
      const mapped = mapBuyerProfileRowToClient(data);
      mapped.accountType = normalizeAccountType(accountType);
      mapped.accountTypePendingMigration = true;
      return mapped;
    }
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر حفظ ملف المشتري.');
  }
  return mapBuyerProfileRowToClient(data);
}

export const SELLER_GOVERNORATE_AREAS = Object.freeze({
  'القاهرة': [
    'مدينة نصر', 'مصر الجديدة', 'المعادي', 'الحرفيين', 'التجمع الخامس',
    'التجمع الأول', 'الشروق', 'مدينتي', 'الرحاب', 'العبور',
    'وسط البلد', 'التوفيقية', 'الزمالك', 'جاردن سيتي', 'شبرا',
    'عين شمس', 'المطرية', 'الزيتون', 'الوايلي', 'العباسية',
    'حدائق القبة', 'المرج', 'السلام', 'حلوان', 'المقطم',
    'دار السلام', 'البساتين', 'السيدة زينب', 'مصر القديمة', 'بدر',
    'العاصمة الإدارية'
  ],
  'الجيزة': [
    'الدقي', 'المهندسين', 'العجوزة', 'الهرم', 'فيصل',
    'حدائق الأهرام', '6 أكتوبر', 'الشيخ زايد', 'حدائق أكتوبر', 'إمبابة',
    'الوراق', 'بولاق الدكرور', 'العمرانية', 'المنيب', 'الحوامدية',
    'البدرشين', 'أبو رواش', 'كرداسة', 'أوسيم', 'الصف', 'أطفيح'
  ]
});

export function isSellerProfileComplete(profile) {
  if (!profile) return false;
  const hasName = String(profile.sellerName || '').trim().length >= 2;
  const hasStore = String(profile.storeName || '').trim().length >= 2;
  const hasPhone = /^\+?[\d\s()-]{7,20}$/.test(String(profile.phone || '').trim());
  const hasStructuredAddress = Boolean(
    profile.governorate &&
    SELLER_GOVERNORATE_AREAS[profile.governorate] &&
    profile.area &&
    SELLER_GOVERNORATE_AREAS[profile.governorate].includes(profile.area) &&
    String(profile.addressDetails || '').trim().length >= 5
  );
  const hasLegacyAddress = String(profile.address || '').trim().length >= 5;
  return hasName && hasStore && hasPhone && (hasStructuredAddress || hasLegacyAddress);
}

export function isInventoryTrackingEnabled(profile) {
  return Boolean(profile?.trackInventory);
}

export async function getSellerProfile(uid = auth.currentUser?.uid) {
  if (!uid) return null;
  const { data, error } = await runDbOperation(
    () => supabase.from('seller_profiles').select('*').eq('id', uid).maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:get-seller-profile' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل بيانات المتجر.');
  }
  const mapped = mapSellerProfileRowToClient(data);
  if (mapped && auth.currentUser?.uid === uid) {
    const plan = planSellerAvatarSync(data, auth.currentUser?.user_metadata?.avatar_url || '');
    if (plan.avatarUrl) mapped.avatarUrl = plan.avatarUrl;
    if (plan.backfillUrl) {
      // Logo was saved to auth metadata before migration 037 existed; copy it
      // into seller_profiles now so public seller cards can display it.
      try {
        await runDbOperation(
          () => supabase.from('seller_profiles').update({ avatar_url: plan.backfillUrl }).eq('id', uid),
          { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:backfill-seller-avatar' }
        );
      } catch {
        // Best effort: the seller still sees the logo; next save retries.
      }
    }
  }
  return mapped;
}

async function syncSellerAvatarMetadata(avatarUrl) {
  const current = sanitizeSellerAvatarUrl(auth.currentUser?.user_metadata?.avatar_url || '');
  const next = sanitizeSellerAvatarUrl(avatarUrl || '');
  if (current === next || typeof supabase?.auth?.updateUser !== 'function') return;
  try {
    await supabase.auth.updateUser({ data: { avatar_url: next || null } });
  } catch {
    // Metadata is only a mirror/fallback; the profile column is the source.
  }
}

/**
 * Persist just the store logo (upload/remove) without requiring a full
 * profile-form save. Returns whether the logo is publicly visible yet:
 * - savedPublicly: written to seller_profiles.avatar_url
 * - pendingPublic: column missing (migration 037 not applied); logo kept in
 *   auth metadata and backfilled automatically once the column exists
 * - profileExists false: new seller with no profile row yet; the logo is
 *   mirrored to metadata and written by the first full profile save
 */
export async function saveSellerAvatarUrl(avatarUrl) {
  const user = auth.currentUser;
  if (!isAuthenticatedSellerUser(user)) {
    throw new Error('سجّل الدخول إلى حساب التاجر لحفظ صورة المتجر.');
  }
  const rawAvatar = avatarUrl === null || avatarUrl === undefined ? '' : String(avatarUrl).trim();
  let cleanedAvatar = '';
  if (rawAvatar) {
    cleanedAvatar = sanitizeSellerAvatarUrl(rawAvatar);
    if (!cleanedAvatar) {
      throw new Error('صورة المتجر غير صالحة أو حجمها كبير جداً. اختر صورة أصغر.');
    }
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('seller_profiles')
      .update({ avatar_url: cleanedAvatar || null })
      .eq('id', user.uid)
      .select('id')
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-seller-avatar' }
  );

  if (error) {
    if (isMissingVerifiedColumnError(error)) {
      await syncSellerAvatarMetadata(cleanedAvatar);
      return { avatarUrl: cleanedAvatar, savedPublicly: false, pendingPublic: Boolean(cleanedAvatar), profileExists: null };
    }
    throw mapSupabaseError(error, 'تعذر حفظ صورة المتجر.');
  }

  await syncSellerAvatarMetadata(cleanedAvatar);
  if (!data) {
    return { avatarUrl: cleanedAvatar, savedPublicly: false, pendingPublic: false, profileExists: false };
  }
  invalidateApprovedListingsCache();
  return { avatarUrl: cleanedAvatar, savedPublicly: true, pendingPublic: false, profileExists: true };
}

/**
 * Updates the seller's inventory tracking mode atomically in PostgreSQL via RPC
 * (single set-based SQL update across seller_profiles + listings).
 */
export async function setSellerInventoryTracking(enabled) {
  const user = auth.currentUser;
  if (!isAuthenticatedSellerUser(user)) {
    throw new Error('سجّل الدخول إلى حساب التاجر لتعديل إعدادات المخزون.');
  }
  const normalized = Boolean(enabled);

  const { error } = await runDbOperation(
    () => supabase.rpc('sync_seller_track_inventory', { p_track_inventory: normalized }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:sync-track-inventory' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث إعدادات إدارة المخزون.');
  }

  invalidateApprovedListingsCache();
  return normalized;
}

export async function saveSellerProfile({ sellerName, storeName, phone, governorate, area, addressDetails, address, trackInventory, stockedMakes, stockedModels, avatarUrl }) {
  const user = auth.currentUser;
  if (!isAuthenticatedSellerUser(user)) {
    throw new Error('سجّل الدخول إلى حساب التاجر لحفظ بيانات المتجر.');
  }
  const name = String(sellerName || '').trim();
  const store = String(storeName || '').trim();
  const normalizedPhone = String(phone || '').trim();
  const gov = String(governorate || '').trim();
  const selectedArea = String(area || '').trim();
  const details = String(addressDetails || '').trim();

  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا للتاجر من حرفين إلى 120 حرفًا.');
  }
  if (store.length < 2 || store.length > 120) {
    throw new Error('أدخل اسم متجر من حرفين إلى 120 حرفًا.');
  }
  if (!/^\+?[\d\s()-]{7,20}$/.test(normalizedPhone)) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }

  let normalizedAddress = String(address || '').trim();
  const profileRow = {
    id: user.uid,
    seller_name: name,
    store_name: store,
    phone: normalizedPhone
  };

  if (gov || selectedArea || details) {
    if (!SELLER_GOVERNORATE_AREAS[gov]) {
      throw new Error('اختر المحافظة: القاهرة أو الجيزة.');
    }
    if (!SELLER_GOVERNORATE_AREAS[gov].includes(selectedArea)) {
      throw new Error('اختر المنطقة من القائمة.');
    }
    if (details.length < 5 || details.length > 200) {
      throw new Error('اكتب تفاصيل العنوان (الشارع ورقم المحل) من 5 إلى 200 حرف.');
    }
    normalizedAddress = `${gov}، ${selectedArea} - ${details}`;
    profileRow.governorate = gov;
    profileRow.area = selectedArea;
    profileRow.address_details = details;
  } else if (normalizedAddress.length < 5 || normalizedAddress.length > 300) {
    throw new Error('أدخل عنوان المتجر بالكامل (من 5 إلى 300 حرف).');
  }

  profileRow.address = normalizedAddress;
  if (typeof trackInventory === 'boolean') {
    profileRow.track_inventory = trackInventory;
  }
  const hasStockedPayload = stockedMakes !== undefined || stockedModels !== undefined;
  if (hasStockedPayload) {
    const normalizedVehicles = normalizeSellerStockedVehicles({
      stockedMakes: Array.isArray(stockedMakes) ? stockedMakes : [],
      stockedModels: (stockedModels && typeof stockedModels === 'object' && !Array.isArray(stockedModels))
        ? stockedModels
        : {}
    });
    profileRow.stocked_makes = normalizedVehicles.stockedMakes;
    profileRow.stocked_models = normalizedVehicles.stockedModels;
  }
  const hasAvatarPayload = avatarUrl !== undefined;
  if (hasAvatarPayload) {
    const rawAvatar = avatarUrl === null ? '' : String(avatarUrl).trim();
    if (!rawAvatar) {
      profileRow.avatar_url = null;
    } else {
      const cleanedAvatar = sanitizeSellerAvatarUrl(rawAvatar);
      if (!cleanedAvatar) {
        throw new Error('صورة المتجر غير صالحة أو حجمها كبير جداً. اختر صورة أصغر.');
      }
      profileRow.avatar_url = cleanedAvatar;
    }
  }

  let { data, error } = await runDbOperation(
    () => supabase
      .from('seller_profiles')
      .upsert(profileRow, { onConflict: 'id' })
      .select()
      .single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-seller-profile' }
  );

  // Graceful fallback if optional columns (stocked_makes / stocked_models / avatar_url) are not yet applied in Supabase
  let savedWithAvatarFallback = false;
  if (error && (hasStockedPayload || hasAvatarPayload) && isMissingVerifiedColumnError(error)) {
    const legacyRow = { ...profileRow };
    delete legacyRow.stocked_makes;
    delete legacyRow.stocked_models;
    delete legacyRow.avatar_url;
    savedWithAvatarFallback = hasAvatarPayload;
    ({ data, error } = await runDbOperation(
      () => supabase
        .from('seller_profiles')
        .upsert(legacyRow, { onConflict: 'id' })
        .select()
        .single(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-seller-profile-legacy' }
    ));
  }

  if (error) {
    throw mapSupabaseError(error, 'تعذر حفظ بيانات المتجر.');
  }

  if (hasAvatarPayload) {
    // Await the metadata mirror so it cannot be lost to the post-save redirect,
    // and so a removed logo is not resurrected by the backfill in
    // getSellerProfile. When the column is missing this mirror is the only
    // copy, so it must land before we report success.
    await syncSellerAvatarMetadata(profileRow.avatar_url || '');
  }

  if (typeof trackInventory === 'boolean') {
    Promise.resolve()
      .then(() => supabase.rpc('sync_seller_track_inventory', { p_track_inventory: trackInventory }))
      .then(({ error: syncErr } = {}) => {
        if (syncErr) {
          console.warn('Background listing trackInventory sync failed:', syncErr?.message || syncErr);
        }
      })
      .catch(err => {
        console.warn('Background listing trackInventory sync failed:', err?.message || err);
      });
  }

  invalidateApprovedListingsCache();
  const mapped = mapSellerProfileRowToClient(data);
  if (mapped && savedWithAvatarFallback && !mapped.avatarUrl && profileRow.avatar_url) {
    mapped.avatarUrl = profileRow.avatar_url;
  }
  if (mapped) {
    // True when the logo could not be written to seller_profiles (migration
    // 037 not applied yet), so public cards cannot show it yet. Callers must
    // tell the seller instead of silently reporting full success.
    mapped.avatarPendingPublic = Boolean(savedWithAvatarFallback && profileRow.avatar_url);
  }
  return mapped;
}

// ---------------------------------------------------------------------------
// Listings Queries, Joins & Mutations
// ---------------------------------------------------------------------------

export const INITIAL_APPROVED_LISTINGS = [];

export function getCachedVehicleOptions() {
  if (!isCacheEntryFresh('vehicle_options_cached_at')) {
    clientCache.remove('vehicle_options');
    clientCache.remove('vehicle_options_cached_at');
    return null;
  }
  return clientCache.get('vehicle_options');
}

export function invalidateApprovedListingsCache() {
  clientCache.remove('approved_listings');
  clientCache.remove('approved_listings_cached_at');
  clientCache.remove('vehicle_options');
  clientCache.remove('vehicle_options_cached_at');
  writeApprovedListingsInvalidatedAt(Date.now());
}

export function isListingAvailable(listing) {
  if (!listing || listing.isAvailable === false) return false;
  if (!listing.trackInventory) return true;
  return Number(listing.quantity ?? 1) - Number(listing.reservedQuantity || 0) > 0;
}

export function getAvailableListingQuantity(listing) {
  if (!listing || listing.isAvailable === false) return 0;
  if (!listing.trackInventory) return Math.max(1, Number(listing.quantity ?? 1) || 1);
  return Math.max(0, Number(listing.quantity ?? 1) - Number(listing.reservedQuantity || 0));
}

export function isListingVisibleOnMarketplace(listing) {
  if (!listing) return false;
  if (listing.isDemoListing === true) return true;
  if (String(listing.status || '').toLowerCase() !== 'approved') return false;
  return isListingAvailable(listing);
}

const LISTING_WITH_SELLER_SELECT = `
  *,
  seller_profile:seller_profiles (
    store_name,
    phone,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_WITH_SELLER_VERIFIED_SELECT = LISTING_WITH_SELLER_SELECT;

const LISTING_WITH_SELLER_LEGACY_SELECT = `
  *,
  seller_profile:seller_profiles (
    store_name,
    phone,
    address,
    governorate,
    area,
    track_inventory
  )
`;

const LISTING_CARD_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  engine_cc,
  category,
  subcategory,
  position,
  fitment_evidence,
  condition,
  part_type,
  condition_grade,
  manufacturer_country,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_CARD_VERIFIED_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  category,
  subcategory,
  fitment_evidence,
  condition,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory,
    is_verified
  )
`;

const LISTING_CARD_LEGACY_SELECT = `
  id,
  seller_id,
  seller_profile_id,
  part_name,
  make,
  model,
  year,
  category,
  subcategory,
  fitment_evidence,
  condition,
  price,
  quantity,
  reserved_quantity,
  track_inventory,
  warranty_days,
  photo_urls,
  seller_name,
  seller_location,
  status,
  is_available,
  last_verified_date,
  created_at,
  updated_at,
  seller_profile:seller_profiles (
    store_name,
    address,
    governorate,
    area,
    track_inventory
  )
`;

const LISTING_SELECT_TIERS = Object.freeze({
  card: [LISTING_CARD_SELECT, LISTING_CARD_VERIFIED_SELECT, LISTING_CARD_LEGACY_SELECT],
  full: [LISTING_WITH_SELLER_VERIFIED_SELECT, LISTING_WITH_SELLER_LEGACY_SELECT]
});

const activeListingSelectTierByKind = {
  card: 0,
  full: 0
};

const ASCII_FILTER_TOKEN_RE = /^[a-z0-9][a-z0-9\s._-]{0,63}$/i;

function isSchemaPendingError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || code === 'PGRST202' || code === '42883' || msg.includes('schema cache');
}

export function isMissingVerifiedColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  if (code === '42501' && (
    msg.includes('seller_profiles') ||
    msg.includes('is_verified') ||
    msg.includes('avatar_url') ||
    msg.includes('stocked_makes') ||
    msg.includes('stocked_models') ||
    msg.includes('stocked_vehicles')
  )) {
    return true;
  }
  return (code === '42703' || code === 'PGRST204') && (
    msg.includes('is_verified') ||
    msg.includes('avatar_url') ||
    msg.includes('stocked_makes') ||
    msg.includes('stocked_models') ||
    msg.includes('stocked_vehicles') ||
    msg.includes('part_type') ||
    msg.includes('condition_grade') ||
    msg.includes('manufacturer_country') ||
    msg.includes('position') ||
    msg.includes('engine_cc') ||
    msg.includes('assigned_seller_id') ||
    msg.includes('seller_response_status')
  );
}

export async function runListingSelectWithFallback(kind, executeWithSelect, { timeoutMs = DEFAULT_TIMEOUTS.dbReadMs, label = 'supabase:listings' } = {}) {
  const tierKey = LISTING_SELECT_TIERS[kind] ? kind : 'card';
  const tiers = LISTING_SELECT_TIERS[tierKey];
  const startIdx = Math.min(activeListingSelectTierByKind[tierKey] || 0, tiers.length - 1);
  let lastResult = { data: null, error: null };

  for (let tierIdx = startIdx; tierIdx < tiers.length; tierIdx += 1) {
    const tierLabel = tierIdx === 0 ? label : `${label}-tier-${tierIdx}`;
    lastResult = await runDbOperation(
      () => executeWithSelect(tiers[tierIdx]),
      { timeoutMs, label: tierLabel }
    );
    if (!lastResult.error) {
      activeListingSelectTierByKind[tierKey] = tierIdx;
      return lastResult;
    }
    if (!isMissingVerifiedColumnError(lastResult.error)) {
      return lastResult;
    }
    // Remember the highest supported tier for the remainder of this session so subsequent queries avoid extra round trips
    activeListingSelectTierByKind[tierKey] = Math.min(tierIdx + 1, tiers.length - 1);
  }

  return lastResult;
}

async function fetchAllApprovedListingsCached({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    if (isCacheEntryFresh('approved_listings_cached_at')) {
      const cached = clientCache.get('approved_listings');
      if (Array.isArray(cached)) {
        return cached;
      }
    } else {
      clientCache.remove('approved_listings');
      clientCache.remove('approved_listings_cached_at');
    }
  }

  return dedupeInFlight('approved-listings', async () => {
    const fetchStartedAt = Date.now();
    const pageSize = DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit;
    const { data, error } = await runListingSelectWithFallback(
      'card',
      (selectClause) => supabase
        .from('listings')
        .select(selectClause)
        .eq('status', 'approved')
        .eq('is_available', true)
        .order('created_at', { ascending: false })
        .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-approved-listings' }
    );

    if (error) {
      if (isSchemaPendingError(error)) {
        console.warn('Supabase schema 001_initial_schema.sql not yet applied; rendering demo listings fallback.');
        return INITIAL_APPROVED_LISTINGS;
      }
      throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
    }

    const firstBatch = Array.isArray(data) ? data : [];
    const rawRows = [...firstBatch];
    const seenIds = new Set(firstBatch.map((row) => row?.id).filter(Boolean));

    // Load remaining pages when the marketplace has more approved listings than a single batch
    if (firstBatch.length === pageSize) {
      const MAX_EXTRA_PAGES = 3; // Up to 4 total pages (2,000 approved listings)
      for (let pageIdx = 1; pageIdx <= MAX_EXTRA_PAGES; pageIdx += 1) {
        const rangeStart = pageIdx * pageSize;
        const rangeEnd = rangeStart + pageSize - 1;
        const { data: nextData, error: nextError } = await runListingSelectWithFallback(
          'card',
          (selectClause) => supabase
            .from('listings')
            .select(selectClause)
            .eq('status', 'approved')
            .eq('is_available', true)
            .order('created_at', { ascending: false })
            .range(rangeStart, rangeEnd),
          { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: `supabase:fetch-approved-listings:page-${pageIdx + 1}` }
        );
        if (nextError || !Array.isArray(nextData) || nextData.length === 0) break;
        for (const row of nextData) {
          if (row?.id && seenIds.has(row.id)) continue;
          if (row?.id) seenIds.add(row.id);
          rawRows.push(row);
        }
        if (nextData.length < pageSize) break;
      }
    }

    const mapped = prioritizeListingsWithUploadedPhotos(
      rawRows.map(mapListingRowToClient).filter(isListingVisibleOnMarketplace)
    );
    const result = rawRows.length === 0 ? INITIAL_APPROVED_LISTINGS : mapped;

    clientCache.set('approved_listings', result, APPROVED_LISTINGS_TTL_MS);
    clientCache.set('approved_listings_cached_at', fetchStartedAt, APPROVED_LISTINGS_TTL_MS);
    clientCache.set('vehicle_options', extractVehicleOptions(result), VEHICLE_OPTIONS_TTL_MS);
    clientCache.set('vehicle_options_cached_at', fetchStartedAt, VEHICLE_OPTIONS_TTL_MS);
    return result;
  });
}

export async function fetchAvailableVehicleOptions({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    if (isCacheEntryFresh('vehicle_options_cached_at')) {
      const cached = clientCache.get('vehicle_options');
      if (Array.isArray(cached) && cached.length > 0) {
        return cached;
      }
    } else {
      clientCache.remove('vehicle_options');
      clientCache.remove('vehicle_options_cached_at');
    }
  }

  return dedupeInFlight('vehicle-options', async () => {
    try {
      const listings = await fetchAllApprovedListingsCached({ forceRefresh });
      const options = extractVehicleOptions(listings);
      if (options.length > 0) {
        const now = Date.now();
        clientCache.set('vehicle_options', options, VEHICLE_OPTIONS_TTL_MS);
        clientCache.set('vehicle_options_cached_at', now, VEHICLE_OPTIONS_TTL_MS);
        return options;
      }
    } catch (listingsErr) {
      console.warn('Verified approved listings unavailable for vehicle options; falling back to RPC:', listingsErr?.message || listingsErr);
    }

    try {
      const { data, error } = await runDbOperation(
        () => supabase.rpc('get_available_vehicle_options'),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-vehicle-options' }
      );
      if (!error && Array.isArray(data) && data.length > 0) {
        const options = extractVehicleOptions(data);
        if (options.length > 0) {
          clientCache.set('vehicle_options', options, VEHICLE_OPTIONS_TTL_MS);
          return options;
        }
      }
    } catch (rpcErr) {
      console.warn('get_available_vehicle_options RPC unavailable:', rpcErr?.message || rpcErr);
    }

    clientCache.set('vehicle_options', [], VEHICLE_OPTIONS_TTL_MS);
    return [];
  });
}

export function buildPostgrestIlikeOrFilter(column, variants = []) {
  const safeCol = String(column || '').replace(/[^a-z_]/gi, '');
  if (!safeCol || !Array.isArray(variants) || variants.length === 0) return '';
  const seen = new Set();
  const clauses = [];
  for (const variant of variants) {
    const clean = String(variant ?? '')
      .replace(/[,()*"\\%]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const escaped = clean.replace(/"/g, '\\"');
    clauses.push(`${safeCol}.ilike."${escaped}"`);
  }
  return clauses.join(',');
}

export async function fetchApprovedListings(filters = {}) {
  const forceRefresh = Boolean(filters?.forceRefresh);
  const rawMake = typeof filters?.make === 'string' ? filters.make.trim() : '';
  const rawModel = typeof filters?.model === 'string' ? filters.model.trim() : '';
  const rawCategory = typeof filters?.category === 'string' ? filters.category.trim() : '';
  const rawPart = typeof filters?.part === 'string' ? filters.part.trim() : '';
  const hasMakeFilter = Boolean(rawMake) && rawMake.toLowerCase() !== 'all';
  const hasModelFilter = Boolean(rawModel) && rawModel.toLowerCase() !== 'all';
  const hasCategoryFilter = Boolean(rawCategory) && rawCategory.toLowerCase() !== 'all';
  const hasPartFilter = Boolean(rawPart) && rawPart.toLowerCase() !== 'all';
  const hasSqlFilter = hasMakeFilter || hasCategoryFilter || hasPartFilter;

  if (!forceRefresh) {
    if (isCacheEntryFresh('approved_listings_cached_at')) {
      const cached = clientCache.get('approved_listings');
      const cacheMayBeTruncated = Array.isArray(cached) && cached.length >= DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit;
      if (Array.isArray(cached) && (!hasSqlFilter || !cacheMayBeTruncated)) {
        return (await loadFilterParts())(cached, filters);
      }
    } else {
      clientCache.remove('approved_listings');
      clientCache.remove('approved_listings_cached_at');
    }
  }

  const makeVariants = hasMakeFilter ? getMakeQueryVariants(rawMake) : [];
  const makeOrClause = makeVariants.length > 1 ? buildPostgrestIlikeOrFilter('make', makeVariants) : '';
  const modelOrClause = hasModelFilter ? buildPostgrestIlikeOrFilter('model', getModelQueryVariants(rawMake, rawModel)) : '';

  if (hasSqlFilter) {
    const cacheKey = `approved-listings-sql:${rawMake.toLowerCase() || '*'}:${modelOrClause ? rawModel.toLowerCase() : '*'}:${rawCategory.toLowerCase() || '*'}:${rawPart.toLowerCase() || '*'}`;
    const narrowed = await dedupeInFlight(cacheKey, async () => {
      const buildFilteredQuery = (selectClause) => {
        let query = supabase
          .from('listings')
          .select(selectClause)
          .eq('status', 'approved')
          .eq('is_available', true);
        if (hasMakeFilter) {
          if (makeOrClause) {
            query = query.or(makeOrClause);
          } else {
            query = query.ilike('make', rawMake);
          }
          if (modelOrClause) {
            query = query.or(modelOrClause);
          }
        }
        if (hasCategoryFilter) {
          query = query.eq('category', rawCategory);
        }
        if (hasPartFilter) {
          query = query.eq('subcategory', rawPart);
        }
        return query
          .order('created_at', { ascending: false })
          .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit);
      };

      const { data, error } = await runListingSelectWithFallback(
        'card',
        (selectClause) => buildFilteredQuery(selectClause),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-filtered-approved-listings' }
      );

      if (error) {
        if (isSchemaPendingError(error)) {
          return INITIAL_APPROVED_LISTINGS;
        }
        throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
      }

      const mapped = prioritizeListingsWithUploadedPhotos(
        (data || []).map(mapListingRowToClient).filter(isListingVisibleOnMarketplace)
      );
      if (mapped.length > 0) {
        return mapped;
      }
      // If targeted query returned 0 rows, verify against demo listings only when the live catalog is empty
      const demoMatches = (await loadFilterParts())(INITIAL_APPROVED_LISTINGS, filters);
      if (demoMatches.length > 0) {
        const all = await fetchAllApprovedListingsCached({ forceRefresh });
        return all;
      }
      return [];
    });

    return (await loadFilterParts())(narrowed, filters);
  }

  const listings = await fetchAllApprovedListingsCached({ forceRefresh });
  return (await loadFilterParts())(listings, filters);
}

/**
 * Fetches only the requested listing cards (one rendered page) using the
 * slim card select: no seller phone/contact fields are transferred.
 * Input order is preserved; missing/non-visible rows are omitted.
 */
export async function fetchListingCardsByIds(ids = []) {
  const orderedIds = [...new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(isUuid))];
  if (orderedIds.length === 0) return [];
  const { data, error } = await runListingSelectWithFallback(
    'card',
    (selectClause) => supabase
      .from('listings')
      .select(selectClause)
      .in('id', orderedIds)
      .eq('status', 'approved')
      .eq('is_available', true),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-listing-cards-page' }
  );
  if (error) {
    if (isSchemaPendingError(error)) return [];
    throw mapSupabaseError(error, 'تعذر تحميل القطع المعتمدة.');
  }
  const byId = new Map((data || []).map(row => [String(row.id), mapListingRowToClient(row)]));
  return orderedIds.map(id => byId.get(id)).filter(item => item && isListingVisibleOnMarketplace(item));
}

export async function fetchListingById(id) {
  if (!id) return null;
  if (isCacheEntryFresh('approved_listings_cached_at')) {
    const cachedApproved = clientCache.get('approved_listings');
    if (Array.isArray(cachedApproved)) {
      const cachedHit = cachedApproved.find(item => item.id === id);
      if (cachedHit) return cachedHit;
    }
  }

  if (!isUuid(id)) {
    const { getDummyListingById } = await loadDummyCatalog();
    const virtualDummy = getDummyListingById(id);
    if (virtualDummy) return virtualDummy;
    const demo = INITIAL_APPROVED_LISTINGS.find(item => item.id === id);
    return demo || null;
  }

  const { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => supabase
      .from('listings')
      .select(selectClause)
      .eq('id', id)
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-listing-by-id' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل تفاصيل القطعة.');
  }
  if (data) {
    return mapListingRowToClient(data);
  }
  const demo = INITIAL_APPROVED_LISTINGS.find(item => item.id === id);
  return demo || null;
}

export async function fetchSellerListings(sellerId, isAdmin = false) {
  if (!sellerId && !isAdmin) return [];
  const buildSellerQuery = (selectClause) => {
    let query = supabase
      .from('listings')
      .select(selectClause)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxListingsQueryLimit);
    if (!isAdmin) {
      query = query.eq('seller_id', sellerId);
    }
    return query;
  };

  const { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => buildSellerQuery(selectClause),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-listings' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل مخزن القطع من Supabase.');
  }
  return (data || []).map(mapListingRowToClient);
}

export function generateProductUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function buildListingDocument(listingData, sellerId) {
  const requestedId = String(listingData?.id ?? listingData?.productId ?? '').trim();
  const explicitUuid = isUuid(requestedId) ? requestedId : null;
  const externalKey = !explicitUuid && requestedId ? requestedId.slice(0, 128) : (listingData?.externalKey || null);
  const id = explicitUuid || generateProductUuid();

  // Year guard: block years outside the model generation / future years
  // at the source. Drafts may hold AI-suggested years for seller review;
  // publishDraftListing re-validates before anything goes live.
  if (String(listingData?.status || '').toLowerCase() !== 'draft') {
    const yearCheck = assessListingYears({
      make: listingData?.make, model: listingData?.model, year: listingData?.year
    });
    if (!yearCheck.ok && yearCheck.years.length) throw new Error(yearCheck.error);
  }

  const row = mapListingClientToRow({ ...listingData, id, externalKey }, sellerId);
  assertListingPayloadSize(row);

  return { id, externalKey, row };
}

function isMissingPartConditionColumnError(error) {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204'
    || message.includes('part_type')
    || message.includes('condition_grade')
    || message.includes('manufacturer_country')
    || message.includes('position')
    || message.includes('engine_cc');
}

function stripOptionalPartConditionColumns(payload) {
  const clean = { ...payload };
  delete clean.part_type;
  delete clean.condition_grade;
  delete clean.manufacturer_country;
  delete clean.position;
  delete clean.engine_cc;
  return clean;
}

export async function createListing(listingData) {
  const rate = listingWriteActionLimiter.check('create-listing');
  if (!rate.allowed) {
    throw new Error('تم إضافة إعلانات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const seller = await ensureSellerAuth();
  const { row } = buildListingDocument(listingData, seller.uid);
  const parsedCond = parsePartCondition(listingData);
  const enrichedRow = {
    ...row,
    part_type: parsedCond.partType,
    condition_grade: parsedCond.conditionGrade,
    manufacturer_country: parsedCond.manufacturerCountry
  };

  let { data, error } = await runListingSelectWithFallback(
    'full',
    (selectClause) => supabase.from('listings').insert(enrichedRow).select(selectClause).single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-listing' }
  );
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data, error } = await runListingSelectWithFallback(
      'full',
      (selectClause) => supabase.from('listings').insert(stripOptionalPartConditionColumns(enrichedRow)).select(selectClause).single(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-listing-compat' }
    ));
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر حفظ القطعة.');
  }

  if (listingData.tradePrice !== undefined && listingData.tradePrice !== null && listingData.tradePrice !== '') {
    await setListingTradePrice(data.id, listingData.tradePrice).catch((err) => {
      console.warn('Trade price not saved:', err?.message || err);
    });
  }
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(seller.uid);
  return data.id;
}

export async function batchImportListings(listingsArray) {
  const rate = listingWriteActionLimiter.check('batch-import');
  if (!rate.allowed) {
    throw new Error('تم تنفيذ عمليات استيراد كثيرة خلال وقت قصير. يرجى الانتظار قليلاً.');
  }
  const seller = await ensureSellerAuth();
  const sellerId = seller.uid;

  const CHUNK_SIZE = 500;
  const imported = [];
  const failedRows = [];

  for (let i = 0; i < listingsArray.length; i += CHUNK_SIZE) {
    const chunk = listingsArray.slice(i, i + CHUNK_SIZE);
    const uuidRows = [];
    const externalKeyRows = [];

    for (let j = 0; j < chunk.length; j += 1) {
      try {
        const built = buildListingDocument(chunk[j], sellerId);
        if (built.externalKey) {
          // Upsert by (seller_id, external_key) so re-importing the same CSV ID updates cleanly
          const { id: _generatedId, ...rowWithoutId } = built.row;
          externalKeyRows.push({ id: built.id, item: chunk[j], row: rowWithoutId });
        } else {
          uuidRows.push({ id: built.id, item: chunk[j], row: built.row });
        }
      } catch (err) {
        failedRows.push({ item: chunk[j], error: err?.message || 'بيانات الصف غير صالحة.' });
      }
    }

    if (uuidRows.length > 0) {
      let { error } = await runDbOperation(
        () => supabase.from('listings').upsert(uuidRows.map(e => e.row), { onConflict: 'id' }),
        { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-uuid' }
      );
      if (error && isMissingPartConditionColumnError(error)) {
        ({ error } = await runDbOperation(
          () => supabase.from('listings').upsert(uuidRows.map(e => stripOptionalPartConditionColumns(e.row)), { onConflict: 'id' }),
          { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-uuid-compat' }
        ));
      }
      if (!error) {
        for (const entry of uuidRows) {
          imported.push(mapListingRowToClient(entry.row));
        }
      } else {
        const results = await Promise.all(
          uuidRows.map(async entry => {
            try {
              let { error: rowErr } = await runDbOperation(
                () => supabase.from('listings').upsert(entry.row, { onConflict: 'id' }),
                { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-uuid' }
              );
              if (rowErr && isMissingPartConditionColumnError(rowErr)) {
                ({ error: rowErr } = await runDbOperation(
                  () => supabase.from('listings').upsert(stripOptionalPartConditionColumns(entry.row), { onConflict: 'id' }),
                  { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-uuid-compat' }
                ));
              }
              return { entry, rowErr };
            } catch (rowErr) {
              return { entry, rowErr };
            }
          })
        );
        for (const { entry, rowErr } of results) {
          if (!rowErr) imported.push(mapListingRowToClient(entry.row));
          else failedRows.push({ item: entry.item, error: rowErr.message || 'تعذر حفظ الصف.' });
        }
      }
    }

    if (externalKeyRows.length > 0) {
      let { error } = await runDbOperation(
        () => supabase.from('listings').upsert(externalKeyRows.map(e => e.row), { onConflict: 'seller_id,external_key' }),
        { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-external' }
      );
      if (error && isMissingPartConditionColumnError(error)) {
        ({ error } = await runDbOperation(
          () => supabase.from('listings').upsert(externalKeyRows.map(e => stripOptionalPartConditionColumns(e.row)), { onConflict: 'seller_id,external_key' }),
          { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:batch-upsert-external-compat' }
        ));
      }
      if (!error) {
        for (const entry of externalKeyRows) {
          imported.push(mapListingRowToClient({ ...entry.row, id: entry.id }));
        }
      } else {
        const results = await Promise.all(
          externalKeyRows.map(async entry => {
            try {
              let { error: rowErr } = await runDbOperation(
                () => supabase.from('listings').upsert(entry.row, { onConflict: 'seller_id,external_key' }),
                { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-external' }
              );
              if (rowErr && isMissingPartConditionColumnError(rowErr)) {
                ({ error: rowErr } = await runDbOperation(
                  () => supabase.from('listings').upsert(stripOptionalPartConditionColumns(entry.row), { onConflict: 'seller_id,external_key' }),
                  { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:batch-row-external-compat' }
                ));
              }
              return { entry, rowErr };
            } catch (rowErr) {
              return { entry, rowErr };
            }
          })
        );
        for (const { entry, rowErr } of results) {
          if (!rowErr) imported.push(mapListingRowToClient({ ...entry.row, id: entry.id }));
          else failedRows.push({ item: entry.item, error: rowErr.message || 'تعذر حفظ الصف.' });
        }
      }
    }
  }

  // Optional trade prices from import rows (matched by external key / id).
  const tradeRows = (Array.isArray(listingsArray) ? listingsArray : [])
    .filter(item => item && item.tradePrice !== undefined && item.tradePrice !== null && item.tradePrice !== '');
  for (const item of tradeRows) {
    const match = imported.find(entry => (
      (item.externalKey && entry.externalKey === item.externalKey)
      || (item.id && entry.id === item.id)
    ));
    if (match?.id) {
      await setListingTradePrice(match.id, item.tradePrice).catch((err) => {
        console.warn('Import trade price not saved:', err?.message || err);
      });
    }
  }
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(sellerId);
  return {
    imported,
    errors: failedRows,
    successCount: imported.length,
    failedCount: failedRows.length,
    failedRows
  };
}

async function buildSafeListingUpdatePayload(updates = {}, seller = null) {
  const safeUpdates = {};

  if (updates.status !== undefined) {
    const normalizedStatus = String(updates.status).trim().toLowerCase();
    const isAdmin = await checkIsAdmin(seller);
    if (!['draft', 'pending', 'approved', 'rejected'].includes(normalizedStatus)) {
      throw new Error('حالة الإعلان غير صالحة.');
    }
    if (normalizedStatus === 'rejected' && !isAdmin) {
      const err = new Error('رفض الإعلانات متاح للمسؤول الرئيسي فقط.');
      err.code = 'auth/admin-required';
      throw err;
    }
    safeUpdates.status = normalizedStatus;
  }
  if (updates.price !== undefined) {
    const parsedPrice = parseOptionalPrice(updates.price);
    if (!parsedPrice.ok) throw new Error(parsedPrice.error);
    safeUpdates.price = parsedPrice.price;
  }
  if (updates.quantity !== undefined) safeUpdates.quantity = Math.max(0, Math.floor(Number(updates.quantity)));
  if (updates.trackInventory !== undefined) safeUpdates.track_inventory = Boolean(updates.trackInventory);
  if (updates.isAvailable !== undefined) safeUpdates.is_available = Boolean(updates.isAvailable);
  if (safeUpdates.status === 'draft') safeUpdates.is_available = false;
  if (updates.partName !== undefined) safeUpdates.part_name = String(updates.partName).trim();
  // partNumber/OEM intentionally ignored: field removed from the website.
  if (updates.category !== undefined) safeUpdates.category = String(updates.category).trim();
  if (updates.subcategory !== undefined) safeUpdates.subcategory = String(updates.subcategory).trim();
  if (updates.position !== undefined) {
    const posType = getPartPositionType(updates.subcategory || '', updates.category || '');
    safeUpdates.position = updates.position
      ? (normalizePositionValue(updates.position, posType === POSITION_TYPES.NONE ? '' : posType) || null)
      : null;
  }
  if (updates.make !== undefined || updates.model !== undefined) {
    const canonicalVehicle = resolveCanonicalVehicle(updates.make, updates.model, { inferGenerationFromYear: false });
    if (updates.make !== undefined) {
      safeUpdates.make = canonicalVehicle.makeEntry
        ? canonicalVehicle.makeSlug
        : String(updates.make || '').trim().toLowerCase();
    }
    if (updates.model !== undefined) {
      safeUpdates.model = (canonicalVehicle.modelEntry || canonicalVehicle.legacyFamily)
        ? canonicalVehicle.modelSlug
        : String(updates.model || '').trim().toLowerCase();
    }
  }
  if (updates.year !== undefined) safeUpdates.year = formatCompactYearField(updates.year, { maxLength: 40 });
  if (updates.engineCC !== undefined || updates.engine_cc !== undefined) {
    safeUpdates.engine_cc = normalizeEngineCC(updates.engineCC ?? updates.engine_cc ?? '') || null;
  }
  if (updates.warrantyDays !== undefined) {
    const normalizedDays = normalizeWarrantyDays(updates.warrantyDays, DEFAULT_WARRANTY_DAYS);
    safeUpdates.warranty_days = normalizedDays;
    safeUpdates.return_terms = formatWarrantyLabel(normalizedDays, 'ar');
  }
  if (updates.source !== undefined) safeUpdates.source = String(updates.source || '').trim().slice(0, 150);
  if (updates.fitmentEvidence !== undefined) safeUpdates.fitment_evidence = String(updates.fitmentEvidence || '').trim().slice(0, 500);
  if (updates.sellerName !== undefined) safeUpdates.seller_name = String(updates.sellerName || '').trim().slice(0, 200);
  if (updates.sellerContact !== undefined) safeUpdates.seller_contact = String(updates.sellerContact || '').trim().slice(0, 60);
  if (updates.sellerLocation !== undefined) safeUpdates.seller_location = String(updates.sellerLocation || '').trim().slice(0, 200);
  if (updates.deliveryTerms !== undefined) safeUpdates.delivery_terms = String(updates.deliveryTerms || '').trim().slice(0, 500);
  if (updates.returnTerms !== undefined) safeUpdates.return_terms = String(updates.returnTerms || '').trim().slice(0, 500);
  if (updates.photoUrls !== undefined) safeUpdates.photo_urls = Array.isArray(updates.photoUrls) ? updates.photoUrls.slice(0, 5) : [];
  if (
    updates.partType !== undefined
    || updates.conditionGrade !== undefined
    || updates.manufacturerCountry !== undefined
  ) {
    const check = validatePartCondition({
      partType: updates.partType,
      conditionGrade: updates.conditionGrade,
      manufacturerCountry: updates.manufacturerCountry,
      requireGradeForUsed: true
    });
    if (!check.ok) {
      throw new Error(check.error);
    }
    safeUpdates.condition = formatPartConditionForStorage(check);
    safeUpdates.part_type = check.partType;
    safeUpdates.condition_grade = check.conditionGrade;
    safeUpdates.manufacturer_country = check.manufacturerCountry;
  } else if (updates.condition !== undefined) {
    safeUpdates.condition = String(updates.condition || '').trim().slice(0, 200);
  }

  safeUpdates.last_verified_date = new Date().toISOString().split('T')[0];
  return safeUpdates;
}

export async function updateListing(id, updates = {}) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);

  // Full-edit rules: material edits to an approved listing re-enter
  // moderation; editing a rejected listing resubmits it. Price/quantity
  // edits stay live. The DB trigger (migration 038) enforces the same.
  let materialChanges = [];
  let resubmitted = false;
  if (!isAdmin && updates.status === undefined) {
    const { data: beforeRow } = await runDbOperation(
      () => supabase.from('listings').select('*').eq('id', id).eq('seller_id', seller.uid).maybeSingle(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:read-listing-before-edit' }
    );
    if (!beforeRow) {
      throw new Error('الإعلان مش موجود أو مش بتاعك. حدّث الصفحة وحاول تاني.');
    }
    const before = mapListingRowToClient(beforeRow);
    if (updates.make !== undefined || updates.model !== undefined || updates.year !== undefined) {
      const yearError = listingYearError({
        make: updates.make ?? before.make,
        model: updates.model ?? before.model,
        year: updates.year ?? before.year
      });
      if (yearError) throw new Error(yearError);
    }
    // Condition text is derived from structured fields; compare those.
    const resolved = resolveEditedListingStatus(before, updates);
    materialChanges = resolved.materialChanges;
    resubmitted = resolved.resubmitted;
    if (resolved.status !== before.status) {
      safeUpdates.status = resolved.status;
      if (resolved.status === 'pending' && before.status === 'approved') {
        safeUpdates.is_available = before.isAvailable !== false;
      }
    }
  }

  const executeUpdate = (payload) => runDbOperation(
    () => {
      let query = supabase.from('listings').update(payload).eq('id', id);
      if (!isAdmin) {
        query = query.eq('seller_id', seller.uid);
      }
      return query.select('id,status').maybeSingle();
    },
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-listing' }
  );

  let { data: updatedRow, error } = await executeUpdate(safeUpdates);
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data: updatedRow, error } = await executeUpdate(stripOptionalPartConditionColumns(safeUpdates)));
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث الإعلان.');
  }
  if (!updatedRow) {
    throw new Error('الإعلان مش موجود أو مش بتاعك. حدّث الصفحة وحاول تاني.');
  }

  let tradePriceResult = null;
  if (!isAdmin && updates.tradePrice !== undefined) {
    tradePriceResult = await setListingTradePrice(id, updates.tradePrice);
  }

  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return {
    id: updatedRow.id,
    status: updatedRow.status,
    materialChanges,
    resubmitted,
    sentToModeration: updatedRow.status === 'pending' && materialChanges.length > 0,
    tradePricePendingMigration: Boolean(tradePriceResult?.pendingMigration)
  };
}

// --- Bulk-photo drafts ---------------------------------------------------
// Every draft write is scoped by id + seller_id + status='draft' in one
// query, so a seller can only ever touch their own drafts (RLS enforces
// the same ownership server-side) and a published listing can never be
// silently edited/deleted through the draft path. Zero matched rows is
// an error, not a silent success.
async function runGuardedDraftUpdate(id, updates, seller) {
  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);
  const execute = (payload) => runDbOperation(
    () => supabase.from('listings').update(payload)
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('status', 'draft')
      .select('id,status')
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-draft-listing' }
  );
  let { data, error } = await execute(safeUpdates);
  if (error && isMissingPartConditionColumnError(error)) {
    ({ data, error } = await execute(stripOptionalPartConditionColumns(safeUpdates)));
  }
  if (error) throw mapSupabaseError(error, 'تعذر تحديث المسودة.');
  if (!data) throw new Error('المسودة مش موجودة أو مش بتاعتك أو اتنشرت خلاص. حدّث الصفحة وحاول تاني.');
  return data;
}

export async function updateDraftListing(id, updates = {}) {
  const seller = await ensureSellerAuth();
  const { status: _ignored, ...rest } = updates || {};
  await runGuardedDraftUpdate(id, { ...rest, status: 'draft', isAvailable: false }, seller);
  return true;
}

export async function publishDraftListing(id, draft = {}, { isVerified = false } = {}) {
  const check = validateDraftForPublish(draft);
  if (!check.ok) {
    const err = new Error(check.errors[0]);
    err.validationErrors = check.errors;
    throw err;
  }
  const seller = await ensureSellerAuth();
  const status = publishStatusForSeller(isVerified);
  const data = await runGuardedDraftUpdate(id, {
    partName: draft.partName,
    price: parseOptionalPrice(draft.price).price,
    category: draft.category,
    subcategory: draft.subcategory,
    position: draft.position || null,
    make: draft.make,
    model: draft.model,
    year: draft.year || '',
    engineCC: draft.engineCC || null,
    partType: draft.partType,
    conditionGrade: draft.conditionGrade || null,
    manufacturerCountry: draft.manufacturerCountry || '',
    // Seller publish defaults (warranty/delivery/return/track-inventory)
    // are merged in by the bulk page; only write what was supplied.
    ...(draft.warrantyDays !== undefined ? { warrantyDays: draft.warrantyDays } : {}),
    ...(draft.deliveryTerms !== undefined ? { deliveryTerms: draft.deliveryTerms } : {}),
    ...(draft.returnTerms !== undefined ? { returnTerms: draft.returnTerms } : {}),
    ...(draft.trackInventory !== undefined ? { trackInventory: Boolean(draft.trackInventory) } : {}),
    status,
    isAvailable: true
  }, seller);
  invalidateApprovedListingsCache();
  void syncSellerProfileVehiclesFromListings(seller.uid);
  // The DB trigger coerces unverified sellers to pending; report the
  // status the row actually landed in.
  return { id: data.id, status: data.status || status };
}

export async function deleteDraftListing(id) {
  const seller = await ensureSellerAuth();
  const { data, error } = await runDbOperation(
    () => supabase.from('listings').delete()
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('status', 'draft')
      .select('photo_urls'),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:delete-draft-listing' }
  );
  if (error) throw mapSupabaseError(error, 'تعذر حذف المسودة.');
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('المسودة مش موجودة أو مش بتاعتك أو اتنشرت خلاص. حدّث الصفحة وحاول تاني.');
  }
  cleanupDeletedListingPhotos(data, seller.uid);
  return true;
}

export async function addListingPhotoIfUnchanged(id, photoUrl) {
  const seller = await ensureSellerAuth();
  const { data: current, error: readError } = await runDbOperation(
    () => supabase.from('listings').select('photo_urls,updated_at').eq('id', id).eq('seller_id', seller.uid).maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:read-listing-photos' }
  );
  if (readError) throw mapSupabaseError(readError, 'تعذر تحميل صور القطعة.');
  if (!current?.updated_at) throw new Error('القطعة غير موجودة أو لم تعد متاحة.');
  const photos = getRealProductPhotos({ photoUrls: current.photo_urls });
  if (photos.length >= 5) throw new Error('الحد الأقصى 5 صور للقطعة.');
  const nextPhotoUrls = getRealProductPhotos({ photoUrls: [...photos, photoUrl] });
  if (nextPhotoUrls.length !== photos.length + 1) throw new Error('رابط الصورة غير صالح أو مكرر.');
  const { data, error } = await runDbOperation(
    () => supabase.from('listings')
      .update({ photo_urls: nextPhotoUrls })
      .eq('id', id)
      .eq('seller_id', seller.uid)
      .eq('updated_at', current.updated_at)
      .select('photo_urls,updated_at')
      .maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:add-listing-photo' }
  );
  if (error) throw mapSupabaseError(error, 'تعذر حفظ صورة القطعة.');
  if (!data) throw new Error('تغيرت صور القطعة أو لم تعد متاحة. حدّث الصفحة ثم حاول مجدداً.');
  invalidateApprovedListingsCache();
  return { photoUrls: data.photo_urls, updatedAt: data.updated_at };
}

export async function bulkUpdateListings(ids = [], updates = {}) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const uniqueIds = Array.from(new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { updatedIds: [], updatedCount: 0 };
  }

  const safeUpdates = await buildSafeListingUpdatePayload(updates, seller);
  const CHUNK_SIZE = 100;

  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { error } = await runDbOperation(
      () => {
        let query = supabase.from('listings').update(safeUpdates).in('id', chunk);
        if (!isAdmin) {
          query = query.eq('seller_id', seller.uid);
        }
        return query;
      },
      { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:bulk-update-listings' }
    );
    if (error) {
      throw mapSupabaseError(error, 'تعذر تنفيذ التحديث الجماعي على القطع المحددة.');
    }
  }

  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return { updatedIds: uniqueIds, updatedCount: uniqueIds.length };
}

export function extractListingStoragePaths(photoUrls = [], ownerUid = '') {
  if (!Array.isArray(photoUrls) || photoUrls.length === 0) return [];
  const marker = `/storage/v1/object/public/${LISTING_PHOTOS_BUCKET}/`;
  const safeUid = String(ownerUid || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const paths = [];
  for (const rawUrl of photoUrls) {
    if (typeof rawUrl !== 'string') continue;
    const idx = rawUrl.indexOf(marker);
    if (idx === -1) continue;
    const objectPath = decodeURIComponent(rawUrl.slice(idx + marker.length).split('?')[0]).replace(/^\/+/, '');
    if (!objectPath.startsWith('listings/')) continue;
    if (safeUid && !objectPath.startsWith(`listings/${safeUid}/`)) continue;
    paths.push(objectPath);
  }
  return Array.from(new Set(paths));
}

function cleanupDeletedListingPhotos(rows = [], ownerUid = '') {
  const allUrls = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Array.isArray(row?.photo_urls)) {
      allUrls.push(...row.photo_urls);
    }
  }
  const paths = extractListingStoragePaths(allUrls, ownerUid);
  if (paths.length === 0) return;
  Promise.resolve()
    .then(() => supabase.storage.from(LISTING_PHOTOS_BUCKET).remove(paths))
    .catch(err => {
      console.warn('Could not clean up listing storage objects:', err?.message || err);
    });
}

export async function deleteListing(id) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const { data: deletedRows, error } = await runDbOperation(
    () => {
      let query = supabase.from('listings').delete().eq('id', id);
      if (!isAdmin) {
        query = query.eq('seller_id', seller.uid);
      }
      return query.select('photo_urls');
    },
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:delete-listing' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر حذف الإعلان.');
  }

  cleanupDeletedListingPhotos(deletedRows, isAdmin ? '' : seller.uid);
  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return true;
}

export async function bulkDeleteListings(ids = []) {
  const seller = await ensureSellerAuth();
  const isAdmin = await checkIsAdmin(seller);
  const uniqueIds = Array.from(new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { deletedIds: [], deletedCount: 0, failedIds: [], hasOrderLinkedFailures: false };
  }

  const CHUNK_SIZE = 100;
  const deletedIds = [];
  const failedIds = [];
  const deletedPhotoRows = [];
  let hasOrderLinkedFailures = false;

  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { data: chunkDeleted, error } = await runDbOperation(
      () => {
        let query = supabase.from('listings').delete().in('id', chunk);
        if (!isAdmin) {
          query = query.eq('seller_id', seller.uid);
        }
        return query.select('photo_urls');
      },
      { timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs, label: 'supabase:bulk-delete-listings' }
    );

    if (!error) {
      deletedIds.push(...chunk);
      if (Array.isArray(chunkDeleted)) deletedPhotoRows.push(...chunkDeleted);
      continue;
    }

    // If a listing in the chunk is referenced by existing orders (FK 23503), delete the remaining items concurrently (bounded by dbConcurrencyPool)
    if (error.code === '23503') {
      hasOrderLinkedFailures = true;
      const singleResults = await Promise.all(
        chunk.map(async id => {
          try {
            const { data: singleDeleted, error: singleErr } = await runDbOperation(
              () => {
                let query = supabase.from('listings').delete().eq('id', id);
                if (!isAdmin) {
                  query = query.eq('seller_id', seller.uid);
                }
                return query.select('photo_urls');
              },
              { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:bulk-delete-single' }
            );
            return { id, singleDeleted, singleErr };
          } catch (singleErr) {
            return { id, singleDeleted: null, singleErr };
          }
        })
      );
      for (const { id, singleDeleted, singleErr } of singleResults) {
        if (!singleErr) {
          deletedIds.push(id);
          if (Array.isArray(singleDeleted)) deletedPhotoRows.push(...singleDeleted);
        } else {
          failedIds.push(id);
          if (singleErr.code === '23503') hasOrderLinkedFailures = true;
        }
      }
      continue;
    }

    throw mapSupabaseError(error, 'تعذر حذف القطع المحددة.');
  }

  cleanupDeletedListingPhotos(deletedPhotoRows, isAdmin ? '' : seller.uid);
  invalidateApprovedListingsCache();
  if (!isAdmin) {
    void syncSellerProfileVehiclesFromListings(seller.uid);
  }
  return {
    deletedIds,
    deletedCount: deletedIds.length,
    failedIds,
    hasOrderLinkedFailures
  };
}

/**
 * Best-effort dynamic sync: pulls make, model, and year from a seller's verified & active
 * listings (`status = 'approved'` and `is_available = true`) and pushes them onto
 * `seller_profiles` (`stocked_makes`, `stocked_models`, `stocked_vehicles`).
 * Gracefully degrades if optional columns are not yet present in Supabase.
 */
export async function syncSellerProfileVehiclesFromListings(sellerId) {
  const safeSellerId = String(sellerId || '').trim();
  if (!safeSellerId) return null;

  try {
    const { data: activeRows, error: fetchErr } = await runDbOperation(
      () => supabase
        .from('listings')
        .select('id, make, model, year, status, is_available, track_inventory, quantity, reserved_quantity')
        .eq('seller_id', safeSellerId)
        .eq('status', 'approved')
        .eq('is_available', true)
        .limit(500),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:sync-seller-vehicles-read' }
    );
    if (fetchErr) return null;

    const derived = deriveSellerVehiclesFromListings(activeRows || []);
    const fullPayload = {
      stocked_makes: derived.stockedMakes,
      stocked_models: derived.stockedModels,
      stocked_vehicles: derived.stockedVehicles
    };

    let { error: updateErr } = await runDbOperation(
      () => supabase
        .from('seller_profiles')
        .update(fullPayload)
        .eq('id', safeSellerId),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:sync-seller-vehicles-write' }
    );

    if (updateErr) {
      const code = String(updateErr.code || '');
      const msg = String(updateErr.message || '').toLowerCase();
      if ((code === '42703' || code === 'PGRST204') && msg.includes('stocked_vehicles')) {
        await runDbOperation(
          () => supabase
            .from('seller_profiles')
            .update({
              stocked_makes: derived.stockedMakes,
              stocked_models: derived.stockedModels
            })
            .eq('id', safeSellerId),
          { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:sync-seller-vehicles-write-compat' }
        );
      }
    }
    return derived;
  } catch (err) {
    console.warn('Dynamic seller vehicles sync skipped:', err?.message || err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Orders Queries, Realtime Subscriptions & Atomic Transitions
// ---------------------------------------------------------------------------

const ORDER_WITH_LISTING_SELECT = `
  *,
  listing:listings (
    part_name,
      part_type,
    condition,
    category,
    make,
    model,
    year,
    engine_cc,
    position,
    price,
    photo_urls,
    seller_name,
    seller_contact
  )
`;

export async function fetchSellerOrders(sellerId) {
  if (!sellerId) return [];
  const { data, error } = await runDbOperation(
    () => supabase
      .from('orders')
      .select(ORDER_WITH_LISTING_SELECT)
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxOrdersQueryLimit),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-orders' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل طلبات الشراء.');
  }
  return (data || []).map(mapOrderRowToClient);
}

export async function claimGuestOrdersForBuyer() {
  try {
    const token = await getAccessToken();
    if (!token) return { claimedCount: 0 };
    const response = await fetch(apiUrl('/api/buyer/claim-guest-orders'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      }
    });
    if (!response.ok) return { claimedCount: 0 };
    return await response.json();
  } catch {
    return { claimedCount: 0 };
  }
}

async function fetchBuyerOrders(buyerId) {
  if (!buyerId) return [];
  // Prefer the authenticated server endpoint which automatically claims any
  // prior guest orders placed with the buyer's verified mobile number.
  try {
    const token = await getAccessToken();
    if (token) {
      const response = await fetch(apiUrl('/api/buyer/orders'), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload?.orders)) {
          return payload.orders;
        }
      }
    }
  } catch {
    // Fall back to direct Supabase query below
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('orders')
      .select(ORDER_WITH_LISTING_SELECT)
      .eq('buyer_id', buyerId)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxOrdersQueryLimit),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-buyer-orders' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل طلباتك.');
  }
  return (data || []).map(mapOrderRowToClient);
}

function subscribeOrdersChannel({ role, userId, fetcher, onUpdate, onError, debounceMs = 150 }) {
  let active = true;
  let requestSeq = 0;
  let debounceTimer = null;

  const refresh = async () => {
    const seq = ++requestSeq;
    try {
      const orders = await fetcher(userId);
      if (active && seq === requestSeq) onUpdate(orders);
    } catch (err) {
      if (active && seq === requestSeq) onError?.(err);
    }
  };

  const scheduleRefresh = () => {
    if (!active) return;
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (active) refresh();
    }, debounceMs);
  };

  refresh();

  const column = role === 'seller' ? 'seller_id' : 'buyer_id';
  const channelName = `orders_${role}_${userId}_${Math.random().toString(36).slice(2, 8)}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'orders',
        filter: `${column}=eq.${userId}`
      },
      scheduleRefresh
    )
    .subscribe();

  return () => {
    active = false;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    try {
      Promise.resolve(supabase.removeChannel(channel)).catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
  };
}

export function subscribeBuyerOrders(buyerId, onUpdate, onError) {
  return subscribeOrdersChannel({
    role: 'buyer',
    userId: buyerId,
    fetcher: fetchBuyerOrders,
    onUpdate,
    onError
  });
}

export function subscribeSellerOrders(sellerId, onUpdate, onError) {
  return subscribeOrdersChannel({
    role: 'seller',
    userId: sellerId,
    fetcher: fetchSellerOrders,
    onUpdate,
    onError
  });
}

export async function createOrderRequest(listing, { buyerName, buyerContact, quantity, cartGroupId = null, governorate = '', addressNotes = '', engineCC = '' }) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || !isBuyerEmail(user.email)) {
    throw new Error('سجّل الدخول إلى حساب المشتري أولاً لإرسال طلب شراء.');
  }

  const normalizedName = String(buyerName || '').trim();
  const normalizedContact = String(buyerContact || '').trim();
  const qty = Number(quantity);

  if (!listing?.id || !isUuid(listing.id)) {
    throw new Error('لا يمكن إرسال طلب شراء لهذا الإعلان التجريبي.');
  }
  if (!listing?.sellerId || !isUuid(listing.sellerId)) {
    throw new Error('تعذر تحديد بيانات التاجر لهذا الإعلان.');
  }
  if (listing?.sellerIsVerified !== true) {
    throw new Error('لا يمكن إرسال طلب شراء لهذا التاجر قبل توثيق حسابه من الإدارة.');
  }
  if (!normalizedName || normalizedName.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا.');
  }
  if (!/^\+?[\d\s()-]{7,20}$/.test(normalizedContact)) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
    throw new Error('أدخل كمية صحيحة أكبر من صفر.');
  }

  const idempotencyKey = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const token = await getAccessToken();

  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(apiUrl('/api/orders/request'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      listingId: listing.id,
      buyerName: normalizedName,
      buyerPhone: normalizedContact,
      governorate: governorate || '',
      addressNotes: addressNotes || '',
      quantity: qty,
      ...(engineCC ? { engineCC } : {}),
      ...(cartGroupId && isUuid(cartGroupId) ? { cartGroupId } : {})
    })
  });

  const responseData = await response.json().catch(() => ({}));
  if (!response.ok || !responseData?.order) {
    throw new Error(responseData?.error || 'تعذر إرسال طلب الشراء.');
  }

  const createdOrder = responseData.order;
  createdOrder.orderNumber = getOrderNumber(createdOrder);
  return createdOrder;
}

export async function createSellerManualOrder(orderPayload = {}) {
  await ensureSellerAuth();
  const token = await getAccessToken();
  if (!token) throw new Error('سجّل الدخول بحساب التاجر أولاً لإضافة الطلب.');
  const res = await fetch(apiUrl('/api/seller/orders'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(orderPayload)
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ الطلب الجديد.');
  }
  const createdOrder = payload?.order || null;
  if (createdOrder) {
    createdOrder.orderNumber = getOrderNumber(createdOrder);
  }
  return {
    order: createdOrder,
    storedInOrdersTable: Boolean(payload?.storedInOrdersTable)
  };
}

export async function updateOrderStatus(orderId, status) {
  await ensureSellerAuth();
  const normalizedStatus = String(status || '').trim().toLowerCase();
  const { data, error } = await runDbOperation(
    () => supabase.rpc('transition_order_status', {
      p_order_id: orderId,
      p_new_status: normalizedStatus
    }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:transition-order-status' }
  );

  if (error) {
    const msg = String(error.message || '').toLowerCase();
    const mayBeFallbackOrder =
      msg.includes('not found') ||
      msg.includes('غير موجود') ||
      msg.includes('no rows') ||
      error.code === 'PGRST116';
    if (mayBeFallbackOrder) {
      const token = await getAccessToken();
      if (token) {
        const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/status`), {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ status: normalizedStatus })
        });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && payload?.order) {
          invalidateApprovedListingsCache();
          return {
            order: payload.order,
            remainingQuantity: null,
            remainingReserved: null,
            remainingAvailable: null,
            stockTracked: Boolean(payload.stockTracked)
          };
        }
        if (payload?.error) {
          throw new Error(payload.error);
        }
      }
    }
    throw mapSupabaseError(error, 'تعذر تحديث حالة الطلب.');
  }

  invalidateApprovedListingsCache();
  return {
    order: data?.order ? mapOrderRowToClient(data.order) : null,
    remainingQuantity: data?.remainingQuantity ?? null,
    remainingReserved: data?.remainingReserved ?? null,
    remainingAvailable: data?.remainingAvailable ?? null,
    stockTracked: Boolean(data?.stockTracked)
  };
}

export async function updateOrderShippingStatus(orderId, shippingStatus) {
  await ensureSellerAuth();
  const token = await getAccessToken();
  if (!token) throw new Error('سجّل الدخول أولاً لتحديث حالة الشحن.');
  const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/shipping`), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ shippingStatus: String(shippingStatus || '').trim().toLowerCase() })
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحديث حالة الشحن.');
  }
  // Server returns the already-normalized (camelCase) order payload.
  return { order: payload?.order || null };
}

// ---------------------------------------------------------------------------
// Image Compression & Stateless Cloud Storage (S3/R2 -> Cloudinary -> Supabase Storage)
// ---------------------------------------------------------------------------

// Listing photos are compressed client-side before upload (shared helper:
// max 1600px, WebP/JPEG q~0.8, target <400KB, EXIF orientation baked in,
// already-small files untouched). Compression never blocks the upload: on
// failure the original file is uploaded and server validation still applies.
// The one exception is an undecodable HEIC/HEIF original, which buyer
// browsers cannot display, so it keeps the previous Arabic error.
export async function uploadListingPhoto(file, { compressedWebp = false } = {}) {
  validateImageFile(file);
  const seller = await ensureSellerAuth();
  if (compressedWebp && (file.type !== 'image/webp' || file.size > 250 * 1024)) {
    throw new Error('صورة WebP المضغوطة يجب ألا تتجاوز 250 كيلوبايت.');
  }
  let blob = file;
  let contentType = 'image/webp';
  if (!compressedWebp) {
    const compressed = await compressImage(file);
    if (!compressed.compressed && !compressed.skipped &&
        ['image/heic', 'image/heif'].includes(String(file.type || '').toLowerCase())) {
      throw new Error('تعذر قراءة الصورة. جرّب صورة أخرى بصيغة JPG أو PNG.');
    }
    blob = compressed.blob || file;
    contentType = compressed.contentType || String(file.type || 'image/jpeg').toLowerCase();
  }

  const result = await uploadCompressedPhoto({
    blob,
    dataUrl: null,
    contentType,
    sizeBytes: blob?.size || file.size,
    getAccessToken,
    uploadToSupabaseStorage: async (uploadBlob, mime) => {
      const safeUid = String(seller.uid || 'seller').replace(/[^a-zA-Z0-9_-]/g, '');
      const objectPath = `listings/${safeUid}/${generateProductUuid()}.${imageExtensionForType(contentType)}`;
      const { error: uploadError } = await supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .upload(objectPath, uploadBlob, {
          contentType: mime || contentType,
          cacheControl: '31536000',
          upsert: false
        });
      if (uploadError) {
        throw mapSupabaseError(uploadError, 'تعذر رفع الصورة إلى Supabase Storage.');
      }
      const { data: urlData } = supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .getPublicUrl(objectPath);
      return urlData?.publicUrl || '';
    }
  });

  // Inline data-URL fallback (cloud storage unavailable): a <400KB photo
  // base64-inflates past the per-photo inline budget and would eat the whole
  // listing payload, so re-encode tighter just for this degraded path.
  if (result.storage === 'inline-fallback' && result.url.length > MAX_IMAGE_DATA_URL_LENGTH) {
    try {
      const small = await compressImage(file, { maxDimension: 960, targetBytes: 150_000 });
      const smallUrl = await blobToDataUrl(small.blob || file);
      if (smallUrl && smallUrl.length < result.url.length) return smallUrl;
    } catch {
      // Keep the original inline URL; listing validation still applies.
    }
  }
  return result.url;
}

export async function uploadSellerAvatarPhoto(file) {
  validateImageFile(file);
  const seller = await ensureSellerAuth();
  const compressed = await compressImage(file, { maxDimension: 512, targetBytes: 180_000 });
  if (!compressed.compressed && !compressed.skipped &&
      ['image/heic', 'image/heif'].includes(String(file.type || '').toLowerCase())) {
    throw new Error('تعذر قراءة الصورة. جرّب صورة أخرى بصيغة JPG أو PNG.');
  }
  const blob = compressed.blob || file;
  const contentType = compressed.contentType || String(file.type || 'image/jpeg').toLowerCase();

  const result = await uploadCompressedPhoto({
    blob,
    dataUrl: null,
    contentType,
    sizeBytes: blob?.size || file.size,
    getAccessToken,
    uploadToSupabaseStorage: async (uploadBlob, mime) => {
      const safeUid = String(seller.uid || 'seller').replace(/[^a-zA-Z0-9_-]/g, '');
      const objectPath = `listings/${safeUid}/avatar-${generateProductUuid()}.${imageExtensionForType(mime || contentType)}`;
      const { error: uploadError } = await supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .upload(objectPath, uploadBlob, {
          contentType: mime || contentType,
          cacheControl: '31536000',
          upsert: false
        });
      if (uploadError) {
        throw mapSupabaseError(uploadError, 'تعذر رفع صورة المتجر إلى Supabase Storage.');
      }
      const { data: urlData } = supabase.storage
        .from(LISTING_PHOTOS_BUCKET)
        .getPublicUrl(objectPath);
      return urlData?.publicUrl || '';
    }
  });

  if (result.storage === 'inline-fallback' && result.url.length > MAX_IMAGE_DATA_URL_LENGTH) {
    try {
      const small = await compressImage(file, { maxDimension: 320, targetBytes: 95_000 });
      const smallUrl = await blobToDataUrl(small.blob || file);
      if (smallUrl && smallUrl.length < result.url.length) return smallUrl;
    } catch {
      // Keep the fallback URL; saveSellerProfile validates its length.
    }
  }
  return result.url;
}

// ---------------------------------------------------------------------------
// Custom Spare-Part Requests
// ---------------------------------------------------------------------------

export async function submitCustomRequest(input) {
  const rate = listingWriteActionLimiter.check('custom-request');
  if (!rate.allowed) {
    throw new Error('تم إرسال طلبات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }

  const payload = buildCustomRequestPayload(input, auth.currentUser);

  // Prefer the server-side rate-limited endpoint when running with Express backend
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const accessToken = await getAccessToken();
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      const response = await fetch(apiUrl('/api/custom-requests'), {
        method: 'POST',
        headers,
        body: JSON.stringify(input || {})
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.id) {
        return {
          id: data.id,
          referenceCode: data.referenceCode || String(data.id).replace(/-/g, '').slice(0, 8).toUpperCase(),
          ...payload
        };
      }
      if (response.status === 429 || response.status === 400 || response.status === 403) {
        throw new Error(data?.error || 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
      }
      if (response.status !== 503) {
        throw new Error(data?.error || 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
      }
    } catch (apiErr) {
      // Only fall back to direct Supabase insert on static hosts or when server returns 503
      if (apiErr && apiErr.name !== 'TypeError') {
        throw apiErr;
      }
    }
  }

  const row = mapCustomRequestToRow(payload);
  // Generate UUID client-side so users who only have INSERT/RPC access don't need `.select()`.
  const requestId = generateProductUuid();
  row.id = requestId;

  const isSignedInUser = Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
  let savedId = requestId;

  if (isSignedInUser) {
    const { error } = await runDbOperation(
      () => supabase.from('custom_requests').insert(row),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-custom-request' }
    );
    if (!error) {
      return {
        id: savedId,
        referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
        ...payload
      };
    }
    // If direct insert was rejected by RLS/permissions, try the rate-limited public RPC below
    if (String(error.code || '') !== '42501') {
      throw mapSupabaseError(error, 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
    }
  }

  // Try the rate-limited SQL RPC (works for both guests and signed-in users when 008 is applied)
  const { data: rpcId, error: rpcError } = await runDbOperation(
    () => supabase.rpc('submit_public_custom_request', {
      p_car_details: payload.carDetails,
      p_part_description: payload.partDescription,
      p_whatsapp_phone: payload.whatsappPhone,
      p_vin: payload.vin || null,
      p_requester_name: payload.requesterName || null,
      p_source: payload.source || 'home_page'
    }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:rpc-submit-custom-request' }
  );

  if (!rpcError && rpcId) {
    savedId = String(rpcId);
    return {
      id: savedId,
      referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
      ...payload
    };
  }

  // Legacy fallback for pre-006 databases where direct anon INSERT is still permitted
  const { error: directErr } = await runDbOperation(
    () => supabase.from('custom_requests').insert(row),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-custom-request-legacy' }
  );
  if (directErr) {
    if (String(rpcError?.code || '') === 'P0001') {
      throw new Error('تم إرسال طلبات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
    }
    if (String(directErr.code || '') === '42501' && !isSignedInUser) {
      throw new Error('تعذر إرسال الطلب كزائر حالياً. يرجى تسجيل الدخول وإعادة المحاولة (أو تشغيل ملف الترحيل 008 في Supabase).');
    }
    throw mapSupabaseError(directErr, 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
  }

  return {
    id: savedId,
    referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
    ...payload
  };
}

export function mapCustomRequestRowToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || null,
    carDetails: row.car_details || '',
    vin: row.vin || '',
    partDescription: row.part_description || '',
    whatsappPhone: row.whatsapp_phone || '',
    requesterName: row.requester_name || '',
    status: row.status || 'pending',
    source: row.source || 'home_page',
    assignedSellerId: row.assigned_seller_id || null,
    assignedAt: row.assigned_at || null,
    assignedBy: row.assigned_by || null,
    sellerResponseStatus: row.seller_response_status || 'new',
    sellerResponseNote: row.seller_response_note || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

let assignedRequestsSchemaSupported = null;

async function getCurrentSellerAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || '';
  } catch {
    return '';
  }
}

export async function fetchSellerAssignedCustomRequests(sellerId = auth.currentUser?.uid) {
  if (!sellerId || !isUuid(sellerId)) return [];
  if (assignedRequestsSchemaSupported === false) return [];

  // Prefer the authenticated server endpoint when querying the signed-in seller's own requests
  // so assigned requests load reliably even if client-side RLS policies or buyer/seller profile overlap interfere.
  if (typeof fetch === 'function' && auth.currentUser?.uid && sellerId === auth.currentUser.uid) {
    const accessToken = await getCurrentSellerAccessToken();
    if (accessToken) {
      try {
        const res = await fetchWithTimeout('/api/seller/custom-requests', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json'
          },
          timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
        });
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (payload?.schemaPending) {
            assignedRequestsSchemaSupported = false;
            return [];
          }
          assignedRequestsSchemaSupported = true;
          const rows = Array.isArray(payload?.requests) ? payload.requests : [];
          return rows.map(mapCustomRequestRowToClient);
        }
        // Only fall through to direct PostgREST when server admin client is unconfigured (503) or route absent (404)
        if (res.status !== 503 && res.status !== 404) {
          const errPayload = await res.json().catch(() => ({}));
          if (res.status === 401 || res.status === 403) {
            // Fall through once in case direct RLS allows it
          } else {
            throw new Error(errPayload?.error || 'تعذر تحميل الطلبات الخاصة المحولة لك.');
          }
        }
      } catch (apiErr) {
        if (apiErr?.code !== 'network/timeout') {
          // Fall through to direct PostgREST query
        }
      }
    }
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('custom_requests')
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, seller_response_status, seller_response_note, created_at, updated_at')
      .eq('assigned_seller_id', sellerId)
      .order('assigned_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-assigned-requests' }
  );

  if (error) {
    if (isMissingVerifiedColumnError(error) || isSchemaPendingError(error)) {
      assignedRequestsSchemaSupported = false;
      return [];
    }
    throw mapSupabaseError(error, 'تعذر تحميل الطلبات الخاصة المحولة لك.');
  }

  assignedRequestsSchemaSupported = true;
  return (Array.isArray(data) ? data : []).map(mapCustomRequestRowToClient);
}

export function subscribeSellerAssignedCustomRequests(sellerId, onUpdate, onError) {
  if (!sellerId || !isUuid(sellerId)) {
    onUpdate?.([]);
    return () => {};
  }

  let isActive = true;
  let channel = null;
  let pollTimer = null;

  const load = async () => {
    try {
      const items = await fetchSellerAssignedCustomRequests(sellerId);
      if (isActive) onUpdate?.(items);
      return assignedRequestsSchemaSupported === true;
    } catch (err) {
      if (isActive) onError?.(err);
      return false;
    }
  };

  load().then((supported) => {
    if (!isActive || !supported) return;
    try {
      channel = supabase
        .channel(`seller-custom-requests-${sellerId}-${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'custom_requests',
            filter: `assigned_seller_id=eq.${sellerId}`
          },
          () => {
            load();
          }
        )
        .subscribe();
    } catch (subErr) {
      console.warn('Realtime subscription for seller custom requests unavailable:', subErr?.message || subErr);
    }
    if (typeof setInterval === 'function') {
      pollTimer = setInterval(() => {
        if (isActive && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
          load();
        }
      }, 30000);
    }
  });

  return () => {
    isActive = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  };
}

const VALID_SELLER_REQUEST_RESPONSE_STATUSES = new Set([
  'new',
  'reviewing',
  'available',
  'unavailable',
  'fulfilled'
]);

export async function updateSellerCustomRequestResponse(requestId, { responseStatus, responseNote } = {}) {
  const user = auth.currentUser;
  if (!isAuthenticatedSellerUser(user)) {
    throw new Error('سجّل الدخول إلى حساب التاجر للرد على الطلبات الخاصة.');
  }
  if (!requestId || !isUuid(requestId)) {
    throw new Error('معرّف الطلب الخاص غير صالح.');
  }
  const normalizedStatus = String(responseStatus || '').trim().toLowerCase();
  if (!VALID_SELLER_REQUEST_RESPONSE_STATUSES.has(normalizedStatus)) {
    throw new Error('حالة الرد غير صالحة.');
  }
  const normalizedNote = responseNote !== undefined
    ? String(responseNote || '').trim().slice(0, 500)
    : undefined;

  if (typeof fetch === 'function') {
    const accessToken = await getCurrentSellerAccessToken();
    if (accessToken) {
      try {
        const res = await fetchWithTimeout(`/api/seller/custom-requests/${encodeURIComponent(requestId)}/respond`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            responseStatus: normalizedStatus,
            ...(normalizedNote !== undefined ? { responseNote: normalizedNote } : {})
          }),
          timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
        });
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (payload?.request) return mapCustomRequestRowToClient(payload.request);
        } else if (res.status !== 503 && res.status !== 404) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload?.error || 'تعذر تحديث ردك على الطلب الخاص.');
        }
      } catch (apiErr) {
        if (apiErr instanceof Error && apiErr.message && apiErr.message !== 'Failed to fetch') {
          throw apiErr;
        }
      }
    }
  }

  const patch = {
    seller_response_status: normalizedStatus
  };
  if (normalizedNote !== undefined) {
    patch.seller_response_note = normalizedNote || null;
  }
  if (normalizedStatus === 'available') {
    patch.status = 'contacted';
  } else if (normalizedStatus === 'fulfilled') {
    patch.status = 'fulfilled';
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('custom_requests')
      .update(patch)
      .eq('id', requestId)
      .eq('assigned_seller_id', user.uid)
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, seller_response_status, seller_response_note, created_at, updated_at')
      .single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-seller-assigned-request' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث ردك على الطلب الخاص.');
  }

  return mapCustomRequestRowToClient(data);
}

// ---------------------------------------------------------------------------
// Public Platform Settings (Announcement Banner, Trending Chips, Maintenance)
// ---------------------------------------------------------------------------

export const DEFAULT_PLATFORM_SETTINGS = Object.freeze({
  id: 1,
  bannerEnabled: false,
  bannerTextAr: '',
  bannerTextEn: '',
  autoApproveListings: false,
  maintenanceMode: false,
  showTrendingChips: false,
  trendingChips: [
    'اسكترا كورولا 2015',
    'كباس تكييف كيا سيراتو',
    'فتيس نيسان صني سوبر صالون',
    'مساعدين هيونداي MD'
  ],
  updatedAt: null
});

export function mapPlatformSettingsRowToClient(row) {
  if (!row || typeof row !== 'object') {
    return { ...DEFAULT_PLATFORM_SETTINGS, trendingChips: [...DEFAULT_PLATFORM_SETTINGS.trendingChips] };
  }
  const rawChips = Array.isArray(row.trending_chips)
    ? row.trending_chips
    : Array.isArray(row.trendingChips)
      ? row.trendingChips
      : DEFAULT_PLATFORM_SETTINGS.trendingChips;
  const trendingChips = rawChips
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  return {
    id: Number(row.id || 1),
    bannerEnabled: Boolean(row.banner_enabled ?? row.bannerEnabled),
    bannerTextAr: String(row.banner_text_ar ?? row.bannerTextAr ?? '').trim(),
    bannerTextEn: String(row.banner_text_en ?? row.bannerTextEn ?? '').trim(),
    autoApproveListings: Boolean(row.auto_approve_listings ?? row.autoApproveListings),
    maintenanceMode: Boolean(row.maintenance_mode ?? row.maintenanceMode),
    showTrendingChips: Boolean(row.show_trending_chips ?? row.showTrendingChips ?? false),
    trendingChips,
    updatedAt: row.updated_at || row.updatedAt || null
  };
}

const PLATFORM_SETTINGS_TTL_MS = 60 * 1000;

export async function fetchPlatformSettings({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = clientCache.get('platform_settings');
    if (cached) return cached;
  }

  return dedupeInFlight('platform_settings', async () => {
    try {
      if (typeof fetch === 'function' && typeof window !== 'undefined') {
        try {
          const res = await fetchWithTimeout('/api/platform-settings', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
          });
          if (res.ok) {
            const payload = await res.json();
            if (payload && payload.settings) {
              const mapped = mapPlatformSettingsRowToClient(payload.settings);
              clientCache.set('platform_settings', mapped, PLATFORM_SETTINGS_TTL_MS);
              return mapped;
            }
          }
        } catch {
          // Fall back to direct Supabase read
        }
      }

      const { data, error } = await runDbOperation(
        () => supabase.from('platform_settings').select('*').eq('id', 1).maybeSingle(),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:platform-settings' }
      );
      if (error || !data) {
        return mapPlatformSettingsRowToClient(null);
      }
      const mapped = mapPlatformSettingsRowToClient(data);
      clientCache.set('platform_settings', mapped, PLATFORM_SETTINGS_TTL_MS);
      return mapped;
    } catch {
      return mapPlatformSettingsRowToClient(null);
    }
  });
}

// ---------------------------------------------------------------------------
// Rating Score & Review Moderation Client API
// ---------------------------------------------------------------------------

export async function submitSellerRating({ orderId, rating, reviewText = '' } = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب المشتري أولاً.');
  }
  const res = await fetchWithTimeout('/api/ratings/seller', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      orderId: String(orderId || '').trim(),
      rating: Number(rating),
      reviewText: String(reviewText ?? '').trim()
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ تقييم التاجر.');
  }
  return payload;
}

export async function submitBuyerRating({ orderId, rating } = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً.');
  }
  const res = await fetchWithTimeout('/api/ratings/buyer', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      orderId: String(orderId || '').trim(),
      rating: Number(rating)
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ تقييم المشتري.');
  }
  return payload;
}

export async function fetchMyOrderRatings() {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    return {
      sellerRatingsByOrderId: {},
      buyerRatingsByOrderId: {},
      mySellerRatingSummary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      myBuyerRatingSummary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      buyerSummariesById: {}
    };
  }
  const res = await fetchWithTimeout('/api/ratings/my-orders', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    },
    timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحميل التقييمات.');
  }
  return {
    sellerRatingsByOrderId: payload?.sellerRatingsByOrderId || {},
    buyerRatingsByOrderId: payload?.buyerRatingsByOrderId || {},
    mySellerRatingSummary: payload?.mySellerRatingSummary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    myBuyerRatingSummary: payload?.myBuyerRatingSummary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    buyerSummariesById: payload?.buyerSummariesById || {}
  };
}

export async function fetchSellerPublicReviews(sellerId) {
  const empty = {
    sellerId: String(sellerId || ''),
    summary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    reviews: [],
    photoResponseMinutes: null
  };
  if (!sellerId || !isUuid(sellerId)) return empty;
  try {
    const res = await fetchWithTimeout(`/api/sellers/${encodeURIComponent(sellerId)}/reviews`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
    });
    if (!res.ok) return empty;
    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== 'object') return empty;
    return {
      sellerId: String(payload.sellerId || sellerId),
      summary: payload.summary || empty.summary,
      reviews: Array.isArray(payload.reviews) ? payload.reviews : [],
      photoResponseMinutes: payload.photoResponseMinutes ?? null
    };
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------------------
// Public Seller Directory & Seller Profile Client API
// ---------------------------------------------------------------------------

export async function fetchPublicSellers() {
  const res = await fetchWithTimeout('/api/sellers', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحميل قائمة التجار حالياً.');
  }
  return {
    sellers: Array.isArray(payload?.sellers) ? payload.sellers : [],
    total: Number(payload?.total) || (Array.isArray(payload?.sellers) ? payload.sellers.length : 0)
  };
}

export async function fetchPublicSellerProfile(sellerId) {
  const cleanId = String(sellerId || '').trim();
  if (!cleanId || !isUuid(cleanId)) {
    const err = new Error('معرّف التاجر غير صالح.');
    err.status = 400;
    throw err;
  }
  const res = await fetchWithTimeout(`/api/sellers/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error || 'تعذر تحميل ملف التاجر.');
    err.status = res.status;
    throw err;
  }
  return {
    seller: payload?.seller || null,
    ratingSummary: payload?.ratingSummary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    reviews: Array.isArray(payload?.reviews) ? payload.reviews : [],
    listings: Array.isArray(payload?.listings) ? payload.listings : []
  };
}

// ---------------------------------------------------------------------------
// Seller Warranty / Part Insurance Settings Client API
// ---------------------------------------------------------------------------

export async function fetchSellerWarrantySettings() {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    return normalizeSellerWarrantyPolicy({});
  }
  const res = await fetchWithTimeout('/api/seller/warranty-settings', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    },
    timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحميل إعدادات الضمان.');
  }
  return normalizeSellerWarrantyPolicy(payload);
}

export async function saveSellerWarrantySettings({ defaultWarrantyDays, categoryWarrantyDays = {} } = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً.');
  }
  const res = await fetchWithTimeout('/api/seller/warranty-settings', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      defaultWarrantyDays: Number(defaultWarrantyDays),
      categoryWarrantyDays: (categoryWarrantyDays && typeof categoryWarrantyDays === 'object') ? categoryWarrantyDays : {}
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ إعدادات الضمان.');
  }
  return normalizeSellerWarrantyPolicy(payload);
}

export async function applySellerWarrantySettings({
  scope,
  category = '',
  days,
  useCategoryOverrides = false,
  categoryWarrantyDays = {}
} = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً.');
  }
  const res = await fetchWithTimeout('/api/seller/warranty-settings/apply', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      scope: String(scope || '').trim(),
      category: String(category || '').trim(),
      days: Number(days),
      useCategoryOverrides: Boolean(useCategoryOverrides),
      categoryWarrantyDays: (categoryWarrantyDays && typeof categoryWarrantyDays === 'object') ? categoryWarrantyDays : {}
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbBatchWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تطبيق مدة الضمان على المنتجات الحالية.');
  }
  invalidateApprovedListingsCache();
  return {
    scope: payload?.scope || scope,
    category: payload?.category || null,
    warrantyDays: Number(payload?.warrantyDays) || Number(days),
    updatedCount: Number(payload?.updatedCount) || 0
  };
}


// ---------------------------------------------------------------------------
// Seller ops + workshop/trader (migration 038)
// Every function degrades gracefully before migration 038 is applied:
// reads return empty, writes report pendingMigration instead of throwing
// away the user's local cart/favourites.
// ---------------------------------------------------------------------------

export function isMissingWorkshopColumnError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (code === '42703' || code === 'PGRST204') && (
    msg.includes('account_type') || msg.includes('low_stock_threshold')
    || msg.includes('price_type') || msg.includes('cart_group_id')
  );
}

export function isMissingWorkshopTableError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01'
    || msg.includes('listing_trade_prices') || msg.includes('listing_views')
    || msg.includes('favourite_sellers') || msg.includes('cart_items');
}

export async function saveLowStockThreshold(threshold) {
  const seller = await ensureSellerAuth();
  const value = normalizeLowStockThreshold(threshold);
  const { error } = await runDbOperation(
    () => supabase.from('seller_profiles')
      .update({ low_stock_threshold: value })
      .eq('id', seller.uid),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-low-stock-threshold' }
  );
  if (error) {
    if (isMissingWorkshopColumnError(error)) return { threshold: value, pendingMigration: true };
    throw mapSupabaseError(error, 'تعذر حفظ حد تنبيه نقص المخزون.');
  }
  return { threshold: value, pendingMigration: false };
}

function getOrCreateViewerKey() {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    let key = storage?.getItem(VIEWER_SESSION_STORAGE_KEY) || '';
    if (!key || key.length < 8) {
      key = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID()
        : `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      storage?.setItem(VIEWER_SESSION_STORAGE_KEY, key);
    }
    return key;
  } catch {
    return `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** Record one detail-page view; DB unique key dedupes per viewer/day. */
export async function recordListingView(listing) {
  const listingId = String(listing?.id || '').trim();
  const sellerId = String(listing?.sellerId || listing?.seller_id || '').trim();
  if (!isUuid(listingId) || !isUuid(sellerId)) return { recorded: false };
  if (auth.currentUser?.uid && String(auth.currentUser.uid) === sellerId) {
    return { recorded: false, ownListing: true };
  }
  const { error } = await runDbOperation(
    () => supabase.from('listing_views').insert({
      listing_id: listingId,
      seller_id: sellerId,
      viewer_key: getOrCreateViewerKey(),
      view_date: new Date().toISOString().slice(0, 10)
    }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:record-listing-view' }
  );
  // Duplicate (same viewer/day) and pre-migration are both fine.
  if (error && error.code !== '23505' && !isMissingWorkshopTableError(error)) {
    console.warn('Listing view not recorded:', error.message || error);
    return { recorded: false };
  }
  return { recorded: !error, deduped: error?.code === '23505' };
}

export async function fetchSellerListingViews(sellerId = auth.currentUser?.uid, { days = 90 } = {}) {
  if (!sellerId) return summarizeListingViews([]);
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - Math.max(1, days));
  const { data, error } = await runDbOperation(
    () => supabase.from('listing_views')
      .select('listing_id, view_date')
      .eq('seller_id', sellerId)
      .gte('view_date', since.toISOString().slice(0, 10))
      .limit(20000),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-listing-views' }
  );
  if (error) {
    if (isMissingWorkshopTableError(error)) return { ...summarizeListingViews([]), pendingMigration: true };
    throw mapSupabaseError(error, 'تعذر تحميل مشاهدات الإعلانات.');
  }
  return summarizeListingViews(data || []);
}

/** Trade prices are RLS-gated: retail/anon callers simply get {}. */
export async function fetchTradePrices(listingIds = []) {
  const ids = [...new Set((Array.isArray(listingIds) ? listingIds : []).map(id => String(id || '').trim()).filter(isUuid))];
  if (ids.length === 0 || !auth.currentUser) return {};
  const { data, error } = await runDbOperation(
    () => supabase.from('listing_trade_prices')
      .select('listing_id, trade_price')
      .in('listing_id', ids),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-trade-prices' }
  );
  if (error) {
    if (isMissingWorkshopTableError(error)) return {};
    console.warn('Trade prices unavailable:', error.message || error);
    return {};
  }
  const map = {};
  for (const row of data || []) {
    const price = Number(row.trade_price);
    if (row.listing_id && Number.isFinite(price) && price > 0) map[row.listing_id] = price;
  }
  return map;
}

export async function attachTradePrices(listings = []) {
  const list = Array.isArray(listings) ? listings : [];
  const prices = await fetchTradePrices(list.map(item => item?.id));
  if (Object.keys(prices).length === 0) return list;
  return list.map(item => (prices[item.id] ? { ...item, tradePrice: prices[item.id] } : item));
}

export async function setListingTradePrice(listingId, tradePrice) {
  const seller = await ensureSellerAuth();
  if (!isUuid(String(listingId || ''))) throw new Error('معرّف القطعة غير صالح.');
  const parsed = parseOptionalPrice(tradePrice);
  if (!parsed.ok) throw new Error(parsed.error || 'سعر الجملة غير صالح.');
  if (parsed.price === null) {
    const { error } = await runDbOperation(
      () => supabase.from('listing_trade_prices').delete()
        .eq('listing_id', listingId).eq('seller_id', seller.uid),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:clear-trade-price' }
    );
    if (error && !isMissingWorkshopTableError(error)) {
      throw mapSupabaseError(error, 'تعذر حذف سعر الجملة.');
    }
    return { tradePrice: null, pendingMigration: Boolean(error) };
  }
  const { error } = await runDbOperation(
    () => supabase.from('listing_trade_prices').upsert(
      { listing_id: listingId, seller_id: seller.uid, trade_price: parsed.price, updated_at: new Date().toISOString() },
      { onConflict: 'listing_id' }
    ),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:set-trade-price' }
  );
  if (error) {
    if (isMissingWorkshopTableError(error)) return { tradePrice: parsed.price, pendingMigration: true };
    throw mapSupabaseError(error, 'تعذر حفظ سعر الجملة.');
  }
  return { tradePrice: parsed.price, pendingMigration: false };
}

export async function fetchFavouriteSellers() {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return [];
  const { data, error } = await runDbOperation(
    () => supabase.from('favourite_sellers')
      .select('seller_id, created_at')
      .eq('buyer_id', user.uid)
      .order('created_at', { ascending: false }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-favourite-sellers' }
  );
  if (error) {
    if (isMissingWorkshopTableError(error)) return [];
    throw mapSupabaseError(error, 'تعذر تحميل التجار المفضلين.');
  }
  return (data || []).map(row => normalizeFavouriteSeller(row)).filter(Boolean);
}

export async function setFavouriteSeller(seller, favourite) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) throw new Error('سجّل الدخول أولاً لحفظ التجار المفضلين.');
  const sellerId = String(seller?.sellerId || seller?.id || seller || '').trim();
  if (!isUuid(sellerId)) throw new Error('معرّف التاجر غير صالح.');
  if (String(user.uid) === sellerId) throw new Error('مش هينفع تضيف نفسك للتجار المفضلين.');
  const query = favourite
    ? supabase.from('favourite_sellers').upsert(
      { buyer_id: user.uid, seller_id: sellerId },
      { onConflict: 'buyer_id,seller_id' }
    )
    : supabase.from('favourite_sellers').delete()
      .eq('buyer_id', user.uid).eq('seller_id', sellerId);
  const { error } = await runDbOperation(
    () => query,
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:set-favourite-seller' }
  );
  if (error) {
    if (isMissingWorkshopTableError(error)) return { favourite: Boolean(favourite), pendingMigration: true };
    throw mapSupabaseError(error, 'تعذر تحديث التجار المفضلين.');
  }
  return { favourite: Boolean(favourite), pendingMigration: false };
}

function isMissingCartEngineColumnError(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (code === '42703' || code === 'PGRST204') && msg.includes('engine_cc');
}

export async function fetchCartItems() {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return [];
  const fetchRows = (columns) => runDbOperation(
    () => supabase.from('cart_items')
      .select(columns)
      .eq('buyer_id', user.uid)
      .order('created_at', { ascending: true }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-cart-items' }
  );
  let { data, error } = await fetchRows('listing_id, quantity, price_snapshot, price_type, engine_cc, created_at');
  if (error && isMissingCartEngineColumnError(error)) {
    // Migration 039 pending: cart still works, engine choice stays local.
    ({ data, error } = await fetchRows('listing_id, quantity, price_snapshot, price_type, created_at'));
  }
  if (error) {
    if (isMissingWorkshopTableError(error)) return [];
    throw mapSupabaseError(error, 'تعذر تحميل سلة المشتريات.');
  }
  return (data || []).map(row => normalizeCartItem({
    listingId: row.listing_id,
    quantity: row.quantity,
    priceSnapshot: row.price_snapshot,
    priceType: row.price_type,
    engineCC: row.engine_cc || '',
    addedAt: row.created_at
  })).filter(Boolean);
}

/** Replace the account cart with the local one (login sync / checkout). */
export async function syncCartItems(items = []) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return { synced: false, pendingMigration: false };
  const normalized = (Array.isArray(items) ? items : [])
    .map(normalizeCartItem).filter(item => item && isUuid(item.listingId));
  const { error: deleteError } = await runDbOperation(
    () => supabase.from('cart_items').delete().eq('buyer_id', user.uid),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:clear-cart-items' }
  );
  if (deleteError) {
    if (isMissingWorkshopTableError(deleteError)) return { synced: false, pendingMigration: true };
    throw mapSupabaseError(deleteError, 'تعذر مزامنة سلة المشتريات.');
  }
  if (normalized.length === 0) return { synced: true, pendingMigration: false };
  const insertRows = (withEngine) => runDbOperation(
    () => supabase.from('cart_items').insert(normalized.map(item => ({
      buyer_id: user.uid,
      listing_id: item.listingId,
      quantity: item.quantity,
      price_snapshot: item.priceSnapshot,
      price_type: item.priceType,
      ...(withEngine ? { engine_cc: item.engineCC || null } : {})
    }))),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:sync-cart-items' }
  );
  let { error } = await insertRows(true);
  if (error && isMissingCartEngineColumnError(error)) {
    ({ error } = await insertRows(false));
  }
  if (error) {
    if (isMissingWorkshopTableError(error)) return { synced: false, pendingMigration: true };
    throw mapSupabaseError(error, 'تعذر مزامنة سلة المشتريات.');
  }
  return { synced: true, pendingMigration: false };
}
