import { matchesYear, parseYearField } from './year-field.js';
import {
  CATALOG_CATEGORIES,
  CATALOG_PARTS,
  LEGACY_CATEGORY_TO_CANONICAL,
  POSITION_TYPES,
  getCategories,
  getCategoryRecord,
  getCompatibleSetPositions,
  getPartPositionType,
  getPartRecord,
  getPositionLabel,
  getSubcategories,
  isListingEngineCCSensitive,
  isOtherTaxonomyValue,
  isPartEngineCCSensitive,
  isValidCategory,
  isValidSubcategory,
  normalizePositionValue,
  resolveLegacyCategoryAndPart
} from './product-categories.js';
import {
  formatVehicleDisplay,
  getAllMakes,
  getAllModelsWithMake,
  matchesVehicleMake,
  matchesVehicleModel,
  resolveCanonicalMake,
  resolveCanonicalModel
} from './src/lib/vehicle-catalog.js';
import {
  extractEngineCCFromQuery,
  formatEngineCCLabel,
  getEngineCCMatchRank,
  matchesEngineCCFilter,
  normalizeEngineCC
} from './src/data/engineDisplacements.js';

export const partCategories = CATALOG_CATEGORIES.map((category) => ({
  id: category.id,
  ar: category.name_ar,
  en: category.name_en,
  parts: category.parts.map((part) => ({
    id: part.id,
    ar: part.name_ar,
    en: part.name_en,
    position_type: part.position_type,
    is_consumable: part.is_consumable,
    terms: [...new Set([part.name_ar, part.name_en, ...(part.search_aliases || [])])]
  }))
}));

export const LEGACY_CATEGORY_MAP = Object.freeze({
  ...LEGACY_CATEGORY_TO_CANONICAL,
  'steering-suspension': 'عفشة ودركسيون',
  'engine': 'محرك وفتيس ونقل حركة',
  'transmission': 'محرك وفتيس ونقل حركة',
  'brakes': 'فرامل',
  'ac': 'تكييف',
  'electrical': 'كهرباء وكنترولات',
  'body': 'صاج وأجزاء خارجية',
  'fuel-filters': 'دورة وقود وفلاتر'
});

export const LEGACY_PART_MAP = Object.freeze({
  'steering-rack': 'اسكترا',
  'shocks': 'مساعد',
  'control-arm': 'مقص',
  'tie-rod': 'بارات دركسيون',
  'springs': 'سوستة',
  'engine-assembly': 'موتور كامل',
  'radiator': 'رادياتير',
  'water-pump': 'طلمبة مياه',
  'timing-belt': 'سير كاتينة',
  'spark-plugs': 'بوجيهات',
  'gearbox': 'فتيس أوتوماتيك',
  'cv-axle': 'كوبلن',
  'clutch': 'طقم دبرياج (ديسك وأسطوانة)',
  'brake-discs': 'طنبورة',
  'brake-pads': 'تيل فرامل',
  'calipers': 'كاليبر فرامل',
  'ac-compressor': 'كباس تكييف',
  'ac-condenser': 'سربنتينة فريون',
  'headlights': 'كشاف أمامي',
  'alternator': 'دينامو',
  'starter': 'مارش',
  'battery': 'بطارية',
  'bumper': 'إكصدام',
  'fender': 'رفرف أمامي',
  'door': 'باب',
  'fuel-pump': 'طلمبة بنزين',
  'oil-filter': 'فلتر زيت',
  'air-filter': 'فلتر هواء'
});

// Bilingual Arabic/English vehicle aliases so users searching in Arabic ("تويوتا كورولا")
// match listings stored in English ("Toyota Corolla") and vice versa.
const VEHICLE_ALIAS_GROUPS = [
  ['toyota', 'تويوتا', 'تيوتا'],
  ['corolla', 'كورولا', 'كرولا'],
  ['yaris', 'يارس', 'ياريس'],
  ['camry', 'كامري'],
  ['hilux', 'هايلوكس', 'هايلكس'],
  ['fortuner', 'فورتشنر'],
  ['hyundai', 'هيونداي', 'هونداي'],
  ['elantra', 'النترا', 'إلنترا', 'الانترا'],
  ['accent', 'اكسنت', 'أكسنت'],
  ['verna', 'فيرنا'],
  ['tucson', 'توسان'],
  ['kia', 'كيا'],
  ['cerato', 'سيراتو'],
  ['sportage', 'سبورتاج'],
  ['rio', 'ريو'],
  ['picanto', 'بيكانتو'],
  ['nissan', 'نيسان'],
  ['sunny', 'صني', 'سني'],
  ['sentra', 'سنترا'],
  ['qashqai', 'قشقاي'],
  ['chevrolet', 'شيفروليه', 'شفروليه', 'شيفورليه'],
  ['aveo', 'افيو', 'أفيو'],
  ['lanos', 'لانوس'],
  ['optra', 'اوبترا', 'أوبترا'],
  ['cruze', 'كروز'],
  ['mitsubishi', 'ميتسوبيشي', 'متسوبيشي'],
  ['lancer', 'لانسر'],
  ['mercedes', 'mercedes-benz', 'مرسيدس', 'مرسيدس بنز'],
  ['bmw', 'بي ام', 'بي ام دبليو'],
  ['volkswagen', 'فولكس', 'فولكس فاجن'],
  ['passat', 'باسات'],
  ['jetta', 'جيتا'],
  ['golf', 'جولف'],
  ['skoda', 'سكودا'],
  ['octavia', 'اوكتافيا', 'أوكتافيا'],
  ['suzuki', 'سوزوكي'],
  ['swift', 'سويفت'],
  ['fiat', 'فيات'],
  ['tipo', 'تيبو'],
  ['renault', 'رينو'],
  ['logan', 'لوجان'],
  ['megane', 'ميجان'],
  ['duster', 'داستر'],
  ['peugeot', 'بيجو'],
  ['opel', 'اوبل', 'أوبل'],
  ['astra', 'استرا', 'أسترا'],
  ['honda', 'هوندا'],
  ['civic', 'سيفيك'],
  ['mazda', 'مازدا'],
  ['daewoo', 'دايو'],
  ['geely', 'جيلي'],
  ['chery', 'شيري'],
  ['byd', 'بي واي دي']
];

