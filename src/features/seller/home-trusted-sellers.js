// Real trusted-seller cards for the landing page.
//
// Data comes from the public GET /api/sellers directory, which only returns
// verified, non-suspended sellers (see loadActiveSellerProfiles in
// server.js), already sorted by rating. We still filter client-side so a
// shape change can never surface an unverified seller here.
//
// Only real fields are shown: store name, city/governorate, specialisation
// derived from the seller's actual listings (stockedVehicles/categories),
// verified badge, and a rating only when real ratings exist. No stock
// counts, warranty percentages, or other invented numbers.

import { escapeHtml, sanitizeImageUrl } from '../../shared/lib/html-utils.js';
import { apiUrl } from '../../shared/lib/api-client.js';
import { favouriteSellerButtonHtml } from './workshop-trade.js';

export const TRUSTED_SELLERS_LIMIT = 4;

export function selectTrustedSellers(sellers, limit = TRUSTED_SELLERS_LIMIT) {
  const list = (Array.isArray(sellers) ? sellers : [])
    .filter(seller => seller
      && seller.isVerified === true
      && String(seller.id || '').trim()
      && String(seller.storeName || '').trim());
  list.sort((a, b) => {
    const aRated = Number(a.ratingSummary?.count) > 0;
    const bRated = Number(b.ratingSummary?.count) > 0;
    if (aRated !== bRated) return aRated ? -1 : 1;
    const avgDiff = (Number(b.ratingSummary?.average) || 0) - (Number(a.ratingSummary?.average) || 0);
    if (avgDiff) return avgDiff;
    const countDiff = (Number(b.ratingSummary?.count) || 0) - (Number(a.ratingSummary?.count) || 0);
    if (countDiff) return countDiff;
    // Ordering only — inventory counts are never displayed on these cards.
    const listingsDiff = (Number(b.activeListingsCount) || 0) - (Number(a.activeListingsCount) || 0);
    if (listingsDiff) return listingsDiff;
    return String(a.storeName).localeCompare(String(b.storeName), 'ar');
  });
  return list.slice(0, Math.max(0, limit));
}

