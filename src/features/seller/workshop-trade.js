/**
 * Workshop/trader + seller-ops pure logic for Souq Al-Asli.
 *
 * No DOM, no network: cart grouping/validation, repeat-order diffing,
 * trade-price resolution, low-stock detection, listing-view dedupe keys
 * and material-edit detection. Pages and supabase-client.js own I/O;
 * this module owns the rules so they are unit-testable.
 */

export const ACCOUNT_TYPES = Object.freeze(['buyer', 'workshop', 'trader']);
export const TRADE_ACCOUNT_TYPES = Object.freeze(['workshop', 'trader']);
export const CART_STORAGE_KEY = 'souq_cart_v1';
export const FAVOURITE_SELLERS_STORAGE_KEY = 'souq_favourite_sellers_v1';
export const VIEWER_SESSION_STORAGE_KEY = 'souq_viewer_session_v1';
export const DEFAULT_LOW_STOCK_THRESHOLD = 2;

export function normalizeAccountType(value) {
  const type = String(value || '').trim().toLowerCase();
  return ACCOUNT_TYPES.includes(type) ? type : 'buyer';
}

export function isTradeAccount(accountType) {
  return TRADE_ACCOUNT_TYPES.includes(normalizeAccountType(accountType));
}

function positivePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Resolve which price a buyer sees/pays for a listing.
 * Trade price applies only to logged-in workshop/trader accounts and
 * never to the seller's own listing. Unpriced stays unpriced
 * («السعر عند التواصل») unless a trade price exists for a trade buyer.
 */
export function resolveListingPrice(listing = {}, { accountType = 'buyer', buyerId = null } = {}) {
  const retailPrice = positivePrice(listing.price);
  const tradePrice = positivePrice(listing.tradePrice ?? listing.trade_price);
  const ownListing = Boolean(buyerId) && String(listing.sellerId || listing.seller_id || '') === String(buyerId);
  if (tradePrice !== null && isTradeAccount(accountType) && !ownListing) {
    return { price: tradePrice, priceType: 'trade', retailPrice, tradePrice };
  }
  return { price: retailPrice, priceType: 'retail', retailPrice, tradePrice: null };
}

const CART_ENGINE_CC_PATTERN = /^(800|1000T?|1200T?|1300T?|1400T?|1500T?|1600T?|1800T?|2000T?|2200|2400|2500|2700|2800|3000\+|hybrid|ev)$/;

/** Specific engine CC code for a cart line, or '' when unset / 'all'. */
export function normalizeCartEngineCC(value) {
  const code = String(value ?? '').trim();
  return CART_ENGINE_CC_PATTERN.test(code) ? code : '';
}

/**
 * Cart lines that still need the buyer to pick an engine CC before
 * checkout. A line needs one when the part is CC-sensitive (per the
 * caller's sensitivity rule, same as the order endpoint) and neither
 * the listing itself nor the buyer has supplied a specific CC.
 */
export function cartItemsMissingEngineCC(items = [], listingsById = {}, isSensitive = () => false) {
  const get = (id) => (listingsById instanceof Map ? listingsById.get(id) : Array.isArray(listingsById) ? listingsById.find((l) => String(l?.id) === String(id)) : listingsById[id]);
  return (Array.isArray(items) ? items : []).map(normalizeCartItem).filter(Boolean).filter((item) => {
    const listing = get(item.listingId);
    const sensitive = listing ? Boolean(isSensitive(listing)) : item.needsEngineCC;
    if (!sensitive) return false;
    const listingCC = normalizeCartEngineCC(listing?.engineCC ?? listing?.engine_cc ?? item.listingEngineCC);
    return !listingCC && !item.engineCC;
  });
}

