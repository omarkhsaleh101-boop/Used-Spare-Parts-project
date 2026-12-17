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
} from '../../product-categories.js';
import {
  getPartPlaceholderUrl,
  isPartPlaceholderUrl,
  resolveProductThumbnail
} from './part-placeholders.js';
import { formatWarrantyLabel } from './warranty-policy.js';
import { formatPartConditionBadge } from './part-condition.js';
import { formatEngineCCLabel, normalizeEngineCC } from '../data/engineDisplacements.js';
import { formatVehicleDisplay } from './vehicle-catalog.js';
import { formatDistanceLabel } from './seller-location-map.js';

export function escapeCardHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatConciseWarrantyLabel(warrantyDays, lang = 'ar') {
  const days = Math.max(1, Math.min(365, Math.round(Number(warrantyDays) || 14)));
  if (lang === 'en') {
    return `${days}-day warranty`;
  }
  if (days === 1) return 'ضمان يوم واحد';
  if (days === 2) return 'ضمان يومين';
  if (days >= 3 && days <= 10) return `ضمان ${days} أيام`;
  return `ضمان ${days} يوم`;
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
  const photo = resolveProductThumbnail(item);
  const fallbackPhoto = getPartPlaceholderUrl(item);
  const isPlaceholder = isPartPlaceholderUrl(photo);
  const imgLoadingAttrs = index < 2
    ? 'loading="eager" fetchpriority="high" decoding="sync"'
    : 'loading="lazy" decoding="async"';

  const hasValidSellerId = UUID_RE.test(String(item.sellerId || '').trim());
  const productHref = `/product_info_page?id=${encodeURIComponent(item.id || '')}`;

  const warrantyDaysNum = Math.max(1, Math.min(365, Math.round(Number(item.warrantyDays) || 14)));
  const fullWarrantyLabel = formatWarrantyLabel(warrantyDaysNum, lang);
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
  const defaultLocation = lang === 'en' ? 'Greater Cairo' : 'القاهرة الكبرى';
  const formattedSellerLocation = String(item.sellerLocation || defaultLocation)
    .split(/\s*[،,•·|]\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' • ') || defaultLocation;

  const priceNum = Number(item.price) || 0;
  const distanceLabel = Number.isFinite(item._distanceKm) ? formatDistanceLabel(item._distanceKm, lang) : '';
  const normalizedEngineCC = normalizeEngineCC(item.engineCC ?? item.engine_cc ?? '');
  const engineCCLabel = (normalizedEngineCC && normalizedEngineCC !== 'all')
    ? formatEngineCCLabel(normalizedEngineCC, lang, { compact: true })
    : '';
  const vehicleLabel = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year }, lang);

  return {
    id: item.id || '',
    partName: resolvedPartName,
    photo,
    fallbackPhoto,
    isPlaceholder,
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
    engineCC: normalizedEngineCC,
    engineCCLabel,
    distanceLabel,
    priceNum
  };
}

/**
 * Render a marketplace product card.
 * @param {object} item Listing record
 * @param {object} [options]
 * @param {'ar'|'en'} [options.lang='ar']
 * @param {number} [options.index=0]
 * @param {'full'|'compact'} [options.variant='full']
 * @returns {string} HTML string
 */