// Single-token Arabic/Egyptian colloquial & singular/plural spare part synonyms
const PART_TOKEN_SYNONYM_GROUPS = [
  ['ذراع', 'دراع', 'اذرع', 'عصا'],
  ['مساحة', 'مساحات', 'مساحه'],
  ['طلمبة', 'طرمبة', 'طلمبه', 'طرمبه'],
  ['كباس', 'كمبروسر', 'كومبريسور'],
  ['مبينة', 'بوبينة', 'موبينة', 'كويل'],
  ['رادياتير', 'رديتير', 'ريداتير', 'ردياتير'],
  ['مراية', 'مرآة', 'مرايا', 'مرايه'],
  ['إكصدام', 'اكصدام', 'صدام'],
  ['مقص', 'مقصات'],
  ['مساعد', 'مساعدين'],
  ['طنبورة', 'طنابير', 'طنبوره'],
  ['سوستة', 'سوست', 'ياي', 'يايات'],
  ['كشاف', 'كشافات', 'فانوس', 'فوانيس'],
  ['بطاحة', 'بطاحات', 'بطاحه'],
  ['كوبلن', 'كبالن'],
  ['رفرف', 'رفارف'],
  ['بوجيه', 'بوجيهات', 'بواجي'],
  ['فلتر', 'فلاتر'],
  ['حساس', 'حساسات', 'سنسور'],
  ['سير', 'سيور'],
  ['قربة', 'قربه'],
  ['باب', 'ابواب'],
  ['إشارة', 'اشارة', 'اشارات', 'غماز', 'غمازات'],
  ['زجاج', 'ازاز', 'قزاز'],
  ['مفتاح', 'زرار', 'زراير', 'مفاتيح'],
  ['دركسيون', 'طارة', 'طاره'],
  // Egyptian dialect part names <-> catalog/formal names (bidirectional)
  ['دينامو', 'مولد', 'alternator', 'dynamo'],
  ['فتيس', 'جيربوكس', 'جير', 'gearbox', 'transmission'],
  ['موتور', 'محرك', 'engine', 'motor'],
  ['عفشة', 'عفشه', 'suspension'],
  ['كبالن', 'كوبلن', 'cv joint'],
  ['طرمبة', 'طلمبة', 'مضخة', 'مضخه', 'pump'],
  ['مرش', 'مارش', 'بادئ', 'starter'],
  ['سيرفو', 'servo', 'booster'],
  ['كربراتير', 'كاربراتير', 'كربيراتير', 'carburetor'],
  ['تيل', 'فحمات', 'brake pads'],
  ['شكمان', 'عادم', 'exhaust', 'muffler'],
  ['كبوت', 'غطاء محرك', 'hood', 'bonnet'],
  ['شنطة', 'شنطه', 'trunk'],
  ['كاوتش', 'اطارات', 'إطارات', 'tire', 'tyre'],
  ['جنط', 'جنوط', 'rim', 'wheel'],
  ['بطارية', 'بطاريه', 'battery'],
  ['لمبة', 'لمبه', 'bulb', 'lamp'],
  ['فيوز', 'فيوزات', 'fuse'],
  ['كنترول', 'كمبيوتر', 'ecu', 'control unit'],
  ['ضفيرة', 'ضفيره', 'harness', 'wiring'],
  ['اسكترا', 'اسكاترا', 'علبة دركسيون', 'steering rack'],
  ['ثلاجة', 'تلاجة', 'evaporator'],
  ['سربنتينة', 'سربنتينه', 'condenser'],
  ['كوع', 'كوعة', 'وصلة'],
  ['جوان', 'جوانات', 'gasket'],
  ['اويل سيل', 'أويل سيل', 'oil seal'],
  ['بلية', 'بليه', 'رولمان', 'bearing'],
  ['دبرياج', 'كلتش', 'clutch'],
  ['حدافة', 'حدافه', 'flywheel'],
  ['كرنك', 'عمود كرنك', 'crankshaft'],
  ['بستم', 'بساتم', 'piston'],
  ['صباب', 'صبابات', 'valve'],
  ['ترموستات', 'ثرموستات', 'thermostat'],
  ['مروحة', 'مروحه', 'fan'],
  ['قاعدة', 'قاعده', 'كرسي موتور', 'mount'],
  ['شداد', 'شدادات', 'tensioner'],
  ['كاتينة', 'كاتينه', 'جنزير', 'timing chain'],
  ['حشو', 'طقم اصلاح'],
  ['ماسورة', 'ماسوره', 'خرطوم', 'hose'],
  ['عوامة', 'عوامه', 'float'],
  ['عداد', 'عدادات', 'cluster'],
  ['كونتاك', 'كونتاكت', 'ignition'],
  ['ريموت', 'مفتاح ريموت', 'remote'],
  ['كاسيت', 'راديو', 'radio'],
  ['سماعة', 'سماعه', 'speaker'],
  ['فرش', 'فرشة', 'upholstery'],
  ['كرسي', 'كراسي', 'seat'],
  ['حزام', 'حزام امان', 'seatbelt'],
  ['ايرباج', 'وسادة هوائية', 'airbag'],
  ['سقف', 'فتحة سقف', 'sunroof'],
  ['عتبة', 'عتب', 'sill'],
  ['شبكة', 'شبكه', 'grille'],
  ['علامة', 'شعار', 'emblem'],
  ['مسند', 'مساند', 'armrest'],
  ['درج', 'تابلوه', 'dashboard'],
  ['كونسول', 'كونسولة', 'console'],
  ['دواسة', 'دواسه', 'pedal'],
  ['عصاية', 'عصايه', 'shifter']
];

const SEARCH_STOP_WORDS = new Set([
  'عايز', 'محتاج', 'ابحث', 'عن', 'في', 'من', 'على', 'الي', 'إلى', 'سعر', 'اسعار',
  'للبيع', 'اصلي', 'أصلي', 'استيراد', 'مستعمل', 'سياره', 'سيارة', 'عربيه', 'عربية',
  'for', 'the', 'and', 'car', 'auto', 'used', 'genuine', 'original', 'price'
]);

export const MAX_SEARCH_QUERY_LENGTH = 120;
export const RECENT_SEARCHES_STORAGE_KEY = 'souq_recent_searches_v1';
export const LAST_VEHICLE_STORAGE_KEY = 'souq_last_vehicle_v1';
export const MAX_RECENT_SEARCHES = 8;

const MAX_SEARCH_CACHE_ENTRIES = 500;
const subcategoryTermsCache = new Map();
const resolvedPartTermsCache = new Map();
const resolvedCategoryTermsCache = new Map();
const normalizedListingCache = new WeakMap();

const ARABIC_DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

function setBoundedMap(map, key, value) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

export function sanitizeQueryInput(value, maxLength = MAX_SEARCH_QUERY_LENGTH) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, Math.max(1, Number(maxLength) || MAX_SEARCH_QUERY_LENGTH));
}

export function normalizeSearchValue(value) {
  return String(value ?? '')
    .replace(/[٠-٩۰-۹]/g, digit => ARABIC_DIGIT_MAP[digit] || digit)
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

export function normalizeOemCode(value) {
  return normalizeSearchValue(value).replace(/[^a-z0-9\u0621-\u064a]/g, '');
}

export function tokenizeSearchQuery(queryText) {
  const cleaned = normalizeSearchValue(sanitizeQueryInput(queryText));
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/[\s,/|]+/).filter(Boolean);
  const meaningful = rawTokens.filter(token => !SEARCH_STOP_WORDS.has(token));
  return meaningful.length > 0 ? meaningful : rawTokens;
}

// Build fast bidirectional synonym lookup maps once at module init
const tokenSynonymMap = new Map();
function registerSynonymGroup(terms) {
  const normalized = [...new Set(terms.map(normalizeSearchValue).filter(Boolean))];
  if (normalized.length < 2) return;
  for (const term of normalized) {
    const existing = tokenSynonymMap.get(term) || new Set();
    for (const peer of normalized) {
      if (peer !== term) existing.add(peer);
    }
    tokenSynonymMap.set(term, existing);
  }
}

for (const group of VEHICLE_ALIAS_GROUPS) {
  registerSynonymGroup(group);
}
for (const group of PART_TOKEN_SYNONYM_GROUPS) {
  registerSynonymGroup(group);
}
// Enrich bilingual token synonyms from the full Egypt vehicle catalog
for (const make of getAllMakes()) {
  registerSynonymGroup([make.slug, make.slug.replace(/_/g, ' '), make.en, make.ar]);
}
for (const { model } of getAllModelsWithMake()) {
  const shortEn = String(model.en || '').replace(/\([^)]*\)/g, '').trim();
  const shortAr = String(model.ar || '').replace(/\([^)]*\)/g, '').trim();
  registerSynonymGroup([model.slug, model.slug.replace(/_/g, ' '), shortEn, shortAr]);
}
// Enrich bilingual automotive part synonyms from the canonical 2-level catalog
for (const part of CATALOG_PARTS) {
  registerSynonymGroup([part.name_ar, part.name_en, ...(part.search_aliases || [])]);
}

// Strip the Arabic definite article ال when the remainder is a real word
// (الفانوس -> فانوس). Short words and words where ال is part of the name
// (النترا, التيما) are left alone via the length floor + synonym check in
// getTokenVariants, which keeps the original token first anyway.
export function stripArabicArticle(token) {
  const t = String(token || '');
  if (t.length >= 5 && t.startsWith('ال') && !tokenSynonymMap.has(t)) return t.slice(2);
  return t;
}

// Bounded vocabulary for typo recovery: known part terms only, so a typo
// like ديناموا resolves to دينامو and then via synonyms to مولد listings.
const fuzzyVocab = [...new Set(
  PART_TOKEN_SYNONYM_GROUPS.flat().map(normalizeSearchValue).filter((t) => t.length >= 4 && !t.includes(' '))
)];
const fuzzyVariantCache = new Map();
function fuzzySynonymVariants(token) {
  if (fuzzyVariantCache.has(token)) return fuzzyVariantCache.get(token);
  const maxDist = token.length <= 5 ? 1 : 2;
  const found = [];
  for (const term of fuzzyVocab) {
    if (Math.abs(term.length - token.length) > maxDist) continue;
    if (damerauLevenshtein(token, term) <= maxDist) {
      found.push(term, ...getTokenVariants(term).slice(1));
      if (found.length >= 24) break;
    }
  }
  const unique = [...new Set(found)];
  setBoundedMap(fuzzyVariantCache, token, unique);
  return unique;
}

