// Shared helpers for zero-login order requests, silent seller lead tracking,
// Egyptian phone normalization/claiming, monthly Seller ROI stats, and
// nationwide shipping monitoring.
import { formatEngineCCLabel, normalizeEngineCC } from '../../data/engineDisplacements.js';

export const EGYPT_GOVERNORATES = Object.freeze([
  Object.freeze({ id: 'cairo', ar: 'القاهرة', en: 'Cairo' }),
  Object.freeze({ id: 'giza', ar: 'الجيزة', en: 'Giza' }),
  Object.freeze({ id: 'alexandria', ar: 'الإسكندرية', en: 'Alexandria' }),
  Object.freeze({ id: 'qalyubia', ar: 'القليوبية', en: 'Qalyubia' }),
  Object.freeze({ id: 'dakahlia', ar: 'الدقهلية', en: 'Dakahlia' }),
  Object.freeze({ id: 'sharqia', ar: 'الشرقية', en: 'Sharqia' }),
  Object.freeze({ id: 'gharbia', ar: 'الغربية', en: 'Gharbia' }),
  Object.freeze({ id: 'monufia', ar: 'المنوفية', en: 'Monufia' }),
  Object.freeze({ id: 'beheira', ar: 'البحيرة', en: 'Beheira' }),
  Object.freeze({ id: 'kafr_el_sheikh', ar: 'كفر الشيخ', en: 'Kafr El Sheikh' }),
  Object.freeze({ id: 'damietta', ar: 'دمياط', en: 'Damietta' }),
  Object.freeze({ id: 'port_said', ar: 'بورسعيد', en: 'Port Said' }),
  Object.freeze({ id: 'ismailia', ar: 'الإسماعيلية', en: 'Ismailia' }),
  Object.freeze({ id: 'suez', ar: 'السويس', en: 'Suez' }),
  Object.freeze({ id: 'fayoum', ar: 'الفيوم', en: 'Fayoum' }),
  Object.freeze({ id: 'beni_suef', ar: 'بني سويف', en: 'Beni Suef' }),
  Object.freeze({ id: 'minya', ar: 'المنيا', en: 'Minya' }),
  Object.freeze({ id: 'asyut', ar: 'أسيوط', en: 'Asyut' }),
  Object.freeze({ id: 'sohag', ar: 'سوهاج', en: 'Sohag' }),
  Object.freeze({ id: 'qena', ar: 'قنا', en: 'Qena' }),
  Object.freeze({ id: 'luxor', ar: 'الأقصر', en: 'Luxor' }),
  Object.freeze({ id: 'aswan', ar: 'أسوان', en: 'Aswan' }),
  Object.freeze({ id: 'red_sea', ar: 'البحر الأحمر', en: 'Red Sea' }),
  Object.freeze({ id: 'matrouh', ar: 'مطروح', en: 'Matrouh' }),
  Object.freeze({ id: 'new_valley', ar: 'الوادي الجديد', en: 'New Valley' }),
  Object.freeze({ id: 'north_sinai', ar: 'شمال سيناء', en: 'North Sinai' }),
  Object.freeze({ id: 'south_sinai', ar: 'جنوب سيناء', en: 'South Sinai' })
]);

export const SHIPPING_STATUSES = Object.freeze([
  'pending_confirmation',
  'ready_for_pickup',
  'in_transit',
  'delivered',
  'cancelled'
]);

export const SHIPPING_STATUS_META = Object.freeze({
  pending_confirmation: Object.freeze({
    id: 'pending_confirmation',
    ar: 'بانتظار التأكيد',
    en: 'Pending Confirmation',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  }),
  ready_for_pickup: Object.freeze({
    id: 'ready_for_pickup',
    ar: 'جاهز للاستلام والشحن',
    en: 'Ready for Pickup',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200'
  }),
  in_transit: Object.freeze({
    id: 'in_transit',
    ar: 'قيد الشحن',
    en: 'In Transit',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200'
  }),
  delivered: Object.freeze({
    id: 'delivered',
    ar: 'تم التوصيل',
    en: 'Delivered',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  }),
  cancelled: Object.freeze({
    id: 'cancelled',
    ar: 'ملغي',
    en: 'Cancelled',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200'
  })
});

