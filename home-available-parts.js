// Real available-parts row for the landing page.
//
// Data comes from fetchApprovedListings() (approved + is_available listings
// from Supabase). Only listings with a real photo are shown (price is
// optional — no-price parts show «السعر عند التواصل»),
// dummy/virtual listings are always excluded, and the section hides itself
// when there is nothing real to show — never pad with sample parts.

import { escapeHtml, sanitizeImageUrl } from './src/shared/lib/html-utils.js';

export const AVAILABLE_PARTS_LIMIT = 8;

function realPhotoUrl(item) {
  const candidates = [
    ...(Array.isArray(item?.photoUrls) ? item.photoUrls : []),
    ...(Array.isArray(item?.photos) ? item.photos : []),
    item?.photoUrl,
    item?.imageUrl
  ];
  for (const candidate of candidates) {
    const url = sanitizeImageUrl(typeof candidate === 'string' ? candidate : candidate?.url || '');
    if (url && !url.includes('part-placeholders')) return url;
  }
  return '';
}

export function selectAvailableParts(listings, limit = AVAILABLE_PARTS_LIMIT) {
  const list = (Array.isArray(listings) ? listings : []).filter(item => {
    if (!item || item.isVirtualDummy) return false;
    const id = String(item.id || '').trim();
    if (!id || id.startsWith('dummy')) return false;
    if (item.status && item.status !== 'approved') return false;
    if (item.isAvailable === false || item.is_available === false) return false;
    if (item.quantity !== undefined && item.quantity !== null && Number(item.quantity) <= 0) return false;
    if (!String(item.partName || item.part_name || '').trim()) return false;
    return Boolean(realPhotoUrl(item));
  });
  list.sort((a, b) => String(b.createdAt || b.created_at || '').localeCompare(String(a.createdAt || a.created_at || '')));
  return list.slice(0, Math.max(0, limit));
}

export function renderAvailablePartCard(item) {
  const partName = String(item.partName || item.part_name || '').trim();
  const vehicle = [item.make, item.model, item.year]
    .map(value => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  const sellerName = String(item.sellerName || item.seller_name || '').trim();
  const price = Number(item.price) || 0;
  const href = `/product_info_page?id=${encodeURIComponent(String(item.id || ''))}`;
  return `<article class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden flex flex-col hover:border-secondary transition-colors" data-available-part-card>
<a href="${href}" class="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]">
<img src="${escapeHtml(realPhotoUrl(item))}" alt="" width="400" height="300" loading="lazy" decoding="async" class="w-full aspect-[4/3] object-cover bg-surface-container">
</a>
<div class="p-3.5 flex flex-col gap-1 grow">
<h3 class="font-label-md text-label-md font-bold text-on-surface" data-preserve-language>${escapeHtml(partName)}</h3>
${vehicle ? `<span class="text-xs text-on-surface-variant" data-preserve-language>${escapeHtml(vehicle)}</span>` : ''}
${sellerName ? `<span class="text-xs text-on-surface-variant" data-preserve-language>${escapeHtml(sellerName)}</span>` : ''}
${price > 0 ? `<span class="mt-auto pt-1 font-headline-sm text-headline-sm font-extrabold text-on-surface tabular-nums" dir="ltr">${price.toLocaleString('en-US')} ج.م</span>` : `<span class="mt-auto pt-1 font-headline-sm text-headline-sm font-extrabold text-amber-700">السعر عند التواصل</span>`}
<a href="${href}" class="mt-1 min-h-[44px] py-2 bg-surface-container-low border border-outline-variant hover:border-secondary text-on-surface font-label-md text-label-md rounded text-center flex items-center justify-center transition-colors">شوف القطعة</a>
</div>
</article>`;
}

export const AVAILABLE_PARTS_TIMEOUT_MS = 10000;

export async function initHomeAvailableParts({
  section = typeof document !== 'undefined' ? document.getElementById('available-parts-section') : null,
  grid = typeof document !== 'undefined' ? document.getElementById('home-available-parts-grid') : null,
  fetchListings = null,
  timeoutMs = AVAILABLE_PARTS_TIMEOUT_MS
} = {}) {
  if (!section || !grid || typeof fetchListings !== 'function') return [];
  const hide = () => {
    section.classList.add('hidden');
    section.setAttribute('aria-hidden', 'true');
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = '';
    return [];
  };
  try {
    // fetchListings may include a dynamic import of supabase-client.js,
    // whose top-level await loads the Supabase vendor script. Race it so a
    // hung import/query hides the section instead of leaving skeletons.
    let timer = null;
    const listings = await Promise.race([
      fetchListings(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('available parts fetch timed out')), timeoutMs);
      })
    ]).finally(() => clearTimeout(timer));
    const parts = selectAvailableParts(listings);
    if (!parts.length) return hide();
    grid.innerHTML = parts.map(renderAvailablePartCard).join('');
    section.classList.remove('hidden');
    section.removeAttribute('aria-hidden');
    grid.setAttribute('aria-busy', 'false');
    return parts;
  } catch {
    return hide();
  }
}
