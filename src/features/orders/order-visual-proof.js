// Shared Option 2 visual inspection helpers (status metadata, media validation, WhatsApp link builders).
// Zero Node-only imports so this module works identically in Node tests, server.js, and browser pages.

import { normalizeEgyptianPhone } from './order-leads-shipping.js';
import { formatEngineCCLabel, normalizeEngineCC } from '../../data/engineDisplacements.js';

export const VISUAL_STATUSES = Object.freeze([
  'awaiting_capture',
  'pending_buyer_approval',
  'buyer_approved',
  'reshoot_requested',
  'cancelled_by_seller'
]);

export const VISUAL_STATUS_META = Object.freeze({
  awaiting_capture: Object.freeze({
    id: 'awaiting_capture',
    ar: 'بانتظار تصوير القطعة من المخزن',
    shortAr: 'بانتظار التصوير',
    en: 'Awaiting Warehouse Capture',
    shortEn: 'Awaiting Capture',
    icon: 'photo_camera',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  }),
  pending_buyer_approval: Object.freeze({
    id: 'pending_buyer_approval',
    ar: 'تم التصوير — بانتظار موافقة المشتري',
    shortAr: 'بانتظار موافقة المشتري',
    en: 'Captured — Pending Buyer Approval',
    shortEn: 'Pending Approval',
    icon: 'visibility',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200'
  }),
  buyer_approved: Object.freeze({
    id: 'buyer_approved',
    ar: 'تمت موافقة المشتري على المعاينة',
    shortAr: 'تمت موافقة المشتري',
    en: 'Buyer Approved the Inspection',
    shortEn: 'Buyer Approved',
    icon: 'verified',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  }),
  reshoot_requested: Object.freeze({
    id: 'reshoot_requested',
    ar: 'المشتري طلب تصوير أوضح أو قطعة بديلة',
    shortAr: 'مطلوب تصوير أوضح',
    en: 'Buyer Requested Reshoot / Alternative',
    shortEn: 'Reshoot Requested',
    icon: 'replay',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200'
  }),
  cancelled_by_seller: Object.freeze({
    id: 'cancelled_by_seller',
    ar: 'تم إلغاء طلب التصوير من قبل التاجر',
    shortAr: 'ملغي من التاجر',
    en: 'Photo Request Cancelled by Seller',
    shortEn: 'Cancelled by Seller',
    icon: 'cancel',
    badgeClass: 'bg-slate-50 text-slate-600 border-slate-200'
  })
});

export const MIN_INSPECTION_PHOTOS = 2;
export const MAX_INSPECTION_PHOTOS = 4;
export const MAX_INSPECTION_PHOTO_DATA_URL_LENGTH = 260_000;
export const MAX_INSPECTION_TOTAL_PHOTOS_DATA_URL_LENGTH = 880_000;
export const MAX_INSPECTION_VIDEO_BYTES = 25 * 1024 * 1024;
export const ALLOWED_VIDEO_MIME_TYPES = Object.freeze([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/3gpp'
]);

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_VIDEO_DATA_URL_RE = /^data:video\/(?:mp4|webm|quicktime|3gpp);base64,[A-Za-z0-9+/=]+$/i;

export function normalizeVisualStatus(raw) {
  const candidate = String(raw || '').trim().toLowerCase();
  return VISUAL_STATUSES.includes(candidate) ? candidate : 'awaiting_capture';
}

export function getVisualStatusMeta(raw) {
  const normalized = normalizeVisualStatus(raw);
  return VISUAL_STATUS_META[normalized] || VISUAL_STATUS_META.awaiting_capture;
}

export function getManualCheckoutStatusMeta(order) {
  const checkout = order?.manualCheckout;
  if (!checkout?.enabled || !checkout.paidAt || ['cancelled', 'declined', 'delivered', 'completed'].includes(order.status)) return null;
  const shipped = Boolean(checkout.shipmentStartedAt);
  return {
    ar: shipped ? 'تم الشحن' : 'مدفوع',
    en: shipped ? 'Shipped' : 'Paid',
    shortAr: shipped ? 'تم الشحن' : 'مدفوع',
    shortEn: shipped ? 'Shipped' : 'Paid',
    icon: shipped ? 'local_shipping' : 'payments',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  };
}