export function getTokenVariants(token) {
  const variants = [token];
  const seen = new Set(variants);
  const addWithSynonyms = (base) => {
    if (!base || seen.has(base)) {
      // still expand synonyms of an already-seen base once
      if (!base) return;
    } else {
      seen.add(base);
      variants.push(base);
    }
    const synonyms = tokenSynonymMap.get(base);
    if (synonyms) {
      for (const syn of synonyms) {
        if (!seen.has(syn)) {
          seen.add(syn);
          variants.push(syn);
        }
      }
    }
  };
  addWithSynonyms(token);
  const stripped = stripArabicArticle(token);
  if (stripped !== token) addWithSynonyms(stripped);
  return variants;
}

function orthographicSearchVariants(term) {
  const base = String(term || '').trim();
  if (!base) return [];
  const variants = new Set([base]);
  const swaps = [
    [/ة/g, 'ه'], [/ه(?=\s|$)/g, 'ة'], [/ى/g, 'ي'], [/ي(?=\s|$)/g, 'ى'],
    [/ؤ/g, 'و'], [/ئ/g, 'ي'], [/إ/g, 'ا'], [/أ/g, 'ا'], [/آ/g, 'ا']
  ];
  for (const [pattern, replacement] of swaps) {
    variants.add(base.replace(pattern, replacement));
  }
  if (/^ا/.test(base)) {
    variants.add(`أ${base.slice(1)}`);
    variants.add(`إ${base.slice(1)}`);
  }
  const stripped = stripArabicArticle(base);
  if (stripped !== base) variants.add(stripped);
  if (!base.startsWith('ال') && base.length >= 3 && !base.includes(' ')) variants.add(`ال${base}`);
  return [...variants].filter(Boolean);
}

/**
 * Bounded candidate terms for a server-side PostgREST prefilter. The exact
 * client matcher still verifies every candidate, so this set deliberately
 * includes exact, synonym, orthographic and typo variants.
 */
export function getSearchTokenCandidateVariants(token) {
  const normalized = normalizeSearchValue(token);
  if (!normalized) return [];
  const variants = new Set();
  for (const variant of [...getTokenVariants(normalized), ...fuzzySynonymVariants(normalized)]) {
    for (const orthographic of orthographicSearchVariants(variant)) variants.add(orthographic);
    if (variants.size >= 48) break;
  }
  return [...variants].slice(0, 48);
}

