// Pure, deterministic helper functions for the Souq Al-Asli Admin Control Center.
// Decoupled from DOM / Supabase network calls so they can be unit-tested directly.

import {
  CATALOG_CATEGORIES,
  LEGACY_CATEGORY_TO_CANONICAL,
  POSITION_TYPES,
  getCategoryRecord,
  getPartPositionType,
  normalizePositionValue,
  resolveLegacyCategoryAndPart
} from './product-categories.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';

export const DEFAULT_TRENDING_CHIPS = Object.freeze([
  'اسكترا كورولا 2015',
  'كباس تكييف كيا سيراتو',
  'فتيس نيسان صني سوبر صالون',
  'مساعدين هيونداي MD'
]);

/**
 * Neutralizes CSV formula-injection characters (=, +, -, @, tab, CR) and quotes safely.
 */
export function escapeCsvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  text = text.replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializes marketplace orders into a safe UTF-8 CSV string with BOM for Excel compatibility.
 */
export function buildOrdersCsv(orders = []) {
  const headers = [
    'Order Number',
    'Status',
    'Part Name',
    'Part Number',
    'Quantity',
    'Unit Price (EGP)',
    'Total (EGP)',
    'Buyer Name',
    'Buyer Phone',
    'Seller Store',
    'Created At',
    'Delivered At'
  ];

  const rows = (Array.isArray(orders) ? orders : []).map(order => {
    const qty = Math.max(1, Number(order.quantity || 1));
    const unitPrice = Number(order.listingPrice ?? order.listing_price ?? 0);
    const total = qty * (Number.isFinite(unitPrice) ? unitPrice : 0);
    const normalizedStatus = String(order.status || 'pending').trim().toLowerCase();
    const isDelivered = normalizedStatus === 'delivered' || normalizedStatus === 'completed';
    const deliveredAt = order.deliveredAt || order.delivered_at || (isDelivered ? (order.updatedAt || order.updated_at || '') : '');
    return [
      order.orderNumber || order.order_number || order.id || '',
      order.status || 'pending',
      order.partName || order.part_name || '',
      order.partNumber || order.part_number || '',
      qty,
      Number.isFinite(unitPrice) ? unitPrice.toFixed(2) : '0.00',
      total.toFixed(2),
      order.buyerName || order.buyer_name || '',
      order.buyerContact || order.buyer_contact || '',
      order.sellerName || order.seller_name || '',
      order.createdAt || order.created_at || '',
      deliveredAt
    ].map(escapeCsvCell).join(',');
  });

  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\n${rows.join('\n')}`;
}

/**
 * Normalizes an Egyptian or international phone number into digits for wa.me links.
 */
export function normalizeWhatsAppDigits(rawPhone) {
  const digits = String(rawPhone || '')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}

/**
 * Builds a safe WhatsApp wa.me link with an English outreach message for a custom part request.
 */
export function buildAdminWhatsAppLink(request = {}) {
  const phoneDigits = normalizeWhatsAppDigits(request.whatsapp_phone || request.whatsappPhone || '');
  if (!phoneDigits) return '';
  const name = String(request.requester_name || request.requesterName || '').trim();
  const car = String(request.car_details || request.carDetails || 'your vehicle').trim();
  const part = String(request.part_description || request.partDescription || 'your requested spare part').trim();
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const text = `${greeting} this is the Souq Al-Asli operations team following up on your custom spare-part request for ${car} (${part}).`;
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}

/**
 * Computes Overview KPI metrics from loaded marketplace collections.
 */
export function computeAdminOverviewKpis({
  listings = [],
  customRequests = [],
  orders = [],
  sellers = [],
  buyers = []
} = {}) {
  const pendingListings = listings.filter(l => String(l.status || 'pending').toLowerCase() === 'pending').length;
  const activeListings = listings.filter(
    l => String(l.status || 'pending').toLowerCase() === 'approved' && l.is_available !== false
  ).length;
  const pendingRequests = customRequests.filter(r => String(r.status || 'pending').toLowerCase() === 'pending').length;
  const totalOrders = orders.length;

  let deliveredGmv = 0;
  for (const order of orders) {
    const status = String(order.status || '').toLowerCase();
    if (status === 'delivered' || status === 'completed') {
      const price = Number(order.listing_price ?? order.listingPrice ?? 0);
      const qty = Math.max(1, Number(order.quantity || 1));
      if (Number.isFinite(price)) {
        deliveredGmv += price * qty;
      }
    }
  }

  return {
    pendingListings,
    activeListings,
    pendingRequests,
    totalOrders,
    deliveredGmv,
    totalSellers: sellers.length,
    totalBuyers: buyers.length
  };
}

/**
 * Formats currency values in English tabular format (e.g. "6,850 EGP").
 */
export function formatEgpAmount(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0 EGP';
  return `${Math.round(num).toLocaleString('en-US')} EGP`;
}

/**
 * Formats ISO timestamps concisely in English (e.g. "Nov 26, 2026, 14:30").
 */
export function formatAdminTimestamp(isoValue) {
  if (!isoValue) return '—';
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

/**
 * Normalizes and deduplicates trending search chips (max 12, trimmed, non-empty).
 */
export function sanitizeTrendingChips(rawChips) {
  if (!Array.isArray(rawChips)) return [...DEFAULT_TRENDING_CHIPS];
  const seen = new Set();
  const out = [];
  for (const item of rawChips) {
    const trimmed = String(item || '').trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 12) break;
  }
  return out;
}

const ADMIN_EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function validateAdminEmailAddress(rawEmail = '') {
  const normalizedEmail = String(rawEmail || '').trim().toLowerCase();
  if (!normalizedEmail) {
    return { ok: false, error: 'Enter a valid administrator email address.' };
  }
  if (normalizedEmail.includes(',')) {
    return { ok: false, error: 'Your email address contains a comma (,). Did you mean a period (.) instead?' };
  }
  if (!ADMIN_EMAIL_REGEX.test(normalizedEmail)) {
    return { ok: false, error: 'Enter a valid administrator email address.' };
  }
  return { ok: true, email: normalizedEmail };
}

/**
 * Validates administrator email/password form inputs before calling Supabase Auth.
 */
export function validateAdminLoginInput({ email = '', password = '' } = {}) {
  const emailCheck = validateAdminEmailAddress(email);
  if (!emailCheck.ok) return emailCheck;
  const rawPassword = String(password || '');
  if (!rawPassword || rawPassword.length < 6) {
    return { ok: false, error: 'Enter your administrator password (at least 6 characters).' };
  }
  return { ok: true, email: emailCheck.email, password: rawPassword };
}

/**
 * Validates administrator email before requesting a one-time sign-in code.
 */
export function validateAdminOtpRequest({ email = '' } = {}) {
  return validateAdminEmailAddress(email);
}

/**
 * Validates administrator email and 6-to-8 digit one-time sign-in code before verification.
 */
export function validateAdminOtpVerify({ email = '', token = '' } = {}) {
  const emailCheck = validateAdminOtpRequest({ email });
  if (!emailCheck.ok) return emailCheck;
  const normalizedToken = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6,8}$/.test(normalizedToken)) {
    return { ok: false, error: 'Enter the 6-digit verification code sent to your email.' };
  }
  return { ok: true, email: emailCheck.email, token: normalizedToken };
}

/**
 * Detects whether /admin is running inside an embedded AI Studio preview iframe
 * where third-party OAuth popups hit Google's applet-auth-bridge 403 restriction.
 */
export function isEmbeddedPreviewHost(hostname = '', isInIframe = false) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return false;
  if (/^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(host)) {
    return true;
  }
  return Boolean(isInIframe && /\.run\.app$/i.test(host));
}

/**
 * Maps Supabase Auth / OAuth / OTP / network errors to safe, plain-English messages
 * without exposing raw provider internals or stack traces.
 */
export function formatAdminAuthError(error, { embeddedPreview = false } = {}) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();

  if (code === 'auth/popup-blocked' || msg.includes('popup')) {
    if (embeddedPreview) {
      return 'Google Sign-In cannot complete inside the embedded preview (Google returns 403 on the preview bridge). Use Email Code or Password below, or open your published /admin URL directly.';
    }
    if (code === 'auth/popup-closed-by-user' || msg.includes('closed') || msg.includes('إغلاق')) {
      return 'Google sign-in was cancelled before completion.';
    }
    return 'Your browser blocked the Google sign-in window. Please allow popups and try again.';
  }
  if (msg.includes('signups not allowed') || msg.includes('user not found') || msg.includes('signup_disabled')) {
    return 'No administrator account was found for that email address.';
  }
  if (msg.includes('otp_expired') || msg.includes('token has expired') || msg.includes('expired')) {
    return 'That verification code has expired. Request a new code and try again.';
  }
  if (msg.includes('invalid token') || msg.includes('token is invalid') || msg.includes('otp_disabled')) {
    return 'Invalid verification code. Double-check the digits from your email and try again.';
  }
  if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
    return 'Invalid email or password.';
  }
  if (msg.includes('email not confirmed')) {
    return 'This email address has not been confirmed yet.';
  }
  if (msg.includes('user is banned') || msg.includes('banned')) {
    return 'This account has been suspended. Contact the primary administrator.';
  }
  if (msg.includes('rate limit') || msg.includes('too many') || msg.includes('security purposes') || error?.status === 429) {
    return 'Too many sign-in attempts. Please wait a moment and try again.';
  }
  if (msg.includes('network') || msg.includes('fetch') || msg.includes('timeout')) {
    return 'Network error while signing in. Check your connection and try again.';
  }
  return 'Unable to sign in. Please verify your credentials and try again.';
}

// ---------------------------------------------------------------------------
// Pagination Helpers (Listings, Sellers, Buyers)
// ---------------------------------------------------------------------------

/**
 * Slices an array into a safe, clamped page slice with display offsets.
 */
export function paginateItems(items = [], page = 1, pageSize = 20) {
  const list = Array.isArray(items) ? items : [];
  const totalItems = list.length;
  const safePageSize = Math.max(1, Math.min(200, Math.floor(Number(pageSize) || 20)));
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.max(1, Math.min(totalPages, Math.floor(Number(page) || 1)));
  const startIndex = (currentPage - 1) * safePageSize;
  const endIndex = Math.min(totalItems, startIndex + safePageSize);
  const pageItems = list.slice(startIndex, endIndex);

  return {
    items: pageItems,
    totalItems,
    totalPages,
    currentPage,
    pageSize: safePageSize,
    startItem: totalItems === 0 ? 0 : startIndex + 1,
    endItem: totalItems === 0 ? 0 : endIndex,
    hasPrev: currentPage > 1,
    hasNext: currentPage < totalPages
  };
}

/**
 * Produces a compact list of page numbers and 'ellipsis' markers for pagination controls.
 */
export function buildPageWindow(currentPage = 1, totalPages = 1, maxButtons = 5) {
  const total = Math.max(1, Math.floor(Number(totalPages) || 1));
  const current = Math.max(1, Math.min(total, Math.floor(Number(currentPage) || 1)));
  const limit = Math.max(3, Math.floor(Number(maxButtons) || 5));

  if (total <= limit + 2) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const pages = [1];
  const half = Math.floor(limit / 2);
  let start = Math.max(2, current - half);
  let end = Math.min(total - 1, current + half);

  if (current <= half + 1) {
    start = 2;
    end = Math.min(total - 1, limit);
  } else if (current >= total - half) {
    start = Math.max(2, total - limit + 1);
    end = total - 1;
  }

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

// ---------------------------------------------------------------------------
// Super Admin Product Upload Validation & Bulk CSV Parsing
// ---------------------------------------------------------------------------

export const ADMIN_MAX_BULK_ITEMS = 500;
export const ADMIN_MAX_LISTING_PHOTOS = 5;

/**
 * Maps canonical storefront 2-level Main Categories (stored in public.listings.category)
 * to clean English labels for the LTR English Admin Console.
 */
export const ADMIN_CATEGORY_OPTIONS = Object.freeze(
  CATALOG_CATEGORIES.map((category) => Object.freeze({
    value: category.name_ar,
    label: category.name_en
  }))
);

const CATEGORY_ALIAS_MAP = new Map();
for (const entry of ADMIN_CATEGORY_OPTIONS) {
  CATEGORY_ALIAS_MAP.set(entry.value.toLowerCase(), entry.value);
  CATEGORY_ALIAS_MAP.set(entry.label.toLowerCase(), entry.value);
  for (const token of entry.label.toLowerCase().split(/[&,/]/)) {
    const cleanToken = token.trim();
    if (cleanToken.length >= 4 && !CATEGORY_ALIAS_MAP.has(cleanToken)) {
      CATEGORY_ALIAS_MAP.set(cleanToken, entry.value);
    }
  }
}
for (const [legacyKey, canonicalVal] of Object.entries(LEGACY_CATEGORY_TO_CANONICAL)) {
  CATEGORY_ALIAS_MAP.set(legacyKey.toLowerCase(), canonicalVal);
}
const EXTRA_ADMIN_CATEGORY_ALIASES = {
  'engine': 'محرك وفتيس ونقل حركة',
  'transmission & gearbox': 'محرك وفتيس ونقل حركة',
  'exhaust': 'محرك وفتيس ونقل حركة',
  'belts & chains': 'محرك وفتيس ونقل حركة',
  'suspension & steering': 'عفشة ودركسيون',
  'tires & rims': 'عفشة ودركسيون',
  'brakes': 'فرامل',
  'radiator & cooling': 'دورة مياه وتبريد',
  'cooling system': 'دورة مياه وتبريد',
  'air conditioning': 'تكييف',
  'electrical': 'كهرباء وكنترولات',
  'electrical & control modules': 'كهرباء وكنترولات',
  'ecu & sensors': 'كهرباء وكنترولات',
  'batteries': 'كهرباء وكنترولات',
  'keys & remotes': 'كهرباء وكنترولات',
  'body & exterior': 'صاج وأجزاء خارجية',
  'body & exterior parts': 'صاج وأجزاء خارجية',
  'doors & locks': 'صاج وأجزاء خارجية',
  'lights & headlamps': 'فوانيس ومرايات',
  'glass & mirrors': 'فوانيس ومرايات',
  'lights & mirrors': 'فوانيس ومرايات',
  'interior & dashboard': 'صالون وداخلية',
  'interior & cabin': 'صالون وداخلية',
  'accessories & trim': 'صالون وداخلية',
  'oils & filters': 'دورة وقود وفلاتر',
  'fuel system': 'دورة وقود وفلاتر',
  'fuel system & filters': 'دورة وقود وفلاتر'
};
for (const [alias, canonicalVal] of Object.entries(EXTRA_ADMIN_CATEGORY_ALIASES)) {
  CATEGORY_ALIAS_MAP.set(alias, canonicalVal);
}

/**
 * Resolves either an English category label, legacy category string, or canonical Arabic
 * category key to the canonical 2-level Main Category value.
 */
export function resolveAdminCategoryValue(rawCategory = '') {
  const trimmed = String(rawCategory || '').trim();
  if (!trimmed) return '';
  const exact = CATEGORY_ALIAS_MAP.get(trimmed.toLowerCase());
  if (exact) return exact;
  const catRec = getCategoryRecord(trimmed);
  if (catRec) return catRec.name_ar;
  return trimmed.slice(0, 100);
}

/**
 * Validates and sanitizes up to 5 image URLs (https:, http:, or safe inline image data URLs).
 */
export function sanitizeListingPhotoUrls(rawUrls) {
  let candidates = [];
  if (Array.isArray(rawUrls)) {
    candidates = rawUrls;
  } else if (typeof rawUrls === 'string') {
    const trimmed = rawUrls.trim();
    if (trimmed) {
      candidates = trimmed.split(/[\n|,]+/);
    }
  }

  const out = [];
  const seen = new Set();
  for (const entry of candidates) {
    const raw = String(entry || '').trim();
    if (!raw || raw.length > 500_000) continue;
    let safe = '';
    if (/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(raw)) {
      safe = raw;
    } else {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          safe = parsed.href;
        }
      } catch {
        safe = '';
      }
    }
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    out.push(safe);
    if (out.length >= ADMIN_MAX_LISTING_PHOTOS) break;
  }
  return out;
}

function parseNumericField(rawValue, { fallback = 0, min = 0, max = 100_000_000, integer = false } = {}) {
  if (rawValue === null || rawValue === undefined || String(rawValue).trim() === '') {
    return { ok: true, value: fallback };
  }
  const normalized = String(rawValue)
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/,/g, '')
    .replace(/\s*(egp|le|ج\.?م\.?|جنيه)$/i, '')
    .trim();
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return { ok: false, value: fallback };
  }
  const value = integer ? Math.floor(parsed) : parsed;
  if (value < min || value > max) {
    return { ok: false, value: fallback };
  }
  return { ok: true, value };
}

/**
 * Validates and normalizes a single listing payload submitted by a super admin
 * on behalf of a seller. Enforces public.listings DB column constraints.
 */
export function validateAdminListingDraft(raw = {}, { defaultStatus = 'approved' } = {}) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Listing payload must be an object.' };
  }

  const partName = String(raw.partName ?? raw.part_name ?? '').trim();
  const make = String(raw.make ?? '').trim();
  const model = String(raw.model ?? '').trim();

  if (!partName || partName.length > 200) {
    return { ok: false, error: 'Part name is required (1 to 200 characters).' };
  }
  if (!make || make.length > 100) {
    return { ok: false, error: 'Vehicle make is required (1 to 100 characters).' };
  }
  if (!model || model.length > 100) {
    return { ok: false, error: 'Vehicle model is required (1 to 100 characters).' };
  }

  const priceCheck = parseNumericField(raw.price, { fallback: 0, min: 0, max: 100_000_000 });
  if (!priceCheck.ok) {
    return { ok: false, error: 'Price must be a valid number between 0 and 100,000,000 EGP.' };
  }

  const qtyCheck = parseNumericField(raw.quantity, { fallback: 1, min: 0, max: 100_000, integer: true });
  if (!qtyCheck.ok) {
    return { ok: false, error: 'Quantity must be a whole number between 0 and 100,000.' };
  }

  const warrantyCheck = parseNumericField(raw.warrantyDays ?? raw.warranty_days, {
    fallback: 14,
    min: 0,
    max: 999,
    integer: true
  });
  if (!warrantyCheck.ok) {
    return { ok: false, error: 'Warranty days must be a whole number between 0 and 999.' };
  }

  const rawStatus = String(raw.status || defaultStatus || 'approved').trim().toLowerCase();
  const status = rawStatus === 'pending' ? 'pending' : 'approved';

  const photoUrls = sanitizeListingPhotoUrls(
    raw.photoUrls ?? raw.photo_urls ?? raw.photoUrl ?? raw.photo_url ?? []
  );

  const partNumber = String(raw.partNumber ?? raw.part_number ?? '').trim().slice(0, 100);
  const year = String(raw.year ?? '').trim().slice(0, 40);
  const engineCC = normalizeEngineCC(raw.engineCC ?? raw.engine_cc ?? raw.cc ?? '') || null;
  const initialCategory = resolveAdminCategoryValue(raw.category ?? '');
  const rawSubcategory = String(raw.subcategory ?? '').trim().slice(0, 100);
  const rawPositionInput = String(raw.position ?? raw.side ?? '').trim();
  const resolvedTax = resolveLegacyCategoryAndPart(initialCategory, rawSubcategory, rawPositionInput);
  const category = resolvedTax.category || initialCategory;
  const subcategory = (resolvedTax.subcategory || rawSubcategory).slice(0, 100);
  const positionType = subcategory ? getPartPositionType(subcategory, category) : POSITION_TYPES.NONE;
  let position = null;
  if (positionType !== POSITION_TYPES.NONE) {
    position = normalizePositionValue(rawPositionInput, positionType) || resolvedTax.position || null;
    if (!position) {
      return {
        ok: false,
        error: `Position / Side is required for "${subcategory}".`
      };
    }
  }
  const source = String(raw.source ?? raw.condition ?? 'Used Original Import').trim().slice(0, 150);
  const condition = String(raw.condition ?? raw.source ?? 'Tested Original').trim().slice(0, 150);
  const fitmentEvidence = String(raw.fitmentEvidence ?? raw.fitment_evidence ?? '').trim().slice(0, 500);
  const deliveryTerms = String(raw.deliveryTerms ?? raw.delivery_terms ?? '').trim().slice(0, 300);
  const returnTerms = String(raw.returnTerms ?? raw.return_terms ?? '').trim().slice(0, 300);
  const isAvailable = raw.isAvailable !== undefined
    ? Boolean(raw.isAvailable)
    : raw.is_available !== undefined
      ? Boolean(raw.is_available)
      : qtyCheck.value > 0;

  return {
    ok: true,
    listing: {
      part_name: partName,
      part_number: partNumber,
      make,
      model,
      year,
      engine_cc: engineCC,
      category,
      subcategory,
      position,
      source,
      condition,
      fitment_evidence: fitmentEvidence,
      price: priceCheck.value,
      quantity: qtyCheck.value,
      warranty_days: warrantyCheck.value,
      photo_urls: photoUrls,
      delivery_terms: deliveryTerms,
      return_terms: returnTerms,
      status,
      is_available: isAvailable
    }
  };
}

const CSV_HEADER_ALIASES = Object.freeze({
  partname: 'partName',
  part_name: 'partName',
  part: 'partName',
  title: 'partName',
  name: 'partName',
  partnumber: 'partNumber',
  part_number: 'partNumber',
  oem: 'partNumber',
  oemnumber: 'partNumber',
  sku: 'partNumber',
  make: 'make',
  brand: 'make',
  carmake: 'make',
  model: 'model',
  carmodel: 'model',
  year: 'year',
  modelyear: 'year',
  years: 'year',
  enginecc: 'engineCC',
  engine_cc: 'engineCC',
  cc: 'engineCC',
  displacement: 'engineCC',
  enginedisplacement: 'engineCC',
  engine_displacement: 'engineCC',
  'سعةالمحرك': 'engineCC',
  'سعة المحرك': 'engineCC',
  'سعهالمحرك': 'engineCC',
  'سعه المحرك': 'engineCC',
  'السعة': 'engineCC',
  category: 'category',
  subcategory: 'subcategory',
  sub_category: 'subcategory',
  position: 'position',
  side: 'position',
  partposition: 'position',
  part_position: 'position',
  'الجهة': 'position',
  'الموضع': 'position',
  source: 'source',
  origin: 'source',
  condition: 'condition',
  price: 'price',
  priceegp: 'price',
  price_egp: 'price',
  warrantydays: 'warrantyDays',
  warranty_days: 'warrantyDays',
  warranty: 'warrantyDays',
  quantity: 'quantity',
  qty: 'quantity',
  stock: 'quantity',
  photourl: 'photoUrls',
  photo_url: 'photoUrls',
  photourls: 'photoUrls',
  photo_urls: 'photoUrls',
  image: 'photoUrls',
  imageurl: 'photoUrls',
  deliveryterms: 'deliveryTerms',
  delivery_terms: 'deliveryTerms',
  returnterms: 'returnTerms',
  return_terms: 'returnTerms',
  fitmentevidence: 'fitmentEvidence',
  fitment_evidence: 'fitmentEvidence'
});

function parseDelimitedMatrix(rawText, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (rawText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (rawText[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
}

/**
 * Parses a CSV or TSV spreadsheet uploaded/pasted by a super admin into validated listing drafts.
 */
export function parseAdminBulkCsv(rawText = '', { defaultStatus = 'approved' } = {}) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { validItems: [], errors: [], totalRows: 0 };
  }

  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semicolonCount = (firstLine.match(/;/g) || []).length;
  let delimiter = ',';
  if (tabCount > commaCount && tabCount >= semicolonCount) delimiter = '\t';
  else if (semicolonCount > commaCount) delimiter = ';';

  const matrix = parseDelimitedMatrix(cleaned, delimiter);
  if (matrix.length < 2) {
    return {
      validItems: [],
      errors: [{ rowNumber: 1, error: 'Include a header row followed by at least one product row.' }],
      totalRows: 0
    };
  }

  const headerCells = matrix[0].map(cell => {
    const key = String(cell || '').trim().toLowerCase().replace(/[\s-]+/g, '');
    return CSV_HEADER_ALIASES[key] || CSV_HEADER_ALIASES[String(cell || '').trim().toLowerCase()] || '';
  });

  if (!headerCells.includes('partName') || !headerCells.includes('make') || !headerCells.includes('model')) {
    return {
      validItems: [],
      errors: [{
        rowNumber: 1,
        error: 'Header row must include at least partName, make, and model columns.'
      }],
      totalRows: matrix.length - 1
    };
  }

  const validItems = [];
  const errors = [];
  const dataRows = matrix.slice(1);

  if (dataRows.length > ADMIN_MAX_BULK_ITEMS) {
    errors.push({
      rowNumber: ADMIN_MAX_BULK_ITEMS + 2,
      error: `Only the first ${ADMIN_MAX_BULK_ITEMS} rows can be imported per batch (${dataRows.length} rows provided).`
    });
  }

  const boundedRows = dataRows.slice(0, ADMIN_MAX_BULK_ITEMS);
  boundedRows.forEach((cells, idx) => {
    const rowNumber = idx + 2;
    const rawObj = {};
    headerCells.forEach((fieldKey, colIdx) => {
      if (!fieldKey) return;
      rawObj[fieldKey] = cells[colIdx] ?? '';
    });

    const validated = validateAdminListingDraft(rawObj, { defaultStatus });
    if (!validated.ok) {
      errors.push({ rowNumber, error: validated.error });
    } else {
      validItems.push({
        rowNumber,
        draft: {
          partName: validated.listing.part_name,
          partNumber: validated.listing.part_number,
          make: validated.listing.make,
          model: validated.listing.model,
          year: validated.listing.year,
          engineCC: validated.listing.engine_cc,
          category: validated.listing.category,
          subcategory: validated.listing.subcategory,
          position: validated.listing.position,
          source: validated.listing.source,
          condition: validated.listing.condition,
          fitmentEvidence: validated.listing.fitment_evidence,
          price: validated.listing.price,
          quantity: validated.listing.quantity,
          warrantyDays: validated.listing.warranty_days,
          photoUrls: validated.listing.photo_urls,
          deliveryTerms: validated.listing.delivery_terms,
          returnTerms: validated.listing.return_terms,
          status: validated.listing.status,
          isAvailable: validated.listing.is_available
        }
      });
    }
  });

  return {
    validItems,
    errors,
    totalRows: dataRows.length
  };
}

/**
 * Generates an English-only downloadable CSV template for super-admin bulk product upload.
 */
export function buildAdminBulkTemplateCsv() {
  const headers = [
    'partName',
    'partNumber',
    'make',
    'model',
    'year',
    'category',
    'subcategory',
    'position',
    'source',
    'price',
    'warrantyDays',
    'quantity',
    'photoUrl'
  ];
  const sampleRows = [
    [
      'اسكترا',
      '45510-02200',
      'Toyota',
      'Corolla',
      '2015-2019',
      'Suspension & Steering',
      'اسكترا',
      '',
      'Used Original Import',
      '6850',
      '14',
      '2',
      ''
    ],
    [
      'مساعد - أمامي يمين',
      '54650-A7100',
      'Kia',
      'Cerato',
      '2014-2018',
      'Suspension & Steering',
      'مساعد',
      'front_right',
      'Used Original Import',
      '2400',
      '14',
      '3',
      ''
    ]
  ];
  return `\uFEFF${headers.join(',')}\n${sampleRows.map(r => r.map(escapeCsvCell).join(',')).join('\n')}\n`;
}


