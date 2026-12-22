import express from 'express';
import {
  LEGACY_CATEGORY_TO_CANONICAL,
  PRODUCT_CATEGORIES
} from '../../../shared/lib/product-categories.js';
import {
  formatWarrantyLabel,
  normalizeCategoryWarrantyMap,
  normalizeSellerWarrantyPolicy,
  resolveSellerWarrantyDaysForCategory,
  validateWarrantyDays
} from '../../listings/warranty-policy.js';
import {
  buildSellerGeocodeQueries,
  GMP_ATTRIBUTION_ID,
  GMP_GEOCODE_CACHE_MAX_ENTRIES,
  GMP_GEOCODE_CACHE_TTL_MS,
  parseGoogleGeocodeResponse
} from '../seller-location-map.js';
import { filterPublicSellerReviews } from '../../orders/ratings.js';
import {
  computeMonthlySellerRoi,
  normalizeShippingStatus
} from '../../orders/order-leads-shipping.js';
import { summarizeListingViews } from '../workshop-trade.js';

const CANONICAL_PRODUCT_CATEGORIES = Object.keys(PRODUCT_CATEGORIES);
const ALLOWED_WARRANTY_CATEGORIES = [...new Set([...CANONICAL_PRODUCT_CATEGORIES, ...Object.keys(LEGACY_CATEGORY_TO_CANONICAL)])];
const SELLER_WARRANTY_FALLBACK_TARGET = 'seller_warranty_settings';

function isMissingWarrantyColumnsError(error) {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204'
    || message.includes('default_warranty_days')
    || message.includes('category_warranty_days');
}

