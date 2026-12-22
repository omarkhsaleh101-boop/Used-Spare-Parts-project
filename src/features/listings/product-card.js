/**
 * Shared Marketplace ProductCard renderer used by both the Storefront Listing Page
 * (/listing_page) and the Interactive Visual Part Finder Level 3 live preview drawer.
 *
 * Single source of truth for product badges, position/set compatibility tags,
 * warranty labels, seller verification badge, and PDP deep-links.
 */
import {
  formatPartWithPosition,
  getCategoryRecord,
  getPartRecord,
  getPositionLabel,
  resolveLegacyCategoryAndPart
} from '../../shared/lib/product-categories.js';
import {
  getPartPlaceholderUrl,
  getRealProductPhotos,
  isPartPlaceholderUrl,
  resolveProductThumbnail
} from '../../shared/ui/part-placeholders.js';
import { formatWarrantyLabel } from './warranty-policy.js';
import { formatPartConditionBadge } from './part-condition.js';
import { formatEngineCCLabel, normalizeEngineCC } from '../../data/engineDisplacements.js';
import { formatVehicleDisplay } from './vehicle-catalog.js';
import { fitmentYearLabel } from '../../lib/year-guard.js';
import { formatDistanceLabel } from '../seller/seller-location-map.js';

export function escapeCardHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A warranty is only ever shown when the listing explicitly carries a
 * finite, positive day count. Missing/null/zero must never be "helpfully"
 * upgraded to an invented default on the card.
 */
export function explicitWarrantyDays(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const days = Number(value);
  if (!Number.isFinite(days) || days <= 0) return null;
  return Math.min(365, Math.max(1, Math.round(days)));
}

export function formatConciseWarrantyLabel(warrantyDays, lang = 'ar') {
  const days = explicitWarrantyDays(warrantyDays);
  if (days === null) return '';
  if (lang === 'en') {
    return `${days}-day warranty`;
  }
  if (days === 1) return 'ضمان يوم واحد';
  if (days === 2) return 'ضمان يومين';
  if (days >= 3 && days <= 10) return `ضمان ${days} أيام`;
  return `ضمان ${days} يوم`;
}

/**
 * Build a resized 4:3 thumbnail URL for providers that support on-the-fly
 * transforms (Cloudinary delivery URLs and Supabase Storage render URLs).
 * Anything else — placeholders, data URLs, plain hosts — is returned
 * untouched rather than guessed at.
 */
export function buildListingThumbnailUrl(url, width = 224) {
  const raw = String(url ?? '').trim();
  const targetWidth = Math.round(Number(width));
  if (!raw || !Number.isFinite(targetWidth) || targetWidth <= 0) return raw;
  if (raw.startsWith('data:') || isPartPlaceholderUrl(raw)) return raw;
  const targetHeight = Math.round((targetWidth * 3) / 4);

  // Cloudinary: /image/upload/[<transform>/][v<version>/]<public-id>
  const cloudinaryMarker = '/image/upload/';
  const cloudinaryAt = raw.indexOf(cloudinaryMarker);
  if (cloudinaryAt !== -1) {
    const head = raw.slice(0, cloudinaryAt + cloudinaryMarker.length);
    const rest = raw.slice(cloudinaryAt + cloudinaryMarker.length);
    const transform = `w_${targetWidth},h_${targetHeight},c_fill,f_auto,q_auto`;
    const firstSegment = rest.split('/')[0] || '';
    const looksLikeTransform = /^(?:[a-z]{1,3}_[^,/]+)(?:,[a-z]{1,3}_[^,/]+)*$/i.test(firstSegment)
      && !/^v\d+$/i.test(firstSegment);
    return looksLikeTransform
      ? `${head}${transform}${rest.slice(firstSegment.length)}`
      : `${head}${transform}/${rest}`;
  }

  // Supabase Storage: /storage/v1/object/public/<bucket>/<path>
  //                -> /storage/v1/render/image/public/<bucket>/<path>?width=&height=&resize=cover
  const supabaseMarker = '/storage/v1/object/public/';
  const supabaseAt = raw.indexOf(supabaseMarker);
  if (supabaseAt !== -1) {
    const swapped = `${raw.slice(0, supabaseAt)}/storage/v1/render/image/public/${raw.slice(supabaseAt + supabaseMarker.length)}`;
    const [beforeHash, ...hashParts] = swapped.split('#');
    const hash = hashParts.length ? `#${hashParts.join('#')}` : '';
    const [path, query = ''] = beforeHash.split('?');
    const kept = query
      .split('&')
      .filter((pair) => pair && !/^(?:width|height|resize)=/i.test(pair));
    kept.push(`width=${targetWidth}`, `height=${targetHeight}`, 'resize=cover');
    return `${path}?${kept.join('&')}${hash}`;
  }

  return raw;
}

