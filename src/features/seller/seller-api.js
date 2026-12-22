// Seller domain API extracted from supabase-client.js (Phase 5A).
// Public symbols are re-exported by the supabase-client.js barrel.
import { sanitizeImageUrl } from '../../shared/lib/html-utils.js';
import { MAX_IMAGE_DATA_URL_LENGTH, validateImageFile } from '../../shared/lib/limits-and-guards.js';
import { uploadCompressedPhoto } from '../../shared/lib/media-storage.js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../shared/lib/network-guards.js';
import { parseOptionalPrice } from '../listings/optional-price.js';
import { normalizeSellerWarrantyPolicy } from '../listings/warranty-policy.js';
import { deriveSellerVehiclesFromListings, normalizeSellerStockedVehicles } from './seller-specialties.js';
import { VIEWER_SESSION_STORAGE_KEY, normalizeCartItem, normalizeFavouriteSeller, normalizeLowStockThreshold, summarizeListingViews } from './workshop-trade.js';
import { blobToDataUrl, compressImage, imageExtensionForType } from '../../shared/lib/image-compress.js';
import { LISTING_PHOTOS_BUCKET, auth, ensureSellerAuth, getAccessToken, getCurrentSellerAccessToken, isAuthenticatedSellerUser, isUuid, mapSupabaseError, runDbOperation, supabase } from '../auth/auth-api.js';
import { generateProductUuid, invalidateApprovedListingsCache, isMissingVerifiedColumnError } from '../listings/listings-api.js';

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