export const LEAD_TYPES = Object.freeze(['whatsapp', 'phone_call']);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return UUID_REGEX.test(String(value || '').trim());
}

export function convertLocalizedDigits(value) {
  return String(value ?? '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

/**
 * Normalizes Egyptian mobile numbers into a canonical 11-digit local format (`01XXXXXXXXX`)
 * so `01012345678`, `+20 101 234 5678`, `00201012345678`, `2001012345678`, and `1012345678`
 * all map to the exact same normalized string for guest-order claiming.
 */
export function normalizeEgyptianPhone(rawPhone) {
  const digits = convertLocalizedDigits(rawPhone).replace(/\D/g, '');
  if (!digits) return '';

  let cleaned = digits;
  if (cleaned.startsWith('0020')) {
    cleaned = cleaned.slice(4);
  } else if (cleaned.startsWith('200') && /^2001[0125]\d{8}$/.test(cleaned)) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith('20') && /^201[0125]\d{8}$/.test(cleaned)) {
    cleaned = `0${cleaned.slice(2)}`;
  }

  if (/^1[0125]\d{8}$/.test(cleaned)) {
    return `0${cleaned}`;
  }
  if (/^01[0125]\d{8}$/.test(cleaned)) {
    return cleaned;
  }
  return cleaned;
}

export const EGYPTIAN_MOBILE_REGEX = /^01[0125]\d{8}$/;

/**
 * Validates that a phone input is a genuine 11-digit Egyptian mobile number
 * (010 / 011 / 012 / 015, accepting local, +20 / 0020 / 20 prefixes, spacing,
 * hyphens, and Arabic/Persian digits, while rejecting letters, landlines, or
 * non-Egyptian numbers).
 */
export function isValidEgyptianMobilePhone(rawPhone) {
  const raw = convertLocalizedDigits(String(rawPhone ?? '')).trim();
  if (!raw) return false;
  if (!/^\+?[\d\s\-()]+$/.test(raw)) return false;
  const normalized = normalizeEgyptianPhone(raw);
  return EGYPTIAN_MOBILE_REGEX.test(normalized);
}

export function phonesMatch(phoneA, phoneB) {
  const normA = normalizeEgyptianPhone(phoneA);
  const normB = normalizeEgyptianPhone(phoneB);
  if (normA.length < 7 || normB.length < 7) return false;
  return normA === normB;
}

/**
 * Extracts a verified canonical Egyptian mobile phone from the synthetic buyer auth email
 * (`{10-digit-phone}@buyer-login.souqalasli.com`).
 */
export function extractVerifiedPhoneFromBuyerEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const match = cleanEmail.match(/^(\d{10,11})@(?:buyer-login\.souqalasli\.com|buyers\.souqalasli\.local)$/);
  if (!match) return '';
  return normalizeEgyptianPhone(match[1]);
}

export function resolveGovernorate(rawGovernorate) {
  const input = String(rawGovernorate || '').trim();
  if (!input) return null;
  const lowered = input.toLowerCase();
  return EGYPT_GOVERNORATES.find(
    gov => gov.ar === input || gov.id === lowered || gov.en.toLowerCase() === lowered
  ) || null;
}

export function normalizeShippingStatus(rawShippingStatus, fallbackOrderStatus = '') {
  const candidate = String(rawShippingStatus || '').trim().toLowerCase();
  if (SHIPPING_STATUSES.includes(candidate)) {
    return candidate;
  }
  const orderStatus = String(fallbackOrderStatus || '').trim().toLowerCase();
  if (orderStatus === 'delivered') return 'delivered';
  if (orderStatus === 'cancelled' || orderStatus === 'declined') return 'cancelled';
  return 'pending_confirmation';
}

export function getShippingStatusMeta(shippingStatus, fallbackOrderStatus = '') {
  const normalized = normalizeShippingStatus(shippingStatus, fallbackOrderStatus);
  return SHIPPING_STATUS_META[normalized] || SHIPPING_STATUS_META.pending_confirmation;
}

