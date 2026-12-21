import express from 'express';
import { isValidUuid, resolveGovernorate } from '../../../lib/order-leads-shipping.js';

export function createDemoCheckoutRouter({
  env,
  asyncHandler,
  isAllowedRequestOrigin,
  authenticateAdminRequest,
  requireConfiguredAdminClient,
  getAdminClient,
  resolveBuyerProofAuth,
  findOrderWithVisualContext,
  normalizeOrderForApi,
  demoCheckoutEnabled,
  demoPackageSizes,
  demoPaymentMethods,
  demoRpcError,
  demoCheckoutState
}) {
  const router = express.Router();

  router.get('/api/demo-checkout/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ enabled: demoCheckoutEnabled });
  });

  router.get('/api/admin/demo-shipping-rates', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res);
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const { data, error } = await adminClient.from('demo_shipping_rates').select('*').order('governorate');
    if (error) throw error;
    res.json({ rates: data });
  }));

  router.put('/api/admin/demo-shipping-rates', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res);
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const destination = resolveGovernorate(req.body?.governorate);
    const size = req.body?.packageSize;
    const amount = req.body?.amountPiasters;
    if (!destination || !demoPackageSizes.has(size) || !Number.isInteger(amount) || amount < 0 || amount > 100000000) {
      return res.status(400).json({ error: 'بيانات سعر الشحن غير صالحة.' });
    }
    const { error } = await adminClient.from('demo_shipping_rates').upsert({
      governorate: destination.id, package_size: size, amount_piasters: amount
    }, { onConflict: 'governorate,package_size' });
    if (error) throw error;
    res.json({ success: true });
  }));

  router.post('/api/demo-checkout/pay', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    if (!isAllowedRequestOrigin(req, env)) return res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
    const authRes = await resolveBuyerProofAuth(req, { tokenParam: req.body?.token, orderIdParam: req.body?.orderId });
    if (!authRes.ok) return res.status(authRes.status).json({ error: authRes.error });
    if (!demoPaymentMethods.has(req.body?.method) || !Number.isSafeInteger(req.body?.productPiasters) || !Number.isSafeInteger(req.body?.shippingPiasters)) {
      return res.status(400).json({ error: 'بيانات الدفع غير صالحة.' });
    }
    const adminClient = getAdminClient(env);
    if (!adminClient) return res.status(503).json({ error: 'قاعدة البيانات غير متاحة.' });
    const found = await findOrderWithVisualContext(adminClient, authRes.orderId);
    if (!found?.dbOrder) return res.status(404).json({ error: 'الطلب غير متاح للدفع.' });
    if (authRes.mode === 'buyer_auth' && String(found.claimedBuyerId || found.rawOrder.buyer_id || '') !== String(authRes.buyerUid)) {
      return res.status(403).json({ error: 'غير مصرح لك بهذا الطلب.' });
    }
    const order = normalizeOrderForApi(found.rawOrder);
    const destination = resolveGovernorate(order.governorate);
    if (!destination) return res.status(400).json({ error: 'محافظة الشحن غير صالحة.' });
    const { error } = await adminClient.rpc('demo_pay_order', {
      p_order_id: order.id, p_method: req.body.method, p_governorate: destination.id,
      p_expected_product: req.body.productPiasters, p_expected_shipping: req.body.shippingPiasters
    });
    if (error) return demoRpcError(res, error, 'تعذر تسجيل الدفع. تحقق من حالة الطلب والأسعار ثم حدّث الصفحة.');
    res.json({ demo: await demoCheckoutState(adminClient, order) });
  }));

  router.post('/api/seller/orders/:orderId/demo-pay', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const id = String(req.params.orderId || '');
    if (!isValidUuid(id)) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
    const found = await findOrderWithVisualContext(adminClient, id);
    if (!found?.dbOrder || found.rawOrder.seller_id !== ctx.claims.uid) {
      return res.status(404).json({ error: 'الطلب غير متاح أو ليس تخصك.' });
    }
    const order = normalizeOrderForApi(found.rawOrder);
    const destination = resolveGovernorate(order.governorate);
    const { data: demo } = await adminClient.from('demo_checkout_orders').select('*').eq('order_id', id).maybeSingle();
    if (!demo || !demo.package_size) {
      return res.status(400).json({ error: 'يرجى اختيار حجم الطرد وحفظ المعاينة أولاً.' });
    }
    const { data: rate } = await adminClient.from('demo_shipping_rates')
      .select('amount_piasters').eq('governorate', destination?.id || 'cairo').eq('package_size', demo.package_size).maybeSingle();
    const shipping = rate?.amount_piasters || 5000;
    const product = Math.round(Number(order.listingPrice || 0) * Number(order.quantity || 1) * 100);

    const { error } = await adminClient.from('demo_checkout_orders').update({
      payment_method: 'visa',
      product_piasters: product > 0 ? product : 10000,
      shipping_piasters: shipping,
      paid_at: new Date().toISOString()
    }).eq('order_id', id);

    if (error) return res.status(500).json({ error: error.message });
    const refreshed = await findOrderWithVisualContext(adminClient, id);
    const refreshedOrder = normalizeOrderForApi(refreshed.rawOrder);
    res.json({ success: true, demo: await demoCheckoutState(adminClient, refreshedOrder) });
  }));

  router.post('/api/seller/orders/:orderId/demo-shipment', asyncHandler(async (req, res) => {
    const ctx = await authenticateAdminRequest(req, res, { requireAdmin: false });
    if (!ctx) return;
    if (!demoCheckoutEnabled) return res.status(404).json({ error: 'الوضع التجريبي غير مفعّل.' });
    const adminClient = requireConfiguredAdminClient(ctx, res);
    if (!adminClient) return;
    const id = String(req.params.orderId || '');
    if (!isValidUuid(id)) return res.status(400).json({ error: 'معرّف الطلب غير صالح.' });
    if (req.body?.trackingNumber != null && typeof req.body.trackingNumber !== 'string') {
      return res.status(400).json({ error: 'رقم الشحنة غير صالح.' });
    }
    const trackingNumber = (req.body?.trackingNumber || '').trim().toUpperCase() || null;
    if (trackingNumber && !/^[A-Z0-9][A-Z0-9-]{0,64}$/.test(trackingNumber)) {
      return res.status(400).json({ error: 'رقم الشحنة يجب أن يحتوي على حروف إنجليزية وأرقام وشرطات، بحد أقصى 65 حرفاً.' });
    }
    const { error } = await adminClient.rpc('demo_link_shipment', { p_order_id: id, p_seller_id: ctx.claims.uid, p_tracking_number: trackingNumber });
    if (error) return demoRpcError(res, error, 'تأكيد الشحن متاح للتاجر بعد الدفع فقط.');
    const found = await findOrderWithVisualContext(adminClient, id);
    res.json({ demo: await demoCheckoutState(adminClient, normalizeOrderForApi(found.rawOrder)) });
  }));

  return router;
}