export function normalizeCartItem(raw = {}) {
  const listingId = String(raw.listingId || raw.listing_id || raw.id || '').trim();
  if (!listingId) return null;
  const quantity = Math.max(1, Math.min(10000, Math.floor(Number(raw.quantity) || 1)));
  return {
    listingId,
    sellerId: String(raw.sellerId || raw.seller_id || '').trim(),
    sellerName: String(raw.sellerName || raw.seller_name || '').trim().slice(0, 200),
    partName: String(raw.partName || raw.part_name || '').trim().slice(0, 200),
    photoUrl: String(raw.photoUrl || (Array.isArray(raw.photoUrls) ? raw.photoUrls[0] : '') || '').trim().slice(0, 1000),
    quantity,
    priceSnapshot: positivePrice(raw.priceSnapshot ?? raw.price_snapshot ?? raw.price),
    priceType: raw.priceType === 'trade' ? 'trade' : 'retail',
    // Fitment metadata so the cart can ask for engine CC inline when the
    // part is CC-sensitive (same rule the order endpoint enforces).
    make: String(raw.make || '').trim().slice(0, 100),
    model: String(raw.model || '').trim().slice(0, 100),
    category: String(raw.category || '').trim().slice(0, 100),
    subcategory: String(raw.subcategory || '').trim().slice(0, 100),
    listingEngineCC: normalizeCartEngineCC(raw.listingEngineCC ?? raw.listing_engine_cc),
    needsEngineCC: raw.needsEngineCC === true || raw.needs_engine_cc === true,
    // Buyer's own car engine CC, chosen inside the cart.
    engineCC: normalizeCartEngineCC(raw.engineCC ?? raw.engine_cc),
    addedAt: raw.addedAt || new Date().toISOString()
  };
}

export function addToCartItems(items = [], rawItem = {}) {
  const item = normalizeCartItem(rawItem);
  if (!item) return Array.isArray(items) ? [...items] : [];
  const next = (Array.isArray(items) ? items : []).map(normalizeCartItem).filter(Boolean);
  const existing = next.find((entry) => entry.listingId === item.listingId);
  if (existing) {
    existing.quantity = Math.min(10000, existing.quantity + item.quantity);
    existing.priceSnapshot = item.priceSnapshot;
    existing.priceType = item.priceType;
    if (item.sellerId) existing.sellerId = item.sellerId;
    if (item.sellerName) existing.sellerName = item.sellerName;
    if (item.partName) existing.partName = item.partName;
    if (item.photoUrl) existing.photoUrl = item.photoUrl;
    for (const field of ['make', 'model', 'category', 'subcategory', 'listingEngineCC', 'engineCC']) {
      if (item[field]) existing[field] = item[field];
    }
    if (item.needsEngineCC) existing.needsEngineCC = true;
    return next;
  }
  next.push(item);
  return next;
}

export function groupCartBySeller(items = []) {
  const groups = new Map();
  for (const raw of Array.isArray(items) ? items : []) {
    const item = normalizeCartItem(raw);
    if (!item) continue;
    const key = item.sellerId || 'unknown-seller';
    if (!groups.has(key)) {
      groups.set(key, { sellerId: item.sellerId, sellerName: item.sellerName || '', items: [], subtotal: 0, hasUnpriced: false });
    }
    const group = groups.get(key);
    if (!group.sellerName && item.sellerName) group.sellerName = item.sellerName;
    group.items.push(item);
    if (item.priceSnapshot === null) group.hasUnpriced = true;
    else group.subtotal += item.priceSnapshot * item.quantity;
  }
  return [...groups.values()];
}

export function cartTotals(items = []) {
  const groups = groupCartBySeller(items);
  return {
    groups,
    itemCount: groups.reduce((sum, g) => sum + g.items.reduce((s, i) => s + i.quantity, 0), 0),
    lineCount: groups.reduce((sum, g) => sum + g.items.length, 0),
    subtotal: groups.reduce((sum, g) => sum + g.subtotal, 0),
    hasUnpriced: groups.some((g) => g.hasUnpriced)
  };
}

/**
 * Re-validate cart lines against fresh listings at checkout.
 * Returns per-line status: ok / unavailable / price_changed / stock_short.
 * Price comparison uses the price this buyer would pay now (trade-aware).
 */
