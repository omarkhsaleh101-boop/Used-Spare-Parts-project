import express from 'express';
import { SUPER_ADMIN_EMAIL } from '../../../shared/server/supabase-server.js';
import {
  computeModerationHints,
  isPendingSeller,
  planListingTransition,
  planSellerTransition,
  validateModerationDecision
} from '../moderation-queue.js';
import { deriveSellerVehiclesFromListings } from '../../seller/seller-specialties.js';
import { groupYearMismatches } from '../../../lib/year-guard.js';
import {
  MAX_MODERATION_NOTE_LENGTH,
  computeRatingSummary
} from '../../orders/ratings.js';
import {
  isValidUuid,
  normalizeShippingStatus,
  validateShippingUpdatePayload
} from '../../orders/order-leads-shipping.js';

const VALID_ADMIN_CUSTOM_REQUEST_STATUSES = new Set(['pending', 'contacted', 'fulfilled', 'closed']);

export function createAdminPlatformSettingsRouter({
  logger,
  asyncHandler,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  sanitizePlatformTrendingChips,
  isMissingTrendingVisibilityColumnError,
  normalizePlatformSettingsPayload,
  writeAdminAuditLog
}) {
  const router = express.Router();

  // PUT /api/admin/platform-settings — admin only: update platform_settings & trending chips visibility toggle
  router.put('/api/admin/platform-settings', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const nowIso = new Date().toISOString();
    const sanitized = {
      banner_enabled: Boolean(body.bannerEnabled),
      banner_text_en: String(body.bannerTextEn || '').trim().slice(0, 240),
      banner_text_ar: String(body.bannerTextAr || '').trim().slice(0, 240),
      auto_approve_listings: Boolean(body.autoApproveListings),
      maintenance_mode: Boolean(body.maintenanceMode),
      show_trending_chips: Boolean(body.showTrendingChips),
      trending_chips: sanitizePlatformTrendingChips(body.trendingChips),
      updated_at: nowIso,
      updated_by: ctx.claims.uid || null
    };

    const fullPayload = { id: 1, ...sanitized };
    let { error } = await adminClient
      .from('platform_settings')
      .upsert(fullPayload, { onConflict: 'id' });

    // Graceful fallback if migration 017_trending_chips_visibility.sql has not been applied yet
    if (error && isMissingTrendingVisibilityColumnError(error)) {
      const { show_trending_chips: _omitted, ...legacyPayload } = fullPayload;
      const retry = await adminClient
        .from('platform_settings')
        .upsert(legacyPayload, { onConflict: 'id' });
      error = retry.error;
    }

    if (error) {
      res.status(502).json({ error: 'Failed to save site settings. Please try again.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: String(ctx.access.email || ctx.claims.email || ''),
        action: 'settings.update',
        targetType: 'platform_settings',
        targetId: '1',
        details: {
          bannerEnabled: sanitized.banner_enabled,
          autoApproveListings: sanitized.auto_approve_listings,
          maintenanceMode: sanitized.maintenance_mode,
          showTrendingChips: sanitized.show_trending_chips,
          trendingChipCount: sanitized.trending_chips.length
        }
      },
      { logger }
    );

    res.status(200).json({
      settings: normalizePlatformSettingsPayload(fullPayload, sanitized.show_trending_chips)
    });
  }));

  return router;
}