export function createSellerWarrantyRouter({
  logger,
  asyncHandler,
  authenticateSellerApiRequest,
  writeAdminAuditLog
}) {
  const router = express.Router();

  async function loadSellerWarrantyPolicy(adminClient, sellerId) {
    try {
      const { data, error } = await adminClient
        .from('seller_profiles')
        .select('default_warranty_days, category_warranty_days')
        .eq('id', sellerId)
        .maybeSingle();

      if (!error && data) {
        return normalizeSellerWarrantyPolicy(data, ALLOWED_WARRANTY_CATEGORIES);
      }
      if (error && !isMissingWarrantyColumnsError(error)) {
        return normalizeSellerWarrantyPolicy({}, ALLOWED_WARRANTY_CATEGORIES);
      }
    } catch {
      // Fall through to durable audit-log fallback if schema migration 013 is not applied yet
    }

    try {
      const { data: logs, error: logErr } = await adminClient
        .from('admin_audit_logs')
        .select('details, created_at')
        .eq('target_type', SELLER_WARRANTY_FALLBACK_TARGET)
        .eq('target_id', sellerId)
        .eq('action', 'seller.warranty_settings.update')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!logErr && Array.isArray(logs) && logs.length > 0 && logs[0]?.details) {
        return normalizeSellerWarrantyPolicy(logs[0].details, ALLOWED_WARRANTY_CATEGORIES);
      }
    } catch {
      // Ignore fallback read failure and return defaults
    }

    return normalizeSellerWarrantyPolicy({}, ALLOWED_WARRANTY_CATEGORIES);
  }

  async function saveSellerWarrantyPolicyRecord(adminClient, claims, policy) {
    const cleanPolicy = normalizeSellerWarrantyPolicy(policy, ALLOWED_WARRANTY_CATEGORIES);
    let savedToProfile = false;
    try {
      const { error } = await adminClient
        .from('seller_profiles')
        .update({
          default_warranty_days: cleanPolicy.defaultWarrantyDays,
          category_warranty_days: cleanPolicy.categoryWarrantyDays,
          updated_at: new Date().toISOString()
        })
        .eq('id', claims.uid);

      if (!error) {
        savedToProfile = true;
      } else if (!isMissingWarrantyColumnsError(error)) {
        throw error;
      }
    } catch (err) {
      if (!isMissingWarrantyColumnsError(err)) {
        throw err;
      }
    }

    if (!savedToProfile) {
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: claims.uid,
          adminEmail: String(claims.email || ''),
          action: 'seller.warranty_settings.update',
          targetType: SELLER_WARRANTY_FALLBACK_TARGET,
          targetId: claims.uid,
          details: cleanPolicy
        },
        { logger }
      );
    }

    return cleanPolicy;
  }

  // GET /api/seller/warranty-settings — authenticated seller: load own warranty policy
  router.get('/api/seller/warranty-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const policy = await loadSellerWarrantyPolicy(ctx.adminClient, ctx.claims.uid);
    if (req.timedOut || res.headersSent) return;
    res.status(200).json(policy);
  }));

  // PUT /api/seller/warranty-settings — authenticated seller: save default + per-category warranty days
  router.put('/api/seller/warranty-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const defaultCheck = validateWarrantyDays(body.defaultWarrantyDays);
    if (!defaultCheck.ok) {
      res.status(400).json({ error: defaultCheck.error });
      return;
    }

    const rawCatMap = body.categoryWarrantyDays;
    if (rawCatMap !== undefined && (typeof rawCatMap !== 'object' || rawCatMap === null || Array.isArray(rawCatMap))) {
      res.status(400).json({ error: 'تنسيق إعدادات الضمان حسب التصنيف غير صالح.' });
      return;
    }

    const categoryWarrantyDays = {};
    if (rawCatMap && typeof rawCatMap === 'object') {
      const allowedSet = new Set(ALLOWED_WARRANTY_CATEGORIES);
      for (const [rawCat, rawDays] of Object.entries(rawCatMap)) {
        const cat = String(rawCat || '').trim();
        if (!cat || !allowedSet.has(cat)) {
          res.status(400).json({ error: `التصنيف "${cat}" غير معروف.` });
          return;
        }
        const check = validateWarrantyDays(rawDays);
        if (!check.ok) {
          res.status(400).json({ error: `${cat}: ${check.error}` });
          return;
        }
        categoryWarrantyDays[cat] = check.days;
      }
    }

    const saved = await saveSellerWarrantyPolicyRecord(ctx.adminClient, ctx.claims, {
      defaultWarrantyDays: defaultCheck.days,
      categoryWarrantyDays
    });
    if (req.timedOut || res.headersSent) return;
    res.status(200).json(saved);
  }));

  // POST /api/seller/warranty-settings/apply — authenticated seller: bulk-apply warranty days to existing listings
  router.post('/api/seller/warranty-settings/apply', asyncHandler(async (req, res) => {
    const ctx = await authenticateSellerApiRequest(req, res);
    if (!ctx) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const scope = String(body.scope || '').trim().toLowerCase();
    if (scope !== 'all' && scope !== 'category') {
      res.status(400).json({ error: 'يرجى تحديد نطاق التطبيق ("all" أو "category").' });
      return;
    }

    const daysCheck = validateWarrantyDays(body.days);
    if (!daysCheck.ok) {
      res.status(400).json({ error: daysCheck.error });
      return;
    }

    const nowIso = new Date().toISOString();

    if (scope === 'category') {
      const category = String(body.category || '').trim();
      if (!category || !ALLOWED_WARRANTY_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'يرجى اختيار تصنيف منتجات صحيح.' });
        return;
      }

      const { data: updatedRows, error } = await ctx.adminClient
        .from('listings')
        .update({
          warranty_days: daysCheck.days,
          return_terms: formatWarrantyLabel(daysCheck.days, 'ar'),
          updated_at: nowIso
        })
        .eq('seller_id', ctx.claims.uid)
        .eq('category', category)
        .select('id');

      if (req.timedOut || res.headersSent) return;
      if (error) {
        res.status(500).json({ error: 'تعذر تحديث مدة الضمان لقطع هذا التصنيف.' });
        return;
      }

      res.status(200).json({
        scope: 'category',
        category,
        warrantyDays: daysCheck.days,
        updatedCount: Array.isArray(updatedRows) ? updatedRows.length : 0
      });
      return;
    }

    // scope === 'all'
    const useCategoryOverrides = Boolean(body.useCategoryOverrides);
    const categoryOverrides = useCategoryOverrides
      ? normalizeCategoryWarrantyMap(body.categoryWarrantyDays, ALLOWED_WARRANTY_CATEGORIES)
      : {};

    const { data: sellerListings, error: fetchErr } = await ctx.adminClient
      .from('listings')
      .select('id, category')
      .eq('seller_id', ctx.claims.uid);

    if (req.timedOut || res.headersSent) return;
    if (fetchErr) {
      res.status(500).json({ error: 'تعذر تحميل منتجاتك لتحديث مدة الضمان.' });
      return;
    }

    const rows = Array.isArray(sellerListings) ? sellerListings : [];
    if (rows.length === 0) {
      res.status(200).json({
        scope: 'all',
        category: null,
        warrantyDays: daysCheck.days,
        updatedCount: 0
      });
      return;
    }

    // Group listing IDs by resolved target warranty days so we perform minimal batched updates
    const policyForApply = {
      defaultWarrantyDays: daysCheck.days,
      categoryWarrantyDays: categoryOverrides
    };
    const idsByDays = new Map();
    for (const row of rows) {
      const targetDays = useCategoryOverrides
        ? resolveSellerWarrantyDaysForCategory(policyForApply, row.category)
        : daysCheck.days;
      if (!idsByDays.has(targetDays)) idsByDays.set(targetDays, []);
      idsByDays.get(targetDays).push(row.id);
    }

    let totalUpdated = 0;
    for (const [targetDays, ids] of idsByDays.entries()) {
      const { data: updatedBatch, error: batchErr } = await ctx.adminClient
        .from('listings')
        .update({
          warranty_days: targetDays,
          return_terms: formatWarrantyLabel(targetDays, 'ar'),
          updated_at: nowIso
        })
        .eq('seller_id', ctx.claims.uid)
        .in('id', ids)
        .select('id');

      if (req.timedOut || res.headersSent) return;
      if (batchErr) {
        res.status(500).json({ error: 'تعذر تحديث مدة الضمان لبعض المنتجات.' });
        return;
      }
      totalUpdated += Array.isArray(updatedBatch) ? updatedBatch.length : 0;
    }

    res.status(200).json({
      scope: 'all',
      category: null,
      warrantyDays: daysCheck.days,
      useCategoryOverrides,
      updatedCount: totalUpdated
    });
  }));

  return router;
}

