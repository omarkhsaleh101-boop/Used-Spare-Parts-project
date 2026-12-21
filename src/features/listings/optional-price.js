// Optional listing price, standardized across every creation type.
//
// Omar's rule: a seller may publish with NO price (stored as NULL; buyers
// see «السعر عند التواصل»). Before publishing we remind him which
// product(s) have no price and let him confirm or go back and add one.
// An explicitly entered 0 / negative / non-numeric price is still an
// error: "السعر لازم يكون أكبر من صفر أو سيبه فاضي".

export const MAX_LISTING_PRICE = 100000000;
export const PRICE_ON_CONTACT_AR = 'السعر عند التواصل';
export const PRICE_ON_CONTACT_EN = 'Price on contact';
export const INVALID_PRICE_AR = 'السعر لازم يكون أكبر من صفر أو سيبه فاضي.';
export const INVALID_PRICE_EN = 'Price must be greater than zero, or leave it empty.';

// Parse a raw price input.
// - empty / null / undefined        -> { ok:true, price:null, missing:true }
// - numeric 0 (legacy stored value) -> { ok:true, price:null, missing:true }
//   (old rows/drafts stored 0 for "no price"; a typed "0" string is an
//   explicit entry and is rejected below)
// - "0", negative, NaN, > max       -> { ok:false, price:null, missing:false, error }
// - positive number                 -> { ok:true, price, missing:false }
export function parseOptionalPrice(value) {
  if (value === null || value === undefined) return { ok: true, price: null, missing: true };
  if (typeof value === 'number' && value === 0) return { ok: true, price: null, missing: true };
  const raw = String(value).trim();
  if (raw === '') return { ok: true, price: null, missing: true };
  const price = Number(raw);
  if (!Number.isFinite(price) || price <= 0 || price > MAX_LISTING_PRICE) {
    return { ok: false, price: null, missing: false, error: INVALID_PRICE_AR };
  }
  return { ok: true, price, missing: false };
}

export function isMissingPrice(value) {
  return parseOptionalPrice(value).missing;
}

function itemTitle(item) {
  if (typeof item === 'string') return item.trim();
  return String(item?.partName || item?.title || item?.name || '').trim();
}

function itemPrice(item) {
  if (item && typeof item === 'object') {
    if ('price' in item) return item.price;
    if ('unit_price' in item) return item.unit_price;
  }
  return null;
}

// Items (objects with price/unit_price, or plain titles already known to
// be missing a price) that would publish without a price.
export function missingPriceItems(items = []) {
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (typeof item === 'string') return item.trim() !== '';
    return isMissingPrice(itemPrice(item));
  });
}

export function missingPriceReminder(items = [], lang = 'ar') {
  const missing = missingPriceItems(items);
  if (!missing.length) return '';
  const titles = missing.map(itemTitle).filter(Boolean);
  const shown = titles.slice(0, 5);
  const extra = titles.length - shown.length;
  if (lang === 'en') {
    const list = shown.length
      ? `\n${shown.map((t) => `• ${t}`).join('\n')}${extra > 0 ? `\n• …and ${extra} more` : ''}`
      : '';
    return missing.length === 1
      ? `Heads up: ${shown[0] ? `“${shown[0]}”` : 'this product'} has no price. Buyers will see “${PRICE_ON_CONTACT_EN}”. Publish anyway?`
      : `Heads up: ${missing.length} products have no price:${list}\nBuyers will see “${PRICE_ON_CONTACT_EN}”. Publish them anyway?`;
  }
  const list = shown.length
    ? `\n${shown.map((t) => `• ${t}`).join('\n')}${extra > 0 ? `\n• …و${extra} كمان` : ''}`
    : '';
  return missing.length === 1
    ? `خلي بالك: ${shown[0] ? `«${shown[0]}»` : 'المنتج ده'} من غير سعر. المشتري هيشوف «${PRICE_ON_CONTACT_AR}». تنشرها كده؟`
    : `خلي بالك: فيه ${missing.length} منتج من غير سعر:${list}\nالمشتري هيشوف «${PRICE_ON_CONTACT_AR}». تنشرهم كده؟`;
}

// Returns true when publishing may proceed (no missing prices, or the
// seller confirmed the reminder), false when he chose to go back.
export function confirmMissingPrice(items = [], { lang = 'ar', confirmFn = null } = {}) {
  const message = missingPriceReminder(items, lang);
  if (!message) return true;
  const ask = confirmFn || (typeof window !== 'undefined' ? window.confirm?.bind(window) : null);
  if (!ask) return true;
  return Boolean(ask(message));
}