export function validateCartAgainstListings(items = [], listingsById = {}, { accountType = 'buyer', buyerId = null } = {}) {
  const get = (id) => (listingsById instanceof Map ? listingsById.get(id) : Array.isArray(listingsById) ? listingsById.find((l) => String(l?.id) === String(id)) : listingsById[id]);
  return (Array.isArray(items) ? items : []).map((raw) => {
    const item = normalizeCartItem(raw);
    if (!item) return null;
    const listing = get(item.listingId);
    if (!listing || String(listing.status || 'approved').toLowerCase() !== 'approved' || listing.isAvailable === false || listing.is_available === false) {
      return { item, listing: listing || null, status: 'unavailable', currentPrice: null, priceType: item.priceType };
    }
    const resolved = resolveListingPrice(listing, { accountType, buyerId });
    const availableQty = listing.trackInventory || listing.track_inventory
      ? Math.max(0, Number(listing.quantity ?? 0) - Number(listing.reservedQuantity ?? listing.reserved_quantity ?? 0))
      : null;
    if (availableQty !== null && availableQty < item.quantity) {
      return { item, listing, status: 'stock_short', currentPrice: resolved.price, priceType: resolved.priceType, availableQty };
    }
    const priceChanged = (item.priceSnapshot === null) !== (resolved.price === null)
      || (item.priceSnapshot !== null && resolved.price !== null && Math.abs(item.priceSnapshot - resolved.price) > 0.005)
      || item.priceType !== resolved.priceType;
    return {
      item,
      listing,
      status: priceChanged ? 'price_changed' : 'ok',
      currentPrice: resolved.price,
      priceType: resolved.priceType,
      availableQty
    };
  }).filter(Boolean);
}

/**
 * Plan a repeat order: which previous order lines can go back into the
 * cart, and which are unavailable or changed price since.
 * orders: [{ listingId, quantity, listingPrice, partName, sellerId, sellerName }]
 */
export function planRepeatOrder(orders = [], listingsById = {}, { accountType = 'buyer', buyerId = null } = {}) {
  const get = (id) => (listingsById instanceof Map ? listingsById.get(id) : Array.isArray(listingsById) ? listingsById.find((l) => String(l?.id) === String(id)) : listingsById[id]);
  const addable = [];
  const flagged = [];
  const seen = new Set();
  for (const order of Array.isArray(orders) ? orders : []) {
    const listingId = String(order?.listingId || order?.listing_id || '').trim();
    if (!listingId || seen.has(listingId)) continue;
    seen.add(listingId);
    const listing = get(listingId);
    const quantity = Math.max(1, Math.floor(Number(order.quantity) || 1));
    if (!listing || String(listing.status || 'approved').toLowerCase() !== 'approved' || listing.isAvailable === false || listing.is_available === false) {
      flagged.push({ listingId, partName: order.partName || order.part_name || '', reason: 'unavailable' });
      continue;
    }
    const resolved = resolveListingPrice(listing, { accountType, buyerId });
    const previousPrice = positivePrice(order.listingPrice ?? order.listing_price);
    const priceChanged = (previousPrice === null) !== (resolved.price === null)
      || (previousPrice !== null && resolved.price !== null && Math.abs(previousPrice - resolved.price) > 0.005);
    addable.push({
      listingId,
      sellerId: listing.sellerId || listing.seller_id || order.sellerId || '',
      sellerName: listing.sellerName || listing.seller_name || order.sellerName || '',
      partName: listing.partName || listing.part_name || order.partName || '',
      photoUrl: Array.isArray(listing.photoUrls) ? (listing.photoUrls[0] || '') : '',
      quantity,
      priceSnapshot: resolved.price,
      priceType: resolved.priceType,
      make: listing.make || '',
      model: listing.model || '',
      category: listing.category || '',
      subcategory: listing.subcategory || '',
      listingEngineCC: normalizeCartEngineCC(listing.engineCC ?? listing.engine_cc),
      engineCC: normalizeCartEngineCC(order.listingEngineCC ?? order.listing_engine_cc ?? order.engineCC)
    });
    if (priceChanged) {
      flagged.push({ listingId, partName: listing.partName || order.partName || '', reason: 'price_changed', previousPrice, currentPrice: resolved.price });
    }
  }
  return { addable, flagged };
}