export function buildMarketplaceWhatsAppLeadMessage({ partTitle, carFitment = '', engineCC = '', price = 0 } = {}) {
  const cleanTitle = String(partTitle || 'قطعة غيار أصلية').trim();
  const cleanFitment = String(carFitment || '').trim();
  const normCC = normalizeEngineCC(engineCC);
  const ccLabel = (normCC && normCC !== 'all')
    ? formatEngineCCLabel(normCC, 'ar', { compact: true })
    : '';
  const hasCCInFitment = Boolean(ccLabel && cleanFitment.toLowerCase().includes(normCC.toLowerCase().replace(/\+$/, '')));
  const combinedFitment = cleanFitment && ccLabel && !hasCCInFitment
    ? `${cleanFitment} • ${ccLabel}`
    : (cleanFitment || ccLabel);
  const numericPrice = Number(price);
  const hasPrice = Number.isFinite(numericPrice) && numericPrice > 0;
  const fitmentPart = combinedFitment ? ` (${combinedFitment})` : '';

  const websiteDealNote = 'ولو متاحة هثبّت الطلب على سوق الأصلي لتفعيل الفحص والضمان.';

  if (hasPrice) {
    const formattedPrice = numericPrice.toLocaleString('en-US');
    return `السلام عليكم، شفت القطعة دي على سوق الأصلي : ${cleanTitle}${fitmentPart} بسعر ${formattedPrice} جنيه — هل ما زالت متوفرة؟ ${websiteDealNote}`;
  }
  return `السلام عليكم، شفت القطعة دي على سوق الأصلي : ${cleanTitle}${fitmentPart} — هل ما زالت متوفرة؟ ${websiteDealNote}`;
}

export function validateGuestOrderPayload(payload = {}) {
  const errors = [];
  const listingId = String(payload.listingId || payload.product_id || payload.listing_id || '').trim();
  if (!isValidUuid(listingId)) {
    errors.push('يرجى اختيار قطعة صحيحة لإرسال الطلب.');
  }

  const buyerName = String(payload.buyerName || payload.buyer_name || '').trim();
  if (buyerName.length < 2 || buyerName.length > 120) {
    errors.push('يرجى إدخال الاسم بالكامل (من حرفين إلى 120 حرفًا).');
  }

  const rawPhone = String(payload.buyerPhone || payload.buyer_phone || payload.buyerContact || payload.buyer_contact || '').trim();
  const normalizedPhone = normalizeEgyptianPhone(rawPhone);
  if (!isValidEgyptianMobilePhone(rawPhone)) {
    errors.push('يرجى إدخال رقم موبايل مصري صحيح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015).');
  }

  const govEntry = resolveGovernorate(payload.governorate);
  if (!govEntry) {
    errors.push('يرجى اختيار المحافظة للشحن.');
  }

  const addressNotes = String(payload.addressNotes || payload.address_notes || '').trim();
  if (addressNotes.length > 500) {
    errors.push('العنوان والملاحظات يجب ألا يتجاوزا 500 حرف.');
  }

  const rawQty = payload.quantity === undefined || payload.quantity === null || payload.quantity === ''
    ? 1
    : Number(payload.quantity);
  const quantity = Number.isInteger(rawQty) && rawQty >= 1 && rawQty <= 1000 ? rawQty : NaN;
  if (!Number.isFinite(quantity)) {
    errors.push('يرجى إدخال كمية صحيحة (1 على الأقل).');
  }

  const rawEngineCC = String(payload.engineCC ?? payload.engine_cc ?? payload.buyerEngineCC ?? '').trim();
  const normalizedEngineCC = rawEngineCC ? normalizeEngineCC(rawEngineCC) : null;
  if (rawEngineCC && !normalizedEngineCC) {
    errors.push('يرجى اختيار سعة محرك صحيحة (CC).');
  }
  const effectiveEngineCC = normalizedEngineCC && normalizedEngineCC !== 'all' ? normalizedEngineCC : null;
  const rawCartGroupId = String(payload.cartGroupId || payload.cart_group_id || '').trim();
  const cartGroupId = rawCartGroupId && isValidUuid(rawCartGroupId) ? rawCartGroupId : null;

  if (errors.length > 0) {
    return { valid: false, error: errors[0], errors };
  }

  return {
    valid: true,
    value: {
      listingId,
      buyerName,
      buyerContact: normalizedPhone,
      buyerPhoneNormalized: normalizedPhone,
      governorate: govEntry.ar,
      governorateId: govEntry.id,
      governorateEn: govEntry.en,
      addressNotes,
      quantity,
      engineCC: effectiveEngineCC,
      cartGroupId
    }
  };
}