export function buildSearchCandidatePlan(queryText) {
  const sanitizedQuery = sanitizeQueryInput(queryText);
  const ccExtract = sanitizedQuery
    ? extractEngineCCFromQuery(sanitizedQuery)
    : { engineCC: null, matchedToken: '' };
  const effectiveQueryText = ccExtract.engineCC && ccExtract.matchedToken
    ? sanitizedQuery
      .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
      .replace(new RegExp(ccExtract.matchedToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ')
      .replace(/\s+/g, ' ')
      .trim()
    : sanitizedQuery;
  return {
    queryText: sanitizedQuery,
    effectiveQueryText,
    engineCC: ccExtract.engineCC || '',
    tokens: tokenizeSearchQuery(effectiveQueryText).map(token => ({
      token,
      variants: getSearchTokenCandidateVariants(token)
    }))
  };
}

const GENERIC_PART_MODIFIERS = new Set([
  'امامي', 'اماميه', 'خلفي', 'خلفيه', 'جانبي', 'جانبيه', 'يمين', 'شمال', 'يسار',
  'كامل', 'كامله', 'طقم', 'صغير', 'كبير', 'داخلي', 'داخليه', 'خارجي', 'خارجيه',
  'ثالث', 'قدام', 'غطاء', 'بالموتور', 'بالسوستة', 'بالسوسته', 'والبطاحة', 'والبطاحه'
]);

export function getSubcategoryTerms(sub) {
  if (subcategoryTermsCache.has(sub)) return subcategoryTermsCache.get(sub);
  const raw = String(sub || '').trim();
  const partRec = getPartRecord(raw);
  const baseTerms = [];
  if (raw) baseTerms.push(raw);
  if (partRec) {
    baseTerms.push(partRec.name_ar, partRec.name_en, ...(partRec.search_aliases || []));
  }
  const sourceForWords = partRec ? partRec.name_ar : raw;
  const cleaned = String(sourceForWords || '').replace(/[()\/,-]/g, ' ').trim();
  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length > 2 && !GENERIC_PART_MODIFIERS.has(normalizeSearchValue(w)));
  const terms = [...new Set([...baseTerms, ...words].filter(Boolean))];
  setBoundedMap(subcategoryTermsCache, sub, terms);
  return terms;
}

/**
 * Evaluates how a listing's position matches a buyer's target position filter.
 * Returns:
 *   - 'exact' when the listing position matches the target position directly
 *   - 'compatible_set' when the listing is a broader set that includes the requested corner/side
 *   - null when it does not match
 */
export function evaluatePositionMatch(itemPosition, targetPosition, positionType = '') {
  const effectiveType = positionType && positionType !== POSITION_TYPES.NONE ? positionType : '';
  const target = normalizePositionValue(targetPosition, effectiveType);
  if (!target) return null;
  const itemPos = normalizePositionValue(itemPosition, effectiveType);
  if (!itemPos) return null;
  if (itemPos === target) return 'exact';
  const compatSets = getCompatibleSetPositions(effectiveType, target);
  if (compatSets.includes(itemPos)) return 'compatible_set';
  return null;
}

function getNormalizedListing(item) {
  if (!item || typeof item !== 'object') {
    return {
      make: '',
      model: '',
      year: '',
      engineCC: null,
      partName: '',
      partNumber: '',
      oemCode: '',
      category: '',
      subcategory: '',
      canonicalCategory: '',
      canonicalSubcategory: '',
      canonicalPosition: null,
      positionType: POSITION_TYPES.NONE,
      fitmentEvidence: '',
      combinedText: '',
      searchFields: []
    };
  }
  const rawItemEngineCC = item.engineCC ?? item.engine_cc ?? null;
  const cached = normalizedListingCache.get(item);
  if (
    cached &&
    cached.rawMake === item.make &&
    cached.rawModel === item.model &&
    cached.rawYear === item.year &&
    cached.rawEngineCC === rawItemEngineCC &&
    cached.rawPartName === item.partName &&
    cached.rawPartNumber === item.partNumber &&
    cached.rawCategory === item.category &&
    cached.rawSubcategory === item.subcategory &&
    cached.rawPosition === item.position &&
    cached.rawFitmentEvidence === item.fitmentEvidence
  ) {
    return cached;
  }

  const make = normalizeSearchValue(item.make);
  const model = normalizeSearchValue(item.model);
  const year = normalizeSearchValue(item.year);
  const engineCC = normalizeEngineCC(rawItemEngineCC);
  const engineCCAr = engineCC && engineCC !== 'all' ? normalizeSearchValue(formatEngineCCLabel(engineCC, 'ar')) : '';
  const engineCCEn = engineCC && engineCC !== 'all' ? normalizeSearchValue(formatEngineCCLabel(engineCC, 'en')) : '';
  const engineCCCode = engineCC && engineCC !== 'all' ? normalizeSearchValue(engineCC) : '';
  const partName = normalizeSearchValue(item.partName);
  const partNumber = normalizeSearchValue(item.partNumber);
  const oemCode = normalizeOemCode(item.partNumber);
  const fitmentEvidence = normalizeSearchValue(item.fitmentEvidence);
  const category = normalizeSearchValue(item.category);
  const subcategory = normalizeSearchValue(item.subcategory);

  // Resolve legacy & canonical 2-level taxonomy + dynamic position metadata
  const resolved = resolveLegacyCategoryAndPart(item.category, item.subcategory, item.position);
  const canonicalCategory = normalizeSearchValue(resolved.category);
  const canonicalSubcategory = normalizeSearchValue(resolved.subcategory);
  const canonicalPosition = resolved.position;
  const positionType = resolved.positionType;

  const catRec = getCategoryRecord(resolved.category);
  const partRec = getPartRecord(resolved.subcategory, resolved.category);
  const aliasTokens = partRec
    ? [partRec.name_en, ...(partRec.search_aliases || [])].map(normalizeSearchValue).filter(Boolean)
    : [];
  const catEn = catRec ? normalizeSearchValue(catRec.name_en) : '';
  const posAr = canonicalPosition ? normalizeSearchValue(getPositionLabel(canonicalPosition, 'ar')) : '';
  const posEn = canonicalPosition ? normalizeSearchValue(getPositionLabel(canonicalPosition, 'en')) : '';
  const posSlug = canonicalPosition ? normalizeSearchValue(canonicalPosition.replace(/_/g, ' ')) : '';

  const searchFields = [
    partName,
    partNumber,
    make,
    model,
    year,
    engineCCCode,
    engineCCAr,
    engineCCEn,
    fitmentEvidence,
    category,
    subcategory,
    canonicalCategory,
    catEn,
    canonicalSubcategory,
    posAr,
    posEn,
    posSlug,
    ...aliasTokens
  ];
  const combinedText = [...new Set(searchFields.filter(Boolean))].join(' ');

  const entry = {
    rawMake: item.make,
    rawModel: item.model,
    rawYear: item.year,
    rawEngineCC: rawItemEngineCC,
    rawPartName: item.partName,
    rawPartNumber: item.partNumber,
    rawCategory: item.category,
    rawSubcategory: item.subcategory,
    rawPosition: item.position,
    rawFitmentEvidence: item.fitmentEvidence,
    make,
    model,
    year,
    engineCC,
    partName,
    partNumber,
    oemCode,
    fitmentEvidence,
    category,
    subcategory,
    canonicalCategory,
    canonicalSubcategory,
    canonicalPosition,
    positionType,
    combinedText,
    searchFields
  };
  normalizedListingCache.set(item, entry);
  return entry;
}

function getNormalizedPartTerms(category, part, resolvedPart) {
  const cacheKey = `${category}::${part}::${resolvedPart}`;
  if (resolvedPartTermsCache.has(cacheKey)) return resolvedPartTermsCache.get(cacheKey);
  const legacyGroup = partCategories.find((c) => c.id === category);
  const legacyPart = legacyGroup?.parts.find((p) => p.id === part);
  const rawTerms = legacyPart?.terms
    ? [...legacyPart.terms, ...getSubcategoryTerms(resolvedPart)]
    : getSubcategoryTerms(resolvedPart);
  const normalized = [...new Set(rawTerms.map(normalizeSearchValue).filter(Boolean))];
  setBoundedMap(resolvedPartTermsCache, cacheKey, normalized);
  return normalized;
}

function getNormalizedCategoryTerms(category, resolvedCategory) {
  const cacheKey = `${category}::${resolvedCategory}`;
  if (resolvedCategoryTermsCache.has(cacheKey)) return resolvedCategoryTermsCache.get(cacheKey);
  const catRec = getCategoryRecord(resolvedCategory) || getCategoryRecord(category);
  const subs = getSubcategories(resolvedCategory);
  const rawTerms = [
    resolvedCategory,
    catRec?.name_en || '',
    ...(catRec?.aliases || []),
    ...subs.flatMap((s) => getSubcategoryTerms(s))
  ];
  const normalized = [...new Set(rawTerms.map(normalizeSearchValue).filter((term) => term && term.length >= 3))];
  setBoundedMap(resolvedCategoryTermsCache, cacheKey, normalized);
  return normalized;
}

function scoreListingQueryMatch(item, norm, search, queryOem, tokens) {
  let score = 0;

  // 1. Exact or normalized OEM part-number match (highest conversion intent)
  if (queryOem.length >= 3 && norm.oemCode) {
    if (norm.oemCode === queryOem) {
      score += 120;
    } else if (norm.oemCode.includes(queryOem)) {
      score += 85;
    }
  }

  // 2. Contiguous full-phrase match on primary fields
  if (norm.partName === search) {
    score += 80;
  } else if (norm.partName.startsWith(search)) {
    score += 60;
  } else if (norm.partName.includes(search)) {
    score += 45;
  } else if (norm.combinedText.includes(search)) {
    score += 35;
  }

  // 3. Multi-token cross-field match (supports "فانوس كورولا 2018", "toyota alternator", "ثلاجة تكييف", etc.)
  if (tokens.length > 0) {
    let matchedCount = 0;
    let tokenScore = 0;

    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      const tokenOem = normalizeOemCode(token);
      let bestForToken = 0;

      if (/^(19\d{2}|20\d{2})$/.test(token)) {
        if (norm.year === token || matchesYear(item.year, token)) {
          bestForToken = 30;
        }
      }

      if (bestForToken === 0 && tokenOem.length >= 3 && norm.oemCode && norm.oemCode.includes(tokenOem)) {
        bestForToken = norm.oemCode === tokenOem ? 65 : 40;
      }

      if (bestForToken === 0) {
        if (norm.partName.includes(token) || norm.subcategory.includes(token) || norm.canonicalSubcategory.includes(token)) {
          bestForToken = 28;
        } else if (norm.make.includes(token) || norm.model.includes(token) || norm.category.includes(token) || norm.canonicalCategory.includes(token)) {
          bestForToken = 24;
        } else if (norm.combinedText.includes(token)) {
          bestForToken = 18;
        } else {
          // Check bilingual/automotive synonyms (incl. ال-stripped form)
          const variants = getTokenVariants(token);
          for (let v = 1; v < variants.length; v += 1) {
            const syn = variants[v];
            if (syn.length >= 2 && norm.combinedText.includes(syn)) {
              bestForToken = 14;
              break;
            }
          }
          // Typo tolerance: bounded edit distance against listing words,
          // ranked below exact (28) and synonym (14) matches. Candidate
          // count is capped so large catalogs stay fast.
          if (bestForToken === 0 && token.length >= 4 && !/^\d+$/.test(token)) {
            const maxDist = token.length <= 5 ? 1 : 2;
            const words = norm.combinedText.split(' ');
            let checked = 0;
            for (const word of words) {
              if (checked >= 60) break;
              if (word.length < 4 || Math.abs(word.length - token.length) > maxDist) continue;
              checked += 1;
              if (damerauLevenshtein(token, word) <= maxDist) {
                bestForToken = 8;
                break;
              }
            }
            if (bestForToken === 0) {
              for (const syn of fuzzySynonymVariants(token)) {
                if (syn.length >= 2 && norm.combinedText.includes(syn)) {
                  bestForToken = 8;
                  break;
                }
              }
            }
          }
        }
      }

      if (bestForToken > 0) {
        matchedCount += 1;
        tokenScore += bestForToken;
      }
    }

    if (matchedCount === tokens.length) {
      score += tokenScore + (tokens.length > 1 ? 20 : 0);
    } else if (score === 0) {
      return 0;
    }
  }

  return score;
}

