import express from 'express';
import crypto from 'node:crypto';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_FILE_BYTES } from '../../../../limits-and-guards.js';
import { isListingEngineCCSensitive } from '../../../../product-categories.js';
import { generateOrderNumber } from '../../../../order-number.js';
import { normalizeEngineCC } from '../../../data/engineDisplacements.js';
import { isTradeAccount, resolveListingPrice } from '../../seller/workshop-trade.js';
import {
  isValidUuid,
  normalizeEgyptianPhone,
  resolveGovernorate,
  validateGuestOrderPayload,
  validateLeadPayload
} from '../../../lib/order-leads-shipping.js';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_INSPECTION_PHOTOS,
  MAX_INSPECTION_VIDEO_BYTES,
  buildBuyerProofWhatsAppShareUrl,
  buildWorkerWhatsAppShareUrl,
  normalizeVisualStatus
} from '../../../lib/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken
} from './order-proof-tokens.js';

export function createOrderRequestsAndLeadsRouter({
  env,
  logger,
  asyncHandler,
  isAllowedRequestOrigin,
  getAdminClient,
  tryAuthenticateOptionalUser,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  orderIdempotencyCache,
  ORDER_IDEMPOTENCY_TTL_MS,
  resolveSellerPhoneFromAuth,
  isDirectCheckoutListing,
  isMissingVisualProofColumnsError,
  isMissingOrderShippingSchemaError,
  resolveDirectCheckoutPackageSize,
  normalizeOrderForApi,
  buildSellerQuoteLinkBundle,
  dispatchSellerWhatsAppIfConfigured,
  fallbackShippingOverridesMemory,
  fallbackGuestOrdersMemory,
  fallbackSellerLeadsMemory,
  FALLBACK_ORDER_SHIPPING_TARGET,
  FALLBACK_GUEST_ORDER_TARGET,
  FALLBACK_SELLER_LEAD_TARGET,
  writeAdminAuditLog,
  claimGuestOrdersForVerifiedBuyer,
  hydrateFallbackOrderStore,
  loadBuyerOrderEnrichmentMap,
  demoCheckoutEnabled,
  loadManualCheckoutSummaries
}) {
  const router = express.Router();

  // POST /api/orders/request — Zero-login (or authenticated buyer) purchase order request
  router.post('/api/orders/request', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const validation = validateGuestOrderPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }
    if (!adminClient) {
      res.status(503).json({ error: 'خدمة تسجيل الطلبات غير مهيأة حاليًا.' });
      return;
    }

    const claims = await tryAuthenticateOptionalUser(req);
    const verifiedBuyerId = claims?.uid || null;
    if (!verifiedBuyerId) {
      res.status(401).json({ error: 'يجب تسجيل الدخول بحساب المشتري لإرسال طلب الشراء ومعاينة الصور.' });
      return;
    }
    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    const payload = validation.value;

    if (idempotencyKey && verifiedBuyerId) {
      const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
      const cached = orderIdempotencyCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.status(201).json(cached.response);
        return;
      }
    }

    try {
      const { data: listing, error: listingErr } = await adminClient
        .from('listings')
        .select('*')
        .eq('id', payload.listingId)
        .maybeSingle();

      if (listingErr) {
        throw listingErr;
      }
      if (!listing) {
        res.status(404).json({ error: 'القطعة المطلوبة غير موجودة أو تم حذفها.' });
        return;
      }
      if (String(listing.status || '').toLowerCase() !== 'approved' || listing.is_available === false) {
        res.status(400).json({ error: 'هذه القطعة غير متاحة للطلب حاليًا.' });
        return;
      }
      if (listing.track_inventory) {
        const qty = Number(listing.quantity ?? 0);
        const reserved = Number(listing.reserved_quantity ?? 0);
        if (Math.max(0, qty - reserved) < payload.quantity) {
          res.status(400).json({ error: 'الكمية المطلوبة غير متوفرة حاليًا في مخزون التاجر.' });
          return;
        }
      }

      if (verifiedBuyerId && String(listing.seller_id) === String(verifiedBuyerId)) {
        res.status(400).json({ error: 'لا يمكنك إرسال طلب شراء على قطعة مملوكة لحسابك.' });
        return;
      }

      const listingNormCC = normalizeEngineCC(listing.engine_cc ?? listing.engineCC ?? '');
      const listingSpecificCC = listingNormCC && listingNormCC !== 'all' ? listingNormCC : null;
      const effectiveEngineCC = payload.engineCC || listingSpecificCC || null;
      if (isListingEngineCCSensitive(listing) && !effectiveEngineCC) {
        res.status(400).json({ error: 'هذه القطعة تتأثر بسعة المحرك — يرجى تحديد سعة محرك سيارتك (CC) قبل إتمام الطلب.' });
        return;
      }

      // Check seller profile verification & suspension status
      const { data: sellerProfile } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, phone, is_verified, is_suspended')
        .eq('id', listing.seller_id)
        .maybeSingle();

      if (sellerProfile && (sellerProfile.is_suspended || sellerProfile.is_verified === false)) {
        res.status(403).json({ error: 'حساب هذا التاجر غير متاح حاليًا لاستقبال الطلبات.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderNumber = generateOrderNumber(listing.seller_id);
      const sellerName = String(listing.seller_name || sellerProfile?.store_name || 'تاجر معتمد').trim();
      const sellerPhone = await resolveSellerPhoneFromAuth(
        adminClient,
        listing.seller_id,
        String(listing.seller_contact || sellerProfile?.phone || '').trim()
      );

      // Trade pricing: only workshop/trader buyer accounts, never own listing.
      let buyerAccountType = 'buyer';
      let tradePriceValue = null;
      try {
        const { data: buyerProfileRow } = await adminClient
          .from('buyer_profiles').select('account_type').eq('id', verifiedBuyerId).maybeSingle();
        buyerAccountType = String(buyerProfileRow?.account_type || 'buyer');
        if (isTradeAccount(buyerAccountType)) {
          const { data: tradeRow } = await adminClient
            .from('listing_trade_prices').select('trade_price')
            .eq('listing_id', listing.id).maybeSingle();
          tradePriceValue = tradeRow?.trade_price ?? null;
        }
      } catch {
        // Pre-migration 038: retail pricing exactly as before.
        buyerAccountType = 'buyer';
        tradePriceValue = null;
      }
      const resolvedPrice = resolveListingPrice(
        { price: listing.price, tradePrice: tradePriceValue, sellerId: listing.seller_id },
        { accountType: buyerAccountType, buyerId: verifiedBuyerId }
      );
      const hasUnitPrice = (Number(resolvedPrice.price || 0) || 0) > 0;
      const directCheckout = hasUnitPrice && isDirectCheckoutListing(listing);
      const fullInsertRow = {
        order_number: orderNumber,
        listing_id: listing.id,
        seller_id: listing.seller_id,
        buyer_id: verifiedBuyerId,
        part_name: String(listing.part_name || 'قطعة غيار أصلية').slice(0, 200),
        part_number: '',
        listing_make: String(listing.make || '').slice(0, 100),
        listing_model: String(listing.model || '').slice(0, 100),
        listing_year: String(listing.year || '').slice(0, 40),
        listing_engine_cc: effectiveEngineCC,
        listing_price: Number(resolvedPrice.price || 0) || 0,
        price_type: resolvedPrice.priceType,
        cart_group_id: payload.cartGroupId || null,
        seller_name: sellerName.slice(0, 200),
        quantity: payload.quantity,
        buyer_name: payload.buyerName,
        buyer_contact: payload.buyerContact,
        buyer_phone_normalized: payload.buyerPhoneNormalized,
        governorate: payload.governorate,
        address_notes: payload.addressNotes,
        status: directCheckout ? 'accepted' : 'pending',
        shipping_status: directCheckout ? 'ready_for_pickup' : 'pending_confirmation',
        tracking_code: '',
        monitoring_notes: '',
        visual_status: directCheckout ? 'buyer_approved' : 'awaiting_capture',
        inspection_photos: [],
        inspection_video_url: '',
        worker_name: '',
        stock_reserved: false,
        ...(directCheckout ? { buyer_decision_at: nowIso } : {})
      };

      let { data: insertedOrder, error: insertErr } = await adminClient
        .from('orders')
        .insert(fullInsertRow)
        .select('*')
        .single();

      // If migration 038 (price_type/cart_group_id) is pending, retry without them
      if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204')
        && /price_type|cart_group_id/.test(String(insertErr.message || '').toLowerCase())) {
        const { price_type: _omitPt, cart_group_id: _omitCg, ...rowWithoutWorkshop } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutWorkshop)
          .select('*')
          .single());
        if (!insertErr && insertedOrder) {
          insertedOrder.price_type = fullInsertRow.price_type;
          insertedOrder.cart_group_id = fullInsertRow.cart_group_id;
        }
      }

      // If migration 022 (visual proof columns) is pending, retry cleanly without visual proof columns
      if (insertErr && isMissingVisualProofColumnsError(insertErr)) {
        const {
          visual_status: _omitVs,
          inspection_photos: _omitIp,
          inspection_video_url: _omitIv,
          worker_name: _omitWn,
          ...rowWithoutVisual
        } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutVisual)
          .select('*')
          .single());
      }

      // If only migration 021 (listing_engine_cc) is pending, retry cleanly without listing_engine_cc
      if (insertErr && (insertErr.code === '42703' || insertErr.code === 'PGRST204') && String(insertErr.message || '').toLowerCase().includes('listing_engine_cc')) {
        const {
          listing_engine_cc: _omitCC,
          visual_status: _omitVs2,
          inspection_photos: _omitIp2,
          inspection_video_url: _omitIv2,
          worker_name: _omitWn2,
          ...rowWithoutEngineCC
        } = fullInsertRow;
        ({ data: insertedOrder, error: insertErr } = await adminClient
          .from('orders')
          .insert(rowWithoutEngineCC)
          .select('*')
          .single());
        if (!insertErr && insertedOrder && fullInsertRow.listing_engine_cc) {
          insertedOrder.listing_engine_cc = fullInsertRow.listing_engine_cc;
        }
      }

      if (!insertErr && insertedOrder) {
        if (directCheckout) {
          const packageSize = await resolveDirectCheckoutPackageSize(adminClient, payload.governorate);
          try {
            const { error: initErr } = await adminClient.rpc('demo_init_direct_checkout', {
              p_order_id: insertedOrder.id,
              p_package_size: packageSize,
              p_reserve_stock: Boolean(listing.track_inventory)
            });
            if (initErr) {
              logger?.warn?.(`demo_init_direct_checkout warning: ${initErr.message || initErr}`);
            } else if (listing.track_inventory) {
              insertedOrder.stock_reserved = true;
            }
          } catch (initCatchErr) {
            logger?.warn?.(`demo_init_direct_checkout error: ${initCatchErr?.message || initCatchErr}`);
          }
        }
        const normalizedOrder = normalizeOrderForApi(insertedOrder, {
          sellerPhone,
          listingPosition: String(listing.position || '').trim(),
          directCheckout
        });
        const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedOrder, { sellerPhone });
        const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
          sellerPhone,
          order: normalizedOrder,
          quoteUrl: sellerQuoteUrl,
          whatsappShareUrl: sellerWhatsAppUrl
        });
        const orderResponse = {
          order: normalizedOrder,
          sellerQuoteUrl,
          sellerWhatsAppUrl,
          whatsappNotification,
          ...(directCheckout ? { proofUrl: `/order_proof?orderId=${encodeURIComponent(insertedOrder.id)}` } : {})
        };
        if (idempotencyKey && verifiedBuyerId) {
          const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
          orderIdempotencyCache.set(cacheKey, {
            response: orderResponse,
            expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
          });
        }
        res.status(201).json(orderResponse);
        return;
      }

      if (!isMissingOrderShippingSchemaError(insertErr)) {
        throw insertErr;
      }

      // Graceful compatibility when migration 020 has not yet been applied in remote DB
      if (verifiedBuyerId) {
        const legacyInsertRow = {
          order_number: orderNumber,
          listing_id: listing.id,
          seller_id: listing.seller_id,
          buyer_id: verifiedBuyerId,
          part_name: fullInsertRow.part_name,
          part_number: fullInsertRow.part_number,
          listing_make: fullInsertRow.listing_make,
          listing_model: fullInsertRow.listing_model,
          listing_year: fullInsertRow.listing_year,
          listing_price: fullInsertRow.listing_price,
          seller_name: fullInsertRow.seller_name,
          quantity: fullInsertRow.quantity,
          buyer_name: fullInsertRow.buyer_name,
          buyer_contact: fullInsertRow.buyer_contact,
          status: 'pending',
          stock_reserved: false
        };
        const { data: legacyOrder, error: legacyErr } = await adminClient
          .from('orders')
          .insert(legacyInsertRow)
          .select('*')
          .single();

        if (!legacyErr && legacyOrder) {
          const override = {
            governorate: payload.governorate,
            addressNotes: payload.addressNotes,
            shippingStatus: 'pending_confirmation',
            trackingCode: '',
            monitoringNotes: '',
            updatedAt: nowIso
          };
          fallbackShippingOverridesMemory.set(legacyOrder.id, override);
          await writeAdminAuditLog(
            adminClient,
            {
              adminId: verifiedBuyerId,
              adminEmail: String(claims?.email || 'buyer@souqalasli.com'),
              action: 'order.shipping_meta',
              targetType: FALLBACK_ORDER_SHIPPING_TARGET,
              targetId: legacyOrder.id,
              details: override
            },
            { logger }
          );
          const normalizedLegacy = normalizeOrderForApi(legacyOrder, { shippingOverride: override, sellerPhone });
          const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedLegacy, { sellerPhone });
          const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
            sellerPhone,
            order: normalizedLegacy,
            quoteUrl: sellerQuoteUrl,
            whatsappShareUrl: sellerWhatsAppUrl
          });
          const legacyResponse = {
            order: normalizedLegacy,
            sellerQuoteUrl,
            sellerWhatsAppUrl,
            whatsappNotification
          };
          res.status(201).json(legacyResponse);
          if (idempotencyKey && verifiedBuyerId) {
            const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
            orderIdempotencyCache.set(cacheKey, {
              response: legacyResponse,
              expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
            });
          }
          return;
        }
      }

      // Guest order fallback persistence
      const fallbackId = crypto.randomUUID();
      const fallbackRecord = {
        ...fullInsertRow,
        id: fallbackId,
        seller_phone: sellerPhone,
        created_at: nowIso,
        updated_at: nowIso
      };
      fallbackGuestOrdersMemory.set(fallbackId, fallbackRecord);

      await writeAdminAuditLog(
        adminClient,
        {
          adminId: listing.seller_id,
          adminEmail: 'guest-order@souqalasli.com',
          action: 'order.guest_create',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: fallbackId,
          details: fallbackRecord
        },
        { logger }
      );

      const normalizedFallback = normalizeOrderForApi(fallbackRecord, { sellerPhone });
      const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedFallback, { sellerPhone });
      const whatsappNotification = await dispatchSellerWhatsAppIfConfigured({
        sellerPhone,
        order: normalizedFallback,
        quoteUrl: sellerQuoteUrl,
        whatsappShareUrl: sellerWhatsAppUrl
      });
      const fallbackResponse = {
        order: normalizedFallback,
        sellerQuoteUrl,
        sellerWhatsAppUrl,
        whatsappNotification
      };
      res.status(201).json(fallbackResponse);
      if (idempotencyKey && verifiedBuyerId) {
        const cacheKey = `${verifiedBuyerId}:${idempotencyKey}`;
        orderIdempotencyCache.set(cacheKey, {
          response: fallbackResponse,
          expiresAt: Date.now() + ORDER_IDEMPOTENCY_TTL_MS
        });
      }
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_request_create_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تسجيل طلب الشراء حاليًا. يرجى المحاولة مرة أخرى.' });
    }
  }));

  // POST /api/leads — Non-blocking silent lead tracking (WhatsApp & Direct Call)
  router.post('/api/leads', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }

    const validation = validateLeadPayload(req.body || {});
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    const optionalClaims = await tryAuthenticateOptionalUser(req);
    const leadId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const record = {
      id: leadId,
      seller_id: validation.value.sellerId,
      product_id: validation.value.productId,
      part_name: validation.value.partName,
      lead_type: validation.value.leadType,
      buyer_id: optionalClaims?.uid || null,
      created_at: nowIso
    };

    if (adminClient) {
      try {
        const { error: insertErr } = await adminClient
          .from('seller_leads')
          .insert({
            seller_id: record.seller_id,
            product_id: record.product_id,
            part_name: record.part_name,
            lead_type: record.lead_type,
            buyer_id: record.buyer_id
          });

        if (insertErr) {
          if (isMissingOrderShippingSchemaError(insertErr)) {
            fallbackSellerLeadsMemory.push(record);
            if (fallbackSellerLeadsMemory.length > 2000) fallbackSellerLeadsMemory.shift();
            await writeAdminAuditLog(
              adminClient,
              {
                adminId: record.seller_id,
                adminEmail: 'lead-tracker@souqalasli.com',
                action: `lead.${record.lead_type}`,
                targetType: FALLBACK_SELLER_LEAD_TARGET,
                targetId: leadId,
                details: record
              },
              { logger }
            );
          } else {
            logger?.warn?.(JSON.stringify({
              level: 'warn',
              event: 'seller_lead_insert_warn',
              error: insertErr.message
            }));
          }
        }
      } catch {
        fallbackSellerLeadsMemory.push(record);
      }
    } else {
      fallbackSellerLeadsMemory.push(record);
    }

    res.status(202).json({ ok: true, leadType: record.lead_type });
  }));

  // POST /api/buyer/claim-guest-orders — Links any prior guest orders matching the buyer's verified phone
  router.post('/api/buyer/claim-guest-orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const result = await claimGuestOrdersForVerifiedBuyer(ctx.claims, adminClient);
      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        claimedCount: result.claimedCount,
        verifiedPhone: result.verifiedPhones[0] || ''
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_claim_guest_orders_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر ربط طلباتك السابقة حاليًا.' });
    }
  }));

  // GET /api/buyer/orders — Auto-claims matching guest orders & returns buyer's full order history
  router.get('/api/buyer/orders', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    try {
      const claimResult = await claimGuestOrdersForVerifiedBuyer(ctx.claims, adminClient);
      const { guestOrders, shippingOverrides, visualOverrides, orderClaims } = await hydrateFallbackOrderStore(adminClient);

      const { data: dbOrders, error: dbErr } = await adminClient
        .from('orders')
        .select('*')
        .eq('buyer_id', ctx.claims.uid)
        .order('created_at', { ascending: false })
        .limit(500);

      if (dbErr) {
        throw dbErr;
      }

      const byId = new Map();
      for (const row of Array.isArray(dbOrders) ? dbOrders : []) {
        byId.set(row.id, normalizeOrderForApi(row, {
          shippingOverride: shippingOverrides.get(row.id) || null,
          visualOverride: visualOverrides.get(row.id) || null
        }));
      }

      for (const [orderId, record] of guestOrders.entries()) {
        const ownerId = orderClaims.get(orderId) || record.buyer_id || record.buyerId || null;
        if (String(ownerId || '') !== String(ctx.claims.uid)) continue;
        if (byId.has(orderId)) continue;
        byId.set(orderId, normalizeOrderForApi(record, {
          shippingOverride: shippingOverrides.get(orderId) || null,
          visualOverride: visualOverrides.get(orderId) || null,
          claimedBuyerId: ctx.claims.uid
        }));
      }

      const merged = Array.from(byId.values()).sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        return tb - ta;
      });
      const enrichmentMap = await loadBuyerOrderEnrichmentMap(adminClient, merged);
      merged.forEach(order => {
        const meta = enrichmentMap.get(order.id);
        if (!meta) return;
        order.directCheckout = Boolean(meta.directCheckout);
        order.listingPartType = meta.listingPartType;
        order.listingCondition = meta.listingCondition;
        order.listingCategory = meta.listingCategory;
        order.isConsumable = Boolean(meta.isConsumable);
        if (meta.sellerPhone && !order.sellerPhone) {
          order.sellerPhone = meta.sellerPhone;
        }
      });
      if (demoCheckoutEnabled) {
        const manualCheckout = await loadManualCheckoutSummaries(adminClient, merged.map(order => order.id));
        merged.forEach(order => { order.manualCheckout = manualCheckout.get(order.id) || null; });
      }

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({
        orders: merged,
        claimedCount: claimResult.claimedCount
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'buyer_orders_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل طلبات الشراء حاليًا.' });
    }
  }));

  return router;
}