export function createAdminOperationsRouter({
  env,
  logger,
  asyncHandler,
  ADMIN_UUID_REGEX,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  writeAdminAuditLog,
  isMissingAssignmentColumnError,
  loadFallbackCustomRequestAssignments,
  hydrateCustomRequestWithFallback,
  resolveSellerPhoneFromAuth,
  resolveSiteOrigin,
  resolveWhatsAppRecipientDigits,
  dispatchSellerWhatsAppIfConfigured
}) {
  const router = express.Router();

  // GET /api/admin/users — lists sellers (with auth ban status & listing counts), buyers (with order counts), and admin team
  router.get('/api/admin/users', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const fetchAllAdminListings = async () => {
      const cols = 'id, seller_id, make, model, year, status, is_available, track_inventory, quantity, reserved_quantity, created_at, updated_at';
      const probe = adminClient.from('listings').select(cols);
      if (typeof probe.range !== 'function') {
        return probe.limit(5000);
      }
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const allRows = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const { data, error } = await adminClient
          .from('listings')
          .select(cols)
          .range(from, from + PAGE_SIZE - 1);
        if (error) return { data: allRows, error };
        const batch = Array.isArray(data) ? data : [];
        allRows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
      return { data: allRows, error: null };
    };

    const [sellersRes, buyersRes, listingsRes, ordersRes, adminsRes, authUsersRes] = await Promise.all([
      adminClient.from('seller_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      adminClient.from('buyer_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      fetchAllAdminListings(),
      adminClient.from('orders').select('id, buyer_id, seller_id, status, created_at, updated_at').limit(5000),
      adminClient.from('admins').select('user_id, email, role, created_at').order('created_at', { ascending: true }),
      adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 })
    ]);

    if (req.timedOut || res.headersSent) return;

    if (sellersRes.error || buyersRes.error) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_users_query_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerError: sellersRes.error?.message || null,
        buyerError: buyersRes.error?.message || null
      }));
      res.status(500).json({ error: 'Failed to load marketplace user directories.' });
      return;
    }

    const pickLatestIso = (...candidates) => {
      let bestMs = -1;
      let bestIso = null;
      for (const value of candidates) {
        if (!value) continue;
        const ms = new Date(value).getTime();
        if (Number.isFinite(ms) && ms > bestMs) {
          bestMs = ms;
          bestIso = value;
        }
      }
      return bestIso;
    };

    const authById = new Map();
    const authUsers = authUsersRes?.data?.users || [];
    for (const u of authUsers) {
      const bannedUntil = u.banned_until || null;
      const isBanned = Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now());
      authById.set(u.id, {
        email: u.email || null,
        lastSignInAt: u.last_sign_in_at || null,
        createdAt: u.created_at || null,
        bannedUntil,
        isBanned
      });
    }

    const listingCounts = new Map();
    const activeListingsBySeller = new Map();
    const sellerLastListingActivity = new Map();
    for (const row of listingsRes.data || []) {
      const key = row.seller_id;
      const current = listingCounts.get(key) || { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 };
      current.total += 1;
      const st = String(row.status || 'pending').toLowerCase();
      if (st === 'approved') {
        current.approved += 1;
        if (row.is_available !== false) {
          current.active += 1;
          if (!activeListingsBySeller.has(key)) activeListingsBySeller.set(key, []);
          activeListingsBySeller.get(key).push(row);
        }
      } else if (st === 'rejected') {
        current.rejected += 1;
      } else {
        current.pending += 1;
      }
      listingCounts.set(key, current);
      const latest = pickLatestIso(sellerLastListingActivity.get(key), row.updated_at, row.created_at);
      if (latest) sellerLastListingActivity.set(key, latest);
    }

    const buyerOrderCounts = new Map();
    const sellerLastOrderActivity = new Map();
    for (const row of ordersRes.data || []) {
      buyerOrderCounts.set(row.buyer_id, (buyerOrderCounts.get(row.buyer_id) || 0) + 1);
      if (row.seller_id) {
        const latest = pickLatestIso(sellerLastOrderActivity.get(row.seller_id), row.updated_at, row.created_at);
        if (latest) sellerLastOrderActivity.set(row.seller_id, latest);
      }
    }

    const sellers = (sellersRes.data || []).map(row => {
      const authMeta = authById.get(row.id) || {};
      const counts = listingCounts.get(row.id) || { total: 0, active: 0, approved: 0, pending: 0, rejected: 0 };
      const dynamicVehicles = deriveSellerVehiclesFromListings(activeListingsBySeller.get(row.id) || []);
      const lastActivityAt = pickLatestIso(
        authMeta.lastSignInAt,
        sellerLastListingActivity.get(row.id),
        sellerLastOrderActivity.get(row.id),
        row.updated_at,
        row.created_at
      );
      return {
        id: row.id,
        sellerName: row.seller_name || '',
        storeName: row.store_name || '',
        phone: row.phone || '',
        governorate: row.governorate || '',
        area: row.area || '',
        address: row.address || '',
        trackInventory: Boolean(row.track_inventory),
        isVerified: Boolean(row.is_verified),
        isSuspended: Boolean(row.is_suspended || authMeta.isBanned),
        stockedMakes: dynamicVehicles.stockedMakes,
        stockedModels: dynamicVehicles.stockedModels,
        stockedVehicles: dynamicVehicles.stockedVehicles,
        bannedUntil: authMeta.bannedUntil || null,
        email: authMeta.email || null,
        lastSignInAt: authMeta.lastSignInAt || null,
        lastActivityAt,
        listingCount: counts.total,
        activeListings: counts.active,
        approvedListings: counts.approved,
        pendingListings: counts.pending,
        rejectedListings: counts.rejected,
        createdAt: row.created_at || null
      };
    });

    const buyers = (buyersRes.data || []).map(row => {
      const authMeta = authById.get(row.id) || {};
      return {
        id: row.id,
        buyerName: row.buyer_name || '',
        phone: row.phone || '',
        isSuspended: Boolean(row.is_suspended || authMeta.isBanned),
        bannedUntil: authMeta.bannedUntil || null,
        email: authMeta.email || null,
        lastSignInAt: authMeta.lastSignInAt || null,
        orderCount: buyerOrderCounts.get(row.id) || 0,
        createdAt: row.created_at || null
      };
    });

    const admins = (adminsRes.data || []).map(row => ({
      userId: row.user_id,
      email: String(row.email || '').trim().toLowerCase(),
      role: row.role || 'admin',
      createdAt: row.created_at || null
    }));

    res.status(200).json({ sellers, buyers, admins });
  }));

  // POST /api/admin/users/:userId/suspend — bans/unbans user in Supabase Auth + updates profile is_suspended + audit log
  router.post('/api/admin/users/:userId/suspend', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const userId = String(req.params.userId || '').trim();
    if (!ADMIN_UUID_REGEX.test(userId)) {
      res.status(400).json({ error: 'Invalid user ID format.' });
      return;
    }

    if (typeof req.body?.suspended !== 'boolean') {
      res.status(400).json({ error: 'Field "suspended" must be a boolean.' });
      return;
    }
    const suspended = req.body.suspended;
    const accountRole = String(req.body?.accountType || 'user').trim().toLowerCase();

    if (userId === ctx.claims.uid) {
      res.status(400).json({ error: 'You cannot suspend your own administrator account.' });
      return;
    }

    // Never allow suspending the super administrator
    const targetUserLookup = await adminClient.auth.admin.getUserById(userId);
    const targetEmail = String(targetUserLookup?.data?.user?.email || '').trim().toLowerCase();
    if (targetEmail === SUPER_ADMIN_EMAIL) {
      res.status(403).json({ error: 'The super administrator account cannot be suspended.' });
      return;
    }

    const { error: banError } = await adminClient.auth.admin.updateUserById(userId, {
      ban_duration: suspended ? '876000h' : 'none'
    });
    if (req.timedOut || res.headersSent) return;

    if (banError) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_user_suspend_auth_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        targetUserId: userId,
        message: banError.message || 'Auth update failed'
      }));
      res.status(500).json({ error: 'Failed to update user authentication status.' });
      return;
    }

    // Update profile tables where rows exist (seller_profiles and/or buyer_profiles)
    await Promise.all([
      adminClient.from('seller_profiles').update({ is_suspended: suspended }).eq('id', userId),
      adminClient.from('buyer_profiles').update({ is_suspended: suspended }).eq('id', userId)
    ]);

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: suspended ? 'user.suspend' : 'user.activate',
        targetType: accountRole === 'seller' || accountRole === 'buyer' ? accountRole : 'user',
        targetId: userId,
        details: { suspended, targetEmail: targetEmail || null }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      userId,
      suspended,
      message: suspended ? 'User account suspended.' : 'User account reactivated.'
    });
  }));

  // POST /api/admin/sellers/:sellerId/verify — admin only: toggle seller_profiles.is_verified + audit log
  router.post('/api/admin/sellers/:sellerId/verify', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Invalid seller ID format.' });
      return;
    }

    if (typeof req.body?.verified !== 'boolean') {
      res.status(400).json({ error: 'Field "verified" must be a boolean.' });
      return;
    }
    const verified = req.body.verified;

    const { data: existingSeller, error: lookupErr } = await adminClient
      .from('seller_profiles')
      .select('id, store_name, seller_name, is_verified')
      .eq('id', sellerId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (lookupErr) {
      res.status(500).json({ error: 'Failed to look up seller profile.' });
      return;
    }
    if (!existingSeller) {
      res.status(404).json({ error: 'Seller profile was not found.' });
      return;
    }

    const { error: updateErr } = await adminClient
      .from('seller_profiles')
      .update({ is_verified: verified, updated_at: new Date().toISOString() })
      .eq('id', sellerId);

    if (req.timedOut || res.headersSent) return;
    if (updateErr) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_seller_verify_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        sellerId,
        message: updateErr.message || 'Verification update failed'
      }));
      res.status(500).json({ error: 'Failed to update seller verification status.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: verified ? 'seller.verify' : 'seller.unverify',
        targetType: 'seller',
        targetId: sellerId,
        details: {
          storeName: existingSeller.store_name || existingSeller.seller_name || '',
          isVerified: verified
        }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      sellerId,
      isVerified: verified,
      message: verified
        ? 'Seller verified. Store profile and approved listings are now visible on the marketplace, and new listings auto-approve.'
        : 'Seller verification removed. Store profile and listings are now hidden from the marketplace.'
    });
  }));

  // GET /api/admin/moderation-queue — admin only
  router.get('/api/admin/moderation-queue', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const listingCols = 'id, seller_id, part_name, part_number, make, model, year, category, subcategory, price, quantity, photo_urls, status, is_available, rejection_reason, seller_name, seller_contact, created_at, updated_at';
    const sellerCols = 'id, seller_name, store_name, phone, governorate, area, is_verified, is_suspended, created_at, updated_at';
    const [sellersRes, listingsRes, pendingSellersRes, pendingListingsRes, recentListingsRes] = await Promise.all([
      adminClient.from('seller_profiles').select(sellerCols)
        .order('created_at', { ascending: false }).limit(500),
      adminClient.from('listings').select(listingCols)
        .order('created_at', { ascending: false }).limit(5000),
      adminClient.from('seller_profiles').select(sellerCols)
        .eq('is_verified', false).eq('is_suspended', false)
        .order('created_at', { ascending: true }).limit(300),
      adminClient.from('listings').select(listingCols)
        .eq('status', 'pending')
        .order('created_at', { ascending: true }).limit(300),
      adminClient.from('listings').select(listingCols)
        .eq('status', 'approved')
        .order('created_at', { ascending: false }).limit(50)
    ]);
    if (req.timedOut || res.headersSent) return;
    if (sellersRes.error || listingsRes.error || pendingSellersRes.error || pendingListingsRes.error || recentListingsRes.error) {
      logger?.error?.(JSON.stringify({
        level: 'error', event: 'admin_moderation_queue_failed',
        timestamp: new Date().toISOString(), requestId: req.requestId || null,
        userId: ctx.claims.uid,
        message: sellersRes.error?.message || listingsRes.error?.message || pendingSellersRes.error?.message || pendingListingsRes.error?.message || recentListingsRes.error?.message || 'query failed'
      }));
      res.status(500).json({ error: 'Failed to load the moderation queue.' });
      return;
    }

    const mergeById = (...groups) => {
      const byId = new Map();
      for (const group of groups) for (const row of group || []) if (row?.id) byId.set(row.id, row);
      return [...byId.values()];
    };
    const sellers = mergeById(sellersRes.data, pendingSellersRes.data);
    const listings = mergeById(listingsRes.data, pendingListingsRes.data, recentListingsRes.data);
    const { listingHints, sellerHints } = computeModerationHints({ listings, sellers });
    const sellerById = new Map(sellers.map(s => [s.id, s]));
    const listingCountBySeller = new Map();
    for (const l of listings) listingCountBySeller.set(l.seller_id, (listingCountBySeller.get(l.seller_id) || 0) + 1);

    const shapeListing = l => ({
      id: l.id, sellerId: l.seller_id,
      sellerName: sellerById.get(l.seller_id)?.store_name || sellerById.get(l.seller_id)?.seller_name || l.seller_name || '',
      sellerVerified: Boolean(sellerById.get(l.seller_id)?.is_verified),
      partName: l.part_name || '',
      make: l.make || '', model: l.model || '', year: l.year || '',
      category: l.category || '', subcategory: l.subcategory || '',
      price: Number(l.price) || 0, quantity: Number(l.quantity ?? 1),
      photoUrls: Array.isArray(l.photo_urls) ? l.photo_urls.slice(0, 5) : [],
      status: String(l.status || 'pending').toLowerCase(),
      rejectionReason: l.rejection_reason || null,
      createdAt: l.created_at || null,
      hints: listingHints.get(l.id) || []
    });

    const yearMismatches = groupYearMismatches(listings.map(l => ({
      ...l, seller_name: sellerById.get(l.seller_id)?.store_name || sellerById.get(l.seller_id)?.seller_name || l.seller_name || ''
    })));
    const pendingListings = (pendingListingsRes.data || []).map(shapeListing);
    const recentListings = (recentListingsRes.data || []).map(shapeListing);
    const pendingSellers = (pendingSellersRes.data || []).filter(isPendingSeller).map(s => ({
      id: s.id, sellerName: s.seller_name || '', storeName: s.store_name || '',
      phone: s.phone || '', governorate: s.governorate || '', area: s.area || '',
      listingCount: listingCountBySeller.get(s.id) || 0,
      createdAt: s.created_at || null,
      hints: sellerHints.get(s.id) || []
    }));

    res.status(200).json({
      pendingSellers, pendingListings, recentListings, yearMismatches,
      counts: {
        pendingSellers: pendingSellers.length,
        pendingListings: pendingListings.length,
        recentListings: recentListings.length,
        flaggedListings: pendingListings.filter(l => l.hints.length).length,
        flaggedSellers: pendingSellers.filter(s => s.hints.length).length,
        yearMismatchListings: yearMismatches.total
      }
    });
  }));

  // Shared bulk-decision handler for listings/sellers moderation.
  async function handleModerationDecision(req, res, kind) {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const validated = validateModerationDecision(req.body || {});
    if (!validated.ok) { res.status(400).json({ error: validated.error }); return; }
    const { decision, reason, ids } = validated;
    if (ids.some(id => !ADMIN_UUID_REGEX.test(id))) {
      res.status(400).json({ error: 'Invalid id format.' });
      return;
    }

    const table = kind === 'listings' ? 'listings' : 'seller_profiles';
    const cols = kind === 'listings' ? 'id, seller_id, part_name, status' : 'id, store_name, seller_name, is_verified, is_suspended';
    const { data: rows, error: lookupErr } = await adminClient.from(table).select(cols).in('id', ids);
    if (req.timedOut || res.headersSent) return;
    if (lookupErr) { res.status(500).json({ error: 'Failed to look up records.' }); return; }
    const rowById = new Map((rows || []).map(r => [r.id, r]));

    const results = [];
    const toUpdate = [];
    for (const id of ids) {
      const row = rowById.get(id);
      if (!row) { results.push({ id, ok: false, error: 'Not found.' }); continue; }
      const plan = kind === 'listings'
        ? planListingTransition(row.status, decision, reason)
        : planSellerTransition(row, decision);
      if (!plan.ok) { results.push({ id, ok: false, error: plan.error }); continue; }
      toUpdate.push({ id, patch: plan.patch });
      results.push({ id, ok: true, status: decision });
    }

    if (toUpdate.length) {
      const { error: updateErr } = await adminClient.from(table)
        .update({ ...toUpdate[0].patch, updated_at: new Date().toISOString() })
        .in('id', toUpdate.map(u => u.id));
      if (req.timedOut || res.headersSent) return;
      if (updateErr) {
        logger?.error?.(JSON.stringify({
          level: 'error', event: 'admin_moderation_update_failed', kind, decision,
          timestamp: new Date().toISOString(), requestId: req.requestId || null,
          userId: ctx.claims.uid, message: updateErr.message || 'update failed'
        }));
        res.status(500).json({ error: 'Failed to apply the moderation decision.' });
        return;
      }
      await writeAdminAuditLog(adminClient, {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: kind === 'listings'
          ? (decision === 'approved' ? 'listing.approve' : 'listing.reject')
          : (decision === 'approved' ? 'seller.approve' : 'seller.reject'),
        targetType: kind === 'listings' ? 'listing' : 'seller',
        targetId: toUpdate.length === 1 ? toUpdate[0].id : `${toUpdate.length}_${kind}`,
        details: { decision, reason: reason || null, count: toUpdate.length, ids: toUpdate.map(u => u.id).slice(0, 100), via: 'moderation-queue' }
      }, { logger });
    }

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      decision,
      updated: toUpdate.length,
      results,
      message: decision === 'approved'
        ? 'تمت الموافقة. / Approved.'
        : 'تم الرفض وتسجيل السبب. / Rejected with reason recorded.'
    });
  }

  // POST /api/admin/moderation/listings — { ids[], decision, reason } admin only
  router.post('/api/admin/moderation/listings', asyncHandler((req, res) => handleModerationDecision(req, res, 'listings')));
  // POST /api/admin/moderation/sellers — { ids[], decision, reason } admin only.
  router.post('/api/admin/moderation/sellers', asyncHandler((req, res) => handleModerationDecision(req, res, 'sellers')));

  // GET /api/admin/custom-requests — admin only: list custom requests with durable seller assignment hydration
  router.get('/api/admin/custom-requests', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const { data, error } = await adminClient
      .from('custom_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);

    if (req.timedOut || res.headersSent) return;
    if (error) {
      res.status(500).json({ error: 'Failed to load custom requests.' });
      return;
    }

    const rows = Array.isArray(data) ? data : [];
    const needsFallbackHydration = rows.some(r => !Object.prototype.hasOwnProperty.call(r, 'assigned_seller_id'));
    const assignmentMap = needsFallbackHydration
      ? await loadFallbackCustomRequestAssignments(adminClient)
      : null;

    res.status(200).json({
      requests: needsFallbackHydration
        ? rows.map(r => hydrateCustomRequestWithFallback(r, assignmentMap))
        : rows
    });
  }));

  // POST /api/admin/custom-requests/:requestId — admin only: update status and admin notes reliably
  router.post('/api/admin/custom-requests/:requestId', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const requestId = String(req.params.requestId || '').trim();
    if (!ADMIN_UUID_REGEX.test(requestId)) {
      res.status(400).json({ error: 'Invalid custom request ID format.' });
      return;
    }

    const status = String(req.body?.status || '').trim().toLowerCase();
    if (!VALID_ADMIN_CUSTOM_REQUEST_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid custom request status.' });
      return;
    }
    const adminNotes = String(req.body?.adminNotes || '').trim().slice(0, 500) || null;

    const { data: updated, error: updateErr } = await adminClient
      .from('custom_requests')
      .update({ status, admin_notes: adminNotes, updated_at: new Date().toISOString() })
      .eq('id', requestId)
      .select('*')
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (updateErr) {
      res.status(500).json({ error: 'Failed to update custom request.' });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: 'Custom request was not found.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'request.update',
        targetType: 'custom_request',
        targetId: requestId,
        details: { status, hasNotes: Boolean(adminNotes) }
      },
      { logger }
    );

    const needsFallback = !Object.prototype.hasOwnProperty.call(updated, 'assigned_seller_id');
    const assignmentMap = needsFallback ? await loadFallbackCustomRequestAssignments(adminClient) : null;

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      request: needsFallback ? hydrateCustomRequestWithFallback(updated, assignmentMap) : updated
    });
  }));

  // POST /api/admin/custom-requests/:requestId/assign — admin only: assign or unassign a special request to a specific seller
  router.post('/api/admin/custom-requests/:requestId/assign', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const requestId = String(req.params.requestId || '').trim();
    if (!ADMIN_UUID_REGEX.test(requestId)) {
      res.status(400).json({ error: 'Invalid custom request ID format.' });
      return;
    }

    const rawSellerId = req.body?.sellerId;
    const sellerId = rawSellerId === null || rawSellerId === undefined || String(rawSellerId).trim() === ''
      ? null
      : String(rawSellerId).trim();

    if (sellerId !== null && !ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(400).json({ error: 'Invalid seller ID format.' });
      return;
    }

    let useAuditFallback = false;
    let existingRequest = null;

    const { data: primaryRequest, error: reqLookupErr } = await adminClient
      .from('custom_requests')
      .select('id, car_details, part_description, vin, status, assigned_seller_id')
      .eq('id', requestId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (reqLookupErr) {
      if (isMissingAssignmentColumnError(reqLookupErr)) {
        useAuditFallback = true;
        const { data: baseRequest, error: baseErr } = await adminClient
          .from('custom_requests')
          .select('*')
          .eq('id', requestId)
          .maybeSingle();
        if (req.timedOut || res.headersSent) return;
        if (baseErr) {
          res.status(500).json({ error: 'Failed to look up custom request.' });
          return;
        }
        existingRequest = baseRequest;
      } else {
        res.status(500).json({ error: 'Failed to look up custom request.' });
        return;
      }
    } else {
      existingRequest = primaryRequest;
    }

    if (!existingRequest) {
      res.status(404).json({ error: 'Custom request was not found.' });
      return;
    }

    let targetSeller = null;
    if (sellerId) {
      const { data: sellerRow, error: sellerLookupErr } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, seller_name, phone, is_suspended')
        .eq('id', sellerId)
        .maybeSingle();

      if (req.timedOut || res.headersSent) return;
      if (sellerLookupErr) {
        res.status(500).json({ error: 'Failed to look up target seller.' });
        return;
      }
      if (!sellerRow) {
        res.status(404).json({ error: 'Target seller profile was not found.' });
        return;
      }
      if (sellerRow.is_suspended) {
        res.status(400).json({ error: 'Cannot assign a custom request to a suspended seller.' });
        return;
      }
      targetSeller = sellerRow;
    }

    const nowIso = new Date().toISOString();
    let updatedRequest = null;

    if (!useAuditFallback) {
      const isReassignment = existingRequest.assigned_seller_id !== sellerId;
      const updatePayload = {
        assigned_seller_id: sellerId,
        assigned_at: sellerId ? nowIso : null,
        assigned_by: sellerId ? ctx.claims.uid : null,
        updated_at: nowIso
      };
      if (isReassignment) {
        updatePayload.seller_response_status = 'new';
        updatePayload.seller_response_note = null;
      }

      const { data: nativeUpdated, error: updateErr } = await adminClient
        .from('custom_requests')
        .update(updatePayload)
        .eq('id', requestId)
        .select('*')
        .single();

      if (req.timedOut || res.headersSent) return;
      if (updateErr) {
        if (isMissingAssignmentColumnError(updateErr)) {
          useAuditFallback = true;
        } else {
          logger?.error?.(JSON.stringify({
            level: 'error',
            event: 'admin_custom_request_assign_failed',
            timestamp: nowIso,
            requestId: req.requestId || null,
            userId: ctx.claims.uid,
            customRequestId: requestId,
            sellerId,
            message: updateErr.message || 'Assignment update failed'
          }));
          res.status(500).json({ error: 'Failed to assign custom request.' });
          return;
        }
      } else {
        updatedRequest = nativeUpdated;
      }
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: sellerId ? 'request.assign' : 'request.unassign',
        targetType: 'custom_request',
        targetId: requestId,
        details: {
          sellerId,
          assignedAt: sellerId ? nowIso : null,
          assignedBy: sellerId ? ctx.claims.uid : null,
          sellerResponseStatus: 'new',
          sellerResponseNote: null,
          storeName: targetSeller ? (targetSeller.store_name || targetSeller.seller_name || '') : '',
          carDetails: existingRequest.car_details || ''
        }
      },
      { logger }
    );

    if (useAuditFallback) {
      updatedRequest = {
        ...existingRequest,
        assigned_seller_id: sellerId,
        assigned_at: sellerId ? nowIso : null,
        assigned_by: sellerId ? ctx.claims.uid : null,
        seller_response_status: 'new',
        seller_response_note: null,
        updated_at: nowIso
      };
    }

    let sellerWhatsAppUrl = '';
    let whatsappNotification = null;
    if (sellerId && targetSeller) {
      const sellerPhone = await resolveSellerPhoneFromAuth(adminClient, sellerId, targetSeller.phone || '');
      const siteOrigin = resolveSiteOrigin(req, env);
      const sellerDashUrl = `${siteOrigin}/seller_dashboard#requests`;
      const customReqLines = [
        '🔔 *طلب قطعة خاص جديد مُعيّن لك - سوق الأصلي*',
        existingRequest.car_details ? `السيارة: ${existingRequest.car_details}` : '',
        existingRequest.part_description ? `القطعة المطلوبة: ${existingRequest.part_description}` : '',
        existingRequest.vin ? `رقم الشاسيه (VIN): ${existingRequest.vin}` : '',
        '',
        'افتح لوحة التاجر للرد بتوفر القطعة والسعر:',
        sellerDashUrl
      ].filter(Boolean);
      const customReqMessage = customReqLines.join('\n');
      const toDigits = resolveWhatsAppRecipientDigits(sellerPhone);
      sellerWhatsAppUrl = toDigits
        ? `https://wa.me/${toDigits}?text=${encodeURIComponent(customReqMessage)}`
        : `https://wa.me/?text=${encodeURIComponent(customReqMessage)}`;

      whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
        sellerPhone,
        customMessage: customReqMessage,
        whatsappShareUrl: sellerWhatsAppUrl,
        event: 'seller_custom_request_assigned',
        order: {
          id: requestId,
          orderNumber: `REQ-${requestId.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
          partName: existingRequest.part_description || '',
          listingMake: existingRequest.car_details || ''
        },
        templateParams: [
          `REQ-${requestId.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
          existingRequest.part_description || 'قطعة غيار مطلوبة',
          existingRequest.car_details || 'غير محدد',
          'حسب الطلب',
          sellerDashUrl
        ]
      });
    }

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({
      request: updatedRequest,
      assignedSeller: targetSeller
        ? {
            id: targetSeller.id,
            storeName: targetSeller.store_name || '',
            sellerName: targetSeller.seller_name || ''
          }
        : null,
      ...(sellerId ? { sellerWhatsAppUrl, whatsappNotification } : {})
    });
  }));

  return router;
}