export function filterParts(listings, filters = {}) {
  if (!Array.isArray(listings) || listings.length === 0) return [];
  const {
    make = '',
    model = '',
    year = '',
    yearFrom = '',
    yearTo = '',
    engineCC = '',
    engine_cc = '',
    queryText = '',
    category = '',
    part = '',
    position = ''
  } = filters;

  const hasCategory = Boolean(category && normalizeSearchValue(category) !== 'all');
  const hasPart = Boolean(part && normalizeSearchValue(part) !== 'all');
  const hasPosition = Boolean(position && normalizeSearchValue(position) !== 'all');

  const mappedLegacyCategory = LEGACY_CATEGORY_MAP[category] || category;
  const mappedLegacyPart = LEGACY_PART_MAP[part] || part;
  const resolvedFilter = resolveLegacyCategoryAndPart(mappedLegacyCategory, mappedLegacyPart, position);

  const directCategoryRecord = hasCategory ? getCategoryRecord(mappedLegacyCategory) : null;
  let resolvedCategory = directCategoryRecord ? directCategoryRecord.name_ar : mappedLegacyCategory;
  let resolvedPart = mappedLegacyPart;

  if (hasCategory) {
    const isCatValid = isValidCategory(resolvedCategory) || Boolean(directCategoryRecord);
    if (!isCatValid) return [];
  }

  if (hasPart) {
    if (!hasCategory) return [];
    const directPartRecord = getPartRecord(mappedLegacyPart, resolvedCategory);
    if (directPartRecord && directPartRecord.category_ar === resolvedCategory) {
      resolvedPart = directPartRecord.name_ar;
    } else if (
      resolvedFilter.category === resolvedCategory
      && isValidSubcategory(resolvedCategory, resolvedFilter.subcategory)
    ) {
      resolvedPart = resolvedFilter.subcategory;
    }

    const isSubValid = isValidCategory(resolvedCategory) && isValidSubcategory(resolvedCategory, resolvedPart);
    if (!isSubValid) return [];
  }

  const activePartPositionType = hasPart
    ? getPartPositionType(resolvedPart, resolvedCategory)
    : POSITION_TYPES.NONE;

  // Allow explicit position filter or an inferred legacy position (e.g., filtering by legacy "مساعدين أمامي")
  const explicitTargetPosition = hasPosition
    ? normalizePositionValue(position, activePartPositionType !== POSITION_TYPES.NONE ? activePartPositionType : '')
    : null;
  if (hasPosition && !explicitTargetPosition) {
    return [];
  }
  const targetPosition = explicitTargetPosition;

  const partTerms = hasPart ? getNormalizedPartTerms(category, part, resolvedPart) : null;
  const categoryTerms = (hasCategory && !hasPart) ? getNormalizedCategoryTerms(category, resolvedCategory) : null;

  const sanitizedQuery = sanitizeQueryInput(queryText);
  // Extract optional CC embedded in free-text query (e.g. "موتور لانسر 1600", "رادياتير 1.5 تيربو", "فتيس ١٣٠٠")
  const explicitEngineCC = normalizeEngineCC(engineCC || engine_cc);
  const queryCCExtract = (!explicitEngineCC || explicitEngineCC === 'all') && sanitizedQuery
    ? extractEngineCCFromQuery(sanitizedQuery)
    : { engineCC: null, matchedToken: '' };
  const activeEngineCC = (explicitEngineCC && explicitEngineCC !== 'all')
    ? explicitEngineCC
    : (queryCCExtract.engineCC || null);

  // If the CC came from free-text query, strip only the CC token from text tokens so compatible 'all'/null listings still match!
  const effectiveQueryText = queryCCExtract.engineCC && queryCCExtract.matchedToken
    ? sanitizedQuery
      .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
      .replace(new RegExp(queryCCExtract.matchedToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ')
      .replace(/\s+/g, ' ')
      .trim()
    : sanitizedQuery;

  const search = normalizeSearchValue(effectiveQueryText);
  const queryOem = normalizeOemCode(effectiveQueryText);
  const tokens = tokenizeSearchQuery(effectiveQueryText);

  const normMake = normalizeSearchValue(make);
  const normModel = normalizeSearchValue(model);
  const normYear = normalizeSearchValue(year);
  const parsedYearFrom = Number.parseInt(String(yearFrom || ''), 10);
  const parsedYearTo = Number.parseInt(String(yearTo || ''), 10);
  const rangeYearFrom = Number.isFinite(parsedYearFrom) ? parsedYearFrom : null;
  const rangeYearTo = Number.isFinite(parsedYearTo) ? parsedYearTo : null;
  const hasYearRange = rangeYearFrom !== null || rangeYearTo !== null;
  const normResolvedPart = hasPart ? normalizeSearchValue(resolvedPart) : '';
  const normResolvedCategory = hasCategory ? normalizeSearchValue(resolvedCategory) : '';
  const hasMake = Boolean(normMake && normMake !== 'all');
  const hasModel = Boolean(normModel && normModel !== 'all');
  const hasYear = Boolean(normYear && normYear !== 'all');
  const hasSpecificEngineCC = Boolean(activeEngineCC && activeEngineCC !== 'all');
  const filteredPartIsCCSensitive = hasPart ? isPartEngineCCSensitive(resolvedPart, resolvedCategory) : null;

  const matched = [];
  for (let idx = 0; idx < listings.length; idx += 1) {
    const item = listings[idx];
    const norm = getNormalizedListing(item);
    if (hasMake && !matchesVehicleMake(item.make, make)) continue;
    if (hasModel && !matchesVehicleModel(item.make, item.model, make, model)) continue;
    if (hasYear) {
      if (norm.year !== normYear && !matchesYear(item.year, year)) {
        continue;
      }
    }
    if (hasYearRange) {
      const listingYears = parseYearField(item.year).years.map(Number).filter(Number.isFinite);
      const inRange = listingYears.some(listingYear =>
        (rangeYearFrom === null || listingYear >= rangeYearFrom)
        && (rangeYearTo === null || listingYear <= rangeYearTo));
      if (!inRange) continue;
    }

    // Smart Fitment Filter Rule for Engine Displacement (CC):
    // Engine CC ONLY affects parts that actually vary by displacement (e.g. engine, ECU, throttle body, radiator).
    // Non-CC-sensitive parts (body, lights, mirrors, interior, brakes, etc.) remain unaffected.
    let engineCCRank = 0;
    if (hasSpecificEngineCC && filteredPartIsCCSensitive !== false) {
      const itemIsCCSensitive = filteredPartIsCCSensitive === true || isListingEngineCCSensitive(item);
      if (itemIsCCSensitive) {
        if (!matchesEngineCCFilter(norm.engineCC, activeEngineCC)) continue;
        engineCCRank = getEngineCCMatchRank(norm.engineCC, activeEngineCC);
      }
    }

    if (hasPart) {
      const itemSub = norm.canonicalSubcategory || norm.subcategory;
      const itemCat = norm.canonicalCategory || norm.category;
      if (itemSub) {
        if (itemSub !== normResolvedPart) continue;
        if (isOtherTaxonomyValue(resolvedPart) && itemCat && normResolvedCategory && itemCat !== normResolvedCategory) {
          continue;
        }
      } else if (itemCat && itemCat !== normResolvedCategory) {
        continue;
      } else {
        const nameMatch = partTerms && partTerms.some((term) => norm.partName.includes(term) || norm.combinedText.includes(term));
        if (!nameMatch) continue;
      }
    } else if (hasCategory) {
      const itemCat = norm.canonicalCategory || norm.category;
      if (itemCat) {
        if (itemCat !== normResolvedCategory) continue;
      } else {
        const nameMatch = categoryTerms && categoryTerms.some((term) => norm.partName.includes(term));
        if (!nameMatch) continue;
      }
    }

    // Dynamic Position / Side filtering + Smart Set Matching
    let positionTier = 0;
    let isCompatSet = false;
    if (targetPosition) {
      const effectivePosType = activePartPositionType !== POSITION_TYPES.NONE
        ? activePartPositionType
        : norm.positionType;
      const matchKind = evaluatePositionMatch(norm.canonicalPosition, targetPosition, effectivePosType);
      if (!matchKind) continue;
      if (matchKind === 'compatible_set') {
        const compatOrder = getCompatibleSetPositions(effectivePosType, targetPosition);
        const compatRank = compatOrder.indexOf(norm.canonicalPosition);
        positionTier = 1 + (compatRank >= 0 ? compatRank : compatOrder.length);
        isCompatSet = true;
      }
    }

    let score = 0;
    if (search) {
      score = scoreListingQueryMatch(item, norm, search, queryOem, tokens);
      if (score <= 0) continue;
    }

    const resultItem = isCompatSet
      ? { ...item, _isCompatibleSetMatch: true, _requestedPosition: targetPosition }
      : item;
    matched.push({ item: resultItem, positionTier, engineCCRank, score, idx });
  }

  // Sort priority: exact position matches first, then exact engine_cc matches ahead of 'all'/null, then text relevance
  if ((targetPosition || hasSpecificEngineCC || search) && matched.length > 1) {
    matched.sort(
      (a, b) => (a.positionTier - b.positionTier)
        || (a.engineCCRank - b.engineCCRank)
        || (b.score - a.score)
        || (a.idx - b.idx)
    );
  }

  return matched.map((entry) => entry.item);
}

// Compute live category counts against current non-category filters in a single pass
export function computeCategoryCounts(listings, filters = {}) {
  const baseMatches = filterParts(listings, {
    make: filters.make || '',
    model: filters.model || '',
    year: filters.year || '',
    engineCC: filters.engineCC || filters.engine_cc || '',
    queryText: filters.queryText || ''
  });
  const counts = new Map();
  const categories = getCategories({ includeOther: true });

  for (let c = 0; c < categories.length; c += 1) {
    const cat = categories[c];
    const normCat = normalizeSearchValue(cat);
    const terms = getNormalizedCategoryTerms(cat, cat);
    let hitCount = 0;
    for (let i = 0; i < baseMatches.length; i += 1) {
      const norm = getNormalizedListing(baseMatches[i]);
      const itemCat = norm.canonicalCategory || norm.category;
      if (itemCat) {
        if (itemCat === normCat) hitCount += 1;
      } else if (terms.some((term) => norm.partName.includes(term))) {
        hitCount += 1;
      }
    }
    if (hitCount > 0) {
      counts.set(cat, hitCount);
    }
  }

  return { total: baseMatches.length, counts };
}

// Extract structured search intent (make, model, year, engineCC, category, part) from free-text queries
export function extractSearchIntent(queryText, listings = []) {
  const sanitized = sanitizeQueryInput(queryText);
  const tokens = tokenizeSearchQuery(sanitized);
  if (tokens.length === 0) return null;

  const intent = { make: '', model: '', year: '', engineCC: '', category: '', part: '' };

  // 0. Detect Engine Displacement (CC / Liter / Turbo / Hybrid / EV)
  const ccExtract = extractEngineCCFromQuery(sanitized);
  if (ccExtract.engineCC) {
    intent.engineCC = ccExtract.engineCC;
  }

  // 1. Detect 4-digit year token (exclude token already matched as CC)
  const ccTokensSet = new Set(
    ccExtract.matchedToken ? tokenizeSearchQuery(ccExtract.matchedToken) : []
  );
  for (const token of tokens) {
    if (ccTokensSet.has(token)) continue;
    if (/^(19[7-9]\d|20[0-3]\d)$/.test(token)) {
      intent.year = token;
      break;
    }
  }

  // 2. Detect make and model from catalog listings (including Arabic aliases)
  const makeMap = new Map();
  const modelMap = new Map();
  for (const item of listings) {
    if (item?.make) {
      const nm = normalizeSearchValue(item.make);
      if (nm && !makeMap.has(nm)) makeMap.set(nm, String(item.make).trim());
    }
    if (item?.model) {
      const nmod = normalizeSearchValue(item.model);
      if (nmod && !modelMap.has(nmod)) {
        modelMap.set(nmod, { model: String(item.model).trim(), make: String(item.make || '').trim() });
      }
    }
  }

  for (const token of tokens) {
    if (ccTokensSet.has(token)) continue;
    const variants = getTokenVariants(token);
    if (!intent.make) {
      for (const variant of variants) {
        if (makeMap.has(variant)) {
          intent.make = makeMap.get(variant);
          break;
        }
      }
    }
    if (!intent.model) {
      for (const variant of variants) {
        if (modelMap.has(variant)) {
          const hit = modelMap.get(variant);
          intent.model = hit.model;
          if (!intent.make && hit.make) intent.make = hit.make;
          break;
        }
      }
    }
    if (!intent.make) {
      const catMake = resolveCanonicalMake(token);
      if (catMake) intent.make = catMake.slug;
    }
    if (!intent.model) {
      const catModel = resolveCanonicalModel(intent.make, token);
      if (catModel) {
        intent.model = catModel.isLegacyFamily ? catModel.family.legacySlugs[0] : catModel.model.slug;
        if (!intent.make && catModel.make) intent.make = catModel.make.slug;
      }
    }
  }

  const vehicleAndYearTokens = new Set([...ccTokensSet]);
  for (const token of tokens) {
    if (token === intent.year) {
      vehicleAndYearTokens.add(token);
      continue;
    }
    const variants = getTokenVariants(token);
    if (intent.make && variants.some((v) => v === normalizeSearchValue(intent.make) || makeMap.get(v) === intent.make || resolveCanonicalMake(v)?.slug === intent.make)) {
      vehicleAndYearTokens.add(token);
      continue;
    }
    if (intent.model && variants.some((v) => v === normalizeSearchValue(intent.model) || modelMap.get(v)?.model === intent.model || resolveCanonicalModel(intent.make, v))) {
      vehicleAndYearTokens.add(token);
    }
  }

  // 3. Detect canonical subcategory & parent category by best multi-token / full-phrase match
  const partTokens = tokens.filter((t) => !vehicleAndYearTokens.has(t) && t.length >= 2);
  const partPhrase = partTokens.join(' ');
  const categories = getCategories();
  let bestPartMatch = null;

  for (const cat of categories) {
    const subs = getSubcategories(cat);
    for (const sub of subs) {
      const normSub = normalizeSearchValue(sub);
      const terms = getSubcategoryTerms(sub).map(normalizeSearchValue).filter(Boolean);
      const haystack = `${normSub} ${terms.join(' ')}`;

      let score = 0;
      if (partPhrase && partPhrase.length >= 3) {
        if (normSub === partPhrase || terms.includes(partPhrase)) {
          score += 220;
        } else if (normSub.includes(partPhrase) || terms.some((t) => t.includes(partPhrase))) {
          score += 140;
        }
      }

      let matchedTokenCount = 0;
      for (const token of partTokens) {
        if (token.length < 3) continue;
        const variants = getTokenVariants(token);
        const directHit = terms.some((term) => term === token || (term.length >= 4 && term.includes(token))) || normSub.includes(token);
        if (directHit) {
          matchedTokenCount += 1;
          score += 45;
        } else if (variants.some((v) => v.length >= 3 && haystack.includes(v))) {
          matchedTokenCount += 1;
          score += 35;
        }
      }

      if (matchedTokenCount > 0 && partTokens.length > 1 && matchedTokenCount === partTokens.length) {
        score += 50;
      }

      if (score > 0 && (!bestPartMatch || score > bestPartMatch.score)) {
        bestPartMatch = { cat, sub, score };
      }
    }
  }

  if (bestPartMatch) {
    intent.category = bestPartMatch.cat;
    intent.part = bestPartMatch.sub;
  }

  const detectedCount = [intent.make, intent.model, intent.year, intent.engineCC, intent.category].filter(Boolean).length;
  // Offer intent banner only when at least 2 structured dimensions (e.g. model+year, part+CC, or part+model) are extracted
  return detectedCount >= 2 ? intent : null;
}

/**
 * Detects whether the active search filters or free-text query target an Engine-CC-sensitive part.
 * Returns the canonical part record if sensitive, otherwise null.
 */
export function detectEngineCCSensitivePart(filters = {}, listings = []) {
  const rawPart = String(filters?.part || '').trim();
  const rawCategory = String(filters?.category || '').trim();
  if (rawPart) {
    const mappedPart = LEGACY_PART_MAP[rawPart] || rawPart;
    const mappedCat = LEGACY_CATEGORY_MAP[rawCategory] || rawCategory;
    const direct = getPartRecord(mappedPart, mappedCat);
    if (direct) return direct.requires_engine_cc ? direct : null;
    const resolved = resolveLegacyCategoryAndPart(mappedCat, mappedPart);
    const resPart = resolved.subcategory ? getPartRecord(resolved.subcategory, resolved.category) : null;
    if (resPart) return resPart.requires_engine_cc ? resPart : null;
  }

  const sanitized = sanitizeQueryInput(filters?.queryText || filters?.q || '');
  if (!sanitized) return null;

  // Check if free-text query mentions a canonical part directly (longest term first)
  const intent = extractSearchIntent(sanitized, listings);
  if (intent?.part) {
    const intentPart = getPartRecord(intent.part, intent.category || '');
    if (intentPart) return intentPart.requires_engine_cc ? intentPart : null;
  }

  const directQueryPart = getPartRecord(sanitized, rawCategory);
  if (directQueryPart) return directQueryPart.requires_engine_cc ? directQueryPart : null;

  if (isPartEngineCCSensitive(sanitized, rawCategory)) {
    const tokens = tokenizeSearchQuery(sanitized);
    const normQuery = normalizeSearchValue(sanitized);
    let bestPart = null;
    let bestLen = 0;
    for (const part of CATALOG_PARTS) {
      if (!part.requires_engine_cc) continue;
      const terms = [part.name_ar, part.name_en, ...(part.search_aliases || [])]
        .map(normalizeSearchValue)
        .filter((t) => t.length >= 3);
      for (const term of terms) {
        if ((normQuery.includes(term) || tokens.includes(term)) && term.length > bestLen) {
          bestLen = term.length;
          bestPart = part;
        }
      }
    }
    return bestPart;
  }

  return null;
}

// Build grouped autocomplete suggestions for the enhanced search combobox
export function buildSearchSuggestions(listings = [], queryText = '', {
  maxCategories = 4,
  maxVehicles = 4,
  maxProducts = 4,
  maxPopular = 5
} = {}) {
  const safeListings = Array.isArray(listings) ? listings : [];
  const sanitized = sanitizeQueryInput(queryText);
  const normQuery = normalizeSearchValue(sanitized);
  const tokens = tokenizeSearchQuery(sanitized);

  // Compute popular part shortcuts dynamically from in-stock catalog
  const popularCounts = new Map();
  for (const item of safeListings) {
    const resolved = resolveLegacyCategoryAndPart(item?.category, item?.subcategory, item?.position);
    const label = String(resolved.subcategory || item?.subcategory || item?.partName || '').trim();
    if (!label) continue;
    popularCounts.set(label, (popularCounts.get(label) || 0) + 1);
  }
  const popular = [...popularCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxPopular)
    .map(([label, count]) => ({ label, count }));

  if (!normQuery) {
    return { categories: [], vehicles: [], products: [], intent: null, popular };
  }

  // 1. Matching categories & subcategories with live counts (searching name_ar, name_en, search_aliases, and token synonyms)
  const categoryHits = [];
  for (const catObj of CATALOG_CATEGORIES) {
    const cat = catObj.name_ar;
    const subs = getSubcategories(cat);
    for (const sub of subs) {
      const normSub = normalizeSearchValue(sub);
      const terms = getSubcategoryTerms(sub).map(normalizeSearchValue).filter(Boolean);
      const haystack = `${normSub} ${terms.join(' ')}`;
      const matchesSub = normSub.includes(normQuery)
        || terms.some((t) => t.includes(normQuery))
        || (tokens.length > 0 && tokens.every((tok) => {
          if (normSub.includes(tok) || terms.some((t) => t.includes(tok))) return true;
          return getTokenVariants(tok).some((v) => v.length >= 2 && haystack.includes(v));
        }));
      if (matchesSub) {
        const count = filterParts(safeListings, { category: cat, part: sub }).length;
        categoryHits.push({ category: cat, part: sub, label: sub, parentLabel: cat, count });
      }
    }
    const catSearchStrings = [catObj.name_ar, catObj.name_en, ...(catObj.aliases || [])].map(normalizeSearchValue);
    if (catSearchStrings.some((s) => s.includes(normQuery))) {
      const count = filterParts(safeListings, { category: cat }).length;
      if (count > 0 || safeListings.length === 0) {
        categoryHits.push({ category: cat, part: '', label: cat, parentLabel: '', count });
      }
    }
  }
  categoryHits.sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));

  // 2. Matching vehicle shortcuts (make + model) with live counts
  const vehicleBuckets = new Map();
  for (const item of safeListings) {
    const mk = String(item?.make || '').trim();
    const md = String(item?.model || '').trim();
    if (!mk) continue;
    const key = `${normalizeSearchValue(mk)}::${normalizeSearchValue(md)}`;
    const bucket = vehicleBuckets.get(key) || { make: mk, model: md, count: 0 };
    bucket.count += 1;
    vehicleBuckets.set(key, bucket);
  }
  const vehicleHits = [];
  for (const v of vehicleBuckets.values()) {
    const arLabel = formatVehicleDisplay({ make: v.make, model: v.model }, 'ar');
    const enLabel = formatVehicleDisplay({ make: v.make, model: v.model }, 'en');
    const combined = normalizeSearchValue(`${v.make} ${v.model} ${arLabel} ${enLabel}`);
    const matchDirect = combined.includes(normQuery);
    const matchTokens = tokens.length > 0 && tokens.every((tok) => {
      if (combined.includes(tok)) return true;
      return getTokenVariants(tok).some((syn) => combined.includes(syn));
    });
    if (matchDirect || matchTokens) {
      vehicleHits.push({
        make: v.make,
        model: v.model,
        label: formatVehicleDisplay({ make: v.make, model: v.model }),
        count: v.count
      });
    }
  }
  vehicleHits.sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));

  // 3. Top matching direct product previews
  const queryOem = normalizeOemCode(sanitized);
  const matchingListings = filterParts(safeListings, { queryText: sanitized });
  const productHits = matchingListings.slice(0, maxProducts).map((item) => {
    const norm = getNormalizedListing(item);
    const matchedByOem = Boolean(queryOem.length >= 3 && norm.oemCode && norm.oemCode.includes(queryOem));
    return {
      id: item.id,
      partName: item.partName || '',
      partNumber: item.partNumber || '',
      make: item.make || '',
      model: item.model || '',
      year: item.year || '',
      category: item.category || '',
      subcategory: item.subcategory || '',
      position: item.position || null,
      price: Number(item.price) || 0,
      photoUrl: Array.isArray(item.photoUrls) && item.photoUrls[0] ? item.photoUrls[0] : '',
      matchedBy: matchedByOem ? 'oem' : 'text'
    };
  });

  return {
    categories: categoryHits.slice(0, maxCategories),
    vehicles: vehicleHits.slice(0, maxVehicles),
    products: productHits,
    intent: extractSearchIntent(sanitized, safeListings),
    popular
  };
}