export function normalizeLowStockThreshold(value, fallback = DEFAULT_LOW_STOCK_THRESHOLD) {
  const num = Math.floor(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100000, num));
}

/** Listings at/below threshold. Only inventory-tracked listings count. */
export function findLowStockListings(listings = [], threshold = DEFAULT_LOW_STOCK_THRESHOLD) {
  const limit = normalizeLowStockThreshold(threshold);
  return (Array.isArray(listings) ? listings : []).filter((listing) => {
    if (!listing || !(listing.trackInventory || listing.track_inventory)) return false;
    if (String(listing.status || '').toLowerCase() === 'draft') return false;
    const available = Math.max(0, Number(listing.quantity ?? 0) - Number(listing.reservedQuantity ?? listing.reserved_quantity ?? 0));
    return available <= limit;
  }).map((listing) => ({
    ...listing,
    availableQuantity: Math.max(0, Number(listing.quantity ?? 0) - Number(listing.reservedQuantity ?? listing.reserved_quantity ?? 0))
  })).sort((a, b) => a.availableQuantity - b.availableQuantity);
}

/** Dedupe key for one listing view per viewer per day. */
export function listingViewDedupeKey({ listingId, viewerKey, date = new Date() } = {}) {
  const day = date instanceof Date ? date.toISOString().slice(0, 10) : String(date || '').slice(0, 10);
  return `${String(listingId || '').trim()}:${String(viewerKey || '').trim()}:${day}`;
}

export function summarizeListingViews(viewRows = [], { now = new Date(), days = 30 } = {}) {
  const rows = Array.isArray(viewRows) ? viewRows : [];
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const startDay = start.toISOString().slice(0, 10);
  const trendByDay = new Map();
  const perListing = new Map();
  let total = 0;
  let last30 = 0;
  for (const row of rows) {
    const day = String(row?.view_date || row?.viewDate || row?.created_at || '').slice(0, 10);
    if (!day) continue;
    total += 1;
    if (day >= startDay) {
      last30 += 1;
      trendByDay.set(day, (trendByDay.get(day) || 0) + 1);
    }
    const listingId = String(row?.listing_id || row?.listingId || '');
    if (listingId) perListing.set(listingId, (perListing.get(listingId) || 0) + 1);
  }
  const trend = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    const day = d.toISOString().slice(0, 10);
    trend.push({ date: day, views: trendByDay.get(day) || 0 });
  }
  return {
    totalViews: total,
    viewsLast30Days: last30,
    trend,
    perListing: [...perListing.entries()]
      .map(([listingId, views]) => ({ listingId, views }))
      .sort((a, b) => b.views - a.views)
  };
}

// Fields whose change on an approved listing sends it back to moderation.
// Price / trade price / quantity / availability / inventory tracking are
// operational and stay live.
export const MATERIAL_LISTING_FIELDS = Object.freeze([
  'partName', 'make', 'model', 'year', 'engineCC', 'category', 'subcategory',
  'position', 'condition', 'partType', 'conditionGrade', 'manufacturerCountry',
  'photoUrls', 'warrantyDays', 'deliveryTerms', 'returnTerms', 'source', 'fitmentEvidence'
]);