export function createAdminTeamRouter({
  logger,
  asyncHandler,
  ADMIN_EMAIL_REGEX,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  writeAdminAuditLog
}) {
  const router = express.Router();

  // POST /api/admin/team — super_admin only: grant or revoke admin access in public.admins + audit log
  router.post('/api/admin/team', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const action = String(req.body?.action || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();

    if (action !== 'add' && action !== 'remove') {
      res.status(400).json({ error: 'Action must be either "add" or "remove".' });
      return;
    }
    if (!ADMIN_EMAIL_REGEX.test(email) || email.length > 254) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (email === SUPER_ADMIN_EMAIL) {
      res.status(400).json({ error: 'The primary super administrator cannot be modified here.' });
      return;
    }

    if (action === 'add') {
      const { data: usersData, error: listErr } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (listErr) {
        res.status(500).json({ error: 'Failed to look up user accounts.' });
        return;
      }
      const matchedUser = (usersData?.users || []).find(
        u => String(u.email || '').trim().toLowerCase() === email
      );
      if (!matchedUser?.id) {
        res.status(404).json({
          error: 'No registered account found for that email. Ask the user to sign in once first.'
        });
        return;
      }

      const { data: inserted, error: upsertErr } = await adminClient
        .from('admins')
        .upsert(
          { user_id: matchedUser.id, email, role: 'admin' },
          { onConflict: 'user_id' }
        )
        .select('user_id, email, role, created_at')
        .single();

      if (upsertErr) {
        logger?.error?.(JSON.stringify({
          level: 'error',
          event: 'admin_team_grant_failed',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          userId: ctx.claims.uid,
          message: upsertErr.message || 'Upsert failed'
        }));
        res.status(500).json({ error: 'Failed to grant administrator privileges.' });
        return;
      }

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: ctx.claims.uid,
          adminEmail: ctx.access.email,
          action: 'admin.grant',
          targetType: 'admin',
          targetId: matchedUser.id,
          details: { email, role: 'admin' }
        },
        { logger }
      );

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        action: 'add',
        admin: {
          userId: inserted?.user_id || matchedUser.id,
          email: inserted?.email || email,
          role: inserted?.role || 'admin',
          createdAt: inserted?.created_at || new Date().toISOString()
        }
      });
      return;
    }

    // action === 'remove'
    const { data: existingRows, error: findErr } = await adminClient
      .from('admins')
      .select('user_id, email')
      .eq('email', email)
      .limit(1);

    if (findErr) {
      res.status(500).json({ error: 'Failed to query admin team.' });
      return;
    }
    const existing = existingRows?.[0];
    if (!existing) {
      res.status(404).json({ error: 'That email is not currently in the admin team.' });
      return;
    }

    const { error: deleteErr } = await adminClient
      .from('admins')
      .delete()
      .eq('user_id', existing.user_id);

    if (deleteErr) {
      res.status(500).json({ error: 'Failed to remove administrator.' });
      return;
    }

    await writeAdminAuditLog(
      adminClient,
      {
        adminId: ctx.claims.uid,
        adminEmail: ctx.access.email,
        action: 'admin.revoke',
        targetType: 'admin',
        targetId: existing.user_id,
        details: { email }
      },
      { logger }
    );

    if (req.timedOut || res.headersSent) return;
    res.status(200).json({ action: 'remove', email, userId: existing.user_id });
  }));

  return router;
}