export function renderMarketplaceProductCard(item, { lang = 'ar', index = 0, variant = 'full' } = {}) {
  const vm = buildProductCardViewModel(item, { lang, index });
  const esc = escapeCardHtml;

  if (variant === 'compact') {
    const thumbHtml = vm.isPlaceholder
      ? `<div class="w-12 h-12 shrink-0 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] overflow-hidden flex items-center justify-center p-1.5">
          <img class="w-full h-full object-contain" src="${esc(vm.photo)}" alt="${esc(vm.partName)}" width="48" height="48" loading="lazy" decoding="async" referrerPolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(vm.fallbackPhoto)}';" data-preserve-language>
        </div>`
      : `<div class="w-12 h-12 shrink-0 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] overflow-hidden flex items-center justify-center">
          <img class="w-full h-full object-cover" src="${esc(vm.photo)}" alt="${esc(vm.partName)}" width="48" height="48" loading="lazy" decoding="async" referrerPolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(vm.fallbackPhoto)}';" data-preserve-language>
        </div>`;

    const priceHtml = vm.priceNum > 0
      ? `<div class="flex items-baseline gap-1 whitespace-nowrap">
          <span dir="ltr" class="font-heading text-[15px] font-bold text-[#0F172A] tabular-nums leading-none">${vm.priceNum.toLocaleString()}</span>
          <span class="text-[11px] font-medium text-[#64748B]">${lang === 'en' ? 'EGP' : 'ج.م'}</span>
        </div>`
      : `<span class="font-heading text-[12px] font-semibold text-amber-700 whitespace-nowrap">${lang === 'en' ? 'Contact for price' : 'السعر عند التواصل'}</span>`;

    return `
      <a href="${vm.productHref}" data-visual-product-card data-id="${esc(vm.id)}"${vm.isPlaceholder ? ' data-placeholder-card="true"' : ''} class="group block bg-white rounded-[10px] border border-[#CBD5E1] p-3 hover:border-[#2B6CB0] hover:shadow-sm transition-all">
        <div class="flex items-start gap-2.5">
          ${thumbHtml}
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
            <div class="flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
              <span class="truncate font-medium text-[#334155]" data-preserve-language>
                ${esc(vm.sellerDisplayName)}${vm.sellerIsVerified ? `<span data-verified-seller-badge class="inline-flex items-center align-middle mr-0.5 text-[#15803D]" title="${lang === 'en' ? 'Verified Seller' : 'تاجر موثق'}"><span class="material-symbols-outlined text-[13px] leading-none" style="font-variation-settings: &quot;FILL&quot; 1;">verified</span></span>` : ''}
              </span>
              <span data-warranty-badge title="${esc(vm.fullWarrantyLabel)}" class="shrink-0 font-semibold text-[#15803D]">${esc(vm.conciseWarrantyLabel)}</span>
            </div>
          </div>
        </div>
      </a>
    `;
  }

  // Default: 'full' marketplace storefront row card (identical to /listing_page/code.html)
  const sellerNameHtml = vm.hasValidSellerId
    ? `<a href="/seller_profile?id=${encodeURIComponent(vm.sellerId)}" class="text-[14px] font-medium text-[#1E293B] hover:text-[#0F172A] hover:underline" data-preserve-language>${esc(vm.sellerDisplayName)}</a>`
    : `<span class="text-[14px] font-medium text-[#1E293B]" data-preserve-language>${esc(vm.sellerDisplayName)}</span>`;

  const thumbnailHtml = vm.isPlaceholder
    ? `<a href="${vm.productHref}" class="w-16 h-16 shrink-0 rounded-[10px] bg-[#F8FAFC] overflow-hidden flex items-center justify-center p-2">
        <img class="w-full h-full object-contain" src="${esc(vm.photo)}" alt="${esc(vm.partName)}" width="64" height="64" ${vm.imgLoadingAttrs} onerror="this.onerror=null;this.src='${esc(vm.fallbackPhoto)}';" data-preserve-language>
      </a>`
    : `<a href="${vm.productHref}" class="w-16 h-16 shrink-0 rounded-[10px] bg-[#F8FAFC] overflow-hidden flex items-center justify-center">
        <img class="w-full h-full object-cover" src="${esc(vm.photo)}" alt="${esc(vm.partName)}" width="64" height="64" ${vm.imgLoadingAttrs} onerror="this.onerror=null;this.src='${esc(vm.fallbackPhoto)}';" data-preserve-language>
      </a>`;

  const productInfoHtml = `
    <div class="flex-1 min-w-0">
      <h3 class="font-heading text-[15px] font-semibold text-[#0F172A] leading-snug" data-preserve-language>
        <a href="${vm.productHref}" class="hover:underline">${esc(vm.partName)}</a>
      </h3>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5">
        ${vm.vehicleLabel ? `<span data-vehicle-badge class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-amber-50 border border-amber-200 text-amber-900 text-[12px] font-bold whitespace-nowrap" data-preserve-language><span class="material-symbols-outlined text-[13px] text-amber-700" aria-hidden="true">directions_car</span><span>${esc(vm.vehicleLabel)}</span></span>` : ''}
        <span data-part-condition-badge data-part-type="${esc(vm.conditionBadge.partType)}" class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#EFF6FF] text-[#1D4ED8] text-[12px] font-medium whitespace-nowrap">
          ${esc(vm.conditionBadge.shortLabel)}
        </span>
        ${vm.engineCCLabel ? `<span data-engine-cc-badge data-engine-cc="${esc(vm.engineCC)}" dir="ltr" class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-slate-100 border border-slate-200 text-[#0F172A] font-mono text-[11.5px] font-bold whitespace-nowrap" data-preserve-language>${esc(vm.engineCCLabel)}</span>` : ''}
        ${vm.mainCategoryLabel ? `<span data-main-category-badge class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#F1F5F9] text-[#475569] text-[12px] font-medium whitespace-nowrap" data-preserve-language>${esc(vm.mainCategoryLabel)}</span>` : ''}
        ${vm.standardizedPartPosition ? `<span data-part-position-badge class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] text-[12px] font-medium whitespace-nowrap" data-preserve-language>${esc(vm.standardizedPartPosition)}</span>` : ''}
        ${vm.compatibleSetBadgeText ? `<span data-compatible-set-badge class="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#FEF3C7] text-[#92400E] text-[12px] font-semibold whitespace-nowrap" data-preserve-language>${esc(vm.compatibleSetBadgeText)}</span>` : ''}
        <span data-warranty-badge title="${esc(vm.fullWarrantyLabel)}" class="inline-flex items-center gap-1 text-[12px] font-medium text-[#15803D] whitespace-nowrap">
          <span aria-hidden="true">•</span>
          <span>${esc(vm.conciseWarrantyLabel)}</span>
        </span>
      </div>
    </div>
  `;

  const sellerSegmentHtml = `
    <div class="min-w-0 pt-3 mt-3 lg:pt-0 lg:mt-0 border-t lg:border-t-0 lg:ps-4 lg:pe-4" data-seller-segment="true">
      <div class="leading-snug">
        ${sellerNameHtml}${vm.sellerIsVerified ? `<span data-verified-seller-badge class="inline-flex items-center align-middle mr-1 text-[#15803D]" title="${lang === 'en' ? 'Verified Seller' : 'تاجر موثق'}"><span class="material-symbols-outlined text-[15px] leading-none" style="font-variation-settings: &quot;FILL&quot; 1;">verified</span></span>` : ''}
      </div>
      <p class="text-[12px] text-[#64748B] mt-0.5 leading-snug" data-preserve-language>${esc(vm.formattedSellerLocation)}${vm.distanceLabel ? ` · <span class="font-bold text-emerald-700">${esc(vm.distanceLabel)}</span>` : ''}</p>
    </div>
  `;

  const pricingActionHtml = `
    <div class="flex items-center justify-between gap-3 w-full">
      ${vm.priceNum > 0 ? `
      <div class="flex items-baseline gap-1 whitespace-nowrap">
        <span dir="ltr" class="inline-block font-heading text-[19px] font-bold text-[#0F172A] tabular-nums leading-none">${vm.priceNum.toLocaleString()}</span>
        <span class="text-[12px] font-medium text-[#64748B]">${lang === 'en' ? 'EGP' : 'ج.م'}</span>
      </div>
      ` : `
      <span class="font-heading text-[13px] font-semibold text-amber-700 whitespace-nowrap">${lang === 'en' ? 'Contact for price' : 'السعر عند التواصل'}</span>
      `}
      <a href="${vm.productHref}" class="min-h-[38px] px-3.5 py-2 bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1] rounded-[8px] text-[13px] font-semibold hover:bg-[#0F172A] hover:text-white hover:border-[#0F172A] transition-colors duration-150 text-center inline-flex items-center justify-center whitespace-nowrap shrink-0">
        ${lang === 'en' ? 'Place Order' : 'طلب شراء'}
      </a>
    </div>
  `;

  return `
    <article class="bg-white rounded-[12px] border border-[#E2E8F0] px-5 py-4 hover:border-[#CBD5E1] transition-colors" data-id="${esc(vm.id)}"${vm.isPlaceholder ? ' data-placeholder-card="true"' : ''}>
      <div class="flex flex-col lg:grid lg:grid-cols-[minmax(0,52fr)_minmax(0,24fr)_minmax(196px,24fr)] lg:items-center">
        <div class="min-w-0 flex items-center gap-3.5 lg:pe-4">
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