// Lightweight Damerau-Levenshtein edit distance for typo recovery ("Did you mean...?")
export function damerauLevenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return 3;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

// Build zero-result recovery data: filter relaxation options, spelling corrections, and related stock
export function buildZeroResultFallback(listings = [], filters = {}) {
  const safeListings = Array.isArray(listings) ? listings : [];
  const cleanFilters = {
    make: String(filters.make || '').trim(),
    model: String(filters.model || '').trim(),
    year: String(filters.year || '').trim(),
    engineCC: normalizeEngineCC(filters.engineCC || filters.engine_cc || '') || '',
    category: String(filters.category || '').trim(),
    part: String(filters.part || '').trim(),
    position: String(filters.position || '').trim(),
    queryText: sanitizeQueryInput(filters.queryText || '')
  };

  // 1. Smart filter relaxation (drop one constraint at a time in conversion priority order)
  const relaxations = [];
  const relaxationPlan = [
    { key: 'position', patch: { position: '' }, labelAr: 'إزالة فلتر الجهة / الموضع', labelEn: 'Remove position filter' },
    { key: 'engineCC', patch: { engineCC: '' }, labelAr: 'عرض كل سعات المحرك', labelEn: 'Show all engine displacements' },
    { key: 'year', patch: { year: '' }, labelAr: 'إزالة فلتر السنة', labelEn: 'Remove year filter' },
    { key: 'part', patch: { part: '', position: '' }, labelAr: 'توسيع نوع القطعة', labelEn: 'Broaden part type' },
    { key: 'category', patch: { category: '', part: '', position: '' }, labelAr: 'البحث في كل التصنيفات', labelEn: 'Search all categories' },
    { key: 'model', patch: { model: '', year: '', engineCC: '' }, labelAr: 'كل موديلات الماركة', labelEn: 'All models for this make' },
    { key: 'queryText', patch: { queryText: '' }, labelAr: 'عرض كل القطع المطابقة للسيارة', labelEn: 'Show all parts matching vehicle' },
    { key: 'make', patch: { make: '', model: '', year: '', engineCC: '' }, labelAr: 'البحث في كل السيارات', labelEn: 'Search across all vehicles' }
  ];

  for (const step of relaxationPlan) {
    if (!cleanFilters[step.key]) continue;
    const candidate = { ...cleanFilters, ...step.patch };
    const recovered = filterParts(safeListings, candidate);
    if (recovered.length > 0) {
      relaxations.push({
        removedKey: step.key,
        nextFilters: candidate,
        count: recovered.length,
        labelAr: step.labelAr,
        labelEn: step.labelEn
      });
    }
    if (relaxations.length >= 3) break;
  }

  // 2. Typo / spelling suggestions ("Did you mean...?")
  const didYouMean = [];
  if (cleanFilters.queryText.length >= 3) {
    const queryNorm = normalizeSearchValue(cleanFilters.queryText);
    const vocabulary = new Map();

    for (const cat of getCategories()) {
      vocabulary.set(normalizeSearchValue(cat), cat);
      for (const sub of getSubcategories(cat)) {
        vocabulary.set(normalizeSearchValue(sub), sub);
        for (const term of getSubcategoryTerms(sub)) {
          const nt = normalizeSearchValue(term);
          if (nt.length >= 3 && !vocabulary.has(nt)) vocabulary.set(nt, term);
        }
      }
    }
    for (const item of safeListings) {
      for (const candidateVal of [item.make, item.model, item.partName]) {
        const str = String(candidateVal || '').trim();
        const nv = normalizeSearchValue(str);
        if (nv.length >= 3 && !vocabulary.has(nv)) vocabulary.set(nv, str);
      }
    }

    const candidates = [];
    for (const [normTerm, displayTerm] of vocabulary.entries()) {
      if (normTerm === queryNorm) continue;
      const dist = damerauLevenshtein(queryNorm, normTerm);
      const maxDist = queryNorm.length <= 4 ? 1 : 2;
      if (dist <= maxDist) {
        const hitCount = filterParts(safeListings, { ...cleanFilters, queryText: displayTerm }).length
          || filterParts(safeListings, { queryText: displayTerm }).length;
        if (hitCount > 0) {
          candidates.push({ term: displayTerm, distance: dist, count: hitCount });
        }
      }
    }
    candidates.sort((a, b) => (a.distance - b.distance) || (b.count - a.count));
    const seenTerms = new Set();
    for (const c of candidates) {
      const k = normalizeSearchValue(c.term);
      if (seenTerms.has(k)) continue;
      seenTerms.add(k);
      didYouMean.push({ term: c.term, count: c.count });
      if (didYouMean.length >= 3) break;
    }
  }

  // 3. Related in-stock alternatives (same make/category, else top available parts)
  let relatedListings = [];
  if (cleanFilters.make) {
    relatedListings = filterParts(safeListings, { make: cleanFilters.make }).slice(0, 4);
  }
  if (relatedListings.length === 0 && cleanFilters.category) {
    relatedListings = filterParts(safeListings, { category: cleanFilters.category }).slice(0, 4);
  }
  if (relatedListings.length === 0) {
    relatedListings = safeListings.slice(0, 4);
  }

  const localizedCar = formatVehicleDisplay({
    make: cleanFilters.make,
    model: cleanFilters.model,
    year: cleanFilters.year
  });
  const posLabelAr = cleanFilters.position ? getPositionLabel(cleanFilters.position, 'ar') : '';
  const partWithPos = cleanFilters.part && posLabelAr
    ? `${cleanFilters.part} - ${posLabelAr}`
    : (cleanFilters.part || cleanFilters.category);

  return {
    relaxations,
    didYouMean,
    relatedListings,
    customRequestPrefill: {
      make: cleanFilters.make,
      model: cleanFilters.model,
      year: cleanFilters.year,
      car: [cleanFilters.make, cleanFilters.model, cleanFilters.year].filter(Boolean).join(' '),
      carLocalized: localizedCar,
      part: [cleanFilters.queryText, partWithPos].filter(Boolean).join(' — ')
    }
  };
}