export function createPublicSellersRouter({
  env,
  logger,
  asyncHandler,
  ADMIN_UUID_REGEX,
  getAdminClient,
  geocodeFetcher,
  loadActiveSellerProfiles,
  loadSellerRatings,
  loadDirectoryPhotoResponseMinutes,
  loadPhotoResponseMinutes,
  mapPublicSellerProfile,
  mapPublicSellerListing
}) {
  const router = express.Router();

  // Bounded in-memory Geocoding cache (24h TTL <= 30-day Google Maps Platform ToS ceiling)
  const sellerGeocodeCache = new Map();
  const sellerGeocodeInFlight = new Map();
  const NEGATIVE_GEOCODE_TTL_MS = 60 * 60 * 1000;

  function readGeocodeCache(cacheKey) {
    const entry = sellerGeocodeCache.get(cacheKey);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      sellerGeocodeCache.delete(cacheKey);
      return undefined;
    }
    // Refresh LRU order
    sellerGeocodeCache.delete(cacheKey);
    sellerGeocodeCache.set(cacheKey, entry);
    return entry.value;
  }

  function writeGeocodeCache(cacheKey, value, ttlMs = GMP_GEOCODE_CACHE_TTL_MS) {
    if (sellerGeocodeCache.size >= GMP_GEOCODE_CACHE_MAX_ENTRIES) {
      const oldestKey = sellerGeocodeCache.keys().next().value;
      if (oldestKey !== undefined) sellerGeocodeCache.delete(oldestKey);
    }
    sellerGeocodeCache.set(cacheKey, {
      value,
      expiresAt: Date.now() + Math.min(ttlMs, GMP_GEOCODE_CACHE_TTL_MS)
    });
  }

  async function geocodeSingleEgyptAddress(queryText, { apiKey, lang = 'ar', signal } = {}) {
    const normalizedKey = `${lang}:${String(queryText || '').trim().toLowerCase()}`;
    const cached = readGeocodeCache(normalizedKey);
    if (cached !== undefined) {
      return { ok: true, quotaExceeded: false, result: cached, fromCache: true };
    }
    if (sellerGeocodeInFlight.has(normalizedKey)) {
      return sellerGeocodeInFlight.get(normalizedKey);
    }

    const work = (async () => {
      // Primary: Google Maps Geocoding API v4 with FieldMask & Solution Attribution ID
      const v4Url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(queryText)}?regionCode=EG&languageCode=${encodeURIComponent(lang)}`;
      let v4Response = null;
      let v4Payload = null;
      try {
        v4Response = await geocodeFetcher(v4Url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress',
            'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID
          },
          signal
        });
        v4Payload = await v4Response.json().catch(() => null);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        v4Response = null;
      }

      if (v4Response) {
        const parsedV4 = parseGoogleGeocodeResponse(v4Payload, v4Response.status);
        if (parsedV4.quotaExceeded) {
          return { ok: false, quotaExceeded: true, result: null, fromCache: false };
        }
        if (parsedV4.ok) {
          writeGeocodeCache(
            normalizedKey,
            parsedV4.result,
            parsedV4.result ? GMP_GEOCODE_CACHE_TTL_MS : NEGATIVE_GEOCODE_TTL_MS
          );
          return { ok: true, quotaExceeded: false, result: parsedV4.result, fromCache: false };
        }
        // Only fall back to Geocoding JSON REST endpoint if v4 endpoint is not enabled on the project (403/404)
        if (v4Response.status !== 403 && v4Response.status !== 404) {
          return { ok: false, quotaExceeded: false, result: null, fromCache: false };
        }
      }

      // Fallback: Google Maps Geocoding REST API (JSON)
      const v3Url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(queryText)}&region=eg&language=${encodeURIComponent(lang)}&key=${encodeURIComponent(apiKey)}`;
      const v3Response = await geocodeFetcher(v3Url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal
      });
      const v3Payload = await v3Response.json().catch(() => null);
      const parsedV3 = parseGoogleGeocodeResponse(v3Payload, v3Response.status);
      if (parsedV3.quotaExceeded) {
        return { ok: false, quotaExceeded: true, result: null, fromCache: false };
      }
      if (parsedV3.ok) {
        writeGeocodeCache(
          normalizedKey,
          parsedV3.result,
          parsedV3.result ? GMP_GEOCODE_CACHE_TTL_MS : NEGATIVE_GEOCODE_TTL_MS
        );
        return { ok: true, quotaExceeded: false, result: parsedV3.result, fromCache: false };
      }
      return { ok: false, quotaExceeded: false, result: null, fromCache: false };
    })();

    sellerGeocodeInFlight.set(normalizedKey, work);
    try {
      return await work;
    } finally {
      sellerGeocodeInFlight.delete(normalizedKey);
    }
  }

  // GET /api/sellers — Public directory of active sellers with merged cars/models, ratings, and inventory counts
  router.get('/api/sellers', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ sellers: [], total: 0 });
      return;
    }

    try {
      const [profiles, listingsRes, ratingsRes, ordersRes] = await Promise.all([
        loadActiveSellerProfiles(adminClient),
        adminClient
          .from('listings')
          .select('id, seller_id, make, model, year, category, price, status, is_available, track_inventory, quantity, reserved_quantity')
          .eq('status', 'approved')
          .eq('is_available', true)
          .limit(3000),
        loadSellerRatings(adminClient, {}).catch(() => ({ rows: [] })),
        Promise.resolve(
          adminClient
            .from('orders')
            .select('id, seller_id, status')
            .in('status', ['delivered', 'completed'])
            .limit(3000)
        ).catch(() => ({ data: [] }))
      ]);

      const listingsBySeller = new Map();
      for (const row of listingsRes?.data || []) {
        const sId = String(row?.seller_id || '').trim();
        if (!sId) continue;
        if (!listingsBySeller.has(sId)) listingsBySeller.set(sId, []);
        listingsBySeller.get(sId).push(row);
      }

      const ratingsBySeller = new Map();
      for (const row of ratingsRes?.rows || []) {
        const sId = String(row?.sellerId || '').trim();
        if (!sId) continue;
        if (!ratingsBySeller.has(sId)) ratingsBySeller.set(sId, []);
        ratingsBySeller.get(sId).push(row);
      }

      const completedOrdersBySeller = new Map();
      for (const row of ordersRes?.data || []) {
        const sId = String(row?.seller_id || '').trim();
        if (!sId) continue;
        completedOrdersBySeller.set(sId, (completedOrdersBySeller.get(sId) || 0) + 1);
      }

      const photoResponses = await loadDirectoryPhotoResponseMinutes(adminClient, profiles);
      const sellers = profiles
        .map(profile => {
          const sId = String(profile.id || '');
          const seller = mapPublicSellerProfile(profile, {
            sellerListings: listingsBySeller.get(sId) || [],
            sellerRatings: ratingsBySeller.get(sId) || [],
            completedOrdersCount: completedOrdersBySeller.get(sId) || 0
          });
          seller.photoResponseMinutes = photoResponses.get(sId) ?? null;
          return seller;
        })
        .sort((a, b) => {
          if (Number(b.isVerified) !== Number(a.isVerified)) {
            return Number(b.isVerified) - Number(a.isVerified);
          }
          if (b.ratingSummary.average !== a.ratingSummary.average) {
            return b.ratingSummary.average - a.ratingSummary.average;
          }
          if (b.ratingSummary.count !== a.ratingSummary.count) {
            return b.ratingSummary.count - a.ratingSummary.count;
          }
          if (b.activeListingsCount !== a.activeListingsCount) {
            return b.activeListingsCount - a.activeListingsCount;
          }
          return a.storeName.localeCompare(b.storeName, 'ar');
        });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ sellers, total: sellers.length });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'public_sellers_list_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        message: err?.message || 'Failed to load public sellers directory'
      }));
      res.status(500).json({ error: 'تعذر تحميل قائمة التجار حالياً.' });
    }
  }));

  // GET /api/sellers/count — Lightweight public count of verified, active sellers (static before /:sellerId)
  router.get('/api/sellers/count', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ count: 0 });
      return;
    }
    try {
      let { count, error } = await adminClient
        .from('seller_profiles')
        .select('id', { count: 'exact', head: true })
        .eq('is_verified', true)
        .eq('is_suspended', false);
      if (error && (error.code === '42703' || error.code === 'PGRST204')) {
        ({ count, error } = await adminClient
          .from('seller_profiles')
          .select('id', { count: 'exact', head: true })
          .eq('is_verified', true));
      }
      if (error) throw error;
      res.status(200).json({ count: Number.isFinite(count) ? count : 0 });
    } catch (err) {
      logger?.warn?.(`Public seller count unavailable: ${err?.message || err}`);
      res.status(200).json({ count: 0 });
    }
  }));

  // GET /api/sellers/map-locations — Server-side Google Maps Geocoding proxy (static before /:sellerId)
  router.get('/api/sellers/map-locations', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const mapsApiKey = String(env.VITE_GOOGLE_MAPS_API_KEY || env.GOOGLE_MAPS_API_KEY || '').trim();
    if (!mapsApiKey) {
      res.status(200).json({ locations: {}, configured: false, quotaExceeded: false });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({ locations: {}, configured: true, quotaExceeded: false });
      return;
    }

    const lang = String(req.query?.lang || '').toLowerCase().startsWith('en') ? 'en' : 'ar';

    try {
      const profiles = await loadActiveSellerProfiles(adminClient);
      const locations = {};
      let quotaExceeded = false;
      let outboundCount = 0;
      const MAX_UNCACHED_LOOKUPS_PER_REQUEST = 25;

      for (const profile of profiles) {
        if (req.timedOut || res.headersSent) return;
        const sellerId = String(profile?.id || '').trim();
        if (!sellerId) continue;
        const queries = buildSellerGeocodeQueries(profile);
        if (!queries.length) continue;

        for (const queryText of queries) {
          const normalizedKey = `${lang}:${queryText.toLowerCase()}`;
          const isAlreadyCached = readGeocodeCache(normalizedKey) !== undefined;
          if (!isAlreadyCached && outboundCount >= MAX_UNCACHED_LOOKUPS_PER_REQUEST) {
            break;
          }
          const outcome = await geocodeSingleEgyptAddress(queryText, {
            apiKey: mapsApiKey,
            lang,
            signal: req.abortSignal
          });
          if (!outcome.fromCache) {
            outboundCount += 1;
          }
          if (outcome.quotaExceeded) {
            quotaExceeded = true;
            break;
          }
          if (outcome.result) {
            locations[sellerId] = outcome.result;
            break;
          }
        }
        if (quotaExceeded) break;
      }

      if (req.timedOut || res.headersSent) return;
      if (quotaExceeded) {
        res.status(429).json({
          error: 'Google Maps Platform quota reached.',
          code: 'GMP_QUOTA_EXCEEDED',
          quotaExceeded: true,
          configured: true,
          locations
        });
        return;
      }
      res.status(200).json({
        locations,
        configured: true,
        quotaExceeded: false
      });
    } catch (err) {
      if (req.timedOut || res.headersSent) return;
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_map_locations_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        message: err?.message || 'Failed to resolve seller map coordinates'
      }));
      res.status(500).json({ error: 'تعذر تحديد مواقع التجار على الخريطة حالياً.' });
    }
  }));

  // GET /api/sellers/:sellerId — Public seller profile with full public details, cars/models, ratings, approved reviews, and active parts
  router.get('/api/sellers/:sellerId', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'معرّف التاجر غير صالح.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(404).json({ error: 'تعذر العثور على ملف التاجر.' });
      return;
    }

    try {
      const profiles = await loadActiveSellerProfiles(adminClient, { sellerId });
      const profile = profiles[0] || null;
      if (!profile) {
        res.status(404).json({ error: 'ملف التاجر غير موجود أو غير متاح حالياً.' });
        return;
      }

      const [listingsRes, ratingsRes, ordersRes, photoResponseRes] = await Promise.all([
        adminClient
          .from('listings')
          .select('id, seller_id, part_name, part_number, make, model, year, category, subcategory, condition, price, quantity, reserved_quantity, track_inventory, warranty_days, return_terms, delivery_terms, fitment_evidence, photo_urls, status, is_available, created_at')
          .eq('seller_id', sellerId)
          .eq('status', 'approved')
          .eq('is_available', true)
          .order('created_at', { ascending: false })
          .limit(200),
        loadSellerRatings(adminClient, { sellerId }).catch(() => ({ rows: [] })),
        Promise.resolve(
          adminClient
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('seller_id', sellerId)
            .in('status', ['delivered', 'completed'])
        ).catch(() => ({ count: 0 })),
        loadPhotoResponseMinutes(adminClient, sellerId)
      ]);

      const rawListings = Array.isArray(listingsRes?.data) ? listingsRes.data : [];
      const sellerRatings = Array.isArray(ratingsRes?.rows) ? ratingsRes.rows : [];
      const completedOrdersCount = Number(ordersRes?.count) || 0;

      const seller = mapPublicSellerProfile(profile, {
        sellerListings: rawListings,
        sellerRatings,
        completedOrdersCount
      });
      seller.photoResponseMinutes = photoResponseRes;
      const reviews = filterPublicSellerReviews(sellerRatings);
      const listings = rawListings.map(mapPublicSellerListing);

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        seller,
        ratingSummary: seller.ratingSummary,
        reviews,
        listings
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'public_seller_profile_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        message: err?.message || 'Failed to load seller profile'
      }));
      res.status(500).json({ error: 'تعذر تحميل ملف التاجر حالياً.' });
    }
  }));

  return router;
}