export function trustedSellerSpecialty(seller) {
  const vehicles = Array.isArray(seller?.stockedVehicles) ? seller.stockedVehicles : [];
  const vehicleLabels = vehicles
    .slice(0, 2)
    .map(vehicle => {
      const make = String(vehicle?.makeAr || vehicle?.makeEn || '').trim();
      if (!make) return '';
      const models = (Array.isArray(vehicle.models) ? vehicle.models : [])
        .slice(0, 2)
        .map(model => String(model?.modelAr || model?.modelEn || '').trim())
        .filter(Boolean);
      return models.length ? `${make} ${models.join('، ')}` : make;
    })
    .filter(Boolean);
  if (vehicleLabels.length) return vehicleLabels.join(' · ');
  const categories = (Array.isArray(seller?.categories) ? seller.categories : [])
    .map(category => String(category || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return categories.join('، ');
}

export function trustedSellerLocation(seller) {
  const region = [seller?.governorate, seller?.area]
    .map(value => String(value || '').trim())
    .filter(Boolean)
    .join('، ');
  return region || String(seller?.location || '').trim();
}

export function renderTrustedSellerCard(seller) {
  const storeName = String(seller.storeName || '').trim();
  const profileHref = `/seller_profile?id=${encodeURIComponent(String(seller.id || ''))}`;
  const location = trustedSellerLocation(seller);
  const specialty = trustedSellerSpecialty(seller);
  const ratingCount = Number(seller.ratingSummary?.count) || 0;
  const ratingAverage = Number(seller.ratingSummary?.average) || 0;
  const photoUrl = sanitizeImageUrl(
    seller.photoUrl || seller.logoUrl || seller.avatarUrl || seller.imageUrl || ''
  );
  const initial = storeName.charAt(0) || 'ت';

  const initialAvatar = `<span class="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-surface-container border border-slate-200 flex items-center justify-center font-headline-sm font-bold text-on-surface shrink-0" aria-hidden="true" data-preserve-language>${escapeHtml(initial)}</span>`;
  const avatar = photoUrl
    ? `<img src="${escapeHtml(photoUrl)}" alt="" width="48" height="48" loading="lazy" decoding="async" class="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover border border-slate-200 shrink-0" onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='flex'">${initialAvatar.replace('class="w-11', 'style="display:none" class="w-11')}`
    : initialAvatar;

  // Keep "3 تقييم" as its own text node so seller-locale.js translates it cleanly
  // while avoiding RTL/LTR bidi reversal inside parentheses.
  const rating = ratingCount > 0 && ratingAverage > 0
    ? `<span class="text-slate-300" aria-hidden="true">·</span><span class="inline-flex items-center gap-1 text-xs font-bold text-on-surface shrink-0">
<span class="material-symbols-outlined text-[15px] leading-none text-amber-500" style="font-variation-settings:'FILL' 1;" data-icon="star" aria-hidden="true">star</span>
<span class="tabular-nums">${ratingAverage.toFixed(1)}</span>
<span class="font-normal text-on-surface-variant">(<span class="tabular-nums">${ratingCount} تقييم</span>)</span>
</span>`
    : '';

  const specialtyRow = specialty
    ? `<div class="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-col gap-0.5 text-xs">
<span class="text-[11px] text-on-surface-variant">التخصص:</span>
<span class="font-bold text-on-surface leading-snug line-clamp-2" data-preserve-language>${escapeHtml(specialty)}</span>
</div>`
    : '';

  return `<article class="bg-background border border-slate-200 rounded-xl p-3.5 sm:p-5 flex flex-col h-full hover:border-slate-400 transition-colors" data-trusted-seller-card data-seller-id="${escapeHtml(seller.id)}">
<div class="flex-1 flex flex-col">
<div class="flex items-start gap-2.5 sm:gap-3">
${avatar}
<div class="flex-1 min-w-0">
<h3 class="font-headline-sm text-[15px] sm:text-[17px] leading-snug font-bold text-on-surface line-clamp-2 break-words" title="${escapeHtml(storeName)}" data-preserve-language>${escapeHtml(storeName)}</h3>
${location ? `<span class="text-xs text-on-surface-variant block truncate mt-0.5" data-preserve-language>${escapeHtml(location)}</span>` : ''}
<div class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
<span data-verified-seller-badge class="inline-flex items-center gap-0.5 text-emerald-700 font-bold shrink-0">
<span class="material-symbols-outlined text-[14px] leading-none" style="font-variation-settings:'FILL' 1;" data-icon="verified" aria-hidden="true">verified</span> تاجر موثق
</span>
${rating}
</div>
</div>
</div>
${specialtyRow}
</div>
<div class="mt-auto pt-3 flex items-center gap-2">
<a class="flex-1 min-w-0 min-h-[44px] px-3 py-2 bg-white border border-slate-300 hover:border-slate-900 hover:bg-slate-50 home-trusted-seller-link text-slate-900 text-[13px] font-bold rounded-lg text-center flex items-center justify-center whitespace-nowrap transition-colors" href="${profileHref}">شوف مخزن التاجر</a>
${favouriteSellerButtonHtml({ sellerId: seller.id, sellerName: storeName, avatarUrl: photoUrl, isVerified: true, governorate: seller.governorate || '', area: seller.area || '' }, { iconOnly: true, className: 'shrink-0' })}
</div>
</article>`;
}

export function renderTrustedSellers(sellers) {
  return selectTrustedSellers(sellers).map(renderTrustedSellerCard).join('');
}

export const TRUSTED_SELLERS_TIMEOUT_MS = 8000;

export async function initHomeTrustedSellers({
  section = typeof document !== 'undefined' ? document.getElementById('merchants-section') : null,
  grid = typeof document !== 'undefined' ? document.getElementById('home-trusted-sellers-grid') : null,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  timeoutMs = TRUSTED_SELLERS_TIMEOUT_MS
} = {}) {
  if (!section || !grid || !fetchFn) return [];
  const hide = () => {
    section.classList.add('hidden');
    section.setAttribute('aria-hidden', 'true');
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = '';
    return [];
  };
  try {
    // Never leave the skeleton up forever: abort (and race, in case the
    // fetch implementation ignores the signal) after timeoutMs.
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const response = await Promise.race([
      fetchFn(apiUrl('/api/sellers'), {
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {})
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller?.abort();
          reject(new Error('trusted sellers fetch timed out'));
        }, timeoutMs);
      })
    ]).finally(() => clearTimeout(timer));
    if (!response?.ok) return hide();
    const payload = await response.json().catch(() => null);
    const sellers = selectTrustedSellers(payload?.sellers);
    if (!sellers.length) return hide();
    grid.innerHTML = sellers.map(renderTrustedSellerCard).join('');
    section.classList.remove('hidden');
    section.removeAttribute('aria-hidden');
    grid.setAttribute('aria-busy', 'false');
    return sellers;
  } catch {
    return hide();
  }
}