// Build the no-results -> custom-request handoff URL. The home form reads
// car/make/model/year/part params and prefills itself (see home_page).
export function buildCustomRequestHref(filters = {}) {
  const params = new URLSearchParams();
  const make = String(filters.make || '').trim();
  const model = String(filters.model || '').trim();
  const year = String(filters.year || '').trim();
  const car = String(filters.car || '').trim()
    || [make, model, year].filter(Boolean).join(' ');
  if (car) params.set('car', car.slice(0, 160));
  if (make) params.set('make', make);
  if (model) params.set('model', model);
  if (year) params.set('year', year);
  const part = sanitizeQueryInput(filters.part || filters.queryText || '', 1000);
  if (part) params.set('part', part);
  const qs = params.toString();
  return `/${qs ? `?${qs}` : ''}#custom-request-section`;
}

// ---------- Recent Searches & Last Vehicle Persistence (LRU, Privacy-Safe) ----------

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function recentSearchKey(entry) {
  return [
    normalizeSearchValue(entry?.query || ''),
    normalizeSearchValue(entry?.make || ''),
    normalizeSearchValue(entry?.model || ''),
    normalizeSearchValue(entry?.year || ''),
    normalizeSearchValue(entry?.engineCC || entry?.engine_cc || ''),
    normalizeSearchValue(entry?.category || ''),
    normalizeSearchValue(entry?.part || ''),
    normalizeSearchValue(entry?.position || '')
  ].join('|');
}

