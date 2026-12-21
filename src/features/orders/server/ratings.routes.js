import express from 'express';
import {
  computeRatingSummary,
  filterPublicSellerReviews,
  isOrderEligibleForRating,
  validateCustomerReviewText,
  validateRatingScore,
  validateSellerToBuyerRatingPayload
} from '../../../lib/ratings.js';

export function createRatingsRouter({
  env,
  logger,
  asyncHandler,
  ADMIN_UUID_REGEX,
  authenticateMarketplaceUser,
  getAdminClient,
  demoCheckoutEnabled,
  loadManualCheckoutSummaries,
  insertSellerRatingRecord,
  insertBuyerRatingRecord,
  loadSellerRatings,
  loadBuyerRatings,
  loadActiveSellerProfiles,
  loadPhotoResponseMinutes
}) {
  const router = express.Router();

  // POST /api/ratings/seller — Customer rates seller (automatic score) + optional written review (Super Admin moderated)
  router.post('/api/ratings/seller', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const orderId = String(req.body?.orderId || '').trim();
    if (!ADMIN_UUID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const scoreCheck = validateRatingScore(req.body?.rating);
    if (!scoreCheck.valid) {
      res.status(400).json({ error: scoreCheck.error });
      return;
    }

    const reviewCheck = validateCustomerReviewText(req.body?.reviewText ?? req.body?.review_text);
    if (!reviewCheck.valid) {
      res.status(400).json({ error: reviewCheck.error });
      return;
    }

    const { data: order, error: orderErr } = await ctx.adminClient
      .from('orders')
      .select('id, seller_id, buyer_id, part_name, seller_name, buyer_name, status')
      .eq('id', orderId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (orderErr) {
      res.status(500).json({ error: 'تعذر التحقق من بيانات الطلب.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    if (String(order.buyer_id || '') !== ctx.claims.uid) {
      res.status(403).json({ error: 'يمكن لصاحب الطلب فقط تقييم هذا التاجر.' });
      return;
    }
    let ratingEligible = isOrderEligibleForRating(order);
    if (!ratingEligible && demoCheckoutEnabled) {
      const manualMap = await loadManualCheckoutSummaries(ctx.adminClient, [order.id]);
      const manualSummary = manualMap.get(order.id) || null;
      if (manualSummary) {
        ratingEligible = isOrderEligibleForRating({ ...order, manualCheckout: manualSummary });
      }
    }
    if (!ratingEligible) {
      res.status(400).json({ error: 'لا يمكن تقييم التاجر إلا بعد الدفع أو اكتمال الطلب وتسليم القطعة.' });
      return;
    }
    if (!order.seller_id || !ADMIN_UUID_REGEX.test(String(order.seller_id))) {
      res.status(400).json({ error: 'بيانات التاجر المرتبطة بالطلب غير مكتملة.' });
      return;
    }

    let buyerDisplayName = String(order.buyer_name || '').trim();
    if (!buyerDisplayName) {
      try {
        const { data: buyerProfile } = await ctx.adminClient
          .from('buyer_profiles')
          .select('buyer_name')
          .eq('id', ctx.claims.uid)
          .maybeSingle();
        buyerDisplayName = String(buyerProfile?.buyer_name || '').trim();
      } catch {
        // Fallback name below
      }
    }

    const rowPayload = {
      order_id: order.id,
      seller_id: order.seller_id,
      buyer_id: ctx.claims.uid,
      buyer_name: buyerDisplayName || 'مشتري موثق',
      part_name: String(order.part_name || '').trim() || null,
      rating: scoreCheck.value,
      review_text: reviewCheck.hasReview ? reviewCheck.value : null,
      review_status: reviewCheck.hasReview ? 'pending' : 'none'
    };

    let insertResult;
    try {
      insertResult = await insertSellerRatingRecord(ctx.adminClient, rowPayload, ctx.claims.email || '');
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_rating_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        orderId,
        message: err?.message || 'Failed to save seller rating'
      }));
      res.status(500).json({ error: 'تعذر حفظ التقييم حالياً. يرجى المحاولة مرة أخرى.' });
      return;
    }

    if (req.timedOut || res.headersSent) return;
    if (insertResult.duplicate) {
      res.status(409).json({ error: 'لقد قمت بتقييم هذا الطلب مسبقاً.' });
      return;
    }

    let summary = computeRatingSummary([insertResult.record]);
    try {
      const { rows: sellerRatings } = await loadSellerRatings(ctx.adminClient, { sellerId: order.seller_id });
      summary = computeRatingSummary(sellerRatings);
    } catch {
      // Keep single-record summary fallback
    }

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      rating: insertResult.record,
      summary,
      message: reviewCheck.hasReview
        ? 'تم احتساب تقييمك للتاجر فوراً، ومراجعتك المكتوبة قيد مراجعة الإدارة قبل النشر.'
        : 'تم احتساب تقييمك للتاجر بنجاح.'
    });
  }));

  // POST /api/ratings/buyer — Seller rates customer (1-5 stars ONLY, no written review allowed)
  router.post('/api/ratings/buyer', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const orderId = String(req.body?.orderId || '').trim();
    if (!ADMIN_UUID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const validation = validateSellerToBuyerRatingPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const { data: order, error: orderErr } = await ctx.adminClient
      .from('orders')
      .select('id, seller_id, buyer_id, status')
      .eq('id', orderId)
      .maybeSingle();

    if (req.timedOut || res.headersSent) return;
    if (orderErr) {
      res.status(500).json({ error: 'تعذر التحقق من بيانات الطلب.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    if (String(order.seller_id || '') !== ctx.claims.uid) {
      res.status(403).json({ error: 'يمكن للتاجر صاحب الطلب فقط تقييم هذا المشتري.' });
      return;
    }
    if (!isOrderEligibleForRating(order)) {
      res.status(400).json({ error: 'لا يمكن تقييم المشتري إلا بعد اكتمال الطلب وتسليم القطعة.' });
      return;
    }
    if (!order.buyer_id || !ADMIN_UUID_REGEX.test(String(order.buyer_id))) {
      res.status(400).json({ error: 'لا يوجد حساب مشتري مسجل مرتبط بهذا الطلب لتقييمه.' });
      return;
    }

    const rowPayload = {
      order_id: order.id,
      buyer_id: order.buyer_id,
      seller_id: ctx.claims.uid,
      rating: validation.rating
    };

    let insertResult;
    try {
      insertResult = await insertBuyerRatingRecord(ctx.adminClient, rowPayload, ctx.claims.email || '');
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_rating_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: ctx.claims.uid,
        orderId,
        message: err?.message || 'Failed to save buyer rating'
      }));
      res.status(500).json({ error: 'تعذر حفظ تقييم المشتري حالياً.' });
      return;
    }

    if (req.timedOut || res.headersSent) return;
    if (insertResult.duplicate) {
      res.status(409).json({ error: 'لقد قمت بتقييم المشتري لهذا الطلب مسبقاً.' });
      return;
    }

    let summary = computeRatingSummary([insertResult.record]);
    try {
      const { rows: buyerRatings } = await loadBuyerRatings(ctx.adminClient, { buyerId: order.buyer_id });
      summary = computeRatingSummary(buyerRatings);
    } catch {
      // Keep single-record summary fallback
    }

    if (req.timedOut || res.headersSent) return;
    res.status(201).json({
      rating: insertResult.record,
      summary,
      message: 'تم تسجيل تقييم المشتري بنجاح.'
    });
  }));

  // GET /api/ratings/my-orders — Authenticated buyer or seller fetches their order rating states and summaries
  router.get('/api/ratings/my-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateMarketplaceUser(req, res);
    if (!ctx) return;

    const uid = ctx.claims.uid;
    try {
      const [
        asBuyerSellerRatings,
        asSellerSellerRatings,
        asBuyerBuyerRatings,
        asSellerBuyerRatings
      ] = await Promise.all([
        loadSellerRatings(ctx.adminClient, { buyerId: uid }),
        loadSellerRatings(ctx.adminClient, { sellerId: uid }),
        loadBuyerRatings(ctx.adminClient, { buyerId: uid }),
        loadBuyerRatings(ctx.adminClient, { sellerId: uid })
      ]);

      const sellerRatingsByOrderId = {};
      for (const row of asBuyerSellerRatings.rows) {
        sellerRatingsByOrderId[row.orderId] = row;
      }
      for (const row of asSellerSellerRatings.rows) {
        if (!sellerRatingsByOrderId[row.orderId]) {
          // For sellers viewing their received ratings, never expose unmoderated/rejected review text
          sellerRatingsByOrderId[row.orderId] = {
            ...row,
            reviewText: row.reviewStatus === 'approved' ? row.reviewText : ''
          };
        }
      }

      const buyerRatingsByOrderId = {};
      for (const row of [...asBuyerBuyerRatings.rows, ...asSellerBuyerRatings.rows]) {
        buyerRatingsByOrderId[row.orderId] = row;
      }

      // If caller has orders as a seller, include aggregate buyer scores for their customers
      const buyerSummariesById = {};
      try {
        const { data: sellerOrders } = await ctx.adminClient
          .from('orders')
          .select('buyer_id')
          .eq('seller_id', uid)
          .not('buyer_id', 'is', null)
          .limit(500);
        const uniqueBuyerIds = Array.from(new Set(
          (sellerOrders || []).map(o => String(o?.buyer_id || '').trim()).filter(id => ADMIN_UUID_REGEX.test(id))
        ));
        if (uniqueBuyerIds.length > 0) {
          const { rows: allBuyerRatings } = await loadBuyerRatings(ctx.adminClient, {});
          const grouped = new Map();
          for (const br of allBuyerRatings) {
            if (!uniqueBuyerIds.includes(br.buyerId)) continue;
            if (!grouped.has(br.buyerId)) grouped.set(br.buyerId, []);
            grouped.get(br.buyerId).push(br);
          }
          for (const bId of uniqueBuyerIds) {
            const list = grouped.get(bId) || [];
            if (list.length > 0) {
              buyerSummariesById[bId] = computeRatingSummary(list);
            }
          }
        }
      } catch {
        // Non-fatal: buyer summaries are optional enrichment
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        sellerRatingsByOrderId,
        buyerRatingsByOrderId,
        mySellerRatingSummary: computeRatingSummary(asSellerSellerRatings.rows),
        myBuyerRatingSummary: computeRatingSummary(asBuyerBuyerRatings.rows),
        buyerSummariesById
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'ratings_my_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        userId: uid,
        message: err?.message || 'Failed to load order ratings'
      }));
      res.status(500).json({ error: 'تعذر تحميل التقييمات.' });
    }
  }));

  // GET /api/sellers/:sellerId/reviews — Public automatic star score + Super-Admin-approved written reviews
  router.get('/api/sellers/:sellerId/reviews', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sellerId = String(req.params.sellerId || '').trim();
    if (!ADMIN_UUID_REGEX.test(sellerId)) {
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary([]),
        reviews: []
      });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary([]),
        reviews: []
      });
      return;
    }

    try {
      const [{ rows }, profiles] = await Promise.all([
        loadSellerRatings(adminClient, { sellerId }),
        loadActiveSellerProfiles(adminClient, { sellerId })
      ]);
      const photoResponseMinutes = profiles.length ? await loadPhotoResponseMinutes(adminClient, sellerId) : null;
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        sellerId,
        summary: computeRatingSummary(rows),
        reviews: filterPublicSellerReviews(rows),
        photoResponseMinutes
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_public_reviews_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        message: err?.message || 'Failed to load seller reviews'
      }));
      res.status(500).json({ error: 'تعذر تحميل تقييمات التاجر.' });
    }
  }));

  return router;
}