export function createAdminReviewsRouter({
  logger,
  asyncHandler,
  ADMIN_UUID_REGEX,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  loadSellerRatings,
  updateSellerRatingModerationRecord,
  writeAdminAuditLog
}) {
  const router = express.Router();

  // GET /api/admin/reviews — Super Admin ONLY: list written customer reviews for moderation
  router.get('/api/admin/reviews', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const { rows: allRatings } = await loadSellerRatings(adminClient, {});
      const sellerIds = Array.from(new Set(allRatings.map(r => r.sellerId).filter(id => ADMIN_UUID_REGEX.test(id))));
      const sellerNameMap = new Map();
      if (sellerIds.length > 0) {
        const { data: sellers } = await adminClient
          .from('seller_profiles')
          .select('id, store_name, seller_name')
          .in('id', sellerIds);
        for (const s of sellers || []) {
          sellerNameMap.set(String(s.id), String(s.store_name || s.seller_name || '').trim());
        }
      }

      const writtenReviews = allRatings
        .filter(r => r.reviewText.length > 0 && r.reviewStatus !== 'none')
        .map(r => ({
          ...r,
          sellerName: sellerNameMap.get(r.sellerId) || r.sellerName || 'تاجر معتمد'
        }));

      const statusPriority = { pending: 0, approved: 1, rejected: 2 };
      writtenReviews.sort((a, b) => {
        const pa = statusPriority[a.reviewStatus] ?? 3;
        const pb = statusPriority[b.reviewStatus] ?? 3;
        if (pa !== pb) return pa - pb;
        return Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '');
      });

      const pendingCount = writtenReviews.filter(r => r.reviewStatus === 'pending').length;
      const approvedCount = writtenReviews.filter(r => r.reviewStatus === 'approved').length;
      const rejectedCount = writtenReviews.filter(r => r.reviewStatus === 'rejected').length;
      const overallSummary = computeRatingSummary(allRatings);

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        reviews: writtenReviews,
        counts: {
          all: writtenReviews.length,
          pending: pendingCount,
          approved: approvedCount,
          rejected: rejectedCount
        },
        ratingStats: {
          totalSellerRatings: overallSummary.count,
          averageSellerRating: overallSummary.average,
          totalWrittenReviews: writtenReviews.length,
          pendingReviews: pendingCount,
          approvedReviews: approvedCount,
          rejectedReviews: rejectedCount
        }
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_reviews_list_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        message: err?.message || 'Failed to load admin reviews'
      }));
      res.status(500).json({ error: 'Failed to load reviews for moderation.' });
    }
  }));

  // POST /api/admin/reviews/:ratingId/moderate — Super Admin ONLY: approve or reject written review
  router.post('/api/admin/reviews/:ratingId/moderate', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true, requireSuperAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const ratingId = String(req.params.ratingId || '').trim();
    if (!ADMIN_UUID_REGEX.test(ratingId)) {
      res.status(400).json({ error: 'Invalid review ID format.' });
      return;
    }

    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
      return;
    }

    const moderationNote = String(req.body?.moderationNote ?? req.body?.moderation_note ?? '')
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, MAX_MODERATION_NOTE_LENGTH);

    try {
      const { rows } = await loadSellerRatings(adminClient, { ratingId });
      const existing = rows[0] || null;
      if (!existing) {
        res.status(404).json({ error: 'Review record not found.' });
        return;
      }
      if (!existing.reviewText) {
        res.status(400).json({ error: 'This rating has no written review text to moderate.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { record: updated } = await updateSellerRatingModerationRecord(
        adminClient,
        ratingId,
        {
          reviewStatus: decision,
          moderatedBy: ctx.claims.uid,
          moderatedAt: nowIso,
          moderationNote,
          updatedAt: nowIso
        },
        existing,
        ctx
      );

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: ctx.claims.uid,
          adminEmail: ctx.access.email,
          action: decision === 'approved' ? 'review.approve' : 'review.reject',
          targetType: 'seller_review',
          targetId: ratingId,
          details: {
            orderId: existing.orderId,
            sellerId: existing.sellerId,
            rating: existing.rating,
            decision,
            moderationNote: moderationNote || null
          }
        },
        { logger }
      );

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        review: updated,
        message: decision === 'approved'
          ? 'Review approved and published to the seller profile.'
          : 'Review rejected and hidden from public view. Star rating remains counted.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_review_moderate_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        ratingId,
        message: err?.message || 'Moderation failed'
      }));
      res.status(500).json({ error: 'Failed to update review moderation status.' });
    }
  }));

  return router;
}

