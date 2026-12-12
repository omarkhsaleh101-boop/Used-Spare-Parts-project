export const PART_TYPES = Object.freeze({
  USED: 'used',
  NEW: 'new'
});

export const CONDITION_GRADES = Object.freeze(['perfect', 'good', 'fair']);

export const CONDITION_GRADE_META = Object.freeze({
  perfect: Object.freeze({
    value: 'perfect',
    arLabel: 'ممتازة (كسر زيرو)',
    arShort: 'ممتازة',
    arDesc: 'حالة أقرب للجديد تماماً بدون عيوب أو آثار استخدام ملحوظة.',
    enLabel: 'Perfect (Like New)',
    enShort: 'Perfect',
    enDesc: 'Near-new factory condition with zero defects or noticeable wear.',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
  }),
  good: Object.freeze({
    value: 'good',
    arLabel: 'جيدة جداً (استعمال نظيف)',
    arShort: 'جيدة جداً',
    arDesc: 'استعمال خفيف ونظيف، مفحوصة وتعمل بكفاءة كاملة وجاهزة للتركيب.',
    enLabel: 'Good (Clean Used)',
    enShort: 'Good',
    enDesc: 'Clean light usage, tested and ready to install.',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200'
  }),
  fair: Object.freeze({
    value: 'fair',
    arLabel: 'جيدة (تعمل بكفاءة - بها آثار استخدام)',
    arShort: 'جيدة',
    arDesc: 'تعمل بكفاءة كاملة مع وجود آثار استخدام أو خدوش سطحية بسعر اقتصادي.',
    enLabel: 'Fair (Functional / Cosmetic Wear)',
    enShort: 'Fair',
    enDesc: 'Fully functional with visible cosmetic wear, priced economically.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  })
});

export const MANUFACTURER_COUNTRIES = Object.freeze([
  { value: 'اليابان', ar: 'اليابان', en: 'Japan' },
  { value: 'ألمانيا', ar: 'ألمانيا', en: 'Germany' },
  { value: 'كوريا الجنوبية', ar: 'كوريا الجنوبية', en: 'South Korea' },
  { value: 'تايوان', ar: 'تايوان', en: 'Taiwan' },
  { value: 'الصين', ar: 'الصين', en: 'China' },
  { value: 'تركيا', ar: 'تركيا', en: 'Turkey' },
  { value: 'إيطاليا', ar: 'إيطاليا', en: 'Italy' },
  { value: 'فرنسا', ar: 'فرنسا', en: 'France' },
  { value: 'الولايات المتحدة', ar: 'الولايات المتحدة', en: 'USA' },
  { value: 'إسبانيا', ar: 'إسبانيا', en: 'Spain' },
  { value: 'التشيك', ar: 'التشيك', en: 'Czech Republic' },
  { value: 'بولندا', ar: 'بولندا', en: 'Poland' },
  { value: 'بريطانيا', ar: 'بريطانيا', en: 'United Kingdom' },
  { value: 'الهند', ar: 'الهند', en: 'India' },
  { value: 'تايلاند', ar: 'تايلاند', en: 'Thailand' },
  { value: 'ماليزيا', ar: 'ماليزيا', en: 'Malaysia' },
  { value: 'إندونيسيا', ar: 'إندونيسيا', en: 'Indonesia' },
  { value: 'البرازيل', ar: 'البرازيل', en: 'Brazil' },
  { value: 'مصر', ar: 'مصر', en: 'Egypt' }
]);

const COUNTRY_LOOKUP = new Map();
for (const entry of MANUFACTURER_COUNTRIES) {
  COUNTRY_LOOKUP.set(entry.ar.toLowerCase(), entry);
  COUNTRY_LOOKUP.set(entry.en.toLowerCase(), entry);
}
COUNTRY_LOOKUP.set('us', MANUFACTURER_COUNTRIES.find(c => c.en === 'USA'));
COUNTRY_LOOKUP.set('usa', MANUFACTURER_COUNTRIES.find(c => c.en === 'USA'));
COUNTRY_LOOKUP.set('uk', MANUFACTURER_COUNTRIES.find(c => c.en === 'United Kingdom'));
COUNTRY_LOOKUP.set('korea', MANUFACTURER_COUNTRIES.find(c => c.en === 'South Korea'));
COUNTRY_LOOKUP.set('كوريا', MANUFACTURER_COUNTRIES.find(c => c.en === 'South Korea'));
COUNTRY_LOOKUP.set('أمريكا', MANUFACTURER_COUNTRIES.find(c => c.en === 'USA'));
COUNTRY_LOOKUP.set('امريكا', MANUFACTURER_COUNTRIES.find(c => c.en === 'USA'));

export function localizeManufacturerCountry(rawCountry, lang = 'ar') {
  const clean = String(rawCountry || '').trim();
  if (!clean) return '';
  const hit = COUNTRY_LOOKUP.get(clean.toLowerCase());
  if (!hit) return clean;
  return String(lang || 'ar').toLowerCase().startsWith('en') ? hit.en : hit.ar;
}

export function normalizePartType(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return PART_TYPES.USED;
  if (
    value === 'new'
    || value === 'brand_new'
    || value === 'brand-new'
    || value === 'brand new'
    || value === 'جديد'
    || value === 'جديدة'
    || value === 'جديده'
    || value === 'قطعة جديدة'
    || value === 'قطعة جديده'
    || value === 'قطع جديدة'
    || value === 'قطع جديده'
    || /^(?:جديد|جديدة|جديده|new)(?:[\s|\-/:(،]|$)/i.test(value)
  ) {
    return PART_TYPES.NEW;
  }
  return PART_TYPES.USED;
}

export function normalizeConditionGrade(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return null;
  if (
    value === 'perfect'
    || value === 'excellent'
    || value === 'like_new'
    || value === 'mint'
    || value.includes('ممتاز')
    || value.includes('كسر زيرو')
  ) {
    return 'perfect';
  }
  if (
    value === 'good'
    || value === 'very_good'
    || value === 'clean'
    || value.includes('جيدة جداً')
    || value.includes('جيدة جدا')
    || value.includes('جيده جداً')
    || value.includes('جيده جدا')
    || value.includes('جيد جداً')
    || value.includes('جيد جدا')
    || value.includes('نظيف')
  ) {
    return 'good';
  }
  if (
    value === 'fair'
    || value === 'acceptable'
    || value === 'average'
    || value === 'functional'
    || value === 'جيد'
    || value === 'جيدة'
    || value === 'جيده'
    || value.includes('مقبول')
    || value.includes('آثار استخدام')
    || value.includes('خدوش')
    || value.includes('جيدة')
    || value.includes('جيده')
    || value.includes('جيد')
  ) {
    return 'fair';
  }
  return null;
}

/**
 * Validates part type, used condition grade, and new-part manufacturer country.
 */
export function validatePartCondition({
  partType = PART_TYPES.USED,
  conditionGrade = null,
  manufacturerCountry = '',
  requireGradeForUsed = true
} = {}) {
  const normalizedType = normalizePartType(partType);
  const cleanCountry = String(manufacturerCountry || '').replace(/\s+/g, ' ').trim();

  if (normalizedType === PART_TYPES.NEW) {
    if (cleanCountry.length < 2) {
      return {
        ok: false,
        partType: PART_TYPES.NEW,
        conditionGrade: null,
        manufacturerCountry: '',
        error: 'يرجى تحديد بلد التصنيع للقطعة الجديدة.'
      };
    }
    if (cleanCountry.length > 80) {
      return {
        ok: false,
        partType: PART_TYPES.NEW,
        conditionGrade: null,
        manufacturerCountry: '',
        error: 'اسم بلد التصنيع طويل جداً (الحد الأقصى 80 حرفاً).'
      };
    }
    return {
      ok: true,
      partType: PART_TYPES.NEW,
      conditionGrade: null,
      manufacturerCountry: cleanCountry,
      error: null
    };
  }

  const normalizedGrade = normalizeConditionGrade(conditionGrade);
  if (requireGradeForUsed && !normalizedGrade) {
    return {
      ok: false,
      partType: PART_TYPES.USED,
      conditionGrade: null,
      manufacturerCountry: '',
      error: 'يرجى اختيار مستوى حالة القطعة المستوردة (ممتازة، جيدة جداً، أو جيدة).'
    };
  }

  return {
    ok: true,
    partType: PART_TYPES.USED,
    conditionGrade: normalizedGrade || 'good',
    manufacturerCountry: '',
    error: null
  };
}

/**
 * Encodes structured part type + condition into a canonical Arabic string
 * stored in the listings.condition column for full backward compatibility.
 */
export function formatPartConditionForStorage({
  partType = PART_TYPES.USED,
  conditionGrade = 'good',
  manufacturerCountry = ''
} = {}) {
  const normalizedType = normalizePartType(partType);
  if (normalizedType === PART_TYPES.NEW) {
    const cleanCountry = String(manufacturerCountry || '').replace(/\s+/g, ' ').trim();
    return cleanCountry ? `جديد | بلد التصنيع: ${cleanCountry}` : 'جديد';
  }
  const grade = normalizeConditionGrade(conditionGrade) || 'good';
  const meta = CONDITION_GRADE_META[grade] || CONDITION_GRADE_META.good;
  return `استيراد (مستعمل أصلي) | الحالة: ${meta.arLabel}`;
}

/**
 * Extracts structured { partType, conditionGrade, manufacturerCountry } from any
 * DB row or client listing object, gracefully handling legacy rows that only have `condition`.
 */
export function parsePartCondition(rowOrItem = {}) {
  const src = (rowOrItem && typeof rowOrItem === 'object') ? rowOrItem : {};
  const explicitType = src.partType ?? src.part_type ?? '';
  const explicitGrade = src.conditionGrade ?? src.condition_grade ?? '';
  const explicitCountry = String(src.manufacturerCountry ?? src.manufacturer_country ?? '').trim();
  const rawCondition = String(src.condition || '').trim();

  const isNewFromText = rawCondition
    ? (/^(?:جديد|جديدة|جديده)(?:\s*\||$|\s)/i.test(rawCondition)
      || /^new(?:\s*\||$|\s)/i.test(rawCondition)
      || rawCondition.includes('بلد التصنيع:'))
    : false;

  if (explicitType) {
    const partType = normalizePartType(explicitType);
    if (partType === PART_TYPES.NEW) {
      const countryFromCond = extractCountryFromConditionString(rawCondition);
      return {
        partType: PART_TYPES.NEW,
        conditionGrade: null,
        manufacturerCountry: explicitCountry || countryFromCond
      };
    }
    // Recover rows where DB part_type fell back to default 'used' (no grade/country set)
    // while the canonical condition column explicitly records a New part.
    if (!explicitGrade && !explicitCountry && isNewFromText) {
      return {
        partType: PART_TYPES.NEW,
        conditionGrade: null,
        manufacturerCountry: extractCountryFromConditionString(rawCondition)
      };
    }
    const grade = normalizeConditionGrade(explicitGrade) || extractGradeFromConditionString(rawCondition) || 'good';
    return {
      partType: PART_TYPES.USED,
      conditionGrade: grade,
      manufacturerCountry: ''
    };
  }

  // Parse from canonical or legacy condition string
  if (rawCondition) {
    if (isNewFromText) {
      return {
        partType: PART_TYPES.NEW,
        conditionGrade: null,
        manufacturerCountry: explicitCountry || extractCountryFromConditionString(rawCondition)
      };
    }
    const parsedGrade = normalizeConditionGrade(explicitGrade) || extractGradeFromConditionString(rawCondition) || 'good';
    return {
      partType: PART_TYPES.USED,
      conditionGrade: parsedGrade,
      manufacturerCountry: ''
    };
  }

  if (explicitCountry && !explicitGrade) {
    return {
      partType: PART_TYPES.NEW,
      conditionGrade: null,
      manufacturerCountry: explicitCountry
    };
  }

  return {
    partType: PART_TYPES.USED,
    conditionGrade: normalizeConditionGrade(explicitGrade) || 'good',
    manufacturerCountry: ''
  };
}

function extractCountryFromConditionString(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const arMatch = text.match(/بلد\s*التصنيع\s*[:：]\s*([^|]+)/i);
  if (arMatch && arMatch[1]) return arMatch[1].trim();
  const enMatch = text.match(/(?:made\s*in|country\s*of\s*manufacture|manufacturer\s*country)\s*[:：]\s*([^|]+)/i);
  if (enMatch && enMatch[1]) return enMatch[1].trim();
  return '';
}

function extractGradeFromConditionString(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const arMatch = text.match(/الحالة\s*[:：]\s*([^|]+)/i);
  if (arMatch && arMatch[1]) {
    const g = normalizeConditionGrade(arMatch[1]);
    if (g) return g;
  }
  const enMatch = text.match(/condition\s*[:：]\s*([^|]+)/i);
  if (enMatch && enMatch[1]) {
    const g = normalizeConditionGrade(enMatch[1]);
    if (g) return g;
  }
  return null;
}

/**
 * Formats display labels and Tailwind classes for product cards, detail pages, and dashboards.
 */
export function formatPartConditionBadge(item, lang = 'ar') {
  const parsed = parsePartCondition(item);
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');

  if (parsed.partType === PART_TYPES.NEW) {
    const countryLabel = localizeManufacturerCountry(parsed.manufacturerCountry, lang);
    const shortLabel = isEn
      ? (countryLabel ? `New · ${countryLabel}` : 'New')
      : (countryLabel ? `جديد · ${countryLabel}` : 'جديد');
    const detailLabel = isEn
      ? (countryLabel ? `Brand New Part · Made in ${countryLabel}` : 'Brand New Part')
      : (countryLabel ? `قطعة جديدة · بلد التصنيع: ${countryLabel}` : 'قطعة جديدة (غير مستعملة)');
    return {
      ...parsed,
      shortLabel,
      label: shortLabel,
      detailLabel,
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
      icon: 'new_releases'
    };
  }

  if (parsed.conditionGrade && CONDITION_GRADE_META[parsed.conditionGrade]) {
    const meta = CONDITION_GRADE_META[parsed.conditionGrade];
    const shortLabel = isEn
      ? `Imported Used · ${meta.enShort}`
      : `استيراد · ${meta.arShort}`;
    const detailLabel = isEn
      ? `Imported Used Original · Condition: ${meta.enLabel}`
      : `استيراد (مستعمل أصلي) · الحالة: ${meta.arLabel}`;
    return {
      ...parsed,
      shortLabel,
      label: shortLabel,
      detailLabel,
      badgeClass: meta.badgeClass,
      icon: 'verified'
    };
  }

  const fallbackLabel = isEn ? 'Imported Used Original' : 'استيراد أصلي';
  return {
    ...parsed,
    shortLabel: fallbackLabel,
    label: fallbackLabel,
    detailLabel: isEn ? 'Imported Used Original Spare Part' : 'قطعة غيار استيراد (مستعمل أصلي)',
    badgeClass: 'bg-surface-container-low text-on-surface border-outline-variant',
    icon: 'inventory_2'
  };
}