function finiteCount(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Escape text, then isolate Latin runs (English street names, model codes,
 * year ranges) in <bdi dir="ltr"> so they cannot scramble surrounding
 * Arabic or orphan a word at the wrong edge of an RTL line.
 */
export function renderBidiIsolatedText(value) {
  return String(value ?? '')
    .split(/([A-Za-z0-9][A-Za-z0-9 .,'\/-]*[A-Za-z0-9]|[A-Za-z0-9])/)
    .map((part, i) => (i % 2 === 1
      ? `<bdi dir="ltr" style="unicode-bidi:isolate">${escapeCardHtml(part)}</bdi>`
      : escapeCardHtml(part)))
    .join('');
}

function formatLastVerified(value, lang) {
  const raw = String(value ?? '').trim();
  if (!raw) return { label: '', relativeLabel: '', ageDays: null };
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const date = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(raw);
  if (Number.isNaN(date.getTime())) return { label: '', relativeLabel: '', ageDays: null };
  let formatted;
  try {
    // Western digits on the card, matching price/rating/distance/warranty.
    formatted = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(dateOnly ? { timeZone: 'UTC' } : {})
    }).format(date);
  } catch {
    return { label: '', relativeLabel: '', ageDays: null };
  }
  const label = lang === 'en'
    ? `Availability last confirmed: ${formatted}`
    : `آخر تأكيد للتوفر: ${formatted}`;
  const ageDays = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
  let relativeLabel;
  if (lang === 'en') {
    relativeLabel = ageDays === 0 ? 'today' : ageDays === 1 ? '1 day ago' : `${ageDays} days ago`;
  } else if (ageDays === 0) relativeLabel = 'النهارده';
  else if (ageDays === 1) relativeLabel = 'من يوم';
  else if (ageDays === 2) relativeLabel = 'من يومين';
  else if (ageDays <= 10) relativeLabel = `منذ ${ageDays} أيام`;
  else relativeLabel = `منذ ${ageDays} يوم`;
  return { label, relativeLabel, ageDays };
}

function formatLastVerifiedLabel(value, lang) {
  return formatLastVerified(value, lang).label;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeComparableTokens(text = '') {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w));
}

function isWithinEditDistanceOne(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

export function isPartNameRedundant(productName, partOrPositionLabel) {
  const prodTokens = normalizeComparableTokens(productName);
  const labelTokens = normalizeComparableTokens(partOrPositionLabel);
  if (!prodTokens.length || !labelTokens.length) return false;

  const matchedLabelTokens = labelTokens.filter((lt) =>
    prodTokens.some((pt) => isWithinEditDistanceOne(pt, lt))
  );
  if (matchedLabelTokens.length === labelTokens.length) return true;

  // Also suppress when title is a shortened near-identical subset of the part name
  // (e.g. "قربة مياه" vs "قربة مياه رادياتير")
  if (
    prodTokens.length >= 2 &&
    prodTokens.every((pt) => labelTokens.some((lt) => isWithinEditDistanceOne(pt, lt))) &&
    matchedLabelTokens.length / labelTokens.length >= 0.65
  ) {
    return true;
  }

  return false;
}

export function buildProductCardViewModel(item = {}, { lang = 'ar', index = 0 } = {}) {
  const realPhotos = getRealProductPhotos(item);
  const photoCount = realPhotos.length;
  const photo = resolveProductThumbnail(item);
  const fallbackPhoto = getPartPlaceholderUrl(item);
  const isPlaceholder = photoCount === 0 || isPartPlaceholderUrl(photo);
  const imgLoadingAttrs = index < 2
    ? 'loading="eager" fetchpriority="high" decoding="sync"'
    : 'loading="lazy" decoding="async"';

  const hasValidSellerId = UUID_RE.test(String(item.sellerId || '').trim());
  const productHref = `/product_info_page?id=${encodeURIComponent(item.id || '')}`;

  const warrantyDaysNum = explicitWarrantyDays(item.warrantyDays ?? item.warranty_days);
  const fullWarrantyLabel = warrantyDaysNum === null ? '' : formatWarrantyLabel(warrantyDaysNum, lang);
  const conciseWarrantyLabel = formatConciseWarrantyLabel(warrantyDaysNum, lang);
  const conditionBadge = formatPartConditionBadge(item, lang);

  const resolvedTaxonomy = resolveLegacyCategoryAndPart(item.category, item.subcategory, item.position);
  const catRec = resolvedTaxonomy.category ? getCategoryRecord(resolvedTaxonomy.category) : null;
  const mainCategoryLabel = resolvedTaxonomy.category
    ? (lang === 'en' ? (catRec?.name_en || resolvedTaxonomy.category) : resolvedTaxonomy.category)
    : '';
  const resolvedPartName = item.partName || (lang === 'en' ? 'Imported Auto Part' : 'قطع غيار سيارات استيراد');
  const rawStandardizedPartPosition = resolvedTaxonomy.subcategory
    ? formatPartWithPosition(resolvedTaxonomy.subcategory, resolvedTaxonomy.position, lang)
    : '';
  let standardizedPartPosition = rawStandardizedPartPosition;
  if (rawStandardizedPartPosition) {
    const partRec = getPartRecord(resolvedTaxonomy.subcategory);
    const localizedSubcategory = partRec
      ? (lang === 'en' ? partRec.name_en : partRec.name_ar)
      : resolvedTaxonomy.subcategory;
    const posLabel = resolvedTaxonomy.position
      ? getPositionLabel(resolvedTaxonomy.position, lang)
      : '';
    if (isPartNameRedundant(resolvedPartName, rawStandardizedPartPosition)) {
      standardizedPartPosition = '';
    } else if (posLabel && isPartNameRedundant(resolvedPartName, localizedSubcategory)) {
      standardizedPartPosition = posLabel;
    }
  }

  const compatibleSetBadgeText = item._isCompatibleSetMatch
    ? (lang === 'en'
      ? `Compatible Set (Includes ${getPositionLabel(item._requestedPosition, 'en') || item._requestedPosition})`
      : `طقم متوافق يشمل ${getPositionLabel(item._requestedPosition, 'ar') || item._requestedPosition}`)
    : '';

  const sellerDisplayName = item.sellerName || (lang === 'en' ? 'Souq Al-Asli seller' : 'تاجر على سوق الأصلي');
  // Honest location: only what the listing/seller actually carries. No
  // invented "Greater Cairo" fallback — the line is hidden when unknown.
  const rawSellerLocation = String(item.sellerLocation || '').trim()
    || [item.sellerGovernorate, item.sellerArea].map((part) => String(part || '').trim()).filter(Boolean).join('، ');
  const formattedSellerLocation = rawSellerLocation
    .split(/\s*[،,•·|]\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' • ');

  // Stock/reserved only when the seller actually tracks inventory and the
  // numbers are known; otherwise the card says nothing about quantity.
  const trackInventory = item.trackInventory === true
    || item.track_inventory === true
    || item.trackInventory === 1
    || item.trackInventory === 'true';
  const quantityNum = finiteCount(item.quantity);
  const reservedNum = finiteCount(item.reservedQuantity ?? item.reserved_quantity);
  const explicitAvailableNum = finiteCount(item.availableQuantity ?? item.available_quantity);
  let availableQuantity = null;
  let reservedQuantity = null;
  if (trackInventory) {
    if (reservedNum !== null && reservedNum > 0) reservedQuantity = Math.floor(reservedNum);
    if (explicitAvailableNum !== null && explicitAvailableNum >= 0) {
      availableQuantity = Math.floor(explicitAvailableNum);
    } else if (quantityNum !== null && quantityNum >= 0) {
      availableQuantity = Math.max(0, Math.floor(quantityNum) - Math.floor(Math.max(0, reservedNum ?? 0)));
    }
  }
  const stockLabel = availableQuantity === null
    ? ''
    : (lang === 'en' ? `Available: ${availableQuantity}` : `متاح: ${availableQuantity}`);
  const reservedLabel = reservedQuantity === null
    ? ''
    : (lang === 'en' ? `${reservedQuantity} reserved` : `محجوز منه ${reservedQuantity}`);
  const lastVerified = formatLastVerified(
    item.lastVerifiedDate ?? item.last_verified_date ?? item.lastVerifiedAt ?? item.last_verified_at,
    lang
  );
  const lastVerifiedLabel = lastVerified.label;

  // Seller rating only from a real summary with reviews behind it.
  const ratingSummary = item.sellerRatingSummary ?? item.ratingSummary
    ?? item.seller_rating_summary ?? item.rating_summary ?? null;
  const ratingAverage = finiteCount(ratingSummary?.average ?? ratingSummary?.avg ?? ratingSummary?.rating);
  const ratingCount = finiteCount(ratingSummary?.count ?? ratingSummary?.total ?? ratingSummary?.reviewsCount);
  const sellerRating = (ratingAverage !== null && ratingAverage > 0 && ratingAverage <= 5
    && ratingCount !== null && ratingCount > 0)
    ? { average: ratingAverage, count: Math.floor(ratingCount) }
    : null;
  const sellerRatingLabel = sellerRating
    ? `${sellerRating.average.toFixed(1)} (${sellerRating.count})`
    : '';

  const retailPriceNum = Number(item.price) || 0;
  // Trade price only ever arrives on the item for workshop/trader buyers
  // (RLS-gated fetch); the card just renders what it was given.
  const tradePriceNum = item.showTradePrice === true && Number(item.tradePrice) > 0
    ? Number(item.tradePrice) : 0;
  const priceNum = tradePriceNum > 0 ? tradePriceNum : retailPriceNum;
  const distanceLabel = Number.isFinite(item._distanceKm) ? formatDistanceLabel(item._distanceKm, lang) : '';
  const normalizedEngineCC = normalizeEngineCC(item.engineCC ?? item.engine_cc ?? '');
  const engineCCLabel = (normalizedEngineCC && normalizedEngineCC !== 'all')
    ? formatEngineCCLabel(normalizedEngineCC, lang, { compact: true })
    : '';
  const vehicleLabel = formatVehicleDisplay({ make: item.make, model: item.model, year: fitmentYearLabel(item) }, lang);

  return {
    id: item.id || '',
    partName: resolvedPartName,
    photo,
    fallbackPhoto,
    isPlaceholder,
    photoCount,
    hasWarranty: warrantyDaysNum !== null,
    warrantyDays: warrantyDaysNum,
    trackInventory,
    availableQuantity,
    reservedQuantity,
    stockLabel,
    reservedLabel,
    lastVerifiedLabel,
    lastVerifiedRelativeLabel: lastVerified.relativeLabel,
    lastVerifiedAgeDays: lastVerified.ageDays,
    sellerRating,
    sellerRatingLabel,
    imgLoadingAttrs,
    hasValidSellerId,
    sellerId: item.sellerId || '',
    sellerDisplayName,
    sellerIsVerified: Boolean(item.sellerIsVerified),
    formattedSellerLocation,
    productHref,
    fullWarrantyLabel,
    conciseWarrantyLabel,
    conditionBadge,
    mainCategoryLabel,
    standardizedPartPosition,
    compatibleSetBadgeText,
    vehicleLabel,
    make: item.make || '',
    model: item.model || '',
    category: item.category || '',
    subcategory: item.subcategory || '',
    engineCC: normalizedEngineCC,
    engineCCLabel,
    distanceLabel,
    priceNum,
    retailPriceNum,
    tradePriceNum
  };
}

/**
 * Render a marketplace product card.
 * @param {object} item Listing record
 * @param {object} [options]
 * @param {'ar'|'en'} [options.lang='ar']
 * @param {number} [options.index=0]
 * @param {'full'|'compact'} [options.variant='full']
 * @param {boolean} [options.isFavourite] Favourite toggle state (full card)
 * @param {boolean} [options.isCompared] Compare toggle state (full card)
 * @param {string} [options.shareUrl] Absolute URL used in the WhatsApp share link
 * @param {boolean} [options.showActions=true] Show favourite/share/compare hooks (full card)
 * @returns {string} HTML string
 */
export function renderMarketplaceProductCard(item, {
  lang = 'ar',
  index = 0,
  variant = 'full',
  isFavourite,
  isCompared,
  shareUrl,
  showActions = true
} = {}) {
  const vm = buildProductCardViewModel(item, { lang, index });
  const esc = escapeCardHtml;
  const en = lang === 'en';

  const illustrativeLabel = en ? 'Illustrative image' : 'صورة توضيحية';
  const photoBadgeHtml = (!vm.isPlaceholder && vm.photoCount > 1)
    ? `<span data-photo-count-badge data-photo-count="${vm.photoCount}" class="pointer-events-none absolute bottom-1.5 start-1.5 z-[2] inline-flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white" aria-label="${esc(en ? `${vm.photoCount} photos` : `${vm.photoCount} صور`)}"><span class="material-symbols-outlined text-[13px] leading-none" aria-hidden="true">photo_library</span><span dir="ltr">${vm.photoCount}</span></span>`
    : '';
  const illustrativeBadgeHtml = vm.isPlaceholder
    ? `<span data-illustrative-image-label class="pointer-events-none absolute bottom-1.5 start-1.5 z-[2] inline-flex items-center rounded-full bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#475569]">${illustrativeLabel}</span>`
    : '';

  // Resized src/srcset when the provider supports it; on error fall back to
  // the original photo first, then to the part placeholder.
  const thumbImgHtml = ({ widths, sizes, width, height, loadingAttrs, extraClass = '' }) => {
    const src = buildListingThumbnailUrl(vm.photo, widths[0]);
    const transformed = widths
      .map((w) => ({ w, url: buildListingThumbnailUrl(vm.photo, w) }))
      .filter((entry) => entry.url !== vm.photo);
    const srcsetAttr = transformed.length
      ? ` srcset="${esc(transformed.map((entry) => `${entry.url} ${entry.w}w`).join(', '))}" sizes="${esc(sizes)}"`
      : '';
    const alt = vm.isPlaceholder ? `${vm.partName} — ${illustrativeLabel}` : vm.partName;
    return `<img class="block h-full w-full rounded-md ${vm.isPlaceholder ? 'object-contain opacity-60 grayscale' : 'object-cover'} ${extraClass}" src="${esc(src)}"${srcsetAttr} alt="${esc(alt)}" width="${width}" height="${height}" ${loadingAttrs} referrerPolicy="no-referrer" data-original-src="${esc(vm.photo)}" data-placeholder-src="${esc(vm.fallbackPhoto)}" onerror="var s=this.dataset.fallbackStage||'0';this.removeAttribute('srcset');this.removeAttribute('sizes');if(s==='0'&&this.dataset.originalSrc&&this.getAttribute('src')!==this.dataset.originalSrc){this.dataset.fallbackStage='1';this.src=this.dataset.originalSrc;}else{this.onerror=null;this.src=this.dataset.placeholderSrc||'';}" data-preserve-language>`;
  };

  const warrantyBadgeHtml = vm.hasWarranty
    ? `<span data-warranty-badge title="${esc(vm.fullWarrantyLabel)}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-emerald-50 border border-emerald-200 text-[12px] font-bold text-emerald-800 whitespace-nowrap"><span class="material-symbols-outlined text-[13px] leading-none" aria-hidden="true">shield</span><span>${esc(vm.conciseWarrantyLabel)}</span></span>`
    : '';

  const availabilityHtml = (vm.stockLabel || vm.reservedLabel || vm.lastVerifiedLabel)
    ? `<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1.5 text-[12px]">
        ${vm.stockLabel ? `<span data-stock-label class="font-bold ${vm.availableQuantity > 0 ? 'text-emerald-700' : 'text-red-700'}">${esc(vm.stockLabel)}</span>` : ''}
        ${vm.reservedLabel ? `<span data-reserved-label class="font-semibold text-amber-700">${esc(vm.reservedLabel)}</span>` : ''}
        ${vm.lastVerifiedLabel ? `<span data-last-verified-label class="inline-flex items-center gap-1.5 font-medium text-[#475569]"><span data-availability-dot aria-hidden="true" class="inline-block h-2 w-2 shrink-0 rounded-full ${vm.lastVerifiedAgeDays !== null && vm.lastVerifiedAgeDays <= 7 ? 'bg-emerald-500' : vm.lastVerifiedAgeDays !== null && vm.lastVerifiedAgeDays <= 30 ? 'bg-amber-500' : 'bg-[#94A3B8]'}"></span><span>${esc(vm.lastVerifiedLabel)}${vm.lastVerifiedRelativeLabel ? ` (${esc(vm.lastVerifiedRelativeLabel)})` : ''}</span></span>` : ''}
      </div>`
    : '';

  const ratingHtml = vm.sellerRating
    ? `<span data-seller-rating class="inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#92400E]" aria-label="${esc(en ? `Seller rating ${vm.sellerRating.average.toFixed(1)} from ${vm.sellerRating.count} reviews` : `تقييم التاجر ${vm.sellerRating.average.toFixed(1)} من ${vm.sellerRating.count} تقييم`)}"><span class="material-symbols-outlined text-[14px] leading-none text-amber-500" style="font-variation-settings: &quot;FILL&quot; 1;" aria-hidden="true">star</span><span dir="ltr">${esc(vm.sellerRatingLabel)}</span></span>`
    : '';

  if (variant === 'compact') {
    const priceHtml = vm.priceNum > 0
      ? `<div class="flex items-baseline gap-1 whitespace-nowrap">
          <span dir="ltr" class="font-heading text-[15px] font-bold text-[#0F172A] tabular-nums leading-none">${vm.priceNum.toLocaleString('en-US')}</span>
          <span class="text-[11px] font-medium text-[#64748B]">${en ? 'EGP' : 'ج.م'}</span>
        </div>`
      : `<span data-contact-for-price class="font-heading text-[12px] font-semibold text-amber-700 whitespace-nowrap">${en ? 'Contact for price' : 'السعر عند التواصل'}</span>`;

    return `
      <a href="${vm.productHref}" data-visual-product-card data-id="${esc(vm.id)}"${vm.isPlaceholder ? ' data-placeholder-card="true"' : ''} class="group block bg-white rounded-[10px] border border-[#CBD5E1] p-3 hover:border-[#2B6CB0] hover:shadow-sm transition-all">
        <div class="flex items-start gap-2.5">
          <div class="relative w-[72px] aspect-[4/3] shrink-0 rounded-[10px] bg-[#F8FAFC] border border-[#E2E8F0] p-1 overflow-hidden">
            ${thumbImgHtml({ widths: [144, 216], sizes: '72px', width: 72, height: 54, loadingAttrs: 'loading="lazy" decoding="async"', extraClass: vm.isPlaceholder ? 'p-1.5' : '' })}
            ${photoBadgeHtml}
            ${illustrativeBadgeHtml}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-start justify-between gap-2">
              <h4 class="font-heading text-[13px] font-bold text-[#0F172A] leading-snug line-clamp-2 group-hover:text-[#2B6CB0] transition-colors" data-preserve-language>${esc(vm.partName)}</h4>
              ${priceHtml}
            </div>
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-1.5 text-[11px] text-[#475569]">
              ${vm.vehicleLabel ? `<span data-vehicle-badge class="inline-flex items-center gap-1 font-bold text-amber-900" data-preserve-language><span class="material-symbols-outlined text-[12px] text-amber-700" aria-hidden="true">directions_car</span><span>${esc(vm.vehicleLabel)}</span></span><span aria-hidden="true">·</span>` : ''}
              <span data-part-condition-badge data-part-type="${esc(vm.conditionBadge.partType)}" class="font-semibold text-[#1D4ED8]">${esc(vm.conditionBadge.shortLabel)}</span>
              ${vm.engineCCLabel ? `<span aria-hidden="true">·</span><span data-engine-cc-badge data-engine-cc="${esc(vm.engineCC)}" dir="ltr" class="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[10px] font-bold whitespace-nowrap" data-preserve-language>${esc(vm.engineCCLabel)}</span>` : ''}
              ${vm.standardizedPartPosition ? `<span aria-hidden="true">·</span><span data-part-position-badge class="font-medium text-[#334155]" data-preserve-language>${esc(vm.standardizedPartPosition)}</span>` : ''}
              ${vm.compatibleSetBadgeText ? `<span data-compatible-set-badge class="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-semibold whitespace-nowrap" data-preserve-language>${esc(vm.compatibleSetBadgeText)}</span>` : ''}
            </div>
            ${availabilityHtml}
            <div class="flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
              <span class="truncate font-medium text-[#334155]" data-preserve-language>
                ${esc(vm.sellerDisplayName)}${vm.sellerIsVerified ? `<span data-verified-seller-badge class="inline-flex items-center align-middle mr-0.5 text-[#15803D]" title="${en ? 'Verified Seller' : 'تاجر موثق'}"><span class="material-symbols-outlined text-[13px] leading-none" style="font-variation-settings: &quot;FILL&quot; 1;">verified</span></span>` : ''}
              </span>
              ${ratingHtml}
              ${vm.hasWarranty ? `<span data-warranty-badge title="${esc(vm.fullWarrantyLabel)}" class="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-bold text-emerald-800"><span class="material-symbols-outlined text-[12px] leading-none" aria-hidden="true">shield</span>${esc(vm.conciseWarrantyLabel)}</span>` : ''}
            </div>
          </div>
        </div>
      </a>
    `;
  }

  // Default: 'full' marketplace storefront row card. The title link is a
  // stretched link covering the whole card; seller link, CTA and the
  // favourite/share/compare hooks sit above it (relative z-10), so there
  // are no nested links.
  const sellerNameHtml = vm.hasValidSellerId
    ? `<a href="/seller_profile?id=${encodeURIComponent(vm.sellerId)}" class="relative z-10 inline-block py-1 -my-1 text-[14px] font-medium text-[#1E293B] hover:text-[#0F172A] hover:underline" data-preserve-language>${esc(vm.sellerDisplayName)}</a>`
    : `<span class="text-[14px] font-medium text-[#1E293B]" data-preserve-language>${esc(vm.sellerDisplayName)}</span>`;

  const thumbnailHtml = `
    <div class="relative w-[112px] aspect-[4/3] sm:w-[140px] shrink-0 rounded-[10px] bg-[#F8FAFC] border border-[#E2E8F0] p-1 overflow-hidden">
      ${thumbImgHtml({ widths: [224, 280], sizes: '(min-width: 640px) 140px, 112px', width: 112, height: 84, loadingAttrs: vm.imgLoadingAttrs, extraClass: vm.isPlaceholder ? 'p-3' : '' })}
      ${photoBadgeHtml}
      ${illustrativeBadgeHtml}
    </div>`;

  const productInfoHtml = `
    <div class="flex-1 min-w-0">
      <h3 class="font-heading text-[15px] font-semibold text-[#0F172A] leading-snug" data-preserve-language>
        <a href="${vm.productHref}" data-product-link class="hover:underline"><span class="absolute inset-0 z-[1]" aria-hidden="true"></span>${esc(vm.partName)}</a>
      </h3>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5">
        ${vm.vehicleLabel ? `<span data-vehicle-badge dir="auto" title="${esc(vm.vehicleLabel)}" class="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-[6px] bg-amber-50 border border-amber-200 text-amber-900 text-[12px] font-bold leading-none whitespace-nowrap" data-preserve-language><span class="material-symbols-outlined text-[14px] leading-none text-amber-700 shrink-0" aria-hidden="true">directions_car</span><span class="truncate">${renderBidiIsolatedText(vm.vehicleLabel)}</span></span>` : ''}
        <span data-part-condition-badge data-part-type="${esc(vm.conditionBadge.partType)}" title="${esc(vm.conditionBadge.detailLabel)}" class="inline-flex items-center px-2 py-0.5 rounded-[6px] border text-[12px] font-semibold whitespace-nowrap ${esc(vm.conditionBadge.badgeClass)}">${esc(vm.conditionBadge.shortLabel)}</span>
        ${vm.engineCCLabel ? `<span data-engine-cc-badge data-engine-cc="${esc(vm.engineCC)}" dir="ltr" class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-slate-100 border border-slate-200 text-[#0F172A] font-mono text-[11.5px] font-bold whitespace-nowrap" data-preserve-language>${esc(vm.engineCCLabel)}</span>` : ''}
        ${vm.mainCategoryLabel ? `<span data-main-category-badge class="inline-flex items-center text-[12px] font-medium text-[#64748B] whitespace-nowrap" data-preserve-language>${esc(vm.mainCategoryLabel)}</span>` : ''}
        ${vm.standardizedPartPosition ? `<span data-part-position-badge class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] text-[12px] font-medium whitespace-nowrap" data-preserve-language>${esc(vm.standardizedPartPosition)}</span>` : ''}
        ${vm.compatibleSetBadgeText ? `<span data-compatible-set-badge class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#FEF3C7] text-[#92400E] text-[12px] font-semibold whitespace-nowrap" data-preserve-language>${esc(vm.compatibleSetBadgeText)}</span>` : ''}
        ${warrantyBadgeHtml}
      </div>
      ${availabilityHtml}
    </div>
  `;

  const locationLineHtml = (vm.formattedSellerLocation || vm.distanceLabel)
    ? `<div class="text-[12px] text-[#64748B] mt-0.5 leading-snug" data-preserve-language>
        ${vm.formattedSellerLocation ? `<p data-seller-address title="${esc(vm.formattedSellerLocation)}" class="truncate">${renderBidiIsolatedText(vm.formattedSellerLocation)}</p>` : ''}
        ${vm.distanceLabel ? `<p data-seller-distance class="font-bold text-emerald-700">${esc(vm.distanceLabel)}</p>` : ''}
      </div>`
    : '';

  const sellerSegmentHtml = `
    <div class="min-w-0 pt-3 mt-3 lg:pt-0 lg:mt-0 border-t lg:border-t-0 lg:ps-4 lg:pe-4" data-seller-segment="true">
      <div class="leading-snug">
        ${sellerNameHtml}${vm.sellerIsVerified ? `<span data-verified-seller-badge class="inline-flex items-center align-middle mr-1 text-[#15803D]" title="${en ? 'Verified Seller' : 'تاجر موثق'}"><span class="material-symbols-outlined text-[15px] leading-none" style="font-variation-settings: &quot;FILL&quot; 1;">verified</span></span>` : ''}
      </div>
      ${ratingHtml ? `<div class="mt-0.5">${ratingHtml}</div>` : ''}
      ${locationLineHtml}
    </div>
  `;

  const favourite = Boolean(isFavourite ?? item?.isFavourite ?? item?.isFavorite);
  const compared = Boolean(isCompared ?? item?.isCompared);
  const shareTarget = String(shareUrl || '').trim() || vm.productHref;
  const whatsAppShareHref = `https://wa.me/?text=${encodeURIComponent(`${vm.partName}\n${shareTarget}`)}`;
  const iconBtnBase = 'relative z-10 inline-flex h-11 min-h-[44px] min-w-[44px] w-11 items-center justify-center rounded-[8px] border transition-colors shrink-0';
  const compareBtnBase = 'relative z-10 inline-flex h-11 min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border px-2.5 text-[12px] font-semibold leading-none transition-colors whitespace-nowrap';
  const favLabel = en ? (favourite ? 'Remove from favourites' : 'Add to favourites') : (favourite ? 'شيل من المفضلة' : 'ضيف للمفضلة');
  const shareLabel = en ? 'Share on WhatsApp' : 'مشاركة عبر واتساب';
  const compareLabel = en ? (compared ? 'Remove from compare' : 'Add to compare') : (compared ? 'شيل من المقارنة' : 'ضيف للمقارنة');
  const actionsHtml = showActions ? `
    <div class="grid grid-cols-[44px_44px_minmax(0,1fr)] items-stretch gap-2 mt-2.5" data-card-actions>
      <button type="button" data-favourite-toggle data-id="${esc(vm.id)}" aria-pressed="${favourite ? 'true' : 'false'}" aria-label="${esc(favLabel)}" title="${esc(favLabel)}" class="${iconBtnBase} ${favourite ? 'border-red-200 bg-red-50 text-red-700' : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'}">
        <span class="material-symbols-outlined text-[19px] leading-none" style="font-variation-settings: &quot;FILL&quot; ${favourite ? '1' : '0'};" aria-hidden="true">favorite</span>
      </button>
      <a data-share-listing data-id="${esc(vm.id)}" href="${esc(whatsAppShareHref)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(shareLabel)}" title="${esc(shareLabel)}" class="${iconBtnBase} border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]">
        <span class="material-symbols-outlined text-[18px] leading-none" aria-hidden="true">share</span>
      </a>
      <button type="button" data-compare-toggle data-id="${esc(vm.id)}" aria-pressed="${compared ? 'true' : 'false'}" aria-label="${esc(compareLabel)}" title="${esc(compareLabel)}" class="${compareBtnBase} ${compared ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'}">
        <span class="material-symbols-outlined text-[17px] leading-none" aria-hidden="true">compare_arrows</span>
        <span>${en ? 'Compare' : 'مقارنة'}</span>
      </button>
      <button type="button" data-add-to-cart data-cta-secondary data-id="${esc(vm.id)}" data-seller-id="${esc(vm.sellerId)}" data-seller-name="${esc(vm.sellerDisplayName)}" data-part-name="${esc(vm.partName)}" data-price="${vm.priceNum > 0 ? vm.priceNum : ''}" data-price-type="${vm.tradePriceNum > 0 ? 'trade' : 'retail'}" data-photo-url="${esc(vm.isPlaceholder ? '' : vm.photo)}" data-make="${esc(vm.make)}" data-model="${esc(vm.model)}" data-category="${esc(vm.category)}" data-subcategory="${esc(vm.subcategory)}" data-listing-engine-cc="${esc(vm.engineCC || '')}" aria-label="${esc(en ? 'Add to cart' : 'ضيف للسلة')}" title="${esc(en ? 'Add to cart' : 'ضيف للسلة')}" class="${compareBtnBase} col-span-3 w-full border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC] hover:border-[#94A3B8]">
        <span class="material-symbols-outlined text-[17px] leading-none" aria-hidden="true">shopping_cart</span>
        <span>${en ? 'Add to cart' : 'ضيف للسلة'}</span>
      </button>
    </div>` : '';

  const pricingActionHtml = `
    <div class="w-full min-w-0">
      <div class="flex items-center justify-between gap-2 w-full min-w-0">
        ${vm.priceNum > 0 ? `
        <div class="flex flex-wrap items-baseline gap-1 min-w-0 whitespace-nowrap">
          <span dir="ltr" class="inline-block font-heading text-[19px] font-bold text-[#0F172A] tabular-nums leading-none">${vm.priceNum.toLocaleString('en-US')}</span>
          <span class="text-[12px] font-medium text-[#64748B]">${en ? 'EGP' : 'ج.م'}</span>
          ${vm.tradePriceNum > 0 ? `<span data-trade-price-badge class="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">${en ? 'Workshop price' : 'سعر الورشة'}</span>${vm.retailPriceNum > 0 && vm.retailPriceNum !== vm.tradePriceNum ? `<span dir="ltr" class="text-[12px] text-[#94A3B8] line-through tabular-nums">${vm.retailPriceNum.toLocaleString('en-US')}</span>` : ''}` : ''}
        </div>
        ` : `
        <span data-contact-for-price class="font-heading text-[12px] font-semibold text-amber-700 leading-snug min-w-0">${en ? 'Contact for price' : 'السعر عند التواصل'}</span>
        `}
      </div>
      <a href="${vm.productHref}" data-order-cta data-cta-primary class="relative z-10 mt-2.5 w-full min-h-[48px] px-3 py-2.5 bg-black text-white border border-black rounded-[8px] text-[14px] font-bold hover:bg-[#1E293B] hover:border-[#1E293B] transition-colors duration-150 text-center inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
        <span class="material-symbols-outlined text-[18px] leading-none" aria-hidden="true">shopping_bag</span>
        <span>${en ? 'Place Order' : 'طلب شراء'}</span>
      </a>
      ${actionsHtml}
    </div>
  `;

  return `
    <article class="relative bg-white rounded-[12px] border border-[#E2E8F0] px-5 py-4 hover:border-[#CBD5E1] transition-colors" data-listing-card data-id="${esc(vm.id)}"${vm.isPlaceholder ? ' data-placeholder-card="true"' : ''}>
      <div class="flex flex-col lg:grid lg:grid-cols-[minmax(0,52fr)_minmax(0,24fr)_minmax(196px,24fr)] lg:items-center">
        <div class="min-w-0 flex items-start gap-3.5 lg:pe-4">
          ${thumbnailHtml}
          ${productInfoHtml}
        </div>
        ${sellerSegmentHtml}
        <div class="min-w-0 pt-3 mt-3 lg:pt-0 lg:mt-0 border-t lg:border-t-0 lg:border-s border-[#E2E8F0] lg:ps-4 flex items-center justify-between gap-2.5">
          ${pricingActionHtml}
        </div>
      </div>
    </article>
  `;
}