export function createAdminShippingOrdersRouter({
  logger,
  asyncHandler,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  hydrateFallbackOrderStore,
  normalizeOrderForApi,
  isMissingOrderShippingSchemaError,
  fallbackShippingOverridesMemory,
  fallbackGuestOrdersMemory,
  FALLBACK_ORDER_SHIPPING_TARGET,
  writeAdminAuditLog
}) {
  const router = express.Router();

  // GET /api/admin/shipping-orders — Admin Nationwide Orders & Shipping Monitor
  router.get('/api/admin/shipping-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const { guestOrders, shippingOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const [{ data: dbOrders, error: ordersErr }, { data: sellerProfiles }] = await Promise.all([
        adminClient
          .from('orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        adminClient
          .from('seller_profiles')
          .select('id, store_name, phone')
          .limit(1000)
      ]);

      if (ordersErr) {
        throw ordersErr;
      }

      const sellerMap = new Map();
      for (const sp of Array.isArray(sellerProfiles) ? sellerProfiles : []) {
        sellerMap.set(sp.id, sp);
      }

      const byId = new Map();
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        const sp = sellerMap.get(row.seller_id);
        byId.set(row.id, normalizeOrderForApi(row, {
          shippingOverride: shippingOverrides.get(row.id) || null,
          claimedBuyerId: orderClaims.get(row.id) || row.buyer_id || null,
          sellerPhone: sp?.phone || ''
        }));
      }

      for (const [orderId, record] of guestOrders.entries()) {
        if (byId.has(orderId)) continue;
        const sp = sellerMap.get(record.seller_id);
        byId.set(orderId, normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          claimedBuyerId: orderClaims.get(orderId) || record.buyer_id || null,
          sellerPhone: sp?.phone || record.seller_phone || ''
        }));
      }

      let merged = Array.from(byId.values()).sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        return tb - ta;
      });

      const summary = {
        total: merged.length,
        pending_confirmation: 0,
        ready_for_pickup: 0,
        in_transit: 0,
        delivered: 0,
        cancelled: 0
      };
      for (const order of merged) {
        if (summary[order.shippingStatus] !== undefined) {
          summary[order.shippingStatus] += 1;
        }
      }

      const statusFilter = String(req.query.shippingStatus || '').trim().toLowerCase();
      if (statusFilter && statusFilter !== 'all') {
        merged = merged.filter(o => o.shippingStatus === statusFilter);
      }

      const govFilter = String(req.query.governorate || '').trim();
      if (govFilter && govFilter !== 'all') {
        merged = merged.filter(o => o.governorate === govFilter);
      }

      const searchQuery = String(req.query.q || '').trim().toLowerCase();
      if (searchQuery) {
        merged = merged.filter(o => [
          o.orderNumber,
          o.partName,
          o.sellerName,
          o.sellerPhone,
          o.buyerName,
          o.buyerContact,
          o.governorate,
          o.trackingCode
        ].join(' ').toLowerCase().includes(searchQuery));
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ orders: merged, summary });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_shipping_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'Unable to load shipping orders right now.' });
    }
  }));

  // PATCH /api/admin/orders/:orderId/shipping — Admin updates shipping_status, tracking_code, monitoring_notes
  router.patch('/api/admin/orders/:orderId/shipping', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: true });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'Invalid order ID format.' });
      return;
    }

    const validation = validateShippingUpdatePayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const { guestOrders, shippingOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);
      const { data: dbOrder, error: lookupErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (lookupErr && !isMissingOrderShippingSchemaError(lookupErr)) {
        throw lookupErr;
      }

      const fallbackOrder = guestOrders.get(orderId) || null;
      const existingOrder = dbOrder || fallbackOrder;
      if (!existingOrder) {
        res.status(404).json({ error: 'Order record not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const prevOverride = shippingOverrides.get(orderId) || {};
      const nextShippingStatus = validation.value.shippingStatus !== undefined
        ? validation.value.shippingStatus
        : normalizeShippingStatus(prevOverride.shippingStatus ?? existingOrder.shipping_status, existingOrder.status);
      const nextTrackingCode = validation.value.trackingCode !== undefined
        ? validation.value.trackingCode
        : String(prevOverride.trackingCode ?? existingOrder.tracking_code ?? '').trim();
      const nextMonitoringNotes = validation.value.monitoringNotes !== undefined
        ? validation.value.monitoringNotes
        : String(prevOverride.monitoringNotes ?? existingOrder.monitoring_notes ?? '').trim();

      let updatedRow = existingOrder;
      let persistedInTable = false;

      if (dbOrder) {
        const patch = {
          shipping_status: nextShippingStatus,
          tracking_code: nextTrackingCode,
          monitoring_notes: nextMonitoringNotes,
          updated_at: nowIso
        };
        if (nextShippingStatus === 'delivered' && !dbOrder.delivered_at) {
          patch.delivered_at = nowIso;
        }

        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update(patch)
          .eq('id', orderId)
          .select('*')
          .single();

        if (!updateErr && updatedDb) {
          updatedRow = updatedDb;
          persistedInTable = true;
        } else if (updateErr && !isMissingOrderShippingSchemaError(updateErr)) {
          throw updateErr;
        }
      }

      if (!persistedInTable) {
        const override = {
          ...prevOverride,
          shippingStatus: nextShippingStatus,
          trackingCode: nextTrackingCode,
          monitoringNotes: nextMonitoringNotes,
          updatedAt: nowIso
        };
        fallbackShippingOverridesMemory.set(orderId, override);
        if (fallbackGuestOrdersMemory.has(orderId)) {
          fallbackGuestOrdersMemory.set(orderId, {
            ...fallbackGuestOrdersMemory.get(orderId),
            shipping_status: nextShippingStatus,
            tracking_code: nextTrackingCode,
            monitoring_notes: nextMonitoringNotes,
            updated_at: nowIso
          });
        }
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: ctx.claims.uid,
            adminEmail: ctx.access.email,
            action: 'order.shipping_update',
            targetType: FALLBACK_ORDER_SHIPPING_TARGET,
            targetId: orderId,
            details: override
          },
          { logger }
        );
      } else {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: ctx.claims.uid,
            adminEmail: ctx.access.email,
            action: 'order.shipping_update',
            targetType: 'order',
            targetId: orderId,
            details: {
              orderNumber: updatedRow.order_number || null,
              shippingStatus: nextShippingStatus,
              trackingCode: nextTrackingCode || null
            }
          },
          { logger }
        );
      }

      const normalized = normalizeOrderForApi(updatedRow, {
        shippingOverride: persistedInTable ? null : {
          shippingStatus: nextShippingStatus,
          trackingCode: nextTrackingCode,
          monitoringNotes: nextMonitoringNotes,
          updatedAt: nowIso
        },
        claimedBuyerId: orderClaims.get(orderId) || updatedRow.buyer_id || null
      });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ order: normalized });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'admin_order_shipping_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'Unable to update shipping monitoring details right now.' });
    }
  }));

  return router;
}