export function sanitizeInspectionMediaUrl(rawUrl, { allowVideoDataUrl = false } = {}) {
  const value = String(rawUrl || '').trim();
  if (!value || value.length > 300_000) return '';
  if (SAFE_IMAGE_DATA_URL_RE.test(value)) {
    return value.length <= MAX_INSPECTION_PHOTO_DATA_URL_LENGTH ? value : '';
  }
  if (allowVideoDataUrl && SAFE_VIDEO_DATA_URL_RE.test(value)) {
    return value.length <= MAX_INSPECTION_TOTAL_PHOTOS_DATA_URL_LENGTH ? value : '';
  }
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') && !/[\r\n]/.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') {
      return parsed.href;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeInspectionPhotoList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const cleaned = [];
  for (const item of rawList) {
    if (cleaned.length >= MAX_INSPECTION_PHOTOS) break;
    const safeUrl = sanitizeInspectionMediaUrl(item);
    if (safeUrl && !cleaned.includes(safeUrl)) {
      cleaned.push(safeUrl);
    }
  }
  return cleaned;
}

/**
 * Strict check for media submitted through a capture/quote link.
 *
 * Unlike sanitizeInspectionMediaUrl (a display sanitiser that must keep
 * rendering media stored before this hardening), a *submission* may only
 * reference:
 *   - an inline data: URL produced by the capture page's compressed fallback;
 *   - a URL under one of `allowedUrlPrefixes` — the exact public prefixes the
 *     server itself hands out from /api/order-capture/presign, i.e.
 *     Supabase Storage `order-inspection-media/order-proofs/<orderId>/…` or
 *     the configured S3/R2 public base + `order-proofs/<orderId>/…`, so the
 *     object key is bound to this order;
 *   - a Cloudinary delivery URL for the configured cloud + upload folder
 *     (Cloudinary secure_urls carry no order id, so cloud+folder is the
 *     tightest binding that flow allows);
 *   - a URL already stored on the order (`allowedExactUrls`), so package-only
 *     resubmits of previously saved (possibly legacy-hosted) media keep working.
 * Arbitrary https hosts and relative paths are rejected.
 */