export function createSellerRoiStatsRouter({
  logger,
  asyncHandler,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  hydrateFallbackOrderStore,
  normalizeOrderForApi,
  isMissingOrderShippingSchemaError,
  hydrateFallbackSellerLeads,
  loadManualCheckoutSummaries,
  loadDirectCheckoutOrderMap
}) {
  const router = express.Router();

  // GET /api/seller/roi-stats — Authenticated seller's current-month ROI counts (Orders, WhatsApp, Direct Calls)
  router.get('/api/seller/roi-stats', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = ctx.claims.uid;

    try {
      const { guestOrders, shippingOverrides, visualOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const { data: dbOrders, error: ordersErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('seller_id', sellerId)
        .order('created_at', { ascending: false })
        .limit(1000);

      if (ordersErr) {
        throw ordersErr;
      }

      const dbOrderIds = new Set((dbOrders || []).map(r => r.id));
      const extraOrders = [];
      for (const [orderId, record] of guestOrders.entries()) {
        if (String(record.seller_id || '') !== String(sellerId)) continue;
        if (dbOrderIds.has(orderId)) continue;
        extraOrders.push(normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          visualOverride: visualOverrides.get(orderId) || null,
          claimedBuyerId: orderClaims.get(orderId) || record.buyer_id || null
        }));
      }

      let dbLeads = [];
      try {
        const { data: leadRows, error: leadsErr } = await adminClient
          .from('seller_leads')
          .select('id, seller_id, lead_type, created_at')
          .eq('seller_id', sellerId)
          .order('created_at', { ascending: false })
          .limit(2000);
        if (!leadsErr && Array.isArray(leadRows)) {
          dbLeads = leadRows;
        } else if (leadsErr && !isMissingOrderShippingSchemaError(leadsErr)) {
          throw leadsErr;
        }
      } catch (leadQueryErr) {
        if (!isMissingOrderShippingSchemaError(leadQueryErr)) {
          throw leadQueryErr;
        }
      }

      const fallbackLeads = await hydrateFallbackSellerLeads(adminClient, sellerId);
      const allLeadsMap = new Map();
      for (const l of [...dbLeads, ...fallbackLeads]) {
        if (l?.id) allLeadsMap.set(l.id, l);
      }

      const allSellerOrders = [
        ...(Array.isArray(dbOrders) ? dbOrders : []),
        ...extraOrders.map(o => ({ id: o.id, created_at: o.createdAt }))
      ];

      const stats = computeMonthlySellerRoi({
        orders: allSellerOrders,
        leads: Array.from(allLeadsMap.values())
      });

      // Real listing views (migration 038); empty summary pre-migration.
      let viewStats = { ...summarizeListingViews([]), pendingMigration: true };
      try {
        const since = new Date();
        since.setUTCDate(since.getUTCDate() - 90);
        const { data: viewRows, error: viewsErr } = await adminClient
          .from('listing_views')
          .select('listing_id, view_date')
          .eq('seller_id', sellerId)
          .gte('view_date', since.toISOString().slice(0, 10))
          .limit(20000);
        if (!viewsErr) viewStats = summarizeListingViews(viewRows || []);
      } catch {
        // keep empty summary
      }
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      const monthStartDay = monthStart.toISOString().slice(0, 10);
      viewStats.viewsThisMonth = (viewStats.trend || [])
        .filter(entry => entry.date >= monthStartDay)
        .reduce((sum, entry) => sum + entry.views, 0);

      const shippingMetaByOrderId = {};
      for (const [orderId, override] of shippingOverrides.entries()) {
        shippingMetaByOrderId[orderId] = {
          governorate: override.governorate || '',
          addressNotes: override.addressNotes || '',
          shippingStatus: normalizeShippingStatus(override.shippingStatus),
          trackingCode: override.trackingCode || ''
        };
      }

      const visualMetaByOrderId = {};
      const manualCheckout = await loadManualCheckoutSummaries(adminClient, (dbOrders || []).map(order => order.id));
      const directCheckoutMap = await loadDirectCheckoutOrderMap(adminClient, [...(dbOrders || []), ...extraOrders]);
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        const normalized = normalizeOrderForApi(row, {
          visualOverride: visualOverrides.get(row.id) || null,
          directCheckout: Boolean(directCheckoutMap.get(row.id))
        });
        visualMetaByOrderId[row.id] = {
          manualCheckout: manualCheckout.get(row.id) || null,
          directCheckout: normalized.directCheckout,
          visualStatus: normalized.visualStatus,
          inspectionPhotos: normalized.inspectionPhotos,
          inspectionVideoUrl: normalized.inspectionVideoUrl,
          workerName: normalized.workerName,
          visualUpdatedAt: normalized.visualUpdatedAt,
          buyerDecisionAt: normalized.buyerDecisionAt
        };
      }
      for (const extra of extraOrders) {
        visualMetaByOrderId[extra.id] = {
          directCheckout: Boolean(directCheckoutMap.get(extra.id)),
          visualStatus: extra.visualStatus,
          inspectionPhotos: extra.inspectionPhotos,
          inspectionVideoUrl: extra.inspectionVideoUrl,
          workerName: extra.workerName,
          visualUpdatedAt: extra.visualUpdatedAt,
          buyerDecisionAt: extra.buyerDecisionAt
        };
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        ...stats,
        viewStats,
        extraOrders,
        shippingMetaByOrderId,
        visualMetaByOrderId
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_roi_stats_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل إحصائيات الشهر حاليًا.' });
    }
  }));

  return router;
}