function fieldValue(listing, field) {
  if (!listing) return undefined;
  const aliases = {
    partName: ['partName', 'part_name'],
    engineCC: ['engineCC', 'engine_cc'],
    photoUrls: ['photoUrls', 'photo_urls'],
    warrantyDays: ['warrantyDays', 'warranty_days'],
    deliveryTerms: ['deliveryTerms', 'delivery_terms'],
    returnTerms: ['returnTerms', 'return_terms'],
    fitmentEvidence: ['fitmentEvidence', 'fitment_evidence'],
    partType: ['partType', 'part_type'],
    conditionGrade: ['conditionGrade', 'condition_grade'],
    manufacturerCountry: ['manufacturerCountry', 'manufacturer_country']
  };
  for (const key of aliases[field] || [field]) {
    if (listing[key] !== undefined) return listing[key];
  }
  return undefined;
}

function normalizeComparable(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).join('|');
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

export function detectMaterialListingChanges(before = {}, updates = {}) {
  const changed = [];
  for (const field of MATERIAL_LISTING_FIELDS) {
    if (updates[field] === undefined) continue;
    if (normalizeComparable(fieldValue(before, field)) !== normalizeComparable(updates[field])) {
      changed.push(field);
    }
  }
  return changed;
}

/**
 * Decide the status a seller edit lands in.
 * - rejected + resubmit/edit -> pending (moderation again)
 * - approved + material change -> pending
 * - otherwise status unchanged (price/quantity edits stay live)
 */
export function resolveEditedListingStatus(before = {}, updates = {}) {
  const status = String(before.status || 'pending').toLowerCase();
  const materialChanges = detectMaterialListingChanges(before, updates);
  if (status === 'rejected') return { status: 'pending', materialChanges, resubmitted: true };
  if (status === 'approved' && materialChanges.length > 0) {
    return { status: 'pending', materialChanges, resubmitted: false };
  }
  return { status, materialChanges, resubmitted: false };
}

export function normalizeFavouriteSeller(raw = {}) {
  const sellerId = String(raw.sellerId || raw.seller_id || raw.id || '').trim();
  if (!sellerId) return null;
  return {
    sellerId,
    storeName: String(raw.storeName || raw.store_name || raw.sellerName || '').trim().slice(0, 200),
    avatarUrl: String(raw.avatarUrl || raw.avatar_url || '').trim().slice(0, 1000),
    governorate: String(raw.governorate || '').trim().slice(0, 60),
    area: String(raw.area || '').trim().slice(0, 60),
    isVerified: Boolean(raw.isVerified ?? raw.is_verified),
    addedAt: raw.addedAt || raw.created_at || new Date().toISOString()
  };
}

/**
 * Favourite-seller toggle button HTML. Lives here (pure, no DOM/network)
 * so seller cards everywhere — detail, profile, directory, landing —
 * render the exact same control inside the card. Behaviour is wired by
 * favourite-sellers-ui.js via the data-favourite-seller hook.
 */
export function favouriteSellerButtonHtml(seller = {}, { className = '', iconOnly = false } = {}) {
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const sellerId = seller.sellerId || seller.id || '';
  if (!sellerId) return '';
  const sizeClasses = iconOnly
    ? 'w-[44px] min-w-[44px] min-h-[44px] px-0'
    : 'min-h-[44px] px-3 py-1.5 gap-1.5 text-[12px] font-bold';
  const labelHtml = iconOnly ? '' : '<span data-favourite-seller-label>ضيفه للتجار المفضلين</span>';
  const iconSize = iconOnly ? 'text-[20px]' : 'text-[16px]';
  return `<button type="button" data-favourite-seller data-seller-id="${esc(sellerId)}" data-store-name="${esc(seller.storeName || seller.sellerName || '')}" data-avatar-url="${esc(seller.avatarUrl || '')}" data-governorate="${esc(seller.governorate || '')}" data-area="${esc(seller.area || '')}" data-verified="${seller.isVerified ? 'true' : 'false'}" aria-pressed="false" aria-label="ضيفه للتجار المفضلين" title="ضيفه للتجار المفضلين" class="relative z-10 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer ${sizeClasses} ${esc(className)}"><span class="material-symbols-outlined ${iconSize} leading-none" aria-hidden="true">favorite</span>${labelHtml}</button>`;
}