export function loadRecentSearches(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(RECENT_SEARCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && (item.query || item.make || item.category))
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

export function saveRecentSearch(entry, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return [];
  const normalizedEntry = {
    query: sanitizeQueryInput(entry?.query || ''),
    make: sanitizeQueryInput(entry?.make || '', 60),
    model: sanitizeQueryInput(entry?.model || '', 60),
    year: sanitizeQueryInput(entry?.year || '', 20),
    engineCC: normalizeEngineCC(entry?.engineCC || entry?.engine_cc || '') || '',
    category: sanitizeQueryInput(entry?.category || '', 60),
    part: sanitizeQueryInput(entry?.part || '', 60),
    position: sanitizeQueryInput(entry?.position || '', 40),
    timestamp: Date.now()
  };
  if (!normalizedEntry.query && !normalizedEntry.make && !normalizedEntry.category) {
    return loadRecentSearches(storage);
  }
  const key = recentSearchKey(normalizedEntry);
  const existing = loadRecentSearches(storage).filter((item) => recentSearchKey(item) !== key);
  const updated = [normalizedEntry, ...existing].slice(0, MAX_RECENT_SEARCHES);
  try {
    storage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota/private-mode storage errors
  }
  return updated;
}

export function removeRecentSearch(targetEntryOrKey, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return [];
  const targetKey = typeof targetEntryOrKey === 'string'
    ? targetEntryOrKey
    : recentSearchKey(targetEntryOrKey);
  const updated = loadRecentSearches(storage).filter((item) => recentSearchKey(item) !== targetKey);
  try {
    storage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function clearRecentSearches(storage = getDefaultStorage()) {
  if (!storage || typeof storage.removeItem !== 'function') return [];
  try {
    storage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function loadLastVehicle(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(LAST_VEHICLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.make) return null;
    const engineCC = normalizeEngineCC(parsed.engineCC || parsed.engine_cc || '') || '';
    const out = {
      make: sanitizeQueryInput(parsed.make, 60),
      model: sanitizeQueryInput(parsed.model || '', 60),
      year: sanitizeQueryInput(parsed.year || '', 20)
    };
    if (engineCC && engineCC !== 'all') {
      out.engineCC = engineCC;
    }
    return out;
  } catch {
    return null;
  }
}

export function saveLastVehicle(vehicle, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return null;
  const make = sanitizeQueryInput(vehicle?.make || '', 60);
  if (!make) return null;
  const engineCC = normalizeEngineCC(vehicle?.engineCC || vehicle?.engine_cc || '') || '';
  const payload = {
    make,
    model: sanitizeQueryInput(vehicle?.model || '', 60),
    year: sanitizeQueryInput(vehicle?.year || '', 20)
  };
  if (engineCC && engineCC !== 'all') {
    payload.engineCC = engineCC;
  }
  try {
    storage.setItem(LAST_VEHICLE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
  return payload;
}

export function clearLastVehicle(storage = getDefaultStorage()) {
  if (!storage || typeof storage.removeItem !== 'function') return null;
  try {
    storage.removeItem(LAST_VEHICLE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function getRecentSearchKey(entry) {
  return recentSearchKey(entry);
}

// Clean up spoken voice transcripts (remove Arabic/English filler phrases & normalize Eastern Arabic digits)
export function cleanVoiceTranscript(rawTranscript) {
  const sanitized = sanitizeQueryInput(rawTranscript, MAX_SEARCH_QUERY_LENGTH);
  if (!sanitized) return '';
  return sanitized
    .replace(/^(?:(?:أنا|انا)\s+)?(?:عايز|عاوز|محتاج|ابحث\s+عن|أبحث\s+عن|دور\s+على|بدور\s+على|search\s+for|find\s+me|find)\s+/i, '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
}