export function validateLeadPayload(payload = {}) {
  const sellerId = String(payload.sellerId || payload.seller_id || '').trim();
  if (!isValidUuid(sellerId)) {
    return { valid: false, error: 'Invalid seller_id.' };
  }

  const rawProductId = String(payload.productId || payload.product_id || payload.listingId || payload.listing_id || '').trim();
  if (rawProductId && !isValidUuid(rawProductId)) {
    return { valid: false, error: 'Invalid product_id.' };
  }

  const leadType = String(payload.leadType || payload.lead_type || '').trim().toLowerCase();
  if (!LEAD_TYPES.includes(leadType)) {
    return { valid: false, error: 'Invalid lead_type.' };
  }

  const partName = String(payload.partName || payload.part_name || '').trim().slice(0, 200);

  return {
    valid: true,
    value: {
      sellerId,
      productId: rawProductId || null,
      partName,
      leadType
    }
  };
}

export function validateShippingUpdatePayload(payload = {}) {
  const hasStatus = payload.shippingStatus !== undefined || payload.shipping_status !== undefined;
  const rawStatus = hasStatus
    ? String(payload.shippingStatus ?? payload.shipping_status ?? '').trim().toLowerCase()
    : null;
  if (hasStatus && !SHIPPING_STATUSES.includes(rawStatus)) {
    return { valid: false, error: 'Invalid shipping_status value.' };
  }

  const hasTracking = payload.trackingCode !== undefined || payload.tracking_code !== undefined;
  const trackingCode = hasTracking
    ? String(payload.trackingCode ?? payload.tracking_code ?? '').trim()
    : undefined;
  if (trackingCode !== undefined && trackingCode.length > 100) {
    return { valid: false, error: 'tracking_code must be 100 characters or fewer.' };
  }

  const hasNotes = payload.monitoringNotes !== undefined || payload.monitoring_notes !== undefined;
  const monitoringNotes = hasNotes
    ? String(payload.monitoringNotes ?? payload.monitoring_notes ?? '').trim()
    : undefined;
  if (monitoringNotes !== undefined && monitoringNotes.length > 1000) {
    return { valid: false, error: 'monitoring_notes must be 1000 characters or fewer.' };
  }

  if (!hasStatus && !hasTracking && !hasNotes) {
    return { valid: false, error: 'No shipping monitoring fields provided.' };
  }

  return {
    valid: true,
    value: {
      ...(hasStatus ? { shippingStatus: rawStatus } : {}),
      ...(hasTracking ? { trackingCode } : {}),
      ...(hasNotes ? { monitoringNotes } : {})
    }
  };
}

function getMonthKey(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function computeMonthlySellerRoi({ orders = [], leads = [], now = new Date() } = {}) {
  const currentMonthKey = getMonthKey(now);
  let orderRequests = 0;
  let whatsappClicks = 0;
  let phoneCallClicks = 0;

  for (const order of Array.isArray(orders) ? orders : []) {
    const createdAt = order?.created_at || order?.createdAt;
    if (getMonthKey(createdAt) === currentMonthKey) {
      orderRequests += 1;
    }
  }

  for (const lead of Array.isArray(leads) ? leads : []) {
    const createdAt = lead?.created_at || lead?.createdAt;
    if (getMonthKey(createdAt) !== currentMonthKey) continue;
    const type = String(lead?.lead_type || lead?.leadType || '').trim().toLowerCase();
    if (type === 'whatsapp') whatsappClicks += 1;
    else if (type === 'phone_call') phoneCallClicks += 1;
  }

  return {
    monthKey: currentMonthKey,
    orderRequests,
    whatsappClicks,
    phoneCallClicks,
    totalLeads: orderRequests + whatsappClicks + phoneCallClicks
  };
}
