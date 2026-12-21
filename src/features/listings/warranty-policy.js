export const DEFAULT_WARRANTY_DAYS = 14;
export const MIN_WARRANTY_DAYS = 1;
export const MAX_WARRANTY_DAYS = 365;
export const WARRANTY_PRESET_DAYS = Object.freeze([3, 7, 14, 30]);
export const DEFAULT_INSURED_DELIVERY_TERMS = 'توصيل مؤمّن داخل القاهرة الكبرى والمحافظات (الدفع الكامل مشمول بضمان التاجر)';

/**
 * Strictly validates a user-supplied warranty period in days (integer 1..365).
 * Every part must carry seller-backed insurance of at least 1 day.
 */
export function validateWarrantyDays(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { ok: false, days: null, error: 'يرجى تحديد مدة ضمان التجربة بالأيام (من 1 إلى 365 يوماً).' };
  }
  const num = Number(String(value).trim());
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { ok: false, days: null, error: 'مدة الضمان يجب أن تكون رقماً صحيحاً بالأيام.' };
  }
  if (num < MIN_WARRANTY_DAYS || num > MAX_WARRANTY_DAYS) {
    return { ok: false, days: null, error: `مدة الضمان يجب أن تكون بين ${MIN_WARRANTY_DAYS} و ${MAX_WARRANTY_DAYS} يوماً.` };
  }
  return { ok: true, days: num, error: null };
}

/**
 * Normalizes a warranty day count to a safe integer in [MIN_WARRANTY_DAYS, MAX_WARRANTY_DAYS].
 */
export function normalizeWarrantyDays(value, fallback = DEFAULT_WARRANTY_DAYS) {
  const safeFallback = Number.isInteger(Number(fallback))
    && Number(fallback) >= MIN_WARRANTY_DAYS
    && Number(fallback) <= MAX_WARRANTY_DAYS
    ? Number(fallback)
    : DEFAULT_WARRANTY_DAYS;
  if (value === null || value === undefined || String(value).trim() === '') {
    return safeFallback;
  }
  const num = Math.round(Number(value));
  if (!Number.isFinite(num) || num < MIN_WARRANTY_DAYS) {
    return safeFallback;
  }
  return Math.min(MAX_WARRANTY_DAYS, num);
}

/**
 * Normalizes a category -> warrantyDays override map against an optional allowlist of categories.
 */
export function normalizeCategoryWarrantyMap(rawMap, validCategories = null) {
  const result = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return result;
  }
  const allowedSet = Array.isArray(validCategories) && validCategories.length > 0
    ? new Set(validCategories.map(c => String(c || '').trim()).filter(Boolean))
    : null;

  for (const [rawKey, rawVal] of Object.entries(rawMap)) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    if (allowedSet && !allowedSet.has(key)) continue;
    const validated = validateWarrantyDays(rawVal);
    if (!validated.ok) continue;
    result[key] = validated.days;
  }
  return result;
}

/**
 * Normalizes a seller's warranty policy object.
 */
export function normalizeSellerWarrantyPolicy(raw, validCategories = null) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const defaultWarrantyDays = normalizeWarrantyDays(
    src.defaultWarrantyDays ?? src.default_warranty_days,
    DEFAULT_WARRANTY_DAYS
  );
  const categoryWarrantyDays = normalizeCategoryWarrantyMap(
    src.categoryWarrantyDays ?? src.category_warranty_days,
    validCategories
  );
  return {
    defaultWarrantyDays,
    categoryWarrantyDays
  };
}

/**
 * Resolves the effective warranty days for a given product category based on the seller's policy.
 */
export function resolveSellerWarrantyDaysForCategory(policy, category) {
  const normalized = normalizeSellerWarrantyPolicy(policy);
  const cat = String(category || '').trim();
  if (cat && Object.prototype.hasOwnProperty.call(normalized.categoryWarrantyDays, cat)) {
    return normalized.categoryWarrantyDays[cat];
  }
  return normalized.defaultWarrantyDays;
}

/**
 * Formats just the day count phrase with proper Arabic/English grammar.
 */
export function formatWarrantyDaysPhrase(days, lang = 'ar') {
  const d = normalizeWarrantyDays(days, DEFAULT_WARRANTY_DAYS);
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  if (isEn) {
    return d === 1 ? '1 day' : `${d} days`;
  }
  if (d === 1) return 'يوم واحد';
  if (d === 2) return 'يومين';
  if (d >= 3 && d <= 10) return `${d} أيام`;
  return `${d} يوماً`;
}

/**
 * Formats the full product warranty badge label (with invoice).
 * Examples (AR):
 *   1  -> "ضمان تجربة يوم واحد بالفاتورة"
 *   2  -> "ضمان تجربة يومين بالفاتورة"
 *   7  -> "ضمان تجربة 7 أيام بالفاتورة"
 *   14 -> "ضمان تجربة 14 يوماً بالفاتورة"
 *   30 -> "ضمان تجربة 30 يوماً بالفاتورة"
 */
export function formatWarrantyLabel(days, lang = 'ar') {
  const d = normalizeWarrantyDays(days, DEFAULT_WARRANTY_DAYS);
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  if (isEn) {
    return `${d}-day warranty with invoice`;
  }
  return `ضمان تجربة ${formatWarrantyDaysPhrase(d, 'ar')} بالفاتورة`;
}

/**
 * Formats a compact warranty label for dense cards.
 */
export function formatCompactWarrantyLabel(days, lang = 'ar') {
  const d = normalizeWarrantyDays(days, DEFAULT_WARRANTY_DAYS);
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  if (isEn) {
    return `${d}-day seller warranty`;
  }
  return `ضمان تجربة ${formatWarrantyDaysPhrase(d, 'ar')}`;
}