export function createSellerOrdersRouter({
  env,
  logger,
  asyncHandler,
  isAllowedRequestOrigin,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  resolveSellerPhoneFromAuth,
  isMissingOrderShippingSchemaError,
  writeAdminAuditLog,
  normalizeOrderForApi,
  fallbackGuestOrdersMemory,
  fallbackShippingOverridesMemory,
  FALLBACK_GUEST_ORDER_TARGET,
  FALLBACK_ORDER_SHIPPING_TARGET,
  findOrderWithVisualContext,
  rotateCaptureTokenVersion,
  effectiveCaptureTokenVersion,
  resolveSiteOrigin,
  buildSellerQuoteLinkBundle,
  demoCheckoutEnabled,
  demoCheckoutState,
  mediaStorageConfig,
  persistOrderVisualProofUpdate,
  buildOrderProofSafePayload
}) {
  const router = express.Router();

  // POST /api/seller/orders — Seller creates a manual order or saves a scanned handwritten sales order
  router.post('/api/seller/orders', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const sellerId = ctx.claims.uid;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const source = String(body.source || 'manual').trim().toLowerCase() === 'handwritten_sheet'
      ? 'handwritten_sheet'
      : 'manual';

    const rawListingId = String(body.listingId || '').trim();
    if (rawListingId && !isValidUuid(rawListingId)) {
      res.status(400).json({ error: 'معرّف القطعة غير صالح.' });
      return;
    }

    const rawPartName = String(body.partName || '').trim().slice(0, 200);
    const rawPartNumber = '';
    const rawMake = String(body.listingMake || body.make || '').trim().slice(0, 100);
    const rawModel = String(body.listingModel || body.model || '').trim().slice(0, 100);
    const rawYear = String(body.listingYear || body.year || '').trim().slice(0, 40);
    const rawEngineCC = normalizeEngineCC(body.listingEngineCC || body.engineCC || body.engine_cc || '') || null;
    const rawQuantity = Number(body.quantity ?? 1);
    const quantity = Number.isFinite(rawQuantity) ? Math.round(rawQuantity) : 0;
    if (quantity < 1 || quantity > 1000) {
      res.status(400).json({ error: 'الكمية يجب أن تكون رقمًا صحيحًا بين 1 و 1000.' });
      return;
    }

    const rawPrice = body.listingPrice ?? body.price ?? 0;
    const listingPrice = rawPrice === '' || rawPrice === null || rawPrice === undefined ? 0 : Number(rawPrice);
    if (!Number.isFinite(listingPrice) || listingPrice < 0 || listingPrice > 100000000) {
      res.status(400).json({ error: 'السعر غير صالح.' });
      return;
    }

    const buyerName = String(body.buyerName || '').trim().slice(0, 120)
      || (source === 'handwritten_sheet' ? 'عميل فاتورة ورقية' : '');
    if (!buyerName || buyerName.length < 2) {
      res.status(400).json({ error: 'يرجى كتابة اسم المشتري.' });
      return;
    }

    const rawBuyerContact = String(body.buyerContact || body.buyerPhone || '').trim().slice(0, 30);
    const buyerPhoneNormalized = normalizeEgyptianPhone(rawBuyerContact);
    const buyerDigits = buyerPhoneNormalized.replace(/\D/g, '');
    if (source !== 'handwritten_sheet' && (buyerDigits.length < 7 || buyerDigits.length > 20)) {
      res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح للمشتري.' });
      return;
    }
    if (rawBuyerContact && (buyerDigits.length < 7 || buyerDigits.length > 20)) {
      res.status(400).json({ error: 'رقم هاتف المشتري غير صالح.' });
      return;
    }

    const governorateRaw = String(body.governorate || '').trim().slice(0, 80);
    const governorateObj = governorateRaw ? resolveGovernorate(governorateRaw) : null;
    const governorate = governorateObj ? governorateObj.ar : governorateRaw;
    const addressNotes = String(body.addressNotes || '').trim().slice(0, 500);
    const monitoringNotes = String(body.monitoringNotes || body.notes || '').trim().slice(0, 1000);
    const requestedStatusRaw = String(body.status || 'pending').trim().toLowerCase();
    const allowedManualStatuses = new Set(['pending', 'accepted', 'delivered']);
    if (!allowedManualStatuses.has(requestedStatusRaw)) {
      res.status(400).json({ error: 'حالة الطلب المبدئية غير صالحة.' });
      return;
    }

    const customOrderNumber = String(body.orderNumber || '').trim().replace(/\s+/g, '-').slice(0, 40);

    try {
      let ownedListing = null;
      if (rawListingId) {
        const { data: listingRow, error: listingErr } = await adminClient
          .from('listings')
          .select('*')
          .eq('id', rawListingId)
          .maybeSingle();
        if (listingErr) throw listingErr;
        if (!listingRow) {
          res.status(404).json({ error: 'القطعة المختارة غير موجودة.' });
          return;
        }
        if (String(listingRow.seller_id || '') !== String(sellerId)) {
          res.status(403).json({ error: 'غير مصرح لك بإنشاء طلب على قطعة لا تخص متجرك.' });
          return;
        }
        ownedListing = listingRow;
      }

      const partName = rawPartName || String(ownedListing?.part_name || '').trim();
      if (!partName) {
        res.status(400).json({ error: 'يرجى كتابة اسم القطعة المطلوبة.' });
        return;
      }

      const { data: sellerProfile } = await adminClient
        .from('seller_profiles')
        .select('id, store_name, phone, is_suspended')
        .eq('id', sellerId)
        .maybeSingle();

      if (sellerProfile?.is_suspended) {
        res.status(403).json({ error: 'حساب هذا التاجر موقوف مؤقتًا عن إنشاء الطلبات.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderNumber = customOrderNumber || generateOrderNumber(sellerId);
      const sellerName = String(sellerProfile?.store_name || ownedListing?.seller_name || 'متجر التاجر').trim().slice(0, 200);
      const sellerPhone = await resolveSellerPhoneFromAuth(
        adminClient,
        sellerId,
        String(sellerProfile?.phone || ownedListing?.seller_contact || '').trim()
      );

      const finalMake = rawMake || String(ownedListing?.make || '').trim();
      const finalModel = rawModel || String(ownedListing?.model || '').trim();
      const finalYear = rawYear || String(ownedListing?.year || '').trim();
      const finalPartNumber = '';
      const finalPrice = listingPrice > 0 ? listingPrice : (Number(ownedListing?.price || 0) || 0);
      const finalEngineCC = rawEngineCC || normalizeEngineCC(ownedListing?.engine_cc ?? '') || null;

      const shippingStatus = requestedStatusRaw === 'delivered'
        ? 'delivered'
        : requestedStatusRaw === 'accepted'
          ? 'ready_for_pickup'
          : 'pending_confirmation';

      let insertedOrder = null;
      const canInsertIntoOrdersTable = Boolean(ownedListing && rawBuyerContact && buyerDigits.length >= 7);
      if (canInsertIntoOrdersTable) {
        const dbRow = {
          order_number: orderNumber,
          listing_id: ownedListing.id,
          seller_id: sellerId,
          buyer_id: null,
          part_name: partName.slice(0, 200),
          part_number: finalPartNumber.slice(0, 100),
          listing_make: finalMake.slice(0, 100),
          listing_model: finalModel.slice(0, 100),
          listing_year: finalYear.slice(0, 40),
          listing_engine_cc: finalEngineCC,
          listing_price: finalPrice,
          seller_name: sellerName,
          quantity,
          buyer_name: buyerName,
          buyer_contact: rawBuyerContact,
          buyer_phone_normalized: buyerPhoneNormalized,
          governorate,
          address_notes: addressNotes,
          status: requestedStatusRaw,
          shipping_status: shippingStatus,
          tracking_code: '',
          monitoring_notes: monitoringNotes,
          visual_status: 'awaiting_capture',
          inspection_photos: [],
          inspection_video_url: '',
          worker_name: '',
          stock_reserved: false,
          ...(requestedStatusRaw === 'delivered' ? { delivered_at: nowIso } : {})
        };

        const { data: createdRow, error: insertErr } = await adminClient
          .from('orders')
          .insert(dbRow)
          .select('*')
          .single();

        if (!insertErr && createdRow) {
          insertedOrder = createdRow;
        } else if (insertErr && !isMissingOrderShippingSchemaError(insertErr)) {
          throw insertErr;
        }
      }

      if (insertedOrder) {
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(sellerId),
            adminEmail: String(ctx.access?.email || ''),
            action: 'order.seller_created',
            targetType: 'order',
            targetId: insertedOrder.id,
            details: {
              source,
              orderNumber: insertedOrder.order_number,
              listingId: insertedOrder.listing_id
            }
          },
          { logger }
        );

        const normalized = normalizeOrderForApi(insertedOrder, {
          sellerPhone,
          listingPosition: String(ownedListing?.position || '').trim()
        });
        res.status(201).json({ order: normalized, storedInOrdersTable: true });
        return;
      }

      const fallbackId = crypto.randomUUID();
      const fallbackRecord = {
        id: fallbackId,
        order_number: orderNumber,
        listing_id: ownedListing ? ownedListing.id : '',
        seller_id: sellerId,
        buyer_id: null,
        part_name: partName.slice(0, 200),
        part_number: finalPartNumber.slice(0, 100),
        listing_make: finalMake.slice(0, 100),
        listing_model: finalModel.slice(0, 100),
        listing_year: finalYear.slice(0, 40),
        listing_engine_cc: finalEngineCC,
        listing_position: String(ownedListing?.position || '').trim(),
        listing_price: finalPrice,
        seller_name: sellerName,
        seller_phone: sellerPhone,
        quantity,
        buyer_name: buyerName,
        buyer_contact: rawBuyerContact || '',
        buyer_phone_normalized: buyerPhoneNormalized || '',
        governorate,
        address_notes: addressNotes,
        status: requestedStatusRaw,
        shipping_status: shippingStatus,
        tracking_code: '',
        monitoring_notes: monitoringNotes,
        visual_status: 'awaiting_capture',
        inspection_photos: [],
        inspection_video_url: '',
        worker_name: '',
        stock_reserved: false,
        manual_order_source: source,
        ...(requestedStatusRaw === 'delivered' ? { delivered_at: nowIso } : {}),
        created_at: nowIso,
        updated_at: nowIso
      };

      fallbackGuestOrdersMemory.set(fallbackId, fallbackRecord);
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: String(sellerId),
          adminEmail: String(ctx.access?.email || ''),
          action: source === 'handwritten_sheet' ? 'order.handwritten_imported' : 'order.manual_created',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: fallbackId,
          details: fallbackRecord
        },
        { logger }
      );

      const normalizedFallback = normalizeOrderForApi(fallbackRecord, {
        sellerPhone,
        listingPosition: String(ownedListing?.position || '').trim()
      });
      res.status(201).json({ order: normalizedFallback, storedInOrdersTable: false });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_create_order_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        sellerId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ الطلب الجديد الآن. حاول مرة أخرى.' });
    }
  }));

  // PATCH /api/seller/orders/:orderId/status — Fallback status transition for manual/fallback seller orders
  router.patch('/api/seller/orders/:orderId/status', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!['pending', 'accepted', 'declined', 'cancelled', 'delivered'].includes(nextStatus)) {
      res.status(400).json({ error: 'حالة الطلب المطلوبة غير صالحة.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتحديث حالة هذا الطلب.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextShippingStatus = nextStatus === 'delivered'
        ? 'delivered'
        : (nextStatus === 'cancelled' || nextStatus === 'declined')
          ? 'cancelled'
          : nextStatus === 'accepted'
            ? (found.rawOrder.shipping_status && found.rawOrder.shipping_status !== 'pending_confirmation'
                ? found.rawOrder.shipping_status
                : 'ready_for_pickup')
            : 'pending_confirmation';

      if (found.dbOrder) {
        const dbPatch = {
          status: nextStatus,
          shipping_status: nextShippingStatus,
          updated_at: nowIso,
          ...(nextStatus === 'delivered' ? { delivered_at: nowIso } : {})
        };
        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update(dbPatch)
          .eq('id', orderId)
          .select('*')
          .single();
        if (updateErr) throw updateErr;
        res.status(200).json({
          order: normalizeOrderForApi(updatedDb, {
            visualOverride: found.visualOverride,
            claimedBuyerId: found.claimedBuyerId,
            listingPosition: found.listingPosition
          }),
          stockTracked: false
        });
        return;
      }

      const updatedFallback = {
        ...found.rawOrder,
        id: orderId,
        status: nextStatus,
        shipping_status: nextShippingStatus,
        updated_at: nowIso,
        ...(nextStatus === 'delivered' ? { delivered_at: nowIso } : {})
      };
      fallbackGuestOrdersMemory.set(orderId, updatedFallback);
      await writeAdminAuditLog(
        adminClient,
        {
          adminId: String(ctx.claims.uid),
          adminEmail: String(ctx.access?.email || ''),
          action: 'order.seller_status_updated',
          targetType: FALLBACK_GUEST_ORDER_TARGET,
          targetId: orderId,
          details: updatedFallback
        },
        { logger }
      );

      res.status(200).json({
        order: normalizeOrderForApi(updatedFallback, {
          shippingOverride: found.shippingOverride,
          visualOverride: found.visualOverride,
          claimedBuyerId: found.claimedBuyerId,
          listingPosition: found.listingPosition
        }),
        stockTracked: false
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_order_status_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحديث حالة الطلب الآن. حاول مرة أخرى.' });
    }
  }));

  // PATCH /api/seller/orders/:orderId/shipping — Seller marks an accepted order as shipped
  router.patch('/api/seller/orders/:orderId/shipping', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const requestedStatus = String(req.body?.shippingStatus || '').trim().toLowerCase();
    if (requestedStatus !== 'in_transit') {
      res.status(400).json({ error: 'حالة الشحن المطلوبة غير مدعومة.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتحديث شحن هذا الطلب.' });
        return;
      }
      const orderStatus = String(found.rawOrder.status || '').trim().toLowerCase();
      if (orderStatus !== 'accepted') {
        res.status(409).json({ error: 'لا يمكن تأكيد الشحن إلا لطلب مقبول.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let updatedRow = found.rawOrder;
      let persistedInTable = false;

      if (found.dbOrder) {
        const { data: updatedDb, error: updateErr } = await adminClient
          .from('orders')
          .update({ shipping_status: 'in_transit', updated_at: nowIso })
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
        const prevOverride = found.shippingOverride || {};
        const override = {
          ...prevOverride,
          shippingStatus: 'in_transit',
          updatedAt: nowIso
        };
        fallbackShippingOverridesMemory.set(orderId, override);
        if (fallbackGuestOrdersMemory.has(orderId)) {
          fallbackGuestOrdersMemory.set(orderId, {
            ...fallbackGuestOrdersMemory.get(orderId),
            shipping_status: 'in_transit',
            updated_at: nowIso
          });
        }
        await writeAdminAuditLog(
          adminClient,
          {
            adminId: String(ctx.claims.uid),
            adminEmail: String(ctx.access?.email || ''),
            action: 'order.seller_shipped',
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
            adminId: String(ctx.claims.uid),
            adminEmail: String(ctx.access?.email || ''),
            action: 'order.seller_shipped',
            targetType: 'order',
            targetId: orderId,
            details: {
              orderNumber: updatedRow.order_number || null,
              shippingStatus: 'in_transit'
            }
          },
          { logger }
        );
      }

      const normalized = normalizeOrderForApi(updatedRow, {
        shippingOverride: persistedInTable ? null : {
          shippingStatus: 'in_transit',
          updatedAt: nowIso
        },
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });

      if (req.timedOut || res.headersSent) return;
      res.status(200).json({ order: normalized });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_order_shipping_update_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحديث حالة الشحن الآن. حاول مرة أخرى.' });
    }
  }));

  // POST /api/seller/orders/:orderId/capture-link — Authenticated seller generates worker capture & buyer proof links
  router.post('/api/seller/orders/:orderId/capture-link', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بإنشاء رابط تصوير لهذا الطلب.' });
        return;
      }

      const linksRevoked = req.body?.rotateCaptureToken === true;
      if (linksRevoked) {
        await rotateCaptureTokenVersion(adminClient, found, orderId, ctx.claims.uid);
      }
      const tokenVersion = effectiveCaptureTokenVersion(found);

      const normalizedOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });

      const workerToken = signOrderCapabilityToken({
        orderId,
        sellerId: ctx.claims.uid,
        purpose: PROOF_TOKEN_PURPOSES.WORKER_CAPTURE,
        tokenVersion,
        env
      });
      const buyerToken = signOrderCapabilityToken({
        orderId,
        sellerId: ctx.claims.uid,
        purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
        tokenVersion,
        env
      });

      const origin = resolveSiteOrigin(req, env);
      const workerCaptureUrl = `${origin}/order_capture?token=${encodeURIComponent(workerToken)}`;
      const buyerProofUrl = `${origin}/order_proof?token=${encodeURIComponent(buyerToken)}`;
      const lang = String(req.body?.lang || 'ar').toLowerCase() === 'en' ? 'en' : 'ar';
      const { sellerQuoteUrl, sellerWhatsAppUrl } = buildSellerQuoteLinkBundle(req, normalizedOrder, {
        sellerPhone: normalizedOrder.sellerPhone,
        lang
      });

      res.status(200).json({
        orderId,
        orderNumber: normalizedOrder.orderNumber,
        visualStatus: normalizedOrder.visualStatus,
        captureTokenVersion: tokenVersion,
        linksRevoked,
        demo: demoCheckoutEnabled ? await demoCheckoutState(adminClient, normalizedOrder) : null,
        workerToken,
        workerCaptureUrl,
        sellerQuoteUrl,
        sellerWhatsAppUrl,
        buyerProofUrl,
        workerWhatsAppUrl: buildWorkerWhatsAppShareUrl({
          order: normalizedOrder,
          captureUrl: workerCaptureUrl,
          lang
        }),
        buyerWhatsAppUrl: buildBuyerProofWhatsAppShareUrl({
          order: normalizedOrder,
          proofUrl: buyerProofUrl,
          buyerPhone: normalizedOrder.buyerContact,
          lang
        }),
        mediaConfig: {
          provider: mediaStorageConfig.provider,
          presignEndpoint: '/api/order-capture/presign',
          maxPhotos: MAX_INSPECTION_PHOTOS,
          maxImageBytes: MAX_IMAGE_FILE_BYTES,
          maxVideoBytes: MAX_INSPECTION_VIDEO_BYTES,
          allowedImageMimeTypes: [...ALLOWED_IMAGE_MIME_TYPES],
          allowedVideoMimeTypes: [...ALLOWED_VIDEO_MIME_TYPES],
          ...(mediaStorageConfig.provider === 'cloudinary' && mediaStorageConfig.cloudinary
            ? { cloudinary: mediaStorageConfig.cloudinary }
            : {})
        }
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_capture_link_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر إنشاء رابط التصوير للطلب حاليًا.' });
    }
  }));

  // POST /api/seller/orders/:orderId/cancel-visual-request — Seller cancels a photo request
  router.post('/api/seller/orders/:orderId/cancel-visual-request', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بإلغاء طلب التصوير لهذا الطلب.' });
        return;
      }

      const orderStatus = String(found.rawOrder.status || '').toLowerCase();
      if (['cancelled', 'declined', 'delivered', 'completed'].includes(orderStatus)) {
        res.status(400).json({ error: 'لا يمكن إلغاء طلب التصوير لطلب في هذه الحالة.' });
        return;
      }

      const visualStatus = normalizeVisualStatus(
        found.visualOverride?.visualStatus ?? found.visualOverride?.visual_status ?? found.rawOrder.visual_status
      );
      if (!['awaiting_capture', 'reshoot_requested'].includes(visualStatus)) {
        res.status(400).json({ error: 'لا يمكن إلغاء طلب التصوير في هذه الحالة.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        orderId,
        found,
        {
          visual_status: 'cancelled_by_seller',
          visual_updated_at: nowIso,
          updated_at: nowIso
        },
        {
          id: found.rawOrder.seller_id,
          email: 'seller-cancel-visual@souqalasli.com',
          action: 'order.seller_cancel_visual_request'
        }
      );

      const safeOrder = buildOrderProofSafePayload(updatedOrder);
      delete safeOrder.governorate;
      delete safeOrder.listingPrice;

      res.status(200).json({
        order: safeOrder,
        message: 'تم إلغاء طلب التصوير بنجاح.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_cancel_visual_request_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر إلغاء طلب التصوير حاليًا.' });
    }
  }));

  return router;
}
