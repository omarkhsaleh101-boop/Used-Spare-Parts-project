import express from 'express';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_FILE_BYTES } from '../../../../limits-and-guards.js';
import {
  buildSafeOrderProofObjectKey,
  createS3PresignedPutUrl
} from '../../../shared/server/stateless-media.js';
import { isValidUuid } from '../../../lib/order-leads-shipping.js';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_INSPECTION_PHOTOS,
  MAX_INSPECTION_VIDEO_BYTES,
  MAX_LISTING_PHOTOS,
  evaluateCaptureSubmissionGuard,
  isSimilarSellerListing,
  mergeListingPhotoUrls,
  normalizePackageSize,
  sanitizeInspectionMediaUrl,
  validateBuyerProofDecisionPayload,
  validateInspectionSubmissionPayload
} from '../../../lib/order-visual-proof.js';
import {
  PROOF_TOKEN_PURPOSES,
  signOrderCapabilityToken,
  verifyOrderCapabilityToken
} from './order-proof-tokens.js';

export function createProofRouter({
  env,
  logger,
  asyncHandler,
  listingWriteLimiter,
  sellerPresignQuota,
  mediaStorageConfig,
  isAllowedRequestOrigin,
  resolveSiteOrigin,
  getAdminClient,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  resolveBuyerProofAuth,
  findOrderWithVisualContext,
  captureTokenMatchesOrder,
  effectiveCaptureTokenVersion,
  captureMediaPolicy,
  loadOrderPaymentState,
  normalizeOrderForApi,
  buildOrderProofSafePayload,
  persistOrderVisualProofUpdate,
  demoCheckoutEnabled,
  demoCheckoutState,
  demoRpcError
}) {
  const router = express.Router();

  // GET /api/order-capture?token=... — Passwordless worker capture or seller instant quote read
  router.get('/api/order-capture', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = String(req.query.token || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا من التاجر.' });
      return;
    }

    const isSellerQuote = verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE;

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, verified.payload.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب المرتبط بهذا الرابط غير موجود.' });
        return;
      }
      if (!captureTokenMatchesOrder(verified, found)) {
        res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
        return;
      }

      const order = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });

      const demoState = demoCheckoutEnabled ? await demoCheckoutState(adminClient, order) : null;
      const effectivePackageSize = normalizePackageSize(demoState?.packageSize || order.packageSize || '') || null;

      const safeOrder = buildOrderProofSafePayload(order);
      if (!isSellerQuote) {
        // Remove buyer governorate & listing price from worker screen — worker only needs exact part specs to pull from shelf
        delete safeOrder.governorate;
        delete safeOrder.listingPrice;
      } else {
        safeOrder.packageSize = effectivePackageSize;
      }

      res.status(200).json({
        order: safeOrder,
        quoteMode: isSellerQuote,
        ...(isSellerQuote ? { priceMissing: !(Number(order.listingPrice || 0) > 0) } : {}),
        packageSize: effectivePackageSize,
        demo: demoCheckoutEnabled ? { enabled: true, packageSize: effectivePackageSize } : null,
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
        event: 'order_capture_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل بيانات الطلب حاليًا.' });
    }
  }));

  // POST /api/order-capture/presign — Scoped capability-token presigned PUT URL for worker or seller quote media
  router.post('/api/order-capture/presign', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const token = String(req.body?.token || req.headers['x-order-capture-token'] || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية.' });
      return;
    }

    // Bind the token to the order (seller + revocation version) and refuse to
    // mint upload URLs once media can no longer change.
    let presignAdminClient = null;
    try {
      presignAdminClient = getAdminClient(env);
    } catch {
      presignAdminClient = null;
    }
    const presignFound = await findOrderWithVisualContext(presignAdminClient, verified.payload.orderId);
    if (!presignFound) {
      res.status(404).json({ error: 'الطلب المرتبط بهذا الرابط غير موجود.' });
      return;
    }
    if (!captureTokenMatchesOrder(verified, presignFound)) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
      return;
    }
    const presignOrder = normalizeOrderForApi(presignFound.rawOrder, {
      shippingOverride: presignFound.shippingOverride,
      visualOverride: presignFound.visualOverride
    });
    const presignPayment = await loadOrderPaymentState(presignAdminClient, verified.payload.orderId);
    const presignGuard = evaluateCaptureSubmissionGuard({
      order: presignOrder,
      isSellerQuote: verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE,
      // A presign means new media is coming; probe with a sentinel change.
      photos: [...presignOrder.inspectionPhotos, 'presign-probe'],
      videoUrl: presignOrder.inspectionVideoUrl,
      paidAt: presignPayment.paidAt,
      shipmentStartedAt: presignPayment.shipmentStartedAt
    });
    if (!presignGuard.allowed) {
      res.status(presignGuard.httpStatus).json({ error: presignGuard.error });
      return;
    }

    const quota = sellerPresignQuota.check(`worker-presign:${verified.payload.orderId}`);
    if (!quota.allowed) {
      res.status(429).json({ error: 'تم تجاوز الحد المسموح لرفع الملفات لهذا الطلب. انتظر قليلاً.' });
      return;
    }

    const contentType = String(req.body?.contentType || '').trim().toLowerCase();
    const isImage = ALLOWED_IMAGE_MIME_TYPES.includes(contentType);
    const isVideo = ALLOWED_VIDEO_MIME_TYPES.includes(contentType);
    if (!isImage && !isVideo) {
      res.status(400).json({ error: 'صيغة الملف غير مدعومة. استخدم صور JPG/PNG/WebP أو فيديو MP4/WebM.' });
      return;
    }

    const sizeBytes = Number(req.body?.sizeBytes);
    const maxBytes = isVideo ? MAX_INSPECTION_VIDEO_BYTES : MAX_IMAGE_FILE_BYTES;
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
      res.status(400).json({ error: 'حجم الملف غير صالح.' });
      return;
    }
    if (sizeBytes > maxBytes) {
      res.status(413).json({
        error: isVideo
          ? 'حجم الفيديو يتجاوز الحد الأقصى المسموح به (25 ميجابايت).'
          : 'حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت).'
      });
      return;
    }

    const objectKey = buildSafeOrderProofObjectKey({
      orderId: verified.payload.orderId,
      contentType
    });

    if (mediaStorageConfig.provider === 's3' && mediaStorageConfig.s3) {
      const signed = createS3PresignedPutUrl({
        endpoint: mediaStorageConfig.s3.endpoint,
        region: mediaStorageConfig.s3.region,
        bucket: mediaStorageConfig.s3.bucket,
        accessKeyId: mediaStorageConfig.s3.accessKeyId,
        secretAccessKey: mediaStorageConfig.s3.secretAccessKey,
        publicBaseUrl: mediaStorageConfig.s3.publicBaseUrl,
        objectKey,
        contentType
      });
      res.status(200).json({ ...signed, storage: 's3' });
      return;
    }

    const adminClient = presignAdminClient;

    if (adminClient?.storage?.from) {
      try {
        const bucket = adminClient.storage.from('order-inspection-media');
        if (typeof bucket.createSignedUploadUrl === 'function') {
          const { data: signedUpload, error: signErr } = await bucket.createSignedUploadUrl(objectKey);
          if (!signErr && signedUpload?.signedUrl) {
            const { data: pubData } = bucket.getPublicUrl(objectKey);
            if (pubData?.publicUrl) {
              res.status(200).json({
                uploadUrl: signedUpload.signedUrl,
                publicUrl: pubData.publicUrl,
                objectKey,
                method: 'PUT',
                headers: { 'Content-Type': contentType },
                storage: 'supabase-storage'
              });
              return;
            }
          }
        }
      } catch {
        // Fall through to 503 so client uses safe compressed fallback
      }
    }

    res.status(503).json({ error: 'التخزين السحابي المباشر غير متاح حاليًا.' });
  }));

  // POST /api/order-capture/submit — Worker capture or Seller instant quote submission
  router.post('/api/order-capture/submit', listingWriteLimiter, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const token = String(req.body?.token || req.headers['x-order-capture-token'] || '').trim();
    const verified = verifyOrderCapabilityToken(token, {
      expectedPurposes: [PROOF_TOKEN_PURPOSES.WORKER_CAPTURE, PROOF_TOKEN_PURPOSES.SELLER_QUOTE],
      env
    });
    if (!verified.valid) {
      res.status(401).json({ error: 'رابط التصوير غير صالح أو منتهي الصلاحية.' });
      return;
    }

    const isSellerQuote = verified.payload.purpose === PROOF_TOKEN_PURPOSES.SELLER_QUOTE;

    const rawOrderPrice = req.body?.orderPrice;
    const hasSubmittedPrice = rawOrderPrice !== undefined && rawOrderPrice !== null && String(rawOrderPrice).trim() !== '';
    const parsedOrderPrice = hasSubmittedPrice ? Number(rawOrderPrice) : null;
    if (hasSubmittedPrice && (!Number.isFinite(parsedOrderPrice) || parsedOrderPrice <= 0 || parsedOrderPrice > 100000000)) {
      res.status(400).json({ error: 'أدخل سعرًا صحيحًا للقطعة أكبر من صفر.' });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const orderId = verified.payload.orderId;
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (!captureTokenMatchesOrder(verified, found)) {
        res.status(401).json({ error: 'رابط التصوير غير صالح أو تم إلغاؤه. اطلب رابطًا جديدًا من التاجر.' });
        return;
      }

      const currentOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });
      const paymentState = await loadOrderPaymentState(adminClient, orderId);
      const requestedPackageSize = normalizePackageSize(req.body?.packageSize);
      const guard = evaluateCaptureSubmissionGuard({
        order: currentOrder,
        isSellerQuote,
        hasSubmittedPrice,
        submittedPrice: parsedOrderPrice,
        photos: Array.isArray(req.body?.photos ?? req.body?.inspectionPhotos)
          ? (req.body.photos ?? req.body.inspectionPhotos)
          : [],
        videoUrl: String(req.body?.videoUrl ?? req.body?.inspectionVideoUrl ?? ''),
        requestedPackageSize,
        paidAt: paymentState.paidAt,
        shipmentStartedAt: paymentState.shipmentStartedAt
      });
      if (!guard.allowed) {
        res.status(guard.httpStatus).json({ error: guard.error });
        return;
      }

      const validation = validateInspectionSubmissionPayload(
        req.body || {},
        captureMediaPolicy(orderId, currentOrder)
      );
      if (!validation.valid) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const existingPrice = Number(found.rawOrder.listing_price ?? found.rawOrder.listingPrice ?? 0) || 0;
      const priceWasMissing = existingPrice <= 0;
      if (isSellerQuote && priceWasMissing && !hasSubmittedPrice) {
        res.status(400).json({ error: 'يرجى إدخال سعر القطعة أولاً.' });
        return;
      }

      // A seller quote for an unpriced request always needs buyer confirmation of the
      // newly entered price/photos. Priced direct-checkout orders keep their existing
      // approval, as does an identical-media resubmit (e.g. package-size-only save)
      // on an already-approved order.
      const keepsExistingApproval = currentOrder.visualStatus === 'buyer_approved' &&
        !guard.mediaChanged && !guard.priceChanged;
      const requiresBuyerApproval = (!found.directCheckout || priceWasMissing) && !keepsExistingApproval;

      if (demoCheckoutEnabled) {
        if (!found.dbOrder || !adminClient) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
        const effectiveSize = requestedPackageSize || (found.directCheckout ? 'small' : '');
        if (!effectiveSize) return res.status(400).json({ error: 'اختر حجم الطرد للشحن.' });
        const rpcArgs = {
          p_order_id: orderId,
          p_package_size: effectiveSize,
          p_photos: validation.value.photos,
          p_video: validation.value.videoUrl,
          p_worker: validation.value.workerName,
          p_order_price: isSellerQuote ? parsedOrderPrice : null,
          p_keep_buyer_approved: !requiresBuyerApproval
        };
        let { error } = await adminClient.rpc('demo_submit_proof', rpcArgs);
        if (error?.code === 'PGRST202' && requiresBuyerApproval) {
          const { p_keep_buyer_approved: _omitted, ...legacyRpcArgs } = rpcArgs;
          ({ error } = await adminClient.rpc('demo_submit_proof', legacyRpcArgs));
        }
        if (error) return demoRpcError(res, error, 'تعذر حفظ الصور وحجم الطرد. تحقق من حالة الطلب.');
        const refreshed = await findOrderWithVisualContext(adminClient, orderId);
        const normalizedRefreshed = normalizeOrderForApi(refreshed.rawOrder, {
          listingPosition: found.listingPosition,
          directCheckout: found.directCheckout
        });
        normalizedRefreshed.packageSize = effectiveSize;
        const safeOrder = buildOrderProofSafePayload(normalizedRefreshed);
        if (!isSellerQuote) {
          delete safeOrder.governorate;
          delete safeOrder.listingPrice;
        } else {
          safeOrder.packageSize = effectiveSize;
        }
        const buyerProofToken = isSellerQuote
          ? signOrderCapabilityToken({
              orderId,
              sellerId: String(found.rawOrder.seller_id || ''),
              purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
              tokenVersion: effectiveCaptureTokenVersion(found),
              env
            })
          : '';
        const buyerProofUrl = buyerProofToken
          ? `${resolveSiteOrigin(req, env)}/order_proof?token=${encodeURIComponent(buyerProofToken)}`
          : '';
        return res.json({
          order: safeOrder,
          quoteMode: isSellerQuote,
          packageSize: effectiveSize,
          demo: { enabled: true, packageSize: effectiveSize },
          ...(buyerProofUrl ? { buyerProofUrl } : {}),
          message: 'تم حفظ السعر والصور وحجم الطرد بنجاح.'
        });
      }

      if (isSellerQuote && !requestedPackageSize) {
        res.status(400).json({ error: 'اختر حجم الطرد للشحن (صغير / متوسط / كبير).' });
        return;
      }

      const nowIso = new Date().toISOString();
      const orderPricePatch = isSellerQuote && parsedOrderPrice !== null ? { listing_price: parsedOrderPrice } : {};
      const packageSizePatch = requestedPackageSize ? { package_size: requestedPackageSize } : {};
      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        orderId,
        found,
        {
          visual_status: requiresBuyerApproval ? 'pending_buyer_approval' : 'buyer_approved',
          inspection_photos: validation.value.photos,
          inspection_video_url: validation.value.videoUrl,
          worker_name: validation.value.workerName,
          visual_updated_at: nowIso,
          updated_at: nowIso,
          ...orderPricePatch,
          ...packageSizePatch
        },
        {
          id: found.rawOrder.seller_id,
          email: isSellerQuote ? 'seller-quote@souqalasli.com' : 'worker-capture@souqalasli.com',
          action: isSellerQuote ? 'order.seller_quote_submit' : 'order.worker_capture_submit'
        }
      );

      const safeOrder = buildOrderProofSafePayload(updatedOrder);
      if (!isSellerQuote) {
        delete safeOrder.governorate;
        delete safeOrder.listingPrice;
      } else {
        safeOrder.packageSize = updatedOrder.packageSize || requestedPackageSize || null;
      }

      const buyerProofToken = isSellerQuote
        ? signOrderCapabilityToken({
            orderId,
            sellerId: String(found.rawOrder.seller_id || ''),
            purpose: PROOF_TOKEN_PURPOSES.BUYER_PROOF,
            tokenVersion: effectiveCaptureTokenVersion(found),
            env
          })
        : '';
      const buyerProofUrl = buyerProofToken
        ? `${resolveSiteOrigin(req, env)}/order_proof?token=${encodeURIComponent(buyerProofToken)}`
        : '';

      res.status(200).json({
        order: safeOrder,
        quoteMode: isSellerQuote,
        packageSize: updatedOrder.packageSize || requestedPackageSize || null,
        ...(buyerProofUrl ? { buyerProofUrl } : {}),
        message: isSellerQuote
          ? 'تم حفظ السعر والصور وحجم الطرد بنجاح وإتاحة المعاينة للمشتري.'
          : 'تم إرسال صور المعاينة بنجاح وهي جاهزة لإرسالها للمشتري.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_capture_submit_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ صور المعاينة حاليًا.' });
    }
  }));

  // GET /api/order-proof?token=... OR ?orderId=... (authenticated buyer)
  router.get('/api/order-proof', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const authRes = await resolveBuyerProofAuth(req, {
      tokenParam: req.query.token,
      orderIdParam: req.query.orderId
    });
    if (!authRes.ok) {
      res.status(authRes.status).json({ error: authRes.error });
      return;
    }

    let adminClient = null;
    try {
      adminClient = getAdminClient(env);
    } catch {
      adminClient = null;
    }

    try {
      const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (authRes.mode === 'token' && !captureTokenMatchesOrder(authRes.verified, found)) {
        res.status(401).json({ error: 'رابط المعاينة غير صالح أو تم إلغاؤه.' });
        return;
      }

      if (authRes.mode === 'buyer_auth') {
        const ownerBuyerId = found.claimedBuyerId || found.rawOrder.buyer_id || '';
        if (String(ownerBuyerId) !== String(authRes.buyerUid)) {
          res.status(403).json({ error: 'غير مصرح لك بعرض معاينة هذا الطلب.' });
          return;
        }
      }

      const order = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition,
        directCheckout: found.directCheckout
      });

      if (demoCheckoutEnabled && !found.dbOrder) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
      res.status(200).json({ order: buildOrderProofSafePayload(order), demo: demoCheckoutEnabled ? await demoCheckoutState(adminClient, order) : null });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_proof_load_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تحميل معاينة الطلب حاليًا.' });
    }
  }));

  // POST /api/order-proof/decision — Buyer approves captured part for shipping or requests reshoot
  router.post('/api/order-proof/decision', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedRequestOrigin(req, env)) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }

    const authRes = await resolveBuyerProofAuth(req, {
      tokenParam: req.body?.token,
      orderIdParam: req.body?.orderId
    });
    if (!authRes.ok) {
      res.status(authRes.status).json({ error: authRes.error });
      return;
    }

    const validation = validateBuyerProofDecisionPayload(req.body || {});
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

    try {
      const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (authRes.mode === 'token' && !captureTokenMatchesOrder(authRes.verified, found)) {
        res.status(401).json({ error: 'رابط المعاينة غير صالح أو تم إلغاؤه.' });
        return;
      }

      if (authRes.mode === 'buyer_auth') {
        const ownerBuyerId = found.claimedBuyerId || found.rawOrder.buyer_id || '';
        if (String(ownerBuyerId) !== String(authRes.buyerUid)) {
          res.status(403).json({ error: 'غير مصرح لك بتأكيد معاينة هذا الطلب.' });
          return;
        }
      }

      const currentOrder = normalizeOrderForApi(found.rawOrder, {
        shippingOverride: found.shippingOverride,
        visualOverride: found.visualOverride,
        claimedBuyerId: found.claimedBuyerId,
        listingPosition: found.listingPosition
      });
      if (currentOrder.status === 'cancelled' || currentOrder.status === 'declined') {
        res.status(400).json({ error: 'لا يمكن تعديل معاينة طلب ملغي.' });
        return;
      }
      if (currentOrder.inspectionPhotos.length === 0 && !currentOrder.inspectionVideoUrl) {
        res.status(400).json({ error: 'لم يرفع التاجر صور المعاينة لهذا الطلب بعد.' });
        return;
      }

      if (demoCheckoutEnabled) {
        if (!found.dbOrder || !adminClient) return res.status(409).json({ error: 'الطلب القديم غير مدعوم في الدفع التجريبي.' });
        const { error } = await adminClient.rpc('demo_decide_proof', { p_order_id: authRes.orderId, p_decision: validation.value.decision });
        if (error) return demoRpcError(res, error, 'تعذر تسجيل القرار. تحقق من حالة الطلب وحدّث الصفحة.');
        const refreshed = await findOrderWithVisualContext(adminClient, authRes.orderId);
        const order = normalizeOrderForApi(refreshed.rawOrder, { claimedBuyerId: found.claimedBuyerId, listingPosition: found.listingPosition });
        return res.json({ order: buildOrderProofSafePayload(order), demo: await demoCheckoutState(adminClient, order),
          message: validation.value.decision === 'approve' ? 'تم تأكيد المعاينة. أكمل الدفع.' : 'تم طلب إعادة التصوير.' });
      }

      const nowIso = new Date().toISOString();
      const nextShippingStatus = validation.value.visualStatus === 'buyer_approved' &&
        currentOrder.shippingStatus === 'pending_confirmation'
        ? 'ready_for_pickup'
        : currentOrder.shippingStatus;

      const updatedOrder = await persistOrderVisualProofUpdate(
        adminClient,
        authRes.orderId,
        found,
        {
          visual_status: validation.value.visualStatus,
          buyer_decision_at: nowIso,
          updated_at: nowIso,
          ...(nextShippingStatus !== currentOrder.shippingStatus ? { shipping_status: nextShippingStatus } : {})
        },
        {
          id: authRes.buyerUid || currentOrder.sellerId,
          email: 'buyer-proof@souqalasli.com',
          action: validation.value.decision === 'approve' ? 'order.buyer_proof_approve' : 'order.buyer_proof_reshoot'
        }
      );

      res.status(200).json({
        order: buildOrderProofSafePayload(updatedOrder),
        message: validation.value.decision === 'approve'
          ? 'تمت الموافقة! جارٍ تجهيز القطعة للشحن.'
          : 'تم إرسال طلب إعادة تصوير القطعة للتاجر.'
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'order_proof_decision_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر تسجيل قرار المعاينة حاليًا.' });
    }
  }));

  // POST /api/seller/orders/:orderId/promote-photo — Seller optionally copies a clean order inspection photo to parent listing
  router.post('/api/seller/orders/:orderId/promote-photo', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;

    const orderId = String(req.params.orderId || '').trim();
    if (!isValidUuid(orderId)) {
      res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
      return;
    }

    const rawPhotoInputs = Array.isArray(req.body?.photoUrls) && req.body.photoUrls.length > 0
      ? req.body.photoUrls
      : (req.body?.photoUrl ? [req.body.photoUrl] : []);
    const candidatePhotoUrls = [];
    for (const rawUrl of rawPhotoInputs) {
      const safe = sanitizeInspectionMediaUrl(rawUrl);
      if (safe && !candidatePhotoUrls.includes(safe)) {
        candidatePhotoUrls.push(safe);
      }
    }
    if (candidatePhotoUrls.length === 0) {
      res.status(400).json({ error: 'رابط الصورة غير صالح.' });
      return;
    }

    const rawScope = String(req.body?.scope || 'similar').trim().toLowerCase();
    const scope = rawScope === 'listing' ? 'listing' : 'similar';

    try {
      const found = await findOrderWithVisualContext(adminClient, orderId);
      if (!found) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (String(found.rawOrder.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(403).json({ error: 'غير مصرح لك بتعديل إعلان هذا الطلب.' });
        return;
      }
      const order = normalizeOrderForApi(found.rawOrder, {
        visualOverride: found.visualOverride
      });
      const validOrderPhotos = candidatePhotoUrls.filter(url => order.inspectionPhotos.includes(url));
      if (validOrderPhotos.length !== candidatePhotoUrls.length) {
        res.status(400).json({ error: 'الصورة المختارة غير مرتبطة بمعاينة هذا الطلب.' });
        return;
      }

      const { data: listing, error: listErr } = await adminClient
        .from('listings')
        .select('id, seller_id, make, model, category, subcategory, position, part_name, part_number, photo_urls')
        .eq('id', order.listingId)
        .maybeSingle();

      if (listErr) throw listErr;
      if (!listing || String(listing.seller_id || '') !== String(ctx.claims.uid)) {
        res.status(404).json({ error: 'الإعلان المرتبط بالطلب غير موجود.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (scope === 'listing') {
        const merged = mergeListingPhotoUrls(listing.photo_urls, validOrderPhotos, MAX_LISTING_PHOTOS);
        const currentCount = Array.isArray(listing.photo_urls) ? listing.photo_urls.length : 0;
        if (!merged.added && currentCount >= MAX_LISTING_PHOTOS && validOrderPhotos.some(u => !(listing.photo_urls || []).includes(u))) {
          res.status(400).json({ error: `يحتوي الإعلان بالفعل على الحد الأقصى للصور (${MAX_LISTING_PHOTOS} صور).` });
          return;
        }
        if (merged.added) {
          const { error: updateErr } = await adminClient
            .from('listings')
            .update({ photo_urls: merged.photoUrls, updated_at: nowIso })
            .eq('id', listing.id);
          if (updateErr) throw updateErr;
        }
        res.status(200).json({
          scope: 'listing',
          photoUrls: merged.photoUrls,
          added: merged.added,
          updatedListingsCount: merged.added ? 1 : 0,
          updatedListingIds: merged.added ? [listing.id] : []
        });
        return;
      }

      const { data: sellerListings, error: sellerListErr } = await adminClient
        .from('listings')
        .select('id, seller_id, make, model, category, subcategory, position, part_name, part_number, photo_urls')
        .eq('seller_id', ctx.claims.uid);

      if (sellerListErr) throw sellerListErr;

      const allSellerRows = Array.isArray(sellerListings) && sellerListings.length > 0 ? sellerListings : [listing];
      const matchingRows = allSellerRows.filter(candidate => isSimilarSellerListing(listing, candidate));
      if (!matchingRows.some(row => row.id === listing.id)) {
        matchingRows.unshift(listing);
      }

      let primaryPhotoUrls = Array.isArray(listing.photo_urls) ? [...listing.photo_urls] : [];
      const updatedListingIds = [];

      for (const targetRow of matchingRows) {
        const merged = mergeListingPhotoUrls(targetRow.photo_urls, validOrderPhotos, MAX_LISTING_PHOTOS);
        if (targetRow.id === listing.id) {
          primaryPhotoUrls = merged.photoUrls;
        }
        if (!merged.added) continue;
        const { error: rowUpdateErr } = await adminClient
          .from('listings')
          .update({ photo_urls: merged.photoUrls, updated_at: nowIso })
          .eq('id', targetRow.id)
          .eq('seller_id', ctx.claims.uid);
        if (rowUpdateErr) throw rowUpdateErr;
        updatedListingIds.push(targetRow.id);
      }

      res.status(200).json({
        scope: 'similar',
        photoUrls: primaryPhotoUrls,
        added: updatedListingIds.length > 0,
        updatedListingsCount: updatedListingIds.length,
        updatedListingIds
      });
    } catch (err) {
      logger?.error?.(JSON.stringify({
        level: 'error',
        event: 'seller_promote_order_photo_failed',
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        orderId,
        error: err?.message || String(err)
      }));
      if (req.timedOut || res.headersSent) return;
      res.status(500).json({ error: 'تعذر حفظ الصورة في الإعلان حاليًا.' });
    }
  }));

  return router;
}