export function isAllowedInspectionSubmissionMediaUrl(rawUrl, {
  allowVideoDataUrl = false,
  allowedUrlPrefixes = [],
  allowedExactUrls = [],
  cloudinary = null
} = {}) {
  const value = String(rawUrl || '').trim();
  if (!value || value.length > 300_000) return false;
  if (allowedExactUrls.includes(value)) return true;
  if (SAFE_IMAGE_DATA_URL_RE.test(value)) {
    return value.length <= MAX_INSPECTION_PHOTO_DATA_URL_LENGTH;
  }
  if (allowVideoDataUrl && SAFE_VIDEO_DATA_URL_RE.test(value)) {
    return value.length <= MAX_INSPECTION_TOTAL_PHOTOS_DATA_URL_LENGTH;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const href = parsed.href;
  for (const prefix of allowedUrlPrefixes) {
    const cleanPrefix = String(prefix || '').trim();
    if (cleanPrefix && href.startsWith(cleanPrefix)) return true;
  }
  if (cloudinary?.cloudName) {
    const folder = String(cloudinary.folder || '').replace(/^\/+|\/+$/g, '');
    const cloudPrefix = `https://res.cloudinary.com/${encodeURIComponent(cloudinary.cloudName)}/`;
    if (href.startsWith(cloudPrefix) && /\/(?:image|video)\/upload\//.test(parsed.pathname)) {
      if (!folder) return true;
      const segments = parsed.pathname.split('/').filter(Boolean).map(seg => {
        try { return decodeURIComponent(seg); } catch { return seg; }
      });
      const folderSegments = folder.split('/').filter(Boolean);
      for (let i = 0; i + folderSegments.length <= segments.length; i += 1) {
        if (folderSegments.every((seg, j) => segments[i + j] === seg)) return true;
      }
    }
  }
  return false;
}

export function validateInspectionSubmissionPayload(payload = {}, mediaPolicy = {}) {
  const rawPhotos = Array.isArray(payload.photos ?? payload.inspectionPhotos)
    ? (payload.photos ?? payload.inspectionPhotos)
    : [];

  if (rawPhotos.length > MAX_INSPECTION_PHOTOS) {
    return {
      valid: false,
      error: `يمكنك رفع حتى ${MAX_INSPECTION_PHOTOS} صور كحد أقصى للقطعة.`
    };
  }

  const photos = [];
  let totalInlineBytes = 0;
  for (const entry of rawPhotos) {
    const value = String(entry || '').trim();
    if (!isAllowedInspectionSubmissionMediaUrl(value, mediaPolicy)) {
      return { valid: false, error: 'يوجد رابط أو تنسيق صورة غير صالح. ارفع الصور من صفحة التصوير نفسها.' };
    }
    if (value.startsWith('data:')) {
      totalInlineBytes += value.length;
    }
    if (!photos.includes(value)) {
      photos.push(value);
    }
  }

  if (totalInlineBytes > MAX_INSPECTION_TOTAL_PHOTOS_DATA_URL_LENGTH) {
    return {
      valid: false,
      error: 'إجمالي حجم الصور أكبر من المسموح. اختر صورًا أصغر أو قلّل العدد.'
    };
  }

  const rawVideoUrl = String(payload.videoUrl ?? payload.inspectionVideoUrl ?? '').trim();
  if (rawVideoUrl && !isAllowedInspectionSubmissionMediaUrl(rawVideoUrl, { ...mediaPolicy, allowVideoDataUrl: true })) {
    return { valid: false, error: 'رابط فيديو المعاينة غير صالح. ارفع الفيديو من صفحة التصوير نفسها.' };
  }
  const videoUrl = rawVideoUrl;

  if (!videoUrl && photos.length < MIN_INSPECTION_PHOTOS) {
    return {
      valid: false,
      error: `صوّر على الأقل ${MIN_INSPECTION_PHOTOS} صور للقطعة، أو ارفع فيديو قصير (أو الاتنين مع بعض).`
    };
  }

  const workerName = String(payload.workerName || '').trim().slice(0, 60);

  return {
    valid: true,
    value: {
      photos,
      videoUrl,
      workerName
    }
  };
}

const CAPTURE_TERMINAL_ORDER_STATUSES = new Set(['cancelled', 'declined', 'delivered', 'completed']);

/**
 * State guard for capture/quote submissions. A leaked link must not be able to
 * reprice an order or swap media the buyer already approved (or paid for).
 *
 * Deliberately still allowed, matching existing flows:
 *   - first media attach on a direct-checkout order that starts life
 *     `buyer_approved` with no photos yet (also after payment, pre-shipping);
 *   - identical-media resubmits (e.g. package-size-only saves) after approval;
 *   - media replacement while `pending_buyer_approval` / `reshoot_requested`
 *     (the buyer then re-approves the new media).
 */
export function evaluateCaptureSubmissionGuard({
  order = {},
  isSellerQuote = false,
  hasSubmittedPrice = false,
  submittedPrice = null,
  photos = [],
  videoUrl = '',
  requestedPackageSize = '',
  paidAt = null,
  shipmentStartedAt = null
} = {}) {
  const status = String(order.status || '').trim().toLowerCase();
  const visualStatus = normalizeVisualStatus(order.visualStatus ?? order.visual_status);
  const shippingStatus = String(order.shippingStatus ?? order.shipping_status ?? '').trim().toLowerCase();
  const existingPhotos = Array.isArray(order.inspectionPhotos ?? order.inspection_photos)
    ? (order.inspectionPhotos ?? order.inspection_photos).map(v => String(v || '').trim()).filter(Boolean)
    : [];
  const existingVideoUrl = String(order.inspectionVideoUrl ?? order.inspection_video_url ?? '').trim();
  const submittedPhotos = (Array.isArray(photos) ? photos : []).map(v => String(v || '').trim()).filter(Boolean);
  const submittedVideoUrl = String(videoUrl || '').trim();
  const hasExistingMedia = existingPhotos.length > 0 || Boolean(existingVideoUrl);
  const mediaChanged =
    submittedVideoUrl !== existingVideoUrl ||
    submittedPhotos.length !== existingPhotos.length ||
    submittedPhotos.some(photo => !existingPhotos.includes(photo));
  const existingPrice = Number(order.listingPrice ?? order.listing_price ?? 0) || 0;
  const priceChanged = hasSubmittedPrice && Number(submittedPrice) !== existingPrice;
  const shipped = Boolean(shipmentStartedAt) || shippingStatus === 'in_transit' || shippingStatus === 'delivered';
  const delivered = status === 'delivered' || status === 'completed' || shippingStatus === 'delivered' || Boolean(order.deliveredAt ?? order.delivered_at);

  const deny = (code, error, httpStatus = 409) => ({ allowed: false, code, error, httpStatus, mediaChanged, priceChanged });

  if (CAPTURE_TERMINAL_ORDER_STATUSES.has(status) || delivered) {
    return deny('order_terminal', 'لا يمكن تعديل معاينة أو سعر طلب منتهي أو تم توصيله.');
  }
  if (shipped) {
    return deny('order_shipped', 'لا يمكن تعديل صور المعاينة أو السعر بعد بدء الشحن.');
  }
  if (priceChanged && !isSellerQuote) {
    return deny('price_seller_quote_only', 'تعديل السعر متاح فقط من رابط عرض السعر الخاص بالتاجر.', 403);
  }
  if (priceChanged && paidAt) {
    return deny('price_after_payment', 'لا يمكن تعديل السعر بعد الدفع.');
  }
  if (priceChanged && visualStatus === 'buyer_approved' && existingPrice > 0) {
    return deny('price_after_approval', 'لا يمكن تعديل السعر بعد موافقة المشتري. تواصل مع المشتري أو الدعم لتعديل الطلب.');
  }
  if (mediaChanged && hasExistingMedia && visualStatus === 'buyer_approved') {
    return deny('media_after_approval', 'وافق المشتري على هذه الصور بالفعل، فلا يمكن استبدالها من رابط التصوير.');
  }
  if (mediaChanged && hasExistingMedia && paidAt) {
    return deny('media_after_payment', 'لا يمكن استبدال صور المعاينة بعد الدفع.');
  }
  const existingPackageSize = normalizePackageSize(order.packageSize ?? order.package_size ?? '');
  const nextPackageSize = normalizePackageSize(requestedPackageSize || '');
  if (paidAt && nextPackageSize && existingPackageSize && nextPackageSize !== existingPackageSize) {
    return deny('package_after_payment', 'لا يمكن تعديل حجم الطرد بعد الدفع.');
  }

  return { allowed: true, code: 'ok', error: '', httpStatus: 200, mediaChanged, priceChanged };
}

export function validateBuyerProofDecisionPayload(payload = {}) {
  const decision = String(payload.decision || '').trim().toLowerCase();
  if (decision !== 'approve' && decision !== 'reshoot') {
    return {
      valid: false,
      error: 'قرار غير صالح. اختر الموافقة على الشحن أو طلب تصوير أوضح.'
    };
  }
  return {
    valid: true,
    value: {
      decision,
      visualStatus: decision === 'approve' ? 'buyer_approved' : 'reshoot_requested'
    }
  };
}

function formatCompactVehicleContext(order = {}, lang = 'ar') {
  const parts = [
    order.listingMake || order.make || '',
    order.listingModel || order.model || '',
    order.listingYear || order.year || ''
  ].map(v => String(v || '').trim()).filter(Boolean);
  const cc = normalizeEngineCC(order.listingEngineCC ?? order.engineCC ?? '');
  if (cc && cc !== 'all') {
    parts.push(formatEngineCCLabel(cc, lang, { compact: true }));
  }
  return parts.join(' ');
}

export function buildWorkerWhatsAppShareUrl({ order = {}, captureUrl = '', lang = 'ar' } = {}) {
  const cleanCaptureUrl = String(captureUrl || '').trim();
  if (!cleanCaptureUrl) return '';
  const orderNumber = String(order.orderNumber || '').trim() || '—';
  const partName = String(order.partName || 'قطعة غيار').trim();
  const vehicle = formatCompactVehicleContext(order, lang);
  const qty = Math.max(1, Number(order.quantity || 1));
  const position = String(order.listingPosition || order.position || '').trim();

  const lines = lang === 'en'
    ? [
        `Warehouse capture needed for order #${orderNumber}`,
        `Part: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        ...(position ? [`Side/Position: ${position}`] : []),
        `Qty: ${qty}`,
        '',
        'Open this link from your phone camera (no login needed) to shoot the part before shipping:',
        cleanCaptureUrl
      ]
    : [
        `مطلوب تصوير قطعة للطلب رقم #${orderNumber}`,
        `القطعة: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        ...(position ? [`الجهة/الموضع: ${position}`] : []),
        `الكمية: ${qty}`,
        '',
        'افتح الرابط ده من موبايلك (بدون تسجيل دخول) وصوّر القطعة قبل الشحن:',
        cleanCaptureUrl
      ];

  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildBuyerProofWhatsAppShareUrl({ order = {}, proofUrl = '', buyerPhone = '', lang = 'ar' } = {}) {
  const cleanProofUrl = String(proofUrl || '').trim();
  if (!cleanProofUrl) return '';
  const orderNumber = String(order.orderNumber || '').trim() || '—';
  const partName = String(order.partName || 'قطعة غيار').trim();
  const vehicle = formatCompactVehicleContext(order, lang);

  const lines = lang === 'en'
    ? [
        `Your part photos/video are ready for order #${orderNumber}`,
        `Part: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        '',
        'Inspect the actual part from our warehouse and confirm shipping here:',
        cleanProofUrl
      ]
    : [
        `تم تجهيز وتصوير القطعة لطلبك رقم #${orderNumber}`,
        `القطعة: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        '',
        'عاين صور وفيديو القطعة الفعلية قبل الشحن واضغط موافق لتأكيد الشحن:',
        cleanProofUrl
      ];

  const normPhone = normalizeEgyptianPhone(buyerPhone || order.buyerContact || order.buyerPhoneNormalized || '');
  const waDigits = /^01[0125]\d{8}$/.test(normPhone) ? `2${normPhone}` : '';
  const baseWa = waDigits ? `https://wa.me/${waDigits}` : 'https://wa.me/';
  return `${baseWa}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export const PACKAGE_SIZES = Object.freeze(['small', 'medium', 'large']);

export function normalizePackageSize(raw) {
  const candidate = String(raw || '').trim().toLowerCase();
  return PACKAGE_SIZES.includes(candidate) ? candidate : '';
}

export function formatSellerQuoteWhatsAppMessage({ order = {}, quoteUrl = '', lang = 'ar' } = {}) {
  const cleanQuoteUrl = String(quoteUrl || '').trim();
  if (!cleanQuoteUrl) return '';
  const orderNumber = String(order.orderNumber || '').trim() || '—';
  const partName = String(order.partName || 'قطعة غيار').trim();
  const vehicle = formatCompactVehicleContext(order, lang);
  const qty = Math.max(1, Number(order.quantity || 1));
  const position = String(order.listingPosition || order.position || '').trim();
  const governorate = String(order.governorate || '').trim();
  const unitPrice = Number(order.listingPrice || 0);

  const lines = lang === 'en'
    ? [
        `New Order #${orderNumber} — Instant Quote Link`,
        `Part: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        ...(position ? [`Position: ${position}`] : []),
        `Qty: ${qty}`,
        ...(governorate ? [`Delivery Governorate: ${governorate}`] : []),
        unitPrice > 0 ? `Listed Price: ${unitPrice.toLocaleString('en-US')} EGP` : 'Price: Needs quote',
        '',
        'Tap once to open this request directly (no login required), confirm/enter price, add photos & size, and submit:',
        cleanQuoteUrl
      ]
    : [
        `🔔 طلب شراء جديد #${orderNumber} — تسعير وتصوير فوري`,
        `القطعة: ${partName}${vehicle ? ` (${vehicle})` : ''}`,
        ...(position ? [`الجهة/الموضع: ${position}`] : []),
        `الكمية: ${qty}`,
        ...(governorate ? [`محافظة الشحن: ${governorate}`] : []),
        unitPrice > 0 ? `السعر المسجل: ${unitPrice.toLocaleString('en-US')} ج.م` : 'السعر: غير محدد (مطلوب تحديد السعر)',
        '',
        'افتح الرابط مباشرة بدون تسجيل دخول لتحديد/تأكيد السعر والتصوير واختيار الحجم بضغطة واحدة:',
        cleanQuoteUrl
      ];

  return lines.join('\n');
}

export function buildSellerQuoteWhatsAppShareUrl({ order = {}, quoteUrl = '', sellerPhone = '', lang = 'ar' } = {}) {
  const message = formatSellerQuoteWhatsAppMessage({ order, quoteUrl, lang });
  if (!message) return '';
  const normPhone = normalizeEgyptianPhone(sellerPhone || order.sellerPhone || order.sellerContact || '');
  const waDigits = /^01[0125]\d{8}$/.test(normPhone) ? `2${normPhone}` : '';
  const baseWa = waDigits ? `https://wa.me/${waDigits}` : 'https://wa.me/';
  return `${baseWa}?text=${encodeURIComponent(message)}`;
}

export const MAX_LISTING_PHOTOS = 5;

function normField(value) {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * Matches whether `candidate` belongs to the same seller and represents the same
 * part/vehicle/position as `source` so order inspection photos can safely be
 * reused across identical/similar inventory items (e.g., identical spare doors).
 */
export function isSimilarSellerListing(source = {}, candidate = {}) {
  if (!source?.id || !candidate?.id) return false;

  const sourceSeller = String(source.seller_id || source.sellerId || '').trim();
  const candidateSeller = String(candidate.seller_id || candidate.sellerId || '').trim();
  if (!sourceSeller || sourceSeller !== candidateSeller) return false;

  if (String(candidate.id) === String(source.id)) return true;

  const srcMake = normField(source.make);
  const candMake = normField(candidate.make);
  if (srcMake && candMake && srcMake !== candMake) return false;
  if ((srcMake && !candMake) || (!srcMake && candMake)) return false;

  const srcModel = normField(source.model);
  const candModel = normField(candidate.model);
  if (srcModel && candModel && srcModel !== candModel) return false;
  if ((srcModel && !candModel) || (!srcModel && candModel)) return false;

  const srcPos = normField(source.position);
  const candPos = normField(candidate.position);
  if (srcPos && candPos && srcPos !== candPos) return false;

  const srcSub = normField(source.subcategory);
  const candSub = normField(candidate.subcategory);
  if (srcSub && candSub) {
    return srcSub === candSub;
  }

  const srcPartNum = normField(source.part_number || source.partNumber);
  const candPartNum = normField(candidate.part_number || candidate.partNumber);
  if (srcPartNum && candPartNum && srcPartNum === candPartNum) {
    return true;
  }

  const srcName = normField(source.part_name || source.partName);
  const candName = normField(candidate.part_name || candidate.partName);
  return Boolean(srcName && candName && srcName === candName);
}

export function mergeListingPhotoUrls(existingUrls = [], incomingUrls = [], maxPhotos = MAX_LISTING_PHOTOS) {
  const current = Array.isArray(existingUrls)
    ? existingUrls.map(u => String(u || '').trim()).filter(Boolean)
    : [];
  const next = [...current];
  let addedCount = 0;

  for (const raw of Array.isArray(incomingUrls) ? incomingUrls : [incomingUrls]) {
    if (next.length >= maxPhotos) break;
    const url = String(raw || '').trim();
    if (!url || next.includes(url)) continue;
    next.push(url);
    addedCount += 1;
  }

  return {
    photoUrls: next,
    added: addedCount > 0,
    addedCount
  };
}
